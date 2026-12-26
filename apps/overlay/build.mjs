// Bundles the overlay: main process, engine worker, preload and panel into dist/, plus game data and recipes.
import { build } from 'esbuild';
import { copyFileSync, cpSync, existsSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const dist = join(here, 'dist');
mkdirSync(join(dist, 'renderer'), { recursive: true });

const node = { bundle: true, platform: 'node', format: 'cjs', target: 'node22', sourcemap: 'linked', logLevel: 'warning', loader: { '.ps1': 'text' } };
await Promise.all([
  build({ ...node, entryPoints: [join(here, 'src/main/main.ts')], outfile: join(dist, 'main.js'), external: ['electron', 'electron-overlay-window', 'uiohook-napi', 'electron-updater'] }),
  build({ ...node, entryPoints: [join(here, 'src/main/worker.ts')], outfile: join(dist, 'worker.js') }),
  build({ ...node, entryPoints: [join(here, 'src/main/preload.ts')], outfile: join(dist, 'preload.js'), external: ['electron'] }),
  // The AI coach's MCP server, run by Electron as plain Node (see coach.ts).
  build({ ...node, entryPoints: [join(here, 'src/main/mcp.ts')], outfile: join(dist, 'mcp.js') }),
  build({ bundle: true, platform: 'browser', format: 'iife', target: 'chrome130', sourcemap: 'linked', logLevel: 'warning',
    entryPoints: [join(here, 'src/renderer/app.ts')], outfile: join(dist, 'renderer/app.js') }),
]);

copyFileSync(join(here, 'src/renderer/index.html'), join(dist, 'renderer/index.html'));
copyFileSync(join(here, 'src/renderer/style.css'), join(dist, 'renderer/style.css'));
const data = join(here, '../../packages/data/dist/game-data.json');
if (!existsSync(data)) throw new Error('Game data missing: run "pnpm data:build" at the repo root first.');
copyFileSync(data, join(dist, 'game-data.json'));
copyFileSync(join(here, '../../packages/data/dist/stash-icons.json'), join(dist, 'stash-icons.json'));
const icons = join(here, '../../packages/data/dist/icons');
if (existsSync(icons)) cpSync(icons, join(dist, 'renderer/icons'), { recursive: true });
else console.warn('No currency icons: run "pnpm --filter @omenry/data icons" for them.');
const recipes = join(here, '../../research/04-strategies.md');
if (existsSync(recipes)) copyFileSync(recipes, join(dist, 'recipes.md'));
// Tray icon: 16 px plus the scaled variants Electron picks by display scale (tray@1.25x.png, tray@2x.png...).
for (const f of ['tray.png', 'tray@1.25x.png', 'tray@1.5x.png', 'tray@2x.png']) copyFileSync(join(here, 'build', f), join(dist, f));
console.log('Built to', dist);
