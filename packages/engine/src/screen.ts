// Reading the game's screen, for the panels it cannot copy: the pure part. A watcher in the overlay takes small captures
// of the game, a finder here spots an element on them (findCardStack), a signature tells when it holds still, and the
// Windows OCR reads it. Nothing here touches the screen: it works on pixels and text the overlay hands in.

/** A small capture: rows of pixels, 3 or 4 bytes each, blue first (as Windows GDI gives them) unless `rgb`. */
export interface Pixels { data: Uint8Array; width: number; height: number; channels: 3 | 4; rgb?: boolean }
export interface Rect { x: number; y: number; w: number; h: number }
/** One line read by the OCR, its box in the pixels of what was read. */
export interface OcrLine { text: string; x: number; y: number; w: number; h: number }

/** Whether a pixel belongs to what a finder looks for, from its red, green and blue. */
export type ColorTest = (r: number, g: number, b: number) => boolean;

/** A horizontal band of matching rows, and the columns it fills. */
interface Band { top: number; bottom: number; left: number; right: number; card: boolean }

/** A stack of cards on a small capture (about 200 px wide): the rows of a game panel, such as the rewards of the
 *  Runeshape Combinations. A card is a wide, flat rectangle of the colour `lit` with a straight left edge against a
 *  darker frame; the cards of one panel share that edge, however many there are (one or ten). The game world makes
 *  patches of any colour too, never with such an edge. Returns the box around the stack (from the left of the capture,
 *  so an OCR also sees what sits left of the cards) and how many cards it holds, or undefined. */
export function findCardStack(img: Pixels, lit: ColorTest): (Rect & { cards: number }) | undefined {
  const { data, width: w, height: h, channels: c } = img;
  const [ri, bi] = img.rgb ? [0, 2] : [2, 0];
  const on = new Uint8Array(w * h);
  for (let p = 0, i = 0; p < w * h; p++, i += c) on[p] = lit(data[i + ri], data[i + 1], data[i + bi]) ? 1 : 0;
  // Per row: the longest run of matching pixels.
  const run: number[] = [];
  for (let y = 0; y < h; y++) {
    let best = 0, cur = 0;
    for (let x = 0; x < w; x++) { if (on[y * w + x]) { if (++cur > best) best = cur; } else cur = 0; }
    run.push(best);
  }
  // Bands: 2+ rows that start with a run over 20% of the width and continue while it stays over 12%.
  const bands: Band[] = [];
  for (let y = 0; y < h;) {
    if (run[y] < 0.2 * w) { y++; continue; }
    const top = y;
    while (y < h && run[y] >= 0.12 * w) y++;
    if (y - top >= 2) bands.push(band(on, w, top, y - 1));
  }
  // The stack: the most cards sharing a left edge.
  let cards: Band[] = [];
  for (const b of bands) {
    if (!b.card) continue;
    const same = bands.filter((o) => o.card && Math.abs(o.left - b.left) <= 2);
    if (same.length > cards.length) cards = same;
  }
  if (!cards.length) return undefined;
  const left = Math.min(...cards.map((b) => b.left)), right = median(cards.map((b) => b.right));
  // Also the bands just above and below that stay inside the stack's columns: a card cut by a scroll, a title.
  const tall = Math.max(...cards.map((b) => b.bottom - b.top + 1));
  const inside = bands.filter((b) => b.left >= left - 2 && b.right <= right + 8);
  let top = cards[0].top, bottom = cards[cards.length - 1].bottom;
  for (const b of [...inside].reverse()) if (b.bottom < top && top - b.bottom <= tall) top = b.top;
  for (const b of inside) if (b.top > bottom && b.top - bottom <= tall) bottom = b.bottom;
  const x1 = Math.min(w - 1, right + 3);
  return { x: 0, y: top, w: x1 + 1, h: bottom - top + 1, cards: cards.length };
}

/** The columns a band of rows fills (more than half its rows matching, small gaps bridged), and whether it is a card:
 *  wide, flat, filled, with nothing matching just left of it. */
function band(on: Uint8Array, w: number, top: number, bottom: number): Band {
  const n = bottom - top + 1;
  const fill = new Float32Array(w);
  for (let y = top; y <= bottom; y++) for (let x = 0; x < w; x++) fill[x] += on[y * w + x] / n;
  let left = 0, right = -1;
  for (let x = 0; x < w;) {
    if (fill[x] < 0.5) { x++; continue; }
    const start = x;
    let last = x;
    for (let gap = 0; x < w && gap <= 2; x++) { if (fill[x] >= 0.5) { last = x; gap = 0; } else gap++; }
    if (last - start > right - left) { left = start; right = last; }
    x = last + 1;
  }
  const width = right - left + 1;
  let filled = 0;
  for (let x = left; x <= right; x++) filled += fill[x];
  const before = left >= 4 ? Math.max(fill[left - 4], fill[left - 3], fill[left - 2]) : 1;
  const card = n >= 3 && width >= 0.35 * w && n <= 0.35 * width && filled / width >= 0.8 && before <= 0.15;
  return { top, bottom, left, right, card };
}

const median = (v: number[]) => [...v].sort((a, b) => a - b)[v.length >> 1];

/** A 16x16 grey thumbnail of a part of the capture: tells whether an element moved or changed between two captures. */
export function signature(img: Pixels, r: Rect, n = 16): Uint8Array {
  const { data, width, channels: c } = img;
  const out = new Uint8Array(n * n);
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const x0 = r.x + Math.floor((i * r.w) / n), x1 = Math.max(x0 + 1, r.x + Math.floor(((i + 1) * r.w) / n));
      const y0 = r.y + Math.floor((j * r.h) / n), y1 = Math.max(y0 + 1, r.y + Math.floor(((j + 1) * r.h) / n));
      let sum = 0, k = 0;
      for (let y = y0; y < y1; y++) for (let x = x0, p = (y * width + x0) * c; x < x1; x++, p += c) { sum += data[p] + data[p + 1] + data[p + 2]; k++; }
      out[j * n + i] = k ? Math.round(sum / (3 * k)) : 0;
    }
  }
  return out;
}

/** Mean grey difference (0 to 255) between two signatures; Infinity when they cannot be compared. */
export function signatureDiff(a: Uint8Array | undefined, b: Uint8Array | undefined): number {
  if (!a || !b || a.length !== b.length) return Infinity;
  let d = 0;
  for (let i = 0; i < a.length; i++) d += Math.abs(a[i] - b[i]);
  return d / a.length;
}
