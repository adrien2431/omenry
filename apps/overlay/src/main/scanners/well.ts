// The Well of Souls: revealing a desecrated modifier offers modifiers to pick from, a panel the game cannot copy. Each
// option gets its tier and roll beside it; the one that adds most to the item's goal is framed (packages/engine
// well.ts decides, from the game data only).
import { readWellPanel, WELL_TITLE, type OcrLine, type WellPanel, type WellReading } from '@omenry/engine';
import { t, tr } from '../../shared/i18n.ts';
import type { Box, Mark, MarkText } from '../../shared/types.ts';
import type { Scanner } from '../screen-watch.ts';

/** The panel, and its reading once it offers options (before, it is open and nothing is marked). */
export interface WellValue { panel: WellPanel; reading?: WellReading }

/** The title as the game writes it: the unit the panel is measured in. */
const TITLE_CHARS = 'THE WELL OF SOULS'.length;

export function wellScanner(deps: { on(): boolean; rate(panel: WellPanel): Promise<WellReading | undefined> }): Scanner<WellValue> {
  return {
    id: 'well',
    enabled: deps.on,
    // The panel opens on the left beside the inventory, in the middle without it: the whole window.
    area: { x: 0, y: 0, w: 1, h: 1 },
    spot: {
      title: WELL_TITLE,
      // The panel is tall: its title is always in the top half of the window, where the search reads.
      at: { x: 0, y: 0, w: 1, h: 0.5 },
      // Measured on the 1.0 panel: the options box spans 1.8 title widths each side of the title's centre and ends
      // 3.8 below it (with the Confirm button). The title's width comes from its letters, so stray marks the OCR
      // reads beside it do not stretch the panel.
      panel: (title) => {
        const u = titleUnit(title), cx = title.x + title.w / 2;
        return { x: cx - 2.1 * u, y: title.y - 0.2 * u, w: 4.2 * u, h: 4.3 * u };
      },
    },
    // Larger, the OCR reads the "+" and the digits of small text without a slip.
    ocrScale: 2,
    read: async (lines) => {
      const panel = readWellPanel(lines);
      if (!panel) return undefined;
      if (!panel.options.length) return { panel };
      const reading = await deps.rate(panel);
      return reading && { panel, reading };
    },
    marks: wellMarks,
    describe: ({ reading: r }) => !r ? 'no options yet' : [
      ...r.choices.map((c, i) => `${i === r.best ? '>' : ''}${c.mod?.id ?? `? ${c.text}`}${c.tier ? ` T${c.tier.best}${c.tier.worst > c.tier.best ? `-${c.tier.worst}` : ''}/${c.tier.of}` : ''}`),
      `(${r.basis}${r.goal ? `, ${r.goal.id}` : ''}${r.note ? `: ${r.note}` : ''})`,
    ].join(', '),
  };
}

/** Space between an option's text and its marks (DIP). */
const PAD = 6;

/** Beside each option its tier and roll, the one to take framed, and a sign when there is no pick. */
export function wellMarks({ panel, reading: r }: WellValue): Mark[] {
  const marks: Mark[] = [];
  if (!r) return marks;
  r.choices.forEach((c, i) => {
    const b = around(c.lines);
    const take = i === r.best;
    if (take) marks.push({ kind: 'frame', tone: 'good', box: { x: b.x - PAD * 2, y: b.y - PAD, w: b.w + PAD * 4, h: b.h + PAD * 2 } });
    const parts: MarkText[] = [];
    if (take) parts.push({ text: t('Take'), style: 'lead' });
    if (c.tier) parts.push({ text: c.tier.worst > c.tier.best ? `T${c.tier.best}–${c.tier.worst}` : `T${c.tier.best}`, style: 'value' }, { text: t('of {n}', { n: c.tier.of }), style: 'note' });
    else if (c.exclusive) parts.push({ text: t('Desecrated'), style: 'value' }, ...(c.exclusive.lich ? [{ text: cap(c.exclusive.lich), style: 'note' as const }] : []));
    if (c.roll) parts.push({ text: `${c.roll.value} (${c.roll.min}–${c.roll.max})`, style: 'note' });
    if (!c.mod && !c.tier && !c.exclusive) parts.push({ text: t('unknown modifier') });
    if (take && r.goal) parts.push({ text: t(r.basis === 'item' ? 'best for {goal}' : 'best for {goal} on every base', { goal: tr(r.goal.label) }), style: 'note' });
    marks.push({ kind: 'tag', tone: take ? 'good' : c.mod || c.tier ? 'plain' : 'muted', x: b.x + b.w + PAD + 14, y: b.y + b.h / 2, parts });
  });
  if (r.best === undefined) {
    // Right of the panel's frame.
    const right = panel.title.x + panel.title.w / 2 + 2 * titleUnit(panel.title);
    const why = [
      r.note && tr(r.note),
      r.goal && t('Goal: {goal}.', { goal: tr(r.goal.label) }),
      r.copied === 'other' && t('The copied item is not the one in the Well.'),
    ].filter(Boolean).join(' ');
    marks.push({ kind: 'sign', tone: 'plain', x: right, y: panel.title.y, title: t('No pick'), text: why || undefined });
  }
  return marks;
}

/** The width of the title as the game writes it, from the OCR line: stray marks read beside it do not count. */
function titleUnit(title: OcrLine) {
  return (title.w * TITLE_CHARS) / Math.max(TITLE_CHARS - 4, title.text.trim().length);
}

const cap = (s: string) => s[0].toUpperCase() + s.slice(1);

function around(lines: OcrLine[]): Box {
  const x0 = Math.min(...lines.map((l) => l.x)), y0 = Math.min(...lines.map((l) => l.y));
  return { x: x0, y: y0, w: Math.max(...lines.map((l) => l.x + l.w)) - x0, h: Math.max(...lines.map((l) => l.y + l.h)) - y0 };
}
