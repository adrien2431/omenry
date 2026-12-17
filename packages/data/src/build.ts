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
// OMENRY_DATA_OUT: write game-data.json and the reports elsewhere (to compare a build with dist/ without replacing it).
const DIST = process.env.OMENRY_DATA_OUT || join(HERE, '..', 'dist');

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

function sideOf(gen: string): Side | null {
  return gen === '1' ? 'prefix' : gen === '2' ? 'suffix' : null;
}

function cleanText(t: string) {
  return t.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').replace(/\[([^\]|]+)\|([^\]]+)\]/g, '$2').replace(/\[([^\]]+)\]/g, '$1')
    // RePoE writes negative stats shown as "reduced" high-to-low: "(10-8)% reduced Flask Charges used".
    .replace(/\((\d+(?:\.\d+)?)-(\d+(?:\.\d+)?)\)/g, (m, a, b) => (Number(a) > Number(b) ? `(${b}-${a})` : m));
}
/** Text compare key: lower case, no spaces, one entry per line, lines sorted (poe2db and RePoE order lines differently). */
const normLine = (s: string) => s.toLowerCase().replace(/[\u2014\u2013]/g, '-').replace(/\s+/g, '');
const numsToHash = (s: string) => s.replace(/[-+]?\d+(?:\.\d+)?/g, '#');
const absNumbers = (xs: number[]) => xs.map(Math.abs).sort((a, b) => a - b).join(',');

const LICH_TAGS: Record<string, 'ulaman' | 'amanamu' | 'kurgal'> = { ulaman_mod: 'ulaman', amanamu_mod: 'amanamu', kurgal_mod: 'kurgal' };
/** Faction tag of a Bloodforged mod -> the Bloodvial whose Bloodmark becomes it (RePoE ConquerorsReforgeKarui = Komaki,
 *  Ezomyte = Eldra, Maraketh = Rithva, VampireJewellery = Sevira). */
const BLOODVIAL_TAGS: Record<string, string> = {
  conquerors_karui_mod: 'Bloodvial of Komaki', conquerors_ezomyte_mod: 'Bloodvial of Eldra',
  conquerors_maraketh_mod: 'Bloodvial of Rithva', conquerors_vampire_mod: 'Bloodvial of Sevira',
};

function toModDef(id: string, m: RMod, sideOverride?: ModDef['side']): ModDef {
  // 1.0.0.2.4: the new dagger / trap / sword desecrated mods carry no lich tag; their id names the lich.
  const lich = m.implicit_tags.map((t) => LICH_TAGS[t]).find(Boolean)
    ?? (m.domain === 'desecrated' ? (/^AbyssMod\w*?(Ulaman|Amanamu|Kurgal)/.exec(id)?.[1].toLowerCase() as ModDef['lich']) : undefined);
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
  const noPage = new Map<string, number>(); // pool left empty -> bases left out
  for (const [id, b] of Object.entries(rbases)) {
    if (b.release_state !== 'released' || !(b.domain === 'item' || b.domain === 'misc' || b.domain === 'flask')) continue;
    if (b.name.startsWith('[')) continue; // "[DNT] ..." placeholder bases: not in the game
    const rule = CLASS_TO_PAGE[b.item_class] ?? (SHIELD_CLASS.test(b.item_class) ? (x: RBase) => shieldPages(x) : undefined);
    if (!rule) {
      if (!IGNORED_CLASSES.has(b.item_class) && b.tags.some((t) => EQUIPMENT_TAGS.has(t))) unmappedClasses.set(b.item_class, (unmappedClasses.get(b.item_class) ?? 0) + 1);
      continue;
    }
    const want = typeof rule === 'string' ? [rule] : [rule(b) ?? []].flat();
    // No poe2db page (Helmets_str_dex_int...): the pool is built from RePoE alone under the first page name.
    const page = want.find((p) => cachedPages.has(p)) ?? want[0];
    if (!page) continue;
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
  const ambiguous: string[] = [];

  // RePoE spawn gate per bucket: the mods the game can roll on at least one base of the pool. On 1.0.0.2.4 it gives
  // exactly poe2db's normal, desecrated and corrupted lists on every class poe2db models fully, except for the rows
  // noted below. RePoE spawn weights themselves are only 0/1 (GGG does not ship weights), so weights stay poe2db's.
  const JEWEL_PAGE = /^(Time-Lost_)?(Ruby|Emerald|Sapphire|Diamond)$/;
  const normalDomain = (page: string) => (JEWEL_PAGE.test(page) ? 'misc' : FLASK_PAGES.has(page) ? 'flask' : 'item');
  const gate = (page: string, tagSets: Set<string>[], kind: 'normal' | 'desecrated' | 'corrupted') =>
    Object.entries(rmods).filter(([, m]) =>
      (kind === 'normal' ? m.domain === normalDomain(page) && (m.generation_type === 'prefix' || m.generation_type === 'suffix')
        : kind === 'desecrated' ? m.domain === 'desecrated' && (m.generation_type === 'prefix' || m.generation_type === 'suffix')
        : m.domain === (JEWEL_PAGE.test(page) ? 'misc' : 'item') && m.generation_type === 'corrupted')
      && tagSets.some((t) => spawnable(m.spawn_weights, t))).map(([id]) => id);
  const fromRepoe = new Map<string, string>();   // page -> why the pool comes from RePoE alone
  const supplemented: string[] = [];             // RePoE mods poe2db's list lacks (Traps: its tag set misses "weapon")
  const dropped: string[] = [];                  // poe2db rows no base of the class can roll

  for (const [page, pb] of [...pageBases].sort(([a], [b]) => a.localeCompare(b))) {
    const html = cachedPages.has(page) ? await readFile(join(CACHE, 'poe2db', `${page}.html`), 'utf-8') : '';
    const view: Record<string, any> = extractModsView(html) ?? {};
    if (!html) fromRepoe.set(page, 'no poe2db page');
    else if (!view.normal) fromRepoe.set(page, 'poe2db page has no modifier table');
    const tagUnion = pb.map((b) => new Set(b.tags));

    // poe2db rows carry the family and level, not the mod id. Several RePoE mods often share both (hybrid defences,
    // jewel radius variants, local/global, lich variants...), so narrow down by the row's spawn tags, the base tags, the
    // lich, then the text line by line (poe2db prefixes radius jewel lines with "Small Passive Skills in Radius also
    // grant"), then the numbers. Each step only applies when it keeps at least one candidate.
    const pick = (row: DbRow, side: string, domains: string[], wantLich?: string): string | null => {
      const fam = row.ModFamilyList ?? [];
      let cands = (idx.get(keyOf(side, fam, row.Level)) ?? []).filter((id) => domains.includes(rmods[id].domain));
      const step = (keep: (id: string) => boolean) => {
        if (cands.length < 2) return;
        const k = cands.filter(keep);
        if (k.length) cands = k;
      };
      const rowLines = row.str.split(/<br\s*\/?>/i).map((l) => normLine(stripHtml(l))).sort();
      const modLines = (id: string) => cleanText(rmods[id].text ?? '').split('\n').map(normLine).sort();
      if (row.spawn_no) step((id) => rmods[id].spawn_weights.map((x) => x.tag).join(',') === row.spawn_no!.join(','));
      step((id) => tagUnion.some((t) => spawnable(rmods[id].spawn_weights, t)));
      if (wantLich) step((id) => rmods[id].implicit_tags.includes(wantLich));
      step((id) => modLines(id).join('|') === rowLines.join('|'));
      step((id) => modLines(id).every((l) => rowLines.some((r) => r.includes(l))));
      step((id) => modLines(id).map(numsToHash).join('|') === rowLines.map(numsToHash).join('|'));
      step((id) => absNumbers(rmods[id].stats.flatMap((x) => (x.min === x.max ? [x.min] : [x.min, x.max])))
        === absNumbers((stripHtml(row.str).match(/\d+(?:\.\d+)?/g) ?? []).map(Number)));
      step((id) => !/Crafted$/.test(id)); // Genesis tree (breach) mods exist twice, plain and "Crafted"
      if (!cands.length) return null;
      if (cands.length > 1) { stats.ambiguous++; ambiguous.push(`${page} ${side} ${fam.join('+')} L${row.Level} ${stripHtml(row.str)} -> ${cands.join(', ')}`); }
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
    add(pool.normal, view.normal, [normalDomain(page)], 'normal');
    add(pool.desecrated, view.desecrated, ['desecrated', 'misc', 'item'], 'desecrated');
    add(pool.otherworldly, view.breach_otherworldly, ['desecrated', 'item', 'misc'], 'otherworldly');
    add(pool.corrupted, view.corrupted, ['item', 'misc'], 'corrupted');

    // Reconcile with the RePoE gate. poe2db lists the wand/staff ailment suffixes (Flammability, Freeze Buildup, Shock
    // chance) on every class and the minion life recovery on mana flasks: no base of the class can roll them. Its
    // Traps page only uses the tags default/twohand/trap (not weapon, ranged, two_hand_weapon), so it misses the
    // generic weapon mods, and its Crossbows page misses the Trarthan Cannon grenade suffixes.
    // A row stays if a base can roll it as is, or once another mod of the pool has added its tags (adds_tags).
    const adds = [...new Set(pool.normal.map((e) => rmods[e.mod].adds_tags.join(',')).filter(Boolean))].map((a) => a.split(','));
    const tagVariants = [...tagUnion, ...tagUnion.flatMap((t) => adds.map((a) => new Set([...t, ...a])))];
    const before = pool.normal.length;
    pool.normal = pool.normal.filter((e) => tagVariants.some((t) => spawnable(rmods[e.mod].spawn_weights, t)));
    if (pool.normal.length < before) dropped.push(`${page}: ${before - pool.normal.length}`);
    for (const [bucket, kind] of [[pool.normal, 'normal'], [pool.desecrated, 'desecrated'], [pool.corrupted, 'corrupted']] as const) {
      const have = new Set(bucket.map((e) => e.mod));
      const extra = gate(page, tagUnion, kind).filter((id) => !have.has(id));
      for (const id of extra) {
        if (!mods[id]) mods[id] = toModDef(id, rmods[id]);
        bucket.push({ mod: id, w: 0, known: false });
      }
      if (extra.length && !fromRepoe.has(page)) supplemented.push(`${page} ${kind}: +${extra.length}`);
    }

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
        essenceMap.get(name)!.mods[page] ??= modId; // several rows (Enhancement: armour, evasion...): keep the first
      }
    }
    // Bloodforged suffixes (1.0 Reforging): RePoE domain "conquerors", one faction tag per Bloodvial. Their spawn
    // tags say which classes roll them (Eldra: helmets, body armours, gloves, boots; none on shields or belts).
    for (const [id, m] of Object.entries(rmods)) {
      if (m.domain !== 'conquerors' || m.generation_type !== 'suffix' || !tagUnion.some((t) => spawnable(m.spawn_weights, t))) continue;
      const vials = m.implicit_tags.map((t) => BLOODVIAL_TAGS[t]).filter(Boolean);
      if (!vials.length) continue;
      if (!mods[id]) mods[id] = toModDef(id, rmods[id]);
      for (const vial of vials) (pool.bloodforged ??= []).push({ mod: id, vial });
    }
    pools[page] = pool;
  }

  // Pools built from RePoE alone have no essence list: take the essences of the pools of the same item class
  // (Helmets_str_dex_int <- Helmets_*), shields from Bucklers (poe2db's Essence page has one "Shield" line for all
  // four classes). The engine keeps, per base, the variant its tags can roll (Enhancement: armour% on a Tower Shield).
  for (const page of fromRepoe.keys()) {
    const pool = pools[page];
    const sib = Object.values(pools).filter((p) => !fromRepoe.has(p.key) && (p.itemClass === pool.itemClass || (SHIELD_CLASS.test(pool.itemClass) && p.itemClass === 'Buckler')));
    const seen = new Set<string>();
    for (const e of sib.flatMap((p) => p.essences)) {
      const k = `${e.essence}|${e.mod}|${e.perfect}`;
      if (seen.has(k)) continue;
      seen.add(k);
      pool.essences.push({ ...e });
      essenceMap.get(e.essence)!.mods[page] ??= e.mod;
    }
  }

  for (const p of Object.values(pools)) if (!p.normal.length) { delete pools[p.key]; fromRepoe.delete(p.key); }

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

  // Mods only a dropped poe2db row referenced.
  const used = new Set(Object.values(pools).flatMap((p) => [...p.normal, ...p.desecrated, ...p.otherworldly, ...p.corrupted, ...p.essences, ...(p.bloodforged ?? [])].map((e) => e.mod)));
  for (const id of Object.keys(mods)) if (!used.has(id)) delete mods[id];

  // A base without a usable pool is left out rather than shipped with a pool key the engine cannot load.
  const poolless = bases.filter((b) => !pools[b.pool]);
  for (const b of poolless) noPage.set(b.pool, (noPage.get(b.pool) ?? 0) + 1);
  const shipped = bases.filter((b) => pools[b.pool]);

  const data: GameData = {
    meta: {
      built: new Date().toISOString(),
      ...(patch ? { patch } : {}),
      sources: [
        'RePoE fork PoE2 export (structure, GGG game data) https://repoe-fork.github.io/poe2/',
        'poe2db.tw class pools and community weights (CC BY-NC-SA; weights by Krakenbul / Prohibited Library)',
      ],
      notes: 'Spawn weights are community estimates; entries with known=false use a fallback weight. Which mods can roll '
        + 'comes from the RePoE spawn tags; pools poe2db does not model (see build-report.txt) come from RePoE alone.',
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
    '', 'Pools built from RePoE alone (modifiers from the spawn tags, essences from sibling classes, every weight a fallback):',
    ...(fromRepoe.size ? [...fromRepoe].map(([p, why]) => `  ${p}: ${pools[p].bases.length} bases, ${pools[p].normal.length} modifiers (${why})`) : ['  none']),
    '', 'Bases left out (no modifier of RePoE or poe2db can roll on them):',
    ...(noPage.size ? [...noPage].map(([p, n]) => `  ${p}: ${n} bases`) : ['  none']),
    '', 'RePoE mods added to a poe2db list (poe2db misses them; weights are fallbacks):',
    ...(supplemented.length ? supplemented.map((x) => `  ${x}`) : ['  none']),
    '', 'poe2db rows dropped (no base of the class can roll them):',
    ...(dropped.length ? dropped.map((x) => `  ${x}`) : ['  none']),
    '', 'Pools where under half the weights are known (poe2db weight 1 = unknown):',
    ...Object.values(pools).filter((p) => (p.weightCoverage ?? 0) < 0.5).map((p) => `  ${p.key}: ${Math.round((p.weightCoverage ?? 0) * 100)}%`),
    '', 'Bloodforged suffixes per Bloodvial (1.0 Reforging, all classes):',
    ...bloodvialSummary(pools),
    '', `Unmatched poe2db rows: ${unmatched.length} (see unmatched.txt)`,
    `Ambiguous poe2db rows (several RePoE mods fit, the first id is kept): ${ambiguous.length}`, ...ambiguous.map((a) => `  ${a}`),
  ];
  await writeFile(join(DIST, 'build-report.txt'), lines.join('\n') + '\n');
  console.log(lines.join('\n'));
  console.log('pools', Object.keys(pools).length, 'mods', Object.keys(mods).length, 'bases', shipped.length, 'essences', essenceMap.size);
  console.log(stats);
  for (const p of Object.values(pools)) console.log(`  ${p.key.padEnd(26)} normal ${String(p.normal.length).padStart(4)} cover ${(p.weightCoverage! * 100).toFixed(0).padStart(3)}%  desecrated ${p.desecrated.length}  ess ${p.essences.length}  corr ${p.corrupted.length}`);
}

function bloodvialSummary(pools: Record<string, ClassPool>): string[] {
  const by = new Map<string, Set<string>>();
  for (const p of Object.values(pools)) for (const e of p.bloodforged ?? []) (by.get(e.vial) ?? by.set(e.vial, new Set()).get(e.vial)!).add(e.mod);
  return by.size ? [...by].sort(([a], [b]) => a.localeCompare(b)).map(([v, ms]) => `  ${v}: ${ms.size} modifiers`) : ['  none'];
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
