// Downloads one icon per craftable currency (poe.ninja images, served by the official PoE CDN) into dist/icons/,
// so the overlay shows them offline. Run: pnpm --filter @omenry/data icons
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Game, currencyCatalog, NINJA_TYPES } from '../../engine/src/index.ts';

const here = dirname(fileURLToPath(import.meta.url));
const out = join(here, '../dist/icons');
mkdirSync(out, { recursive: true });
const UA = 'omenry/0.1 (personal crafting assistant; non-commercial)';
const game = new Game(JSON.parse(readFileSync(join(here, '../dist/game-data.json'), 'utf8')));
const wanted = new Set(currencyCatalog(game, true).flatMap((g) => g.items));
// Quality currency (quality tips) and anything else shown in the panel.
for (const n of ["Blacksmith's Whetstone", "Armourer's Scrap", "Arcanist's Etcher", "Glassblower's Bauble", "Artificer's Orb", 'Divine Orb', 'Vaal Orb']) wanted.add(n);

const idx = await fetch('https://poe.ninja/poe2/api/data/index-state', { headers: { 'User-Agent': UA } }).then((r) => r.json()) as any;
const league = (idx.economyLeagues ?? []).find((l: any) => !l.hardcore)?.name;
const images = new Map<string, string>();
for (const type of NINJA_TYPES) { // omens are in "Ritual"; poe.ninja answers an empty list for unknown types like "Omens"
  const url = `https://poe.ninja/poe2/api/economy/exchange/current/overview?league=${encodeURIComponent(league)}&type=${type}`;
  const j = await fetch(url, { headers: { 'User-Agent': UA } }).then((r) => (r.ok ? r.json() : null)).catch(() => null) as any;
  for (const it of j?.items ?? []) if (it.name && it.image) images.set(it.name, it.image);
}
export const slug = (n: string) => n.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const map: Record<string, string> = {};
const missing: string[] = [];
for (const name of wanted) {
  const img = images.get(name);
  if (!img) { missing.push(name); continue; }
  const file = `${slug(name)}.png`;
  if (!existsSync(join(out, file))) {
    const src = img.startsWith('http') ? img : `https://web.poecdn.com${img}`;
    const r = await fetch(src, { headers: { 'User-Agent': UA } });
    if (!r.ok) { missing.push(name); continue; }
    writeFileSync(join(out, file), Buffer.from(await r.arrayBuffer()));
  }
  map[name] = file;
}
// No market line: borrow the icon of the closest sibling (same essence at another tier, same bone, any omen/alloy).
const family = (n: string) => n.replace(/^(Lesser|Greater|Perfect|Gnawed|Preserved|Ancient) /, '');
for (const name of [...missing]) {
  const have = Object.keys(map);
  const sib = have.find((h) => family(h) === family(name))
    ?? (name.startsWith('Omen of') ? have.find((h) => /^Omen of (Sinistral|Dextral|Greater)/.test(h)) : undefined)
    ?? (/Alloy$/.test(name) ? have.find((h) => /Alloy$/.test(h)) : undefined)
    ?? (/Essence/.test(name) ? have.find((h) => /^Essence of/.test(h)) : undefined);
  if (sib) { map[name] = map[sib]; missing.splice(missing.indexOf(name), 1); }
}
writeFileSync(join(out, 'icons.json'), JSON.stringify(map, null, 1));
console.log(`${Object.keys(map).length} icons, league ${league}. Missing (${missing.length}):`, missing.join(' | '));
