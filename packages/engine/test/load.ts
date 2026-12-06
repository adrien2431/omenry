import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Game } from '../src/game.ts';
const path = fileURLToPath(new URL('../../data/dist/game-data.json', import.meta.url));
export const game = new Game(JSON.parse(readFileSync(path, 'utf8')));
