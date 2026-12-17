import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  BookmarkCheck,
  CheckCircle2,
  Clock,
  FileText,
  Globe,
  Loader2,
  Play,
  Sparkles,
  XCircle,
} from 'lucide-react';

export interface RoleInsightPanelProps {
  hasAccess?: boolean;
  onNeedUpgrade?: () => void;
  onGoToProfile?: () => void;
}

interface RoleInsightStatus {
  available: boolean;
  hasResume: boolean;
  hasJobDescription: boolean;
  hasAnalysis: boolean;
  analysing: boolean;
  stage: string | null;
  outdated: boolean;
  outdatedReasons: string[];
  resumeName: string;
  jdTitle: string;
  jdCompany: string;
}

interface RoleInsightRequirement {
  id: string;
  label: string;
  status: 'matched' | 'partial' | 'gap';
  mandatory?: boolean;
  evidence?: string;
  gapAdvice?: string;
  clarificationQuestion?: string;
  userAnswer?: string;
  savedToProfile?: boolean;
}

interface RoleInsightReport {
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
  outdated?: boolean;
}

interface HistoryEntry {
  id: string;
  createdAt: string;
  roleTitle: string;
  company: string;
  fitScore: number;
}

export const RoleInsightPanel: React.FC<RoleInsightPanelProps> = ({ onGoToProfile }) => {
  const api = window.electronAPI as any;

  const [status, setStatus] = useState<RoleInsightStatus | null>(null);
  const [report, setReport] = useState<RoleInsightReport | null>(null);
  const [history, setHistory] = useState<HistoryEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [analysing, setAnalysing] = useState(false);
  const [stage, setStage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // JD import inputs
  const [jdMode, setJdMode] = useState<'none' | 'paste' | 'url'>('none');
  const [jdText, setJdText] = useState('');
  const [jdUrl, setJdUrl] = useState('');
  const [importingJd, setImportingJd] = useState(false);

  const refresh = useCallback(async (analysisId?: string) => {
    if (!api?.roleInsightGetStatus) {
      setLoading(false);
      return;
    }
    try {
      const [st, repRes, histRes] = await Promise.all([
        api.roleInsightGetStatus(),
        api.roleInsightGetReport?.(analysisId) ?? Promise.resolve({ success: false }),
        api.roleInsightListHistory?.() ?? Promise.resolve({ success: false, history: [] }),
      ]);
      setStatus(st);
      setAnalysing(Boolean(st?.analysing));
      setStage(st?.stage ?? null);
      if (repRes?.success) setReport(repRes.report ?? null);
      if (histRes?.success && Array.isArray(histRes.history)) setHistory(histRes.history);
    } catch (err: any) {
      setError(err?.message ?? 'Could not load Role Insight.');
    } finally {
      setLoading(false);
    }
  }, [api]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    if (!api?.onRoleInsightProgress) return;
    const unsub = api.onRoleInsightProgress((payload: { stage: string | null; analysing: boolean }) => {
      setAnalysing(Boolean(payload.analysing));
      setStage(payload.stage ?? null);
      if (!payload.analysing) {
        void refresh();
      }
    });
    return () => unsub?.();
  }, [api, refresh]);

  const handleAnalyse = async () => {
    if (!api?.roleInsightAnalyse) return;
    setError(null);
    setAnalysing(true);
    try {
      const res = await api.roleInsightAnalyse({});
      if (!res?.success) {
        if (!res?.cancelled) setError(res?.error ?? 'Analysis failed.');
      } else if (res.report) {
        setReport(res.report);
        await refresh(res.report.id);
      }
    } catch (err: any) {
      setError(err?.message ?? 'Analysis failed.');
    } finally {
      setAnalysing(false);
      setStage(null);
    }
  };

  const handleCancel = async () => {
    await api?.roleInsightCancel?.();
  };

  const handlePasteJd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!api?.roleInsightPasteJd || !jdText.trim()) return;
    setImportingJd(true);
    setError(null);
    try {
      const res = await api.roleInsightPasteJd(jdText.trim());
      if (!res?.success) {
        setError(res?.error ?? 'Could not save job description.');
        return;
      }
      setJdText('');
      setJdMode('none');
      await refresh();
    } catch (err: any) {
      setError(err?.message ?? 'Could not save job description.');
    } finally {
      setImportingJd(false);
    }
  };

  const handleImportUrl = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!api?.roleInsightImportJdUrl || !jdUrl.trim()) return;
    setImportingJd(true);
    setError(null);
    try {
      const res = await api.roleInsightImportJdUrl(jdUrl.trim());
      if (!res?.success) {
        setError(res?.error ?? 'Could not import job URL.');
        return;
      }
      setJdUrl('');
      setJdMode('none');
      await refresh();
    } catch (err: any) {
      setError(err?.message ?? 'Could not import job URL.');
    } finally {
      setImportingJd(false);
    }
  };

  const handleSaveClaim = async (req: RoleInsightRequirement) => {
    if (!report || !api?.roleInsightSaveToProfile) return;
    const claim = req.userAnswer || req.evidence || `Confirmed experience with: ${req.label}`;
    const res = await api.roleInsightSaveToProfile({
      analysisId: report.id,
      requirementId: req.id,
      claim,
    });
    if (res?.success) {
      await refresh(report.id);
    }
  };

  if (loading) {
    return (
      <div className="flex items-center gap-2 py-6 text-xs text-text-secondary">
        <Loader2 className="h-4 w-4 animate-spin" />
        Loading Role Insight…
      </div>
    );
  }

  return (
    <div className="space-y-4 text-text-primary">
      {/* Source status bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border-subtle bg-bg-card p-3.5">
        <div className="space-y-1 text-xs">
          <div className="flex items-center gap-2">
            <FileText className="h-3.5 w-3.5 text-text-secondary" />
            <span className="font-medium">Résumé:</span>
            {status?.hasResume ? (
              <span className="text-emerald-400">{status.resumeName || 'Loaded'}</span>
            ) : (
              <button
                type="button"
                onClick={onGoToProfile}
                className="text-indigo-400 underline hover:text-indigo-300"
              >
                Upload in Identity
              </button>
            )}
          </div>
          <div className="flex items-center gap-2">
            <Sparkles className="h-3.5 w-3.5 text-text-secondary" />
            <span className="font-medium">Job Description:</span>
            {status?.hasJobDescription ? (
              <span className="text-emerald-400">
                {status.jdTitle}
                {status.jdCompany ? ` · ${status.jdCompany}` : ''}
              </span>
            ) : (
              <span className="text-text-secondary">Not loaded</span>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setJdMode((m) => (m === 'paste' ? 'none' : 'paste'))}
            className="rounded-lg border border-border-subtle bg-bg-primary px-2.5 py-1.5 text-xs font-medium hover:bg-bg-elevated"
          >
            Paste JD
          </button>
          <button
            type="button"
            onClick={() => setJdMode((m) => (m === 'url' ? 'none' : 'url'))}
            className="inline-flex items-center gap-1 rounded-lg border border-border-subtle bg-bg-primary px-2.5 py-1.5 text-xs font-medium hover:bg-bg-elevated"
          >
            <Globe className="h-3.5 w-3.5" />
            Import URL
          </button>
          {analysing ? (
            <button
              type="button"
              onClick={handleCancel}
              className="inline-flex items-center gap-1.5 rounded-lg bg-red-500/20 px-3 py-1.5 text-xs font-medium text-red-300 hover:bg-red-500/30"
            >
              <XCircle className="h-3.5 w-3.5" />
              Cancel
            </button>
          ) : (
            <button
              type="button"
              onClick={handleAnalyse}
              disabled={!status?.hasResume || !status?.hasJobDescription}
              className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-500 px-3 py-1.5 text-xs font-medium text-white hover:bg-indigo-400 disabled:opacity-40"
            >
              <Play className="h-3.5 w-3.5" />
              {report ? 'Re-analyse' : 'Analyse Fit'}
            </button>
          )}
        </div>
      </div>

      {/* JD Paste / URL drawer */}
      {jdMode === 'paste' && (
        <form onSubmit={handlePasteJd} className="space-y-2 rounded-xl border border-border-subtle bg-bg-card p-3.5">
          <label htmlFor="ri-paste-jd" className="block text-xs font-medium text-text-secondary">
            Paste full job description (at least 200 characters)
          </label>
          <textarea
            id="ri-paste-jd"
            rows={5}
            value={jdText}
            onChange={(e) => setJdText(e.target.value)}
            className="w-full rounded-lg border border-border-subtle bg-bg-primary p-2.5 text-xs text-text-primary outline-none"
          />
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setJdMode('none')}
              className="rounded-lg px-2.5 py-1.5 text-xs text-text-secondary"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={importingJd || jdText.trim().length < 200}
              className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-500 px-3 py-1.5 text-xs font-medium text-white disabled:opacity-40"
            >
              {importingJd && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              Save JD
            </button>
          </div>
        </form>
      )}

      {jdMode === 'url' && (
        <form onSubmit={handleImportUrl} className="flex items-end gap-2 rounded-xl border border-border-subtle bg-bg-card p-3.5">
          <div className="flex-1">
            <label htmlFor="ri-jd-url" className="mb-1 block text-xs font-medium text-text-secondary">
              Job posting URL
            </label>
            <input
              id="ri-jd-url"
              type="url"
              value={jdUrl}
              onChange={(e) => setJdUrl(e.target.value)}
              placeholder="https://company.com/careers/role"
              className="w-full rounded-lg border border-border-subtle bg-bg-primary px-3 py-1.5 text-xs text-text-primary outline-none"
              required
            />
          </div>
          <button
            type="submit"
            disabled={importingJd || !jdUrl.trim()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-500 px-3 py-1.5 text-xs font-medium text-white disabled:opacity-40"
          >
            {importingJd && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            Import
          </button>
        </form>
      )}

      {error && (
        <div className="flex items-center gap-2 rounded-lg border border-red-500/20 bg-red-500/10 px-3.5 py-2 text-xs text-red-400">
          <AlertCircle className="h-3.5 w-3.5 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {analysing && (
        <div className="flex items-center gap-2.5 rounded-xl border border-indigo-500/20 bg-indigo-500/10 px-4 py-3 text-xs text-indigo-300">
          <Loader2 className="h-4 w-4 animate-spin shrink-0" />
          <span>{stage || 'Analysing role alignment…'}</span>
        </div>
      )}

      {/* Report view */}
      {report && (
        <div className="space-y-4">
          {/* Score & Summary */}
          <div className="flex items-start justify-between gap-4 rounded-xl border border-border-subtle bg-bg-card p-4">
            <div className="space-y-1">
              <div className="text-sm font-semibold">
                {report.roleTitle}
                {report.company ? <span className="font-normal text-text-secondary"> · {report.company}</span> : null}
              </div>
              <p className="text-xs leading-relaxed text-text-secondary">{report.summary}</p>
            </div>
            <div className="shrink-0 rounded-xl bg-bg-primary px-3.5 py-2 text-center">
              <div className="text-xl font-bold text-indigo-400">{report.fitScore}%</div>
              <div className="text-[10px] uppercase tracking-wider text-text-secondary">Fit</div>
            </div>
          </div>

          {/* Strengths & Gaps */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="rounded-xl border border-border-subtle bg-bg-card p-3.5">
              <h4 className="mb-2 text-xs font-semibold text-emerald-400">Strengths</h4>
              <ul className="space-y-1.5 text-xs text-text-secondary">
                {report.strengths.length > 0 ? (
                  report.strengths.map((s, i) => <li key={i}>• {s}</li>)
                ) : (
                  <li>No highlights extracted yet.</li>
                )}
              </ul>
            </div>
            <div className="rounded-xl border border-border-subtle bg-bg-card p-3.5">
              <h4 className="mb-2 text-xs font-semibold text-amber-400">Gaps to Prepare</h4>
              <ul className="space-y-1.5 text-xs text-text-secondary">
                {report.gaps.length > 0 ? (
                  report.gaps.map((g, i) => <li key={i}>• {g}</li>)
                ) : (
                  <li>No major gaps identified.</li>
                )}
              </ul>
            </div>
          </div>

          {/* Requirements breakdown */}
          {report.requirements.length > 0 && (
            <div className="rounded-xl border border-border-subtle bg-bg-card p-4">
              <h4 className="mb-2.5 text-xs font-semibold">Requirements Breakdown</h4>
              <ul className="divide-y divide-border-subtle">
                {report.requirements.map((req) => (
                  <li key={req.id} className="py-2.5 text-xs">
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-start gap-2">
                        {req.status === 'matched' ? (
                          <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-400" />
                        ) : req.status === 'partial' ? (
                          <Clock className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-400" />
                        ) : (
                          <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-red-400" />
                        )}
                        <div>
                          <div className="font-medium text-text-primary">{req.label}</div>
                          {req.evidence && <div className="mt-0.5 text-[11px] text-text-secondary">{req.evidence}</div>}
                          {req.gapAdvice && req.status !== 'matched' && (
                            <div className="mt-0.5 text-[11px] text-amber-300/90">{req.gapAdvice}</div>
                          )}
                        </div>
                      </div>
                      {!req.savedToProfile && req.evidence && (
                        <button
                          type="button"
                          onClick={() => handleSaveClaim(req)}
                          title="Save confirmed evidence to profile"
                          className="inline-flex shrink-0 items-center gap-1 rounded-md border border-border-subtle px-2 py-1 text-[11px] text-text-secondary hover:bg-bg-elevated hover:text-text-primary"
                        >
                          <BookmarkCheck className="h-3 w-3" />
                          Save
                        </button>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {/* Likely interview questions */}
          {report.likelyQuestions.length > 0 && (
            <div className="rounded-xl border border-border-subtle bg-bg-card p-4">
              <h4 className="mb-2.5 text-xs font-semibold">Likely Interview Questions</h4>
              <ul className="space-y-2.5 text-xs">
                {report.likelyQuestions.map((q, idx) => (
                  <li key={idx} className="rounded-lg bg-bg-primary p-2.5">
                    <div className="font-medium text-text-primary">{q.question}</div>
                    {q.tip && <div className="mt-1 text-[11px] text-text-secondary">{q.tip}</div>}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}

      {/* History */}
      {history.length > 1 && (
        <div className="rounded-xl border border-border-subtle bg-bg-card p-3.5">
          <h4 className="mb-2 text-xs font-semibold text-text-secondary">Recent Analyses</h4>
          <div className="flex flex-wrap gap-2">
            {history.slice(0, 6).map((h) => (
              <button
                key={h.id}
                type="button"
                onClick={() => refresh(h.id)}
                className={`rounded-lg border px-2.5 py-1 text-[11px] transition ${
                  report?.id === h.id
                    ? 'border-indigo-400/50 bg-indigo-500/15 text-indigo-300'
                    : 'border-border-subtle bg-bg-primary text-text-secondary hover:text-text-primary'
                }`}
              >
                {h.roleTitle} ({h.fitScore}%)
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
