// The stack count the game draws in the corner of a stash slot. A digit has the same pixels everywhere (white, ringed
// with black, over whatever the icon is), so it is compared pixel by pixel with its shape: no OCR and no guess. A
// count next to anything unexplained is refused rather than read in part. From 10,000 the game writes "18.2K".
import type { Pixels } from './screen.ts';

/** The digits at a game window 1440 px high, taken from the game. @ white, . black, + in between (not compared),
 *  space: not part of the digit. Row 3, column 2 is where the digit's own box starts (line and pen position). */
const SHAPES = `
#K
 .....  ....
 .@@@.  .+@@+
 .@@@.  .@@@.
 .@@@. .+@@..
 .@@@...@@..
 .@@@..@@..
 .@@@.@@..
 .@@@@@..
 .@@@@@+.
 .@@@@@@..
 .@@@+@@@.
 .@@@.@@@@.
 .@@@..@@@+.
 .@@@...@@@..
 .@@@. .+@@@.
 .@@@.  .@@@@+
 .....   ....

#.













 ....
 .@@+.
 .@@@.
  ...

#0


     .....
    .@@@@@.
   .@@@@@@@.
  .@@+...@@@.
 .+@@.  .+@@.
 .@@+.   .@@+.
 .@@.    .@@@.
 .@@.    .@@@.
 .@@+    .@@@.
 .@@+.   .@@+.
 .@@@.   .@@.
 .+@@+. .+@@.
  .@@@..+@@.
   .@@@@@@.
    .+++..



#1


    ...
  ..+@@.
  +@@@@.
  +@+@@.
  ...@@.
    .@@.
    .@@.
    .@@.
    .@@.
    .@@.
    .@@.
    .@@.
    .@@.
    .@@+
    ....



#2


  ......
 .+@@@@@.
 .@@++@@@.
 .@@...@@+.
 ...  .@@@.
      .@@+.
     .+@@.
     .@@+.
    .+@@.
    .@@.
   .@@.
  .@@.....
 .@@@@@@@@.
 .@@@@@@@@.
 .........



#3


   ......
  .+@@@@@.
  +@@++@@@.
  +@@..+@@.
  ... ..@@.
      .@@@.
     .@@@..
     +@@@+.
     ..@@@+.
       .@@@.
       .@@@.
       .@@@.
      .+@@+.
    ...@@@.
  ..+@@@@.
  +@@@@..
  .....

#4


        ...
       .@@+
      .@@@+
     .+@@@+
     .@@@@+
    .+@.@@+
    .@@.@@+
   .@@..@@+
   .@@..@@+
  .@@...@@+..
  .@@@@@@@@@@.
  +@@@@@@@@@+.
  ......@@+..
       .@@+
       .@@+
       .@@+
        ...

#5


  ........
  +@@@@@@+
  +@@@@@@.
 .+@.....
 .@@.
 .@@....
 .@@@@@+.
  ..+@@@@.
    ..@@@+.
      .@@@.
      .@@@.
      .@@@.
     .+@@.
   ...@@@.
  .+@@@@.
  @@@@+.
  .....

#6
      .....
     .@@@@+.
    .@@@@@@+
   .@@@....+
  .@@@.
  .@@+.
  +@@......
 .+@@@@@@@+.
 .@@@+..@@@+.
 .@@@.  .@@@.
 .@@@.  .@@@.
 .@@@.  .+@@.
 .+@@.  .@@@.
  .@@@. .@@+.
  .+@@+.+@@.
   .@@@@@@.
    ..++..



#7


  .........
  +@@@@@@@@.
  .@@@@@@@@.
   .++++@@+.
      ..@@.
      .@@+.
      .@@.
     .+@@.
     .@@.
    .+@@.
    .@@.
    .@@.
   .@@+.
   .@@.
  .@@@.
  .@@.
   ..

#8
    .....
   .+@@@@.
  .+@@@@@@.
  .@@...@@@.
  +@@. .+@@.
  +@@+..+@+.
  .@@@+.@@.
  ..@@@@+.
   .+@@@@..
  .+@@@@@@+.
  .@@..+@@@.
 .@@+. .+@@+
 .@@.   .@@+
 .@@+. ..@@.
 .+@@+..@@@.
  .+@@@@@@.
   ..+++..



#9


    ......
   .+@@@@+.
  .+@@+@@@+.
  .@@...@@@.
 .@@@. .+@@+
 .@@@.  .@@+.
 .@@@.  .@@@.
 .@@@.  .@@@.
 .+@@+...@@@.
  .@@@@@@@@@.
   .+@@+.@@+.
    ....+@@.
       .@@@.
  .....+@@+.
  @@@+@@@@.
  .@@@@@+.
   ......
`;

interface Dot { x: number; y: number }
const GLYPHS = SHAPES.trim().split(/^#/m).filter(Boolean).map((block) => {
  const [glyph, ...rows] = block.split('\n');
  const dots = (c: string): Dot[] => rows.flatMap((r, y) => [...r].flatMap((v, x) => (v === c ? [{ x: x - 2, y: y - 3 }] : [])));
  const ink = dots('@'), ring = dots('.');
  return { glyph, ink, ring, right: Math.max(...ink.map((d) => d.x)) };
});
const DIGITS = GLYPHS.filter((g) => /\d/.test(g.glyph));

/** White of the text (every channel at least this), black of its ring (every channel at most). */
const WHITE = 200, BLACK = 45;
/** Part of a digit's pixels that must be there. The ring gives way where the next digit overlaps it. */
const INK = 0.97, RING = 0.8;
/** Part of a shape's white that, without being a digit, is too much to call the count finished. */
const SUSPECT = 0.85;
/** Where the count starts from the slot's top left corner, and how far apart digits are (their kerning varies). */
export const FIRST = { x: [4, 11], y: [5, 9] }, GAP = [0, 5];
/** What a count can look like. The game cuts thousands to one decimal: "18.2K" is 18,150 to 18,250 or so. */
const COUNT = /^([1-9]\d{0,4})$|^([1-9]\d{0,2}(?:\.\d)?)K$/;

/** Part of a shape's dots an image matches at a place; 0 as soon as it cannot reach `least`. */
function matcher(img: Pixels) {
  const { data, width, height, channels } = img;
  return (dots: Dot[], x0: number, y0: number, white: boolean, least: number) => {
    let n = 0, left = dots.length;
    const need = least * left;
    for (const d of dots) {
      if (n + left-- < need) return 0;
      const px = x0 + d.x, py = y0 + d.y;
      if (px < 0 || py < 0 || px >= width || py >= height) continue;
      const i = (py * width + px) * channels, a = data[i], b = data[i + 1], c = data[i + 2];
      if (white ? Math.min(a, b, c) >= WHITE : Math.max(a, b, c) <= BLACK) n++;
    }
    return n / dots.length;
  };
}

/** Every place of an image that shows a digit, row by row: where a stack may be. */
export function digitSpots(img: Pixels): Dot[] {
  const share = matcher(img), out: Dot[] = [];
  for (let y = 0; y < img.height; y++) for (let x = 0; x < img.width; x++) {
    if (DIGITS.some((s) => share(s.ink, x, y, true, INK) >= INK && share(s.ring, x, y, false, RING) >= RING)) out.push({ x, y });
  }
  return out;
}

/** Reads the count of the slot whose inner top left corner is at (x, y). about: the game itself only wrote it rounded.
 *  Undefined when there is none, or when it is not certain. */
export function readCount(img: Pixels, x: number, y: number): { count: number; about?: true } | undefined {
  const share = matcher(img);
  /** The one glyph in a window of positions; 'none', or 'unsure' when it could be two or is only nearly there. */
  const find = (x0: number, x1: number, y0: number, y1: number) => {
    const hits: { glyph: string; x: number; y: number; right: number }[] = [];
    let near = 0;
    for (let py = y0; py <= y1; py++) for (let px = x0; px <= x1; px++) for (const s of GLYPHS) {
      const ink = share(s.ink, px, py, true, SUSPECT);
      if (ink < SUSPECT) continue;
      const ring = share(s.ring, px, py, false, RING);
      if (ink >= INK && ring >= RING) hits.push({ glyph: s.glyph, x: px, y: py, right: px + s.right });
      else if (ring >= RING) near++;
    }
    if (!hits.length) return near ? 'unsure' : 'none';
    return hits.every((h) => h.glyph === hits[0].glyph) ? hits[0] : 'unsure';
  };
  let at = find(x + FIRST.x[0], x + FIRST.x[1], y + FIRST.y[0], y + FIRST.y[1]);
  let text = '';
  while (typeof at === 'object') {
    text += at.glyph;
    at = find(at.right + GAP[0], at.right + GAP[1], at.y, at.y);
  }
  const [, whole, thousands] = (at === 'none' && COUNT.exec(text)) || [];
  return whole ? { count: Number(whole) } : thousands ? { count: Math.round(Number(thousands) * 1000), about: true } : undefined;
}
