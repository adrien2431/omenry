// The stacks of the open stash tab, read from a capture: what each one is, from its icon, and how many, from the count
// the game writes on it. Both are checked twice over and a stack with any doubt is left out: a missing price is better
// than a wrong one.
import { FIRST, digitSpots, readCount } from './digits.ts';
import type { Pixels } from './screen.ts';

/** One drawing of stash-icons.json (packages/data/src/stash_icons.py). items: the item it is; three when the tiers of an
 *  item share it (plain, Greater, Perfect); none when nothing tells its items apart. */
export interface StashIcon { items: { id: string; name: string }[]; look: string }
/** size: the slot's inner size. about: the game only shows the count rounded ("18.2K"). */
export interface StashStack { x: number; y: number; size: number; id: string; name: string; count: number; about?: true }

/** The only window height the digits and icons are known at.
 *  shortcut: other heights are refused, add their digit shapes (digits.ts) and icon size once captures of them exist. */
export const STASH_HEIGHT = 1440;
/** Inner sizes of a slot, px: the usual one, and the Essence tab's. */
const SLOT = 70, SIZES = [SLOT, 63];
const SIDE = 14;
/** The blocks compared, out of SIDE x SIDE in a slot: not those under the count, the tier numeral
 *  nor the slot's frame. */
const KEPT = Array.from({ length: SIDE * SIDE }, (_, i) => ({ row: Math.floor(i / SIDE), col: i % SIDE })).filter((b) => b.row >= 5 && b.row < 13 && b.col < 13 && !(b.row >= 9 && b.col >= 9));
/** The pixels of each of the SIDE blocks across a slot, and the part of each that is in the block. */
const across = (size: number) => Array.from({ length: SIDE }, (_, b) => {
  const from = b * size / SIDE, to = (b + 1) * size / SIDE, out: { at: number; part: number }[] = [];
  for (let at = Math.floor(from); at < to; at++) out.push({ at, part: Math.min(at + 1, to) - Math.max(at, from) });
  return out;
});
const BLOCKS = SIZES.map((size) => ({ size, blocks: across(size) }));
/** Likeness (correlation) an icon needs. Right icons give 0.96 to 1 at their exact place. */
const LIKE = 0.94;
/** How far a slot may lean from its icon towards any other one: 0 is the icon itself, 0.5 halfway, 1 the other. The most
 *  measured on 297 real stacks is 0.32, so a wrong answer would take a drift twice as large. */
const LEAN = 0.35;
/** Two drawings nearer than this (1 - correlation) cannot be told apart for sure: neither is ever named. */
const CLOSE = 0.0045;

/** Zero mean, length 1: the dot product of two of these is their correlation, whatever the game's brightness. */
function normal(v: ArrayLike<number>) {
  const out = Float32Array.from(v);
  let mean = 0, sq = 0;
  for (const a of out) mean += a / out.length;
  for (let i = 0; i < out.length; i++) { out[i] -= mean; sq += out[i] * out[i]; }
  const len = Math.sqrt(sq) || 1;
  for (let i = 0; i < out.length; i++) out[i] /= len;
  return out;
}
function dot(a: Float32Array, b: Float32Array) {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i] * b[i];
  return s;
}

/** The tier numeral in the corner of a slot: 0 none, 1 "II", 2 "III". Undefined when it is none of these for sure. */
function tier({ data, width, channels }: Pixels, x: number, y: number) {
  // The strokes of "III", 2 px wide; "II" has the last two.
  const strokes = [47, 53, 59].map((dx) => {
    let white = 0;
    for (let dy = 48; dy <= 60; dy++) for (const px of [x + dx, x + dx + 1]) {
      const i = ((y + dy) * width + px) * channels;
      if (Math.min(data[i], data[i + 1], data[i + 2]) >= 200) white++;
    }
    return white / 26 >= 0.95 ? '1' : white / 26 <= 0.3 ? '0' : '?';
  }).join('');
  const at = ['000', '011', '111'].indexOf(strokes);
  return at < 0 ? undefined : at;
}

/** Prepares the drawings once for readStash. */
export function stashReader(icons: StashIcon[]) {
  const looks = icons.map((i) => normal(Uint8Array.from(atob(i.look), (c) => c.charCodeAt(0))));

  /** The drawing at exactly (x, y), and how like it is. */
  const best = (img: Pixels, x: number, y: number, blocks: ReturnType<typeof across>) => {
    const { data, width, channels } = img, v = new Float32Array(KEPT.length * 3);
    KEPT.forEach((b, k) => {
      for (const r of blocks[b.row]) for (const c of blocks[b.col]) {
        const i = ((y + r.at) * width + x + c.at) * channels, part = r.part * c.part;
        // Captures are blue-green-red, the looks red-green-blue.
        v[k * 3] += part * data[i + 2]; v[k * 3 + 1] += part * data[i + 1]; v[k * 3 + 2] += part * data[i];
      }
    });
    const seen = normal(v), like = looks.map((l) => dot(seen, l));
    const at = like.reduce((b, s, i) => (s > like[b] ? i : b), 0);
    return { at, like };
  };

  /** Reads a capture (blue-green-red) of the stash at STASH_HEIGHT. */
  return function readStash(img: Pixels): StashStack[] {
    const out: StashStack[] = [];
    const taken: { x: number; y: number; size: number }[] = [];
    for (const d of digitSpots(img)) {
      // The other digits of a count already read.
      if (taken.some((s) => d.x >= s.x && d.x < s.x + s.size && d.y >= s.y && d.y < s.y + s.size)) continue;
      let found: { x: number; y: number; size: number; at: number; like: number[] } | undefined;
      for (const { size, blocks } of BLOCKS) for (let y = d.y - FIRST.y[1]; y <= d.y - FIRST.y[0]; y++) for (let x = d.x - FIRST.x[1]; x <= d.x - FIRST.x[0]; x++) {
        if (x < 0 || y < 0 || x + size > img.width || y + size > img.height) continue;
        const b = best(img, x, y, blocks);
        if (b.like[b.at] >= LIKE && (!found || b.like[b.at] > found.like[found.at])) found = { x, y, size, ...b };
      }
      if (!found) continue;
      const { x, y, size, at, like } = found;
      taken.push({ x, y, size });
      const sure = looks.every((l, i) => {
        if (i === at) return true;
        const apart = 1 - dot(l, looks[at]);
        return apart >= CLOSE && (like[i] - like[at] + apart) / (2 * apart) <= LEAN;
      });
      const { items } = icons[at];
      // The numeral is only known in a slot of the usual size.
      const n = items.length === 1 ? 0 : size === SLOT ? tier(img, x, y) : undefined;
      const count = readCount(img, x, y);
      if (sure && n !== undefined && items[n] && count !== undefined) out.push({ x, y, size, ...items[n], ...count });
    }
    return out;
  };
}
