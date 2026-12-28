import React, { useState } from 'react';
import { Loader2, Sparkles, X } from 'lucide-react';
import type { DiagramType } from '../shared/types.ts';
import { PLANTUML_TEMPLATES } from '../lib/plantuml/index.ts';

interface ModalShellProps {
  title: string;
  onClose: () => void;
  children: React.ReactNode;
}

function ModalShell({ title, onClose, children }: ModalShellProps) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/45 backdrop-blur-[2px] p-4">
      <div className="w-full max-w-lg bg-white dark:bg-[#141a1d] border border-slate-200 dark:border-slate-800 rounded-xl shadow-xl overflow-hidden">
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-slate-200 dark:border-slate-800">
          <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">{title}</h2>
          <button
            type="button"
            onClick={onClose}
            className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 rounded transition-colors"
            aria-label="Close modal"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="p-5">{children}</div>
      </div>
    </div>
  );
}

export function NewDiagramModal({
  onClose,
  onCreate,
}: {
  onClose: () => void;
  onCreate: (payload: { title: string; description: string; type: DiagramType; source: string }) => Promise<void>;
}) {
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [type, setType] = useState<DiagramType>('sequence');
  const [aiPrompt, setAiPrompt] = useState('');
  const [mode, setMode] = useState<'template' | 'ai'>('template');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) {
      setError('Please enter a diagram title.');
      return;
    }
    setError(null);
    setLoading(true);
    try {
      let source = PLANTUML_TEMPLATES[type].source;
      if (mode === 'ai') {
        if (!aiPrompt.trim()) {
          throw new Error('Enter a description for the AI to draft.');
        }
        const res = await fetch('/api/ai/generate-uml', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ prompt: aiPrompt.trim(), diagramType: type, mode: 'create' }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'AI generation failed.');
        source = data.source;
      }
      await onCreate({ title: title.trim(), description: description.trim(), type, source });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create diagram.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <ModalShell title="New Diagram" onClose={onClose}>
      <form onSubmit={handleSubmit} className="space-y-4">
        <div className="space-y-1">
          <label className="text-xs font-medium text-slate-700 dark:text-slate-300">Title</label>
          <input
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="e.g. Payment Retry Flow"
            className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-pine-600/30"
          />
        </div>

        <div className="space-y-1">
          <label className="text-xs font-medium text-slate-700 dark:text-slate-300">Description</label>
          <input
            type="text"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Short context for reviewers and AI prompts"
            className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-pine-600/30"
          />
        </div>

        <div className="space-y-1.5">
          <label className="text-xs font-medium text-slate-700 dark:text-slate-300">Diagram Type</label>
          <div className="grid grid-cols-3 sm:grid-cols-4 gap-1.5">
            {(Object.keys(PLANTUML_TEMPLATES) as DiagramType[]).map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => setType(t)}
                className={`px-2 py-1.5 text-xs font-medium rounded-md border transition-colors ${
                  type === t
                    ? 'bg-pine-50 dark:bg-pine-900/40 border-pine-600 text-pine-800 dark:text-pine-200'
                    : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800'
                }`}
              >
                {PLANTUML_TEMPLATES[t].label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-900 rounded-lg">
          <button
            type="button"
            onClick={() => setMode('template')}
            className={`flex-1 py-1.5 text-xs font-medium rounded-md transition-colors ${
              mode === 'template' ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs' : 'text-slate-500'
            }`}
          >
            Starter Template
          </button>
          <button
            type="button"
            onClick={() => setMode('ai')}
            className={`flex-1 flex items-center justify-center gap-1.5 py-1.5 text-xs font-medium rounded-md transition-colors ${
              mode === 'ai' ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs' : 'text-slate-500'
            }`}
          >
            <Sparkles className="w-3.5 h-3.5 text-pine-600" />
            <span>Generate with AI</span>
          </button>
        </div>

        {mode === 'ai' && (
          <textarea
            rows={3}
            value={aiPrompt}
            onChange={(e) => setAiPrompt(e.target.value)}
            placeholder="Describe the architecture, participants, edge cases, and AI prompt constraints..."
            className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-pine-600/30"
          />
        )}

        {error && (
          <div className="text-xs text-rose-700 dark:text-rose-300 bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 rounded px-3 py-2">
            {error}
          </div>
        )}

        <div className="flex justify-end gap-2 pt-2">
          <button
            type="button"
            onClick={onClose}
            className="px-3.5 py-2 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-md"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={loading}
            className="flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-pine-600 hover:bg-pine-700 rounded-md disabled:opacity-50"
          >
            {loading && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
            <span>{mode === 'ai' ? 'Generate & Create' : 'Create Diagram'}</span>
          </button>
        </div>
      </form>
    </ModalShell>
  );
}

export function CommitModal({
  branch,
  onClose,
  onCommit,
}: {
  branch: string;
  onClose: () => void;
  onCommit: (message: string) => Promise<void>;
}) {
  const [message, setMessage] = useState('');
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!message.trim()) return;
    setLoading(true);
    try {
      await onCommit(message.trim());
      onClose();
    } finally {
      setLoading(false);
    }
  };

  return (
    <ModalShell title={`Commit to ${branch}`} onClose={onClose}>
      <form onSubmit={handleSubmit} className="space-y-4">
        <input
          type="text"
          value={message}
          onChange={(e) => setMessage(e.target.value)}
          placeholder="e.g. Add rate limiter prompt directive"
          autoFocus
          className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-pine-600/30"
        />
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className="px-3.5 py-2 text-xs font-medium text-slate-600 dark:text-slate-300">
            Cancel
          </button>
          <button
            type="submit"
            disabled={!message.trim() || loading}
            className="px-4 py-2 text-xs font-semibold text-white bg-pine-600 hover:bg-pine-700 rounded-md disabled:opacity-50"
          >
            Commit
          </button>
        </div>
      </form>
    </ModalShell>
  );
}

export function NewBranchModal({
  fromBranch,
  onClose,
  onCreate,
}: {
  fromBranch: string;
  onClose: () => void;
  onCreate: (name: string) => Promise<void>;
}) {
  const [name, setName] = useState('feat/');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      await onCreate(name.trim());
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create branch.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <ModalShell title={`New branch from ${fromBranch}`} onClose={onClose}>
      <form onSubmit={handleSubmit} className="space-y-4">
        <input
          type="text"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="feat/auth-timeout"
          autoFocus
          className="w-full px-3 py-2 text-sm font-mono bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-pine-600/30"
        />
        {error && <div className="text-xs text-rose-600">{error}</div>}
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className="px-3.5 py-2 text-xs font-medium text-slate-600 dark:text-slate-300">
            Cancel
          </button>
          <button
            type="submit"
            disabled={!name.trim() || loading}
            className="px-4 py-2 text-xs font-semibold text-white bg-pine-600 hover:bg-pine-700 rounded-md disabled:opacity-50"
          >
            Create Branch
          </button>
        </div>
      </form>
    </ModalShell>
  );
}

export function OpenPRModal({
  sourceBranch,
  targetBranch,
  onClose,
  onCreate,
}: {
  sourceBranch: string;
  targetBranch: string;
  onClose: () => void;
  onCreate: (title: string, description: string) => Promise<void>;
}) {
  const [title, setTitle] = useState(`Update diagram from ${sourceBranch}`);
  const [description, setDescription] = useState('');
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    setLoading(true);
    try {
      await onCreate(title.trim(), description.trim());
      onClose();
    } finally {
      setLoading(false);
    }
  };

  return (
    <ModalShell title={`Open Pull Request (${sourceBranch} → ${targetBranch})`} onClose={onClose}>
      <form onSubmit={handleSubmit} className="space-y-4">
        <input
          type="text"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="PR title"
          className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-pine-600/30"
        />
        <textarea
          rows={3}
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          placeholder="Summarize the architectural and @prompt changes for reviewers..."
          className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-pine-600/30"
        />
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className="px-3.5 py-2 text-xs font-medium text-slate-600 dark:text-slate-300">
            Cancel
          </button>
          <button
            type="submit"
            disabled={!title.trim() || loading}
            className="px-4 py-2 text-xs font-semibold text-white bg-pine-600 hover:bg-pine-700 rounded-md disabled:opacity-50"
          >
            Create Pull Request
          </button>
        </div>
      </form>
    </ModalShell>
  );
}

export function NewEmptyProjectModal({
  onClose,
  onReset,
}: {
  onClose: () => void;
  onReset: (projectName: string) => Promise<void>;
}) {
  const [projectName, setProjectName] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      await onReset(projectName.trim() || 'Nouveau projet');
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Impossible de réinitialiser le projet.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <ModalShell title="Nouveau projet vide" onClose={onClose}>
      <form onSubmit={handleSubmit} className="space-y-4">
        <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
          Cette action vide les diagrammes, Pull Requests et nœuds du Change Graph actuels pour repartir d’un espace vierge. Les identités agents Ed25519 et la protection du tronc <code className="font-mono">main</code> restent actives.
        </p>

        <div className="space-y-1">
          <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
            Nom du projet (optionnel)
          </label>
          <input
            type="text"
            autoFocus
            value={projectName}
            onChange={(e) => setProjectName(e.target.value)}
            placeholder="ex. Plateforme Facturation"
            className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-pine-600/30"
          />
        </div>

        {error && (
          <div className="text-xs text-rose-700 dark:text-rose-300 bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 rounded px-3 py-2">
            {error}
          </div>
        )}

        <div className="flex justify-end gap-2 pt-1">
          <button
            type="button"
            onClick={onClose}
            className="px-3.5 py-2 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-md"
          >
            Annuler
          </button>
          <button
            type="submit"
            disabled={loading}
            className="flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-pine-600 hover:bg-pine-700 rounded-md disabled:opacity-50"
          >
            {loading && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
            <span>Créer le projet vide</span>
          </button>
        </div>
      </form>
    </ModalShell>
  );
}

