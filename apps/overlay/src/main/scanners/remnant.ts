// Runic Remnant: the Runeshape Combinations panel, which the game cannot copy. Each reward gets its value beside the
// game's own row; the one to take is framed, or a sign says skip when even the best is worth too little.
import { findRemnantPanel, pickRemnant, readRemnantRewards, type PriceTable, type RemnantReward } from '@omenry/engine';
import { formatEx } from '../../shared/format.ts';
import { t } from '../../shared/i18n.ts';
import type { Mark, MarkText } from '../../shared/types.ts';
import type { Scanner } from '../screen-watch.ts';

export interface RemnantSettings {
  on: boolean;
  /** A Remnant whose best reward is worth less than this (exalts) says skip. */
  minEx: number;
  prices: PriceTable;
  overrides: Record<string, number>;
}

export function remnantScanner(settings: () => RemnantSettings): Scanner<RemnantReward[]> {
  return {
    id: 'remnant',
    enabled: () => settings().on,
    // The panel opens on the left half of the game, docked to its left edge.
    area: { x: 0, y: 0, w: 0.5, h: 1 },
    dock: 'left',
    spot: { pixels: findRemnantPanel },
    // At its own size the OCR drops a count pressed against a rune icon (the "3x" of "3x Greater Orb of Augmentation").
    ocrScale: 2,
    read: (lines) => {
      const { prices, overrides } = settings();
      const rewards = readRemnantRewards(lines, prices, overrides);
      return rewards.length ? rewards : undefined;
    },
    marks: (rewards) => remnantMarks(rewards, settings()),
    describe: (rewards) => rewards.map((r) => `${r.count}x ${r.name} ${r.value !== undefined ? `${r.value.toFixed(1)} ex` : '?'}`).join(', '),
  };
}

/** Space between a reward's text and its marks (DIP). */
const PAD = 6;

/** The value beside each reward, the one to take framed, or a sign saying skip. Boxes come from the rewards' lines. */
export function remnantMarks(rewards: RemnantReward[], s: Pick<RemnantSettings, 'minEx' | 'prices'>): Mark[] {
  const pick = pickRemnant(rewards, s.minEx);
  const price = (n: number, estimate?: boolean) => formatEx(n, s.prices.divineInEx, estimate);
  const marks: Mark[] = [];
  for (const r of rewards) {
    const b = r.line;
    const take = r === pick.best && !pick.skip;
    if (take) marks.push({ kind: 'frame', tone: 'good', box: { x: b.x - PAD * 2, y: b.y - PAD, w: b.w + PAD * 3, h: b.h + PAD * 2 } });
    const parts: MarkText[] = [];
    if (take) parts.push({ text: t('Take'), style: 'lead' });
    parts.push(r.value !== undefined ? { text: price(r.value, r.estimate), style: 'value' } : { text: t('no price') });
    if (r.count > 1 && r.each !== undefined) parts.push({ text: `${r.count} × ${price(r.each, r.estimate)}`, style: 'note' });
    marks.push({ kind: 'tag', tone: take ? 'good' : r.known ? 'plain' : 'muted', x: b.x + b.w + PAD + 14, y: b.y + b.h / 2, parts });
  }
  const x = Math.max(...rewards.map((r) => r.line.x + r.line.w)) + 140, y = rewards[0]?.line.y ?? 0;
  if (pick.skip) {
    const best = pick.best!;
    marks.push({ kind: 'sign', tone: 'bad', x, y, title: t('Skip'), text: t('Best: {name} {v}, under {m}', { name: best.name, v: price(best.value!, best.estimate), m: price(s.minEx) }) });
  } else if (pick.unpriced.length) {
    // A reward without a price may be worth more than all the others: no pick rather than a guess.
    marks.push({ kind: 'sign', tone: 'plain', x, y, title: t('No pick'), text: t('No price for {names}.', { names: pick.unpriced.map((r) => r.name).join(', ') }) });
  }
  return marks;
}
