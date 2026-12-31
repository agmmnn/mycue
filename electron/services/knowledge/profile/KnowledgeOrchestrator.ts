// electron/services/knowledge/profile/KnowledgeOrchestrator.ts
//
// Open-source Profile Intelligence orchestrator for mycue.
// Implements KnowledgeOrchestratorBoundary (electron/premium/contracts.ts) and
// connects Résumé/JD ingestion, Company Research, Cover Letter, Negotiation
// Coaching, Role Insight, and the existing core OKF ProfilePackBuilder.

import path from 'node:path';
import type { KnowledgeOrchestratorBoundary, PromptAssemblyResult, SearchProvider } from '../../../premium/contracts';
import { CompanyResearchEngine } from './CompanyResearchEngine';
import {
  extractStructuredJd,
  extractStructuredResume,
  jdFactsAreUsable,
  readDocumentText,
  resumeFactsAreUsable,
} from './DocumentExtractor';
import type { KnowledgeDatabaseManager } from './KnowledgeDatabaseManager';
import { NegotiationConversationTracker, textHasCompEvidence } from './NegotiationConversationTracker';
import { RoleInsightService } from './RoleInsightService';
import {
  DocType,
  type CoverLetter,
  type GenerateContentFn,
  type NegotiationScript,
  type ProfileDocumentRecord,
  type ResumeExperience,
  type StructuredResume,
} from './types';

const INTRO_QUESTION_RE =
  /\b(?:tell\s+me\s+about\s+yourself|walk\s+me\s+through\s+your\s+(?:background|resume|cv|experience)|introduce\s+yourself|who\s+are\s+you)\b/i;

const BARE_GREETING_RE = /^(?:hi|hello|hey|good\s+(?:morning|afternoon|evening)|how\s+are\s+you)[!.,?\s]*$/i;

export class KnowledgeOrchestrator implements KnowledgeOrchestratorBoundary {
  public activeResume: ProfileDocumentRecord | null = null;
  public activeJD: ProfileDocumentRecord | null = null;

  private readonly db: KnowledgeDatabaseManager;
  private readonly companyResearchEngine: CompanyResearchEngine;
  private readonly negotiationTracker = new NegotiationConversationTracker();
  private roleInsightService: RoleInsightService | null = null;

  private knowledgeModeEnabled = false;
  private generateContentFn: GenerateContentFn | null = null;
  private liveCoachingContentFn: GenerateContentFn | null = null;
  private searchProviderResolver: (() => SearchProvider | null) | null = null;
  private companyResearchAllowedFn: (() => boolean) | null = null;
  private conversationContextProvider:
    | (() => { recentInterviewerComp?: boolean; lastInterviewerTurn?: string } | null)
    | null = null;

  constructor(db: KnowledgeDatabaseManager) {
    this.db = db;
    this.companyResearchEngine = new CompanyResearchEngine(db);
    this.reloadActiveDocs();
  }

  private reloadActiveDocs(): void {
    this.activeResume = this.db.getLatestDocument(DocType.RESUME);
    this.activeJD = this.db.getLatestDocument(DocType.JD);
  }

  public attachRoleInsight(sqliteDb: any): void {
    this.roleInsightService = new RoleInsightService(sqliteDb, {
      getActiveResume: () => this.activeResume,
      getActiveJD: () => this.activeJD,
      getGenerateContentFn: () => this.generateContentFn,
      appendProfileNote: (claim: string) => {
        if (!this.activeResume || !claim.trim()) return;
        const updatedRaw = `${this.activeResume.raw_text}\n\n[Additional Confirmed Experience]\n${claim.trim()}`;
        this.activeResume = this.db.upsertDocument(
          DocType.RESUME,
          this.activeResume.file_name,
          updatedRaw,
          this.activeResume.structured_data,
        );
      },
    });
  }

  public getRoleInsightService(): RoleInsightService | null {
    return this.roleInsightService;
  }

  public setGenerateContentFn(fn: GenerateContentFn): void {
    this.generateContentFn = fn;
    this.companyResearchEngine.setGenerateContentFn(fn);
  }

  public setLiveCoachingContentFn(fn: GenerateContentFn): void {
    this.liveCoachingContentFn = fn;
  }

  public setSearchProviderResolver(resolver: () => SearchProvider | null): void {
    this.searchProviderResolver = resolver;
  }

  public setCompanyResearchAllowedFn(fn: () => boolean): void {
    this.companyResearchAllowedFn = fn;
  }

  public setConversationContextProvider(
    fn: () => { recentInterviewerComp?: boolean; lastInterviewerTurn?: string } | null,
  ): void {
    this.conversationContextProvider = fn;
  }

  public setKnowledgeMode(enabled: boolean): void {
    this.knowledgeModeEnabled = Boolean(enabled);
  }

  public isKnowledgeModeSwitchedOn(): boolean {
    return this.knowledgeModeEnabled;
  }

  public isKnowledgeMode(): boolean {
    return this.knowledgeModeEnabled && Boolean(this.activeResume || this.activeJD);
  }

  public getCompanyResearchEngine(): CompanyResearchEngine {
    if (this.searchProviderResolver) {
      try {
        this.companyResearchEngine.setSearchProvider(this.searchProviderResolver());
      } catch {
        // non-fatal
      }
    }
    return this.companyResearchEngine;
  }

  public getNegotiationTracker(): NegotiationConversationTracker {
    return this.negotiationTracker;
  }

  public resetNegotiationSession(): void {
    this.negotiationTracker.reset();
  }

  public getStatus() {
    this.reloadActiveDocs();
    const resume: StructuredResume | null = this.activeResume?.structured_data ?? null;
    const isActive = this.isKnowledgeMode();
    return {
      knowledgeMode: this.knowledgeModeEnabled,
      isActive,
      activeMode: isActive,
      hasProfile: Boolean(this.activeResume),
      hasResume: Boolean(this.activeResume),
      hasActiveJD: Boolean(this.activeJD),
      resumeFileName: this.activeResume?.file_name ?? null,
      jdFileName: this.activeJD?.file_name ?? null,
      resumeUpdatedAt: this.activeResume?.updated_at ?? null,
      jdUpdatedAt: this.activeJD?.updated_at ?? null,
      resumeSummary: resume ? {
        name: resume.identity?.name,
        role: resume.experience?.[0]?.title || resume.identity?.headline,
      } : undefined,
    };
  }

  public getProfileData() {
    this.reloadActiveDocs();
    const resume: StructuredResume | null = this.activeResume?.structured_data ?? null;
    // Project saved résumé data into the fields the Identity and Profile views consume.
    const roles: Array<ResumeExperience & { role?: string }> =
      Array.isArray(resume?.experience) ? resume.experience : [];
    const experience = roles
      .filter(Boolean)
      .map((entry) => ({ ...entry, role: entry.title || entry.role }));
    const skills = resume?.skills ?? [];
    const skillGroups = Array.isArray(skills) ? [skills] : Object.values(skills);
    const skillsByName = new Map<string, string>();
    for (const group of skillGroups) {
      if (!Array.isArray(group)) continue;
      for (const value of group) {
        if (typeof value !== 'string' || !value.trim()) continue;
        const label = value.trim();
        const key = label.toLowerCase();
        if (!skillsByName.has(key)) skillsByName.set(key, label);
      }
    }
    return {
      activeResume: resume,
      identity: resume ? { ...resume.identity, summary: resume.summary } : null,
      experience,
      experienceCount: experience.length,
      education: Array.isArray(resume?.education) ? resume.education : [],
      projects: Array.isArray(resume?.projects) ? resume.projects : [],
      skills,
      skillsFlat: [...skillsByName.values()],
      activeJD: this.activeJD?.structured_data ?? null,
      resumeRawText: this.activeResume?.raw_text ?? '',
      jdRawText: this.activeJD?.raw_text ?? '',
      resumeFileName: this.activeResume?.file_name ?? null,
      jdFileName: this.activeJD?.file_name ?? null,
      hasProfile: Boolean(this.activeResume),
      hasActiveJD: Boolean(this.activeJD),
      knowledgeMode: this.knowledgeModeEnabled,
    };
  }

  public deleteDocumentsByType(docType: DocType): void {
    this.db.deleteDocumentsByType(docType);
    if (docType === DocType.RESUME) {
      this.activeResume = null;
      this.db.deleteArtifact('cover_letter');
      this.db.deleteArtifact('negotiation_script');
    } else if (docType === DocType.JD) {
      this.activeJD = null;
      this.db.deleteArtifact('cover_letter');
      this.db.deleteArtifact('negotiation_script');
    }
  }

  public async ingestDocument(
    filePath: string,
    docType: DocType,
  ): Promise<{ success: boolean; document?: ProfileDocumentRecord; error?: string }> {
    try {
      const rawText = await readDocumentText(filePath);
      if (!rawText || rawText.length < 20) {
        return { success: false, error: 'Document appears empty or unreadable.' };
      }

      const fileName = path.basename(filePath);
      const structuredData =
        docType === DocType.RESUME
          ? await extractStructuredResume(rawText, this.generateContentFn)
          : await extractStructuredJd(rawText, this.generateContentFn);

      if (docType === DocType.RESUME && !resumeFactsAreUsable(structuredData)) {
        return { success: false, error: 'The résumé could not be parsed into usable profile information. Please upload a text-based PDF or DOCX.' };
      }
      if (docType === DocType.JD && !jdFactsAreUsable(structuredData)) {
        return { success: false, error: 'The job description could not be parsed. Please upload a text-based PDF or DOCX.' };
      }

      const record = this.db.upsertDocument(docType, fileName, rawText, structuredData);
      if (docType === DocType.RESUME) {
        this.activeResume = record;
      } else if (docType === DocType.JD) {
        this.activeJD = record;
      }

      // Trigger core OKF ProfilePackBuilder (fire-and-forget, never throws)
      try {
        const { buildProfilePack } = require('../ProfilePackBuilder');
        if (typeof buildProfilePack === 'function') {
          void Promise.resolve(
            buildProfilePack({
              kind: docType === DocType.RESUME ? 'resume' : 'jd',
              docId: record.id,
              structuredData,
            }),
          ).catch(() => {});
        }
      } catch {
        // optional OKF pack builder
      }

      return { success: true, document: record };
    } catch (err: any) {
      return { success: false, error: err?.message ?? 'Failed to ingest document.' };
    }
  }

  public getCoverLetter(): CoverLetter | null {
    return this.db.getArtifact<CoverLetter>('cover_letter');
  }

  public async generateCoverLetterOnDemand(): Promise<CoverLetter | null> {
    if (!this.activeResume) return null;
    const role = this.activeJD?.structured_data?.title || 'the open role';
    const company = this.activeJD?.structured_data?.company || 'your team';
    const now = new Date().toISOString();

    if (this.generateContentFn) {
      try {
        const prompt = [
          `Write a concise, authentic, high-impact cover letter for ${role} at ${company}.`,
          'Base every claim strictly on the candidate résumé below. Keep it under 320 words.',
          '',
          '=== RÉSUMÉ ===',
          this.activeResume.raw_text.slice(0, 8000),
          this.activeJD ? `\n=== JOB DESCRIPTION ===\n${this.activeJD.raw_text.slice(0, 6000)}` : '',
        ].join('\n');
        const body = (await this.generateContentFn([{ text: prompt }]))?.trim();
        if (body) {
          const letter: CoverLetter = {
            subject: `Application for ${role}${company !== 'your team' ? ` at ${company}` : ''}`,
            body,
            company,
            role,
            generated_at: now,
          };
          this.db.saveArtifact('cover_letter', letter);
          return letter;
        }
      } catch (err: any) {
        console.warn('[KnowledgeOrchestrator] Cover letter generation failed:', err?.message ?? err);
      }
    }

    return null;
  }

  public getNegotiationScript(): NegotiationScript | null {
    return this.db.getArtifact<NegotiationScript>('negotiation_script');
  }

  public async generateNegotiationScriptOnDemand(): Promise<NegotiationScript | null> {
    if (!this.activeResume) return null;
    const role = this.activeJD?.structured_data?.title || 'Target Role';
    const company = this.activeJD?.structured_data?.company || 'Target Company';
    const now = new Date().toISOString();

    if (this.generateContentFn) {
      try {
        const prompt = [
          `Create a practical salary negotiation playbook for ${role} at ${company}.`,
          'Return ONLY valid JSON with this shape:',
          '{"summary":"","anchor_range":"","opening_line":"","value_pillars":[""],"counter_responses":[{"objection":"","response":""}],"closing_line":""}',
          '',
          '=== RÉSUMÉ ===',
          this.activeResume.raw_text.slice(0, 6000),
          this.activeJD ? `\n=== JOB DESCRIPTION ===\n${this.activeJD.raw_text.slice(0, 5000)}` : '',
        ].join('\n');
        const raw = await this.generateContentFn([{ text: prompt }]);
        const match = raw?.match?.(/\{[\s\S]*\}/);
        if (match) {
          const parsed = JSON.parse(match[0]) as Partial<NegotiationScript>;
          const script: NegotiationScript = {
            summary: parsed.summary || `Negotiation strategy for ${role} at ${company}.`,
            anchor_range: parsed.anchor_range,
            opening_line:
              parsed.opening_line ||
              'I am very excited about the role and team, and I would love to discuss total compensation alignment.',
            value_pillars: Array.isArray(parsed.value_pillars) ? parsed.value_pillars : [],
            counter_responses: Array.isArray(parsed.counter_responses) ? parsed.counter_responses : [],
            closing_line:
              parsed.closing_line ||
              'If we can align on the package, I am ready to move forward enthusiastically.',
            generated_at: now,
          };
          this.db.saveArtifact('negotiation_script', script);
          return script;
        }
      } catch (err: any) {
        console.warn('[KnowledgeOrchestrator] Negotiation script generation failed:', err?.message ?? err);
      }
    }

    return null;
  }

  public async processQuestion(question: string): Promise<PromptAssemblyResult | null> {
    if (!this.isKnowledgeMode()) return null;
    const q = (question ?? '').trim();
    if (!q) return null;

    if (BARE_GREETING_RE.test(q)) {
      return {
        isIntroQuestion: true,
        isBareGreeting: true,
        introResponse: 'Hi! Doing well—thanks for having me today.',
      };
    }

    const convCtx = this.conversationContextProvider?.() ?? null;
    const isNegotiation = textHasCompEvidence(q) || Boolean(convCtx?.recentInterviewerComp);

    const contextSections: string[] = [];
    if (this.activeResume) {
      const name = this.activeResume.structured_data?.identity?.name;
      contextSections.push(
        `### Candidate Résumé${name ? ` (${name})` : ''}\n${this.activeResume.raw_text.slice(0, 4500)}`,
      );
    }
    if (this.activeJD) {
      const title = this.activeJD.structured_data?.title;
      const company = this.activeJD.structured_data?.company;
      contextSections.push(
        `### Target Job Description${title ? ` (${title}${company ? ` @ ${company}` : ''})` : ''}\n${this.activeJD.raw_text.slice(0, 3000)}`,
      );

      if (company && this.companyResearchAllowedFn?.() !== false) {
        const dossier = this.companyResearchEngine.getCachedDossier(company);
        if (dossier?.summary) {
          contextSections.push(`### Company Research (${dossier.company})\n${dossier.summary}`);
        }
      }
    }

    const contextBlock = contextSections.join('\n\n');

    if (isNegotiation) {
      const liveCoaching = await this.negotiationTracker.buildLiveCoaching(
        q,
        this.liveCoachingContentFn ?? this.generateContentFn,
        contextBlock,
      );
      return {
        contextBlock,
        liveNegotiationResponse: liveCoaching,
      };
    }

    return {
      factualRecall: true,
      isIntroQuestion: INTRO_QUESTION_RE.test(q),
      contextBlock,
      systemPromptInjection:
        'Ground your answer in the candidate résumé and target role context provided. Speak in first person ("I") naturally and never fabricate employers, dates, or metrics.',
    };
  }
}
