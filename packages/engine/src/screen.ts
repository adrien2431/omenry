// Reading the game's screen, for the panels it cannot copy: the pure part. A watcher in the overlay takes small captures
// of the game, a finder here spots an element on them (findCardStack), a signature tells when it holds still, and the
// Windows OCR reads it. Nothing here touches the screen: it works on pixels and text the overlay hands in.

/** A small capture: rows of pixels, 3 or 4 bytes each, blue first (as Windows GDI gives them) unless `rgb`. */
export interface Pixels { data: Uint8Array; width: number; height: number; channels: 3 | 4; rgb?: boolean }
export interface Rect { x: number; y: number; w: number; h: number }
/** One line read by the OCR, its box in the pixels of what was read. */
export interface OcrLine {
  text: string; x: number; y: number; w: number; h: number;
  /** Where each word of the text ends, from the line's left (the OCR's own boxes); unset when not known. */
  ends?: number[];
}

/** Whether a pixel belongs to what a finder looks for, from its red, green and blue. */
export type ColorTest = (r: number, g: number, b: number) => boolean;

/** A horizontal band of matching rows, and the columns it fills. */
interface Band { top: number; bottom: number; left: number; right: number; card: boolean }

/** A stack of cards on a small capture (about 200 px wide): the rows of a game panel, such as the rewards of the
 *  Runeshape Combinations. A card is a wide, flat rectangle mostly of the colour `lit`, with a straight left edge
 *  against a darker frame; the cards of one panel share that edge, however many there are (one or ten). Icons on a
 *  card may be of any colour (a highlighted rune is purple): the edge is where the brightness drops, not the colour.
 *  The game world makes patches of any colour too, never with such an edge. Returns the box around the stack (from
 *  the left of the capture, so an OCR also sees what sits left of the cards) and how many cards it holds, or
 *  undefined. */
export function findCardStack(img: Pixels, lit: ColorTest): (Rect & { cards: number }) | undefined {
  const { data, width: w, height: h, channels: c } = img;
  const [ri, bi] = img.rgb ? [0, 2] : [2, 0];
  const luma = new Uint8Array(w * h);
  for (let p = 0, i = 0; p < w * h; p++, i += c) luma[p] = (data[i + ri] * 77 + data[i + 1] * 150 + data[i + bi] * 29) >> 8;
  // A game set darker (brightness, gamma, HDR) is brought back to the usual exposure before the colours are judged:
  // its brightest pixels as bright as usual, never more than 1.5 times.
  const gain = Math.min(1.5, Math.max(1, EXPOSURE / Math.max(1, percentile(luma, 0.995))));
  const at = (v: number) => Math.min(255, v * gain);
  const on = new Uint8Array(w * h);
  for (let p = 0, i = 0; p < w * h; p++, i += c) on[p] = lit(at(data[i + ri]), at(data[i + 1]), at(data[i + bi])) ? 1 : 0;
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
    if (y - top >= 2) bands.push(...bandOrCards(on, luma, w, top, y - 1));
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

/** A band, or the cards it holds: on a panel drawn bright, the gaps between cards and the page around them are of the
 *  cards' colour, so the cards run together into one band too tall to be a card. The gaps stay clearly darker than
 *  the cards (under 0.66 of the brightest row, a row of runes over 0.75): the band is cut there, and its parts kept
 *  when one of them is a card. */
function bandOrCards(on: Uint8Array, luma: Uint8Array, w: number, top: number, bottom: number): Band[] {
  const whole = band(on, luma, w, top, bottom);
  if (whole.card || whole.right < whole.left) return [whole];
  const mean: number[] = [];
  for (let y = top; y <= bottom; y++) {
    let t = 0;
    for (let x = whole.left; x <= whole.right; x++) t += luma[y * w + x];
    mean.push(t / (whole.right - whole.left + 1));
  }
  const lit = 0.7 * Math.max(...mean);
  const parts: Band[] = [];
  for (let y = top; y <= bottom;) {
    if (mean[y - top] < lit) { y++; continue; }
    const start = y;
    while (y <= bottom && mean[y - top] >= lit) y++;
    if (y - start >= 2 && y - start < bottom - top + 1) parts.push(band(on, luma, w, start, y - 1));
  }
  return parts.some((b) => b.card) ? parts : [whole];
}

/** The columns a band of rows fills (more than half its rows matching, small gaps bridged), and whether it is a card:
 *  wide, flat, filled, its left edge against something darker. */
function band(on: Uint8Array, luma: Uint8Array, w: number, top: number, bottom: number): Band {
  const n = bottom - top + 1;
  const fill = new Float32Array(w);
  const light = new Float32Array(w); // mean brightness of each column over the band
  for (let y = top; y <= bottom; y++) for (let x = 0; x < w; x++) { fill[x] += on[y * w + x] / n; light[x] += luma[y * w + x] / n; }
  let left = 0, right = -1;
  for (let x = 0; x < w;) {
    if (fill[x] < 0.5) { x++; continue; }
    const start = x;
    let last = x;
    for (let gap = 0; x < w && gap <= 2; x++) { if (fill[x] >= 0.5) { last = x; gap = 0; } else gap++; }
    if (last - start > right - left) { left = start; right = last; }
    x = last + 1;
  }
  if (right < left) return { top, bottom, left, right, card: false };
  // The card's brightness, from its middle half (clear of icons at either end).
  const q = (right - left) >> 2;
  let bright = 0;
  for (let x = left + q; x <= right - q; x++) bright += light[x] / (right - left - 2 * q + 1);
  // An icon at the start of the card can be off colour: the card reaches left over it while the columns stay about
  // as bright as the card, up to an icon's width.
  const start = left, icon = Math.round(0.06 * w);
  while (left > 0 && start - left < icon && light[left - 1] >= 0.65 * bright) left--;
  const width = right - left + 1;
  let filled = 0;
  for (let x = left; x <= right; x++) filled += fill[x];
  // Left of the edge: the panel's frame, darker than the card and not of its colour.
  const before = left >= 4 ? [left - 4, left - 3, left - 2] : [];
  const edge = before.length > 0 && before.every((x) => fill[x] <= 0.15 && light[x] <= 0.6 * bright);
  const card = n >= 3 && width >= 0.3 * w && n <= 0.35 * width && filled / width >= 0.75 && edge;
  return { top, bottom, left, right, card };
}

const median = (v: number[]) => [...v].sort((a, b) => a - b)[v.length >> 1];

/** The brightness of the brightest pixels (99.5th percentile) of a capture at the game's usual settings. */
const EXPOSURE = 195;

/** The value under which a share `q` of the values fall. */
function percentile(v: Uint8Array, q: number): number {
  const count = new Uint32Array(256);
  for (const x of v) count[x]++;
  let seen = 0;
  for (let x = 0; x < 256; x++) if ((seen += count[x]) >= q * v.length) return x;
  return 255;
}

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
