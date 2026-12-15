// Runic Remnant: the Runeshape Combinations panel, which the game cannot copy. Each reward gets its value and the runes
// its recipe brings beside the game's own row; the one to take is framed (by the Grand Expedition guide, see
// pickRemnant), or a sign says to reroll or skip.
import { findRemnantPanel, LATE_RUNES, pickRemnant, readRemnantRewards, runeTier, type PriceTable, type RemnantReward, type RuneTier } from '@omenry/engine';
import { formatEx } from '../../shared/format.ts';
import { t } from '../../shared/i18n.ts';
import type { Mark, MarkText } from '../../shared/types.ts';
import type { Scanner } from '../screen-watch.ts';

export interface RemnantSettings {
  on: boolean;
  /** A Remnant whose best reward is worth less than this (exalts), without runes worth running, says reroll or skip. */
  minEx: number;
  /** Pick by the runes of each recipe (the guide); off, by the reward's price only. */
  byRunes?: boolean;
  /** Show the runes of each row (default on). */
  showRunes?: boolean;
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
    describe: (rewards) => rewards.map((r) => `${r.count}x ${r.name} ${r.value !== undefined ? `${r.value.toFixed(1)} ex` : '?'}${r.runes ? ` ${r.runes.length}r` : ''}`).join(', '),
  };
}

/** Space between a reward's text and its marks (DIP). */
const PAD = 6;
const TIER_ORDER: RuneTier[] = ['SS', 'S', 'A', 'B', 'C'];

/** A row's runes: how many, the ones that matter by name (tier SS, S, A, best first, each once), "+n" the others. */
function runeParts(runes: readonly string[]): MarkText[] {
  const distinct = [...new Set(runes)].sort((a, b) => TIER_ORDER.indexOf(runeTier(a)) - TIER_ORDER.indexOf(runeTier(b)));
  const named = distinct.filter((r) => TIER_ORDER.indexOf(runeTier(r)) <= 2);
  const parts: MarkText[] = [{ text: t('{n} runes', { n: runes.length }), style: 'note' }];
  for (const r of named) parts.push({ text: r, tier: runeTier(r) });
  const others = runes.filter((r) => !named.includes(r)).length;
  if (others && named.length) parts.push({ text: `+${others}`, style: 'note' });
  return parts;
}

/** Rough width of a tag (DIP), to put a sign past the longest one. */
const tagWidth = (parts: MarkText[]) => 18 + parts.reduce((w, p) => w + 6 + p.text.length * 8.5, 0);

/** The value and runes beside each reward, the one to take framed (two when early and late picks differ), or a sign
 *  saying to reroll or skip. Boxes come from the rewards' lines. */
export function remnantMarks(rewards: RemnantReward[], s: Pick<RemnantSettings, 'minEx' | 'prices' | 'byRunes' | 'showRunes'>): Mark[] {
  const pick = pickRemnant(rewards, s.minEx, s.prices.divineInEx, s.byRunes ?? true);
  const price = (n: number, estimate?: boolean) => formatEx(n, s.prices.divineInEx, estimate);
  const marks: Mark[] = [];
  let right = 0;
  for (const r of rewards) {
    const b = r.line;
    const take = r === pick.best && !pick.skip, late = r === pick.late && !pick.skip;
    if (take || late) marks.push({ kind: 'frame', tone: take ? 'good' : 'plain', box: { x: b.x - PAD * 2, y: b.y - PAD, w: b.w + PAD * 3, h: b.h + PAD * 2 } });
    const parts: MarkText[] = [];
    if (take) parts.push({ text: pick.late ? t('Early') : t('Take'), style: 'lead' });
    if (late) parts.push({ text: t('Late'), style: 'lead' });
    parts.push(r.value !== undefined ? { text: price(r.value, r.estimate), style: 'value' } : { text: t('no price') });
    if (r.count > 1 && r.each !== undefined) parts.push({ text: `${r.count} × ${price(r.each, r.estimate)}`, style: 'note' });
    if (r.runes && (s.showRunes ?? true)) parts.push(...runeParts(r.runes));
    if (take && pick.end) parts.push({ text: t('end here'), style: 'note' });
    const x = b.x + b.w + PAD + 14;
    right = Math.max(right, x + tagWidth(parts));
    marks.push({ kind: 'tag', tone: take ? 'good' : late ? 'plain' : r.known ? 'plain' : 'muted', x, y: b.y + b.h / 2, parts });
  }
  const x = right + 24, y = rewards[0]?.line.y ?? 0;
  if (pick.skip) {
    const best = pick.best!;
    const v = price(best.value!, best.estimate);
    marks.push(pick.why === 'runes'
      ? { kind: 'sign', tone: 'bad', x, y, title: t('Reroll'), text: t('5 runes at most, no good purple rune. Best: {name} {v}.', { name: best.name, v }) }
      : { kind: 'sign', tone: 'bad', x, y, title: t('Skip'), text: t('Best: {name} {v}, under {m}', { name: best.name, v, m: price(s.minEx) }) });
  } else if (pick.unpriced.length) {
    // A reward without a price may be worth more than all the others: no pick rather than a guess.
    marks.push({ kind: 'sign', tone: 'plain', x, y, title: t('No pick'), text: t('No price for {names}.', { names: pick.unpriced.map((r) => r.name).join(', ') }) });
  } else if (pick.late) {
    marks.push({ kind: 'sign', tone: 'plain', x, y, title: t('Early or late?'), text: t('Early in the expedition, the best runes. Near the end, {n}+ runes for the loot.', { n: LATE_RUNES }) });
  }
  return marks;
}
