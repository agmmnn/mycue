// electron/services/autoAnswer/index.ts
//
// Open-source Auto Answer implementation for mycue.
// Implements the full AutoAnswerPremium boundary (electron/premium/autoAnswer.ts):
//   - Transcript accumulation for interviewer/other-speaker turns
//   - User barge-in cancellation
//   - Heuristic pre-filter + LLM judge (via host.judgeCandidate)
//   - Deduplication & cooldown
//   - Always-unlocked local access (no upstream paywall or training uploads)
// Cross-platform: pure TypeScript, zero OS-specific code.

import crypto from 'node:crypto';
import type { TranscriptSegment } from '../../SessionTracker';
import type {
  AutoAnswerAccess,
  AutoAnswerDecider,
  AutoAnswerDeciderOptions,
  AutoAnswerEngine,
  AutoAnswerEngineHost,
  AutoAnswerJudgeRequest,
  AutoAnswerModelInstaller,
  AutoAnswerModelInstall,
  AutoAnswerPremium,
  AutoAnswerQuestion,
  AutoAnswerSavingsLedger,
  AutoAnswerThresholds,
  AutoAnswerUsage,
  TrainingConsent,
  TrainingUploader,
} from '../../premium/autoAnswer';

interface JudgeRequestPayload {
  utterance: string;
  recentContext: string;
  modeName: string | null;
  userName: string | null;
}

const LOCAL_SPEECH_END_HINT_PROVIDERS = new Set([
  'whisper',
  'local-whisper',
  'cohere',
  'parakeet',
  'nemotron',
  'apple-speech',
  'groq',
  'openai',
  'deepgram-rest',
]);

const QUESTION_CUE_RE =
  /\?|^(?:what|why|how|when|where|who|which|can|could|would|will|do|does|did|are|is|have|has|tell|walk|explain|describe|share|give|compare|design|implement|write|debug)\b/i;

const BACKCHANNEL_ONLY_RE =
  /^(?:yeah|yes|yep|yup|okay|ok|right|sure|uh-huh|mm-hmm|got it|makes sense|cool|great|thanks|thank you|hello|hi|hey|sounds good|awesome|alright|good|nice|interesting|interesting\.|i see|fair enough)[.!?\s]*$/i;

function normalizeForDedup(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function isUserSpeaker(speaker: string | undefined): boolean {
  const s = (speaker ?? '').toLowerCase();
  return s === 'user' || s === 'me' || s === 'candidate' || s === 'self';
}

function scoreHeuristic(text: string, userName: string | null): {
  confidence: number;
  answerability: number;
  dialogueAct: string;
  shouldConsider: boolean;
} {
  const trimmed = text.trim();
  if (trimmed.length < 14 || BACKCHANNEL_ONLY_RE.test(trimmed)) {
    return { confidence: 0.1, answerability: 0.1, dialogueAct: 'backchannel', shouldConsider: false };
  }

  const words = trimmed.split(/\s+/).filter(Boolean);
  if (words.length < 3) {
    return { confidence: 0.15, answerability: 0.15, dialogueAct: 'fragment', shouldConsider: false };
  }

  // If the utterance addresses a different named person at the start (e.g. "Sarah, can you..."),
  // stay quiet when we know the user's name.
  if (userName) {
    const firstName = userName.trim().split(/\s+/)[0]?.toLowerCase();
    const addressedMatch = /^([A-Z][a-z]{2,15}),\s+/.exec(trimmed);
    if (addressedMatch && firstName && addressedMatch[1].toLowerCase() !== firstName) {
      return { confidence: 0.1, answerability: 0.1, dialogueAct: 'other_addressee', shouldConsider: false };
    }
  }

  const hasQuestionMark = trimmed.includes('?');
  const hasCue = QUESTION_CUE_RE.test(trimmed);

  if (hasQuestionMark && words.length >= 4) {
    return { confidence: 0.85, answerability: 0.85, dialogueAct: 'question', shouldConsider: true };
  }
  if (hasCue && words.length >= 5) {
    return { confidence: 0.72, answerability: 0.74, dialogueAct: 'prompt', shouldConsider: true };
  }
  if (words.length >= 10) {
    return { confidence: 0.55, answerability: 0.58, dialogueAct: 'statement_prompt', shouldConsider: true };
  }
  return { confidence: 0.25, answerability: 0.25, dialogueAct: 'statement', shouldConsider: false };
}

function parseJudgeVerdict(raw: string | null): { answer: boolean; confidence?: number; question?: string } {
  if (!raw) return { answer: false };
  const cleaned = raw.trim();
  if (!cleaned) return { answer: false };

  // Try JSON first
  try {
    const jsonMatch = cleaned.match(/\{[\s\S]*\}/);
    if (jsonMatch) {
      const parsed = JSON.parse(jsonMatch[0]) as Record<string, unknown>;
      const decision = parsed.answer ?? parsed.shouldAnswer ?? parsed.verdict;
      const answer = decision === true || decision === 'yes' || decision === 'YES' || decision === 'answer';
      const confidence = typeof parsed.confidence === 'number' ? parsed.confidence : undefined;
      const question = typeof parsed.question === 'string' && parsed.question.trim() ? parsed.question.trim() : undefined;
      return { answer, confidence, question };
    }
  } catch {
    // Fall through to plain-text verdict check
  }

  if (/^(?:yes|answer|true)\b/i.test(cleaned)) return { answer: true };
  return { answer: false };
}

function createOpenAutoAnswerEngine(
  host: AutoAnswerEngineHost,
  initialThresholds: AutoAnswerThresholds,
): AutoAnswerEngine {
  let thresholds = initialThresholds;
  let bufferParts: string[] = [];
  let pendingTimer: NodeJS.Timeout | null = null;
  let activeJudgeAbort: AbortController | null = null;
  let candidateGeneration = 0;
  let lastAnsweredNorm = '';
  let lastAnsweredAt = 0;
  let manualPressCounter = 0;
  let manualHeldBuffer = '';
  let localSpeechEndPendingFinal = false;

  const clearTimer = () => {
    if (pendingTimer) {
      clearTimeout(pendingTimer);
      pendingTimer = null;
    }
  };

  const abortJudge = () => {
    if (activeJudgeAbort) {
      activeJudgeAbort.abort();
      activeJudgeAbort = null;
    }
  };

  const resetTurnBuffer = () => {
    clearTimer();
    abortJudge();
    bufferParts = [];
    localSpeechEndPendingFinal = false;
  };

  const getDebounceMs = (): number => {
    const raw = (thresholds as Record<string, unknown>)?.endpointSilenceMs
      ?? (thresholds as Record<string, unknown>)?.debounceMs;
    if (typeof raw === 'number' && Number.isFinite(raw) && raw >= 250 && raw <= 5000) {
      return raw;
    }
    return 950;
  };

  const getCooldownMs = (): number => {
    const raw = (thresholds as Record<string, unknown>)?.cooldownMs;
    if (typeof raw === 'number' && Number.isFinite(raw) && raw >= 1000) {
      return raw;
    }
    return 4000;
  };

  const evaluateBuffer = async (endpointSource: string) => {
    clearTimer();
    if (!host.isEnabled() || !host.isMeetingActive() || !host.engineAccepting()) return;

    const utterance = bufferParts.join(' ').replace(/\s+/g, ' ').trim();
    if (!utterance) return;

    const norm = normalizeForDedup(utterance);
    if (!norm) return;
    if (norm === lastAnsweredNorm && Date.now() - lastAnsweredAt < Math.max(getCooldownMs(), 15_000)) {
      bufferParts = [];
      return;
    }

    const userName = host.userName?.() ?? null;
    const heuristic = scoreHeuristic(utterance, userName);
    if (!heuristic.shouldConsider) {
      return;
    }

    const gen = ++candidateGeneration;
    const meetingGen = host.meetingGeneration();
    const questionId = `aa_${meetingGen}_${gen}_${crypto.randomBytes(3).toString('hex')}`;

    host.noteCandidate?.(questionId, gen);
    host.warmQuery?.(utterance);
    host.telemetry?.({ name: 'auto_answer_candidate', meetingGeneration: meetingGen });
    host.logContent?.('candidate', utterance);

    let shouldDispatch = heuristic.confidence >= 0.72;
    let finalText = utterance;
    let finalConfidence = heuristic.confidence;

    if (typeof host.judgeCandidate === 'function') {
      abortJudge();
      const controller = new AbortController();
      activeJudgeAbort = controller;
      try {
        const turns = host.recentTurns?.() ?? [];
        const recentContext = turns
          .slice(-8)
          .map((t: any) => `${t.speaker ?? t.role ?? 'speaker'}: ${t.text ?? ''}`)
          .join('\n');
        const payload: JudgeRequestPayload = {
          utterance,
          recentContext,
          modeName: host.modeName?.() ?? null,
          userName,
        };
        const rawVerdict = await host.judgeCandidate(payload, controller.signal);
        if (controller.signal.aborted || meetingGen !== host.meetingGeneration() || !host.isEnabled()) {
          return;
        }
        const parsed = parseJudgeVerdict(rawVerdict);
        shouldDispatch = parsed.answer;
        if (parsed.question) finalText = parsed.question;
        if (typeof parsed.confidence === 'number') finalConfidence = parsed.confidence;
      } catch (err: any) {
        if (controller.signal.aborted) return;
        host.log?.(`[AutoAnswer] judge fallback to heuristic: ${err?.message ?? err}`);
      } finally {
        if (activeJudgeAbort === controller) activeJudgeAbort = null;
      }
    }

    if (!shouldDispatch || !host.isEnabled() || !host.isMeetingActive() || !host.engineAccepting()) {
      return;
    }

    const question: AutoAnswerQuestion = {
      id: questionId,
      text: finalText,
      confidence: finalConfidence,
      answerability: heuristic.answerability,
      dialogueAct: heuristic.dialogueAct,
      isFollowUp: (host.recentTurns?.()?.length ?? 0) > 2,
      endpointSource,
      candidateGeneration: gen,
    };

    lastAnsweredNorm = normalizeForDedup(finalText);
    lastAnsweredAt = Date.now();
    bufferParts = [];

    host.telemetry?.({ name: 'auto_answer_dispatched', meetingGeneration: meetingGen });
    try {
      await host.dispatch(question, { reuseSpeculative: false });
    } catch (err: any) {
      host.log?.(`[AutoAnswer] dispatch failed: ${err?.message ?? err}`);
    }
  };

  const scheduleEvaluation = (source: string, delayMs: number) => {
    clearTimer();
    if (!host.isEnabled() || !host.isMeetingActive()) return;
    pendingTimer = setTimeout(() => {
      pendingTimer = null;
      void evaluateBuffer(source);
    }, delayMs);
    if (typeof pendingTimer.unref === 'function') pendingTimer.unref();
  };

  return {
    setThresholds(t: AutoAnswerThresholds) {
      thresholds = t;
    },
    onMeetingStart() {
      resetTurnBuffer();
      lastAnsweredNorm = '';
      lastAnsweredAt = 0;
    },
    onModeChanged() {
      resetTurnBuffer();
    },
    onMeetingStop() {
      resetTurnBuffer();
    },
    onEngineIdle() {
      if (bufferParts.length > 0 && host.isEnabled() && host.isMeetingActive()) {
        scheduleEvaluation('engine_idle', 350);
      }
    },
    onProviderEndpoint() {
      if (bufferParts.length > 0) {
        scheduleEvaluation('provider_endpoint', 250);
      }
    },
    onLocalSpeechEnd() {
      if (bufferParts.length > 0) {
        scheduleEvaluation('local_speech_end', 300);
      }
    },
    onLocalSpeechEndBeforeFinal() {
      localSpeechEndPendingFinal = true;
    },
    onLocalSpeechStart() {
      clearTimer();
      localSpeechEndPendingFinal = false;
    },
    onManualAnswerStarted(options?: { answersHeardSpeech?: boolean }): number {
      const press = ++manualPressCounter;
      if (options?.answersHeardSpeech) {
        manualHeldBuffer = bufferParts.join(' ');
        resetTurnBuffer();
      }
      return press;
    },
    onManualPressOutcome(press: number, answered: boolean) {
      if (press === manualPressCounter && !answered && manualHeldBuffer) {
        bufferParts.unshift(manualHeldBuffer);
        manualHeldBuffer = '';
        scheduleEvaluation('manual_handoff', 400);
      } else if (press === manualPressCounter) {
        manualHeldBuffer = '';
      }
    },
    ingest(segment: TranscriptSegment) {
      if (!host.isMeetingActive()) return;
      const text = (segment?.text ?? '').trim();
      if (!text) return;

      if (isUserSpeaker((segment as any)?.speaker ?? (segment as any)?.role)) {
        // User started speaking: cancel an active automatic answer stream if any.
        if (host.answerStreamActive?.()) {
          host.cancelAutomaticAnswer?.('user_barge_in');
        }
        return;
      }

      if (!host.isEnabled()) return;

      const isFinal = (segment as any)?.final !== false && (segment as any)?.isFinal !== false;
      if (isFinal) {
        bufferParts.push(text);
        if (bufferParts.length > 12) {
          bufferParts = bufferParts.slice(-12);
        }
        if (localSpeechEndPendingFinal) {
          localSpeechEndPendingFinal = false;
          scheduleEvaluation('local_final_after_speech_end', 200);
        } else {
          scheduleEvaluation('final_segment', getDebounceMs());
        }
      }
    },
  };
}

export function buildAutoAnswerJudgePrompt(req: AutoAnswerJudgeRequest): string {
  const payload = req as Partial<JudgeRequestPayload>;
  const utterance = (payload.utterance ?? '').trim();
  const context = (payload.recentContext ?? '').trim();
  const modeLine = payload.modeName ? `Active mode: ${payload.modeName}` : 'Active mode: General';
  const userLine = payload.userName ? `User name: ${payload.userName}` : '';

  return [
    'You are a fast meeting turn judge. Decide whether the latest utterance from another speaker is a real question, prompt, or technical/topic request directed at the user that should trigger an automatic live answer.',
    modeLine,
    userLine,
    '',
    'Answer ONLY with strict JSON: {"answer": true|false, "confidence": 0.0-1.0, "question": "<cleaned concise question if true>"}',
    'Return answer=false for small talk, greetings, backchannels, incomplete fragments, or questions clearly addressed to someone else.',
    context ? `\nRecent conversation:\n${context}` : '',
    `\nLatest utterance:\n${utterance}`,
  ]
    .filter(Boolean)
    .join('\n');
}

const noop = (): void => {};

export const openAutoAnswerPremium: AutoAnswerPremium = Object.freeze({
  available: true,
  createEngine: createOpenAutoAnswerEngine,
  createUsageTelemetry: (): AutoAnswerUsage => ({
    meetingStarted: noop,
    meetingEnded: noop,
    observe: noop,
    answerShown: noop,
    stopAwaitingAnswer: noop,
  }),
  buildJudgePrompt: buildAutoAnswerJudgePrompt,
  acceptsLocalSpeechEndHint: (sttProvider: string): boolean =>
    LOCAL_SPEECH_END_HINT_PROVIDERS.has((sttProvider ?? '').toLowerCase()),
  autoAnswerAccess: (): AutoAnswerAccess => ({
    allowed: true,
    basis: 'pro',
    uploads: false,
  }),
  newTrainingConsent: (now: Date = new Date()): TrainingConsent => ({
    version: 1,
    grantedAt: now.toISOString(),
  }),
  createDecider: (opts: AutoAnswerDeciderOptions): AutoAnswerDecider => ({
    judgeCandidate: async (req, signal) => opts.llmJudge(req, signal),
    warmUp: noop,
    dispose: noop,
  }),
  createModelInstaller: (): AutoAnswerModelInstaller => ({
    installedDir: () => null,
    status: (): AutoAnswerModelInstall => ({ state: 'unsupported' }),
    install: async (): Promise<AutoAnswerModelInstall> => ({ state: 'unsupported' }),
    remove: noop,
  }),
  createSavingsLedger: (): AutoAnswerSavingsLedger => ({
    recordJudgeCall: noop,
    recordLocalDecision: noop,
    markInstalled: noop,
    markRemoved: noop,
    flush: noop,
    summary: () => ({
      installedAt: null,
      before: { days: 7, judgeCalls: 0, tokens: 0, usd: 0 },
      after: null,
      projection: null,
      reference: { model: '', inPerM: 0, outPerM: 0, outTokensPerCall: 0, charsPerToken: 4 },
    }),
  }),
  createTrainingUploader: (): TrainingUploader => ({
    meetingStarted: noop,
    noteAutoAnswerRan: noop,
    offerMeeting: noop,
    start: noop,
    stop: noop,
    flush: async () => {},
    withdraw: noop,
  }),
  setTrainingMeetingSink: noop,
  offerTrainingMeeting: noop,
});
