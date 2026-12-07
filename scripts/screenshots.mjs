// Takes the README screenshots of the panel: starts the built overlay in standalone mode with a throwaway
// profile, sends it sample items through its own API, and captures the panel over the DevTools protocol.
// Usage: pnpm build && node scripts/screenshots.mjs
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const overlay = join(root, 'apps/overlay');
const electron = createRequire(join(overlay, 'package.json'))('electron');
const PORT = 9333;
const SCALE = 2;

/** Item texts from the engine's test samples, by export name. */
const samplesSrc = readFileSync(join(root, 'packages/engine/test/samples.ts'), 'utf8');
const sample = (name) => {
  const m = samplesSrc.match(new RegExp(`export const ${name} = \`([\\s\\S]*?)\`;`));
  if (!m) throw new Error(`No sample ${name}`);
  return m[1];
};

// Each shot: the item, what to click before capturing, and the element to capture (default: the whole panel).
const SHOTS = JSON.parse(process.argv[2] ?? 'null') ?? [
  { out: 'docs/panel.png', item: 'LIFE_RES_RING' },
  { out: 'docs/panel-target.png', item: 'LIFE_RES_RING', select: '#craft',
    // Finish this ring: keep its modifiers, add the most likely prefix, plan it, and wait for the plan.
    clicks: [{ selector: '#tabs button', text: 'Target' }, { selector: '.tcard button', text: 'From this item' }, { selector: '.seg button', text: 'P' },
      { selector: '.tpick-bar .chip', text: 'Likely first' }, { selector: '.pick' }, { selector: '.tactions .btn.primary', text: 'Plan it', wait: 45000 }] },
];

// A fresh profile in English, with a typical endgame set of currencies ticked (else the panel asks for them first).
const profile = mkdtempSync(join(tmpdir(), 'omenry-shots-'));
writeFileSync(join(profile, 'config.json'), JSON.stringify({
  lang: 'en',
  allowed: ['Exalted Orb', 'Greater Exalted Orb', 'Chaos Orb', 'Orb of Annulment', 'Omen of Dextral Exaltation', 'Omen of Greater Exaltation'],
}));
const app = spawn(electron, [overlay, '--no-overlay', `--profile=${profile}`, `--remote-debugging-port=${PORT}`], { stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function target() {
  for (let i = 0; i < 60; i++) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json();
      const page = list.find((t) => t.type === 'page' && t.url.includes('index.html'));
      if (page) return page.webSocketDebuggerUrl;
    } catch { /* not up yet */ }
    await sleep(500);
  }
  throw new Error('The app did not open its window');
}

function connect(url) {
  const ws = new WebSocket(url);
  let id = 0;
  const waiting = new Map();
  ws.onmessage = (e) => {
    const msg = JSON.parse(e.data);
    if (msg.id && waiting.has(msg.id)) { waiting.get(msg.id)(msg); waiting.delete(msg.id); }
  };
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const n = ++id;
    waiting.set(n, (msg) => (msg.error ? reject(new Error(`${method}: ${msg.error.message}`)) : resolve(msg.result)));
    ws.send(JSON.stringify({ id: n, method, params }));
  });
  return new Promise((resolve) => { ws.onopen = () => resolve({ send, close: () => ws.close() }); });
}

try {
  const cdp = await connect(await target());
  const run = async (expression) => (await cdp.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })).result.value;
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 900, height: 1600, deviceScaleFactor: SCALE, mobile: false });
  await sleep(1500);
  for (const shot of SHOTS) {
    await run(`window.api.analyzeText(${JSON.stringify(sample(shot.item))}).then(() => true)`);
    await sleep(shot.wait ?? 3000);                          // the full analysis and plan arrive after the quick one
    for (const click of shot.clicks ?? []) {
      const ok = await run(`(() => { const el = [...document.querySelectorAll(${JSON.stringify(click.selector)})]
        .find((e) => !${JSON.stringify(click.text ?? '')} || e.textContent.trim().startsWith(${JSON.stringify(click.text ?? '')}));
        if (el) el.click(); return !!el; })()`);
      if (!ok) throw new Error(`Nothing to click: ${click.selector} ${click.text ?? ''}`);
      await sleep(click.wait ?? 1200);
    }
    // Size the window to the content, so the panel ends where its content ends.
    const fit = await run(`(() => { const p = document.querySelector('#panel').getBoundingClientRect(), f = document.querySelector('#foot').getBoundingClientRect();
      return Math.ceil(f.bottom + p.top + 12); })()`);
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 900, height: fit, deviceScaleFactor: SCALE, mobile: false });
    await sleep(800);
    const r = await run(`(() => { const b = document.querySelector(${JSON.stringify(shot.select ?? '#panel')}).getBoundingClientRect(); return { x: b.x, y: b.y, width: b.width, height: b.height }; })()`);
    const { data } = await cdp.send('Page.captureScreenshot', { format: 'png', clip: { ...r, scale: 1 }, captureBeyondViewport: true });
    writeFileSync(join(root, shot.out), Buffer.from(data, 'base64'));
    console.log(`${shot.out}  ${Math.round(r.width)}x${Math.round(r.height)} css px, x${SCALE}`);
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 900, height: 1600, deviceScaleFactor: SCALE, mobile: false });
  }
  cdp.close();
} finally {
  app.kill();
  await sleep(500);
  try { rmSync(profile, { recursive: true, force: true }); } catch { /* still locked: the OS temp folder cleans it */ }
}
