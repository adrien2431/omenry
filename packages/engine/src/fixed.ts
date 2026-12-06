// Stats of the lines outside the affix model (implicits, enchants, runes, unique and corruption mods).
// They have no mod id we can trust, so each line is matched to stat ids through the mod text templates.
import type { ParsedMod } from './parser.ts';
import { templateOf } from './parser.ts';
import type { ModDef } from './data-types.ts';
import { Game, modTemplate, textScales } from './game.ts';

interface LineStats {
  ids: string[];
  scale: number[];         // stat units per text number (per-minute regen shown per second...)
  local: boolean;          // local_* stats: apply to the item itself (weapon damage, armour)
  sign: number[];          // per stat: -1 when the text shows "reduced"-style positive numbers for a negative stat
  consts?: number[];       // lines without numbers ("Loads an additional bolt"): the fixed stat value
  n: number;               // how many mods use this mapping (tie-break: the common one wins)
}

const NUMS = /[+-]?\d+(?:\.\d+)?/g;
const indexes = new WeakMap<Game, Map<string, LineStats[]>>();

/** template line -> stat ids, from every mod text of every domain. A multi-line mod gives one entry per line,
 *  its stats taken in order as the line's '#' (only when the '#' count matches the stat count). */
function lineIndex(game: Game): Map<string, LineStats[]> {
  let idx = indexes.get(game);
  if (idx) return idx;
  idx = new Map();
  const add = (tpl: string, e: Omit<LineStats, 'n'>) => {
    let l = idx!.get(tpl);
    if (!l) idx!.set(tpl, l = []);
    const key = e.ids.join('|');
    const hit = l.find((x) => x.ids.join('|') === key);
    if (hit) hit.n++;
    else l.push({ ...e, n: 1 });
  };
  for (const m of Object.values(game.data.mods)) {
    const lines = m.text.split('\n').map(modTemplate);
    const counts = lines.map((l) => (l.match(/#/g) ?? []).length);
    const total = counts.reduce((a, b) => a + b, 0);
    if (total !== m.stats.length) {
      const st = m.stats[0];
      if (lines.length === 1 && total === 0 && m.stats.length === 1 && st.min === st.max)
        add(lines[0], { ids: [st.id], scale: [1], local: st.id.startsWith('local_'), sign: [1], consts: [st.min] });
      continue;
    }
    let i = 0;
    const k = textScales(m);
    lines.forEach((tpl, li) => {
      const from = i, sts = m.stats.slice(i, i += counts[li]);
      if (!sts.length) return;
      add(tpl, { ids: sts.map((s) => s.id), scale: k.slice(from, i), local: sts.some((s) => s.id.startsWith('local_')), sign: sts.map((s) => Math.sign(s.min + s.max) || 1) });
    });
  }
  indexes.set(game, idx);
  return idx;
}

/** Sums the stats of parsed non-affix lines. preferLocal: the item is a weapon/armour piece, so "#% increased Physical
 *  Damage" is the local stat, not the global one. Lines that match no mod text are skipped. */
export function fixedStats(game: Game, mods: ParsedMod[], preferLocal: boolean): Record<string, number> {
  const idx = lineIndex(game);
  const out: Record<string, number> = {};
  for (const pm of mods) {
    for (const line of pm.lines) {
      const cands = idx.get(templateOf(line));
      if (!cands?.length) continue;
      const pref = cands.filter((c) => c.local === preferLocal);
      const e = (pref.length ? pref : cands).reduce((a, b) => (b.n > a.n ? b : a));
      const nums = line.match(NUMS) ?? [];
      if (!e.consts && nums.length !== e.ids.length) continue;
      e.ids.forEach((id, i) => {
        // An explicit sign is the real value ("-10% to Cold Resistance"); a bare number takes the stat's sign ("10% reduced").
        const v = e.consts ? e.consts[i] : (/^[+-]/.test(nums[i]) ? Number(nums[i]) : Number(nums[i]) * e.sign[i]) * e.scale[i];
        out[id] = (out[id] ?? 0) + v;
      });
    }
  }
  return out;
}

/** The game prints some hybrid mods in another line order than the mod text ("Mana Regeneration" before "Light Radius"):
 *  puts parsed values in the mod's stat order, matching lines by template. Unchanged when the lines do not all match. */
export function orderValues(m: ModDef, lines: string[], values: number[]): number[] {
  const mine = m.text.split('\n').map(modTemplate);
  if (mine.length < 2 || lines.length !== mine.length) return values;
  const parsed = lines.map((l) => templateOf(l));
  let at = 0;
  const slices = lines.map((l) => { const n = (l.match(NUMS) ?? []).length; return values.slice(at, at += n); });
  if (at !== values.length) return values;
  const used = new Set<number>();
  const out: number[] = [];
  for (const tpl of mine) {
    const j = parsed.findIndex((p, i) => !used.has(i) && p === tpl);
    if (j < 0) return values;
    used.add(j);
    out.push(...slices[j]);
  }
  return out;
}
