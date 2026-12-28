import type { DiagramSyntaxDiagnostic } from '../../shared/types.ts';
import type { DiagramTheme } from './theme.ts';
import { approxTextWidth, escapeXml, extractTitle, stripQuotes } from './utils.ts';

type ClassKind = 'class' | 'interface' | 'abstract' | 'enum';

interface ClassNode {
  id: string;
  label: string;
  kind: ClassKind;
  stereotype?: string;
  fields: string[];
  methods: string[];
  x: number;
  y: number;
  w: number;
  h: number;
}

interface ClassRel {
  from: string;
  to: string;
  op: string;
  label: string;
  fromCard?: string;
  toCard?: string;
}

export function renderClassDiagram(source: string, theme: DiagramTheme) {
  const lines = source.replace(/\r\n/g, '\n').split('\n');
  const title = extractTitle(source);
  const nodes: ClassNode[] = [];
  const nodeMap = new Map<string, ClassNode>();
  const rels: ClassRel[] = [];
  const diagnostics: DiagramSyntaxDiagnostic[] = [];

  const ensureNode = (rawId: string, kind: ClassKind = 'class', label?: string, stereotype?: string): ClassNode => {
    const id = stripQuotes(rawId.trim());
    let n = nodeMap.get(id);
    if (!n) {
      n = {
        id,
        label: label ? stripQuotes(label) : id,
        kind,
        stereotype,
        fields: [],
        methods: [],
        x: 0,
        y: 0,
        w: 160,
        h: 64,
      };
      nodes.push(n);
      nodeMap.set(id, n);
    } else {
      if (kind !== 'class') n.kind = kind;
      if (label) n.label = stripQuotes(label);
      if (stereotype) n.stereotype = stereotype;
    }
    return n;
  };

  let currentClass: ClassNode | null = null;
  let inPackage = false;

  lines.forEach((raw, idx) => {
    const lineNum = idx + 1;
    const trimmed = raw.trim();

    if (
      !trimmed ||
      trimmed.startsWith("'") ||
      /^@start/i.test(trimmed) ||
      /^@end/i.test(trimmed) ||
      /^title\s+/i.test(trimmed) ||
      /^skinparam\b/i.test(trimmed) ||
      /^hide\s+/i.test(trimmed) ||
      /^show\s+/i.test(trimmed)
    ) {
      return;
    }

    if (currentClass) {
      if (trimmed === '}') {
        currentClass = null;
        return;
      }
      if (trimmed === '--' || trimmed === '..' || trimmed === '__') return;
      if (trimmed.includes('(') && trimmed.includes(')')) {
        currentClass.methods.push(trimmed);
      } else {
        currentClass.fields.push(trimmed);
      }
      return;
    }

    if (/^package\s+/i.test(trimmed)) {
      if (trimmed.endsWith('{')) inPackage = true;
      return;
    }
    if (trimmed === '}' && inPackage) {
      inPackage = false;
      return;
    }

    const classDecl = trimmed.match(
      /^(abstract\s+class|class|interface|abstract|enum)\s+(?:"([^"]+)"|([^\s{<]+))(?:\s+as\s+(\w+))?(?:\s*<<([^>]+)>>)?(?:\s*(\{))?$/i
    );
    if (classDecl) {
      const kRaw = classDecl[1].toLowerCase();
      const kind: ClassKind = kRaw.startsWith('abstract')
        ? 'abstract'
        : (kRaw as ClassKind);
      const name = classDecl[2] || classDecl[3];
      const alias = classDecl[4] || name;
      const stereo = classDecl[5];
      const node = ensureNode(alias, kind, name, stereo);
      if (classDecl[6]) currentClass = node;
      return;
    }

    const relMatch = trimmed.match(
      /^("[^"]+"|[^\s"<]+)(?:\s+"([^"]+)")?\s*(<\|--|--\|>|<\|\.\.|\.\.\|>|\*--|o--|--\*|--o|-->|<--|\.\.>|\.\.|--)\s*(?:"([^"]+)"\s+)?("[^"]+"|[^\s":]+)(?:\s*:\s*(.+))?$/
    );
    if (relMatch) {
      const from = stripQuotes(relMatch[1]);
      const fromCard = relMatch[2];
      const op = relMatch[3];
      const toCard = relMatch[4];
      const to = stripQuotes(relMatch[5]);
      const label = (relMatch[6] || '').trim();
      ensureNode(from);
      ensureNode(to);
      rels.push({ from, to, op, label, fromCard, toCard });
      return;
    }

    const inlineMember = trimmed.match(/^(\w+)\s*:\s*(.+)$/);
    if (inlineMember && nodeMap.has(inlineMember[1])) {
      const node = nodeMap.get(inlineMember[1])!;
      if (inlineMember[2].includes('(')) node.methods.push(inlineMember[2]);
      else node.fields.push(inlineMember[2]);
      return;
    }

    if (trimmed.includes('{') && !trimmed.includes('}')) {
      diagnostics.push({ line: lineNum, severity: 'warning', message: `Skipped block opener: "${trimmed}"` });
    }
  });

  if (nodes.length === 0) {
    return {
      svg: `<svg xmlns="http://www.w3.org/2000/svg" width="520" height="160" viewBox="0 0 520 160">
        <rect width="520" height="160" rx="8" fill="${theme.bg}" />
        <text x="260" y="76" text-anchor="middle" fill="${theme.textMuted}" font-family="${theme.fontSans}" font-size="14" font-weight="500">Empty class diagram</text>
        <text x="260" y="98" text-anchor="middle" fill="${theme.textMuted}" font-family="${theme.fontMono}" font-size="12">Try: class User { +id: UUID }</text>
      </svg>`,
      width: 520,
      height: 160,
      elementCount: 0,
      title,
      diagnostics,
    };
  }

  // Size each class box
  const rowH = 19;
  for (const n of nodes) {
    const headerW = approxTextWidth(n.label, 13) + 52;
    const stereoW = n.stereotype ? approxTextWidth(`<<${n.stereotype}>>`, 10.5) + 32 : 0;
    const memberWs = [...n.fields, ...n.methods].map((m) => approxTextWidth(m, 11, true) + 36);
    n.w = Math.max(176, Math.min(300, Math.max(headerW, stereoW, ...memberWs)));
    const headH = n.stereotype ? 48 : 34;
    const fieldH = Math.max(n.fields.length * rowH + (n.fields.length ? 12 : 0), n.methods.length ? 10 : 18);
    const methodH = Math.max(n.methods.length * rowH + (n.methods.length ? 12 : 0), 14);
    n.h = headH + fieldH + methodH;
  }

  // Layered grid layout (sort by hierarchy roots first)
  const inDegree = new Map<string, number>();
  nodes.forEach((n) => inDegree.set(n.id, 0));
  for (const r of rels) {
    if (r.op === '<|--' || r.op === '<|..') {
      inDegree.set(r.to, (inDegree.get(r.to) ?? 0) + 1);
    } else if (r.op === '--|>' || r.op === '..|>') {
      inDegree.set(r.from, (inDegree.get(r.from) ?? 0) + 1);
    } else {
      inDegree.set(r.to, (inDegree.get(r.to) ?? 0) + 1);
    }
  }

  const ordered = [...nodes].sort((a, b) => (inDegree.get(a.id) ?? 0) - (inDegree.get(b.id) ?? 0));
  const cols = ordered.length <= 2 ? ordered.length : ordered.length <= 4 ? 2 : 3;
  const rows: ClassNode[][] = [];
  for (let i = 0; i < ordered.length; i += cols) {
    rows.push(ordered.slice(i, i + cols));
  }

  const gapX = 86;
  const gapY = 74;
  const padX = 54;
  const titleOffset = title ? 48 : 24;
  let maxRowW = 0;

  const rowWidths = rows.map((row) => row.reduce((acc, n) => acc + n.w, 0) + gapX * Math.max(0, row.length - 1));
  maxRowW = Math.max(...rowWidths, 480);
  const totalW = maxRowW + padX * 2;

  let curY = titleOffset + 18;
  rows.forEach((row, rIdx) => {
    const rw = rowWidths[rIdx];
    let curX = (totalW - rw) / 2;
    let maxH = 0;
    for (const n of row) {
      n.x = curX;
      n.y = curY;
      curX += n.w + gapX;
      maxH = Math.max(maxH, n.h);
    }
    curY += maxH + gapY;
  });

  const totalH = curY - gapY + 52;

  const kindColor = (kind: ClassKind) => {
    if (kind === 'interface') return '#2563eb';
    if (kind === 'abstract') return '#7c3aed';
    if (kind === 'enum') return '#b45309';
    return theme.accent;
  };
  const kindLetter = (kind: ClassKind) => kind[0].toUpperCase();

  const relSvg = rels.map((r) => {
    const a = nodeMap.get(r.from);
    const b = nodeMap.get(r.to);
    if (!a || !b) return '';
    const ax = a.x + a.w / 2;
    const ay = a.y + a.h / 2;
    const bx = b.x + b.w / 2;
    const by = b.y + b.h / 2;

    const getAnchor = (n: ClassNode, tx: number, ty: number) => {
      const cx = n.x + n.w / 2;
      const cy = n.y + n.h / 2;
      const dx = tx - cx;
      const dy = ty - cy;
      if (dx === 0 && dy === 0) return { x: cx, y: cy };
      const sx = Math.abs(dx) > 0 ? (n.w / 2) / Math.abs(dx) : Infinity;
      const sy = Math.abs(dy) > 0 ? (n.h / 2) / Math.abs(dy) : Infinity;
      const s = Math.min(sx, sy);
      return { x: cx + dx * s, y: cy + dy * s };
    };

    const p1 = getAnchor(a, bx, by);
    const p2 = getAnchor(b, ax, ay);
    const dashed = r.op.includes('..');
    let markerStart = '';
    let markerEnd = '';
    if (r.op === '<|--' || r.op === '<|..') markerStart = 'url(#cls-inherit-start)';
    else if (r.op === '--|>' || r.op === '..|>') markerEnd = 'url(#cls-inherit-end)';
    else if (r.op === '*--') markerStart = 'url(#cls-comp)';
    else if (r.op === 'o--') markerStart = 'url(#cls-agg)';
    else if (r.op === '-->' || r.op === '..>') markerEnd = 'url(#cls-arrow)';
    else if (r.op === '<--') markerStart = 'url(#cls-arrow-start)';

    const mx = (p1.x + p2.x) / 2;
    const my = (p1.y + p2.y) / 2;

    const pathD = `M ${p1.x.toFixed(1)} ${p1.y.toFixed(1)} L ${p2.x.toFixed(1)} ${p2.y.toFixed(1)}`;
    const lw = r.label ? approxTextWidth(r.label, 10.5) + 12 : 0;

    return `
      <g>
        <path d="${pathD}" fill="none" stroke="${theme.line}" stroke-width="1.35" ${dashed ? 'stroke-dasharray="5,4"' : ''} ${markerStart ? `marker-start="${markerStart}"` : ''} ${markerEnd ? `marker-end="${markerEnd}"` : ''} />
        ${r.label ? `<rect x="${mx - lw / 2}" y="${my - 9}" width="${lw}" height="18" rx="3" fill="${theme.bg}" fill-opacity="0.94" /><text x="${mx}" y="${my + 3.5}" text-anchor="middle" fill="${theme.textMuted}" font-family="${theme.fontSans}" font-size="10.5" font-weight="500">${escapeXml(r.label)}</text>` : ''}
        ${r.fromCard ? `<text x="${p1.x + (p2.x > p1.x ? 10 : -14)}" y="${p1.y + (p2.y > p1.y ? 14 : -8)}" fill="${theme.textMuted}" font-family="${theme.fontMono}" font-size="10">${escapeXml(r.fromCard)}</text>` : ''}
        ${r.toCard ? `<text x="${p2.x + (p1.x > p2.x ? 10 : -14)}" y="${p2.y + (p1.y > p2.y ? 14 : -8)}" fill="${theme.textMuted}" font-family="${theme.fontMono}" font-size="10">${escapeXml(r.toCard)}</text>` : ''}
      </g>
    `;
  });

  const renderVis = (line: string): { sym: string; color: string; rest: string } => {
    const ch = line[0];
    if (ch === '+') return { sym: '+', color: '#16a34a', rest: line.slice(1).trim() };
    if (ch === '-') return { sym: '-', color: '#dc2626', rest: line.slice(1).trim() };
    if (ch === '#') return { sym: '#', color: '#d97706', rest: line.slice(1).trim() };
    if (ch === '~') return { sym: '~', color: '#2563eb', rest: line.slice(1).trim() };
    return { sym: '·', color: theme.textMuted, rest: line };
  };

  const nodeSvg = nodes.map((n) => {
    const headH = n.stereotype ? 48 : 34;
    const fieldH = Math.max(n.fields.length * rowH + (n.fields.length ? 12 : 0), n.methods.length ? 10 : 18);
    const badgeColor = kindColor(n.kind);

    return `
      <g>
        <rect x="${n.x}" y="${n.y}" width="${n.w}" height="${n.h}" rx="6" fill="${theme.surface}" stroke="${theme.borderStrong}" stroke-width="1.35" />
        <path d="M ${n.x} ${n.y + 6} Q ${n.x} ${n.y} ${n.x + 6} ${n.y} L ${n.x + n.w - 6} ${n.y} Q ${n.x + n.w} ${n.y} ${n.x + n.w} ${n.y + 6} L ${n.x + n.w} ${n.y + headH} L ${n.x} ${n.y + headH} Z" fill="${theme.surfaceAlt}" />
        <line x1="${n.x}" y1="${n.y + headH}" x2="${n.x + n.w}" y2="${n.y + headH}" stroke="${theme.border}" stroke-width="1" />
        <circle cx="${n.x + 17}" cy="${n.y + headH / 2}" r="9" fill="${badgeColor}" />
        <text x="${n.x + 17}" y="${n.y + headH / 2 + 3.5}" text-anchor="middle" fill="#ffffff" font-family="${theme.fontMono}" font-size="10" font-weight="700">${kindLetter(n.kind)}</text>
        ${n.stereotype ? `<text x="${n.x + 34}" y="${n.y + 18}" fill="${theme.textMuted}" font-family="${theme.fontMono}" font-size="10">&laquo;${escapeXml(n.stereotype)}&raquo;</text>` : ''}
        <text x="${n.x + 34}" y="${n.y + (n.stereotype ? 35 : 21)}" fill="${theme.text}" font-family="${theme.fontSans}" font-size="13" font-weight="700" ${n.kind === 'abstract' || n.kind === 'interface' ? 'font-style="italic"' : ''}>${escapeXml(n.label)}</text>
        ${n.fields
          .map((f, i) => {
            const v = renderVis(f);
            const ly = n.y + headH + 17 + i * rowH;
            return `<text x="${n.x + 12}" y="${ly}" fill="${v.color}" font-family="${theme.fontMono}" font-size="11" font-weight="700">${escapeXml(v.sym)}</text>
                    <text x="${n.x + 24}" y="${ly}" fill="${theme.text}" font-family="${theme.fontMono}" font-size="10.8">${escapeXml(v.rest)}</text>`;
          })
          .join('')}
        <line x1="${n.x}" y1="${n.y + headH + fieldH}" x2="${n.x + n.w}" y2="${n.y + headH + fieldH}" stroke="${theme.border}" stroke-width="1" />
        ${n.methods
          .map((m, i) => {
            const v = renderVis(m);
            const ly = n.y + headH + fieldH + 17 + i * rowH;
            return `<text x="${n.x + 12}" y="${ly}" fill="${v.color}" font-family="${theme.fontMono}" font-size="11" font-weight="700">${escapeXml(v.sym)}</text>
                    <text x="${n.x + 24}" y="${ly}" fill="${theme.text}" font-family="${theme.fontMono}" font-size="10.8">${escapeXml(v.rest)}</text>`;
          })
          .join('')}
      </g>
    `;
  });

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${Math.ceil(totalW)}" height="${Math.ceil(totalH)}" viewBox="0 0 ${Math.ceil(totalW)} ${Math.ceil(totalH)}">
  <defs>
    <marker id="cls-arrow" markerWidth="9" markerHeight="7" refX="8" refY="3.5" orient="auto">
      <polyline points="0 0.5, 8 3.5, 0 6.5" fill="none" stroke="${theme.line}" stroke-width="1.35" />
    </marker>
    <marker id="cls-arrow-start" markerWidth="9" markerHeight="7" refX="1" refY="3.5" orient="auto">
      <polyline points="8 0.5, 0 3.5, 8 6.5" fill="none" stroke="${theme.line}" stroke-width="1.35" />
    </marker>
    <marker id="cls-inherit-end" markerWidth="12" markerHeight="10" refX="11" refY="5" orient="auto">
      <polygon points="0 0.5, 10.5 5, 0 9.5" fill="${theme.bg}" stroke="${theme.line}" stroke-width="1.35" />
    </marker>
    <marker id="cls-inherit-start" markerWidth="12" markerHeight="10" refX="1" refY="5" orient="auto">
      <polygon points="11 0.5, 0.5 5, 11 9.5" fill="${theme.bg}" stroke="${theme.line}" stroke-width="1.35" />
    </marker>
    <marker id="cls-comp" markerWidth="13" markerHeight="9" refX="1" refY="4.5" orient="auto">
      <polygon points="0.5 4.5, 6.5 0.5, 12.5 4.5, 6.5 8.5" fill="${theme.line}" />
    </marker>
    <marker id="cls-agg" markerWidth="13" markerHeight="9" refX="1" refY="4.5" orient="auto">
      <polygon points="0.5 4.5, 6.5 0.5, 12.5 4.5, 6.5 8.5" fill="${theme.bg}" stroke="${theme.line}" stroke-width="1.3" />
    </marker>
  </defs>
  <rect width="100%" height="100%" fill="${theme.bg}" rx="8" />
  ${title ? `<text x="${totalW / 2}" y="30" text-anchor="middle" fill="${theme.text}" font-family="${theme.fontSans}" font-size="16" font-weight="700">${escapeXml(title)}</text>` : ''}
  ${relSvg.join('\n')}
  ${nodeSvg.join('\n')}
</svg>`;

  return {
    svg,
    width: Math.ceil(totalW),
    height: Math.ceil(totalH),
    elementCount: nodes.length + rels.length,
    title,
    diagnostics,
  };
}
