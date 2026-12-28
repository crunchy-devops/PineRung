import type { DiagramSyntaxDiagnostic } from '../../shared/types.ts';
import type { DiagramTheme } from './theme.ts';
import { approxTextWidth, escapeXml, extractTitle, wrapText } from './utils.ts';

type ActNode =
  | { kind: 'start' }
  | { kind: 'stop' }
  | { kind: 'action'; text: string }
  | { kind: 'if'; condition: string; thenLabel: string; elseLabel: string; thenBranch: ActNode[]; elseBranch: ActNode[] }
  | { kind: 'while'; condition: string; isLabel: string; body: ActNode[] }
  | { kind: 'fork'; branches: ActNode[][] };

interface LaneStep {
  kind: 'start' | 'stop' | 'action' | 'decision';
  label: string;
  lane: string;
  branchTag?: string;
}

function normalizeLane(raw: string): string {
  return raw
    .replace(/^#[a-zA-Z0-9]+\|/, '')
    .replace(/\|/g, '')
    .replace(/^["']|["']$/g, '')
    .trim();
}

function renderSwimlaneDiagram(
  lines: string[],
  title: string | undefined,
  theme: DiagramTheme,
  diagnostics: DiagramSyntaxDiagnostic[]
) {
  const lanes: string[] = [];
  const laneIdxMap = new Map<string, number>();
  const ensureLane = (name: string): number => {
    const clean = normalizeLane(name) || 'Processus';
    let idx = laneIdxMap.get(clean);
    if (idx === undefined) {
      idx = lanes.length;
      lanes.push(clean);
      laneIdxMap.set(clean, idx);
    }
    return idx;
  };

  let activeLane = '';
  const steps: LaneStep[] = [];
  const pendingBranchLabel: string[] = [];

  lines.forEach((raw) => {
    const t = raw.trim();
    if (
      !t ||
      t.startsWith("'") ||
      /^@start/i.test(t) ||
      /^@end/i.test(t) ||
      /^title\s+/i.test(t) ||
      /^skinparam\b/i.test(t)
    ) {
      return;
    }

    const laneMatch = t.match(/^\|(?:#[a-zA-Z0-9]+\|)?([^|]+)\|$/);
    if (laneMatch) {
      activeLane = normalizeLane(laneMatch[1]);
      ensureLane(activeLane);
      return;
    }

    if (/^start$/i.test(t)) {
      const l = activeLane || lanes[0] || 'Processus';
      ensureLane(l);
      steps.push({ kind: 'start', label: '', lane: l });
      return;
    }

    if (/^(stop|end)$/i.test(t)) {
      const l = activeLane || lanes[0] || 'Processus';
      ensureLane(l);
      steps.push({ kind: 'stop', label: '', lane: l });
      return;
    }

    const ifMatch = t.match(/^if\s*\(([^)]+)\)\s*then(?:\s*\(([^)]+)\))?/i);
    if (ifMatch) {
      const l = activeLane || lanes[0] || 'Processus';
      ensureLane(l);
      steps.push({ kind: 'decision', label: ifMatch[1].trim(), lane: l });
      if (ifMatch[2]) pendingBranchLabel.push(ifMatch[2].trim());
      return;
    }

    const elseMatch = t.match(/^else(?:\s*\(([^)]+)\))?$/i);
    if (elseMatch) {
      pendingBranchLabel.length = 0;
      if (elseMatch[1]) pendingBranchLabel.push(elseMatch[1].trim());
      return;
    }

    if (/^endif$/i.test(t)) {
      pendingBranchLabel.length = 0;
      return;
    }

    const actionMatch = t.match(/^:(.+?);(?:\s*'.*)?$/);
    if (actionMatch) {
      const l = activeLane || lanes[0] || 'Processus';
      ensureLane(l);
      const tag = pendingBranchLabel.shift();
      steps.push({
        kind: 'action',
        label: actionMatch[1].replace(/\\n/g, ' ').trim(),
        lane: l,
        branchTag: tag,
      });
    }
  });

  if (steps.length === 0 || lanes.length === 0) {
    return null;
  }

  const colW = 228;
  const padX = 28;
  const titleH = title ? 48 : 20;
  const laneHeaderH = 42;
  const topY = titleH + 10;
  const totalW = padX * 2 + lanes.length * colW;

  const laneCenterX = (lane: string) => {
    const idx = laneIdxMap.get(lane) ?? 0;
    return padX + idx * colW + colW / 2;
  };

  // Layout vertical positions row-by-row for crystal-clear BPM reading
  interface PlacedStep extends LaneStep {
    cx: number;
    cy: number;
    w: number;
    h: number;
    index?: number;
  }

  let curY = topY + laneHeaderH + 34;
  let taskNum = 0;
  const placed: PlacedStep[] = steps.map((step) => {
    const cx = laneCenterX(step.lane);
    if (step.kind === 'start' || step.kind === 'stop') {
      const p: PlacedStep = { ...step, cx, cy: curY + 13, w: 26, h: 26 };
      curY += 54;
      return p;
    }
    if (step.kind === 'decision') {
      taskNum++;
      const dw = Math.max(152, Math.min(colW - 36, approxTextWidth(step.label, 11) + 46));
      const dh = 52;
      const p: PlacedStep = { ...step, cx, cy: curY + dh / 2, w: dw, h: dh, index: taskNum };
      curY += dh + 36;
      return p;
    }
    taskNum++;
    const wrapped = wrapText(step.label, 24);
    const w = Math.max(146, Math.min(colW - 34, Math.max(...wrapped.map((ln) => approxTextWidth(ln, 11.5))) + 34));
    const h = wrapped.length * 16 + 24;
    const p: PlacedStep = { ...step, cx, cy: curY + h / 2, w, h, index: taskNum };
    curY += h + 34;
    return p;
  });

  const bodyBottom = curY + 20;
  const totalH = bodyBottom + 24;

  // Lane columns & headers
  const laneBgSvg = lanes
    .map((lane, i) => {
      const x = padX + i * colW;
      const fill = i % 2 === 0 ? theme.bg : theme.surface;
      return `
        <rect x="${x}" y="${topY}" width="${colW}" height="${bodyBottom - topY}" fill="${fill}" stroke="${theme.border}" stroke-width="1.2" />
        <rect x="${x}" y="${topY}" width="${colW}" height="${laneHeaderH}" fill="${theme.surfaceAlt}" stroke="${theme.border}" stroke-width="1.2" />
        <text x="${x + colW / 2}" y="${topY + 25}" text-anchor="middle" fill="${theme.text}" font-family="${theme.fontSans}" font-size="12.5" font-weight="700">${escapeXml(lane)}</text>
      `;
    })
    .join('\n');

  // Orthogonal arrows connecting consecutive BPM steps (including cross-lane handoffs!)
  const arrowsSvg: string[] = [];
  for (let i = 0; i < placed.length - 1; i++) {
    const a = placed[i];
    const b = placed[i + 1];
    const startY = a.cy + a.h / 2;
    const endY = b.cy - b.h / 2;
    const tag = b.branchTag;

    if (Math.abs(a.cx - b.cx) < 2) {
      arrowsSvg.push(
        `<line x1="${a.cx}" y1="${startY}" x2="${b.cx}" y2="${endY - 2}" stroke="${theme.line}" stroke-width="1.4" marker-end="url(#act-arrow)" />`
      );
      if (tag) {
        arrowsSvg.push(
          `<text x="${a.cx + 8}" y="${(startY + endY) / 2 + 4}" fill="${theme.accentText}" font-family="${theme.fontMono}" font-size="10" font-weight="600">${escapeXml(tag)}</text>`
        );
      }
    } else {
      const midY = (startY + endY) / 2;
      arrowsSvg.push(
        `<path d="M ${a.cx} ${startY} L ${a.cx} ${midY} L ${b.cx} ${midY} L ${b.cx} ${endY - 2}" fill="none" stroke="${theme.line}" stroke-width="1.4" marker-end="url(#act-arrow)" />`
      );
      if (tag) {
        const lw = approxTextWidth(tag, 10) + 10;
        const mx = (a.cx + b.cx) / 2;
        arrowsSvg.push(
          `<rect x="${mx - lw / 2}" y="${midY - 8}" width="${lw}" height="16" rx="3" fill="${theme.bg}" stroke="${theme.border}" stroke-width="0.8" />
           <text x="${mx}" y="${midY + 3.5}" text-anchor="middle" fill="${theme.accentText}" font-family="${theme.fontMono}" font-size="9.5" font-weight="600">${escapeXml(tag)}</text>`
        );
      }
    }
  }

  // Draw step shapes
  const nodesSvg = placed
    .map((s) => {
      if (s.kind === 'start') {
        return `<circle cx="${s.cx}" cy="${s.cy}" r="11" fill="${theme.accent}" />`;
      }
      if (s.kind === 'stop') {
        return `
          <circle cx="${s.cx}" cy="${s.cy}" r="12" fill="none" stroke="${theme.borderStrong}" stroke-width="2" />
          <circle cx="${s.cx}" cy="${s.cy}" r="6.5" fill="${theme.borderStrong}" />
        `;
      }
      if (s.kind === 'decision') {
        const x = s.cx;
        const y = s.cy;
        return `
          <polygon points="${x},${y - s.h / 2} ${x + s.w / 2},${y} ${x},${y + s.h / 2} ${x - s.w / 2},${y}" fill="${theme.accentSoft}" stroke="${theme.accent}" stroke-width="1.4" />
          <text x="${x}" y="${y + 4}" text-anchor="middle" fill="${theme.accentText}" font-family="${theme.fontSans}" font-size="11" font-weight="600">${escapeXml(s.label)}</text>
          ${s.index ? `<circle cx="${x - s.w / 2 + 4}" cy="${y - s.h / 2 + 8}" r="9" fill="${theme.accent}" /><text x="${x - s.w / 2 + 4}" y="${y - s.h / 2 + 11.5}" text-anchor="middle" fill="#fff" font-family="${theme.fontMono}" font-size="9.5" font-weight="700">${s.index}</text>` : ''}
        `;
      }
      const wrapped = wrapText(s.label, 24);
      const bx = s.cx - s.w / 2;
      const by = s.cy - s.h / 2;
      return `
        <rect x="${bx}" y="${by}" width="${s.w}" height="${s.h}" rx="8" fill="${theme.bg}" stroke="${theme.borderStrong}" stroke-width="1.35" />
        ${s.index ? `<circle cx="${bx + 12}" cy="${by + 12}" r="8.5" fill="${theme.surfaceAlt}" stroke="${theme.border}" stroke-width="1" /><text x="${bx + 12}" y="${by + 15.5}" text-anchor="middle" fill="${theme.textMuted}" font-family="${theme.fontMono}" font-size="9" font-weight="700">${s.index}</text>` : ''}
        ${wrapped
          .map(
            (ln, i) =>
              `<text x="${s.cx + (wrapped.length === 1 && s.index ? 6 : 0)}" y="${by + 20 + i * 16 + (wrapped.length === 1 ? 0 : 2)}" text-anchor="middle" fill="${theme.text}" font-family="${theme.fontSans}" font-size="11.5" font-weight="500">${escapeXml(ln)}</text>`
          )
          .join('')}
      `;
    })
    .join('\n');

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${Math.ceil(totalW)}" height="${Math.ceil(totalH)}" viewBox="0 0 ${Math.ceil(totalW)} ${Math.ceil(totalH)}">
  <defs>
    <marker id="act-arrow" markerWidth="9" markerHeight="7" refX="8" refY="3.5" orient="auto">
      <polygon points="0 0, 9 3.5, 0 7" fill="${theme.line}" />
    </marker>
  </defs>
  <rect width="100%" height="100%" fill="${theme.bg}" rx="8" />
  ${title ? `<text x="${totalW / 2}" y="30" text-anchor="middle" fill="${theme.text}" font-family="${theme.fontSans}" font-size="16" font-weight="700">${escapeXml(title)}</text>` : ''}
  ${laneBgSvg}
  ${arrowsSvg.join('\n')}
  ${nodesSvg}
</svg>`;

  return {
    svg,
    width: Math.ceil(totalW),
    height: Math.ceil(totalH),
    elementCount: lanes.length + placed.length,
    title,
    diagnostics,
  };
}

export function renderActivityDiagram(source: string, theme: DiagramTheme) {
  const lines = source.replace(/\r\n/g, '\n').split('\n');
  const title = extractTitle(source);
  const diagnostics: DiagramSyntaxDiagnostic[] = [];

  // Detect BPM swimlane syntax (|Lane Name|)
  const hasSwimlanes = lines.some((raw) => /^\s*\|(?:#[a-zA-Z0-9]+\|)?[^|]+\|\s*$/.test(raw));
  if (hasSwimlanes) {
    const res = renderSwimlaneDiagram(lines, title, theme, diagnostics);
    if (res) return res;
  }

  const root: ActNode[] = [];
  const stack: Array<
    | { type: 'if'; node: Extract<ActNode, { kind: 'if' }>; active: 'then' | 'else' }
    | { type: 'while'; node: Extract<ActNode, { kind: 'while' }> }
    | { type: 'fork'; node: Extract<ActNode, { kind: 'fork' }>; branchIdx: number }
  > = [];

  const pushNode = (node: ActNode) => {
    const top = stack[stack.length - 1];
    if (!top) {
      root.push(node);
    } else if (top.type === 'if') {
      if (top.active === 'then') top.node.thenBranch.push(node);
      else top.node.elseBranch.push(node);
    } else if (top.type === 'while') {
      top.node.body.push(node);
    } else if (top.type === 'fork') {
      top.node.branches[top.branchIdx].push(node);
    }
  };

  lines.forEach((raw, idx) => {
    const lineNum = idx + 1;
    const t = raw.trim();
    if (
      !t ||
      t.startsWith("'") ||
      /^@start/i.test(t) ||
      /^@end/i.test(t) ||
      /^title\s+/i.test(t) ||
      /^skinparam\b/i.test(t)
    ) {
      return;
    }

    if (/^start$/i.test(t)) {
      pushNode({ kind: 'start' });
      return;
    }
    if (/^(stop|end)$/i.test(t)) {
      pushNode({ kind: 'stop' });
      return;
    }

    const actionMatch = t.match(/^:(.+?);(?:\s*'.*)?$/);
    if (actionMatch) {
      pushNode({ kind: 'action', text: actionMatch[1].trim() });
      return;
    }

    const ifMatch = t.match(/^if\s*\(([^)]+)\)\s*then(?:\s*\(([^)]+)\))?/i);
    if (ifMatch) {
      const node: Extract<ActNode, { kind: 'if' }> = {
        kind: 'if',
        condition: ifMatch[1].trim(),
        thenLabel: (ifMatch[2] || 'yes').trim(),
        elseLabel: 'no',
        thenBranch: [],
        elseBranch: [],
      };
      pushNode(node);
      stack.push({ type: 'if', node, active: 'then' });
      return;
    }

    const elseMatch = t.match(/^else(?:\s*\(([^)]+)\))?$/i);
    if (elseMatch) {
      const top = stack[stack.length - 1];
      if (top && top.type === 'if') {
        top.active = 'else';
        if (elseMatch[1]) top.node.elseLabel = elseMatch[1].trim();
      } else {
        diagnostics.push({ line: lineNum, severity: 'warning', message: 'Unmatched "else" statement.' });
      }
      return;
    }

    if (/^endif$/i.test(t)) {
      const top = stack[stack.length - 1];
      if (top && top.type === 'if') stack.pop();
      else diagnostics.push({ line: lineNum, severity: 'warning', message: 'Unmatched "endif".' });
      return;
    }

    const whileMatch = t.match(/^while\s*\(([^)]+)\)(?:\s*is\s*\(([^)]+)\))?/i);
    if (whileMatch) {
      const node: Extract<ActNode, { kind: 'while' }> = {
        kind: 'while',
        condition: whileMatch[1].trim(),
        isLabel: (whileMatch[2] || 'yes').trim(),
        body: [],
      };
      pushNode(node);
      stack.push({ type: 'while', node });
      return;
    }

    if (/^endwhile/i.test(t)) {
      const top = stack[stack.length - 1];
      if (top && top.type === 'while') stack.pop();
      return;
    }

    if (/^fork$/i.test(t)) {
      const node: Extract<ActNode, { kind: 'fork' }> = { kind: 'fork', branches: [[]] };
      pushNode(node);
      stack.push({ type: 'fork', node, branchIdx: 0 });
      return;
    }

    if (/^fork\s+again$/i.test(t)) {
      const top = stack[stack.length - 1];
      if (top && top.type === 'fork') {
        top.node.branches.push([]);
        top.branchIdx = top.node.branches.length - 1;
      }
      return;
    }

    if (/^end\s+fork$/i.test(t)) {
      const top = stack[stack.length - 1];
      if (top && top.type === 'fork') stack.pop();
      return;
    }
  });

  if (root.length === 0) {
    return {
      svg: `<svg xmlns="http://www.w3.org/2000/svg" width="520" height="160" viewBox="0 0 520 160">
        <rect width="520" height="160" rx="8" fill="${theme.bg}" />
        <text x="260" y="76" text-anchor="middle" fill="${theme.textMuted}" font-family="${theme.fontSans}" font-size="14" font-weight="500">Empty activity diagram</text>
        <text x="260" y="98" text-anchor="middle" fill="${theme.textMuted}" font-family="${theme.fontMono}" font-size="12">Try: |Client| / start / :Soumettre demande; / stop</text>
      </svg>`,
      width: 520,
      height: 160,
      elementCount: 0,
      title,
      diagnostics,
    };
  }

  let elementCount = 0;
  const shapes: string[] = [];

  const measureBranch = (nodes: ActNode[]): { w: number; h: number } => {
    let maxW = 120;
    let h = 0;
    for (const n of nodes) {
      const m = measureNode(n);
      maxW = Math.max(maxW, m.w);
      h += m.h + 28;
    }
    return { w: maxW, h: Math.max(0, h - 28) };
  };

  const measureNode = (n: ActNode): { w: number; h: number } => {
    if (n.kind === 'start' || n.kind === 'stop') return { w: 30, h: 30 };
    if (n.kind === 'action') {
      const wrapped = wrapText(n.text, 30);
      const maxLine = Math.max(...wrapped.map((l) => approxTextWidth(l, 12)), 60);
      return { w: Math.min(280, maxLine + 36), h: wrapped.length * 16 + 24 };
    }
    if (n.kind === 'if') {
      const condW = Math.max(150, approxTextWidth(n.condition, 11.5) + 46);
      const left = measureBranch(n.thenBranch);
      const right = measureBranch(n.elseBranch);
      const totalW = Math.max(condW, left.w + right.w + 76);
      const totalH = 54 + 34 + Math.max(left.h, right.h, 30) + 38;
      return { w: totalW, h: totalH };
    }
    if (n.kind === 'while') {
      const body = measureBranch(n.body);
      return { w: Math.max(200, body.w + 76), h: 52 + 28 + Math.max(body.h, 36) + 34 };
    }
    if (n.kind === 'fork') {
      const ms = n.branches.map((b) => measureBranch(b));
      const sumW = ms.reduce((a, b) => a + b.w, 0) + Math.max(0, ms.length - 1) * 32;
      const maxH = Math.max(...ms.map((b) => b.h), 36);
      return { w: Math.max(180, sumW), h: 16 + 26 + maxH + 26 + 16 };
    }
    return { w: 120, h: 40 };
  };

  const drawBranch = (nodes: ActNode[], cx: number, startY: number): number => {
    let y = startY;
    for (let i = 0; i < nodes.length; i++) {
      const n = nodes[i];
      const nextY = drawNode(n, cx, y);
      if (i < nodes.length - 1) {
        shapes.push(`<line x1="${cx}" y1="${nextY}" x2="${cx}" y2="${nextY + 26}" stroke="${theme.line}" stroke-width="1.4" marker-end="url(#act-arrow)" />`);
      }
      y = nextY + 28;
    }
    return nodes.length > 0 ? y - 28 : startY;
  };

  const drawNode = (n: ActNode, cx: number, y: number): number => {
    elementCount++;
    if (n.kind === 'start') {
      shapes.push(`<circle cx="${cx}" cy="${y + 13}" r="11" fill="${theme.accent}" />`);
      return y + 24;
    }
    if (n.kind === 'stop') {
      shapes.push(`
        <circle cx="${cx}" cy="${y + 13}" r="12" fill="none" stroke="${theme.borderStrong}" stroke-width="2" />
        <circle cx="${cx}" cy="${y + 13}" r="7" fill="${theme.borderStrong}" />
      `);
      return y + 25;
    }
    if (n.kind === 'action') {
      const wrapped = wrapText(n.text, 30);
      const maxLine = Math.max(...wrapped.map((l) => approxTextWidth(l, 12)), 60);
      const w = Math.min(280, maxLine + 36);
      const h = wrapped.length * 16 + 24;
      shapes.push(`
        <rect x="${cx - w / 2}" y="${y}" width="${w}" height="${h}" rx="10" fill="${theme.surface}" stroke="${theme.borderStrong}" stroke-width="1.35" />
        ${wrapped
          .map(
            (ln, i) =>
              `<text x="${cx}" y="${y + 21 + i * 16}" text-anchor="middle" fill="${theme.text}" font-family="${theme.fontSans}" font-size="12" font-weight="500">${escapeXml(ln)}</text>`
          )
          .join('')}
      `);
      return y + h;
    }
    if (n.kind === 'if') {
      const dw = Math.max(150, approxTextWidth(n.condition, 11.5) + 46);
      const dh = 46;
      const dMidY = y + dh / 2;
      const leftM = measureBranch(n.thenBranch);
      const rightM = measureBranch(n.elseBranch);
      const leftCX = cx - Math.max(leftM.w / 2 + 24, dw / 2 + 20);
      const rightCX = cx + Math.max(rightM.w / 2 + 24, dw / 2 + 20);
      const branchTop = y + dh + 26;
      const mergeY = branchTop + Math.max(leftM.h, rightM.h, 30) + 26;

      shapes.push(`
        <polygon points="${cx},${y} ${cx + dw / 2},${dMidY} ${cx},${y + dh} ${cx - dw / 2},${dMidY}" fill="${theme.accentSoft}" stroke="${theme.accent}" stroke-width="1.4" />
        <text x="${cx}" y="${dMidY + 4}" text-anchor="middle" fill="${theme.accentText}" font-family="${theme.fontSans}" font-size="11.5" font-weight="600">${escapeXml(n.condition)}</text>
        <path d="M ${cx - dw / 2} ${dMidY} L ${leftCX} ${dMidY} L ${leftCX} ${branchTop - 2}" fill="none" stroke="${theme.line}" stroke-width="1.35" marker-end="url(#act-arrow)" />
        <text x="${(cx - dw / 2 + leftCX) / 2}" y="${dMidY - 6}" text-anchor="middle" fill="${theme.accentText}" font-family="${theme.fontMono}" font-size="10" font-weight="600">${escapeXml(n.thenLabel)}</text>
        <path d="M ${cx + dw / 2} ${dMidY} L ${rightCX} ${dMidY} L ${rightCX} ${branchTop - 2}" fill="none" stroke="${theme.line}" stroke-width="1.35" marker-end="url(#act-arrow)" />
        <text x="${(cx + dw / 2 + rightCX) / 2}" y="${dMidY - 6}" text-anchor="middle" fill="${theme.textMuted}" font-family="${theme.fontMono}" font-size="10" font-weight="600">${escapeXml(n.elseLabel)}</text>
      `);

      const leftEnd = drawBranch(n.thenBranch, leftCX, branchTop);
      const rightEnd = drawBranch(n.elseBranch, rightCX, branchTop);

      shapes.push(`
        <path d="M ${leftCX} ${leftEnd} L ${leftCX} ${mergeY} L ${cx - 12} ${mergeY}" fill="none" stroke="${theme.line}" stroke-width="1.35" />
        <path d="M ${rightCX} ${rightEnd} L ${rightCX} ${mergeY} L ${cx + 12} ${mergeY}" fill="none" stroke="${theme.line}" stroke-width="1.35" />
        <polygon points="${cx},${mergeY - 10} ${cx + 11},${mergeY} ${cx},${mergeY + 10} ${cx - 11},${mergeY}" fill="${theme.surface}" stroke="${theme.borderStrong}" stroke-width="1.3" />
      `);
      return mergeY + 10;
    }
    if (n.kind === 'while') {
      const dw = Math.max(150, approxTextWidth(n.condition, 11.5) + 46);
      const dh = 44;
      const dMidY = y + dh / 2;
      const bodyM = measureBranch(n.body);
      const bodyTop = y + dh + 26;
      const bodyEnd = drawBranch(n.body, cx, bodyTop);
      const loopRight = cx + Math.max(bodyM.w, dw) / 2 + 28;
      const exitY = bodyEnd + 34;

      shapes.push(`
        <polygon points="${cx},${y} ${cx + dw / 2},${dMidY} ${cx},${y + dh} ${cx - dw / 2},${dMidY}" fill="${theme.accentSoft}" stroke="${theme.accent}" stroke-width="1.4" />
        <text x="${cx}" y="${dMidY + 4}" text-anchor="middle" fill="${theme.accentText}" font-family="${theme.fontSans}" font-size="11.5" font-weight="600">${escapeXml(n.condition)}</text>
        <line x1="${cx}" y1="${y + dh}" x2="${cx}" y2="${bodyTop - 2}" stroke="${theme.line}" stroke-width="1.35" marker-end="url(#act-arrow)" />
        <text x="${cx + 14}" y="${y + dh + 15}" fill="${theme.accentText}" font-family="${theme.fontMono}" font-size="10">${escapeXml(n.isLabel)}</text>
        <path d="M ${cx} ${bodyEnd} L ${cx} ${bodyEnd + 14} L ${loopRight} ${bodyEnd + 14} L ${loopRight} ${dMidY} L ${cx + dw / 2 + 2} ${dMidY}" fill="none" stroke="${theme.line}" stroke-width="1.35" stroke-dasharray="4,3" marker-end="url(#act-arrow)" />
        <path d="M ${cx - dw / 2} ${dMidY} L ${cx - Math.max(bodyM.w, dw) / 2 - 22} ${dMidY} L ${cx - Math.max(bodyM.w, dw) / 2 - 22} ${exitY} L ${cx} ${exitY}" fill="none" stroke="${theme.line}" stroke-width="1.35" />
      `);
      return exitY;
    }
    if (n.kind === 'fork') {
      const ms = n.branches.map((b) => measureBranch(b));
      const sumW = ms.reduce((a, b) => a + b.w, 0) + Math.max(0, ms.length - 1) * 32;
      const maxH = Math.max(...ms.map((b) => b.h), 36);
      const barW = Math.max(180, sumW);
      const barX = cx - barW / 2;
      const endBarY = y + 36 + maxH + 22;

      shapes.push(`<rect x="${barX}" y="${y}" width="${barW}" height="6" rx="3" fill="${theme.borderStrong}" />`);
      let curX = barX;
      n.branches.forEach((b, idx) => {
        const bw = ms[idx].w;
        const bcx = curX + bw / 2;
        shapes.push(`<line x1="${bcx}" y1="${y + 6}" x2="${bcx}" y2="${y + 32}" stroke="${theme.line}" stroke-width="1.35" marker-end="url(#act-arrow)" />`);
        const endY = drawBranch(b, bcx, y + 34);
        shapes.push(`<line x1="${bcx}" y1="${endY}" x2="${bcx}" y2="${endBarY}" stroke="${theme.line}" stroke-width="1.35" />`);
        curX += bw + 32;
      });
      shapes.push(`<rect x="${barX}" y="${endBarY}" width="${barW}" height="6" rx="3" fill="${theme.borderStrong}" />`);
      return endBarY + 6;
    }
    return y;
  };

  const totalMeasure = measureBranch(root);
  const width = Math.max(540, totalMeasure.w + 140);
  const titleOffset = title ? 48 : 24;
  const endY = drawBranch(root, width / 2, titleOffset + 12);
  const height = endY + 40;

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${Math.ceil(width)}" height="${Math.ceil(height)}" viewBox="0 0 ${Math.ceil(width)} ${Math.ceil(height)}">
  <defs>
    <marker id="act-arrow" markerWidth="9" markerHeight="7" refX="8" refY="3.5" orient="auto">
      <polygon points="0 0, 9 3.5, 0 7" fill="${theme.line}" />
    </marker>
  </defs>
  <rect width="100%" height="100%" fill="${theme.bg}" rx="8" />
  ${title ? `<text x="${width / 2}" y="30" text-anchor="middle" fill="${theme.text}" font-family="${theme.fontSans}" font-size="16" font-weight="700">${escapeXml(title)}</text>` : ''}
  ${shapes.join('\n')}
</svg>`;

  return {
    svg,
    width: Math.ceil(width),
    height: Math.ceil(height),
    elementCount,
    title,
    diagnostics,
  };
}
