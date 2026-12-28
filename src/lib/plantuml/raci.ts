export type RaciRole = 'R' | 'A' | 'C' | 'I' | 'R/A' | '';

export interface RaciTask {
  id: string;
  index: number;
  line: number;
  label: string;
  ownerLane: string;
  kind: 'task' | 'decision';
  assignments: Record<string, RaciRole>;
  explicit: boolean;
}

export interface RaciIssue {
  taskId: string;
  taskIndex: number;
  kind: 'missing_r' | 'missing_a' | 'multiple_a';
  message: string;
}

export interface RaciMatrix {
  title?: string;
  roles: string[];
  tasks: RaciTask[];
  issues: RaciIssue[];
  hasSwimlanes: boolean;
}

const APPROVAL_PATTERN =
  /\b(approv\w*|valid\w*|sign\w*|authori[sz]\w*|decide\w*|décid\w*|review\w*|verif\w*|vérif\w*|audit\w*|contrôl\w*|control\w*|accept\w*|refus\w*|reject\w*|arbitr\w*)\b/i;

const INFORM_PATTERN =
  /\b(notif\w*|inform\w*|send\w*|envoyer|envoie|alerter|alert\w*|email\w*|mail\w*|publi\w*|diffus\w*|partag\w*|communiqu\w*)\b/i;

const CONSULT_PATTERN =
  /\b(consult\w*|ask\w*|request\s+feedback|avis|sollicit\w*|estim\w*|chiffr\w*|analys\w*|escalad\w*|coordonn\w*)\b/i;

function normalizeLaneName(raw: string): string {
  // Strips optional PlantUML swimlane color prefix like |#AntiqueWhite|Sales|
  return raw
    .replace(/^#[a-zA-Z0-9]+\|/, '')
    .replace(/\|/g, '')
    .replace(/^["']|["']$/g, '')
    .trim();
}

function parseExplicitRaci(spec: string): Record<string, RaciRole> {
  const out: Record<string, RaciRole> = {};
  const parts = spec.split(/[;,]/);
  for (const part of parts) {
    const m = part.trim().match(/^(R\/A|A\/R|R|A|C|I)\s*=\s*(.+)$/i);
    if (!m) continue;
    const rawCode = m[1].toUpperCase();
    const roleCode: RaciRole =
      rawCode === 'A/R' || rawCode === 'R/A'
        ? 'R/A'
        : (rawCode as RaciRole);
    const lane = normalizeLaneName(m[2]);
    if (lane) out[lane] = roleCode;
  }
  return out;
}

export function extractRaciMatrix(source: string): RaciMatrix {
  const lines = source.replace(/\r\n/g, '\n').split('\n');
  const titleMatch = source.match(/^\s*title\s+(.+)$/im);
  const title = titleMatch ? titleMatch[1].trim().replace(/^["']|["']$/g, '') : undefined;

  const roles: string[] = [];
  const roleSet = new Set<string>();
  const ensureRole = (name: string): string => {
    const clean = normalizeLaneName(name);
    if (!clean) return 'Processus';
    if (!roleSet.has(clean)) {
      roleSet.add(clean);
      roles.push(clean);
    }
    return clean;
  };

  let currentLane = '';
  let hasSwimlanes = false;
  let pendingRaciComment: Record<string, RaciRole> | null = null;
  const tasks: RaciTask[] = [];

  lines.forEach((raw, idx) => {
    const lineNum = idx + 1;
    const t = raw.trim();

    if (!t || /^@start/i.test(t) || /^@end/i.test(t) || /^title\s+/i.test(t) || /^skinparam\b/i.test(t)) {
      return;
    }

    // Dedicated comment directive right before a task: ' @raci A=Manager, C=Legal, I=Client
    const raciComment = t.match(/^'\s*@raci\s*:?\s*(.+)$/i);
    if (raciComment) {
      pendingRaciComment = parseExplicitRaci(raciComment[1]);
      return;
    }

    if (t.startsWith("'")) return;

    // Swimlane declaration: |Role| or |#Color|Role|
    const laneMatch = t.match(/^\|(?:#[a-zA-Z0-9]+\|)?([^|]+)\|$/);
    if (laneMatch) {
      hasSwimlanes = true;
      currentLane = ensureRole(laneMatch[1]);
      return;
    }

    // Activity action: :Label; (optional trailing inline comment: ' @raci ...)
    const actionMatch = t.match(/^:(.+?);(?:\s*'\s*@raci\s*:?\s*(.+))?$/i);
    if (actionMatch) {
      const label = actionMatch[1].replace(/\\n/g, ' ').trim();
      const inlineSpec = actionMatch[2] ? parseExplicitRaci(actionMatch[2]) : null;
      const explicitSpec = inlineSpec || pendingRaciComment;
      pendingRaciComment = null;

      const ownerLane = currentLane ? ensureRole(currentLane) : ensureRole('Équipe');
      const assignments: Record<string, RaciRole> = {};

      if (explicitSpec && Object.keys(explicitSpec).length > 0) {
        for (const [lane, code] of Object.entries(explicitSpec)) {
          const r = ensureRole(lane);
          assignments[r] = code;
        }
        if (!assignments[ownerLane]) {
          assignments[ownerLane] = 'R';
        }
      } else {
        const isApproval = APPROVAL_PATTERN.test(label);
        assignments[ownerLane] = isApproval ? 'R/A' : 'R';
      }

      tasks.push({
        id: `task-${tasks.length + 1}`,
        index: tasks.length + 1,
        line: lineNum,
        label,
        ownerLane,
        kind: 'task',
        assignments,
        explicit: Boolean(explicitSpec && Object.keys(explicitSpec).length > 0),
      });
      return;
    }

    // Decision node: if (Condition?) then (yes)
    const ifMatch = t.match(/^if\s*\(([^)]+)\)\s*then/i);
    if (ifMatch) {
      const label = ifMatch[1].trim();
      const ownerLane = currentLane ? ensureRole(currentLane) : ensureRole('Équipe');
      const explicitSpec = pendingRaciComment;
      pendingRaciComment = null;

      const assignments: Record<string, RaciRole> = {};
      if (explicitSpec && Object.keys(explicitSpec).length > 0) {
        for (const [lane, code] of Object.entries(explicitSpec)) {
          const r = ensureRole(lane);
          assignments[r] = code;
        }
      } else {
        assignments[ownerLane] = 'R/A';
      }

      tasks.push({
        id: `task-${tasks.length + 1}`,
        index: tasks.length + 1,
        line: lineNum,
        label: `Décision : ${label}`,
        ownerLane,
        kind: 'decision',
        assignments,
        explicit: Boolean(explicitSpec && Object.keys(explicitSpec).length > 0),
      });
    }
  });

  // Second pass: infer C/I when a non-explicit task explicitly mentions another swimlane name
  for (const task of tasks) {
    if (task.explicit) continue;
    const lowerLabel = task.label.toLowerCase();
    for (const role of roles) {
      if (role === task.ownerLane || task.assignments[role]) continue;
      const roleTokens = role
        .toLowerCase()
        .split(/[\s/&_-]+/)
        .filter((w) => w.length >= 4);
      const mentioned =
        lowerLabel.includes(role.toLowerCase()) ||
        roleTokens.some((tok) => lowerLabel.includes(tok));
      if (!mentioned) continue;
      if (CONSULT_PATTERN.test(task.label)) {
        task.assignments[role] = 'C';
      } else if (INFORM_PATTERN.test(task.label)) {
        task.assignments[role] = 'I';
      } else {
        task.assignments[role] = 'I';
      }
    }
  }

  // Validate RACI governance rules
  const issues: RaciIssue[] = [];
  for (const task of tasks) {
    const vals = Object.values(task.assignments);
    const hasR = vals.some((v) => v === 'R' || v === 'R/A');
    const aCount = vals.filter((v) => v === 'A' || v === 'R/A').length;

    if (!hasR) {
      issues.push({
        taskId: task.id,
        taskIndex: task.index,
        kind: 'missing_r',
        message: `Tâche #${task.index} (« ${task.label} ») sans responsable (R).`,
      });
    }
    if (aCount === 0) {
      issues.push({
        taskId: task.id,
        taskIndex: task.index,
        kind: 'missing_a',
        message: `Tâche #${task.index} (« ${task.label} ») sans approbateur (A).`,
      });
    } else if (aCount > 1) {
      issues.push({
        taskId: task.id,
        taskIndex: task.index,
        kind: 'multiple_a',
        message: `Tâche #${task.index} (« ${task.label} ») possède ${aCount} approbateurs (A).`,
      });
    }
  }

  return {
    title,
    roles,
    tasks,
    issues,
    hasSwimlanes,
  };
}

export function applyRaciAnnotationsToSource(
  source: string,
  tasks: RaciTask[]
): string {
  const lines = source.replace(/\r\n/g, '\n').split('\n');
  const byLine = new Map<number, RaciTask>();
  for (const task of tasks) {
    byLine.set(task.line, task);
  }

  const out: string[] = [];
  lines.forEach((raw, idx) => {
    const lineNum = idx + 1;
    const task = byLine.get(lineNum);
    if (!task) {
      out.push(raw);
      return;
    }

    const entries = Object.entries(task.assignments)
      .filter(([, code]) => code !== '')
      .map(([role, code]) => `${code}=${role}`);
    const directive = `' @raci ${entries.join(', ')}`;
    const trimmedPrev = out.length > 0 ? out[out.length - 1].trim() : '';

    if (task.kind === 'task') {
      // Replace inline ' @raci ... on the same line, or remove previous standalone @raci line
      if (/^'\s*@raci\b/i.test(trimmedPrev)) {
        out.pop();
      }
      const base = raw.replace(/\s*'\s*@raci\b.*$/i, '');
      out.push(entries.length > 0 ? `${base} ${directive}` : base);
    } else {
      // For decisions, keep a clean ' @raci comment line right above the if() line
      if (/^'\s*@raci\b/i.test(trimmedPrev)) {
        out.pop();
      }
      if (entries.length > 0) {
        const indent = raw.match(/^\s*/)?.[0] ?? '';
        out.push(`${indent}${directive}`);
      }
      out.push(raw);
    }
  });

  return out.join('\n');
}

export function raciMatrixToCSV(matrix: RaciMatrix): string {
  const escape = (s: string) => `"${s.replace(/"/g, '""')}"`;
  const header = ['#', 'Activité', 'Swimlane', ...matrix.roles].map(escape).join(',');
  const rows = matrix.tasks.map((t) =>
    [
      String(t.index),
      t.label,
      t.ownerLane,
      ...matrix.roles.map((r) => t.assignments[r] || ''),
    ]
      .map(escape)
      .join(',')
  );
  return [header, ...rows].join('\n');
}

export function raciMatrixToMarkdown(matrix: RaciMatrix): string {
  const title = matrix.title ? `### Matrice RACI — ${matrix.title}\n\n` : '### Matrice RACI\n\n';
  const header = `| # | Activité | Swimlane | ${matrix.roles.join(' | ')} |`;
  const sep = `| --- | --- | --- | ${matrix.roles.map(() => '---').join(' | ')} |`;
  const rows = matrix.tasks.map(
    (t) =>
      `| ${t.index} | ${t.label.replace(/\|/g, '/')} | ${t.ownerLane} | ${matrix.roles
        .map((r) => t.assignments[r] || '—')
        .join(' | ')} |`
  );
  return `${title}${[header, sep, ...rows].join('\n')}`;
}
