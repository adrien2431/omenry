// Builds packages/data/dist/game-data.json from the cached sources.
//  - Structure (mod ids, families, tiers, ilvl, tags, stats, bases) comes from RePoE (GGG game files).
//  - Per-class pools and community spawn weights come from poe2db (CC BY-NC-SA, weights by Krakenbul /
//    the Prohibited Library). A weight of 1 on poe2db is a placeholder for "unknown".
// Usage: pnpm data:build
import { readFile, writeFile, mkdir, readdir } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { extractModsView, stripHtml } from './poe2db.ts';
import type { GameData, ModDef, ClassPool, PoolEntry, BaseDef, EssenceDef, Side, StatRange } from '../../engine/src/data-types.ts';

const HERE = dirname(fileURLToPath(import.meta.url));
const CACHE = join(HERE, '..', 'cache');
const DIST = join(HERE, '..', 'dist');

const readJson = async (p: string) => JSON.parse(await readFile(p, 'utf-8'));

// ---------- RePoE ----------
type RMod = {
  domain: string; generation_type: string; groups: string[]; implicit_tags: string[]; adds_tags: string[];
  name: string; required_level: number; spawn_weights: { tag: string; weight: number }[];
  stats: { id: string; min: number; max: number }[]; text: string; type: string; is_essence_only: boolean;
};
type RBase = {
  domain: string; item_class: string; name: string; tags: string[]; implicits: string[]; drop_level: number; properties?: Record<string, any>;
  release_state: string; requirements?: { level: number; strength: number; dexterity: number; intelligence: number };
};

/** poe2db page(s) of a base, best first: the first one found in the cache is used (1.0 may add pages for new classes). */
type PageRule = string | ((b: RBase) => string | string[] | null);
const CLASS_TO_PAGE: Record<string, PageRule> = {
  Ring: 'Rings', Amulet: 'Amulets', Belt: 'Belts', Quiver: 'Quivers', Focus: 'Foci', Buckler: 'Bucklers',
  Wand: 'Wands', Sceptre: 'Sceptres', Staff: 'Staves', Bow: 'Bows', Crossbow: 'Crossbows', Warstaff: 'Quarterstaves',
  Spear: 'Spears', Talisman: 'Talismans', TrapTool: 'Traps', Claw: 'Claws', Dagger: 'Daggers', Flail: 'Flails',
  'One Hand Mace': 'One_Hand_Maces', 'Two Hand Mace': 'Two_Hand_Maces', 'One Hand Axe': 'One_Hand_Axes',
  'Two Hand Axe': 'Two_Hand_Axes', 'One Hand Sword': 'One_Hand_Swords', 'Two Hand Sword': 'Two_Hand_Swords',
  'Body Armour': (b) => armourPage('Body_Armours', b), Helmet: (b) => armourPage('Helmets', b),
  Gloves: (b) => armourPage('Gloves', b), Boots: (b) => armourPage('Boots', b),
  Shield: (b) => shieldPages(b),
  Jewel: (b) => b.name.replace(/ /g, '_'),
  // Flasks and charms: magic only, their own mod domain ("flask").
  LifeFlask: 'Life_Flasks', ManaFlask: 'Mana_Flasks', UtilityFlask: 'Charms',
};
const FLASK_PAGES = new Set(['Life_Flasks', 'Mana_Flasks', 'Charms']);
/** 1.0 split "Shield" into Tower Shields, Crest Shields and Targes (Bucklers apart). Whatever RePoE calls the new
 *  classes ("Tower Shield", "TowerShield"...), they go to their own poe2db page when it exists, else to the attribute
 *  page of before (str: tower, str_dex: targe, str_int: crest). */
const SHIELD_CLASS = /^(?!.*(Buckler|Thrown)).*(Shield|Targe)/i;
function shieldPages(b: RBase): string[] {
  const t = b.tags.find((x) => /^(str|dex|int)(_(str|dex|int))*_shield$/.test(x));
  const words = b.item_class.replace(/([a-z])([A-Z])/g, '$1 $2').trim();
  const own = words === 'Shield' ? [] : [`${words.replace(/ /g, '_')}s`];
  return [...own, ...(t ? [`Shields_${t.replace(/_shield$/, '')}`] : [])];
}
/** Classes that are not crafted (no page on purpose). */
const IGNORED_CLASSES = new Set(['FishingRod', 'HiddenItem']);
const EQUIPMENT_TAGS = new Set(['weapon', 'armour', 'shield', 'onehand', 'twohand', 'flask']);
function armourPage(prefix: string, b: RBase): string | null {
  const t = b.tags.find((x) => /^(str|dex|int)(_(str|dex|int))*_armour$/.test(x));
  return t ? `${prefix}_${t.replace(/_armour$/, '')}` : null;
}

// First-matching-tag spawn rule.
function spawnable(spawn: { tag: string; weight: number }[], tags: Set<string>): boolean {
  for (const s of spawn) if (tags.has(s.tag)) return s.weight > 0;
  return false;
}

// ---------- poe2db ----------
type DbRow = {
  Name: string; Level: string; ModGenerationTypeID: string; ModFamilyList: string[]; DropChance: string | number;
  str: string; fossil_no?: string[]; spawn_no?: string[]; Code?: string; type?: string;
};
const numbersOf = (s: string) => (s.match(/-?\d+(?:\.\d+)?/g) ?? []).map(Number);

function sideOf(gen: string): Side | null {
  return gen === '1' ? 'prefix' : gen === '2' ? 'suffix' : null;
}

function cleanText(t: string) {
  return t.replace(/\[([^\]|]+)\|([^\]]+)\]/g, '$2').replace(/\[([^\]]+)\]/g, '$1');
}

const LICH_TAGS: Record<string, 'ulaman' | 'amanamu' | 'kurgal'> = { ulaman_mod: 'ulaman', amanamu_mod: 'amanamu', kurgal_mod: 'kurgal' };

function toModDef(id: string, m: RMod, sideOverride?: ModDef['side']): ModDef {
  const lich = m.implicit_tags.map((t) => LICH_TAGS[t]).find(Boolean);
  return {
    id,
    affix: m.name,
    side: sideOverride ?? (m.generation_type as ModDef['side']),
    families: m.groups,
    type: m.type,
    level: m.required_level,
    tags: m.implicit_tags.filter((t) => !t.endsWith('_mod') && t !== 'unveiled_mod'),
    addsTags: m.adds_tags,
    spawn: m.spawn_weights.map((s) => [s.tag, s.weight] as [string, number]),
    stats: m.stats.map((s): StatRange => ({ id: s.id, min: s.min, max: s.max })),
    text: cleanText(m.text ?? ''),
    domain: m.domain,
    ...(lich ? { lich } : {}),
  };
}

async function main() {
  const rmods: Record<string, RMod> = await readJson(join(CACHE, 'repoe', 'mods.min.json'));
  const rbases: Record<string, RBase> = await readJson(join(CACHE, 'repoe', 'base_items.min.json'));
  const patch = (await readFile(join(CACHE, 'repoe', 'version.txt'), 'utf-8').catch(() => '')).trim() || undefined;
  const cachedPages = new Set((await readdir(join(CACHE, 'poe2db'))).filter((f) => f.endsWith('.html')).map((f) => f.slice(0, -5)));

  // ---- bases ----
  const bases: BaseDef[] = [];
  const pageBases = new Map<string, RBase[]>();
  const unmappedClasses = new Map<string, number>();
  const noPage = new Map<string, number>(); // page wanted but not downloaded -> bases
  for (const [id, b] of Object.entries(rbases)) {
    if (b.release_state !== 'released' || !(b.domain === 'item' || b.domain === 'misc' || b.domain === 'flask')) continue;
    const rule = CLASS_TO_PAGE[b.item_class] ?? (SHIELD_CLASS.test(b.item_class) ? (x: RBase) => shieldPages(x) : undefined);
    if (!rule) {
      if (!IGNORED_CLASSES.has(b.item_class) && b.tags.some((t) => EQUIPMENT_TAGS.has(t))) unmappedClasses.set(b.item_class, (unmappedClasses.get(b.item_class) ?? 0) + 1);
      continue;
    }
    const want = typeof rule === 'string' ? [rule] : [rule(b) ?? []].flat();
    const page = want.find((p) => cachedPages.has(p));
    if (!page) { if (want.length) noPage.set(want.join(' | '), (noPage.get(want.join(' | ')) ?? 0) + 1); continue; }
    bases.push({
      id, name: b.name, itemClass: b.item_class, pool: page, tags: b.tags, implicits: b.implicits,
      dropLevel: b.drop_level, reqLevel: b.requirements?.level ?? 1, props: baseProps(b.properties),
    });
    if (!pageBases.has(page)) pageBases.set(page, []);
    pageBases.get(page)!.push(b);
  }

  // ---- index RePoE mods by (domain-ish, side, families, level) ----
  const idx = new Map<string, string[]>();
  const keyOf = (side: string, fam: string[], lvl: number | string) => `${side}|${[...fam].sort().join('+')}|${lvl}`;
  for (const [id, m] of Object.entries(rmods)) {
    if (!['item', 'misc', 'desecrated', 'flask'].includes(m.domain)) continue;
    if (!['prefix', 'suffix', 'corrupted'].includes(m.generation_type)) continue;
    const k = keyOf(m.generation_type, m.groups, m.required_level);
    if (!idx.has(k)) idx.set(k, []);
    idx.get(k)!.push(id);
  }

  const mods: Record<string, ModDef> = {};
  const pools: Record<string, ClassPool> = {};
  const essenceMap = new Map<string, EssenceDef>();
  const stats = { matched: 0, ambiguous: 0, unmatched: 0, unknownWeight: 0 };
  const unmatched: string[] = [];

  const files = (await readdir(join(CACHE, 'poe2db'))).filter((f) => f.endsWith('.html'));
  for (const f of files) {
    const page = f.replace(/\.html$/, '');
    const pb = pageBases.get(page);
    if (!pb) continue; // reference pages (Essence, Omen...) are not pools
    const html = await readFile(join(CACHE, 'poe2db', f), 'utf-8');
    const view = extractModsView(html);
    if (!view) { console.warn('no ModsView in', page); continue; }
    const tagUnion = pb.map((b) => new Set(b.tags));

    const pick = (row: DbRow, side: string, domains: string[], wantLich?: string): string | null => {
      const fam = row.ModFamilyList ?? [];
      let cands = (idx.get(keyOf(side, fam, row.Level)) ?? []).filter((id) => domains.includes(rmods[id].domain));
      if (cands.length > 1) {
        const sp = cands.filter((id) => tagUnion.some((t) => spawnable(rmods[id].spawn_weights, t)));
        if (sp.length) cands = sp;
      }
      if (cands.length > 1 && wantLich) {
        const l = cands.filter((id) => rmods[id].implicit_tags.includes(wantLich));
        if (l.length) cands = l;
      }
      if (cands.length > 1) {
        const want = numbersOf(stripHtml(row.str)).join(',');
        const exact = cands.filter((id) => rmods[id].stats.flatMap((s) => (s.min === s.max ? [s.min] : [s.min, s.max])).join(',') === want);
        if (exact.length) cands = exact;
      }
      if (cands.length > 1) {
        // Same numbers on several rows (e.g. local vs global): compare text.
        const txt = stripHtml(row.str).replace(/[-\d.()+%]/g, '').toLowerCase();
        const t = cands.filter((id) => cleanText(rmods[id].text).replace(/[-\d.()+%]/g, '').toLowerCase() === txt);
        if (t.length) cands = t;
      }
      if (!cands.length) return null;
      if (cands.length > 1) stats.ambiguous++;
      return cands.sort()[0];
    };

    const pool: ClassPool = {
      key: page, itemClass: pb[0].item_class, label: page.replace(/_/g, ' '), bases: pb.map((b) => b.name),
      normal: [], desecrated: [], otherworldly: [], corrupted: [], essences: [],
    };

    const add = (bucket: PoolEntry[], rows: DbRow[] | undefined, domains: string[], kind: string) => {
      for (const row of rows ?? []) {
        const side = kind === 'corrupted' ? 'corrupted' : sideOf(row.ModGenerationTypeID);
        if (!side) continue;
        const lich = (row.fossil_no ?? []).find((t) => t in LICH_TAGS);
        const id = pick(row, side, domains, lich);
        if (!id) {
          stats.unmatched++;
          unmatched.push(`${page} ${kind} ${side} ${row.ModFamilyList?.join('+')} L${row.Level} ${stripHtml(row.str)}`);
          continue;
        }
        stats.matched++;
        if (!mods[id]) mods[id] = toModDef(id, rmods[id]);
        const w = Number(row.DropChance);
        const known = kind === 'normal' ? w > 1 : false;
        if (kind === 'normal' && !known) stats.unknownWeight++;
        if (!bucket.some((e) => e.mod === id)) bucket.push({ mod: id, w: known ? w : 0, known });
      }
    };
    add(pool.normal, view.normal, page.match(/^(Time-Lost_)?(Ruby|Emerald|Sapphire|Diamond)$/) ? ['misc'] : FLASK_PAGES.has(page) ? ['flask'] : ['item'], 'normal');
    add(pool.desecrated, view.desecrated, ['desecrated', 'misc', 'item'], 'desecrated');
    add(pool.otherworldly, view.breach_otherworldly, ['desecrated', 'item', 'misc'], 'otherworldly');
    add(pool.corrupted, view.corrupted, ['item', 'misc'], 'corrupted');

    // Essences: rows carry the game mod id ("Code") and the essence name in HTML.
    for (const [bucket, perfect] of [['essence', false], ['perfect_essence', true]] as const) {
      for (const row of (view[bucket] ?? []) as DbRow[]) {
        const name = stripHtml(row.Name);
        const modId = row.Code;
        if (!modId || !rmods[modId]) { stats.unmatched++; unmatched.push(`${page} ${bucket} ${name} ${modId}`); continue; }
        const side = sideOf(row.ModGenerationTypeID) ?? 'prefix';
        if (!mods[modId]) mods[modId] = toModDef(modId, rmods[modId], side);
        pool.essences.push({ essence: name, mod: modId, perfect });
        if (!essenceMap.has(name)) essenceMap.set(name, { name, tier: essenceTier(name, perfect), mods: {} });
        essenceMap.get(name)!.mods[page] = modId;
      }
    }
    pools[page] = pool;
  }

  // Unknown normal weights (known=false), in order of preference:
  //  1. the same mod id's weight measured on other classes (median),
  //  2. the same family's weight on other classes (median),
  //  3. the page median of known weights, else 1000.
  const med = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b); return s[Math.floor(s.length / 2)]; };
  const byMod = new Map<string, number[]>();
  const byFam = new Map<string, number[]>();
  for (const p of Object.values(pools)) for (const e of p.normal) if (e.known) {
    (byMod.get(e.mod) ?? byMod.set(e.mod, []).get(e.mod)!).push(e.w);
    const fk = mods[e.mod].side + '|' + mods[e.mod].families.join('+');
    (byFam.get(fk) ?? byFam.set(fk, []).get(fk)!).push(e.w);
  }
  for (const p of Object.values(pools)) {
    const known = p.normal.filter((e) => e.known).map((e) => e.w);
    const pageMedian = known.length ? med(known) : 1000;
    for (const e of p.normal) if (!e.known) {
      const fk = mods[e.mod].side + '|' + mods[e.mod].families.join('+');
      e.w = byMod.has(e.mod) ? med(byMod.get(e.mod)!) : byFam.has(fk) ? med(byFam.get(fk)!) : pageMedian;
    }
    p.weightCoverage = p.normal.length ? known.length / p.normal.length : 0;
  }

  // A base whose page had no ModsView has no pool: drop it rather than ship a pool key the engine cannot load.
  const poolless = bases.filter((b) => !pools[b.pool]);
  for (const b of poolless) noPage.set(`${b.pool} (no ModsView)`, (noPage.get(`${b.pool} (no ModsView)`) ?? 0) + 1);
  const shipped = bases.filter((b) => pools[b.pool]);

  const data: GameData = {
    meta: {
      built: new Date().toISOString(),
      ...(patch ? { patch } : {}),
      sources: [
        'RePoE fork PoE2 export (structure, GGG game data) https://repoe-fork.github.io/poe2/',
        'poe2db.tw class pools and community weights (CC BY-NC-SA; weights by Krakenbul / Prohibited Library)',
      ],
      notes: 'Spawn weights are community estimates; entries with known=false use a fallback weight.',
    },
    mods, pools, bases: shipped, essences: [...essenceMap.values()],
  };
  await mkdir(DIST, { recursive: true });
  await writeFile(join(DIST, 'game-data.json'), JSON.stringify(data));
  await writeFile(join(DIST, 'unmatched.txt'), unmatched.join('\n'));

  // What a patch broke: equipment classes no rule maps, pages missing for mapped bases, pools without known weights.
  const lines = [
    `patch ${patch ?? 'unknown'} (RePoE)  built ${data.meta.built}`,
    `pools ${Object.keys(pools).length}  mods ${Object.keys(mods).length}  bases ${shipped.length}  essences ${essenceMap.size}`,
    '', 'Equipment classes with no pool rule (add them to CLASS_TO_PAGE in build.ts):',
    ...(unmappedClasses.size ? [...unmappedClasses].map(([c, n]) => `  ${c}: ${n} bases`) : ['  none']),
    '', 'Bases left out, their poe2db page is missing (add the page to POE2DB_PAGES in fetch.ts):',
    ...(noPage.size ? [...noPage].map(([p, n]) => `  ${p}: ${n} bases`) : ['  none']),
    '', 'Pools where under half the weights are known (poe2db weight 1 = unknown):',
    ...Object.values(pools).filter((p) => (p.weightCoverage ?? 0) < 0.5).map((p) => `  ${p.key}: ${Math.round((p.weightCoverage ?? 0) * 100)}%`),
    '', `Unmatched poe2db rows: ${unmatched.length} (see unmatched.txt)`,
  ];
  await writeFile(join(DIST, 'build-report.txt'), lines.join('\n') + '\n');
  console.log(lines.join('\n'));
  console.log('pools', Object.keys(pools).length, 'mods', Object.keys(mods).length, 'bases', shipped.length, 'essences', essenceMap.size);
  console.log(stats);
  for (const p of Object.values(pools)) console.log(`  ${p.key.padEnd(26)} normal ${String(p.normal.length).padStart(4)} cover ${(p.weightCoverage! * 100).toFixed(0).padStart(3)}%  desecrated ${p.desecrated.length}  ess ${p.essences.length}  corr ${p.corrupted.length}`);
}

function essenceTier(name: string, perfect: boolean): EssenceDef['tier'] {
  if (/Alloy/i.test(name)) return 'alloy';
  if (/^Lesser /.test(name)) return 'lesser';
  if (/^Greater /.test(name)) return 'greater';
  if (/^Perfect /.test(name)) return 'perfect';
  if (perfect) return 'corrupted';
  return 'normal';
}

main().catch((e) => { console.error(e); process.exit(1); });

/** Weapon / armour base numbers used by the scoring (DPS, defences). */
function baseProps(p: Record<string, any> | undefined) {
  if (!p) return undefined;
  const o: Record<string, number> = {};
  if (p.physical_damage_max) { o.physMin = p.physical_damage_min; o.physMax = p.physical_damage_max; }
  if (p.attack_time) o.aps = Math.round((1000 / p.attack_time) * 100) / 100;
  if (p.critical_strike_chance) o.crit = p.critical_strike_chance / 100;
  if (p.reload_time) o.reload = p.reload_time / 1000;
  for (const k of ['armour', 'evasion', 'energy_shield']) if (p[k]) o[k === 'energy_shield' ? 'es' : k] = p[k].max ?? p[k];
  if (p.movement_speed) o.moveSpeed = p.movement_speed / 100;
  // Flasks and charms: recovery per use, charges, duration (seconds).
  if (p.life_per_use) o.lifePerUse = p.life_per_use;
  if (p.mana_per_use) o.manaPerUse = p.mana_per_use;
  if (p.charges_max) { o.charges = p.charges_max; o.chargesPerUse = p.charges_per_use; }
  if (p.duration && (p.charges_max || p.life_per_use || p.mana_per_use)) o.duration = p.duration / 10;
  return Object.keys(o).length ? o : undefined;
}
