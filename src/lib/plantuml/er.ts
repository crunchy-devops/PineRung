import type { DiagramSyntaxDiagnostic } from '../../shared/types.ts';
import type { DiagramTheme } from './theme.ts';
import { approxTextWidth, escapeXml, extractTitle, stripQuotes } from './utils.ts';

interface ErEntity {
  id: string;
  label: string;
  pk: string[];
  attrs: string[];
  x: number;
  y: number;
  w: number;
  h: number;
}

interface ErRel {
  from: string;
  to: string;
  leftCard: string;
  rightCard: string;
  label: string;
}

export function renderErDiagram(source: string, theme: DiagramTheme) {
  const lines = source.replace(/\r\n/g, '\n').split('\n');
  const title = extractTitle(source);
  const entities: ErEntity[] = [];
  const eMap = new Map<string, ErEntity>();
  const rels: ErRel[] = [];
  const diagnostics: DiagramSyntaxDiagnostic[] = [];

  const ensureEntity = (rawId: string, label?: string): ErEntity => {
    const id = stripQuotes(rawId.trim());
    let e = eMap.get(id);
    if (!e) {
      e = { id, label: label ? stripQuotes(label) : id, pk: [], attrs: [], x: 0, y: 0, w: 180, h: 60 };
      entities.push(e);
      eMap.set(id, e);
    } else if (label) {
      e.label = stripQuotes(label);
    }
    return e;
  };

  let cur: ErEntity | null = null;
  let inPkSection = true;

  lines.forEach((raw) => {
    const t = raw.trim();
    if (!t || t.startsWith("'") || /^@start/i.test(t) || /^@end/i.test(t) || /^title\s+/i.test(t) || /^skinparam\b/i.test(t)) {
      return;
    }

    if (cur) {
      if (t === '}') {
        cur = null;
        return;
      }
      if (t === '--' || t === '__' || t === '==') {
        inPkSection = false;
        return;
      }
      if (inPkSection || t.startsWith('*')) {
        cur.pk.push(t.replace(/^\*\s*/, ''));
      } else {
        cur.attrs.push(t);
      }
      return;
    }

    const decl = t.match(/^entity\s+(?:"([^"]+)"|([^\s{]+))(?:\s+as\s+(\w+))?(?:\s*(\{))?$/i);
    if (decl) {
      const label = decl[1] || decl[2];
      const alias = decl[3] || label;
      const ent = ensureEntity(alias, label);
      if (decl[4]) {
        cur = ent;
        inPkSection = true;
      }
      return;
    }

    const rel = t.match(/^("[^"]+"|\w+)\s+([|o}{]{1,2})--([|o}{]{1,2})\s+("[^"]+"|\w+)(?:\s*:\s*(.+))?$/);
    if (rel) {
      const from = stripQuotes(rel[1]);
      const to = stripQuotes(rel[4]);
      ensureEntity(from);
      ensureEntity(to);
      rels.push({ from, to, leftCard: rel[2], rightCard: rel[3], label: (rel[5] || '').trim() });
    }
  });

  if (entities.length === 0) {
    return {
      svg: `<svg xmlns="http://www.w3.org/2000/svg" width="520" height="160" viewBox="0 0 520 160">
        <rect width="520" height="160" rx="8" fill="${theme.bg}" />
        <text x="260" y="76" text-anchor="middle" fill="${theme.textMuted}" font-family="${theme.fontSans}" font-size="14" font-weight="500">Empty ER diagram</text>
        <text x="260" y="98" text-anchor="middle" fill="${theme.textMuted}" font-family="${theme.fontMono}" font-size="12">Try: entity Users { * id : uuid }</text>
      </svg>`,
      width: 520,
      height: 160,
      elementCount: 0,
      title,
      diagnostics,
    };
  }

  const rowH = 19;
  for (const e of entities) {
    const titleW = approxTextWidth(e.label, 13) + 46;
    const allWs = [...e.pk, ...e.attrs].map((s) => approxTextWidth(s, 11, true) + 48);
    e.w = Math.max(196, Math.min(310, Math.max(titleW, ...allWs)));
    const pkH = Math.max(e.pk.length * rowH + (e.pk.length ? 12 : 0), 14);
    const attrH = Math.max(e.attrs.length * rowH + (e.attrs.length ? 12 : 0), 14);
    e.h = 34 + pkH + attrH;
  }

  const cols = entities.length <= 2 ? entities.length : entities.length <= 4 ? 2 : 3;
  const rows: ErEntity[][] = [];
  for (let i = 0; i < entities.length; i += cols) rows.push(entities.slice(i, i + cols));

  const gapX = 96;
  const gapY = 74;
  const padX = 56;
  const titleOffset = title ? 48 : 24;
  const rowWidths = rows.map((r) => r.reduce((a, e) => a + e.w, 0) + gapX * Math.max(0, r.length - 1));
  const width = Math.max(580, Math.max(...rowWidths) + padX * 2);

  let y = titleOffset + 20;
  rows.forEach((row, idx) => {
    let x = (width - rowWidths[idx]) / 2;
    let maxH = 0;
    for (const e of row) {
      e.x = x;
      e.y = y;
      x += e.w + gapX;
      maxH = Math.max(maxH, e.h);
    }
    y += maxH + gapY;
  });
  const height = y - gapY + 52;

  const relSvg = rels.map((r) => {
    const a = eMap.get(r.from);
    const b = eMap.get(r.to);
    if (!a || !b) return '';
    const getAnchor = (n: ErEntity, tx: number, ty: number) => {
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
    const p1 = getAnchor(a, b.x + b.w / 2, b.y + b.h / 2);
    const p2 = getAnchor(b, a.x + a.w / 2, a.y + a.h / 2);
    const mx = (p1.x + p2.x) / 2;
    const my = (p1.y + p2.y) / 2;
    const cardLabel = (c: string) => (c.includes('{') || c.includes('}') ? 'N' : '1');
    const lw = r.label ? approxTextWidth(r.label, 10.5) + 12 : 0;

    return `
      <line x1="${p1.x}" y1="${p1.y}" x2="${p2.x}" y2="${p2.y}" stroke="${theme.line}" stroke-width="1.35" />
      <text x="${p1.x + (p2.x - p1.x) * 0.14}" y="${p1.y + (p2.y - p1.y) * 0.14 - 6}" text-anchor="middle" fill="${theme.accentText}" font-family="${theme.fontMono}" font-size="10.5" font-weight="700">${cardLabel(r.leftCard)}</text>
      <text x="${p2.x - (p2.x - p1.x) * 0.14}" y="${p2.y - (p2.y - p1.y) * 0.14 - 6}" text-anchor="middle" fill="${theme.accentText}" font-family="${theme.fontMono}" font-size="10.5" font-weight="700">${cardLabel(r.rightCard)}</text>
      ${r.label ? `<rect x="${mx - lw / 2}" y="${my - 9}" width="${lw}" height="18" rx="3" fill="${theme.bg}" fill-opacity="0.94" /><text x="${mx}" y="${my + 3.5}" text-anchor="middle" fill="${theme.textMuted}" font-family="${theme.fontSans}" font-size="10.5" font-weight="500">${escapeXml(r.label)}</text>` : ''}
    `;
  });

  const entSvg = entities.map((e) => {
    const pkH = Math.max(e.pk.length * rowH + (e.pk.length ? 12 : 0), 14);
    return `
      <g>
        <rect x="${e.x}" y="${e.y}" width="${e.w}" height="${e.h}" rx="6" fill="${theme.surface}" stroke="${theme.borderStrong}" stroke-width="1.35" />
        <path d="M ${e.x} ${e.y + 6} Q ${e.x} ${e.y} ${e.x + 6} ${e.y} L ${e.x + e.w - 6} ${e.y} Q ${e.x + e.w} ${e.y} ${e.x + e.w} ${e.y + 6} L ${e.x + e.w} ${e.y + 34} L ${e.x} ${e.y + 34} Z" fill="${theme.accentSoft}" />
        <line x1="${e.x}" y1="${e.y + 34}" x2="${e.x + e.w}" y2="${e.y + 34}" stroke="${theme.border}" stroke-width="1" />
        <text x="${e.x + 14}" y="${e.y + 21.5}" fill="${theme.accentText}" font-family="${theme.fontSans}" font-size="12.5" font-weight="700">${escapeXml(e.label)}</text>
        ${e.pk
          .map((f, i) => {
            const ly = e.y + 34 + 17 + i * rowH;
            return `<text x="${e.x + 12}" y="${ly}" fill="${theme.amber}" font-family="${theme.fontMono}" font-size="9.5" font-weight="700">PK</text>
                    <text x="${e.x + 32}" y="${ly}" fill="${theme.text}" font-family="${theme.fontMono}" font-size="10.8" font-weight="500">${escapeXml(f)}</text>`;
          })
          .join('')}
        <line x1="${e.x}" y1="${e.y + 34 + pkH}" x2="${e.x + e.w}" y2="${e.y + 34 + pkH}" stroke="${theme.border}" stroke-width="1" />
        ${e.attrs
          .map((f, i) => {
            const ly = e.y + 34 + pkH + 17 + i * rowH;
            return `<text x="${e.x + 12}" y="${ly}" fill="${theme.textMuted}" font-family="${theme.fontMono}" font-size="10">·</text>
                    <text x="${e.x + 24}" y="${ly}" fill="${theme.text}" font-family="${theme.fontMono}" font-size="10.8">${escapeXml(f)}</text>`;
          })
          .join('')}
      </g>
    `;
  });

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${Math.ceil(width)}" height="${Math.ceil(height)}" viewBox="0 0 ${Math.ceil(width)} ${Math.ceil(height)}">
  <rect width="100%" height="100%" fill="${theme.bg}" rx="8" />
  ${title ? `<text x="${width / 2}" y="30" text-anchor="middle" fill="${theme.text}" font-family="${theme.fontSans}" font-size="16" font-weight="700">${escapeXml(title)}</text>` : ''}
  ${relSvg.join('\n')}
  ${entSvg.join('\n')}
</svg>`;

  return {
    svg,
    width: Math.ceil(width),
    height: Math.ceil(height),
    elementCount: entities.length + rels.length,
    title,
    diagnostics,
  };
}
