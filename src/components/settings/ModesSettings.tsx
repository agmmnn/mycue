import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Check,
  FileText,
  Layers,
  Loader2,
  Plus,
  RefreshCw,
  Save,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';

export interface ModesSettingsProps {
  onClose: () => void;
  isPremium?: boolean;
  isLoaded?: boolean;
  isTrialActive?: boolean;
  onOpenNativelyAPI?: () => void;
}

interface ModeItem {
  id: string;
  name: string;
  templateType: string;
  customContext: string;
  isActive: boolean;
  isBuiltin?: boolean;
  createdAt: string;
  referenceFileCount: number;
}

interface ReferenceFileItem {
  id: string;
  modeId: string;
  fileName: string;
  content: string;
  createdAt: string;
}

interface FileIndexStatus {
  fileId: string;
  fileName: string;
  status: string;
  chunkCount: number;
}

interface NoteSectionItem {
  id: string;
  modeId: string;
  title: string;
  description: string;
  sortOrder: number;
}

const TEMPLATE_OPTIONS: Array<{ value: string; label: string }> = [
  { value: 'general', label: 'General' },
  { value: 'technical-interview', label: 'Technical Interview' },
  { value: 'looking-for-work', label: 'Looking for work' },
  { value: 'team-meet', label: 'Team Meet' },
  { value: 'sales', label: 'Sales' },
  { value: 'recruiting', label: 'Recruiting' },
  { value: 'lecture', label: 'Lecture' },
  { value: 'seminar', label: 'Seminar' },
  { value: 'call-center', label: 'Call Center' },
];

const TEMPLATE_LABEL_MAP = new Map(TEMPLATE_OPTIONS.map((t) => [t.value, t.label]));

const ModesSettings: React.FC<ModesSettingsProps> = ({ onClose }) => {
  const api = window.electronAPI;

  const [modes, setModes] = useState<ModeItem[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  // Editor form state
  const [name, setName] = useState('');
  const [templateType, setTemplateType] = useState('general');
  const [customContext, setCustomContext] = useState('');
  const [saving, setSaving] = useState(false);

  // Reference files & indexing
  const [refFiles, setRefFiles] = useState<ReferenceFileItem[]>([]);
  const [fileStatuses, setFileStatuses] = useState<Record<string, FileIndexStatus>>({});
  const [uploadingFile, setUploadingFile] = useState(false);
  const [regeneratingFileId, setRegeneratingFileId] = useState<string | null>(null);

  // Note sections
  const [noteSections, setNoteSections] = useState<NoteSectionItem[]>([]);
  const [newSectionTitle, setNewSectionTitle] = useState('');
  const [newSectionDesc, setNewSectionDesc] = useState('');
  const [addingSection, setAddingSection] = useState(false);

  // Create / Generate from Brief panel
  const [createModePanel, setCreateModePanel] = useState<'none' | 'manual' | 'brief'>('none');
  const [newModeName, setNewModeName] = useState('');
  const [newModeTemplate, setNewModeTemplate] = useState('general');
  const [briefText, setBriefText] = useState('');
  const [creating, setCreating] = useState(false);

  const selectedMode = useMemo(
    () => modes.find((m) => m.id === selectedId) ?? null,
    [modes, selectedId],
  );

  const isBuiltinSelected = useMemo(() => {
    if (!selectedMode) return false;
    return Boolean(selectedMode.isBuiltin) || selectedMode.id.startsWith('mode_builtin_');
  }, [selectedMode]);

  const isDirty = useMemo(() => {
    if (!selectedMode) return false;
    return (
      name !== selectedMode.name ||
      templateType !== selectedMode.templateType ||
      customContext !== (selectedMode.customContext ?? '')
    );
  }, [selectedMode, name, templateType, customContext]);

  const flashStatus = useCallback((msg: string) => {
    setStatusMessage(msg);
    window.setTimeout(() => {
      setStatusMessage((prev) => (prev === msg ? null : prev));
    }, 2500);
  }, []);

  const loadModes = useCallback(
    async (preferId?: string | null) => {
      if (!api?.modesGetAll) {
        setLoading(false);
        return;
      }
      try {
        const list = (await api.modesGetAll()) ?? [];
        setModes(list);
        setSelectedId((prev) => {
          if (preferId && list.some((m) => m.id === preferId)) return preferId;
          if (prev && list.some((m) => m.id === prev)) return prev;
          const active = list.find((m) => m.isActive);
          return active?.id ?? list[0]?.id ?? null;
        });
      } catch (err: any) {
        setError(err?.message ?? 'Failed to load modes.');
      } finally {
        setLoading(false);
      }
    },
    [api],
  );

  const loadModeDetails = useCallback(
    async (modeId: string) => {
      if (!api) return;
      try {
        const [files, statusRes, sections] = await Promise.all([
          api.modesGetReferenceFiles?.(modeId) ?? Promise.resolve([]),
          api.modesGetReferenceFileStatus?.(modeId) ?? Promise.resolve({ success: false }),
          api.modesGetNoteSections?.(modeId) ?? Promise.resolve([]),
        ]);
        setRefFiles(Array.isArray(files) ? files : []);
        const statusMap: Record<string, FileIndexStatus> = {};
        if (statusRes?.success && Array.isArray(statusRes.statuses)) {
          for (const st of statusRes.statuses) statusMap[st.fileId] = st;
        }
        setFileStatuses(statusMap);
        setNoteSections(Array.isArray(sections) ? sections : []);
      } catch (err: any) {
        console.warn('[ModesSettings] Failed to load mode details:', err);
      }
    },
    [api],
  );

  useEffect(() => {
    void loadModes();
  }, [loadModes]);

  useEffect(() => {
    if (!selectedMode) return;
    setName(selectedMode.name);
    setTemplateType(selectedMode.templateType);
    setCustomContext(selectedMode.customContext ?? '');
    setError(null);
    void loadModeDetails(selectedMode.id);
  }, [selectedMode, loadModeDetails]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  useEffect(() => {
    if (!api?.onModeFileIndexStatus || !selectedId) return;
    const unsub = api.onModeFileIndexStatus((data) => {
      if (data.modeId === selectedId) {
        void loadModeDetails(selectedId);
      }
    });
    return () => unsub?.();
  }, [api, selectedId, loadModeDetails]);

  const handleSave = async () => {
    if (!selectedMode || !api?.modesUpdate) return;
    setSaving(true);
    setError(null);
    try {
      const updates: { name?: string; templateType?: string; customContext?: string } = {
        name: name.trim() || selectedMode.name,
        customContext,
      };
      if (!isBuiltinSelected) {
        updates.templateType = templateType;
      }
      const res = await api.modesUpdate(selectedMode.id, updates);
      if (!res?.success) {
        setError(res?.error ?? 'Could not save mode.');
      } else {
        await loadModes(selectedMode.id);
        flashStatus('Saved');
      }
    } catch (err: any) {
      setError(err?.message ?? 'Could not save mode.');
    } finally {
      setSaving(false);
    }
  };

  const handleSetActive = async (modeId: string) => {
    if (!api?.modesSetActive) return;
    setError(null);
    try {
      const res = await api.modesSetActive(modeId);
      if (!res?.success) {
        setError(res?.error ?? 'Could not activate mode.');
        return;
      }
      await loadModes(modeId);
      flashStatus('Active mode updated');
    } catch (err: any) {
      setError(err?.message ?? 'Could not activate mode.');
    }
  };

  const handleDeleteMode = async () => {
    if (!selectedMode || isBuiltinSelected || !api?.modesDelete) return;
    setError(null);
    try {
      const res = await api.modesDelete(selectedMode.id);
      if (!res?.success) {
        setError(res?.error ?? 'Could not delete mode.');
        return;
      }
      await loadModes(null);
      flashStatus('Mode deleted');
    } catch (err: any) {
      setError(err?.message ?? 'Could not delete mode.');
    }
  };

  const handleCreateManual = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!api?.modesCreate || !newModeName.trim()) return;
    setCreating(true);
    setError(null);
    try {
      const res = await api.modesCreate({
        name: newModeName.trim(),
        templateType: newModeTemplate,
      });
      if (!res?.success) {
        setError(res?.error ?? 'Could not create mode.');
        return;
      }
      setNewModeName('');
      setCreateModePanel('none');
      await loadModes(res.mode?.id ?? null);
      flashStatus('Mode created');
    } catch (err: any) {
      setError(err?.message ?? 'Could not create mode.');
    } finally {
      setCreating(false);
    }
  };

  const handleGenerateFromBrief = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!api?.modesGenerateFromBrief || !briefText.trim()) return;
    setCreating(true);
    setError(null);
    try {
      const res = await api.modesGenerateFromBrief({
        brief: briefText.trim(),
        persist: true,
      });
      if (!res?.success) {
        setError(res?.error ?? 'Could not generate mode from brief.');
        return;
      }
      setBriefText('');
      setCreateModePanel('none');
      await loadModes(res.mode?.id ?? null);
      flashStatus('Mode generated');
    } catch (err: any) {
      setError(err?.message ?? 'Could not generate mode from brief.');
    } finally {
      setCreating(false);
    }
  };

  const handleUploadFile = async () => {
    if (!selectedMode || !api?.modesUploadReferenceFile) return;
    setUploadingFile(true);
    setError(null);
    try {
      const res = await api.modesUploadReferenceFile(selectedMode.id);
      if (res?.cancelled) return;
      if (!res?.success) {
        setError(res?.error ?? 'Could not upload reference file.');
        return;
      }
      await Promise.all([loadModes(selectedMode.id), loadModeDetails(selectedMode.id)]);
      flashStatus('Reference file added');
    } catch (err: any) {
      setError(err?.message ?? 'Could not upload reference file.');
    } finally {
      setUploadingFile(false);
    }
  };

  const handleDeleteFile = async (fileId: string) => {
    if (!selectedMode || !api?.modesDeleteReferenceFile) return;
    setError(null);
    try {
      const res = await api.modesDeleteReferenceFile(fileId);
      if (!res?.success) {
        setError(res?.error ?? 'Could not delete reference file.');
        return;
      }
      await Promise.all([loadModes(selectedMode.id), loadModeDetails(selectedMode.id)]);
    } catch (err: any) {
      setError(err?.message ?? 'Could not delete reference file.');
    }
  };

  const handleRegeneratePack = async (file: ReferenceFileItem) => {
    if (!selectedMode || !api?.knowledgeRegeneratePack) return;
    setRegeneratingFileId(file.id);
    setError(null);
    try {
      const res = await api.knowledgeRegeneratePack({
        fileId: file.id,
        modeId: selectedMode.id,
        fileName: file.fileName,
      });
      if (!res?.success) {
        setError(res?.error ?? 'Could not regenerate knowledge pack.');
        return;
      }
      await loadModeDetails(selectedMode.id);
      flashStatus('Knowledge pack refreshed');
    } catch (err: any) {
      setError(err?.message ?? 'Could not regenerate knowledge pack.');
    } finally {
      setRegeneratingFileId(null);
    }
  };

  const handleAddNoteSection = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedMode || !api?.modesAddNoteSection || !newSectionTitle.trim()) return;
    setAddingSection(true);
    setError(null);
    try {
      const res = await api.modesAddNoteSection(
        selectedMode.id,
        newSectionTitle.trim(),
        newSectionDesc.trim(),
      );
      if (!res?.success) {
        setError(res?.error ?? 'Could not add note section.');
        return;
      }
      setNewSectionTitle('');
      setNewSectionDesc('');
      await loadModeDetails(selectedMode.id);
    } catch (err: any) {
      setError(err?.message ?? 'Could not add note section.');
    } finally {
      setAddingSection(false);
    }
  };

  const handleDeleteNoteSection = async (sectionId: string) => {
    if (!selectedMode || !api?.modesDeleteNoteSection) return;
    try {
      const res = await api.modesDeleteNoteSection(sectionId);
      if (!res?.success) {
        setError(res?.error ?? 'Could not delete note section.');
        return;
      }
      await loadModeDetails(selectedMode.id);
    } catch (err: any) {
      setError(err?.message ?? 'Could not delete note section.');
    }
  };

  return (
    <div className="modes-manager-root flex h-full w-full flex-col overflow-hidden bg-bg-primary text-text-primary">
      {/* Header */}
      <div className="flex shrink-0 items-center justify-between border-b border-border-subtle px-5 py-3.5">
        <div className="flex items-center gap-2.5">
          <Layers className="h-4 w-4 text-text-secondary" />
          <h2 className="text-sm font-semibold tracking-tight">Modes</h2>
          {statusMessage && (
            <span className="rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-xs font-medium text-emerald-400">
              {statusMessage}
            </span>
          )}
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setCreateModePanel((p) => (p === 'brief' ? 'none' : 'brief'))}
            className="inline-flex items-center gap-1.5 rounded-lg border border-border-subtle bg-bg-card px-2.5 py-1.5 text-xs font-medium text-text-primary transition hover:bg-bg-elevated"
          >
            <Sparkles className="h-3.5 w-3.5" />
            Generate from Brief
          </button>
          <button
            type="button"
            onClick={() => setCreateModePanel((p) => (p === 'manual' ? 'none' : 'manual'))}
            className="inline-flex items-center gap-1.5 rounded-lg bg-white/10 px-2.5 py-1.5 text-xs font-medium text-text-primary transition hover:bg-white/15"
          >
            <Plus className="h-3.5 w-3.5" />
            New Mode
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Modes"
            className="rounded-lg p-1.5 text-text-secondary transition hover:bg-bg-elevated hover:text-text-primary"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Inline Create / Brief Drawer */}
      {createModePanel !== 'none' && (
        <div className="shrink-0 border-b border-border-subtle bg-bg-card px-5 py-3.5">
          {createModePanel === 'manual' ? (
            <form onSubmit={handleCreateManual} className="flex flex-wrap items-end gap-3">
              <div className="min-w-[200px] flex-1">
                <label className="mb-1 block text-xs text-text-secondary">Mode name</label>
                <input
                  type="text"
                  value={newModeName}
                  onChange={(e) => setNewModeName(e.target.value)}
                  placeholder="e.g., Architecture Review"
                  className="w-full rounded-lg border border-border-subtle bg-bg-primary px-3 py-1.5 text-xs text-text-primary outline-none focus:border-white/30"
                  required
                />
              </div>
              <div className="w-48">
                <label className="mb-1 block text-xs text-text-secondary">Base template</label>
                <select
                  value={newModeTemplate}
                  onChange={(e) => setNewModeTemplate(e.target.value)}
                  className="w-full rounded-lg border border-border-subtle bg-bg-primary px-2.5 py-1.5 text-xs text-text-primary outline-none"
                >
                  {TEMPLATE_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="submit"
                  disabled={creating || !newModeName.trim()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-500 px-3 py-1.5 text-xs font-medium text-white transition hover:bg-indigo-400 disabled:opacity-50"
                >
                  {creating && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  Create
                </button>
                <button
                  type="button"
                  onClick={() => setCreateModePanel('none')}
                  className="rounded-lg px-2.5 py-1.5 text-xs text-text-secondary hover:text-text-primary"
                >
                  Cancel
                </button>
              </div>
            </form>
          ) : (
            <form onSubmit={handleGenerateFromBrief} className="space-y-2.5">
              <label className="block text-xs text-text-secondary">
                Describe the meeting or workflow — AI will draft the mode instructions and rules
              </label>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={briefText}
                  onChange={(e) => setBriefText(e.target.value)}
                  placeholder="e.g., Weekly product roadmap sync with engineering leads, focus on scope & risks"
                  className="flex-1 rounded-lg border border-border-subtle bg-bg-primary px-3 py-1.5 text-xs text-text-primary outline-none focus:border-white/30"
                  required
                />
                <button
                  type="submit"
                  disabled={creating || !briefText.trim()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-500 px-3 py-1.5 text-xs font-medium text-white transition hover:bg-indigo-400 disabled:opacity-50"
                >
                  {creating ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
                  Generate
                </button>
                <button
                  type="button"
                  onClick={() => setCreateModePanel('none')}
                  className="rounded-lg px-2.5 py-1.5 text-xs text-text-secondary hover:text-text-primary"
                >
                  Cancel
                </button>
              </div>
            </form>
          )}
        </div>
      )}

      {error && (
        <div className="shrink-0 border-b border-red-500/20 bg-red-500/10 px-5 py-2 text-xs text-red-400">
          {error}
        </div>
      )}

      {/* Body */}
      <div className="flex min-h-0 flex-1">
        {/* Mode list sidebar */}
        <aside className="w-60 shrink-0 overflow-y-auto border-r border-border-subtle p-2.5">
          {loading ? (
            <div className="flex items-center gap-2 px-3 py-4 text-xs text-text-secondary">
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              Loading modes…
            </div>
          ) : modes.length === 0 ? (
            <div className="px-3 py-4 text-xs text-text-secondary">No modes yet.</div>
          ) : (
            <ul className="space-y-1">
              {modes.map((mode) => {
                const selected = mode.id === selectedId;
                return (
                  <li key={mode.id}>
                    <button
                      type="button"
                      onClick={() => setSelectedId(mode.id)}
                      className={`flex w-full items-center justify-between rounded-lg px-3 py-2 text-left text-xs transition ${
                        selected
                          ? 'bg-bg-elevated font-medium text-text-primary'
                          : 'text-text-secondary hover:bg-bg-card hover:text-text-primary'
                      }`}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="truncate">{mode.name}</div>
                        <div className="mt-0.5 flex items-center gap-1.5 text-[11px] opacity-70">
                          <span className="truncate">
                            {TEMPLATE_LABEL_MAP.get(mode.templateType) ?? mode.templateType}
                          </span>
                          {mode.referenceFileCount > 0 && (
                            <span>· {mode.referenceFileCount} file{mode.referenceFileCount === 1 ? '' : 's'}</span>
                          )}
                        </div>
                      </div>
                      {mode.isActive && (
                        <span
                          title="Active mode"
                          className="ml-2 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-emerald-500/20 text-emerald-400"
                        >
                          <Check className="h-3 w-3" />
                        </span>
                      )}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </aside>

        {/* Selected mode editor */}
        <main className="min-w-0 flex-1 overflow-y-auto p-5">
          {!selectedMode ? (
            <div className="flex h-full items-center justify-center text-xs text-text-secondary">
              Select a mode to configure its instructions, reference files, and note sections.
            </div>
          ) : (
            <div className="mx-auto max-w-2xl space-y-6">
              {/* Top actions bar */}
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  {selectedMode.isActive ? (
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/15 px-3 py-1 text-xs font-medium text-emerald-400">
                      <Check className="h-3.5 w-3.5" />
                      Active Mode
                    </span>
                  ) : (
                    <button
                      type="button"
                      onClick={() => handleSetActive(selectedMode.id)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-border-subtle bg-bg-card px-3 py-1.5 text-xs font-medium text-text-primary transition hover:bg-bg-elevated"
                    >
                      Set as Active
                    </button>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handleSave}
                    disabled={saving || !isDirty}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-500 px-3 py-1.5 text-xs font-medium text-white transition hover:bg-indigo-400 disabled:opacity-40"
                  >
                    {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
                    Save Changes
                  </button>
                  {!isBuiltinSelected && (
                    <button
                      type="button"
                      onClick={handleDeleteMode}
                      title="Delete mode"
                      className="inline-flex items-center gap-1 rounded-lg border border-red-500/20 px-2.5 py-1.5 text-xs text-red-400 transition hover:bg-red-500/10"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      Delete
                    </button>
                  )}
                </div>
              </div>

              {/* Name & Template */}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-medium text-text-secondary">Name</label>
                  <input
                    type="text"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    className="w-full rounded-lg border border-border-subtle bg-bg-card px-3 py-2 text-xs text-text-primary outline-none focus:border-white/30"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-text-secondary">
                    Template {isBuiltinSelected && <span className="opacity-60">(built-in)</span>}
                  </label>
                  <select
                    value={templateType}
                    onChange={(e) => setTemplateType(e.target.value)}
                    disabled={isBuiltinSelected}
                    className="w-full rounded-lg border border-border-subtle bg-bg-card px-3 py-2 text-xs text-text-primary outline-none disabled:opacity-60"
                  >
                    {TEMPLATE_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Real-time instructions */}
              <div>
                <div className="mb-1 flex items-center justify-between">
                  <label className="text-xs font-medium text-text-secondary">
                    Real-time instructions &amp; context
                  </label>
                  <span className="text-[11px] text-text-secondary opacity-70">
                    {customContext.length} chars
                  </span>
                </div>
                <textarea
                  value={customContext}
                  onChange={(e) => setCustomContext(e.target.value)}
                  rows={6}
                  placeholder="Add custom guidance, terminology, tone, or context for live answers in this mode…"
                  className="w-full resize-y rounded-lg border border-border-subtle bg-bg-card p-3 text-xs leading-relaxed text-text-primary outline-none focus:border-white/30"
                />
              </div>

              {/* Reference Files */}
              <section className="rounded-xl border border-border-subtle bg-bg-card p-4">
                <div className="mb-3 flex items-center justify-between">
                  <div>
                    <h3 className="text-xs font-semibold">Reference Files</h3>
                    <p className="mt-0.5 text-[11px] text-text-secondary">
                      Documents indexed for grounded live answers in this mode.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={handleUploadFile}
                    disabled={uploadingFile}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-border-subtle bg-bg-primary px-2.5 py-1.5 text-xs font-medium text-text-primary transition hover:bg-bg-elevated disabled:opacity-50"
                  >
                    {uploadingFile ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Upload className="h-3.5 w-3.5" />
                    )}
                    Upload File
                  </button>
                </div>

                {refFiles.length === 0 ? (
                  <div className="rounded-lg border border-dashed border-border-subtle py-4 text-center text-xs text-text-secondary">
                    No reference files attached.
                  </div>
                ) : (
                  <ul className="divide-y divide-border-subtle">
                    {refFiles.map((file) => {
                      const st = fileStatuses[file.id];
                      const isRegenerating = regeneratingFileId === file.id;
                      return (
                        <li key={file.id} className="flex items-center justify-between gap-2 py-2.5">
                          <div className="flex min-w-0 items-center gap-2">
                            <FileText className="h-3.5 w-3.5 shrink-0 text-text-secondary" />
                            <div className="min-w-0">
                              <div className="truncate text-xs font-medium">{file.fileName}</div>
                              <div className="text-[11px] text-text-secondary">
                                {st
                                  ? `${st.status} · ${st.chunkCount} chunks`
                                  : `${Math.max(1, Math.round((file.content?.length ?? 0) / 1000))} KB`}
                              </div>
                            </div>
                          </div>
                          <div className="flex shrink-0 items-center gap-1">
                            <button
                              type="button"
                              onClick={() => handleRegeneratePack(file)}
                              disabled={isRegenerating}
                              title="Regenerate knowledge pack"
                              className="rounded-md p-1.5 text-text-secondary transition hover:bg-bg-elevated hover:text-text-primary disabled:opacity-40"
                            >
                              <RefreshCw className={`h-3.5 w-3.5 ${isRegenerating ? 'animate-spin' : ''}`} />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteFile(file.id)}
                              title="Remove file"
                              className="rounded-md p-1.5 text-text-secondary transition hover:bg-red-500/10 hover:text-red-400"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </section>

              {/* Meeting Note Sections */}
              <section className="rounded-xl border border-border-subtle bg-bg-card p-4">
                <div className="mb-3">
                  <h3 className="text-xs font-semibold">Meeting Note Sections</h3>
                  <p className="mt-0.5 text-[11px] text-text-secondary">
                    Customize the summary sections generated after meetings in this mode.
                  </p>
                </div>

                {noteSections.length > 0 && (
                  <ul className="mb-3 divide-y divide-border-subtle">
                    {noteSections.map((sec) => (
                      <li key={sec.id} className="flex items-start justify-between gap-2 py-2">
                        <div className="min-w-0">
                          <div className="text-xs font-medium">{sec.title}</div>
                          {sec.description && (
                            <div className="mt-0.5 text-[11px] text-text-secondary">{sec.description}</div>
                          )}
                        </div>
                        <button
                          type="button"
                          onClick={() => handleDeleteNoteSection(sec.id)}
                          title="Delete section"
                          className="shrink-0 rounded-md p-1 text-text-secondary transition hover:bg-red-500/10 hover:text-red-400"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </li>
                    ))}
                  </ul>
                )}

                <form onSubmit={handleAddNoteSection} className="flex flex-col gap-2 sm:flex-row">
                  <input
                    type="text"
                    value={newSectionTitle}
                    onChange={(e) => setNewSectionTitle(e.target.value)}
                    placeholder="Section title (e.g., Action Items)"
                    className="flex-1 rounded-lg border border-border-subtle bg-bg-primary px-2.5 py-1.5 text-xs text-text-primary outline-none focus:border-white/30"
                  />
                  <input
                    type="text"
                    value={newSectionDesc}
                    onChange={(e) => setNewSectionDesc(e.target.value)}
                    placeholder="Optional guidance"
                    className="flex-1 rounded-lg border border-border-subtle bg-bg-primary px-2.5 py-1.5 text-xs text-text-primary outline-none focus:border-white/30"
                  />
                  <button
                    type="submit"
                    disabled={addingSection || !newSectionTitle.trim()}
                    className="inline-flex items-center justify-center gap-1 rounded-lg border border-border-subtle bg-bg-primary px-3 py-1.5 text-xs font-medium text-text-primary transition hover:bg-bg-elevated disabled:opacity-40"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Add
                  </button>
                </form>
              </section>
            </div>
          )}
        </main>
      </div>
    </div>
  );
};

export default ModesSettings;
