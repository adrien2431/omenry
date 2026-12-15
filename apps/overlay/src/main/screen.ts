// Screen reading, for the panels the game cannot copy (screen-watch.ts). A PowerShell helper (screen.ps1) runs for the
// life of the app: small GDI captures to spot a panel, the Windows OCR to read it. Nothing is installed and nothing
// leaves the PC. Coordinates are physical screen pixels.
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { resolve as fullPath } from 'node:path';
import type { OcrLine, Pixels, Rect } from '@omenry/engine';
import SCRIPT from './screen.ps1';

const TIMEOUT_MS = 15_000;

export class ScreenReader {
  private proc?: ChildProcessWithoutNullStreams;
  private nextId = 0;
  private waiting = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void; timer: NodeJS.Timeout }>();

  constructor(private log: (...parts: unknown[]) => void) {}

  /** A region scaled down to `width` pixels wide (height kept in proportion). */
  async grab(r: Rect, width: number): Promise<Pixels> {
    const height = Math.max(1, Math.round((r.h * width) / r.w));
    const { data } = await this.call<{ data: string }>({ op: 'grab', ...whole(r), ow: width, oh: height });
    return { data: Buffer.from(data, 'base64'), width, height, channels: 3 };
  }

  /** The text of a region, line boxes relative to it. The capture is kept in `file`; the OCR reads it `scale` times
   *  larger (text against icons reads better larger). */
  async ocr(r: Rect, { file, scale = 1 }: { file: string; scale?: number }): Promise<OcrLine[]> {
    return (await this.call<{ lines: OcrLine[] }>({ op: 'ocr', ...whole(r), file: fullPath(file), scale })).lines ?? [];
  }

  /** The text of a saved image, line boxes in its pixels. */
  async ocrFile(file: string, scale = 1): Promise<OcrLine[]> {
    return (await this.call<{ lines: OcrLine[] }>({ op: 'ocrFile', file: fullPath(file), scale })).lines ?? [];
  }

  stop() {
    this.proc?.kill();
    this.proc = undefined;
  }

  private call<T>(msg: Record<string, unknown>): Promise<T> {
    const proc = this.proc ?? this.start();
    const id = ++this.nextId;
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => { this.waiting.delete(id); reject(new Error('Screen reader timed out.')); this.stop(); }, TIMEOUT_MS);
      this.waiting.set(id, { resolve, reject, timer });
      proc.stdin.write(`${JSON.stringify({ ...msg, id })}\n`);
    });
  }

  private start() {
    // -EncodedCommand: the script travels in the command line (the app's files sit in an asar archive PowerShell cannot
    // read), and stdin stays free for the requests.
    const encoded = Buffer.from(SCRIPT, 'utf16le').toString('base64');
    const proc = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded], { windowsHide: true });
    this.proc = proc;
    // This helper's own lines: a killed one's last output never mixes with its successor's.
    let out = '';
    proc.stdout.setEncoding('utf8');
    proc.stdout.on('data', (chunk: string) => {
      if (this.proc !== proc) return;
      out += chunk;
      for (let nl = out.indexOf('\n'); nl >= 0; nl = out.indexOf('\n')) {
        const line = out.slice(0, nl).trim();
        out = out.slice(nl + 1);
        if (line) this.answer(line);
      }
    });
    let err = '';
    proc.stderr.setEncoding('utf8');
    proc.stderr.on('data', (chunk: string) => { err = (err + chunk).slice(-2000); });
    proc.on('exit', (code) => {
      if (this.proc === proc) this.proc = undefined;
      if (code) this.log('screen reader exited', code, psError(err));
      for (const [id, w] of this.waiting) { clearTimeout(w.timer); w.reject(new Error('Screen reader stopped.')); this.waiting.delete(id); }
    });
    proc.on('error', (e) => this.log('screen reader', String(e)));
    return proc;
  }

  private answer(line: string) {
    let a: { id?: number; ok?: boolean; error?: string };
    try { a = JSON.parse(line); } catch { this.log('screen reader said', line.slice(0, 200)); return; }
    const w = a.id !== undefined ? this.waiting.get(a.id) : undefined;
    if (!w) return;
    this.waiting.delete(a.id!);
    clearTimeout(w.timer);
    if (a.ok) w.resolve(a); else w.reject(new Error(a.error || 'Screen reader failed.'));
  }
}

const whole = (r: Rect) => ({ x: Math.round(r.x), y: Math.round(r.y), w: Math.max(1, Math.round(r.w)), h: Math.max(1, Math.round(r.h)) });

/** The message of a PowerShell error, which -EncodedCommand writes as CLIXML. */
function psError(stderr: string) {
  const parts = [...stderr.matchAll(/<S S="Error">([^<]*)<\/S>/g)].map((m) => m[1].replace(/_x000D__x000A_/g, ' ').replace(/&apos;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&'));
  return (parts.length ? parts.join('') : stderr).replace(/\s+/g, ' ').trim().slice(0, 300);
}
