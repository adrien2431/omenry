// MCP server (stdio) the AI coach's claude starts: lists the coach tools and forwards each call to the overlay's main
// process over its local bridge (OMENRY_BRIDGE, OMENRY_TOKEN), which runs it. Run by Electron as plain Node
// (ELECTRON_RUN_AS_NODE=1): no dependency, newline-delimited JSON-RPC 2.0.
import { createInterface } from 'node:readline';
import { COACH_TOOLS } from './coach-tools.ts';

const url = process.env.OMENRY_BRIDGE ?? '';
const token = process.env.OMENRY_TOKEN ?? '';
const write = (m: unknown) => process.stdout.write(`${JSON.stringify(m)}\n`);

async function call(name: string, args: unknown): Promise<{ text: string; isError: boolean }> {
  try {
    const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', 'x-omenry-token': token }, body: JSON.stringify({ name, args }) });
    const j = await r.json() as { text?: string; error?: string };
    return j.error !== undefined ? { text: j.error, isError: true } : { text: j.text ?? '', isError: false };
  } catch (e) {
    return { text: `Omenry is not reachable: ${(e as Error).message}`, isError: true };
  }
}

createInterface({ input: process.stdin }).on('line', (line) => {
  let m: { id?: number | string; method?: string; params?: any };
  try { m = JSON.parse(line); } catch { return; }
  if (m.id === undefined) return; // notifications need no answer
  const reply = (result: unknown) => write({ jsonrpc: '2.0', id: m.id, result });
  switch (m.method) {
    case 'initialize':
      reply({ protocolVersion: m.params?.protocolVersion ?? '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'omenry', version: '1.0.0' } });
      return;
    case 'ping': reply({}); return;
    case 'tools/list': reply({ tools: COACH_TOOLS }); return;
    case 'tools/call':
      void call(String(m.params?.name), m.params?.arguments ?? {}).then((r) => reply({ content: [{ type: 'text', text: r.text }], isError: r.isError }));
      return;
    default:
      write({ jsonrpc: '2.0', id: m.id, error: { code: -32601, message: `Method not found: ${m.method}` } });
  }
});
