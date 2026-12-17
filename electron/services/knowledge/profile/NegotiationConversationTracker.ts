// electron/services/knowledge/profile/NegotiationConversationTracker.ts
//
// Detects compensation/offer signals in live transcripts and tracks
// negotiation phase + numbers to generate real-time coaching cards.

import type {
  GenerateContentFn,
  LiveNegotiationCoaching,
  NegotiationPhase,
  NegotiationState,
} from './types';

const COMP_EVIDENCE_RE =
  /(?<![\p{L}\p{N}_])(?:salary|compensation|comp|total\s+comp|base\s+pay|base\s+salary|equity|rsu|rsus|stock\s+options|vesting|sign[- ]?on|signing\s+bonus|annual\s+bonus|offer\s+letter|counter[- ]?offer|pay\s+band|salary\s+range|budget\s+for\s+this\s+role|expected\s+salary|salary\s+expectations|package|ote|maa[sş]|teklif|ücret|prim)(?![\p{L}\p{N}_])|(?:[$€£₺]\s?\d{2,3}(?:[,.]\d{3})*(?:\s?k)?|\b\d{2,3}\s?k\b)/iu;

const AMOUNT_RE = /([$€£₺])?\s?(\d{2,3}(?:[,.]\d{3})+|\d{2,3})\s?(k|K)?/;

/** Returns true if a transcript utterance contains compensation or offer cues. */
export function textHasCompEvidence(text: string): boolean {
  if (typeof text !== 'string' || !text.trim()) return false;
  return COMP_EVIDENCE_RE.test(text);
}

function extractMoney(text: string): { amount: number; currency: string } | null {
  const m = AMOUNT_RE.exec(text);
  if (!m) return null;
  const sym = m[1] || '$';
  const rawNum = Number(m[2].replace(/,/g, ''));
  if (!Number.isFinite(rawNum) || rawNum <= 0) return null;
  const amount = m[3] ? rawNum * 1000 : rawNum < 1000 && /k/i.test(text) ? rawNum * 1000 : rawNum;
  if (amount < 1000) return null;
  const currency = sym === '€' ? 'EUR' : sym === '£' ? 'GBP' : sym === '₺' ? 'TRY' : 'USD';
  return { amount, currency };
}

export class NegotiationConversationTracker {
  private state: NegotiationState = {
    phase: 'idle',
    theirOffer: null,
    yourTarget: null,
    currency: 'USD',
    turnCount: 0,
    lastUpdatedAt: null,
  };

  getState(): NegotiationState {
    return { ...this.state };
  }

  isActive(): boolean {
    return this.state.phase !== 'idle';
  }

  reset(): void {
    this.state = {
      phase: 'idle',
      theirOffer: null,
      yourTarget: null,
      currency: 'USD',
      turnCount: 0,
      lastUpdatedAt: null,
    };
  }

  setTarget(target: number, currency = 'USD'): void {
    this.state.yourTarget = target;
    this.state.currency = currency;
  }

  observeInterviewerTurn(text: string): NegotiationState {
    if (!textHasCompEvidence(text)) return this.getState();

    this.state.turnCount += 1;
    this.state.lastUpdatedAt = new Date().toISOString();

    const money = extractMoney(text);
    if (money) {
      this.state.theirOffer = money.amount;
      this.state.currency = money.currency;
      this.state.phase = this.state.phase === 'counter' ? 'closing' : 'anchor';
    } else if (/\b(?:expectation|range|looking\s+for|what\s+are\s+you\s+hoping)\b/i.test(text)) {
      this.state.phase = 'discovery';
    } else if (/\b(?:final|best\s+we\s+can|sign|accept)\b/i.test(text)) {
      this.state.phase = 'closing';
    } else if (this.state.phase === 'idle') {
      this.state.phase = 'discovery';
    } else if (this.state.phase === 'anchor') {
      this.state.phase = 'counter';
    }

    return this.getState();
  }

  async buildLiveCoaching(
    utterance: string,
    generateFn: GenerateContentFn | null,
    contextSummary = '',
  ): Promise<LiveNegotiationCoaching> {
    const state = this.observeInterviewerTurn(utterance);

    if (generateFn) {
      try {
        const prompt = [
          'You are a concise, calm live salary negotiation coach. Return ONLY valid JSON:',
          '{"tacticalNote": "<1-2 sentence tactical advice>", "exactScript": "<natural 2-3 sentence spoken response>", "showSilenceTimer": true|false}',
          `Phase: ${state.phase}`,
          state.theirOffer ? `Their mentioned number: ${state.theirOffer} ${state.currency}` : '',
          state.yourTarget ? `Candidate target: ${state.yourTarget} ${state.currency}` : '',
          contextSummary ? `Profile context:\n${contextSummary.slice(0, 1200)}` : '',
          `Interviewer just said: "${utterance}"`,
        ]
          .filter(Boolean)
          .join('\n');

        const raw = await generateFn([{ text: prompt }]);
        const jsonMatch = raw?.match?.(/\{[\s\S]*\}/);
        if (jsonMatch) {
          const parsed = JSON.parse(jsonMatch[0]) as Record<string, unknown>;
          if (typeof parsed.tacticalNote === 'string' && typeof parsed.exactScript === 'string') {
            return {
              tacticalNote: parsed.tacticalNote.trim(),
              exactScript: parsed.exactScript.trim(),
              showSilenceTimer: parsed.showSilenceTimer !== false,
              phase: state.phase,
              theirOffer: state.theirOffer,
              yourTarget: state.yourTarget,
              currency: state.currency,
            };
          }
        }
      } catch {
        // Fall through to deterministic tactical fallback
      }
    }

    return this.fallbackCoaching(state);
  }

  private fallbackCoaching(state: NegotiationState): LiveNegotiationCoaching {
    const phaseMap: Record<NegotiationPhase, { tacticalNote: string; exactScript: string; showSilenceTimer: boolean }> = {
      idle: {
        tacticalNote: 'Stay calm and gather the full compensation breakdown before reacting.',
        exactScript: 'I am excited about the role and team. Could you share the full compensation band for this level, including base, bonus, and equity?',
        showSilenceTimer: false,
      },
      discovery: {
        tacticalNote: 'Avoid naming the first number. Ask for their budgeted range for the level first.',
        exactScript: 'My priority is finding the right scope and impact, and I am confident we can align on compensation. What range has the team budgeted for this role?',
        showSilenceTimer: true,
      },
      anchor: {
        tacticalNote: 'Pause after hearing the offer. Express enthusiasm, then ask for time to review total compensation.',
        exactScript: 'Thank you for sharing the details—I really appreciate the transparency. I would love to review the full package breakdown and come back to you with thoughtful feedback tomorrow.',
        showSilenceTimer: true,
      },
      counter: {
        tacticalNote: 'Anchor your counter to concrete scope, market data, and the specific impact you bring. Then pause.',
        exactScript: 'Based on the scope we discussed and my track record delivering similar systems, I am targeting the upper end of the band. Is there flexibility on base salary or sign-on equity to bridge that gap?',
        showSilenceTimer: true,
      },
      closing: {
        tacticalNote: 'Confirm every component in writing (base, equity vesting, bonus, start date) before accepting.',
        exactScript: 'That sounds very close to where I need to be. If you can send the updated written offer with the full breakdown, I can review and confirm quickly.',
        showSilenceTimer: false,
      },
    };

    const pick = phaseMap[state.phase] ?? phaseMap.discovery;
    return {
      ...pick,
      phase: state.phase,
      theirOffer: state.theirOffer,
      yourTarget: state.yourTarget,
      currency: state.currency,
    };
  }
}
