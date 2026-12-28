import type { DiagramSyntaxDiagnostic } from '../../shared/types.ts';
import type { DiagramTheme } from './theme.ts';
import { approxTextWidth, escapeXml, extractTitle, stripQuotes, wrapText } from './utils.ts';

type ParticipantKind = 'participant' | 'actor' | 'database' | 'queue' | 'boundary' | 'control' | 'entity';

interface Participant {
  id: string;
  label: string;
  kind: ParticipantKind;
  x: number;
}

interface SeqMessage {
  kind: 'message';
  from: string;
  to: string;
  label: string;
  dashed: boolean;
  asyncHead: boolean;
  lost: boolean;
  index?: number;
  line: number;
}

interface SeqNote {
  kind: 'note';
  position: 'left' | 'right' | 'over';
  targets: string[];
  text: string;
  line: number;
}

interface SeqBlockStart {
  kind: 'block_start';
  blockType: string;
  label: string;
  line: number;
}

interface SeqBlockElse {
  kind: 'block_else';
  label: string;
  line: number;
}

interface SeqBlockEnd {
  kind: 'block_end';
  line: number;
}

interface SeqDivider {
  kind: 'divider';
  label: string;
  line: number;
}

interface SeqActivate {
  kind: 'activate' | 'deactivate';
  target: string;
  line: number;
}

type SeqEvent = SeqMessage | SeqNote | SeqBlockStart | SeqBlockElse | SeqBlockEnd | SeqDivider | SeqActivate;

export function renderSequenceDiagram(source: string, theme: DiagramTheme) {
  const lines = source.replace(/\r\n/g, '\n').split('\n');
  const title = extractTitle(source);
  const participants: Participant[] = [];
  const pMap = new Map<string, Participant>();
  const events: SeqEvent[] = [];
  const diagnostics: DiagramSyntaxDiagnostic[] = [];
  let autonumber = false;
  let msgCounter = 0;

  const ensureParticipant = (rawId: string, label?: string, kind: ParticipantKind = 'participant'): Participant => {
    const id = stripQuotes(rawId.trim());
    let existing = pMap.get(id);
    if (!existing) {
      existing = { id, label: label ? stripQuotes(label) : id, kind, x: 0 };
      participants.push(existing);
      pMap.set(id, existing);
    } else if (label) {
      existing.label = stripQuotes(label);
    }
    return existing;
  };

  let inNoteBlock: { position: 'left' | 'right' | 'over'; targets: string[]; lines: string[]; line: number } | null = null;
  let openBlocks = 0;

  lines.forEach((raw, idx) => {
    const lineNum = idx + 1;
    const trimmed = raw.trim();

    if (inNoteBlock) {
      if (/^end\s+note$/i.test(trimmed)) {
        events.push({
          kind: 'note',
          position: inNoteBlock.position,
          targets: inNoteBlock.targets,
          text: inNoteBlock.lines.join('\n'),
          line: inNoteBlock.line,
        });
        inNoteBlock = null;
      } else {
        inNoteBlock.lines.push(trimmed);
      }
      return;
    }

    if (
      !trimmed ||
      trimmed.startsWith("'") ||
      /^@start/i.test(trimmed) ||
      /^@end/i.test(trimmed) ||
      /^title\s+/i.test(trimmed) ||
      /^skinparam\b/i.test(trimmed) ||
      /^hide\s+/i.test(trimmed) ||
      /^show\s+/i.test(trimmed) ||
      /^!include/i.test(trimmed) ||
      /^header\b/i.test(trimmed) ||
      /^footer\b/i.test(trimmed)
    ) {
      return;
    }

    if (/^autonumber\b/i.test(trimmed)) {
      autonumber = true;
      return;
    }

    const dividerMatch = trimmed.match(/^==\s*(.+?)\s*==$/);
    if (dividerMatch) {
      events.push({ kind: 'divider', label: dividerMatch[1], line: lineNum });
      return;
    }

    const declMatch = trimmed.match(
      /^(participant|actor|database|queue|boundary|control|entity|collections)\s+(?:"([^"]+)"|(\S+))(?:\s+as\s+(?:"([^"]+)"|(\S+)))?(?:\s+#[\w]+)?$/i
    );
    if (declMatch) {
      const rawKind = declMatch[1].toLowerCase();
      const kind: ParticipantKind =
        rawKind === 'collections' ? 'participant' : (rawKind as ParticipantKind);
      const first = declMatch[2] || declMatch[3];
      const alias = declMatch[4] || declMatch[5];
      if (alias) {
        ensureParticipant(alias, first, kind);
      } else {
        ensureParticipant(first, first, kind);
      }
      return;
    }

    const actMatch = trimmed.match(/^(activate|deactivate)\s+("[^"]+"|\S+)/i);
    if (actMatch) {
      const kind = actMatch[1].toLowerCase() as 'activate' | 'deactivate';
      const target = stripQuotes(actMatch[2]);
      ensureParticipant(target);
      events.push({ kind, target, line: lineNum });
      return;
    }

    const blockStart = trimmed.match(/^(alt|opt|loop|group|par|break|critical)\b(?:\s+(.+))?$/i);
    if (blockStart) {
      openBlocks++;
      events.push({
        kind: 'block_start',
        blockType: blockStart[1].toLowerCase(),
        label: (blockStart[2] || '').trim(),
        line: lineNum,
      });
      return;
    }

    const blockElse = trimmed.match(/^(else|also)\b(?:\s+(.+))?$/i);
    if (blockElse) {
      events.push({ kind: 'block_else', label: (blockElse[2] || '').trim(), line: lineNum });
      return;
    }

    if (/^end$/i.test(trimmed)) {
      if (openBlocks > 0) {
        openBlocks--;
        events.push({ kind: 'block_end', line: lineNum });
      } else {
        diagnostics.push({ line: lineNum, severity: 'warning', message: 'Unmatched "end" keyword.' });
      }
      return;
    }

    const noteInline = trimmed.match(
      /^note\s+(left|right|over)(?:\s+of)?\s+([^:]+?)\s*:\s*(.+)$/i
    );
    if (noteInline) {
      const position = noteInline[1].toLowerCase() as 'left' | 'right' | 'over';
      const targets = noteInline[2].split(',').map((t) => stripQuotes(t.trim()));
      targets.forEach((t) => ensureParticipant(t));
      events.push({ kind: 'note', position, targets, text: noteInline[3].trim(), line: lineNum });
      return;
    }

    const noteMulti = trimmed.match(/^note\s+(left|right|over)(?:\s+of)?\s+(.+)$/i);
    if (noteMulti && !trimmed.includes(':')) {
      const position = noteMulti[1].toLowerCase() as 'left' | 'right' | 'over';
      const targets = noteMulti[2].split(',').map((t) => stripQuotes(t.trim()));
      targets.forEach((t) => ensureParticipant(t));
      inNoteBlock = { position, targets, lines: [], line: lineNum };
      return;
    }

    const msgMatch = trimmed.match(
      /^("[^"]+"|[^\s<>\-:]+)\s*(<--|<--|-->|-->>|-->|->>|->x|->\+|->|--|<-)\s*("[^"]+"|[^\s:]+)(?:\s*:\s*(.*))?$/
    );
    if (msgMatch) {
      let from = stripQuotes(msgMatch[1]);
      let arrow = msgMatch[2];
      let to = stripQuotes(msgMatch[3]);
      const label = (msgMatch[4] || '').trim();

      if (arrow === '<-' || arrow === '<--') {
        const tmp = from;
        from = to;
        to = tmp;
        arrow = arrow === '<--' ? '-->' : '->';
      }

      const dashed = arrow.startsWith('--');
      const asyncHead = arrow.includes('>>');
      const lost = arrow.includes('x');
      ensureParticipant(from);
      ensureParticipant(to);
      msgCounter++;
      events.push({
        kind: 'message',
        from,
        to,
        label,
        dashed,
        asyncHead,
        lost,
        index: autonumber ? msgCounter : undefined,
        line: lineNum,
      });
      return;
    }

    if (trimmed.includes('->') || trimmed.includes('--')) {
      diagnostics.push({
        line: lineNum,
        severity: 'warning',
        message: `Could not parse statement: "${trimmed.slice(0, 48)}"`,
      });
    }
  });

  if (openBlocks > 0) {
    diagnostics.push({
      line: lines.length,
      severity: 'warning',
      message: `${openBlocks} unclosed alt/opt/loop/group block(s).`,
    });
  }

  if (participants.length === 0) {
    return {
      svg: `<svg xmlns="http://www.w3.org/2000/svg" width="520" height="160" viewBox="0 0 520 160">
        <rect width="520" height="160" rx="8" fill="${theme.bg}" />
        <text x="260" y="76" text-anchor="middle" fill="${theme.textMuted}" font-family="${theme.fontSans}" font-size="14" font-weight="500">Empty sequence diagram</text>
        <text x="260" y="98" text-anchor="middle" fill="${theme.textMuted}" font-family="${theme.fontMono}" font-size="12">Try: Alice -> Bob: Hello</text>
      </svg>`,
      width: 520,
      height: 160,
      elementCount: 0,
      title,
      diagnostics,
    };
  }

  // Layout calculation
  const boxHeight = 38;
  const paddingX = 64;
  const titleHeight = title ? 44 : 18;
  const headerY = titleHeight + 24;

  const boxWidths = participants.map((p) => {
    const labelW = approxTextWidth(p.label, 12.5);
    return Math.max(106, Math.min(200, labelW + 34));
  });

  // Compute dynamic horizontal spacing based on message labels between adjacent participants
  const gaps = new Array(Math.max(0, participants.length - 1)).fill(170);
  const pIndex = new Map<string, number>();
  participants.forEach((p, i) => pIndex.set(p.id, i));

  for (const ev of events) {
    if (ev.kind === 'message' && ev.from !== ev.to) {
      const i1 = pIndex.get(ev.from) ?? 0;
      const i2 = pIndex.get(ev.to) ?? 0;
      const left = Math.min(i1, i2);
      const right = Math.max(i1, i2);
      const fullLabel = ev.index ? `${ev.index}. ${ev.label}` : ev.label;
      const needed = Math.max(145, approxTextWidth(fullLabel, 11.5) + 46);
      const span = right - left;
      const perGap = needed / span;
      for (let g = left; g < right; g++) {
        gaps[g] = Math.max(gaps[g], perGap);
      }
    }
  }

  participants[0].x = paddingX + boxWidths[0] / 2;
  for (let i = 1; i < participants.length; i++) {
    const minDist = (boxWidths[i - 1] + boxWidths[i]) / 2 + 44;
    participants[i].x = participants[i - 1].x + Math.max(gaps[i - 1], minDist);
  }

  const lastRight = participants[participants.length - 1].x + boxWidths[participants.length - 1] / 2;
  const minWidth = Math.max(600, lastRight + paddingX + 70);

  let y = headerY + boxHeight + 48;
  const svgParts: string[] = [];
  const blockStack: Array<{ startY: number; blockType: string; label: string; minX: number; maxX: number; elseYs: Array<{ y: number; label: string }> }> = [];
  const activeDepth = new Map<string, number>();
  const activeBars: Array<{ id: string; startY: number; endY: number; depth: number }> = [];
  const openBars = new Map<string, Array<{ startY: number; depth: number }>>();

  const lifelineLayers: string[] = [];
  const blockLayers: string[] = [];
  const contentLayers: string[] = [];

  for (const ev of events) {
    if (ev.kind === 'activate') {
      const d = (activeDepth.get(ev.target) ?? 0) + 1;
      activeDepth.set(ev.target, d);
      const list = openBars.get(ev.target) ?? [];
      list.push({ startY: y - 16, depth: d });
      openBars.set(ev.target, list);
      continue;
    }

    if (ev.kind === 'deactivate') {
      const list = openBars.get(ev.target) ?? [];
      const bar = list.pop();
      if (bar) {
        activeBars.push({ id: ev.target, startY: bar.startY, endY: Math.max(bar.startY + 24, y - 6), depth: bar.depth });
        activeDepth.set(ev.target, Math.max(0, (activeDepth.get(ev.target) ?? 1) - 1));
      }
      continue;
    }

    if (ev.kind === 'divider') {
      y += 14;
      const w = minWidth - paddingX * 2;
      const lw = approxTextWidth(ev.label, 11.5) + 28;
      contentLayers.push(`
        <line x1="${paddingX}" y1="${y}" x2="${paddingX + w}" y2="${y}" stroke="${theme.border}" stroke-width="2" />
        <line x1="${paddingX}" y1="${y + 4}" x2="${paddingX + w}" y2="${y + 4}" stroke="${theme.border}" stroke-width="1" />
        <rect x="${minWidth / 2 - lw / 2}" y="${y - 11}" width="${lw}" height="24" rx="4" fill="${theme.surfaceAlt}" stroke="${theme.border}" stroke-width="1" />
        <text x="${minWidth / 2}" y="${y + 5}" text-anchor="middle" fill="${theme.text}" font-family="${theme.fontSans}" font-size="11.5" font-weight="600">${escapeXml(ev.label)}</text>
      `);
      y += 38;
      continue;
    }

    if (ev.kind === 'block_start') {
      const pad = 26 + blockStack.length * 10;
      blockStack.push({
        startY: y - 14,
        blockType: ev.blockType,
        label: ev.label,
        minX: Math.max(18, paddingX - pad + 8),
        maxX: Math.min(minWidth - 18, lastRight + pad - 8),
        elseYs: [],
      });
      y += 30;
      continue;
    }

    if (ev.kind === 'block_else') {
      const top = blockStack[blockStack.length - 1];
      if (top) {
        top.elseYs.push({ y: y - 6, label: ev.label });
      }
      y += 28;
      continue;
    }

    if (ev.kind === 'block_end') {
      const top = blockStack.pop();
      if (top) {
        const bw = top.maxX - top.minX;
        const bh = y - top.startY;
        const tagText = top.blockType.toUpperCase();
        const tagW = Math.max(46, approxTextWidth(tagText, 10) + 18);
        let seg = `
          <rect x="${top.minX}" y="${top.startY}" width="${bw}" height="${bh}" rx="4" fill="${theme.groupBg}" stroke="${theme.groupBorder}" stroke-width="1.2" />
          <path d="M ${top.minX} ${top.startY} L ${top.minX + tagW} ${top.startY} L ${top.minX + tagW} ${top.startY + 14} L ${top.minX + tagW - 8} ${top.startY + 21} L ${top.minX} ${top.startY + 21} Z" fill="${theme.groupLabelBg}" stroke="${theme.groupBorder}" stroke-width="1.2" />
          <text x="${top.minX + 9}" y="${top.startY + 14}" fill="${theme.accentText}" font-family="${theme.fontMono}" font-size="10" font-weight="600">${escapeXml(tagText)}</text>
        `;
        if (top.label) {
          seg += `<text x="${top.minX + tagW + 10}" y="${top.startY + 15}" fill="${theme.text}" font-family="${theme.fontSans}" font-size="11" font-weight="600">[${escapeXml(top.label)}]</text>`;
        }
        for (const el of top.elseYs) {
          seg += `<line x1="${top.minX}" y1="${el.y}" x2="${top.maxX}" y2="${el.y}" stroke="${theme.groupBorder}" stroke-width="1" stroke-dasharray="5,4" />`;
          if (el.label) {
            seg += `<text x="${top.minX + 10}" y="${el.y + 15}" fill="${theme.textMuted}" font-family="${theme.fontSans}" font-size="11" font-weight="600">[${escapeXml(el.label)}]</text>`;
          }
        }
        blockLayers.unshift(seg);
      }
      y += 20;
      continue;
    }

    if (ev.kind === 'note') {
      const wrapped = wrapText(ev.text, 30);
      const maxLineW = Math.max(...wrapped.map((l) => approxTextWidth(l, 11)), 60);
      const nw = maxLineW + 24;
      const nh = wrapped.length * 16 + 16;
      let nx = paddingX;
      if (ev.position === 'over') {
        const xs = ev.targets.map((t) => pMap.get(t)?.x ?? paddingX);
        const cx = (Math.min(...xs) + Math.max(...xs)) / 2;
        nx = cx - nw / 2;
      } else if (ev.position === 'right') {
        const tx = pMap.get(ev.targets[0])?.x ?? paddingX;
        nx = tx + 18;
      } else {
        const tx = pMap.get(ev.targets[0])?.x ?? paddingX;
        nx = tx - nw - 18;
      }
      nx = Math.max(14, Math.min(minWidth - nw - 14, nx));
      const ny = y - 10;
      const fold = 8;
      const path = `M ${nx} ${ny} L ${nx + nw - fold} ${ny} L ${nx + nw} ${ny + fold} L ${nx + nw} ${ny + nh} L ${nx} ${ny + nh} Z`;
      contentLayers.push(`
        <path d="${path}" fill="${theme.noteBg}" stroke="${theme.noteBorder}" stroke-width="1.2" />
        <path d="M ${nx + nw - fold} ${ny} L ${nx + nw - fold} ${ny + fold} L ${nx + nw} ${ny + fold}" fill="none" stroke="${theme.noteBorder}" stroke-width="1.2" />
        ${wrapped
          .map(
            (ln, i) =>
              `<text x="${nx + 12}" y="${ny + 19 + i * 16}" fill="${theme.noteText}" font-family="${theme.fontSans}" font-size="11">${escapeXml(ln)}</text>`
          )
          .join('')}
      `);
      y += nh + 16;
      continue;
    }

    if (ev.kind === 'message') {
      const fromP = pMap.get(ev.from)!;
      const toP = pMap.get(ev.to)!;
      const labelLines = ev.label ? wrapText(ev.label, 42) : [];
      const lineSpacing = 15;
      const topGap = labelLines.length > 0 ? (labelLines.length - 1) * lineSpacing + 18 : 10;

      if (fromP.id === toP.id) {
        // Self-message loop
        const x1 = fromP.x;
        const loopW = 44;
        const loopH = 26;
        const startY = y + topGap - 6;
        const dashAttr = ev.dashed ? 'stroke-dasharray="5,4"' : '';
        const marker = ev.asyncHead ? 'url(#seq-open)' : 'url(#seq-solid)';
        contentLayers.push(`
          <path d="M ${x1} ${startY} L ${x1 + loopW} ${startY} L ${x1 + loopW} ${startY + loopH} L ${x1 + 2} ${startY + loopH}" fill="none" stroke="${theme.line}" stroke-width="1.4" ${dashAttr} marker-end="${marker}" />
          ${
            ev.index
              ? `<circle cx="${x1 + 12}" cy="${startY - 12}" r="8.5" fill="${theme.accent}" />
                 <text x="${x1 + 12}" y="${startY - 8.5}" text-anchor="middle" fill="#ffffff" font-family="${theme.fontMono}" font-size="9.5" font-weight="600">${ev.index}</text>`
              : ''
          }
          ${labelLines
            .map(
              (ln, i) =>
                `<text x="${x1 + (ev.index ? 26 : 10)}" y="${startY - 8 - (labelLines.length - 1 - i) * lineSpacing}" fill="${theme.text}" font-family="${theme.fontSans}" font-size="11.5" font-weight="500">${escapeXml(ln)}</text>`
            )
            .join('')}
        `);
        y = startY + loopH + 28;
      } else {
        const dir = toP.x > fromP.x ? 1 : -1;
        const x1 = fromP.x;
        const x2 = toP.x - dir * 2;
        const lineY = y + topGap;
        const dashAttr = ev.dashed ? 'stroke-dasharray="6,4"' : '';
        const marker = ev.lost ? '' : ev.asyncHead ? 'url(#seq-open)' : 'url(#seq-solid)';
        const midX = (x1 + x2) / 2;
        const labelW = labelLines.length > 0 ? Math.max(...labelLines.map((l) => approxTextWidth(l, 11.5))) : 0;
        const badgeOffset = ev.index ? 11 : 0;

        contentLayers.push(`
          <line x1="${x1}" y1="${lineY}" x2="${x2}" y2="${lineY}" stroke="${theme.line}" stroke-width="1.4" ${dashAttr} ${marker ? `marker-end="${marker}"` : ''} />
          ${
            ev.lost
              ? `<path d="M ${x2 - 5} ${lineY - 5} L ${x2 + 5} ${lineY + 5} M ${x2 + 5} ${lineY - 5} L ${x2 - 5} ${lineY + 5}" stroke="${theme.danger}" stroke-width="2" />`
              : ''
          }
          ${
            labelLines.length > 0
              ? `<rect x="${midX - labelW / 2 - badgeOffset - 6}" y="${lineY - topGap + 2}" width="${labelW + badgeOffset * 2 + 12}" height="${topGap - 5}" rx="3" fill="${theme.bg}" fill-opacity="0.92" />`
              : ''
          }
          ${
            ev.index
              ? `<circle cx="${midX - labelW / 2 - 8}" cy="${lineY - 12}" r="8.5" fill="${theme.accent}" />
                 <text x="${midX - labelW / 2 - 8}" y="${lineY - 8.5}" text-anchor="middle" fill="#ffffff" font-family="${theme.fontMono}" font-size="9.5" font-weight="600">${ev.index}</text>`
              : ''
          }
          ${labelLines
            .map(
              (ln, i) =>
                `<text x="${midX + badgeOffset / 2}" y="${lineY - 8 - (labelLines.length - 1 - i) * lineSpacing}" text-anchor="middle" fill="${theme.text}" font-family="${theme.fontSans}" font-size="11.5" font-weight="500">${escapeXml(ln)}</text>`
            )
            .join('')}
        `);
        y = lineY + 26;
      }
    }
  }

  // Close any dangling activation bars
  for (const [id, list] of openBars.entries()) {
    for (const bar of list) {
      activeBars.push({ id, startY: bar.startY, endY: y - 8, depth: bar.depth });
    }
  }

  const footerY = y + 18;
  const totalHeight = footerY + boxHeight + 36;

  // Render lifelines
  for (const p of participants) {
    lifelineLayers.push(
      `<line x1="${p.x}" y1="${headerY + boxHeight}" x2="${p.x}" y2="${footerY}" stroke="${theme.border}" stroke-width="1.3" stroke-dasharray="5,5" />`
    );
  }

  // Render activation bars
  for (const bar of activeBars) {
    const p = pMap.get(bar.id);
    if (!p) continue;
    const offset = (bar.depth - 1) * 5;
    lifelineLayers.push(
      `<rect x="${p.x - 5 + offset}" y="${bar.startY}" width="10" height="${Math.max(12, bar.endY - bar.startY)}" rx="2" fill="${theme.accentSoft}" stroke="${theme.accent}" stroke-width="1.2" />`
    );
  }

  // Render participant boxes (top and bottom)
  const renderParticipantShape = (p: Participant, w: number, py: number): string => {
    if (p.kind === 'actor') {
      const cx = p.x;
      return `
        <g>
          <circle cx="${cx}" cy="${py + 8}" r="7" fill="${theme.surface}" stroke="${theme.borderStrong}" stroke-width="1.6" />
          <line x1="${cx}" y1="${py + 15}" x2="${cx}" y2="${py + 29}" stroke="${theme.borderStrong}" stroke-width="1.6" />
          <line x1="${cx - 10}" y1="${py + 20}" x2="${cx + 10}" y2="${py + 20}" stroke="${theme.borderStrong}" stroke-width="1.6" />
          <line x1="${cx}" y1="${py + 29}" x2="${cx - 8}" y2="${py + 39}" stroke="${theme.borderStrong}" stroke-width="1.6" />
          <line x1="${cx}" y1="${py + 29}" x2="${cx + 8}" y2="${py + 39}" stroke="${theme.borderStrong}" stroke-width="1.6" />
          <text x="${cx}" y="${py + 52}" text-anchor="middle" fill="${theme.text}" font-family="${theme.fontSans}" font-size="12" font-weight="600">${escapeXml(p.label)}</text>
        </g>
      `;
    }
    if (p.kind === 'database') {
      const cx = p.x;
      const bw = Math.min(w, 128);
      const x = cx - bw / 2;
      return `
        <g>
          <path d="M ${x} ${py + 8} A ${bw / 2} 7 0 0 1 ${x + bw} ${py + 8} L ${x + bw} ${py + 34} A ${bw / 2} 7 0 0 1 ${x} ${py + 34} Z" fill="${theme.surface}" stroke="${theme.borderStrong}" stroke-width="1.4" />
          <ellipse cx="${cx}" cy="${py + 8}" rx="${bw / 2}" ry="7" fill="${theme.surfaceAlt}" stroke="${theme.borderStrong}" stroke-width="1.4" />
          <text x="${cx}" y="${py + 27}" text-anchor="middle" fill="${theme.text}" font-family="${theme.fontSans}" font-size="12" font-weight="600">${escapeXml(p.label)}</text>
        </g>
      `;
    }
    if (p.kind === 'queue') {
      const x = p.x - w / 2;
      return `
        <g>
          <rect x="${x}" y="${py + 4}" width="${w}" height="${boxHeight - 6}" rx="12" fill="${theme.surface}" stroke="${theme.borderStrong}" stroke-width="1.4" />
          <ellipse cx="${x + w - 8}" cy="${py + 4 + (boxHeight - 6) / 2}" rx="6" ry="${(boxHeight - 6) / 2}" fill="${theme.surfaceAlt}" stroke="${theme.borderStrong}" stroke-width="1.2" />
          <text x="${p.x - 4}" y="${py + 24}" text-anchor="middle" fill="${theme.text}" font-family="${theme.fontSans}" font-size="12" font-weight="600">${escapeXml(p.label)}</text>
        </g>
      `;
    }
    const x = p.x - w / 2;
    return `
      <g>
        <rect x="${x}" y="${py}" width="${w}" height="${boxHeight}" rx="6" fill="${theme.surface}" stroke="${theme.borderStrong}" stroke-width="1.4" />
        <text x="${p.x}" y="${py + 23}" text-anchor="middle" fill="${theme.text}" font-family="${theme.fontSans}" font-size="12.5" font-weight="600">${escapeXml(p.label)}</text>
      </g>
    `;
  };

  if (title) {
    svgParts.push(
      `<text x="${minWidth / 2}" y="30" text-anchor="middle" fill="${theme.text}" font-family="${theme.fontSans}" font-size="16" font-weight="700">${escapeXml(title)}</text>`
    );
  }

  svgParts.push(...blockLayers);
  svgParts.push(...lifelineLayers);
  svgParts.push(...contentLayers);
  participants.forEach((p, idx) => {
    svgParts.push(renderParticipantShape(p, boxWidths[idx], headerY));
    svgParts.push(renderParticipantShape(p, boxWidths[idx], footerY + (p.kind === 'actor' ? -12 : 0)));
  });

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${Math.ceil(minWidth)}" height="${Math.ceil(totalHeight)}" viewBox="0 0 ${Math.ceil(minWidth)} ${Math.ceil(totalHeight)}">
  <defs>
    <marker id="seq-solid" markerWidth="9" markerHeight="7" refX="8" refY="3.5" orient="auto">
      <polygon points="0 0, 9 3.5, 0 7" fill="${theme.line}" />
    </marker>
    <marker id="seq-open" markerWidth="10" markerHeight="8" refX="8.5" refY="4" orient="auto">
      <polyline points="0 0.5, 8.5 4, 0 7.5" fill="none" stroke="${theme.line}" stroke-width="1.4" />
    </marker>
  </defs>
  <rect width="100%" height="100%" fill="${theme.bg}" rx="8" />
  ${svgParts.join('\n')}
</svg>`;

  return {
    svg,
    width: Math.ceil(minWidth),
    height: Math.ceil(totalHeight),
    elementCount: participants.length + msgCounter,
    title,
    diagnostics,
  };
}
