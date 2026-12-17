// AI coach plumbing: the local bridge the coach's MCP server (mcp.ts) calls, its config file, and the text the tools
// answer with. The tools themselves run in main.ts, where the trade client, the item and the engine are.
import { createServer, type Server } from 'node:http';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { PriceCheckResult } from '../shared/trade-types.ts';

export interface Bridge { url: string; token: string; close(): void }

/** HTTP on 127.0.0.1 only, a random port and a random token: only the MCP server started for this app gets in. */
export function startBridge(run: (name: string, args: Record<string, unknown>) => Promise<string>): Promise<Bridge> {
  const token = randomUUID();
  const server: Server = createServer((req, res) => {
    const answer = (code: number, body: unknown) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };
    if (req.method !== 'POST' || req.headers['x-omenry-token'] !== token) { answer(403, { error: 'forbidden' }); return; }
    let body = '';
    req.setEncoding('utf8');
    req.on('data', (d) => { body += d; if (body.length > 1e6) req.destroy(); });
    req.on('end', () => {
      let m: { name?: string; args?: Record<string, unknown> };
      try { m = JSON.parse(body); } catch { answer(400, { error: 'bad request' }); return; }
      run(String(m.name), m.args ?? {}).then((text) => answer(200, { text }), (e) => answer(200, { error: (e as Error).message ?? String(e) }));
    });
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const a = server.address();
      const port = typeof a === 'object' && a ? a.port : 0;
      resolve({ url: `http://127.0.0.1:${port}/tool`, token, close: () => server.close() });
    });
  });
}

/** The --mcp-config file for one coach turn: the omenry server, run by this Electron as Node. */
export function mcpConfigFile(workDir: string, bridge: Bridge, script: string): string {
  mkdirSync(workDir, { recursive: true });
  const file = join(workDir, 'mcp-omenry.json');
  writeFileSync(file, JSON.stringify({
    mcpServers: {
      omenry: { type: 'stdio', command: process.execPath, args: [script], env: { ELECTRON_RUN_AS_NODE: '1', OMENRY_BRIDGE: bridge.url, OMENRY_TOKEN: bridge.token } },
    },
  }));
  return file;
}

/** mcp.js beside main.js; in the installed app, the copy unpacked from the archive (plain Node cannot read app.asar). */
export function mcpScript(dist: string): string {
  const f = join(dist, 'mcp.js');
  const unpacked = f.replace(/app\.asar([\\/])/, 'app.asar.unpacked$1');
  return unpacked !== f && existsSync(unpacked) ? unpacked : f;
}

const exStr = (ex: number | undefined, div: number) => (ex === undefined ? '?' : div > 0 && ex >= div ? `${(ex / div).toFixed(2)} div (${Math.round(ex)} ex)` : `${ex < 10 ? ex.toFixed(1) : Math.round(ex)} ex`);

/** A price check as the coach reads it: totals, estimate, verdict, the cheapest listings with their modifiers. */
export function priceText(r: PriceCheckResult, n = 10): string {
  const e = r.estimate, div = r.divineInEx;
  const lines = [
    `${r.total} listed (instant buyout${r.cached ? ', cached' : ''}), league ${r.league}.`,
    e ? `Estimate: ${exStr(e.low, div)} to ${exStr(e.high, div)}, median ${exStr(e.median, div)} (${e.confidence} confidence).` : 'No price estimate.',
    `Verdict: ${r.verdict.text}`,
    r.warning ? `Note: ${r.warning}` : '',
    r.listings.length ? 'Cheapest listings:' : '',
    ...r.listings.slice(0, n).map((l, i) => `${i + 1}. ${l.amount} ${r.currencies?.[l.currency] ?? l.currency} (${exStr(l.ex, div)})${l.ignored ? ` [left out: ${l.ignored}]` : ''}${l.mods?.length ? ` — ${l.mods.join(' / ')}` : ''}`),
    `Search: ${r.url}`,
  ];
  return lines.filter(Boolean).join('\n');
}

export interface LadderText { side: string; label: string; desecrated: boolean; bloodforged?: string[]; tierList: { tier: number; level: number; min: string }[] }

/** Modifier ladders as the coach reads them, optionally only those whose label holds every word of `filter`. */
export function laddersText(ls: LadderText[], filter?: string): string {
  const words = (filter ?? '').toLowerCase().split(/\s+/).filter(Boolean);
  const shown = ls.filter((l) => words.every((w) => l.label.toLowerCase().includes(w)));
  if (!shown.length) return `No ladder matches "${filter}".`;
  return shown.map((l) => `[${l.side}${l.desecrated ? ', desecrated only' : ''}${l.bloodforged ? `, Bloodforged (${l.bloodforged.join(', ')})` : ''}] ${l.label}: `
    + l.tierList.map((x) => `T${x.tier} ilvl ${x.level}${x.min ? ` from ${x.min}` : ''}`).join(', ')).join('\n');
}
