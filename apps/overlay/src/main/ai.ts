// AI strategist: runs the user's own `claude -p` (no API key, no paid API), like the YT Brief host.
// Two jobs: (1) turn a sentence into a goal or a target the engine understands, (2) explain the engine's numbers.
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';

export interface AiOptions { claudePath?: string; model?: string; workDir: string }
export interface AiStream { onDelta?: (t: string) => void; onStatus?: (s: string) => void }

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

/** One `claude -p` turn. Resolves with the full text. */
export function ask(prompt: string, system: string, o: AiOptions, s: AiStream = {}): Promise<string> {
  mkdirSync(o.workDir, { recursive: true });
  const args = ['-p', '--output-format', 'stream-json', '--verbose', '--include-partial-messages', '--tools', '', '--strict-mcp-config', '--setting-sources', ''];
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
    let text = '', stderr = '', result: string | undefined, failed: string | undefined;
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
        else if (e?.type === 'content_block_start' && e.content_block?.type === 'text') s.onStatus?.('writing');
      } else if (ev.type === 'system' && ev.subtype === 'init') s.onStatus?.('started');
      else if (ev.type === 'result') {
        if (ev.is_error) failed = String(ev.result || (ev.errors || []).join('\n') || 'claude error');
        else result = typeof ev.result === 'string' && ev.result.length >= text.length ? ev.result : text;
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

// ---------- (1) sentence -> goal / target ----------

export interface LadderBrief { key: string; side: string; label: string; tiers: number; stats: string[]; desecrated: boolean }

export const GOAL_SYSTEM = `You turn a Path of Exile 2 player's crafting wish into JSON for a crafting engine.
You receive the item (class, base, item level, current modifiers) and the list of modifier ladders this item can roll
(label, side, number of tiers, stat ids). Answer with ONE JSON object and nothing else, no markdown fence.

Two kinds of answers:
1. The player wants the item to get better at something (leveling, "more DPS", "best I can with my currency", "focus fire spells"):
   {"mode":"improve","goal":{"label":"<short>","unit":"pts","weights":{"<stat id>":<points per stat point>,...}},"note":"<one sentence>"}
   Use only stat ids from the list. Weights express how much one point of that stat is worth for the player's wish:
   e.g. for fire spells: "spell_damage_+%":1, "fire_damage_+%":1, "fire_spell_skill_gem_level_+":16, "base_cast_speed_+%":1.2.
   Typical scale (one gem level, measured in the game files): spell skill +16, trap skill +7.2, other attack skill +5.3;
   1% increased damage = 1, 1 flat life = 1, 1% resistance = 1.2.
   Prefer a preset whenever one matches the wish: answer {"mode":"improve","preset":"<id>","note":"..."} instead.
   Presets: "attack-dps" (weapon attack DPS), "attack" (attack damage on rings, amulets, quivers and gloves: added damage,
   attack speed, crit), "spell", "minion", "life-res", "defences", "flask", "charm".
   Build your own goal only when the wish narrows or mixes what the presets cover ("fire spells only", "cold attacks and
   life"). Its label names the wish, not the item ("Fire spells", not "Fire spells (ring)").
2. The player describes an exact finished item ("T1 life, 2 resistances and movement speed", "+5 minion sceptre"):
   {"mode":"target","target":{"name":"<short>","mods":[{"match":"<words from one ladder label>","maxTier":<n>}],"need":<optional n>},"note":"<one sentence>"}
   "match" must be words that appear in exactly the ladder label you mean (e.g. "maximum life", "fire resistance", "level of all minion skills").
   maxTier: 1 = only the best tier; when the player does not say, use 2 for the main mods and 3-4 for secondary ones.
   Respect the item's limits: at most 3 prefixes and 3 suffixes (2 and 2 on jewels).
Never invent ladders or stat ids that are not in the list.`;

export function goalPrompt(wish: string, item: unknown, ladders: LadderBrief[]): string {
  const ls = ladders.map((l) => `- [${l.side}${l.desecrated ? ', desecrated only' : ''}] ${l.label} | tiers: ${l.tiers} | stats: ${l.stats.join(', ')}`).join('\n');
  return `Player wish: ${wish}\n\nItem:\n${JSON.stringify(item, null, 1)}\n\nModifier ladders on this item class:\n${ls}`;
}

export function parseJsonAnswer(text: string): any {
  const s = text.indexOf('{'), e = text.lastIndexOf('}');
  if (s < 0 || e < s) throw new Error('The AI did not answer with JSON.');
  return JSON.parse(text.slice(s, e + 1));
}

// ---------- (2) strategy / explanation ----------

export function strategySystem(recipes: string): string {
  return `You are a Path of Exile 2 crafting coach inside an in-game overlay. The player reads you between two clicks:
be short, concrete and in plain words (no jargon without a short explanation). Use the player's language if they wrote in one.

Hard rules:
- Every probability, cost and expected value you mention must come from the ENGINE NUMBERS block. Never invent odds.
  If a number is not given, say it qualitatively ("unlikely", "cheap") without a figure.
- Costs are in Exalted Orbs (ex). Say when a price is an estimate (marked "est.").
- The engine's ranking is the source of truth for "what to click next"; you explain why, warn about risks,
  and you may mention a known recipe from the RECIPES block when it fits this item.
- Mention the GGG rule when relevant: the tool never clicks for the player; one action per key press.

Format: 1 line verdict, then up to 5 short bullets, then (optional) "If it goes wrong:" one line.

RECIPES (community strategies, patch 0.5.x; 1.0 may change some):
${recipes}`;
}

export function strategyPrompt(question: string, ctx: unknown): string {
  return `${question || 'What should I do next with this item, and why?'}\n\nENGINE NUMBERS:\n${JSON.stringify(ctx, null, 1)}`;
}
