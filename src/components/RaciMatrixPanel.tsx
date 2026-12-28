import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  Download,
  Loader2,
  Sparkles,
} from 'lucide-react';
import {
  applyRaciAnnotationsToSource,
  extractRaciMatrix,
  raciMatrixToCSV,
  raciMatrixToMarkdown,
  type RaciRole,
} from '../lib/plantuml/index.ts';

interface RaciMatrixPanelProps {
  source: string;
  title: string;
  onApplySource: (nextSource: string, toastMessage?: string) => void;
}

const CYCLE_ORDER: RaciRole[] = ['', 'R', 'A', 'R/A', 'C', 'I'];

const ROLE_CELL_STYLE: Record<RaciRole, string> = {
  '': 'text-slate-300 dark:text-slate-600 hover:bg-slate-100 dark:hover:bg-slate-800/70',
  R: 'bg-pine-50/90 dark:bg-pine-950/60 text-pine-800 dark:text-pine-300 font-bold hover:bg-pine-100 dark:hover:bg-pine-900/60',
  A: 'bg-amber-50/90 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300 font-bold hover:bg-amber-100 dark:hover:bg-amber-900/50',
  'R/A': 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300 font-bold hover:bg-emerald-100 dark:hover:bg-emerald-900/60',
  C: 'bg-sky-50/90 dark:bg-sky-950/50 text-sky-800 dark:text-sky-300 font-semibold hover:bg-sky-100 dark:hover:bg-sky-900/50',
  I: 'bg-slate-100/90 dark:bg-slate-800/70 text-slate-700 dark:text-slate-300 font-medium hover:bg-slate-200/80 dark:hover:bg-slate-700/70',
};

export function RaciMatrixPanel({ source, title, onApplySource }: RaciMatrixPanelProps) {
  const matrix = useMemo(() => extractRaciMatrix(source), [source]);
  const [copiedMd, setCopiedMd] = useState(false);
  const [enriching, setEnriching] = useState(false);
  const [aiMessage, setAiMessage] = useState<string | null>(null);
  const [aiError, setAiError] = useState<string | null>(null);

  const handleCycleCell = (taskId: string, role: string) => {
    const nextTasks = matrix.tasks.map((t) => {
      if (t.id !== taskId) return t;
      const cur = t.assignments[role] ?? '';
      const idx = CYCLE_ORDER.indexOf(cur);
      const next = CYCLE_ORDER[(idx + 1) % CYCLE_ORDER.length];
      return {
        ...t,
        assignments: {
          ...t.assignments,
          [role]: next,
        },
      };
    });
    const nextSource = applyRaciAnnotationsToSource(source, nextTasks);
    onApplySource(nextSource);
  };

  const handleInsertSampleBPM = () => {
    const sample = `@startuml
title Processus Validation Commande (BPM)
' @prompt[feature] BPM: Générer la matrice RACI à partir des swimlanes.

|Client|
start
:Soumettre la commande; ' @raci R=Client, I=Commercial

|Commercial|
:Vérifier la conformité client; ' @raci R=Commercial, C=Finance

|Finance|
if (Crédit suffisant ?) then (oui)
  :Valider le paiement; ' @raci R/A=Finance, I=Commercial
else (non)
  :Demander un acompte au Client; ' @raci R=Finance, A=Direction, I=Client
endif

|Logistique|
:Expédier et notifier le Client; ' @raci R=Logistique, I=Client

|Direction|
:Approuver la clôture; ' @raci R/A=Direction, I=Finance

stop
@enduml`;
    onApplySource(sample, 'Modèle BPM avec swimlanes inséré.');
  };

  const handleExportCSV = () => {
    const csv = raciMatrixToCSV(matrix);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${title.toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'processus'}-raci.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleCopyMarkdown = async () => {
    try {
      await navigator.clipboard.writeText(raciMatrixToMarkdown(matrix));
      setCopiedMd(true);
      setTimeout(() => setCopiedMd(false), 1600);
    } catch {
      // Clipboard API unavailable
    }
  };

  const handleEnrichAI = async () => {
    if (matrix.tasks.length === 0) return;
    setAiError(null);
    setAiMessage(null);
    setEnriching(true);
    try {
      const res = await fetch('/api/ai/enrich-raci', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          source,
          roles: matrix.roles,
          tasks: matrix.tasks.map((t) => ({
            index: t.index,
            label: t.label,
            ownerLane: t.ownerLane,
            kind: t.kind,
          })),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Échec de l’enrichissement IA.');

      const byIndex = new Map<number, Record<string, RaciRole>>();
      for (const item of data.assignments || []) {
        const rec: Record<string, RaciRole> = {};
        for (const entry of item.entries || []) {
          if (matrix.roles.includes(entry.role)) {
            rec[entry.role] = entry.code;
          }
        }
        byIndex.set(item.taskIndex, rec);
      }

      const nextTasks = matrix.tasks.map((t) => {
        const proposed = byIndex.get(t.index);
        if (!proposed) return t;
        return { ...t, assignments: proposed };
      });
      const nextSource = applyRaciAnnotationsToSource(source, nextTasks);
      setAiMessage(data.summary || 'Matrice RACI complétée et enregistrée dans le code PlantUML.');
      onApplySource(nextSource, 'Matrice RACI enrichie via l’IA.');
    } catch (err) {
      setAiError(err instanceof Error ? err.message : 'Échec de l’enrichissement IA.');
    } finally {
      setEnriching(false);
    }
  };

  if (matrix.tasks.length === 0) {
    return (
      <div className="flex-1 min-h-0 flex flex-col items-center justify-center p-8 text-center bg-white dark:bg-[#111618]">
        <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
          Aucune activité BPM avec swimlanes détectée
        </h3>
        <p className="mt-1.5 text-sm text-slate-500 dark:text-slate-400 max-w-md leading-relaxed">
          Utilisez la syntaxe PlantUML <code className="text-pine-700 dark:text-pine-400">|Rôle|</code> suivie de tâches <code className="text-pine-700 dark:text-pine-400">:Action;</code> ou de décisions <code className="text-pine-700 dark:text-pine-400">if (...)</code> pour générer automatiquement la matrice RACI.
        </p>
        <button
          type="button"
          onClick={handleInsertSampleBPM}
          className="mt-4 px-4 py-2 text-xs font-semibold text-white bg-pine-600 hover:bg-pine-700 rounded-md transition-colors"
        >
          Charger un exemple BPM
        </button>
      </div>
    );
  }

  return (
    <div className="flex-1 min-h-0 flex flex-col bg-white dark:bg-[#111618] overflow-hidden">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40 shrink-0">
        <div className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-400 whitespace-nowrap">
          <span className="font-semibold text-slate-900 dark:text-slate-100">Matrice RACI</span>
          <span aria-hidden="true">·</span>
          <span className="font-mono tabular-nums">{matrix.tasks.length} tâches</span>
          <span aria-hidden="true">·</span>
          <span className="font-mono tabular-nums">{matrix.roles.length} rôles</span>
          <span aria-hidden="true">·</span>
          {matrix.issues.length === 0 ? (
            <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400 font-medium">
              <CheckCircle2 className="w-3.5 h-3.5" />
              Conforme
            </span>
          ) : (
            <span className="inline-flex items-center gap-1 text-amber-700 dark:text-amber-400 font-medium">
              <AlertTriangle className="w-3.5 h-3.5" />
              {matrix.issues.length} alerte{matrix.issues.length > 1 ? 's' : ''}
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            disabled={enriching}
            onClick={handleEnrichAI}
            className="flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium text-pine-800 dark:text-pine-200 bg-pine-50 dark:bg-pine-900/40 border border-pine-200 dark:border-pine-800 rounded-md hover:bg-pine-100 dark:hover:bg-pine-900/60 transition-colors disabled:opacity-50 whitespace-nowrap"
          >
            {enriching ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Sparkles className="w-3.5 h-3.5" />
            )}
            <span>Enrichir IA</span>
          </button>
          <button
            type="button"
            onClick={handleCopyMarkdown}
            className="flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 rounded-md hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap"
          >
            {copiedMd ? <Check className="w-3.5 h-3.5 text-pine-600" /> : <Copy className="w-3.5 h-3.5" />}
            <span>{copiedMd ? 'Copié' : 'Markdown'}</span>
          </button>
          <button
            type="button"
            onClick={handleExportCSV}
            className="flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 rounded-md hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            <span>CSV</span>
          </button>
        </div>
      </div>

      {/* Scrollable Body */}
      <div className="flex-1 min-h-0 overflow-auto p-4 space-y-4">
        {aiMessage && (
          <div className="px-3 py-2 text-xs text-pine-900 dark:text-pine-200 bg-pine-50/80 dark:bg-pine-950/40 border border-pine-200 dark:border-pine-800 rounded-md">
            {aiMessage}
          </div>
        )}
        {aiError && (
          <div className="px-3 py-2 text-xs text-rose-700 dark:text-rose-300 bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 rounded-md">
            {aiError}
          </div>
        )}

        <div className="border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left">
              <thead>
                <tr className="bg-slate-50 dark:bg-slate-900/60 border-b border-slate-200 dark:border-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-300">
                  <th className="py-2.5 px-3 w-10 text-center font-mono">#</th>
                  <th className="py-2.5 px-3 min-w-[200px]">Activité BPM</th>
                  {matrix.roles.map((role) => (
                    <th
                      key={role}
                      className="py-2.5 px-3 text-center whitespace-nowrap border-l border-slate-200/80 dark:border-slate-800/80 min-w-[92px]"
                    >
                      {role}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 text-xs">
                {matrix.tasks.map((task) => {
                  const hasIssue = matrix.issues.some((i) => i.taskId === task.id);
                  return (
                    <tr
                      key={task.id}
                      className="hover:bg-slate-50/60 dark:hover:bg-slate-900/30 transition-colors"
                    >
                      <td className="py-2.5 px-3 text-center font-mono tabular-nums text-slate-500">
                        {task.index}
                      </td>
                      <td className="py-2.5 px-3">
                        <div className="flex items-start gap-1.5">
                          <span className="font-medium text-slate-900 dark:text-slate-100 leading-snug">
                            {task.label}
                          </span>
                          {hasIssue && (
                            <AlertTriangle
                              className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5"
                              aria-label="Règle RACI à vérifier"
                            />
                          )}
                        </div>
                        <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                          {task.ownerLane}
                          <span aria-hidden="true" className="mx-1.5">·</span>
                          <span className="font-mono tabular-nums">L{task.line}</span>
                        </div>
                      </td>
                      {matrix.roles.map((role) => {
                        const code = task.assignments[role] ?? '';
                        return (
                          <td
                            key={role}
                            className="p-0 border-l border-slate-100 dark:border-slate-800/80 text-center"
                          >
                            <button
                              type="button"
                              onClick={() => handleCycleCell(task.id, role)}
                              title={`Cliquer pour modifier le rôle de ${role} sur la tâche #${task.index}`}
                              className={`w-full h-12 flex items-center justify-center font-mono text-xs transition-colors cursor-pointer focus:outline-none focus:ring-2 focus:ring-inset focus:ring-pine-600/40 ${ROLE_CELL_STYLE[code]}`}
                            >
                              {code || '—'}
                            </button>
                          </td>
                        );
                      })}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>

        {/* Governance Alerts */}
        {matrix.issues.length > 0 && (
          <div className="bg-amber-50/70 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/70 rounded-lg p-3.5 space-y-1.5">
            <div className="text-xs font-semibold text-amber-900 dark:text-amber-200">
              Vérifications de gouvernance RACI
            </div>
            <ul className="space-y-1 text-xs text-amber-800 dark:text-amber-300 list-disc pl-4">
              {matrix.issues.map((issue, idx) => (
                <li key={idx}>{issue.message}</li>
              ))}
            </ul>
          </div>
        )}

        {/* Quiet Legend */}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-slate-500 dark:text-slate-400 pt-1">
          <span><strong className="font-mono text-pine-700 dark:text-pine-400">R</strong> Réalisateur</span>
          <span><strong className="font-mono text-amber-700 dark:text-amber-400">A</strong> Approbateur (unique)</span>
          <span><strong className="font-mono text-sky-700 dark:text-sky-400">C</strong> Consulté</span>
          <span><strong className="font-mono text-slate-700 dark:text-slate-300">I</strong> Informé</span>
          <span className="ml-auto">Cliquez sur une cellule pour synchroniser le commentaire <code className="font-mono">' @raci</code> dans le diagramme.</span>
        </div>
      </div>
    </div>
  );
}
