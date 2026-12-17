// Price check tests: stat matching, default filters, query, estimate/verdict, rate limiter, and a full check replayed
// from recorded trade2 answers (test/fixtures, saved by scripts/trade-live.mts --record). No network.
// Run from apps/overlay:  ../../packages/engine/node_modules/.bin/vitest run --globals test/trade.test.ts
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { emptyPrices, parseItemText, type PriceTable } from '@omenry/engine';
import { LIFE_RES_RING, MAGIC_MACE, RARE_AMULET, RARE_BODY, RARE_CROSSBOW, RARE_RING } from '../../../packages/engine/test/samples.ts';
import {
  buildQuery, outOfOrder, currencyCheck, exchangeEstimate, exchangeHave, exchangeOffers, exchangeQuery, exchangeTag, currencyToEx, currencyNames, defaultFilters, itemProps, q20Factor, estimatePrice, listPrice, matchStat, minFor, normalizeTemplate, pickLeague,
  pseudoTotals, RateLimiter, RateLimitError, statIndexOf, TradeClient, tradeCategory, verdictFor, type FetchLike, type Listing, type TradeData,
} from '../src/main/trade.ts';

const FX = join(__dirname, 'fixtures');
const fx = (name: string) => JSON.parse(readFileSync(join(FX, name), 'utf8'));
const data: TradeData = { stats: fx('data-stats.json'), items: fx('data-items.json'), static: fx('data-static.json'), leagues: fx('data-leagues.json') };
const index = statIndexOf(data);
const prices: PriceTable = { ...emptyPrices(), league: 'Forbidden Rites', divineInEx: 393, ex: { 'Exalted Orb': 1, 'Divine Orb': 393, 'Regal Orb': 1.93, 'Orb of Augmentation': 0.2, 'Orb of Alchemy': 4.2, 'Chaos Orb': 10 } };

const UNIQUE_BELT = `Item Class: Belts
Rarity: Unique
Headhunter
Heavy Belt
--------
Requires: Level 40
--------
Item Level: 82
--------
{ Implicit Modifier — Attack }
20(20-30)% increased Stun Threshold
--------
{ Unique Modifier — Attribute }
+48(40-55) to Strength
{ Unique Modifier — Attribute }
+44(40-55) to Dexterity
{ Unique Modifier — Life }
+56(50-60) to maximum Life
{ Unique Modifier }
When you kill a Rare monster, you gain its Modifiers for 20 seconds
`;

const UNIQUE_STAFF = `Item Class: Quarterstaves
Rarity: Unique
Duality
Runemastered Warding Quarterstaff
--------
Quarterstaff
Physical Damage: 120-250
Critical Hit Chance: 10.00%
Attacks per Second: 1.86
--------
Requires: Level 78
--------
Sockets: S S S
--------
Item Level: 84
--------
20% increased Physical Damage (rune)
50% increased Attack Damage against Rare or Unique Enemies (rune)
Gain 5% of Damage as Extra Damage of all Elements (rune)
--------
{ Implicit Modifier }
+50(40-60) to maximum Runic Ward
--------
{ Unique Modifier — Damage, Physical, Attack }
294(250-300)% increased Physical Damage
{ Unique Modifier — Damage, Critical }
+28(20-30)% to Critical Damage Bonus
{ Unique Modifier — Attack, Speed }
16(10-20)% increased Attack Speed
{ Unique Modifier }
Gain Finality for 0.5 seconds per Combo expended when using Skills
{ Unique Modifier }
Gain 936(800-1000) Guard for 0.5 seconds per Combo expended when using Skills
--------
Corrupted
`;

const CURRENCY = `Item Class: Stackable Currency
Rarity: Currency
Divine Orb
--------
Stack Size: 7/20
--------
Randomises the numeric values of the random modifiers on an item
`;

describe('stat matching', () => {
  const m = (line: string, type: any, cls: string) => matchStat(index, line, type, cls);

  it('normalizes templates like the trade site', () => {
    expect(normalizeTemplate('+92 to maximum Life')).toBe('# to maximum life');
    expect(normalizeTemplate('+37% to [Resistances|Cold Resistance]')).toBe('#% to cold resistance');
    expect(normalizeTemplate('Adds 10 to 273 Lightning Damage')).toBe('adds # to # lightning damage');
  });

  it('maps explicit, implicit, fractured, desecrated, enchant and rune lines to the right group', () => {
    expect(m('+92 to maximum Life', 'explicit', 'Rings')?.ids).toEqual(['explicit.stat_3299347043']);
    expect(m('+8% to all Elemental Resistances', 'implicit', 'Rings')?.ids).toEqual(['implicit.stat_2901986750']);
    const frac = m('Adds 10 to 273 Lightning Damage', 'fractured', 'Crossbows')!;
    expect(frac.ids).toEqual(['fractured.stat_3336890334']);
    expect(frac.value).toBe(141.5); // "Adds # to #" counts the average
    expect(m('+17% to Fire and Chaos Resistances', 'desecrated', 'Amulets')?.ids[0]).toMatch(/^desecrated\.stat_/);
    expect(m('Allocates Cooked', 'enchant', 'Amulets')?.ids[0]).toMatch(/^enchant\.stat_2954116742\|\d+$/);
    expect(m('18% increased Physical Damage', 'rune', 'Crossbows')?.ids).toEqual(['rune.stat_1509134228']);
  });

  it('uses the (Local) variant on weapons and armour, the global one on jewellery', () => {
    expect(m('+143 to Evasion Rating', 'explicit', 'Body Armours')).toMatchObject({ ids: ['explicit.stat_53045048'], local: true });
    expect(m('+143 to Evasion Rating', 'explicit', 'Rings')).toMatchObject({ ids: ['explicit.stat_2144192055'], local: false });
    expect(m('18% increased Attack Speed', 'explicit', 'Crossbows')?.ids).toEqual(['explicit.stat_210067635']);
    expect(m('18% increased Attack Speed', 'explicit', 'Gloves')?.ids).not.toEqual(['explicit.stat_210067635']);
  });

  it('falls back to the opposite wording with a negated value', () => {
    expect(m('48% reduced Duration of Bleeding on You', 'explicit', 'Body Armours')).toMatchObject({ ids: ['explicit.stat_1692879867'], value: -48, negated: true });
  });

  it('keeps every id when the site lists the same text twice', () => {
    expect(m('+30 to Spirit', 'explicit', 'Amulets')?.ids.sort()).toEqual(['explicit.stat_2704225257', 'explicit.stat_3981240776']);
  });

  it('matches every mod line of the samples', () => {
    for (const text of [MAGIC_MACE, RARE_RING, RARE_AMULET, RARE_CROSSBOW, RARE_BODY]) {
      const p = parseItemText(text);
      const f = defaultFilters(p, { data });
      const lines = [...p.mods, ...p.otherMods].flatMap((x) => x.lines);
      for (const l of lines) expect(f.stats.some((s) => s.text === l), l).toBe(true);
    }
  });
});

describe('pseudo totals', () => {
  it('sums resistances like the site (all elemental counts three times)', () => {
    const t = pseudoTotals(parseItemText(RARE_RING));
    expect(t.ele).toBe(8 * 3 + 15);
    expect(t.cold).toBe(23);
    expect(t.str).toBe(12);
  });
  it('splits hybrid resistances and counts Strength into life', () => {
    const t = pseudoTotals(parseItemText(RARE_AMULET));
    expect(t.ele).toBe(37 + 17);
    expect(t.chaos).toBe(17);
    const belt = pseudoTotals(parseItemText(UNIQUE_BELT));
    expect(belt.life).toBe(56 + 2 * 48);
  });
});

describe('default filters', () => {
  const on = (f: ReturnType<typeof defaultFilters>) => f.stats.filter((s) => s.enabled).map((s) => s.statId);

  it('rare ring: category search, total elemental res instead of single lines', () => {
    const f = defaultFilters(parseItemText(RARE_RING), { data });
    expect(f.item.baseType.enabled).toBe(false);
    expect(f.item.category).toMatchObject({ value: 'accessory.ring', enabled: true });
    expect(f.item.ilvl.enabled).toBe(false);
    expect(f.item.corrupted).toEqual({ value: false, enabled: true });
    const res = f.stats.find((s) => s.statId === 'pseudo.pseudo_total_elemental_resistance')!;
    expect(res).toMatchObject({ value: 39, min: 35, enabled: true });
    expect(f.stats.find((s) => s.text === '+15% to Cold Resistance')?.enabled).toBe(false);
    expect(f.stats.find((s) => s.text === '5% increased Light Radius')?.enabled).toBe(false);
    expect(f.stats.find((s) => s.text === '+143 to Evasion Rating')?.enabled).toBe(false); // flat evasion: armour pieces only
  });

  it('rare amulet: skill levels and spirit on at any tier, +3 stays +3', () => {
    const f = defaultFilters(parseItemText(RARE_AMULET), { data });
    const lvl = f.stats.find((s) => s.text === '+3 to Level of all Spell Skills')!;
    expect(lvl).toMatchObject({ enabled: true, min: 3, tier: 1 });
    const spirit = f.stats.find((s) => s.text === '+30 to Spirit')!;
    expect(spirit.enabled).toBe(true);
    expect(spirit.altStatIds).toHaveLength(1);
    expect(f.stats.find((s) => s.text === '+90 to maximum Mana')?.enabled).toBe(false); // T6
    expect(f.stats.find((s) => s.kind === 'enchant')?.enabled).toBe(false);
    expect(on(f)).toHaveLength(4); // spirit, +3 spell skills, spell damage, total elemental res
  });

  it('rare crossbow: any crossbow with that DPS, one DPS filter for a hybrid, low value stats off', () => {
    const f = defaultFilters(parseItemText(RARE_CROSSBOW), { data });
    expect(f.item.baseType).toEqual({ value: 'Gemini Crossbow', enabled: false });
    expect(f.item.category).toMatchObject({ value: 'weapon.crossbow', enabled: true });
    expect(f.item.corrupted).toEqual({ value: true, enabled: false });
    // 288 physical + 267 elemental: neither is 60% of the damage, so total DPS.
    expect(f.item.props.find((p) => p.id === 'dps')).toMatchObject({ enabled: true, value: 555.7, min: 500 });
    expect(f.item.props.filter((p) => p.enabled)).toHaveLength(1);
    expect(f.stats.find((s) => s.text === 'Leeches 7.59% of Physical Damage as Mana')?.enabled).toBe(false); // T1, but low value
    expect(f.stats.find((s) => s.text === 'Adds 24 to 51 Physical Damage')?.enabled).toBe(false);
    expect(f.stats.find((s) => s.text === '109% increased Elemental Damage with Attacks')?.enabled).toBe(true);
    expect(f.stats.find((s) => s.kind === 'rune')?.enabled).toBe(false);
    // Physical leech as life still drives the price: only the other leech stats are low value.
    const life = defaultFilters(parseItemText(RARE_CROSSBOW.replace('of Physical Damage as Mana', 'of Physical Damage as Life')), { data });
    const leech = life.stats.find((s) => s.text === 'Leeches 7.59% of Physical Damage as Life');
    expect(leech?.note ?? 'missing').toMatch(/^T1/);
  });

  it('a top roll of a stat no list knows is on, last in line', () => {
    const txt = RARE_RING.replace('{ Suffix Modifier "of the Penguin"', '{ Prefix Modifier "Regal" (Tier: 1) — Aura }\n30(25-30)% increased Presence Area of Effect\n'
      + '{ Prefix Modifier "Mystic" (Tier: 1) — Caster }\n80(75-89)% increased Spell Damage\n{ Suffix Modifier "of the Penguin"');
    const f = defaultFilters(parseItemText(txt), { data });
    expect(f.stats.find((s) => s.text === '30% increased Presence Area of Effect')).toMatchObject({ enabled: true, note: 'T1' });
    // Room for one stat besides the resistance total: the known valuable stat wins.
    const few = defaultFilters(parseItemText(txt), { data, maxEnabled: 2 });
    expect(few.stats.find((s) => s.text === '80% increased Spell Damage')?.enabled).toBe(true);
    expect(few.stats.find((s) => s.text === '30% increased Presence Area of Effect')?.enabled).toBe(false);
  });

  it('rare body armour: any body armour with that armour value, instead of the armour mods', () => {
    const f = defaultFilters(parseItemText(RARE_BODY), { data });
    expect(f.item.baseType.enabled).toBe(false);
    expect(f.item.category).toMatchObject({ value: 'armour.chest', enabled: true });
    expect(f.stats.find((s) => /reduced Critical Damage Bonus/.test(s.text))?.enabled).toBe(false); // T1, but low value
    expect(f.item.props.find((p) => p.id === 'ar')).toMatchObject({ enabled: true, value: 3075, min: 2767 });
    expect(f.stats.filter((s) => /Armour$/.test(s.text) && s.kind !== 'rune').every((s) => !s.enabled)).toBe(true);
  });

  it('defences and physical DPS are compared at 20% quality, like the site indexes them', () => {
    // Recorded listing: 0% quality, 2479 Armour shown, the site's extended.ar 2975 (x1.2).
    const q0 = RARE_BODY.replace('Quality: +20% (augmented)\n', '').replace('Armour: 3075', 'Armour: 2479');
    expect(q20Factor(parseItemText(q0))).toBeCloseTo(1.2);
    const f = defaultFilters(parseItemText(q0), { data });
    expect(f.item.props.find((p) => p.id === 'ar')).toMatchObject({ enabled: true, value: 2975, min: 2677, text: 'Armour: 2975 (20% quality)' });
    // 10% quality: x1.2/1.1. 20% and over, and catalyst quality, stay as shown.
    expect(itemProps(parseItemText(q0.replace('Armour: 2479', 'Quality: +10% (augmented)\nArmour: 2479'))).ar).toBe(Math.round(2479 * 1.2 / 1.1));
    expect(itemProps(parseItemText(RARE_BODY)).ar).toBe(3075);
    expect(q20Factor(parseItemText(RARE_RING.replace('--------\nRequires', '--------\nQuality (Attack Modifiers): +10% (augmented)\n--------\nRequires')))).toBe(1);
    // A weapon: physical DPS and the physical part of total DPS scale, elemental DPS does not.
    const mace = itemProps(parseItemText(MAGIC_MACE)); // 35-72 physical, 1-50 lightning, 1.20 APS, no quality
    expect(mace.pdps).toBe(Math.round(53.5 * 1.2 * 1.2 * 10) / 10);
    expect(mace.edps).toBe(30.6);
    expect(mace.dps).toBe(Math.round((53.5 * 1.2 + 25.5) * 1.2 * 10) / 10);
    expect(itemProps(parseItemText(RARE_CROSSBOW)).pdps).toBe(288.2); // already 20%
  });

  it('plain Ctrl+C rare: explicit lines are searched too (no tiers)', () => {
    const plain = LIFE_RES_RING.split('\n').filter((l) => !l.startsWith('{')).join('\n')
      .replace(/\((-?[\d.]+)-(-?[\d.]+)\)/g, '').replace('+9% to all Elemental Resistances', '+9% to all Elemental Resistances (implicit)');
    const f = defaultFilters(parseItemText(plain), { data });
    const adv = defaultFilters(parseItemText(LIFE_RES_RING), { data });
    const sum = (x: typeof f) => x.stats.filter((s) => s.enabled).map((s) => [s.statId, s.min]);
    expect(sum(f)).toEqual(sum(adv)); // total elemental res 108 and total life 112, as from the advanced copy
    expect(f.stats.find((s) => s.text === '+112 to maximum Life')).toMatchObject({ statId: 'explicit.stat_3299347043', source: 'explicit' });
  });

  it('fractured and desecrated lines are searched as explicit stats', () => {
    const f = defaultFilters(parseItemText(RARE_CROSSBOW), { data });
    expect(f.stats.find((s) => s.text === 'Adds 10 to 273 Lightning Damage')).toMatchObject({ statId: 'explicit.stat_3336890334', kind: 'explicit', source: 'fractured' });
    expect(f.stats.find((s) => s.text === 'Gain 21 Mana per enemy killed')).toMatchObject({ statId: 'explicit.stat_1368271171', source: 'desecrated' });
    const a = defaultFilters(parseItemText(RARE_AMULET), { data });
    expect(a.stats.filter((s) => s.kind === 'fractured' || s.kind === 'desecrated')).toEqual([]);
  });

  it('low level bases are searched by category', () => {
    const f = defaultFilters(parseItemText(RARE_BODY), { data, baseDropLevel: 20 });
    expect(f.item.baseType.enabled).toBe(false);
    expect(f.item.category?.enabled).toBe(true);
  });

  it('magic item: resolved base + item level, no stats', () => {
    const f = defaultFilters(parseItemText(MAGIC_MACE), { data });
    expect(f.item.baseType).toEqual({ value: 'Temple Maul', enabled: true });
    expect(f.item.ilvl).toMatchObject({ min: 32, enabled: true });
    expect(f.item.rarity.value).toBe('magic');
    expect(on(f)).toEqual([]);
    expect(f.item.props.every((p) => !p.enabled)).toBe(true);
  });

  it('unique: by name, good rolls on (min from the range width), low and fixed rolls off', () => {
    const f = defaultFilters(parseItemText(UNIQUE_BELT), { data });
    expect(f.item.name).toEqual({ value: 'Headhunter', enabled: true });
    expect(f.item.rarity).toEqual({ value: 'unique', enabled: true });
    const st = (t: string) => f.stats.find((s) => s.text === t)!;
    expect(st('+48 to Strength')).toMatchObject({ statId: 'explicit.stat_4080418644', enabled: true, min: 46, note: 'unique roll 53%' });
    expect(st('+56 to maximum Life')).toMatchObject({ enabled: true, min: 55 });
    expect(st('+44 to Dexterity').enabled).toBe(false); // 27% of its range: prices like any copy
    expect(st('20% increased Stun Threshold').enabled).toBe(false); // worst roll
  });

  it('unique weapon: the best rolls on, three at most, runes and fixed lines off', () => {
    // Hand-written in the Ctrl+Alt+C format; the ranges are illustrative.
    const f = defaultFilters(parseItemText(UNIQUE_STAFF), { data });
    const st = (t: string) => f.stats.find((s) => s.text === t)!;
    expect(f.item.props.every((p) => !p.enabled)).toBe(true);
    expect(st('294% increased Physical Damage')).toMatchObject({ enabled: true, min: 289 });
    expect(st('+28% to Critical Damage Bonus')).toMatchObject({ enabled: true });
    expect(st('16% increased Attack Speed')).toMatchObject({ enabled: true, min: 15 });
    expect(st('Gain 936 Guard for 0.5 seconds per Combo expended when using Skills').enabled).toBe(false); // 4th: over the cap
    expect(st('20% increased Physical Damage').enabled).toBe(false); // rune
    expect(on(f)).toHaveLength(3);
  });

  it('min is about 90% of the roll (EE2 rounding)', () => {
    expect(minFor(92, 10)).toBe(82);
    expect(minFor(7.59, 10)).toBe(6.8);
    expect(minFor(3, 10)).toBe(3);
  });
});

describe('items priced only (gems, waystones, tablets...)', () => {
  const GEM = `Item Class: Skill Gems
Rarity: Gem
Fireball
--------
Spell, Projectile, Fire, AoE
Level: 20 (Max)
Quality: +20% (augmented)
--------
Requires: Level 90
--------
Sockets: G G G
--------
Launches a ball.
`;
  const LINEAGE = `Item Class: Support Gems
Rarity: Gem
Ailith's Chimes
--------
Support
--------
Requires: Level 65
--------
Supports Skills.
`;
  const WAYSTONE = `Item Class: Waystones
Rarity: Rare
Desolate Route
Waystone (Tier 14)
--------
Revives Available: 2 (augmented)
Pack Size: +34% (augmented)
Rare Monsters: +28% (augmented)
Waystone Drop Chance: +75% (augmented)
Item Rarity: +17% (augmented)
--------
Item Level: 80
--------
{ Prefix Modifier "Painful" (Tier: 1) }
28(26-30)% increased Monster Damage
{ Suffix Modifier "of Splitting" (Tier: 2) }
Monsters fire 2 additional Projectiles
--------
Can be used in a Map Device, allowing you to enter a Map. Waystones can only be used once.
`;
  const TABLET = `Item Class: Tablet
Rarity: Magic
Delirium Precursor Tablet of Phobia
--------
Item Level: 84
--------
{ Suffix Modifier "of Phobia" (Tier: 1) }
Delirium Encounters in Map are 25(10-30)% more likely to spawn Unique Bosses
`;

  it('a gem: its name as type, no rarity, level, quality and gem sockets', () => {
    const f = defaultFilters(parseItemText(GEM), { data });
    expect(f.item.baseType).toEqual({ value: 'Fireball', enabled: true });
    expect(f.item.rarity.enabled).toBe(false);
    expect(f.item.quality).toEqual({ min: 20, enabled: true });
    expect(f.item.sockets.enabled).toBe(false);
    expect(f.item.props.filter((p) => p.enabled).map((p) => [p.id, p.min])).toEqual([['gem_level', 20], ['gem_sockets', 3]]);
    const q = buildQuery(f) as any;
    expect(q.query.type).toBe('Fireball');
    expect(q.query.filters.type_filters.filters.rarity).toBeUndefined();
    expect(q.query.filters.misc_filters.filters.gem_level).toEqual({ min: 20 });
    expect(q.query.filters.misc_filters.filters.gem_sockets).toEqual({ min: 3 });
    expect(q.query.filters.type_filters.filters.quality).toEqual({ min: 20 });
  });
  it('a Lineage support gem: searched by its name', () => {
    const q = buildQuery(defaultFilters(parseItemText(LINEAGE), { data })) as any;
    expect(q.query.type).toBe("Ailith's Chimes");
    expect(q.query.filters.misc_filters?.filters.gem_level).toBeUndefined();
  });
  it('a waystone: tier in its type, own rarity, juice properties on, its mods off', () => {
    const f = defaultFilters(parseItemText(WAYSTONE), { data });
    expect(f.item.baseType).toEqual({ value: 'Waystone (Tier 14)', enabled: true });
    expect(f.item.category?.enabled).toBe(false);
    expect(f.item.rarity).toEqual({ value: 'rare', enabled: true });
    expect(f.item.ilvl.enabled).toBe(false);
    expect(Object.fromEntries(f.item.props.map((p) => [p.id, p.enabled]))).toEqual({
      map_iir: true, map_packsize: true, map_bonus: false, map_rare_monsters: false, map_revives: false,
      // In the type already.
      map_tier: false,
    });
    expect(f.stats.every((s) => !s.enabled)).toBe(true);
    const q = buildQuery(f) as any;
    expect(q.query.filters.map_filters.filters).toEqual({ map_iir: { min: 15 }, map_packsize: { min: 30 } });
  });
  it('a waystone whose type the site does not list: its category and its tier on their own', () => {
    const f = defaultFilters(parseItemText(WAYSTONE.replace('Waystone (Tier 14)', 'Waystone').replace('--------\nRevives', '--------\nWaystone Tier: 14\nRevives')), { data });
    expect(f.item.baseType.enabled).toBe(false);
    expect(f.item.category).toMatchObject({ value: 'map.waystone', enabled: true });
    expect(f.item.props.find((p) => p.id === 'map_tier')).toMatchObject({ enabled: true, min: 14 });
    expect((buildQuery(f) as any).query.filters.map_filters.filters.map_tier).toEqual({ min: 14 });
  });
  it('a type the trade site does not list: searched by category', () => {
    const f = defaultFilters(parseItemText(TABLET), { data });
    expect(f.item.baseType.enabled).toBe(false);
    expect(f.item.category).toMatchObject({ value: 'map.tablet', enabled: true });
    expect(f.item.rarity).toEqual({ value: 'magic', enabled: true });
  });
});

describe('query', () => {
  it('builds the trade2 search body', () => {
    const f = defaultFilters(parseItemText(RARE_AMULET), { data });
    const q = buildQuery(f) as any;
    expect(q.sort).toEqual({ price: 'asc' });
    expect(q.query.status).toEqual({ option: 'available' });
    expect(q.query.filters.type_filters.filters.category).toEqual({ option: 'accessory.amulet' });
    expect(q.query.filters.misc_filters.filters.corrupted).toEqual({ option: 'false' });
    expect(q.query.stats[0].filters).toContainEqual({ id: 'explicit.stat_124131830', value: { min: 3 } });
    // Spirit has two ids: a "count >= 1" group
    expect(q.query.stats[1]).toMatchObject({ type: 'count', value: { min: 1 } });
    expect(q.query.stats[1].filters).toHaveLength(2);
    expect(q.query.type).toBeUndefined();
    // Any currency: the list price follows the currency similar items are listed in.
    expect(q.query.filters.trade_filters.filters.price).toBeUndefined();
  });
  it('matches the query recorded in the live run (minus flat evasion, now off by default)', () => {
    const f = defaultFilters(parseItemText(RARE_RING), { data });
    const recorded = fx('live-ring-query.json');
    recorded.query.stats[0].filters = recorded.query.stats[0].filters.filter((x: { id: string }) => x.id !== 'explicit.stat_2144192055');
    delete recorded.query.filters.trade_filters.filters.price;
    expect(buildQuery(f)).toEqual(recorded);
  });
});

describe('estimate and verdict', () => {
  const NOW = Date.parse('2026-12-06T12:00:00Z');
  const day = (n: number) => new Date(NOW - n * 86_400_000).toISOString();
  const L = (ex: number, ageDays = 1, account?: string): Listing => ({ amount: ex, currency: 'exalted', ex, indexed: day(ageDays), account: account ?? `a${Math.random()}` });

  it('drops a price-fixing listing far under the rest', () => {
    const ls = [L(1), L(20), L(21), L(22), L(24), L(25)];
    const e = estimatePrice(ls, 30, { now: NOW })!;
    expect(ls[0].ignored).toBe('price fixing?');
    expect(e.low).toBe(20);
    expect(e.confidence).toBe('high');
  });
  it('does not walk the price-fixing cut up a real cheap tier into a dearer one', () => {
    // Blackheart with near-perfect rolls, 2026-12-16: two cheap outliers, a real tier at ~20 ex, then 1 div listings.
    // The cut used to take the median again after each drop, which climbed to 1 div and dropped the 20 ex tier too.
    const ls = [L(3), L(6), L(20), L(20), L(23), L(120), L(196), L(196), L(196), L(196)];
    const e = estimatePrice(ls, 23, { now: NOW })!;
    expect(ls.map((l) => l.ignored)).toEqual(['price fixing?', 'price fixing?', ...Array(8).fill(undefined)]);
    expect(e).toMatchObject({ low: 20, median: 23, high: 196 });
  });
  it('drops several fixers at the bottom against one bar', () => {
    const ls = [L(1), L(1), L(1), L(20), L(21), L(22), L(24)];
    expect(estimatePrice(ls, 30, { now: NOW })!.low).toBe(20);
  });
  it('keeps a cheap listing when there are too few to call it fixing', () => {
    const ls = [L(2), L(4), L(6), L(15)];
    expect(estimatePrice(ls, 4, { now: NOW })!.low).toBe(2);
    expect(ls[0].ignored).toBeUndefined();
  });
  it('ignores stale listings when fresh ones exist, and one seller counts once', () => {
    const ls = [L(5, 40), L(10, 1, 'x'), L(11, 1, 'x'), L(12, 2), L(13, 3)];
    const e = estimatePrice(ls, 5, { now: NOW })!;
    expect(ls[0].ignored).toBe('old listing');
    expect(ls[2].ignored).toBe('same seller');
    expect(e.low).toBe(10);
  });
  it('lowers confidence when every listing is old', () => {
    const e = estimatePrice([L(10, 30), L(10, 31), L(11, 32), L(11, 33), L(12, 34)], 50, { now: NOW })!;
    expect(e.confidence).toBe('low');
  });

  const v = (ls: Listing[], total: number) => verdictFor(estimatePrice(ls, total, { now: NOW }), total, ls, { divineInEx: 400 });
  it('nothing listed: trash', () => {
    expect(v([], 0)).toMatchObject({ kind: 'trash', loosen: true });
  });
  it('listed, but in no currency with a known price: says so, not "nothing listed"', () => {
    const ls: Listing[] = [{ ...L(1), ex: undefined, currency: 'mirror' }, { ...L(1), ex: undefined, currency: 'mirror' }];
    const r = v(ls, 12);
    expect(r).toMatchObject({ kind: 'unpriced', loosen: true });
    expect(r.text).toBe('12 similar listed, none with a known price (priced in mirror): open the search to check.');
  });
  it('listing prices: exalts and divines always, other currencies only with a market price', () => {
    const names = currencyNames(data);
    const toEx = currencyToEx(prices, names);
    expect(toEx(3, 'exalted')).toBe(3);
    expect(toEx(2, 'divine')).toBe(786);
    expect(toEx(2, 'chaos')).toBe(20);
    expect(toEx(1, 'mirror')).toBeUndefined(); // not in the table: left out, not 1 ex
    expect(toEx(1, 'no-such-currency')).toBeUndefined();
    // No market table at all (poe.ninja down): rough fallbacks are not used for listings either.
    const none = currencyToEx(emptyPrices(), names);
    expect(none(1, 'chaos')).toBeUndefined();
    expect(none(1, 'divine')).toBe(emptyPrices().divineInEx); // the fallback rate
  });
  it('under 1 ex: vendor', () => {
    expect(v([L(0.2), L(0.3), L(0.3), L(0.4)], 40).kind).toBe('vendor');
  });
  it('sell: list a bit under the cheapest real listing', () => {
    const r = v([L(20), L(22), L(25), L(26), L(30)], 40);
    expect(r.kind).toBe('sell');
    expect(r.listAt).toEqual({ amount: 19, currency: 'exalted', ex: 19 });
    expect(r.text).toBe('Sell for ~25 ex: list at 19 ex.');
  });
  const D = (div: number, ageDays = 1): Listing => ({ ...L(div * 400, ageDays), amount: div, currency: 'divine' });
  const C = (n: number, currency: string, rate: number): Listing => ({ ...L(n * rate), amount: n, currency });
  it('valuable over a divine, list price in divines when similar items are listed in divines', () => {
    const r = v([D(2), D(2.25), D(2.5), D(2.5), D(3)], 12);
    expect(r.kind).toBe('valuable');
    expect(r.listAt).toMatchObject({ amount: 1.9, currency: 'divine' });
    expect(r.text).toBe('Valuable: ~2.5 div. List at 1.9 div.');
  });
  it('the list price follows the currency similar items are listed in', () => {
    // Listed in exalts at 800-1200 ex: stays in exalts.
    expect(v([L(800), L(900), L(1000), L(1000), L(1200)], 12).listAt).toEqual({ amount: 760, currency: 'exalted', ex: 760 });
    // Mostly in Orbs of Chance (24 ex each): in chance, under the cheapest one (3 chance = 72 ex).
    const r = v([C(3, 'chance', 24), C(4, 'chance', 24), L(100), C(5, 'chance', 24), L(130)], 40);
    expect(r.listAt).toEqual({ amount: 2.5, currency: 'chance', ex: 60 });
    expect(r.text).toBe('Sell for ~100 ex: list at 2.5 chance.');
    // Chaos at 10 ex: 30 chaos listings, list at 28 chaos.
    expect(v([C(30, 'chaos', 10), C(32, 'chaos', 10), C(35, 'chaos', 10), L(340), L(360)], 40).listAt).toEqual({ amount: 28, currency: 'chaos', ex: 280 });
    // A tie: the cheapest listing's currency.
    expect(v([C(2, 'chaos', 10), L(21), L(22), C(3, 'chaos', 10), C(4, 'regal', 6)], 40).listAt?.currency).toBe('chaos');
  });
  it('falls back to exalts when one unit of the market currency is worth more than the price', () => {
    expect(listPrice(20, 400, { currency: 'chance', rate: 24 })).toEqual({ amount: 19, currency: 'exalted', ex: 19 });
    expect(listPrice(30, 400, { currency: 'divine', rate: 400 })).toEqual({ amount: 28, currency: 'exalted', ex: 28 });
    // Under one divine: in exalts, not 0.4 div (160 ex) for a 190 ex target.
    expect(listPrice(200, 400, { currency: 'divine', rate: 400 })).toEqual({ amount: 190, currency: 'exalted', ex: 190 });
  });
  it('tells when the site sorted listings out of order (by our rates)', () => {
    expect(outOfOrder([L(5), L(6), L(6.4), L(11.5), L(11.5)])).toBe(false);
    expect(outOfOrder([L(24), L(24), L(1), L(2)])).toBe(true);
    // Unpriced listings say nothing.
    expect(outOfOrder([L(5), { ...L(1), ex: undefined }, L(6)])).toBe(false);
  });
  it('fewer than 3 results: no price, loosen filters', () => {
    const r = v([L(700000)], 1);
    expect(r.loosen).toBe(true);
    expect(r.listAt).toBeUndefined();
    expect(r.text).toMatch(/too few to price\. Loosen filters\.$/);
  });
  it('list prices people type', () => {
    expect(listPrice(1.93, 400)).toEqual({ amount: 1.5, currency: 'exalted', ex: 1.5 });
    expect(listPrice(0.5, 400).amount).toBe(1);
    expect(listPrice(6000, 400)).toMatchObject({ amount: 14, currency: 'divine' });
  });
});

describe('rate limiter', () => {
  const headers = (h: Record<string, string>) => ({ get: (k: string) => h[k.toLowerCase()] ?? null });
  it('follows the server rules and state', () => {
    let t = 1_000_000;
    const rl = new RateLimiter('search', undefined, () => t);
    rl.update(headers({ 'x-rate-limit-rules': 'Ip', 'x-rate-limit-ip': '5:10:60,15:60:300', 'x-rate-limit-ip-state': '5:10:0,6:60:0' }));
    expect(rl.waitMs()).toBeGreaterThan(10_000); // 5 of 5 in the last 10 s (+1 s margin)
    t += 11_001;
    expect(rl.waitMs()).toBe(0);
  });
  it('long windows do not block short ones', () => {
    const t = 1_000_000;
    const rl = new RateLimiter('search', undefined, () => t);
    rl.update(headers({ 'x-rate-limit-rules': 'Ip', 'x-rate-limit-ip': '5:10:60,600:21600:3600', 'x-rate-limit-ip-state': '1:10:0,100:21600:0' }));
    expect(rl.waitMs()).toBe(0);
  });
  it('Retry-After and active penalties block; long waits throw instead of queueing', async () => {
    const t = 1_000_000;
    const rl = new RateLimiter('fetch', undefined, () => t);
    rl.update(headers({ 'retry-after': '30' }), 429);
    expect(rl.waitMs()).toBe(30_000);
    await expect(rl.acquire(5000, async () => {})).rejects.toThrow(new RateLimitError(30).message);
    const rl2 = new RateLimiter('fetch', undefined, () => t);
    rl2.update(headers({ 'x-rate-limit-rules': 'Ip', 'x-rate-limit-ip': '12:4:10', 'x-rate-limit-ip-state': '13:4:10' }));
    expect(rl2.waitMs()).toBe(10_000);
  });
  it('queues short waits', async () => {
    let t = 0;
    const slept: number[] = [];
    const rl = new RateLimiter('search', [{ max: 1, period: 2, penalty: 0 }], () => t);
    await rl.acquire(5000, async (ms) => { slept.push(ms); t += ms; });
    await rl.acquire(5000, async (ms) => { slept.push(ms); t += ms; });
    expect(slept).toEqual([3000]);
  });
});

describe('leagues and currency', () => {
  it('picks the first softcore league', () => {
    expect(pickLeague(data.leagues.result)).toBe('Forbidden Rites');
    expect(pickLeague(data.leagues.result, 'Runes of Aldur')).toBe('Runes of Aldur');
    expect(pickLeague(data.leagues.result, 'HC Runes of Aldur')).toBe('Forbidden Rites');
  });
  it('currency stacks use the price table, no search', () => {
    const r = currencyCheck(parseItemText(CURRENCY), prices);
    expect(r.source).toBe('ninja');
    expect(r.estimate?.median).toBe(7 * 393);
    expect(r.verdict.kind).toBe('valuable');
  });
});

describe('price check (recorded trade2 answers)', () => {
  function replay(sample: string) {
    const calls: string[] = [];
    const rlHeaders = (policy: string) => ({
      'x-rate-limit-policy': policy, 'x-rate-limit-rules': 'Ip',
      'x-rate-limit-ip': policy.includes('search') ? '5:10:60,15:60:300,30:300:1800' : '12:4:10,16:12:300,50:300:300',
      'x-rate-limit-ip-state': '1:10:0,1:60:0,1:300:0',
    });
    const res = (body: unknown, h: Record<string, string> = {}) => ({
      ok: true, status: 200, headers: { get: (k: string) => h[k.toLowerCase()] ?? null },
      json: async () => body, text: async () => JSON.stringify(body),
    });
    const fetch: FetchLike = async (url, init) => {
      calls.push(`${init?.method ?? 'GET'} ${url}`);
      const d = /\/data\/(\w+)$/.exec(url);
      if (d) return res(fx(`data-${d[1]}.json`));
      if (url.includes('/search/')) return res(fx(`live-${sample}-search.json`), rlHeaders('trade-search-request-limit'));
      if (url.includes('/fetch/')) return res(fx(`live-${sample}-fetch.json`), rlHeaders('trade-fetch-request-limit'));
      throw new Error(`unexpected ${url}`);
    };
    let t = Date.parse('2026-12-06T12:00:00Z');
    const client = new TradeClient({ fetch, cacheDir: mkdtempSync(join(tmpdir(), 'omenry-trade-')), now: () => t, sleep: async (ms) => { t += ms; } });
    return { client, calls };
  }

  it('one search + one fetch, listings in exalts, estimate and verdict, cached on repeat', async () => {
    const { client, calls } = replay('ring');
    const parsed = parseItemText(RARE_RING);
    const filters = await client.defaultFilters(parsed);
    const r = await client.priceCheck(parsed, filters, { prices });
    expect(calls.filter((c) => c.includes('/search/'))).toEqual(['POST https://www.pathofexile.com/api/trade2/search/poe2/Forbidden%20Rites']);
    expect(calls.filter((c) => c.includes('/fetch/'))).toHaveLength(1);
    expect(calls.find((c) => c.includes('/fetch/'))).toMatch(/\/fetch\/[0-9a-f,]+\?query=/);
    expect(r.url).toBe(`https://www.pathofexile.com/trade2/search/poe2/Forbidden%20Rites/${r.queryId}`);
    expect(r.listings).toHaveLength(10);
    expect(r.listings.find((l) => l.currency === 'regal')?.ex).toBeCloseTo(1.93);
    expect(r.listings[0].mods?.length).toBeGreaterThan(0);
    expect(r.estimate?.low).toBeCloseTo(1.93);
    expect(r.verdict.kind).toBe('sell');
    let asked = 0;
    const again = await client.priceCheck(parsed, filters, { prices, beforeSearch: () => { asked++; } });
    expect(again.cached).toBe(true);
    // The result cache answered: no search went out, so none was counted against the market's quota.
    expect(asked).toBe(0);
    expect(calls.filter((c) => c.includes('/search/'))).toHaveLength(1);
    expect(r.listings[0].explicit?.length).toBeGreaterThan(0);
  });

  it('never searches without a name, a type or a category (it would find every item of the rarity)', async () => {
    const { client, calls } = replay('ring');
    const parsed = parseItemText(RARE_RING);
    const filters = await client.defaultFilters(parsed);
    filters.item.baseType.enabled = false;
    if (filters.item.category) filters.item.category.enabled = false;
    await expect(client.priceCheck(parsed, filters, { prices })).rejects.toThrow('Tick the name, the base or the category to search for.');
    expect(calls.filter((c) => c.includes('/search/'))).toHaveLength(0);
  });

  it('few results: loosen filters', async () => {
    const { client } = replay('amulet');
    const parsed = parseItemText(RARE_AMULET);
    const r = await client.priceCheck(parsed, await client.defaultFilters(parsed), { prices });
    expect(r.total).toBeLessThan(3);
    expect(r.verdict.loosen).toBe(true);
  });

  it('surfaces a 429 as "rate limited, retry in Ns"', async () => {
    const fetch: FetchLike = async (url) => {
      if (/\/data\/(\w+)$/.test(url)) return { ok: true, status: 200, headers: { get: () => null }, json: async () => fx(`data-${/\/data\/(\w+)$/.exec(url)![1]}.json`), text: async () => '' };
      return { ok: false, status: 429, headers: { get: (k: string) => (k.toLowerCase() === 'retry-after' ? '42' : null) }, json: async () => ({ error: { code: 3, message: 'Rate limit exceeded' } }), text: async () => '' };
    };
    const client = new TradeClient({ fetch, cacheDir: mkdtempSync(join(tmpdir(), 'omenry-trade-')) });
    const parsed = parseItemText(RARE_RING);
    await expect(client.priceCheck(parsed, await client.defaultFilters(parsed), { prices })).rejects.toThrow('Rate limited, retry in 42s');
    // The limiter now blocks: the next check fails at once, without a request.
    await expect(client.priceCheck(parsed, await client.defaultFilters(parsed), { prices, fresh: true })).rejects.toThrow(/Rate limited, retry in 4[12]s/);
  });
});

describe('Path of Exile 2 1.0', () => {
  it('the three new shield classes search the shield category', () => {
    for (const c of ['Shields', 'Tower Shields', 'Crest Shields', 'Targes']) expect(tradeCategory(c)?.id, c).toBe('armour.shield');
    expect(tradeCategory('Bucklers')?.id).toBe('armour.buckler');
  });

  it('Shadow trap weapons search the trap category', () => {
    for (const c of ['Traps', 'TrapTool']) expect(tradeCategory(c)?.id, c).toBe('weapon.trap');
  });

  /** A trade site whose league list the test changes; counts the data requests. */
  function site(leagues: string[]) {
    const calls: string[] = [];
    const list = { result: leagues.map((id) => ({ id, realm: 'poe2', text: id })) };
    const fetch: FetchLike = async (url) => {
      const d = /\/data\/(\w+)$/.exec(url)![1];
      calls.push(d);
      const body = d === 'leagues' ? structuredClone(list) : fx(`data-${d}.json`);
      return { ok: true, status: 200, headers: { get: () => null }, json: async () => body, text: async () => JSON.stringify(body) };
    };
    return { fetch, calls, list };
  }

  it('picks up the launch league within the hour, and refetches stats and items when the league list changes', async () => {
    const s = site(['Standard', 'Hardcore']); // the live list between Early Access and 1.0
    let t = Date.parse('2026-12-10T12:00:00Z');
    const client = new TradeClient({ fetch: s.fetch, cacheDir: mkdtempSync(join(tmpdir(), 'omenry-trade-')), now: () => t, sleep: async () => undefined });
    expect(await client.league()).toBe('Standard');
    expect(s.calls.sort()).toEqual(['items', 'leagues', 'static', 'stats']);

    s.list.result.unshift(...['Conquerors of Wraeclast', 'HC Conquerors of Wraeclast', 'SSF Conquerors of Wraeclast'].map((id) => ({ id, realm: 'poe2', text: id })));
    s.calls.length = 0;
    t += 30 * 60_000;
    expect(await client.league()).toBe('Standard'); // memory and disk cache still fresh
    expect(s.calls).toEqual([]);
    t += 31 * 60_000;
    expect(await client.league()).toBe('Conquerors of Wraeclast');
    expect(s.calls.sort()).toEqual(['items', 'leagues', 'static', 'stats']);

    s.calls.length = 0;
    t += 61 * 60_000;
    await client.league();
    expect(s.calls).toEqual(['leagues']); // same list: stats and items stay cached for the day
  });

  it('a league set by hand that ended falls back to the current one; a listed one is kept', async () => {
    const s = site(['Conquerors of Wraeclast', 'Standard', 'Hardcore']);
    const client = new TradeClient({ fetch: s.fetch, cacheDir: mkdtempSync(join(tmpdir(), 'omenry-trade-')), sleep: async () => undefined });
    expect(await client.league('Forbidden Rites')).toBe('Conquerors of Wraeclast');
    expect(await client.league('Standard')).toBe('Standard');
  });
});

// Recorded 2026-12-12 on Conquerors of Wraeclast (have exalted + divine, want preserved-jawbone), accounts stripped.
describe('currency exchange (bulk)', () => {
  const answer = fx('live-jawbone-exchange.json');
  const toEx = currencyToEx(prices, currencyNames(data));

  it('finds the trade id of a stackable item by its name', () => {
    expect(exchangeTag(data, 'Preserved Jawbone')).toBe('preserved-jawbone');
    expect(exchangeTag(data, 'Not A Currency')).toBeUndefined();
  });

  it('offers exalts, or divines when one unit is worth a divine or more', () => {
    expect(exchangeHave('preserved-jawbone', 6.5, 62)).toEqual(['exalted']);
    expect(exchangeHave('preserved-jawbone', undefined, 62)).toEqual(['exalted']);
    expect(exchangeHave('mirror', 50_000, 62)).toEqual(['divine', 'exalted']);
    expect(exchangeHave('exalted', 1, 62)).toEqual(['divine']);
    expect(exchangeHave('divine', 62, 62)).toEqual(['exalted']);
    expect(exchangeQuery('preserved-jawbone', ['exalted'])).toEqual({
      engine: 'new', query: { status: { option: 'online' }, have: ['exalted'], want: ['preserved-jawbone'] }, sort: { have: 'asc' },
    });
  });

  it('reads the offers, cheapest unit price first, divines converted', () => {
    const offers = exchangeOffers(answer, 'preserved-jawbone', toEx);
    expect(offers).toHaveLength(61);
    expect(offers[0]).toMatchObject({ pay: 1, currency: 'exalted', get: 1, unitEx: 1 });
    expect(offers.every((o, i) => i === 0 || o.unitEx! >= offers[i - 1].unitEx!)).toBe(true);
    // The site sorts by raw ratio: "1 divine" came first, it is the most expensive here.
    expect(offers.at(-1)).toMatchObject({ currency: 'divine', unitEx: 5 * 393 });
    const est = exchangeEstimate(offers);
    expect(est.cheapestEx).toBe(1);
    expect(est.typicalEx).toBe(2);
  });

  it('skips multi-offer listings, other items and unknown currencies', () => {
    const offers = exchangeOffers({ result: {
      a: { listing: { indexed: '2026-12-12T00:00:00Z', offers: [{ exchange: { currency: 'exalted', amount: 3 }, item: { currency: 'preserved-jawbone', amount: 2, stock: 8 } }] } },
      b: { listing: { offers: [{ exchange: { currency: 'exalted', amount: 1 }, item: { currency: 'preserved-jawbone', amount: 1 } }, { exchange: { currency: 'divine', amount: 1 }, item: { currency: 'preserved-jawbone', amount: 60 } }] } },
      c: { listing: { offers: [{ exchange: { currency: 'exalted', amount: 1 }, item: { currency: 'gnawed-jawbone', amount: 1 } }] } },
      d: { listing: { offers: [{ exchange: { currency: 'mirror', amount: 1 }, item: { currency: 'preserved-jawbone', amount: 1 } }] } },
    } }, 'preserved-jawbone', toEx);
    expect(offers.map((o) => [o.unitEx, o.stock])).toEqual([[1.5, 8], [undefined, 1]]);
    expect(exchangeEstimate([])).toEqual({});
  });

  it('one exchange request, the exchange URL, cached on repeat', async () => {
    const calls: { url: string; body?: string }[] = [];
    const res = (body: unknown, h: Record<string, string> = {}) => ({
      ok: true, status: 200, headers: { get: (k: string) => h[k.toLowerCase()] ?? null }, json: async () => body, text: async () => JSON.stringify(body),
    });
    const fetch: FetchLike = async (url, init) => {
      calls.push({ url, body: init?.body });
      const d = /\/data\/(\w+)$/.exec(url);
      if (d) return res(fx(`data-${d[1]}.json`));
      if (url.includes('/exchange/')) return res(answer, { 'x-rate-limit-rules': 'Ip', 'x-rate-limit-ip': '5:15:60,10:90:300,30:300:1800', 'x-rate-limit-ip-state': '1:15:0,1:90:0,1:300:0' });
      throw new Error(`unexpected ${url}`);
    };
    const client = new TradeClient({ fetch, cacheDir: mkdtempSync(join(tmpdir(), 'omenry-trade-')), sleep: async () => undefined });
    const p = { ...prices, ex: { ...prices.ex, 'Preserved Jawbone': 6.5 } };
    const r = await client.exchangeCheck('Preserved Jawbone', { prices: p });
    const ex = calls.filter((c) => c.url.includes('/exchange/'));
    expect(ex.map((c) => c.url)).toEqual(['https://www.pathofexile.com/api/trade2/exchange/poe2/Forbidden%20Rites']);
    expect(JSON.parse(ex[0].body!).query.have).toEqual(['exalted']);
    expect(r.url).toBe(`https://www.pathofexile.com/trade2/exchange/poe2/Forbidden%20Rites/${answer.id}`);
    expect(r.total).toBe(61);
    expect(r.offers).toHaveLength(10);
    expect(r.cheapestEx).toBe(1);
    expect((await client.exchangeCheck('Preserved Jawbone', { prices: p })).cached).toBe(true);
    expect(calls.filter((c) => c.url.includes('/exchange/'))).toHaveLength(1);
    await expect(client.exchangeCheck('Not A Currency', { prices: p })).rejects.toThrow('not on the currency exchange');
  });
});
