// Screen reading, for the one panel the game cannot copy: the Runeshape Combinations of a Runic Remnant. Only on the
// player's key press, only the game window, read with the OCR built into Windows (no install, nothing sent anywhere).
import { desktopCapturer, screen } from 'electron';
import { execFile } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { resolve as fullPath } from 'node:path';
import type { OcrLine } from '@omenry/engine';
import SCRIPT from './ocr.ps1';

/** The text of an image file, line by line, boxes in image pixels. */
export function ocrImage(file: string): Promise<{ lang: string; lines: OcrLine[] }> {
  // StorageFile wants a full path with backslashes.
  const script = `$Path = '${fullPath(file).replace(/'/g, "''")}'\n${SCRIPT}`;
  // -EncodedCommand: the script travels in the command line (the app's files sit in an asar archive PowerShell cannot read).
  const encoded = Buffer.from(script, 'utf16le').toString('base64');
  return new Promise((resolve, reject) => {
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded],
      { windowsHide: true, timeout: 15_000, maxBuffer: 4 << 20 }, (err, stdout, stderr) => {
        if (err) { reject(new Error(`OCR failed: ${psError(String(stderr)) || err.message}`)); return; }
        try {
          const j = JSON.parse(stdout) as { lang: string; lines: (OcrLine | null)[] };
          resolve({ lang: j.lang, lines: (j.lines ?? []).filter((l): l is OcrLine => !!l?.text) });
        } catch { reject(new Error('OCR failed: unreadable answer.')); }
      });
  });
}

/** The message of a PowerShell error, which -EncodedCommand writes as CLIXML. */
function psError(stderr: string) {
  const parts = [...stderr.matchAll(/<S S="Error">([^<]*)<\/S>/g)].map((m) => m[1].replace(/_x000D__x000A_/g, ' ').replace(/&apos;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&'));
  return (parts.length ? parts.join('') : stderr).replace(/\s+/g, ' ').trim().slice(0, 200);
}

/** Captures the left `part` of the game window (where the game opens its panels) to `file`, and returns how to map
 *  image pixels back to window coordinates: window x = image x / k. `bounds` is the game window, in DIP. */
export async function captureWindow(bounds: Electron.Rectangle, file: string, part = 0.6): Promise<{ k: number }> {
  const display = screen.getDisplayMatching(bounds);
  const sf = display.scaleFactor;
  const thumbnailSize = { width: Math.round(display.size.width * sf), height: Math.round(display.size.height * sf) };
  const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize });
  const src = sources.find((s) => s.display_id === String(display.id)) ?? sources[0];
  if (!src || src.thumbnail.isEmpty()) throw new Error('Screen capture failed.');
  const img = src.thumbnail;
  const size = img.getSize();
  const k = size.width / display.bounds.width; // image pixels per DIP
  const x = Math.max(0, Math.round((bounds.x - display.bounds.x) * k)), y = Math.max(0, Math.round((bounds.y - display.bounds.y) * k));
  const rect = { x, y, width: Math.min(size.width - x, Math.round(bounds.width * k * part)), height: Math.min(size.height - y, Math.round(bounds.height * k)) };
  writeFileSync(file, img.crop(rect).toPNG());
  return { k };
}
