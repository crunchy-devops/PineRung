import React, { useMemo, useState } from 'react';
import { ArrowUpRight, Check, Copy, Loader2, Search, Sparkles } from 'lucide-react';
import type { DiagramDoc, PromptDirective } from '../shared/types.ts';
import { extractPrompts } from '../lib/plantuml/index.ts';

interface PromptRegistryViewProps {
  diagrams: DiagramDoc[];
  onOpenDiagram: (diagramId: string, branch: string) => void;
}

interface PromptRow extends PromptDirective {
  diagramId: string;
  diagramTitle: string;
  diagramType: string;
  branch: string;
}

export function PromptRegistryView({ diagrams, onOpenDiagram }: PromptRegistryViewProps) {
  const [query, setQuery] = useState('');
  const [roleFilter, setRoleFilter] = useState<'all' | PromptDirective['role']>('all');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [compiledPack, setCompiledPack] = useState<{
    diagramTitle: string;
    systemPrompt: string;
    tasks: string[];
    edgeCases: string[];
  } | null>(null);
  const [compilingId, setCompilingId] = useState<string | null>(null);
  const [compileError, setCompileError] = useState<string | null>(null);

  const rows = useMemo<PromptRow[]>(() => {
    const all: PromptRow[] = [];
    for (const d of diagrams) {
      const branch = d.activeBranches[d.defaultBranch];
      if (!branch) continue;
      const directives = extractPrompts(branch.source);
      for (const dir of directives) {
        all.push({
          ...dir,
          id: `${d.id}-${dir.line}`,
          diagramId: d.id,
          diagramTitle: d.title,
          diagramType: d.type,
          branch: d.defaultBranch,
        });
      }
    }
    return all;
  }, [diagrams]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rows.filter((r) => {
      if (roleFilter !== 'all' && r.role !== roleFilter) return false;
      if (!q) return true;
      return (
        r.text.toLowerCase().includes(q) ||
        r.target.toLowerCase().includes(q) ||
        r.diagramTitle.toLowerCase().includes(q)
      );
    });
  }, [rows, query, roleFilter]);

  const copyPrompt = async (row: PromptRow) => {
    try {
      await navigator.clipboard.writeText(`[${row.role}] ${row.target}: ${row.text}`);
      setCopiedId(row.id);
      setTimeout(() => setCopiedId(null), 1400);
    } catch {
      // Ignore
    }
  };

  const compilePack = async (diagram: DiagramDoc) => {
    setCompileError(null);
    setCompilingId(diagram.id);
    try {
      const src = diagram.activeBranches[diagram.defaultBranch]?.source ?? '';
      const res = await fetch('/api/ai/compile-prompts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: diagram.title, source: src }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to compile prompt pack.');
      setCompiledPack({ diagramTitle: diagram.title, ...data });
    } catch (err) {
      setCompileError(err instanceof Error ? err.message : 'Failed to compile prompt pack.');
    } finally {
      setCompilingId(null);
    }
  };

  return (
    <div className="flex-1 min-h-0 overflow-y-auto bg-slate-50 dark:bg-[#0d1113] p-6">
      <div className="max-w-6xl mx-auto space-y-6">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold text-slate-900 dark:text-slate-100 tracking-tight">
              AI Prompt Registry
            </h1>
            <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
              Every <code className="text-pine-700 dark:text-pine-400">' @prompt[role]</code> directive parsed live from canonical main branches.
            </p>
          </div>
          <div className="text-xs font-mono tabular-nums text-slate-500">
            {filtered.length} of {rows.length} prompts indexed
          </div>
        </div>

        {/* Compile Pack Strip */}
        <div className="bg-white dark:bg-[#141a1d] border border-slate-200 dark:border-slate-800 rounded-lg p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Compile Implementation Prompt Pack
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {diagrams.slice(0, 4).map((d) => (
                <button
                  key={d.id}
                  type="button"
                  disabled={compilingId !== null}
                  onClick={() => compilePack(d)}
                  className="flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 rounded-md hover:border-pine-600/50 hover:bg-pine-50/60 dark:hover:bg-pine-900/30 transition-colors disabled:opacity-50 whitespace-nowrap"
                >
                  {compilingId === d.id ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-pine-600" />
                  ) : (
                    <Sparkles className="w-3.5 h-3.5 text-pine-600 dark:text-pine-400" />
                  )}
                  <span>{d.title}</span>
                </button>
              ))}
            </div>
          </div>

          {compileError && (
            <div className="text-xs text-rose-700 dark:text-rose-300 bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 rounded px-3 py-2">
              {compileError}
            </div>
          )}

          {compiledPack && (
            <div className="pt-3 border-t border-slate-100 dark:border-slate-800 grid grid-cols-1 lg:grid-cols-3 gap-4 text-xs">
              <div className="lg:col-span-3 flex items-center justify-between">
                <span className="font-semibold text-pine-700 dark:text-pine-400">
                  Compiled Pack: {compiledPack.diagramTitle}
                </span>
                <button
                  type="button"
                  onClick={() => setCompiledPack(null)}
                  className="text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
                >
                  Dismiss
                </button>
              </div>
              <div className="space-y-1.5 lg:col-span-2">
                <div className="font-semibold text-slate-700 dark:text-slate-300">System Prompt</div>
                <pre className="p-3 rounded-md bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 whitespace-pre-wrap font-mono text-[11.5px] leading-relaxed text-slate-800 dark:text-slate-200">
                  {compiledPack.systemPrompt}
                </pre>
              </div>
              <div className="space-y-3">
                <div>
                  <div className="font-semibold text-slate-700 dark:text-slate-300 mb-1">Tasks</div>
                  <ul className="list-disc pl-4 space-y-1 text-slate-600 dark:text-slate-400">
                    {compiledPack.tasks.map((t, i) => (
                      <li key={i}>{t}</li>
                    ))}
                  </ul>
                </div>
                <div>
                  <div className="font-semibold text-slate-700 dark:text-slate-300 mb-1">Edge Cases</div>
                  <ul className="list-disc pl-4 space-y-1 text-slate-600 dark:text-slate-400">
                    {compiledPack.edgeCases.map((e, i) => (
                      <li key={i}>{e}</li>
                    ))}
                  </ul>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Search & Role Filters */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="relative flex-1 min-w-[240px] max-w-md">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search prompts, components, or diagrams..."
              className="w-full pl-9 pr-3 py-2 text-sm bg-white dark:bg-[#141a1d] border border-slate-200 dark:border-slate-800 rounded-md text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-pine-600/30"
            />
          </div>

          <div className="flex items-center gap-1 p-1 bg-slate-200/70 dark:bg-slate-900 rounded-lg">
            {(['all', 'system', 'feature', 'constraint', 'test'] as const).map((role) => (
              <button
                key={role}
                type="button"
                onClick={() => setRoleFilter(role)}
                className={`px-3 py-1 text-xs font-medium capitalize rounded-md transition-colors whitespace-nowrap ${
                  roleFilter === role
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                {role}
              </button>
            ))}
          </div>
        </div>

        {/* Registry Table */}
        <div className="bg-white dark:bg-[#141a1d] border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900/50 text-xs font-semibold text-slate-600 dark:text-slate-400">
                  <th className="py-2.5 px-4">Role</th>
                  <th className="py-2.5 px-4">Target</th>
                  <th className="py-2.5 px-4">Instruction</th>
                  <th className="py-2.5 px-4">Diagram</th>
                  <th className="py-2.5 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 text-sm">
                {filtered.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="py-10 text-center text-xs text-slate-500">
                      No matching prompt directives found.
                    </td>
                  </tr>
                ) : (
                  filtered.map((row) => (
                    <tr key={row.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-900/40 transition-colors">
                      <td className="py-3 px-4 text-xs font-mono font-medium capitalize text-pine-700 dark:text-pine-400 whitespace-nowrap">
                        {row.role}
                      </td>
                      <td className="py-3 px-4 text-xs font-semibold text-slate-900 dark:text-slate-100 whitespace-nowrap">
                        {row.target}
                      </td>
                      <td className="py-3 px-4 text-xs text-slate-700 dark:text-slate-300 leading-relaxed max-w-md">
                        {row.text}
                      </td>
                      <td className="py-3 px-4 text-xs text-slate-500 dark:text-slate-400 whitespace-nowrap">
                        <span>{row.diagramTitle}</span>
                        <span aria-hidden="true" className="mx-1.5">·</span>
                        <span className="font-mono tabular-nums">L{row.line}</span>
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => copyPrompt(row)}
                            title="Copy prompt directive"
                            className="p-1.5 text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 rounded hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                          >
                            {copiedId === row.id ? (
                              <Check className="w-3.5 h-3.5 text-pine-600" />
                            ) : (
                              <Copy className="w-3.5 h-3.5" />
                            )}
                          </button>
                          <button
                            type="button"
                            onClick={() => onOpenDiagram(row.diagramId, row.branch)}
                            title="Open diagram in Studio"
                            className="p-1.5 text-slate-500 hover:text-pine-700 dark:hover:text-pine-300 rounded hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                          >
                            <ArrowUpRight className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
}
