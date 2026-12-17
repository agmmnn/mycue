// electron/services/knowledge/profile/RoleInsightService.ts
//
// Compares the active Résumé against the active Job Description to produce
// a structured fit report: score, strengths, gaps, likely interview questions,
// clarifications, and persisted history in SQLite.

import crypto from 'node:crypto';
import type { GenerateContentFn, ProfileDocumentRecord } from './types';

export interface RoleInsightRequirement {
  id: string;
  label: string;
  status: 'matched' | 'partial' | 'gap';
  mandatory?: boolean;
  evidence?: string;
  gapAdvice?: string;
  clarificationQuestion?: string;
  userAnswer?: string;
  userCorrection?: string;
  savedToProfile?: boolean;
}

export interface RoleInsightReport {
  id: string;
  createdAt: string;
  roleTitle: string;
  company: string;
  fitScore: number;
  summary: string;
  strengths: string[];
  gaps: string[];
  requirements: RoleInsightRequirement[];
  likelyQuestions: Array<{ question: string; focus: string; tip: string }>;
  sourceSignature: string;
  outdated?: boolean;
}

export interface RoleInsightSourceReader {
  getActiveResume(): ProfileDocumentRecord | null;
  getActiveJD(): ProfileDocumentRecord | null;
  getGenerateContentFn(): GenerateContentFn | null;
  appendProfileNote?(claim: string): void;
}

export class AnalysisCancelledError extends Error {
  constructor() {
    super('Analysis cancelled.');
    this.name = 'AnalysisCancelledError';
  }
}

export class MissingSourceError extends Error {
  public readonly missing: string[];
  constructor(missing: string[]) {
    super(`Missing required sources: ${missing.join(', ')}`);
    this.name = 'MissingSourceError';
    this.missing = missing;
  }
}

export class RoleInsightService {
  private readonly db: any;
  private readonly sources: RoleInsightSourceReader;
  private analysing = false;
  private stage: string | null = null;
  private cancelRequested = false;
  private lastError: { message: string; diagnosticId: string } | null = null;
  private lastAutoRefreshSig = '';

  constructor(sqliteDb: any, sources: RoleInsightSourceReader) {
    this.db = sqliteDb;
    this.sources = sources;
    this.ensureSchema();
  }

  private ensureSchema(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS role_insight_reports (
        id TEXT PRIMARY KEY,
        role_title TEXT NOT NULL,
        company TEXT NOT NULL,
        fit_score INTEGER NOT NULL,
        source_signature TEXT NOT NULL,
        report_json TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_role_insight_created
        ON role_insight_reports(created_at DESC);
    `);
  }

  private currentSourceSignature(): string {
    const r = this.sources.getActiveResume();
    const j = this.sources.getActiveJD();
    const raw = `${r?.id ?? 'none'}:${r?.updated_at ?? ''}|${j?.id ?? 'none'}:${j?.updated_at ?? ''}`;
    return crypto.createHash('sha1').update(raw).digest('hex').slice(0, 16);
  }

  public getLastError() {
    return this.lastError;
  }

  public getStatus() {
    const resume = this.sources.getActiveResume();
    const jd = this.sources.getActiveJD();
    const latest = this.getReport();
    const sig = this.currentSourceSignature();
    const outdated = Boolean(latest && latest.sourceSignature !== sig);
    const outdatedReasons = outdated ? ['Profile or job description was updated since this report was created.'] : [];

    return {
      hasResume: Boolean(resume),
      hasJobDescription: Boolean(jd),
      hasAnalysis: Boolean(latest),
      analysing: this.analysing,
      stage: this.stage,
      outdated,
      outdatedReasons,
      resumeName: resume?.structured_data?.identity?.name || resume?.file_name || '',
      jdTitle: jd?.structured_data?.title || jd?.file_name || '',
      jdCompany: jd?.structured_data?.company || '',
    };
  }

  public getReport(analysisId?: string): RoleInsightReport | null {
    const row = analysisId
      ? this.db.prepare('SELECT report_json FROM role_insight_reports WHERE id = ?').get(analysisId)
      : this.db.prepare('SELECT report_json FROM role_insight_reports ORDER BY created_at DESC LIMIT 1').get();
    if (!row?.report_json) return null;
    try {
      const report = JSON.parse(row.report_json) as RoleInsightReport;
      report.outdated = report.sourceSignature !== this.currentSourceSignature();
      return report;
    } catch {
      return null;
    }
  }

  public listHistory(limit = 20): Array<{ id: string; createdAt: string; roleTitle: string; company: string; fitScore: number }> {
    const rows = this.db
      .prepare(
        `SELECT id, created_at, role_title, company, fit_score
         FROM role_insight_reports
         ORDER BY created_at DESC
         LIMIT ?`,
      )
      .all(limit);
    return (rows ?? []).map((r: any) => ({
      id: r.id,
      createdAt: r.created_at,
      roleTitle: r.role_title,
      company: r.company,
      fitScore: r.fit_score,
    }));
  }

  public cancel(): void {
    if (this.analysing) {
      this.cancelRequested = true;
    }
  }

  public maybeAutoRefresh(): boolean {
    if (this.analysing) return false;
    const sig = this.currentSourceSignature();
    if (sig === this.lastAutoRefreshSig) return false;
    const resume = this.sources.getActiveResume();
    const jd = this.sources.getActiveJD();
    if (!resume || !jd) return false;
    this.lastAutoRefreshSig = sig;
    void this.analyse({}).catch(() => { /* background refresh */ });
    return true;
  }

  public async analyse(_options: { jobUrl?: string; skipExternalVerification?: boolean } = {}): Promise<RoleInsightReport> {
    const resume = this.sources.getActiveResume();
    const jd = this.sources.getActiveJD();
    const missing: string[] = [];
    if (!resume) missing.push('resume');
    if (!jd) missing.push('job_description');
    if (missing.length > 0) {
      throw new MissingSourceError(missing);
    }

    this.analysing = true;
    this.cancelRequested = false;
    this.lastError = null;
    this.stage = 'Reading résumé and job description';

    try {
      const checkCancel = () => {
        if (this.cancelRequested) throw new AnalysisCancelledError();
      };

      checkCancel();
      this.stage = 'Comparing requirements against your experience';

      const roleTitle = jd!.structured_data?.title || jd!.file_name || 'Target Role';
      const company = jd!.structured_data?.company || 'Target Company';
      const sig = this.currentSourceSignature();
      const id = `ri_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
      const now = new Date().toISOString();

      const generateFn = this.sources.getGenerateContentFn();
      let report: RoleInsightReport | null = null;

      if (generateFn) {
        const prompt = [
          'Analyze how well the candidate résumé matches the target job description.',
          'Return ONLY valid JSON with this exact shape:',
          '{"fitScore":0-100,"summary":"","strengths":[""],"gaps":[""],"requirements":[{"id":"req_1","label":"","status":"matched|partial|gap","mandatory":true,"evidence":"","gapAdvice":"","clarificationQuestion":""}],"likelyQuestions":[{"question":"","focus":"","tip":""}]}',
          'Be grounded strictly in the provided résumé and JD. Do not invent candidate experience.',
          '',
          '=== RÉSUMÉ ===',
          (resume!.raw_text || JSON.stringify(resume!.structured_data)).slice(0, 9000),
          '',
          '=== JOB DESCRIPTION ===',
          (jd!.raw_text || JSON.stringify(jd!.structured_data)).slice(0, 9000),
        ].join('\n');

        checkCancel();
        this.stage = 'Synthesizing fit score, gaps, and interview prep';
        const raw = await generateFn([{ text: prompt }]);
        checkCancel();

        const match = raw?.match?.(/\{[\s\S]*\}/);
        if (match) {
          const parsed = JSON.parse(match[0]) as any;
          const fitScore = Math.max(0, Math.min(100, Math.round(Number(parsed.fitScore) || 70)));
          const requirements: RoleInsightRequirement[] = Array.isArray(parsed.requirements)
            ? parsed.requirements.map((req: any, idx: number) => ({
                id: typeof req?.id === 'string' && req.id ? req.id : `req_${idx + 1}`,
                label: String(req?.label ?? 'Requirement'),
                status: req?.status === 'matched' || req?.status === 'partial' || req?.status === 'gap' ? req.status : 'partial',
                mandatory: Boolean(req?.mandatory),
                evidence: typeof req?.evidence === 'string' ? req.evidence : '',
                gapAdvice: typeof req?.gapAdvice === 'string' ? req.gapAdvice : '',
                clarificationQuestion: typeof req?.clarificationQuestion === 'string' ? req.clarificationQuestion : '',
              }))
            : [];

          report = {
            id,
            createdAt: now,
            roleTitle,
            company,
            fitScore,
            summary: typeof parsed.summary === 'string' ? parsed.summary : '',
            strengths: Array.isArray(parsed.strengths) ? parsed.strengths.map(String) : [],
            gaps: Array.isArray(parsed.gaps) ? parsed.gaps.map(String) : [],
            requirements,
            likelyQuestions: Array.isArray(parsed.likelyQuestions)
              ? parsed.likelyQuestions.map((q: any) => ({
                  question: String(q?.question ?? ''),
                  focus: String(q?.focus ?? ''),
                  tip: String(q?.tip ?? ''),
                }))
              : [],
            sourceSignature: sig,
            outdated: false,
          };
        }
      }

      if (!report) {
        report = this.buildHeuristicReport(id, now, roleTitle, company, sig, resume!, jd!);
      }

      this.saveReport(report);
      this.lastAutoRefreshSig = sig;
      return report;
    } catch (err: any) {
      if (err?.name !== 'AnalysisCancelledError' && err?.name !== 'MissingSourceError') {
        this.lastError = {
          message: err?.message || 'Role Insight analysis failed.',
          diagnosticId: `ri_err_${Date.now()}`,
        };
      }
      throw err;
    } finally {
      this.analysing = false;
      this.stage = null;
      this.cancelRequested = false;
    }
  }

  private buildHeuristicReport(
    id: string,
    createdAt: string,
    roleTitle: string,
    company: string,
    sourceSignature: string,
    resume: ProfileDocumentRecord,
    jd: ProfileDocumentRecord,
  ): RoleInsightReport {
    const resumeText = (resume.raw_text || '').toLowerCase();
    const reqs: string[] = Array.isArray(jd.structured_data?.requirements) ? jd.structured_data.requirements : [];
    const items: RoleInsightRequirement[] = reqs.slice(0, 10).map((label, idx) => {
      const tokens = label
        .toLowerCase()
        .split(/[^a-z0-9+#.]+/)
        .filter((t) => t.length >= 4);
      const hits = tokens.filter((t) => resumeText.includes(t));
      const ratio = tokens.length ? hits.length / tokens.length : 0;
      const status = ratio >= 0.45 ? 'matched' : ratio >= 0.2 ? 'partial' : 'gap';
      return {
        id: `req_${idx + 1}`,
        label,
        status,
        mandatory: idx < 5,
        evidence: hits.length ? `Matched keywords: ${hits.slice(0, 5).join(', ')}` : '',
        gapAdvice: status === 'gap' ? 'Prepare a concrete example or transferable skill story for this requirement.' : '',
      };
    });

    const matched = items.filter((i) => i.status === 'matched').length;
    const partial = items.filter((i) => i.status === 'partial').length;
    const fitScore = items.length ? Math.round(((matched + partial * 0.5) / items.length) * 100) : 65;

    return {
      id,
      createdAt,
      roleTitle,
      company,
      fitScore,
      summary: `Keyword-based comparison for ${roleTitle} at ${company}. Configure an LLM provider for deeper semantic analysis.`,
      strengths: items.filter((i) => i.status === 'matched').map((i) => i.label).slice(0, 5),
      gaps: items.filter((i) => i.status === 'gap').map((i) => i.label).slice(0, 5),
      requirements: items,
      likelyQuestions: [
        {
          question: `Walk me through your most relevant experience for ${roleTitle}.`,
          focus: 'Role alignment',
          tip: 'Lead with measurable impact and system ownership.',
        },
      ],
      sourceSignature,
      outdated: false,
    };
  }

  private saveReport(report: RoleInsightReport): void {
    this.db
      .prepare(
        `INSERT INTO role_insight_reports (id, role_title, company, fit_score, source_signature, report_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           fit_score = excluded.fit_score,
           report_json = excluded.report_json`,
      )
      .run(
        report.id,
        report.roleTitle,
        report.company,
        report.fitScore,
        report.sourceSignature,
        JSON.stringify(report),
        report.createdAt,
      );
  }

  public applyCorrection(args: {
    analysisId: string;
    requirementId: string | null;
    kind: string;
    detail?: string;
    evidenceText?: string;
  }): RoleInsightReport | null {
    const report = this.getReport(args.analysisId);
    if (!report) return null;
    if (args.requirementId) {
      const req = report.requirements.find((r) => r.id === args.requirementId);
      if (req) {
        if (args.kind === 'mark_matched') req.status = 'matched';
        else if (args.kind === 'mark_partial') req.status = 'partial';
        else if (args.kind === 'mark_gap') req.status = 'gap';
        if (args.evidenceText) req.evidence = args.evidenceText;
        if (args.detail) req.userCorrection = args.detail;
      }
    }
    this.saveReport(report);
    return report;
  }

  public answerClarification(args: {
    analysisId: string;
    requirementId: string;
    answer: string;
    detail?: string;
  }): RoleInsightReport | null {
    const report = this.getReport(args.analysisId);
    if (!report) return null;
    const req = report.requirements.find((r) => r.id === args.requirementId);
    if (req) {
      req.userAnswer = args.detail ? `${args.answer}: ${args.detail}` : args.answer;
      if (/^(?:yes|have|matched)/i.test(args.answer)) {
        req.status = 'matched';
      }
    }
    this.saveReport(report);
    return report;
  }

  public async saveToProfile(args: {
    analysisId: string;
    requirementId: string;
    claim: string;
  }): Promise<{ success: boolean; saved?: boolean; error?: string }> {
    const report = this.getReport(args.analysisId);
    if (!report) return { success: false, error: 'Analysis not found.' };
    const req = report.requirements.find((r) => r.id === args.requirementId);
    if (req) {
      req.savedToProfile = true;
      req.evidence = req.evidence ? `${req.evidence}\n${args.claim}` : args.claim;
    }
    this.sources.appendProfileNote?.(args.claim);
    this.saveReport(report);
    return { success: true, saved: true };
  }
}
