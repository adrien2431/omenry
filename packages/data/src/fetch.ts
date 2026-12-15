// Downloads the raw sources into packages/data/cache/ (polite: sequential, delayed, cached).
//   RePoE PoE2 export  -> structure (mod ids, families, tiers, ilvl, tags, stats, bases)
//   poe2db class pages -> per-class pools with community spawn weights, essence / desecrated / corrupted pools
//   poe.ninja          -> currency / essence / omen / bone prices (also refreshed at runtime by the app)
// Usage: pnpm data:fetch [--force] [--only=repoe|poe2db|ninja]
//        pnpm data:check   (no download: says whether RePoE and poe2db carry the 1.0 data yet; exit code 1 if not)
import { mkdir, writeFile, stat, rm } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { extractModsView, stripHtml } from './poe2db.ts';

const HERE = dirname(fileURLToPath(import.meta.url));
export const CACHE = join(HERE, '..', 'cache');
const UA = 'omenry/0.1 (personal crafting assistant; non-commercial)';
const force = process.argv.includes('--force');
const only = process.argv.find((a) => a.startsWith('--only='))?.slice(7);

export const REPOE_FILES = [
  'mods.min.json',
  'base_items.min.json',
  'item_classes.min.json',
  'tags.min.json',
  'stat_translations/stat_descriptions.min.json',
];

/** Pages poe2db does not have (yet): fetched when they exist, skipped quietly on a 404. build.ts builds these pools from
 *  RePoE alone while the page is missing (str/dex/int helmets, gloves and boots: 9 bases in 1.0). */
export const OPTIONAL_PAGES = new Set(['Helmets_str_dex_int', 'Gloves_str_dex_int', 'Boots_str_dex_int']);

// Every poe2db page that carries a "ModsView" (class pool with weights).
export const POE2DB_PAGES = [
  'Amulets', 'Rings', 'Belts',
  'Body_Armours_str', 'Body_Armours_dex', 'Body_Armours_int', 'Body_Armours_str_dex', 'Body_Armours_str_int', 'Body_Armours_dex_int', 'Body_Armours_str_dex_int',
  'Helmets_str', 'Helmets_dex', 'Helmets_int', 'Helmets_str_dex', 'Helmets_str_int', 'Helmets_dex_int',
  'Gloves_str', 'Gloves_dex', 'Gloves_int', 'Gloves_str_dex', 'Gloves_str_int', 'Gloves_dex_int',
  'Boots_str', 'Boots_dex', 'Boots_int', 'Boots_str_dex', 'Boots_str_int', 'Boots_dex_int',
  // 1.0 split shields into Tower Shields, Crest Shields and Targes (the Shields_str* pages are gone). On 12 Dec 2026 the
  // three pages list the bases but have no modifier table: build.ts then builds their pools from RePoE.
  'Tower_Shields', 'Crest_Shields', 'Targes', 'Bucklers', 'Foci', 'Quivers',
  ...OPTIONAL_PAGES,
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

/** "PoE2 version 0.5.5.10" from the RePoE index page. */
export async function repoeVersion(): Promise<string | undefined> {
  const res = await fetch('https://repoe-fork.github.io/poe2/', { headers: { 'User-Agent': UA } });
  if (!res.ok) return undefined;
  return /PoE2 version ([\d.]+)/.exec(await res.text())?.[1];
}

/** True when the patch is 1.0 or later. */
export const is10 = (v: string | undefined) => !!v && Number(v.split('.')[0]) >= 1;

/** Canary for poe2db: 1.0 moved the wand "+# to Level of all Spell Skills" mods from suffixes to prefixes. */
async function poe2dbIs10(): Promise<boolean | undefined> {
  const res = await fetch('https://poe2db.tw/us/Wands', { headers: { 'User-Agent': UA } });
  if (!res.ok) return undefined;
  const view = extractModsView(await res.text());
  const rows = ((view?.normal ?? []) as { ModGenerationTypeID: string; str: string }[])
    .filter((r) => /Level of all (\w+ )?Spell/i.test(stripHtml(r.str)));
  if (!rows.length) return undefined;
  return rows.every((r) => r.ModGenerationTypeID === '1');
}

async function check() {
  const v = await repoeVersion();
  const db = await poe2dbIs10();
  console.log(`RePoE  ${v ?? 'unreachable'}${is10(v) ? '  (1.0 data)' : '  (pre-1.0)'}`);
  console.log(`poe2db ${db === undefined ? 'unknown (page layout changed? check by hand)' : db ? '1.0 data (wand spell levels are prefixes)' : 'pre-1.0 (wand spell levels are still suffixes)'}`);
  const ready = is10(v) && db === true;
  console.log(ready ? 'READY: run pnpm data:refresh' : 'NOT YET: the 1.0 game data is not published on both sources');
  process.exit(ready ? 0 : 1);
}

async function main() {
  if (process.argv.includes('--check')) return check();
  if (!only || only === 'repoe') {
    const v = await repoeVersion();
    if (v) { await mkdir(join(CACHE, 'repoe'), { recursive: true }); await writeFile(join(CACHE, 'repoe', 'version.txt'), v); }
    console.log('repoe version', v ?? 'unknown');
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
        const msg = (e as Error).message;
        // A page poe2db removed (1.0 dropped Shields_str*): delete the old copy so the build cannot
        // reuse stale weights; build-report.txt then lists any base that still wants it.
        if (msg.startsWith('404 ')) await rm(join(CACHE, 'poe2db', `${p}.html`), { force: true });
        if (OPTIONAL_PAGES.has(p)) console.log('absent  poe2db', p, '(optional)');
        else console.warn('FAILED  poe2db', p, msg);
      }
    }
    // Essence + omen reference pages (descriptions)
    // Runeshape_Combinations: the Remnant recipes (runeshapes.ts).
    for (const p of ['Essence', 'Omen', 'Desecrated_Modifiers', 'Liquid_Emotions', 'Stackable_Currency', 'Runeshape_Combinations']) {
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
