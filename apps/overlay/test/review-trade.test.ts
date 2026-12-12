// Price check on 1.0 items: stat matching and default filters against 1.0 trade stats. The entries below are copied
// verbatim from https://www.pathofexile.com/api/trade2/data/stats on 2026-12-12 (league Conquerors of Wraeclast).
import { describe, expect, it } from 'vitest';
import { parseItemText } from '@omenry/engine';
import { buildQuery, defaultFilters, isWeapon, matchStat, pickLeague, statIndexOf, tradeCategory, type TradeData, type TradeStatEntry } from '../src/main/trade.ts';

const E = (id: string, text: string): TradeStatEntry => ({ id, text, type: id.startsWith('rune.') ? 'augment' : id.split('.')[0] });
const group = (id: string, entries: TradeStatEntry[]) => ({ id, label: id, entries });
const stats: TradeData['stats'] = {
  result: [
    group('pseudo', [E('pseudo.pseudo_total_life', '+# total maximum Life'), E('pseudo.pseudo_total_elemental_resistance', '+#% total Elemental Resistance')]),
    group('explicit', [
      E('explicit.stat_3299347043', '# to maximum Life'),
      E('explicit.stat_1509134228', '#% increased Physical Damage'),
      E('explicit.stat_587431675', '#% increased Critical Hit Chance'),
      E('explicit.stat_2375316951', '#% increased Critical Hit Chance'),
      E('explicit.stat_709508406', 'Adds # to # Fire Damage'),
      E('explicit.stat_1940865751', 'Adds # to # Physical Damage'),
      E('explicit.stat_210067635', '#% increased Attack Speed (Local)'),
      E('explicit.stat_681332047', '#% increased Attack Speed'),
      E('explicit.stat_124131830', '# to Level of all Spell Skills'),
      E('explicit.stat_586295982', '#% more Spell Damage'),
      E('explicit.stat_3217704906', '#% more Spell Damage'),
      E('explicit.stat_2886964002', '#% more Spell Damage'),
      E('explicit.stat_1010044143', '# to Trap Limit'),
      E('explicit.stat_138409382', 'Traps have #% Surpassing Chance to Rearm'),
      E('explicit.stat_239953100', '# to Level of all Trap Skills'),
      E('explicit.stat_3417757416', '#% increased Cooldown Recovery Rate for throwing Traps'),
      E('explicit.stat_2582079000', 'Has # Charm Slot'),
      E('explicit.stat_1416292992', 'Has # Charm Slot'),
      E('explicit.stat_554899692', '# Charm Slot (Global)'),
      E('explicit.stat_2541588185', '#% increased Duration (Charm)'),
      E('explicit.stat_1256719186', '#% increased Duration (Flask)'),
      E('explicit.stat_3885405204', 'Bow Attacks fire # additional Arrows'),
      E('explicit.stat_1967051901', 'Loads an additional bolt'),
      E('explicit.stat_3891355829|2', 'Upgrades Radius to Large'),
      E('explicit.stat_1060572482', '#% increased Effect of Small Passive Skills in Radius'),
      E('explicit.stat_3391917254', 'Notable Passive Skills in Radius also grant #% increased Area of Effect'),
      E('explicit.stat_1185341308', 'Notable Passive Skills in Radius also grant #% increased Life Regeneration rate'),
      E('explicit.stat_2039822488', '#% to Maximum Quality'),
      E('explicit.stat_731781020', 'Flasks gain # charges per Second'),
    ]),
    group('implicit', [
      E('implicit.stat_1416292992', 'Has # Charm Slot'), E('implicit.stat_731781020', 'Flasks gain # charges per Second'),
      E('implicit.stat_1967051901', 'Loads an additional bolt'), E('implicit.stat_1010044143', '# to Trap Limit'),
    ]),
    group('rune', [E('rune.stat_587431675', '#% increased Critical Hit Chance')]),
  ],
};
const items: TradeData['items'] = {
  result: [{ id: 'weapon', label: 'Weapons', entries: [{ type: 'Masterwork Trap' }, { type: 'Bladed Spear' }, { type: 'Spear' }] },
    { id: 'flask', label: 'Flasks', entries: [{ type: 'Golden Charm' }] }],
};
const data = { stats, items };
const index = statIndexOf(data);

const TRAP = `Item Class: Traps
Rarity: Rare
Doom Snare
Masterwork Trap
--------
Trap
Physical Damage: 43-71
Fire Damage: 101-160 (fire)
Critical Hit Chance: 10.00%
Attacks per Second: 1.70
--------
Item Level: 81
--------
{ Implicit Modifier }
+1 to Trap Limit
--------
{ Prefix Modifier "Cremating" (Tier: 2) — Damage, Elemental, Fire, Attack }
Adds 101(93-119) to 160(142-182) Fire Damage
{ Desecrated Prefix Modifier "Ulaman's" (Tier: 1) }
Traps have 20(15-25)% Surpassing Chance to Rearm
{ Suffix Modifier "of Pyrotechnics" (Tier: 1) — Gem }
+5 to Level of all Trap Skills
{ Suffix Modifier "of Scheming" (Tier: 1) }
+2 to Trap Limit
{ Suffix Modifier "of Fame" (Tier: 3) — Attack, Speed }
21(20-22)% increased Attack Speed
`;

describe('1.0 trade: item classes', () => {
  it('traps are weapons (local stats, DPS filters) in the weapon.trap category', () => {
    expect(isWeapon('Traps')).toBe(true);
    expect(tradeCategory('Traps')?.id).toBe('weapon.trap');
    // every 1.0 equipment class the clipboard can show has a category of /api/trade2/data/filters
    const want: Record<string, string> = {
      Claws: 'weapon.claw', Daggers: 'weapon.dagger', 'One Hand Swords': 'weapon.onesword', 'Two Hand Swords': 'weapon.twosword', Flails: 'weapon.flail',
      Spears: 'weapon.spear', Talismans: 'weapon.talisman', Quarterstaves: 'weapon.warstaff', 'Fishing Rods': 'weapon.rod',
      'Tower Shields': 'armour.shield', 'Crest Shields': 'armour.shield', Targes: 'armour.shield', Bucklers: 'armour.buckler', Foci: 'armour.focus',
      Charms: 'flask.charm', Jewels: 'jewel', 'Map Fragments': 'map.fragment', 'Pinnacle Keys': 'map.bosskey', Breachstones: 'map.breachstone', Relics: 'sanctum.relic',
    };
    for (const [cls, id] of Object.entries(want)) expect(tradeCategory(cls)?.id, cls).toBe(id);
  });

  it('a rare trap: DPS props, local attack speed, trap stats, desecrated mod searched as explicit', () => {
    const f = defaultFilters(parseItemText(TRAP), { data, index });
    expect(f.item.category?.value).toBe('weapon.trap');
    expect(f.item.props.map((p) => p.id)).toEqual(expect.arrayContaining(['pdps', 'edps', 'dps', 'aps', 'crit']));
    expect(f.item.props.find((p) => p.id === 'edps')!.enabled).toBe(true);
    const by = (t: string) => f.stats.find((s) => s.text === t)!;
    expect(by('21% increased Attack Speed').statId).toBe('explicit.stat_210067635'); // (Local)
    expect(by('+5 to Level of all Trap Skills')).toMatchObject({ statId: 'explicit.stat_239953100', enabled: true });
    expect(by('+2 to Trap Limit').statId).toBe('explicit.stat_1010044143');
    expect(by('Traps have 20% Surpassing Chance to Rearm')).toMatchObject({ statId: 'explicit.stat_138409382', kind: 'explicit', source: 'desecrated' });
    expect(by('+1 to Trap Limit')).toMatchObject({ statId: 'implicit.stat_1010044143', kind: 'implicit' });
    const q = buildQuery(f) as any;
    expect(q.query.stats[0].filters.some((x: any) => x.id === 'explicit.stat_239953100')).toBe(true);
  });
});

describe('1.0 trade: stat texts', () => {
  const m = (line: string, cls: string, type: 'explicit' | 'implicit' | 'rune' = 'explicit') => matchStat(index, line, type, cls);

  it('"% more Spell Damage" (three site stats) is searched as any of them', () => {
    expect(m('55% more Spell Damage', 'Wands')!.ids).toEqual(['explicit.stat_586295982', 'explicit.stat_3217704906', 'explicit.stat_2886964002']);
  });

  it('weapon "increased Critical Hit Chance" (the 1.0 local crit) finds both site stats', () => {
    expect(m('65% increased Critical Hit Chance', 'Daggers')!.ids.sort()).toEqual(['explicit.stat_2375316951', 'explicit.stat_587431675']);
    expect(m('15% increased Critical Hit Chance', 'Gloves', 'rune')!.ids).toEqual(['rune.stat_587431675']);
  });

  it('plural on the item, singular on the site: "Has 2 Charm Slots"', () => {
    expect(m('Has 2 Charm Slots', 'Belts', 'implicit')).toMatchObject({ ids: ['implicit.stat_1416292992'], value: 2 });
  });

  it('charm and flask duration: the site qualifies the stat by item kind', () => {
    expect(m('30% increased Duration', 'Charms')!.ids).toEqual(['explicit.stat_2541588185']);
    expect(m('30% increased Duration', 'Life Flasks')!.ids).toEqual(['explicit.stat_1256719186']);
  });

  it('"an additional" and counts: Bow Attacks fire an additional Arrow, Loads 2 additional bolts', () => {
    expect(m('Bow Attacks fire an additional Arrow', 'Bows')).toMatchObject({ ids: ['explicit.stat_3885405204'], value: 1 });
    expect(m('Loads 2 additional bolts', 'Crossbows')).toMatchObject({ ids: ['explicit.stat_1967051901'], value: 2 });
    expect(m('Loads an additional bolt', 'Crossbows', 'implicit')!.ids).toEqual(['implicit.stat_1967051901']);
  });

  it('Time-Lost jewel lines, Essence of the Breach quality, the belt flask charge prefix', () => {
    expect(m('Notable Passive Skills in Radius also grant 3% increased Area of Effect', 'Jewels')!.ids).toEqual(['explicit.stat_3391917254']);
    expect(m('Upgrades Radius to Large', 'Jewels')!.ids).toEqual(['explicit.stat_3891355829|2']);
    expect(m('+20% to Maximum Quality', 'Amulets')!.ids).toEqual(['explicit.stat_2039822488']);
    expect(m('Flasks gain 0.6 charges per Second', 'Belts')).toMatchObject({ ids: ['explicit.stat_731781020'], value: 0.6 });
  });
});

describe('1.0 leagues', () => {
  it('Conquerors of Wraeclast, not its hardcore twin nor Standard', () => {
    const live = [
      { id: 'Conquerors of Wraeclast', realm: 'poe2', text: 'Conquerors of Wraeclast' }, { id: 'HC Conquerors of Wraeclast', realm: 'poe2', text: 'HC Conquerors of Wraeclast' },
      { id: 'Standard', realm: 'poe2', text: 'Standard' }, { id: 'Hardcore', realm: 'poe2', text: 'Hardcore' },
    ];
    expect(pickLeague(live)).toBe('Conquerors of Wraeclast');
    expect(pickLeague(live, 'Rise of the Abyssal')).toBe('Conquerors of Wraeclast');
  });
});
