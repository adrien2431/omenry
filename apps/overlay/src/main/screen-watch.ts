// Watches the game for the panels it cannot copy and writes over them. Each Scanner says where to look, how to spot
// its panel, how to read the text the OCR finds there, and what to draw. The watcher does the rest for all of them:
// a small capture a few times a second, the OCR only once a panel holds still and shows something new, the marks
// hidden while it moves and gone when it closes.
import { signature, signatureDiff, type OcrLine, type Pixels, type Rect } from '@omenry/engine';
import type { Mark } from '../shared/types.ts';

/** How a scanner spots its panel. */
export type Spot =
  /** By its look, on every small capture: the panel's box in capture pixels, or undefined. Cheap; for a panel with a
   *  look nothing else has (a stack of parchment rows). */
  | { pixels(img: Pixels): Rect | undefined }
  /** By its title: a quick OCR (SEARCH_WIDTH) of the part of the area where the title can be (`at`, fractions of the
   *  area; all of it when unset), once the screen holds still, at most every SEARCH_MS. `panel` places the panel
   *  around the title line (both in pixels of the area, physical). For a panel whose look is not distinctive but
   *  whose title is. */
  | { title: RegExp; at?: Rect; panel(title: OcrLine): Rect };

export interface Scanner<T = unknown> {
  /** Names its marks, its log lines and its capture file. */
  id: string;
  /** Turned on in the settings. */
  enabled(): boolean;
  /** Where it looks: a part of the game window, in fractions of its size. */
  area: Rect;
  /** The game draws the panel docked to the left edge, sized by the window's height: on a window wider than 16:9 the
   *  area is a part of the 16:9 frame at the left edge, so the panel spans as many capture pixels as on 16:9. */
  dock?: 'left';
  spot: Spot;
  /** How much larger the OCR reads the panel: text next to icons reads better larger. 1 when unset. */
  ocrScale?: number;
  /** What the panel says, from its OCR lines (boxes in window DIP); undefined when it is not the panel after all. */
  read(lines: OcrLine[]): T | undefined | Promise<T | undefined>;
  /** What to write over the game for it. Asked again on `refresh` (a setting, the language or the item changed). */
  marks(value: T): Mark[];
  /** One line for the log. A reading described like the one before is not logged again. */
  describe(value: T): string;
}

export interface ScreenWatchDeps {
  /** The game window in physical screen pixels, and physical pixels per window DIP; undefined when there is none. */
  game(): { rect: Rect; k: number } | undefined;
  /** A region (physical pixels) scaled down to `width` pixels wide. */
  grab(r: Rect, width: number): Promise<Pixels>;
  /** The text of a region (physical pixels), read `scale` times its size, line boxes in region pixels. `keep`: the
   *  capture of a panel read is kept to see what was read; a search's is not. */
  ocr(r: Rect, opts: { id: string; scale: number; keep: boolean }): Promise<OcrLine[]>;
  /** Draws the marks of a scanner, replacing its previous ones; none clears them. */
  draw(id: string, marks: Mark[]): void;
  log(...parts: unknown[]): void;
}

/** Capture width for the whole game window (200 for half of it), whatever its resolution: the game's UI scales with
 *  the window, so a panel spans as many capture pixels on every screen (see Scanner.dock for wider windows). Enough
 *  to see its rows, cheap to scan. */
const PROBE_WIDTH = 400;
/** Mean grey change (0-255) of a panel between two captures: above MOVING it is still moving (opening, scrolling); at
 *  or under SAME it shows what was read last (a hovered row or the game behind change it a little). */
const MOVING = 8, SAME = 5;
const FAST_MS = 300, SLOW_MS = 600, ERROR_MS = 5000;
/** A shown panel that changed a little is read again at most this often (a hovered row, a glow). */
const REREAD_MS = 1500;
/** Title search: titles are large, so the area is read as if the window were SEARCH_WIDTH pixels wide (half size at
 *  4K, its own size at 1080p), at most every SEARCH_MS. */
const SEARCH_WIDTH = 1920, SEARCH_MS = 2000;

/** What the watcher knows of one scanner's panel. */
interface Track {
  scanner: Scanner<any>;
  /** Title spot: where the panel is, in area pixels (physical); unset while it is looked for. */
  panel?: Rect;
  /** Signature of the panel (or of the area, while a title is looked for) on the last capture, and when last read. */
  last?: Uint8Array;
  read?: Uint8Array;
  readAt?: number;
  /** What is shown for it. */
  value?: unknown;
  said?: string;
}

export class ScreenWatcher {
  private tracks: Track[];
  private timer?: NodeJS.Timeout;
  private running = false;
  /** A step is on its way: the next one is scheduled when it ends, never beside it. */
  private busy = false;
  /** Bumped when what is shown is forgotten or watching stops: a step on its way then draws nothing. */
  private epoch = 0;
  private errors = 0;

  constructor(private deps: ScreenWatchDeps, scanners: Scanner<any>[], private now = () => Date.now()) {
    this.tracks = scanners.map((scanner) => ({ scanner }));
  }

  /** Watches while `active` (the game has focus) and a scanner is on; forgets what scanners turned off showed. What
   *  is shown stays when watching pauses: the panel is still there when the game gets the focus back. */
  update(active: boolean) {
    for (const t of this.tracks) if (!t.scanner.enabled()) this.forget(t);
    const on = active && this.tracks.some((t) => t.scanner.enabled());
    if (on && !this.running) { this.running = true; if (!this.busy) this.schedule(0); }
    if (!on && this.running) { this.running = false; this.epoch++; clearTimeout(this.timer); this.timer = undefined; }
  }

  /** Forgets every panel and clears their marks (the game window closed). */
  forgetAll() {
    this.epoch++;
    for (const t of this.tracks) this.forget(t);
  }

  /** Draws again what is shown (a setting or the language changed). */
  refresh() {
    for (const t of this.tracks) if (t.value !== undefined) this.deps.draw(t.scanner.id, t.scanner.marks(t.value));
  }

  /** Reads again what is shown, now (what it is read against changed: the copied item). */
  reread() {
    for (const t of this.tracks) t.read = t.readAt = undefined;
  }

  /** One look for every scanner on; returns when to look again. */
  async step(): Promise<number> {
    const game = this.deps.game();
    if (!game) { this.forgetAll(); return SLOW_MS; }
    const epoch = this.epoch;
    let seen = false;
    for (const t of this.tracks) if (t.scanner.enabled() && (await this.look(t, game, epoch))) seen = true;
    return seen ? FAST_MS : SLOW_MS;
  }

  /** Looks for one scanner's panel; returns whether it is on screen. */
  private async look(t: Track, game: { rect: Rect; k: number }, epoch: number): Promise<boolean> {
    const s = t.scanner;
    const frame = s.dock === 'left' ? { ...game.rect, w: Math.min(game.rect.w, Math.round((game.rect.h * 16) / 9)) } : game.rect;
    const area = within(s.area, frame);
    const img = await this.deps.grab(area, Math.round(PROBE_WIDTH * s.area.w));
    const k = area.w / img.width; // physical pixels per capture pixel
    let box: Rect | undefined; // the panel, capture pixels
    if ('pixels' in s.spot) {
      box = s.spot.pixels(img);
      if (!box) { this.forget(t); return false; }
    } else {
      box = t.panel ? scaled(t.panel, 1 / k, img) : { x: 0, y: 0, w: img.width, h: img.height };
    }
    const sig = signature(img, box);
    const moving = signatureDiff(t.last, sig) > MOVING;
    t.last = sig;
    if (moving) {
      // Read again once it holds still, even if it then looks as it did when last read: its marks were hidden.
      if (t.value !== undefined) t.read = undefined;
      this.hide(t);
      return !!t.panel || 'pixels' in s.spot;
    }
    if (signatureDiff(t.read, sig) <= SAME) return t.value !== undefined || !!t.panel;
    const now = this.now();
    if ('title' in s.spot && !t.panel) {
      // Looking for the title: an OCR of the whole area, not too often.
      if (t.readAt !== undefined && now - t.readAt < SEARCH_MS) return false;
      t.read = sig; t.readAt = now;
      const at = s.spot.at ? within(s.spot.at, area) : area;
      const scale = Math.min(1, SEARCH_WIDTH / game.rect.w);
      const found = (await this.deps.ocr(at, { id: s.id, scale, keep: false })).find((l) => (s.spot as { title: RegExp }).title.test(l.text));
      if (!found || epoch !== this.epoch) return false;
      t.panel = clip(s.spot.panel({ ...found, x: found.x + at.x - area.x, y: found.y + at.y - area.y }), area.w, area.h);
      box = scaled(t.panel, 1 / k, img);
      t.last = t.read = signature(img, box);
    } else {
      if (t.value !== undefined && t.readAt !== undefined && now - t.readAt < REREAD_MS) return true;
      t.read = sig; t.readAt = now;
    }
    // The panel in physical pixels, with a little margin: the OCR misses text touching the edge.
    const x0 = Math.max(0, box.x - 2), y0 = Math.max(0, box.y - 2);
    const x1 = Math.min(img.width, box.x + box.w + 2), y1 = Math.min(img.height, box.y + box.h + 2);
    const r: Rect = { x: area.x + x0 * k, y: area.y + y0 * k, w: (x1 - x0) * k, h: (y1 - y0) * k };
    const started = this.now();
    const lines = await this.deps.ocr(r, { id: s.id, scale: s.ocrScale ?? 1, keep: true });
    const inWindow = lines.map((l): OcrLine => ({
      text: l.text, x: (r.x + l.x - game.rect.x) / game.k, y: (r.y + l.y - game.rect.y) / game.k, w: l.w / game.k, h: l.h / game.k,
      ends: l.ends?.map((e) => e / game.k),
    }));
    const value = await s.read(inWindow);
    // Watching stopped, the game closed or the scanner was turned off while it read: nothing to draw any more.
    if (epoch !== this.epoch || !s.enabled()) return false;
    if (value === undefined) {
      // A panel found by its title and no longer readable has closed: look for the title again.
      if (t.panel) { t.panel = undefined; t.last = t.read = undefined; }
      this.hide(t);
      return false;
    }
    t.value = value;
    this.deps.draw(s.id, s.marks(value));
    const said = s.describe(value);
    if (said !== t.said) { t.said = said; this.deps.log(s.id, said, `ocr ${this.now() - started} ms`); }
    return true;
  }

  private hide(t: Track) {
    if (t.value === undefined) return;
    t.value = undefined;
    this.deps.draw(t.scanner.id, []);
  }

  private forget(t: Track) {
    t.panel = t.last = t.read = t.readAt = t.said = undefined;
    this.hide(t);
  }

  private schedule(ms: number) {
    clearTimeout(this.timer);
    if (this.running) this.timer = setTimeout(() => void this.tick(), ms);
  }

  private async tick() {
    this.busy = true;
    let next = SLOW_MS;
    try {
      next = await this.step();
      this.errors = 0;
    } catch (err) {
      // The helper restarts on the next call; say it once, not every tick.
      if (this.errors++ === 0) this.deps.log('screen watch', String((err as Error).message ?? err));
      next = ERROR_MS;
    }
    this.busy = false;
    this.schedule(next);
  }
}

/** A part of a rectangle given in fractions of its size, in whole pixels. */
function within(f: Rect, r: Rect): Rect {
  return { x: Math.round(r.x + f.x * r.w), y: Math.round(r.y + f.y * r.h), w: Math.round(f.w * r.w), h: Math.round(f.h * r.h) };
}

/** A rectangle kept inside (0, 0, w, h). */
function clip(r: Rect, w: number, h: number): Rect {
  const x = Math.max(0, r.x), y = Math.max(0, r.y);
  return { x, y, w: Math.max(1, Math.min(w, r.x + r.w) - x), h: Math.max(1, Math.min(h, r.y + r.h) - y) };
}

/** A rectangle times `f`, in whole pixels inside the capture. */
function scaled(r: Rect, f: number, img: Pixels): Rect {
  return clip({ x: Math.floor(r.x * f), y: Math.floor(r.y * f), w: Math.ceil(r.w * f), h: Math.ceil(r.h * f) }, img.width, img.height);
}
