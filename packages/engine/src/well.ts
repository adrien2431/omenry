// The Well of Souls: revealing a desecrated modifier offers modifiers to choose from. The panel cannot be copied, so
// the overlay reads it on screen (screen.ts). This file finds which modifier each option is, its tier and roll, and
// the one that adds most to the item's goal. It states only what the game data proves: a tier the possible items
// disagree on is a range, an option it cannot match is unknown, and no pick is made unless every case agrees.
import type { ModDef, Side } from './data-types.ts';
import { Game, modTemplate } from './game.ts';
import { templateOf } from './parser.ts';
import { lichOf, revealCandidates } from './actions.ts';
import { orderValues } from './fixed.ts';
import { score, specialBase, type Goal } from './score.ts';
import { MAX_ILVL } from './grade.ts';
import { type ItemState, type ItemMod, VEILED } from './state.ts';
import type { OcrLine } from './screen.ts';

/** The panel's title as the OCR reads it: a line of its own in capitals ("THE WELL OF SOULS"), with at most a few
 *  marks of the frame beside it ("it' THE WELL OF SOULS"), never a capital word. Not the words in a chat or quest
 *  line. */
export const WELL_TITLE = /^[^A-Z]{0,4}(?:THE\s*)?WELL\s*OF\s*SOULS[^A-Z]{0,4}$/;

export interface WellPanel {
  title: OcrLine;
  /** One per option, top to bottom: its lines (a hybrid modifier has two). */
  options: OcrLine[][];
}

/** An open Well of Souls panel among OCR lines. Its options are the lines centred under the title and above the
 *  Confirm button, one option per block of lines; before the game offers them (an empty slot, or an item not yet
 *  revealed) the panel has no Confirm button and no options. Undefined when the title is not there. */
export function readWellPanel(lines: OcrLine[]): WellPanel | undefined {
  const title = lines.find((l) => WELL_TITLE.test(l.text));
  if (!title) return undefined;
  const confirm = lines.find((l) => l.y > title.y && /^\W*confirm\W*$/i.test(l.text.trim()));
  if (!confirm) return { title, options: [] };
  const cx = title.x + title.w / 2;
  // The options are centred on the panel, like its title; anything else (chat, the game behind) is not.
  const centred = (l: OcrLine) => Math.abs(l.x + l.w / 2 - cx) <= Math.max(title.h, 0.08 * title.w);
  const body = lines
    .filter((l) => l.y > title.y + title.h && l.y < confirm.y && centred(l) && /[a-z]{3}/i.test(l.text))
    .sort((a, b) => a.y - b.y);
  // A new option starts where the gap above a line is wider than a line: the lines of one option touch.
  const options: OcrLine[][] = [];
  for (const l of body) {
    const prev = options.at(-1)?.at(-1);
    if (prev && l.y - (prev.y + prev.h) <= 0.8 * Math.max(l.h, prev.h)) options.at(-1)!.push(l);
    else options.push([l]);
  }
  return { title, options };
}

export interface WellChoice {
  /** The option's lines (OCR boxes) and text. */
  lines: OcrLine[];
  text: string;
  /** The modifier, when the game data matches one (the same for every item in play). */
  mod?: { id: string; affix: string; text: string };
  /** An exclusive desecrated (or otherworldly) modifier, outside the normal pool, on every item in play; its lich. */
  exclusive?: { lich?: string };
  /** Its tier (1 = best) and the number of tiers; best < worst when the items in play disagree. Not for exclusive
   *  desecrated modifiers, which have no tier ladder. */
  tier?: { best: number; worst: number; of: number };
  /** The first rolled value and the range of its tier, when the tier has one. */
  roll?: { value: number; min: number; max: number };
  /** What it adds to the goal (score points); undefined when it depends on the item. */
  gain?: number;
}

export interface WellReading {
  choices: WellChoice[];
  /** 'item': measured on the copied item, which has the unrevealed modifier and can be offered every option.
   *  'class': on every base that can be offered all the options (the copied item is unknown or not this one). */
  basis: 'item' | 'class';
  /** The copied item: used, none copied, or another item (no unrevealed modifier, or not offered these options). */
  copied: 'used' | 'none' | 'other';
  /** Item classes in play ("Body Armour"). */
  classes: string[];
  goal?: { id: string; label: string };
  /** Index of the choice to take, when the goal tells them apart on every item in play. */
  best?: number;
  /** Why there is no pick, or what it rests on. */
  note?: string;
}

/** One way to read the panel: a pool, the side revealed, and the modifier each option is there. A value that two
 *  tiers share gives one case per tier. */
interface Case { pool: string; side: Side; mods: ModDef[] }

/**
 * Identifies the options of a Well of Souls panel and picks one.
 * @param item the copied item, if any: used when it has an unrevealed modifier and every option can be revealed on it.
 * @param goalOf the goal to judge an item by: the copied item (copied), or a bare base of a class in play.
 */
export function rateWellOptions(game: Game, panel: WellPanel, item: ItemState | undefined, goalOf: (s: ItemState, copied: boolean) => Goal): WellReading {
  const options = panel.options.map((lines) => ({ lines, text: lines.map((l) => l.text).join('\n'), shown: shownOf(lines) }));
  const onItem = item ? itemCases(game, item, options.map((o) => o.shown)) : undefined;
  const cases = onItem?.length ? onItem : classCases(game, options.map((o) => o.shown));
  const classes = [...new Set(cases.map((c) => game.pool(c.pool).itemClass))];

  const choices: WellChoice[] = options.map((o, i) => {
    const choice: WellChoice = { lines: o.lines, text: o.text };
    if (!cases.length) return choice;
    const mods = cases.map((c) => c.mods[i]);
    const same = mods.every((m) => m.id === mods[0].id) ? mods[0] : undefined;
    if (same) choice.mod = { id: same.id, affix: same.affix, text: same.text };
    const outside = cases.map((c, k) => !game.inNormalPool(c.pool, mods[k].id));
    if (outside.every(Boolean)) {
      const liches = new Set(mods.map(lichOf));
      choice.exclusive = liches.size === 1 && [...liches][0] ? { lich: [...liches][0] } : {};
    } else if (!outside.some(Boolean)) {
      const tiers = cases.map((c, k) => game.tier(c.pool, mods[k].id)!);
      if (tiers.every((t) => t.of === tiers[0].of)) {
        const ns = tiers.map((t) => t.tier);
        choice.tier = { best: Math.min(...ns), worst: Math.max(...ns), of: tiers[0].of };
      }
    }
    if (same) {
      const r = shownRanges(same)[0], v = o.shown.values[0];
      if (r && v !== undefined && r[0] !== r[1]) choice.roll = { value: v, min: r[0], max: r[1] };
    }
    return choice;
  });

  const reading: WellReading = { choices, basis: onItem?.length ? 'item' : 'class', copied: !item ? 'none' : onItem?.length ? 'used' : 'other', classes };
  if (!cases.length) return { ...reading, note: 'Omenry cannot tell which modifiers these are.' };
  pick(game, reading, cases, options.map((o) => o.shown), onItem?.length ? item : undefined, goalOf);
  return reading;
}

/** Judges every option on every item in play: the pick is the option that adds most on all of them. */
function pick(game: Game, reading: WellReading, cases: Case[], shown: Shown[], item: ItemState | undefined, goalOf: (s: ItemState, copied: boolean) => Goal) {
  // The items to judge on: the copied item without its unrevealed modifier, or each base of the pools in play.
  const items = item
    ? cases.map((c) => ({ c, s: { ...item, mods: item.mods.filter((m) => !m.unrevealed) } }))
    : cases.flatMap((c) => game.data.bases.filter((b) => b.pool === c.pool && !specialBase(b))
      .map((b) => ({ c, s: { base: b.id, pool: c.pool, ilvl: MAX_ILVL, rarity: 'rare' as const, mods: [] } satisfies ItemState })));
  let goal: Goal | undefined, best: number | undefined;
  const gains: number[][] = [];
  for (const { c, s } of items) {
    const g = goalOf(s, !!item);
    if (goal && g.id !== goal.id) { reading.note = 'The goal depends on the base: copy the item (Ctrl+Alt+C) before the Well.'; return; }
    goal = g;
    const before = score(game, s, g);
    const row = c.mods.map((m, i) => score(game, { ...s, mods: [...s.mods, withValues(m, c.side, shown[i])] }, g) - before);
    gains.push(row);
    const top = row.indexOf(Math.max(...row));
    // A pick needs a clear winner: something to gain, and more than every other option.
    const clear = row[top] > 1e-6 && row.every((x, i) => i === top || x < row[top] - 1e-6);
    if (!clear) { reading.goal = { id: g.id, label: g.label }; reading.note = row[top] > 1e-6 ? 'Equal for this goal.' : 'None of them adds to this goal.'; return; }
    if (best !== undefined && top !== best) { reading.goal = { id: g.id, label: g.label }; reading.note = 'The best one depends on the base: copy the item (Ctrl+Alt+C) before the Well.'; return; }
    best = top;
  }
  if (!goal || best === undefined) return;
  reading.goal = { id: goal.id, label: goal.label };
  reading.best = best;
  // The gain is a fact only when it is the same on every item in play.
  reading.choices.forEach((ch, i) => { if (gains.every((r) => Math.abs(r[i] - gains[0][i]) < 1e-6)) ch.gain = gains[0][i]; });
}

/** An option as the panel shows it: per line, its template ("#% to lightning resistance") and its numbers. */
interface Shown { templates: string[]; values: number[]; lines: string[] }

/** OCR text to clipboard-like text: bullets and stray marks the OCR reads around a "+" or a "%" dropped. */
function clean(text: string) {
  return text.replace(/[•·]/g, '+').replace(/[^\w%+\-.,'’ ()]/g, ' ').replace(/\s+/g, ' ').trim();
}

function shownOf(lines: OcrLine[]): Shown {
  const texts = lines.map((l) => clean(l.text));
  return {
    lines: texts,
    templates: texts.map(templateOf),
    values: texts.flatMap((t) => [...t.matchAll(/\d+(?:\.\d+)?/g)].map((m) => Number(m[0]))),
  };
}

/** The numbers a modifier shows, in text order: [min, max] of each "(a-b)", [n, n] for a fixed number. */
function shownRanges(m: ModDef): [number, number][] {
  return [...m.text.matchAll(/\((-?[\d.]+)-+(-?[\d.]+)\)|[+-]?\d+(?:\.\d+)?/g)].map((x) => {
    if (x[1] === undefined) { const n = Math.abs(Number(x[0])); return [n, n]; }
    const a = Math.abs(Number(x[1])), b = Math.abs(Number(x[2]));
    return [Math.min(a, b), Math.max(a, b)];
  });
}

/** Is this modifier what the option shows: the same text and every number inside its range. */
function shows(m: ModDef, o: Shown): boolean {
  const mine = m.text.split('\n').map(modTemplate);
  if (mine.length !== o.templates.length || ![...mine].sort().every((t, i) => close(t, [...o.templates].sort()[i]))) return false;
  const ranges = shownRanges(m);
  if (ranges.length !== o.values.length) return false;
  return ranges.every(([lo, hi], i) => o.values[i] >= lo - 1e-9 && o.values[i] <= hi + 1e-9);
}

/** Templates equal, or a letter or two apart in a long text (an OCR slip such as "Lightnlng"). */
function close(a: string, b: string) {
  if (a === b) return true;
  const max = Math.floor(Math.max(a.length, b.length) * 0.06);
  return max > 0 && distance(a, b, max) <= max;
}

function distance(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[b.length];
}

/** The option's modifier with its rolled values, as an item modifier. */
function withValues(m: ModDef, side: Side, o: Shown): ItemMod {
  return { id: m.id, side, desecrated: true, values: orderValues(m, o.lines, o.values) };
}

/** The copied item, when it is the one in the Well: it has an unrevealed modifier, and each option is a modifier the
 *  Well can offer it (same side, its item level, a family it does not have yet). Empty when it is not. */
function itemCases(game: Game, item: ItemState, shown: Shown[]): Case[] {
  if (!item.mods.some((m) => m.unrevealed || m.id === VEILED)) return [];
  const rc = revealCandidates(game, item);
  if (!rc) return [];
  const offered = [...rc.exclusive, ...rc.normal.map((c) => c.mod)];
  return combine(item.pool, rc.side, shown.map((o) => offered.filter((m) => shows(m, o))));
}

/** Every pool and side where all the options can be offered together. */
function classCases(game: Game, shown: Shown[]): Case[] {
  const cases: Case[] = [];
  for (const p of Object.values(game.data.pools)) {
    const all = [...p.normal, ...p.desecrated, ...p.otherworldly].map((e) => game.mod(e.mod));
    for (const side of ['prefix', 'suffix'] as const) cases.push(...combine(p.key, side, shown.map((o) => all.filter((m) => m.side === side && shows(m, o)))));
  }
  return cases;
}

/** The cases of one pool and side from the modifiers each option can be: none when an option is none of them, one per
 *  combination when an option can be two (a value two tiers share). Distinct families only: one modifier per family. */
function combine(pool: string, side: Side, each: ModDef[][]): Case[] {
  let combos: ModDef[][] = [[]];
  for (const ms of each) {
    combos = combos.flatMap((c) => ms.filter((m) => !c.some((x) => x.families.some((f) => m.families.includes(f)))).map((m) => [...c, m]));
    if (!combos.length || combos.length > 64) return [];
  }
  return combos.map((mods) => ({ pool, side, mods }));
}
