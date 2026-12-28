import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  FolderPlus,
  GitBranch,
  GitCommitHorizontal,
  GitPullRequest,
  Loader2,
  LogOut,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Send,
  ShieldCheck,
  Sparkles,
  Sun,
  Trash2,
} from 'lucide-react';
import type {
  AgentIdentity,
  AuthUser,
  ChangeNode,
  DiagramDoc,
  DiagramType,
  GitIdentityStatus,
  MergeQueueBatch,
  OperationLogEntry,
  PullRequest,
  SemanticConflict,
  ServerStateSnapshot,
  TrunkProtectionRules,
  WSMessage,
} from './shared/types.ts';
import { renderPlantUML, type DiagramThemeKey } from './lib/plantuml/index.ts';
import { usePineRungSocket } from './hooks/usePineRungSocket.ts';
import { PlantUMLEditor } from './components/PlantUMLEditor.tsx';
import { DiagramCanvas } from './components/DiagramCanvas.tsx';
import { RaciMatrixPanel } from './components/RaciMatrixPanel.tsx';
import { PullRequestsView } from './components/PullRequestsView.tsx';
import { ChangeGraphView } from './components/ChangeGraphView.tsx';
import { PromptRegistryView } from './components/PromptRegistryView.tsx';
import { DeployBlueprintView } from './components/DeployBlueprintView.tsx';
import {
  CommitModal,
  NewBranchModal,
  NewDiagramModal,
  NewEmptyProjectModal,
  OpenPRModal,
} from './components/Modals.tsx';
import { Auth2FAModal } from './components/Auth2FAModal.tsx';

type NavTab = 'studio' | 'graph' | 'prs' | 'prompts' | 'deploy';

function getStoredName(): string {
  try {
    const saved = localStorage.getItem('pinerung_user');
    if (saved) return saved;
  } catch {
    // Ignore storage error
  }
  const names = ['Alex Rivera', 'Jordan Lee', 'Samira Patel', 'Chris Morgan'];
  const pick = names[Math.floor(Math.random() * names.length)];
  try {
    localStorage.setItem('pinerung_user', pick);
  } catch {
    // Ignore
  }
  return pick;
}

export default function App() {
  const [nav, setNav] = useState<NavTab>('studio');
  const [diagrams, setDiagrams] = useState<DiagramDoc[]>([]);
  const [pullRequests, setPullRequests] = useState<PullRequest[]>([]);
  const [changeNodes, setChangeNodes] = useState<ChangeNode[]>([]);
  const [opLog, setOpLog] = useState<OperationLogEntry[]>([]);
  const [mergeQueue, setMergeQueue] = useState<MergeQueueBatch[]>([]);
  const [agentIdentities, setAgentIdentities] = useState<AgentIdentity[]>([]);
  const [semanticConflicts, setSemanticConflicts] = useState<SemanticConflict[]>([]);
  const [trunkRules, setTrunkRules] = useState<TrunkProtectionRules>({
    trunkName: 'main',
    requireSignedProof: true,
    requireHumanApproval: true,
    blockSemanticConflicts: true,
    updatedBy: 'PineRung Policy',
    updatedAt: '',
  });
  const [projectName, setProjectName] = useState<string>('');
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [activeDiagramId, setActiveDiagramId] = useState('');
  const [activeBranch, setActiveBranch] = useState('main');
  const [draftSource, setDraftSource] = useState('');
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [previewMode, setPreviewMode] = useState<'diagram' | 'raci'>('diagram');

  const [userName, setUserName] = useState<string>(getStoredName);
  const [editingName, setEditingName] = useState(false);

  // In-memory 2FA session (never stored in localStorage/sessionStorage)
  const [authToken, setAuthToken] = useState<string | null>(null);
  const [authUser, setAuthUser] = useState<AuthUser | null>(null);
  const [gitIdentity, setGitIdentity] = useState<GitIdentityStatus | null>(null);
  const [hasAuthUsers, setHasAuthUsers] = useState<boolean>(false);
  const [showAuthModal, setShowAuthModal] = useState<boolean>(false);
  const [authReason, setAuthReason] = useState<string | null>(null);

  const effectiveUser = authUser ? authUser.gitIdentity : userName;

  const authFetch = useCallback(
    async (input: RequestInfo | URL, init?: RequestInit) => {
      const headers = new Headers(init?.headers);
      if (authToken) headers.set('Authorization', `Bearer ${authToken}`);
      const res = await fetch(input, { ...init, headers });
      if (res.status === 401) {
        setAuthReason('Connexion 2FA requise pour effectuer cette action Git.');
        setShowAuthModal(true);
      }
      return res;
    },
    [authToken]
  );

  const [darkMode, setDarkMode] = useState<boolean>(() => {
    try {
      return localStorage.getItem('pinerung_dark') === '1';
    } catch {
      return false;
    }
  });
  const [diagramTheme, setDiagramTheme] = useState<DiagramThemeKey>(() =>
    darkMode ? 'dark' : 'architectural'
  );

  // Modals
  const [showNewDiagram, setShowNewDiagram] = useState(false);
  const [showEmptyProject, setShowEmptyProject] = useState(false);
  const [showCommitModal, setShowCommitModal] = useState(false);
  const [showBranchModal, setShowBranchModal] = useState(false);
  const [showPRModal, setShowPRModal] = useState(false);

  // AI prompt bar inside Studio
  const [aiInput, setAiInput] = useState('');
  const [aiBusy, setAiBusy] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  const isRemoteUpdateRef = useRef(false);
  const emitTimerRef = useRef<number | null>(null);

  const notify = useCallback((text: string) => {
    setToast(text);
    window.setTimeout(() => {
      setToast((cur) => (cur === text ? null : cur));
    }, 3200);
  }, []);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', darkMode);
    try {
      localStorage.setItem('pinerung_dark', darkMode ? '1' : '0');
    } catch {
      // Ignore
    }
  }, [darkMode]);

  // Initial state load from server
  const fetchState = useCallback(async () => {
    try {
      setLoading(true);
      setLoadError(null);
      const res = await fetch('/api/state');
      if (!res.ok) throw new Error('Could not reach PineRung server.');
      const data = (await res.json()) as ServerStateSnapshot;
      setProjectName(data.projectName ?? '');
      setDiagrams(data.diagrams);
      setPullRequests(data.pullRequests);
      setChangeNodes(Array.isArray(data.changeNodes) ? data.changeNodes : []);
      setOpLog(Array.isArray(data.opLog) ? data.opLog : []);
      setMergeQueue(Array.isArray(data.mergeQueue) ? data.mergeQueue : []);
      setAgentIdentities(Array.isArray(data.agentIdentities) ? data.agentIdentities : []);
      setSemanticConflicts(Array.isArray(data.semanticConflicts) ? data.semanticConflicts : []);
      if (data.trunkRules) setTrunkRules(data.trunkRules);
      if (data.diagrams.length > 0) {
        const first = data.diagrams[0];
        setActiveDiagramId(first.id);
        setActiveBranch(first.defaultBranch);
        setDraftSource(first.activeBranches[first.defaultBranch]?.source ?? '');
      } else {
        setActiveDiagramId('');
        setActiveBranch('main');
        setDraftSource('');
      }
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Failed to load workspace.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void fetchState();
    void fetch('/api/auth/status')
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (data) {
          setHasAuthUsers(Boolean(data.hasUsers));
          if (data.gitIdentity) setGitIdentity(data.gitIdentity);
        }
      })
      .catch(() => {
        // Ignore transient status fetch failure
      });
  }, [fetchState]);

  const activeDiagram = useMemo(
    () => diagrams.find((d) => d.id === activeDiagramId) ?? diagrams[0] ?? null,
    [diagrams, activeDiagramId]
  );

  // Handle incoming real-time WebSocket events
  const handleWSMessage = useCallback(
    (msg: WSMessage) => {
      if (msg.type === 'doc:updated') {
        setDiagrams((prev) =>
          prev.map((d) => {
            if (d.id !== msg.diagramId) return d;
            const branch = d.activeBranches[msg.branch] ?? {
              name: msg.branch,
              source: msg.source,
              headSha: 'draft',
              updatedAt: msg.updatedAt,
              updatedBy: msg.updatedBy,
            };
            return {
              ...d,
              updatedAt: msg.updatedAt,
              activeBranches: {
                ...d.activeBranches,
                [msg.branch]: {
                  ...branch,
                  source: msg.source,
                  updatedAt: msg.updatedAt,
                  updatedBy: msg.updatedBy,
                },
              },
            };
          })
        );
        if (msg.diagramId === activeDiagramId && msg.branch === activeBranch) {
          isRemoteUpdateRef.current = true;
          setDraftSource(msg.source);
          window.setTimeout(() => {
            isRemoteUpdateRef.current = false;
          }, 0);
        }
      } else if (msg.type === 'doc:created') {
        setDiagrams((prev) =>
          prev.some((d) => d.id === msg.diagram.id) ? prev : [msg.diagram, ...prev]
        );
      } else if (msg.type === 'doc:deleted') {
        setDiagrams((prev) => prev.filter((d) => d.id !== msg.diagramId));
        setPullRequests((prev) => prev.filter((p) => p.diagramId !== msg.diagramId));
      } else if (msg.type === 'branch:created') {
        setDiagrams((prev) =>
          prev.map((d) =>
            d.id === msg.diagramId
              ? { ...d, activeBranches: { ...d.activeBranches, [msg.branch.name]: msg.branch } }
              : d
          )
        );
      } else if (msg.type === 'commit:created') {
        setDiagrams((prev) =>
          prev.map((d) => {
            if (d.id !== msg.diagramId) return d;
            const br = d.activeBranches[msg.branch];
            const hasCommit = d.commits.some((c) => c.sha === msg.commit.sha);
            return {
              ...d,
              commits: hasCommit ? d.commits : [msg.commit, ...d.commits],
              activeBranches: br
                ? {
                    ...d.activeBranches,
                    [msg.branch]: { ...br, headSha: msg.commit.sha, source: msg.source },
                  }
                : d.activeBranches,
            };
          })
        );
      } else if (msg.type === 'pr:updated') {
        setPullRequests((prev) => {
          const exists = prev.some((p) => p.id === msg.pr.id);
          return exists ? prev.map((p) => (p.id === msg.pr.id ? msg.pr : p)) : [msg.pr, ...prev];
        });
      } else if (msg.type === 'pr:merged') {
        setPullRequests((prev) => prev.map((p) => (p.id === msg.pr.id ? msg.pr : p)));
        setDiagrams((prev) => prev.map((d) => (d.id === msg.diagram.id ? msg.diagram : d)));
        if (msg.diagram.id === activeDiagramId && activeBranch === msg.pr.targetBranch) {
          const mergedSrc = msg.diagram.activeBranches[msg.pr.targetBranch]?.source;
          if (mergedSrc) setDraftSource(mergedSrc);
        }
      } else if (msg.type === 'workspace:reset') {
        const next = msg.state;
        setProjectName(next.projectName ?? '');
        setDiagrams(next.diagrams);
        setPullRequests(next.pullRequests);
        setChangeNodes(next.changeNodes);
        setOpLog(Array.isArray(next.opLog) ? next.opLog : []);
        setMergeQueue(Array.isArray(next.mergeQueue) ? next.mergeQueue : []);
        setAgentIdentities(Array.isArray(next.agentIdentities) ? next.agentIdentities : []);
        setSemanticConflicts(Array.isArray(next.semanticConflicts) ? next.semanticConflicts : []);
        if (next.trunkRules) setTrunkRules(next.trunkRules);
        setActiveDiagramId('');
        setActiveBranch('main');
        setDraftSource('');
        setNav('studio');
      } else if (msg.type === 'graph:updated') {
        setChangeNodes(msg.changeNodes);
        if (Array.isArray(msg.opLog)) setOpLog(msg.opLog);
        if (Array.isArray(msg.mergeQueue)) setMergeQueue(msg.mergeQueue);
        if (Array.isArray(msg.agentIdentities)) setAgentIdentities(msg.agentIdentities);
        if (Array.isArray(msg.semanticConflicts)) setSemanticConflicts(msg.semanticConflicts);
        if (msg.trunkRules) setTrunkRules(msg.trunkRules);
      }
    },
    [activeDiagramId, activeBranch]
  );

  const { connected, collaborators, remoteCursors, sendDocUpdate, sendCursorMove } =
    usePineRungSocket({
      userName: effectiveUser,
      authToken,
      activeDiagramId,
      activeBranch,
      onMessage: handleWSMessage,
    });

  // Sync draftSource when switching diagram or branch
  const selectDiagram = useCallback(
    (diagramId: string, branchName?: string) => {
      const target = diagrams.find((d) => d.id === diagramId);
      if (!target) return;
      const br = branchName && target.activeBranches[branchName] ? branchName : target.defaultBranch;
      setActiveDiagramId(target.id);
      setActiveBranch(br);
      setDraftSource(target.activeBranches[br]?.source ?? '');
      setNav('studio');
    },
    [diagrams]
  );

  const switchBranch = (branchName: string) => {
    if (!activeDiagram) return;
    setActiveBranch(branchName);
    setDraftSource(activeDiagram.activeBranches[branchName]?.source ?? '');
  };

  // Handle local edits + debounced WS broadcast
  const handleSourceChange = (next: string) => {
    setDraftSource(next);
    if (!activeDiagram || isRemoteUpdateRef.current) return;

    setDiagrams((prev) =>
      prev.map((d) =>
        d.id === activeDiagram.id && d.activeBranches[activeBranch]
          ? {
              ...d,
              activeBranches: {
                ...d.activeBranches,
                [activeBranch]: {
                  ...d.activeBranches[activeBranch],
                  source: next,
                  updatedAt: new Date().toISOString(),
                  updatedBy: userName,
                },
              },
            }
          : d
      )
    );

    if (emitTimerRef.current !== null) window.clearTimeout(emitTimerRef.current);
    emitTimerRef.current = window.setTimeout(() => {
      sendDocUpdate(activeDiagram.id, activeBranch, next, userName);
    }, 180);
  };

  const rendered = useMemo(
    () => renderPlantUML(draftSource, diagramTheme),
    [draftSource, diagramTheme]
  );

  const activeRoomCursors = useMemo(
    () =>
      Object.values(remoteCursors).filter(
        (c) => c.diagramId === activeDiagramId && c.branch === activeBranch
      ),
    [remoteCursors, activeDiagramId, activeBranch]
  );

  const openPRCount = useMemo(
    () => pullRequests.filter((p) => p.status === 'open' || p.status === 'changes_requested').length,
    [pullRequests]
  );

  // Actions
  const handleCreateDiagram = async (payload: {
    title: string;
    description: string;
    type: DiagramType;
    source: string;
  }) => {
    const res = await authFetch('/api/diagrams', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...payload, author: effectiveUser }),
    });
    const doc = await res.json();
    if (!res.ok) throw new Error(doc.error || 'Failed to create diagram.');
    setDiagrams((prev) => (prev.some((d) => d.id === doc.id) ? prev : [doc, ...prev]));
    setActiveDiagramId(doc.id);
    setActiveBranch(doc.defaultBranch);
    setDraftSource(doc.activeBranches[doc.defaultBranch]?.source ?? '');
    setNav('studio');
    notify(`Created "${doc.title}"`);
  };

  const handleResetEmptyProject = async (nextName: string) => {
    const res = await authFetch('/api/workspace/reset', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ projectName: nextName }),
    });
    const data = (await res.json()) as ServerStateSnapshot & { error?: string };
    if (!res.ok) throw new Error(data.error || 'Impossible de créer le projet vide.');
    setProjectName(data.projectName ?? nextName);
    setDiagrams([]);
    setPullRequests([]);
    setChangeNodes([]);
    setOpLog([]);
    setMergeQueue([]);
    setAgentIdentities(Array.isArray(data.agentIdentities) ? data.agentIdentities : []);
    setSemanticConflicts([]);
    if (data.trunkRules) setTrunkRules(data.trunkRules);
    setActiveDiagramId('');
    setActiveBranch('main');
    setDraftSource('');
    setNav('studio');
    notify(`Projet vide créé : "${data.projectName ?? nextName}"`);
  };

  const handleLogout = async () => {
    if (authToken) {
      await fetch('/api/auth/logout', {
        method: 'POST',
        headers: { Authorization: `Bearer ${authToken}` },
      }).catch(() => {});
    }
    setAuthToken(null);
    setAuthUser(null);
    notify('Session 2FA déconnectée.');
  };

  const handleDeleteDiagram = async (diagramId: string) => {
    const res = await authFetch(`/api/diagrams/${diagramId}`, { method: 'DELETE' });
    if (!res.ok) {
      notify('Could not delete diagram.');
      return;
    }
    setDiagrams((prev) => {
      const next = prev.filter((d) => d.id !== diagramId);
      if (diagramId === activeDiagramId) {
        if (next[0]) {
          setActiveDiagramId(next[0].id);
          setActiveBranch(next[0].defaultBranch);
          setDraftSource(next[0].activeBranches[next[0].defaultBranch]?.source ?? '');
        } else {
          setActiveDiagramId('');
          setDraftSource('');
        }
      }
      return next;
    });
    notify('Diagram deleted.');
  };

  const handleCreateBranch = async (name: string) => {
    if (!activeDiagram) return;
    const res = await authFetch(`/api/diagrams/${activeDiagram.id}/branches`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, fromBranch: activeBranch, author: effectiveUser }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Failed to create branch.');
    setDiagrams((prev) =>
      prev.map((d) =>
        d.id === activeDiagram.id
          ? { ...d, activeBranches: { ...d.activeBranches, [data.name]: data } }
          : d
      )
    );
    setActiveBranch(data.name);
    setDraftSource(data.source);
    notify(`Switched to new branch ${data.name}`);
  };

  const handleCommit = async (message: string) => {
    if (!activeDiagram) return;
    const res = await authFetch(`/api/diagrams/${activeDiagram.id}/commits`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        branch: activeBranch,
        message,
        author: effectiveUser,
        source: draftSource,
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      notify(data.error || 'Commit failed.');
      return;
    }
    setDiagrams((prev) => prev.map((d) => (d.id === data.diagram.id ? data.diagram : d)));
    notify(`Committed ${data.commit.sha.slice(0, 7)} on ${activeBranch} (${effectiveUser})`);
  };

  const handleOpenPR = async (title: string, description: string) => {
    if (!activeDiagram) return;
    const res = await authFetch('/api/prs', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        diagramId: activeDiagram.id,
        title,
        description,
        author: effectiveUser,
        sourceBranch: activeBranch,
        targetBranch: activeDiagram.defaultBranch,
      }),
    });
    const pr = await res.json();
    if (!res.ok) {
      notify(pr.error || 'Could not open PR.');
      return;
    }
    setPullRequests((prev) => (prev.some((p) => p.id === pr.id) ? prev : [pr, ...prev]));
    setNav('prs');
    notify(`Opened Pull Request #${pr.number}`);
  };

  const handleAIRefine = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!aiInput.trim() || !activeDiagram) return;
    setAiBusy(true);
    try {
      const res = await fetch('/api/ai/generate-uml', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt: aiInput.trim(),
          currentSource: draftSource,
          diagramType: activeDiagram.type,
          mode: 'refine',
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'AI refinement failed.');
      handleSourceChange(data.source);
      setAiInput('');
      notify(data.summary || 'Diagram updated from prompt.');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'AI refinement failed.');
    } finally {
      setAiBusy(false);
    }
  };

  const handlePRStatus = async (prId: string, status: 'approved' | 'changes_requested') => {
    const res = await authFetch(`/api/prs/${prId}/status`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status, reviewer: effectiveUser }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Failed to update PR.');
    setPullRequests((prev) => prev.map((p) => (p.id === data.id ? data : p)));
    notify(status === 'approved' ? `Approved PR #${data.number}` : `Requested changes on PR #${data.number}`);
  };

  const handlePRMerge = async (prId: string) => {
    const res = await authFetch(`/api/prs/${prId}/merge`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ author: effectiveUser }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Failed to merge PR.');
    setPullRequests((prev) => prev.map((p) => (p.id === data.pr.id ? data.pr : p)));
    setDiagrams((prev) => prev.map((d) => (d.id === data.diagram.id ? data.diagram : d)));
    notify(`Merged PR #${data.pr.number} into ${data.pr.targetBranch}`);
  };

  const handlePRComment = async (prId: string, body: string, lineNumber: number | null) => {
    const res = await authFetch(`/api/prs/${prId}/comments`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ author: effectiveUser, body, lineNumber }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Failed to post comment.');
    setPullRequests((prev) => prev.map((p) => (p.id === data.id ? data : p)));
  };

  const handlePRAIReview = async (prId: string) => {
    const res = await fetch(`/api/ai/review-pr/${prId}`, { method: 'POST' });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'AI review failed.');
    setPullRequests((prev) => prev.map((p) => (p.id === data.id ? data : p)));
    notify(`AI review posted on PR #${data.number}`);
  };

  const branchNames = activeDiagram ? Object.keys(activeDiagram.activeBranches) : [];
  const isFeatureBranch = activeDiagram ? activeBranch !== activeDiagram.defaultBranch : false;

  const toggleDarkMode = () => {
    setDarkMode((prev) => {
      const next = !prev;
      setDiagramTheme(next ? 'dark' : 'architectural');
      return next;
    });
  };

  return (
    <div className="h-screen w-screen flex flex-col overflow-hidden bg-[#f8f9fa] dark:bg-[#0d1113] text-slate-900 dark:text-slate-100">
      {/* Top Bar Contract: 3 exact zones separated by gap-8 */}
      <header className="h-14 shrink-0 flex items-center justify-between gap-8 px-5 bg-white dark:bg-[#111618] border-b border-slate-200 dark:border-slate-800">
        {/* Zone 1: Brand Wordmark */}
        <button
          type="button"
          onClick={() => setNav('studio')}
          className="font-display text-lg font-extrabold tracking-tight text-slate-900 dark:text-white whitespace-nowrap shrink-0 flex items-center gap-2 focus:outline-none"
        >
          <svg
            width="20"
            height="20"
            viewBox="0 0 24 24"
            fill="none"
            aria-hidden="true"
            className="text-pine-600 dark:text-pine-400 shrink-0"
          >
            <path d="M12 2L4.5 11H8.5L3.5 17.5H20.5L15.5 11H19.5L12 2Z" fill="currentColor" opacity="0.2" />
            <path d="M12 3L5.5 10.5H18.5L12 3ZM12 8.5L4.5 17H19.5L12 8.5Z" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" />
            <line x1="12" y1="17" x2="12" y2="22" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
          </svg>
          <span>PineRung</span>
        </button>

        {/* Zone 2: Clean single-line nav links */}
        <nav className="flex items-center gap-6 text-sm font-medium overflow-x-auto">
          {(
            [
              { id: 'studio', label: 'Studio' },
              { id: 'graph', label: 'Change Graph' },
              { id: 'prs', label: openPRCount > 0 ? `Pull Requests (${openPRCount})` : 'Pull Requests' },
              { id: 'prompts', label: 'Prompts' },
              { id: 'deploy', label: 'Deploy' },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setNav(item.id)}
              className={`relative py-4 whitespace-nowrap shrink-0 transition-colors ${
                nav === item.id
                  ? 'text-slate-900 dark:text-white font-semibold'
                  : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              {item.label}
              {nav === item.id && (
                <span className="absolute bottom-0 left-0 right-0 h-[2px] bg-pine-600 dark:bg-pine-400" />
              )}
            </button>
          ))}
        </nav>

        {/* Zone 3: Single primary action */}
        <div className="shrink-0">
          <button
            type="button"
            onClick={() => setShowNewDiagram(true)}
            className="flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-pine-600 hover:bg-pine-700 rounded-md transition-colors whitespace-nowrap shrink-0"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>New Diagram</span>
          </button>
        </div>
      </header>

      {/* Main Content */}
      {loading ? (
        <div className="flex-1 flex items-center justify-center gap-2 text-sm text-slate-500">
          <Loader2 className="w-4 h-4 animate-spin text-pine-600" />
          <span>Loading PineRung workspace...</span>
        </div>
      ) : loadError ? (
        <div className="flex-1 flex flex-col items-center justify-center gap-3 p-6 text-center">
          <p className="text-sm text-rose-700 dark:text-rose-300">{loadError}</p>
          <button
            type="button"
            onClick={() => void fetchState()}
            className="px-4 py-2 text-xs font-semibold text-white bg-pine-600 rounded-md"
          >
            Retry
          </button>
        </div>
      ) : nav === 'graph' ? (
        <ChangeGraphView
          changeNodes={changeNodes}
          opLog={opLog}
          mergeQueue={mergeQueue}
          agentIdentities={agentIdentities}
          semanticConflicts={semanticConflicts}
          trunkRules={trunkRules}
          authToken={authToken}
          currentUser={effectiveUser}
          diagramTheme={diagramTheme}
          onUpdateGraph={(nextNodes, nextOpLog, nextMergeQueue, msg, trust) => {
            setChangeNodes(nextNodes);
            if (Array.isArray(nextOpLog)) setOpLog(nextOpLog);
            if (Array.isArray(nextMergeQueue)) setMergeQueue(nextMergeQueue);
            if (Array.isArray(trust?.agentIdentities)) setAgentIdentities(trust.agentIdentities);
            if (Array.isArray(trust?.semanticConflicts)) setSemanticConflicts(trust.semanticConflicts);
            if (trust?.trunkRules) setTrunkRules(trust.trunkRules);
            if (msg) notify(msg);
          }}
          onOpenDiagram={(diagramId) => selectDiagram(diagramId)}
        />
      ) : nav === 'prs' ? (
        <PullRequestsView
          pullRequests={pullRequests}
          currentUser={effectiveUser}
          diagramTheme={diagramTheme}
          onApprove={(id) => handlePRStatus(id, 'approved')}
          onRequestChanges={(id) => handlePRStatus(id, 'changes_requested')}
          onMerge={handlePRMerge}
          onComment={handlePRComment}
          onAIReview={handlePRAIReview}
          onOpenDiagram={selectDiagram}
        />
      ) : nav === 'prompts' ? (
        <PromptRegistryView diagrams={diagrams} onOpenDiagram={selectDiagram} />
      ) : nav === 'deploy' ? (
        <DeployBlueprintView />
      ) : (
        <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
          {/* Studio Workspace Toolbar */}
          <div className="shrink-0 flex flex-wrap items-center justify-between gap-3 px-4 py-2 bg-slate-50 dark:bg-[#101517] border-b border-slate-200 dark:border-slate-800">
            <div className="flex items-center gap-2 min-w-0">
              <button
                type="button"
                onClick={() => setSidebarOpen((v) => !v)}
                title={sidebarOpen ? 'Hide sidebar' : 'Show sidebar'}
                className="p-1.5 text-slate-600 dark:text-slate-400 hover:bg-slate-200/70 dark:hover:bg-slate-800 rounded transition-colors shrink-0"
              >
                {sidebarOpen ? (
                  <PanelLeftClose className="w-4 h-4" />
                ) : (
                  <PanelLeftOpen className="w-4 h-4" />
                )}
              </button>

              {activeDiagram && (
                <>
                  <span className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate max-w-[240px]">
                    {activeDiagram.title}
                  </span>
                  <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">/</span>

                  <div className="flex items-center gap-1.5">
                    <GitBranch className="w-3.5 h-3.5 text-pine-600 dark:text-pine-400 shrink-0" />
                    <select
                      aria-label="Active git branch"
                      value={activeBranch}
                      onChange={(e) => switchBranch(e.target.value)}
                      className="text-xs font-mono bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded px-2 py-1 text-slate-800 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-pine-600/30"
                    >
                      {branchNames.map((b) => (
                        <option key={b} value={b}>
                          {b}
                        </option>
                      ))}
                    </select>
                  </div>

                  <button
                    type="button"
                    onClick={() => setShowBranchModal(true)}
                    className="px-2 py-1 text-xs font-medium text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700 rounded hover:bg-white dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
                  >
                    Branch
                  </button>

                  <button
                    type="button"
                    onClick={() => setShowCommitModal(true)}
                    className="flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-800 dark:text-slate-200 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded hover:border-pine-600/50 transition-colors whitespace-nowrap shrink-0"
                  >
                    <GitCommitHorizontal className="w-3.5 h-3.5 text-pine-600 dark:text-pine-400" />
                    <span>Commit</span>
                  </button>

                  {isFeatureBranch && (
                    <button
                      type="button"
                      onClick={() => setShowPRModal(true)}
                      className="flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-pine-800 dark:text-pine-200 bg-pine-100/80 dark:bg-pine-900/40 border border-pine-200 dark:border-pine-800 rounded hover:bg-pine-200/70 transition-colors whitespace-nowrap shrink-0"
                    >
                      <GitPullRequest className="w-3.5 h-3.5" />
                      <span>Open PR</span>
                    </button>
                  )}
                </>
              )}
            </div>

            <div className="flex items-center gap-3 shrink-0">
              {/* Live WebSocket Presence */}
              <div className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-400">
                <span
                  className={`w-2 h-2 rounded-full ${connected ? 'bg-emerald-500' : 'bg-amber-500'}`}
                  title={connected ? 'Real-time WebSocket connected' : 'Reconnecting...'}
                />
                <span className="font-mono tabular-nums whitespace-nowrap">
                  {collaborators.length} online
                </span>
                <div className="hidden sm:flex items-center -space-x-1.5">
                  {collaborators.slice(0, 4).map((c) => (
                    <span
                      key={c.clientId}
                      title={`${c.name}${c.diagramId === activeDiagramId ? ` (line ${c.cursorLine})` : ''}`}
                      style={{ backgroundColor: c.color }}
                      className="w-6 h-6 rounded-full text-[10px] font-bold text-white flex items-center justify-center ring-2 ring-white dark:ring-[#101517]"
                    >
                      {c.name
                        .split(' ')
                        .map((w) => w[0])
                        .join('')
                        .slice(0, 2)
                        .toUpperCase()}
                    </span>
                  ))}
                </div>
              </div>

              {authUser ? (
                <div className="flex items-center gap-2">
                  <span
                    title={`Identité Git propagée : ${authUser.gitIdentity}${gitIdentity?.gitConfigSynced ? ' (git config --local synchronisé)' : ' (env GIT_AUTHOR_* actif)'}`}
                    className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700 dark:text-emerald-400 whitespace-nowrap"
                  >
                    <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                    <span className="max-w-[190px] truncate">{authUser.name}</span>
                    <span className="hidden md:inline font-mono text-[10.5px] text-slate-500 dark:text-slate-400">
                      · Git sync
                    </span>
                  </span>
                  <button
                    type="button"
                    onClick={() => void handleLogout()}
                    title="Déconnexion 2FA"
                    className="p-1.5 text-slate-500 hover:text-rose-600 dark:text-slate-400 dark:hover:text-rose-400 rounded transition-colors shrink-0"
                  >
                    <LogOut className="w-3.5 h-3.5" />
                  </button>
                </div>
              ) : (
                <div className="flex items-center gap-2">
                  {editingName ? (
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        setEditingName(false);
                        try {
                          localStorage.setItem('pinerung_user', userName.trim() || 'Collaborator');
                        } catch {
                          // Ignore
                        }
                      }}
                    >
                      <input
                        autoFocus
                        type="text"
                        value={userName}
                        onChange={(e) => setUserName(e.target.value)}
                        onBlur={() => setEditingName(false)}
                        className="w-28 px-2 py-1 text-xs bg-white dark:bg-slate-900 border border-pine-500 rounded focus:outline-none"
                      />
                    </form>
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        setAuthReason(null);
                        setShowAuthModal(true);
                      }}
                      className="flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-pine-800 dark:text-pine-200 border border-pine-300 dark:border-pine-800 bg-pine-50/70 dark:bg-pine-900/30 rounded hover:bg-pine-100 transition-colors whitespace-nowrap shrink-0"
                    >
                      <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                      <span>Connexion 2FA</span>
                    </button>
                  )}
                </div>
              )}

              <button
                type="button"
                onClick={toggleDarkMode}
                title={darkMode ? 'Switch to light mode' : 'Switch to dark mode'}
                className="p-1.5 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700 rounded hover:bg-white dark:hover:bg-slate-800 transition-colors"
              >
                {darkMode ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
              </button>
            </div>
          </div>

          {/* Studio Body: Sidebar + Editor + Live SVG Canvas */}
          <div className="flex-1 min-h-0 flex overflow-hidden">
            {sidebarOpen && (
              <aside className="w-64 shrink-0 border-r border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111618] flex flex-col min-h-0">
                <div className="px-3.5 py-2.5 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between">
                  <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                    Diagrams
                  </span>
                  <span className="text-[11px] font-mono tabular-nums text-slate-400">
                    {diagrams.length}
                  </span>
                </div>
                <div className="flex-1 min-h-0 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800/70">
                  {diagrams.map((d) => {
                    const active = d.id === activeDiagram?.id;
                    return (
                      <div
                        key={d.id}
                        className={`group flex items-start justify-between gap-2 px-3.5 py-2.5 transition-colors cursor-pointer ${
                          active
                            ? 'bg-pine-50/75 dark:bg-pine-900/20'
                            : 'hover:bg-slate-50 dark:hover:bg-slate-900/50'
                        }`}
                        onClick={() => selectDiagram(d.id)}
                      >
                        <div className="min-w-0">
                          <div
                            className={`text-[13px] truncate ${
                              active
                                ? 'font-semibold text-pine-900 dark:text-pine-200'
                                : 'font-medium text-slate-800 dark:text-slate-200'
                            }`}
                          >
                            {d.title}
                          </div>
                          <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400 capitalize flex items-center gap-1.5">
                            <span>{d.type}</span>
                            <span aria-hidden="true">·</span>
                            <span className="font-mono tabular-nums">
                              {Object.keys(d.activeBranches).length} br
                            </span>
                          </div>
                        </div>
                        {diagrams.length > 1 && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              void handleDeleteDiagram(d.id);
                            }}
                            title="Delete diagram"
                            className="opacity-0 group-hover:opacity-100 p-1 text-slate-400 hover:text-rose-600 transition-opacity shrink-0"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>

                {/* Recent Commits for active diagram */}
                {activeDiagram && (
                  <div className="border-t border-slate-200 dark:border-slate-800 p-3.5 space-y-2 max-h-52 overflow-y-auto shrink-0">
                    <div className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                      Recent Commits
                    </div>
                    <div className="space-y-2">
                      {activeDiagram.commits.slice(0, 4).map((c) => (
                        <div key={c.sha} className="text-[11px] leading-snug space-y-0.5">
                          <div className="text-slate-800 dark:text-slate-200 font-medium truncate">
                            {c.message}
                          </div>
                          <div className="text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                            {c.sha.slice(0, 7)} · {c.author}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                <div className="border-t border-slate-200 dark:border-slate-800 p-3 shrink-0 mt-auto">
                  <button
                    type="button"
                    onClick={() => setShowEmptyProject(true)}
                    className="w-full flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 rounded-md hover:border-pine-600/60 hover:text-pine-700 dark:hover:text-pine-300 transition-colors whitespace-nowrap"
                  >
                    <FolderPlus className="w-3.5 h-3.5 shrink-0" />
                    <span>Nouveau projet vide</span>
                  </button>
                </div>
              </aside>
            )}

            {/* Split Editor + Canvas */}
            <div className="flex-1 min-w-0 min-h-0 flex flex-col">
              <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-2">
                {activeDiagram ? (
                  <>
                    <PlantUMLEditor
                      source={draftSource}
                      onChange={handleSourceChange}
                      onCursorLine={(line) => sendCursorMove(activeDiagram.id, activeBranch, line)}
                      diagramType={rendered.type}
                      remoteCursors={activeRoomCursors}
                    />
                    <div className="flex flex-col min-w-0 min-h-0 bg-white dark:bg-[#111618]">
                      <div className="shrink-0 flex items-center justify-between gap-2 px-3.5 py-1.5 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40">
                        <div className="flex items-center gap-1 p-0.5 bg-slate-200/70 dark:bg-slate-800 rounded-md">
                          <button
                            type="button"
                            onClick={() => setPreviewMode('diagram')}
                            className={`px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                              previewMode === 'diagram'
                                ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                            }`}
                          >
                            Diagramme SVG
                          </button>
                          <button
                            type="button"
                            onClick={() => setPreviewMode('raci')}
                            className={`px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                              previewMode === 'raci'
                                ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                            }`}
                          >
                            Tableau RACI
                          </button>
                        </div>
                        <span className="text-[11px] text-slate-500 dark:text-slate-400 truncate hidden sm:inline">
                          {previewMode === 'raci'
                            ? 'Généré depuis les swimlanes |Rôle|'
                            : 'Aperçu PlantUML en direct'}
                        </span>
                      </div>

                      <div className="flex-1 min-h-0 flex flex-col">
                        {previewMode === 'diagram' ? (
                          <DiagramCanvas
                            rendered={rendered}
                            source={draftSource}
                            title={activeDiagram.title}
                            diagramTheme={diagramTheme}
                            onChangeTheme={setDiagramTheme}
                            appDark={darkMode}
                          />
                        ) : (
                          <RaciMatrixPanel
                            source={draftSource}
                            title={activeDiagram.title}
                            onApplySource={(nextSource, msg) => {
                              handleSourceChange(nextSource);
                              if (msg) notify(msg);
                            }}
                          />
                        )}
                      </div>
                    </div>
                  </>
                ) : (
                  <div className="col-span-2 flex flex-col items-center justify-center p-10 text-center space-y-3">
                    <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">
                      {projectName ? `Projet « ${projectName} » prêt` : 'Espace de travail vide'}
                    </h2>
                    <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md leading-relaxed">
                      Créez votre premier diagramme (<strong>mindmap</strong>, <strong>activity</strong> BPM/RACI, <strong>er</strong>, <strong>sequence</strong>, <strong>component</strong>, <strong>class</strong> ou <strong>state</strong>) avec <em>Generate with AI</em> à partir de votre cahier des charges.
                    </p>
                    <button
                      type="button"
                      onClick={() => setShowNewDiagram(true)}
                      className="flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-pine-600 hover:bg-pine-700 rounded-md"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>Créer votre premier diagramme</span>
                    </button>
                  </div>
                )}
              </div>

              {/* Compact Bottom AI Prompt Refinement Bar */}
              {activeDiagram && (
                <form
                  onSubmit={handleAIRefine}
                  className="shrink-0 flex items-center gap-2.5 px-4 py-2.5 bg-white dark:bg-[#111618] border-t border-slate-200 dark:border-slate-800"
                >
                  <Sparkles className="w-4 h-4 text-pine-600 dark:text-pine-400 shrink-0" />
                  <input
                    type="text"
                    value={aiInput}
                    onChange={(e) => setAiInput(e.target.value)}
                    placeholder="Ask AI to refine this diagram or add @prompt specs (e.g. 'Add Redis rate limiting and error retry path')..."
                    className="flex-1 min-w-0 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-md px-3 py-1.5 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-pine-600/30"
                  />
                  <button
                    type="submit"
                    disabled={aiBusy || !aiInput.trim()}
                    className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-pine-600 hover:bg-pine-700 rounded-md disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
                  >
                    {aiBusy ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Send className="w-3.5 h-3.5" />
                    )}
                    <span>{aiBusy ? 'Updating...' : 'Apply Prompt'}</span>
                  </button>
                </form>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Toast Feedback */}
      {toast && (
        <div className="fixed bottom-16 right-5 z-50 bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-xs font-medium px-4 py-2.5 rounded-lg shadow-lg max-w-sm">
          {toast}
        </div>
      )}

      {/* Modals */}
      {showNewDiagram && (
        <NewDiagramModal
          onClose={() => setShowNewDiagram(false)}
          onCreate={handleCreateDiagram}
        />
      )}
      {showEmptyProject && (
        <NewEmptyProjectModal
          onClose={() => setShowEmptyProject(false)}
          onReset={handleResetEmptyProject}
        />
      )}
      {showAuthModal && (
        <Auth2FAModal
          hasUsers={hasAuthUsers}
          reasonMessage={authReason}
          onClose={() => {
            setShowAuthModal(false);
            setAuthReason(null);
          }}
          onAuthenticated={({ token, user, gitIdentity: nextGit }) => {
            setAuthToken(token);
            setAuthUser(user);
            setGitIdentity(nextGit);
            setHasAuthUsers(true);
            setAuthReason(null);
            notify(
              `2FA validée · Git propagé : ${nextGit.formatted}${nextGit.gitConfigSynced ? ' (git config --local)' : ' (env)'}`
            );
          }}
        />
      )}
      {showCommitModal && activeDiagram && (
        <CommitModal
          branch={activeBranch}
          onClose={() => setShowCommitModal(false)}
          onCommit={handleCommit}
        />
      )}
      {showBranchModal && activeDiagram && (
        <NewBranchModal
          fromBranch={activeBranch}
          onClose={() => setShowBranchModal(false)}
          onCreate={handleCreateBranch}
        />
      )}
      {showPRModal && activeDiagram && (
        <OpenPRModal
          sourceBranch={activeBranch}
          targetBranch={activeDiagram.defaultBranch}
          onClose={() => setShowPRModal(false)}
          onCreate={handleOpenPR}
        />
      )}
    </div>
  );
}
