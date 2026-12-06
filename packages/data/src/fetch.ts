// Downloads the raw sources into packages/data/cache/ (polite: sequential, delayed, cached).
//   RePoE PoE2 export  -> structure (mod ids, families, tiers, ilvl, tags, stats, bases)
//   poe2db class pages -> per-class pools with community spawn weights, essence / desecrated / corrupted pools
//   poe.ninja          -> currency / essence / omen / bone prices (also refreshed at runtime by the app)
// Usage: pnpm data:fetch [--force] [--only=repoe|poe2db|ninja]
import { mkdir, writeFile, stat } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
export const CACHE = join(HERE, '..', 'cache');
const UA = 'poe2-crafter/0.1 (personal crafting assistant; non-commercial)';
const force = process.argv.includes('--force');
const only = process.argv.find((a) => a.startsWith('--only='))?.slice(7);

export const REPOE_FILES = [
  'mods.min.json',
  'base_items.min.json',
  'item_classes.min.json',
  'tags.min.json',
  'stat_translations/stat_descriptions.min.json',
];

// Every poe2db page that carries a "ModsView" (class pool with weights).
export const POE2DB_PAGES = [
  'Amulets', 'Rings', 'Belts',
  'Body_Armours_str', 'Body_Armours_dex', 'Body_Armours_int', 'Body_Armours_str_dex', 'Body_Armours_str_int', 'Body_Armours_dex_int', 'Body_Armours_str_dex_int',
  'Helmets_str', 'Helmets_dex', 'Helmets_int', 'Helmets_str_dex', 'Helmets_str_int', 'Helmets_dex_int',
  'Gloves_str', 'Gloves_dex', 'Gloves_int', 'Gloves_str_dex', 'Gloves_str_int', 'Gloves_dex_int',
  'Boots_str', 'Boots_dex', 'Boots_int', 'Boots_str_dex', 'Boots_str_int', 'Boots_dex_int',
  'Shields_str', 'Shields_str_dex', 'Shields_str_int', 'Bucklers', 'Foci', 'Quivers',
  'Wands', 'Sceptres', 'Staves', 'Bows', 'Crossbows', 'Quarterstaves', 'Spears', 'Talismans', 'Traps',
  'One_Hand_Maces', 'Two_Hand_Maces', 'One_Hand_Axes', 'Two_Hand_Axes', 'One_Hand_Swords', 'Two_Hand_Swords',
  'Claws', 'Daggers', 'Flails',
  'Ruby', 'Emerald', 'Sapphire', 'Diamond', 'Time-Lost_Ruby', 'Time-Lost_Emerald', 'Time-Lost_Sapphire', 'Time-Lost_Diamond',
  'Charms', 'Life_Flasks', 'Mana_Flasks',
];

export const NINJA_TYPES = ['Currency', 'Essences', 'Ritual', 'Abyss', 'Delirium', 'Runes', 'SoulCores', 'Breach', 'Expedition', 'Verisium', 'Fragments'];

async function exists(p: string) {
  try { return (await stat(p)).size > 0; } catch { return false; }
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function get(url: string, dest: string, delay = 0): Promise<boolean> {
  if (!force && (await exists(dest))) return false;
  if (delay) await sleep(delay);
  const res = await fetch(url, { headers: { 'User-Agent': UA, Accept: '*/*' } });
  if (!res.ok) throw new Error(`${res.status} ${url}`);
  await mkdir(dirname(dest), { recursive: true });
  await writeFile(dest, Buffer.from(await res.arrayBuffer()));
  return true;
}

async function main() {
  if (!only || only === 'repoe') {
    for (const f of REPOE_FILES) {
      const got = await get(`https://repoe-fork.github.io/poe2/${f}`, join(CACHE, 'repoe', f));
      console.log(got ? 'fetched' : 'cached ', 'repoe', f);
    }
  }
  if (!only || only === 'poe2db') {
    for (const p of POE2DB_PAGES) {
      try {
        const got = await get(`https://poe2db.tw/us/${p}`, join(CACHE, 'poe2db', `${p}.html`), 1200);
        console.log(got ? 'fetched' : 'cached ', 'poe2db', p);
      } catch (e) {
        console.warn('FAILED  poe2db', p, (e as Error).message);
      }
    }
    // Essence + omen reference pages (descriptions)
    for (const p of ['Essence', 'Omen', 'Desecrated_Modifiers', 'Liquid_Emotions', 'Stackable_Currency']) {
      try { await get(`https://poe2db.tw/us/${p}`, join(CACHE, 'poe2db', `${p}.html`), 1200); } catch (e) { console.warn('FAILED', p); }
    }
  }
  if (!only || only === 'ninja') {
    const idx = await fetch('https://poe.ninja/poe2/api/data/index-state', { headers: { 'User-Agent': UA } }).then((r) => r.json()) as any;
    await mkdir(join(CACHE, 'ninja'), { recursive: true });
    await writeFile(join(CACHE, 'ninja', 'index-state.json'), JSON.stringify(idx));
    const league = idx.economyLeagues?.find((l: any) => l.indexed)?.name ?? 'Standard';
    console.log('ninja league', league);
    for (const t of NINJA_TYPES) {
      const url = `https://poe.ninja/poe2/api/economy/exchange/current/overview?league=${encodeURIComponent(league)}&type=${t}`;
      try { await get(url, join(CACHE, 'ninja', `${t}.json`), 400); console.log('ninja', t); } catch (e) { console.warn('FAILED ninja', t); }
    }
  }
}

main().catch((e) => { console.error(e); process.exit(1); });
