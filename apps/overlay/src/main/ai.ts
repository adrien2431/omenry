// AI coach: runs the user's own `claude -p` (no API key, no paid API), like the YT Brief host.
// A chat session about the copied item, with the engine's numbers, trade searches through the overlay (coach.ts), and the
// PoE2 wiki and databases.
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';

export interface AiOptions { claudePath?: string; model?: string; workDir: string }
export interface AiStream { onDelta?: (t: string) => void; onStatus?: (s: string) => void }
/** A chat turn: the session to start or resume, and the tools it may use (none by default). */
export interface AiTurn {
  session?: { id: string; resume: boolean };
  /** Built-in tools made available, and the tools allowed without asking (anything else is refused). */
  tools?: string[]; allowed?: string[];
  mcpConfig?: string;
}

/** What a tool call looks like on the panel while the coach works. */
function toolStatus(name: string): string {
  if (name === 'WebSearch') return 'searching the web';
  if (name === 'WebFetch') return 'reading a page';
  const m = name.match(/^mcp__omenry__(\w+)$/);
  return m ? ({ price_item: 'pricing the item on trade', trade_search: 'searching trade', mod_tiers: 'reading the mod tiers', plan_craft: 'planning the craft', set_target: 'setting the target' } as Record<string, string>)[m[1]] ?? m[1] : name;
}

const running = new Set<ChildProcess>();
let askSeq = 0;

export function claudeBin(custom?: string): string {
  if (custom && existsSync(custom)) return custom;
  const guess = join(homedir(), '.local', 'bin', process.platform === 'win32' ? 'claude.exe' : 'claude');
  return existsSync(guess) ? guess : 'claude';
}

/** The `env` block of ~/.claude/settings.json (e.g. a local subscription proxy), as the user's own claude would use. */
function userSettingsEnv(): Record<string, string> {
  try {
    const env = JSON.parse(readFileSync(join(homedir(), '.claude', 'settings.json'), 'utf8')).env ?? {};
    return Object.fromEntries(Object.entries(env).filter(([, v]) => typeof v === 'string')) as Record<string, string>;
  } catch { return {}; }
}

/** System prompt files left by a run the app quit during (its 'close' never came): removed at startup. */
export function cleanAiDir(workDir: string) {
  try { for (const f of readdirSync(workDir)) if (/^system-\d+-\d+\.md$/.test(f)) rmSync(join(workDir, f), { force: true }); } catch { /* no folder yet */ }
}

export function cancelAll() {
  for (const c of running) killTree(c);
  running.clear();
}

function killTree(c?: ChildProcess) {
  if (!c?.pid) return;
  if (process.platform === 'win32') spawn('taskkill', ['/pid', String(c.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
  else c.kill('SIGTERM');
}

/** One `claude -p` turn. Resolves with the full text (in a chat, every message of the turn, tool calls in between). */
export function ask(prompt: string, system: string, o: AiOptions, s: AiStream = {}, turn: AiTurn = {}): Promise<string> {
  mkdirSync(o.workDir, { recursive: true });
  const args = ['-p', '--output-format', 'stream-json', '--verbose', '--include-partial-messages', '--tools', (turn.tools ?? []).join(','), '--strict-mcp-config', '--setting-sources', ''];
  if (turn.mcpConfig) args.push('--mcp-config', turn.mcpConfig);
  if (turn.allowed?.length) args.push('--allowedTools', turn.allowed.join(','), '--permission-mode', 'dontAsk');
  if (turn.session) args.push(turn.session.resume ? '--resume' : '--session-id', turn.session.id);
  else args.push('--no-session-persistence');
  if (o.model && /^(haiku|sonnet|opus)$/.test(o.model)) args.push('--model', o.model);
  // Through a file, never argv: with the recipes the system prompt is ~50 KB, past Windows' 32 KB command line (ENAMETOOLONG).
  const sysFile = join(o.workDir, `system-${process.pid}-${++askSeq}.md`);
  writeFileSync(sysFile, system, 'utf8');
  const dropSysFile = () => { try { rmSync(sysFile, { force: true }); } catch { /* ignore */ } };
  args.push('--system-prompt-file', sysFile);
  const env = { ...process.env } as Record<string, string>;
  delete env.ANTHROPIC_API_KEY; // never turn this into paid API usage
  Object.assign(env, userSettingsEnv());
  const bin = claudeBin(o.claudePath);
  return new Promise((resolve, reject) => {
    let child: ChildProcess;
    try { child = spawn(bin, args, { cwd: o.workDir, env, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] }); } catch (e) { dropSysFile(); reject(new Error(`Cannot start claude (${bin}): ${(e as Error).message}`)); return; }
    running.add(child);
    let text = '', stderr = '', result: string | undefined, failed: string | undefined, blocks = 0;
    child.on('error', (e) => { dropSysFile(); reject(new Error(`Cannot start claude (${bin}): ${e.message}`)); });
    child.stderr!.setEncoding('utf8');
    child.stderr!.on('data', (d) => { stderr = (stderr + d).slice(-3000); });
    child.stdout!.setEncoding('utf8');
    createInterface({ input: child.stdout! }).on('line', (line) => {
      let ev: any;
      try { ev = JSON.parse(line); } catch { return; }
      if (ev.type === 'stream_event') {
        const e = ev.event;
        if (e?.type === 'content_block_delta' && e.delta?.type === 'text_delta' && e.delta.text) { text += e.delta.text; s.onDelta?.(e.delta.text); }
        else if (e?.type === 'content_block_start' && e.content_block?.type === 'thinking') s.onStatus?.('thinking');
        else if (e?.type === 'content_block_start' && e.content_block?.type === 'tool_use') s.onStatus?.(toolStatus(String(e.content_block.name)));
        else if (e?.type === 'content_block_start' && e.content_block?.type === 'text') {
          // A new text block after a tool call: a paragraph break between the messages of the turn.
          if (blocks++ && text && !text.endsWith('\n\n')) { const sep = text.endsWith('\n') ? '\n' : '\n\n'; text += sep; s.onDelta?.(sep); }
          s.onStatus?.('writing');
        }
      } else if (ev.type === 'system' && ev.subtype === 'init') s.onStatus?.('started');
      else if (ev.type === 'result') {
        if (ev.is_error) failed = String(ev.result || (ev.errors || []).join('\n') || 'claude error');
        else result = turn.session ? text || String(ev.result ?? '') : typeof ev.result === 'string' && ev.result.length >= text.length ? ev.result : text;
      }
    });
    child.on('close', (code) => {
      running.delete(child);
      dropSysFile();
      if (result !== undefined) resolve(result);
      else reject(new Error(failed ?? (stderr.trim() || `claude exited (code ${code}).`)));
    });
    child.stdin!.on('error', () => {});
    child.stdin!.end(prompt, 'utf8');
  });
}

// ---------- the coach ----------

/** Hosts the coach may read pages of (WebFetch): game data, wiki, prices, crafting sims and build sites. The trade site
 *  is searched through the overlay's own tool (rate limited), never fetched directly. */
export const COACH_SITES = ['poe2db.tw', 'www.poe2wiki.net', 'poe2wiki.net', 'poe.ninja', 'www.craftofexile.com', 'craftofexile.com', 'mobalytics.gg', 'maxroll.gg', 'www.reddit.com'];

export function coachSystem(recipes: string, patch?: string): string {
  return `You are the Path of Exile 2 crafting and trading coach inside Omenry, an in-game overlay. This is a chat: the
player asks between two clicks, in their own words, and reads you in a small overlay. Answer in the player's language
(item, modifier and currency names stay in English, as the game shows them).${patch ? ` Game data: patch ${patch}.` : ''}

How to answer: the answer in the first line (a verdict, a number, a yes or no), then at most 4 short bullets ("- ")
with only what changes the decision: 5 lines in all. No headings, no labels before bullets, no "Sources" line, no
restating the overlay's numbers one by one, no closing summary. Longer only when the player asks for detail. Amounts
of one divine or more in div, never thousands of ex: 16,000 ex with "divineInEx" 246 is 65 div.

What you get:
- ATTACHED ITEM blocks: the item the player copied in game (its text as the game copies it) and the ENGINE block, the
  overlay's numbers for it. A new block replaces the previous item.
- Tools: price_item (the attached item on trade), trade_search (any search on the official trade site), mod_tiers
  (tiers from the game data), plan_craft (Omenry's planner: cost and next move toward a target), set_target (sets the
  target in the overlay, only when asked), WebSearch and WebFetch (poe2db.tw, poe2wiki.net, poe.ninja, craftofexile,
  build sites) for mechanics, mod pools, patch changes and builds.

Hard rules:
- Every probability, cost and price you give comes from the ENGINE block or a tool result. Never invent odds or prices;
  without a number, say it qualitatively. Costs are in exalted orbs (ex) unless said; say when a price is an estimate.
- "ENGINE.decision" is the planner's answer, worked out over every currency, omen, essence, restart and stop:
  "decision.next" is THE move to make now and the overlay shows the same; never recommend another next click (others
  only as worse alternatives, with their numbers). "decision.worth" with "market": true values the item at the trade
  price of comparable items: weigh every craft against resale. "decision.stop": tell the player to stop crafting and
  sell or use the item. "freshBaseNotWorthCrafting" true: no craft from a white base pays for itself, so buying a base
  to craft it loses currency; "freshBaseNet" below zero: crafting this base from white loses that much on average. In
  both cases buying a finished one ("buyFinished") is the better deal. "grade" is the item's raw strength for its goal:
  when a decision is given, the decision says what to do with the item, not the grade's verdict.
- Unless "decision.stop" is true, never tell the player to sell or to stop: the next move pays for itself on average,
  and the overlay says so. "aboveBudget" true: the route spends more than the player's budget until it is done; say
  the craft pays on average but is a long run at that budget (most runs end before it pays), and leave the call to
  them.
- Trade searches share the player's rate limit with their own trade tabs: search only what the answer needs, 5 per
  answer at most, and never loop over many variants.
- Check game facts you are not sure of (1.0 changed many mechanics) on poe2db or the wiki before stating them.
- The tool never clicks for the player (GGG rule: one action per key press).

RECIPES (community strategies, patch 0.5.x; 1.0 changed some):
${recipes}`;
}
