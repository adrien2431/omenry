// 1.0 copies (Ctrl+Alt+C and Ctrl+C) of every item kind the patch added or changed, read against the 1.0 game data.
// Hand-written in the game's format with real bases, affix names, texts and tier ranges from game-data.json.
import { describe, expect, it } from 'vitest';
import { game } from './load.ts';
import { caps, parseItemText, resolveItem, totals, weaponDps, defaultGoal } from '../src/index.ts';

const read = (txt: string) => { const p = parseItemText(txt); return { p, r: resolveItem(game, p) }; };
const ids = (txt: string) => read(txt).r.state!.mods.map((m) => m.id);
const inPool = (pool: string, id: string) => game.inNormalPool(pool, id);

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
Requires: Level 78, 64 Dex, 64 Int
--------
Sockets: S S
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
{ Suffix Modifier "of Improvisation" (Tier: 1) }
35(32-38)% increased Cooldown Recovery Rate for throwing Traps
`;

// Physical damage, attack speed and crit on a trap: RePoE lets traps roll them, the poe2db Traps pool (2026-12-12) does not.
const TRAP_PHYS = `Item Class: Traps
Rarity: Rare
Grim Jaw
Jaw Trap
--------
Trap
Physical Damage: 140-236 (augmented)
Critical Hit Chance: 14.00% (augmented)
Attacks per Second: 2.06 (augmented)
--------
Requires: Level 67, 56 Dex, 56 Int
--------
Item Level: 82
--------
{ Implicit Modifier — Physical }
Physical Damage is Pinning
--------
{ Prefix Modifier "Merciless" (Tier: 1) — Damage, Physical, Attack }
172(170-179)% increased Physical Damage
{ Prefix Modifier "Tempered" (Tier: 2) — Damage, Physical, Attack }
Adds 35(27-41) to 60(46-69) Physical Damage
{ Suffix Modifier "of Acclaim" (Tier: 1) — Attack, Speed }
18(17-19)% increased Attack Speed
{ Suffix Modifier "of Calamity" (Tier: 3) — Attack, Critical }
40(37-46)% increased Critical Hit Chance
`;

const DAGGER = `Item Class: Daggers
Rarity: Rare
Viper Fang
Crescent Dagger
--------
Physical Damage: 105-212 (augmented)
Critical Hit Chance: 24.75% (augmented)
Attacks per Second: 2.21 (augmented)
--------
Requires: Level 79, 99 Dex, 99 Int
--------
Item Level: 82
--------
{ Prefix Modifier "Merciless" (Tier: 1) — Damage, Physical, Attack }
172(170-179)% increased Physical Damage
{ Prefix Modifier "Flaring" (Tier: 1) — Damage, Physical, Attack }
Adds 30(26-39) to 50(44-66) Physical Damage
{ Suffix Modifier "of Unmaking" (Tier: 1) — Attack, Critical }
65(57-66)% increased Critical Hit Chance
{ Suffix Modifier "of Celebration" (Tier: 1) — Attack, Speed }
27(26-28)% increased Attack Speed
{ Suffix Modifier "of Destruction" (Tier: 1) — Damage, Attack, Critical }
+24(23-25)% to Critical Damage Bonus
{ Suffix Modifier "of Nightfall" (Tier: 1) }
+1 to Shade Limit
`;

const ONE_SWORD = `Item Class: One Hand Swords
Rarity: Rare
Blood Edge
Molten Shortsword
--------
Physical Damage: 62-114
Fire Damage: 50-75 (fire)
Critical Hit Chance: 5.00%
Attacks per Second: 1.45
--------
Requires: Level 79, 87 Str, 87 Dex
--------
Item Level: 80
--------
{ Prefix Modifier "Blasting" (Tier: 3) — Damage, Elemental, Fire, Attack }
Adds 50(47-59) to 75(74-97) Fire Damage
{ Suffix Modifier "of War" (Tier: 1) — Attack }
+4 to Level of all Melee Skills
{ Suffix Modifier "of the Vampire" (Tier: 1) — Life, Physical, Attack }
Leeches 9.5(9-9.9)% of Physical Damage as Life
--------
Twice Corrupted
`;

const TWO_SWORD_MAGIC = `Item Class: Two Hand Swords
Rarity: Magic
Merciless Balanced Longsword of Celebration
--------
Physical Damage: 254-342 (augmented)
Critical Hit Chance: 5.00%
Attacks per Second: 1.51 (augmented)
--------
Requires: Level 79, 104 Str, 104 Dex
--------
Item Level: 81
--------
{ Prefix Modifier "Merciless" (Tier: 1) — Damage, Physical, Attack }
175(170-179)% increased Physical Damage
{ Suffix Modifier "of Celebration" (Tier: 1) — Attack, Speed }
26(26-28)% increased Attack Speed
`;

const CLAW = `Item Class: Claws
Rarity: Rare
Raven Talons
Talon Claw
--------
Physical Damage: 43-114
Critical Hit Chance: 5.00%
Attacks per Second: 1.65
--------
Item Level: 75
--------
{ Prefix Modifier "Razor-sharp" (Tier: 3) — Damage, Physical, Attack }
Adds 20(16-24) to 35(28-42) Physical Damage
{ Suffix Modifier "of Legend" (Tier: 1) — Life }
Gain 70(69-84) Life per enemy killed
`;

const BLADED_SPEAR = `Item Class: Spears
Rarity: Magic
Flaring Bladed Spear of Celebration
--------
Physical Damage: 50-90 (augmented)
Critical Hit Chance: 5.00%
Attacks per Second: 1.90 (augmented)
--------
Item Level: 80
--------
{ Implicit Modifier }
Grants Skill: Spear Throw
--------
{ Prefix Modifier "Flaring" (Tier: 1) — Damage, Physical, Attack }
Adds 30(26-39) to 50(44-66) Physical Damage
{ Suffix Modifier "of Celebration" (Tier: 1) — Attack, Speed }
27(26-28)% increased Attack Speed
`;

const WAND = `Item Class: Wands
Rarity: Rare
Dusk Bane
Twisted Wand
--------
Requires: Level 65, 115 Int
--------
Item Level: 82
--------
{ Prefix Modifier "Runic" (Tier: 1) — Damage, Caster }
55(52-57)% more Spell Damage
{ Prefix Modifier "Sorceror's" (Tier: 1) — Caster, Gem }
+3 to Level of all Spell Skills
{ Prefix Modifier "Lich's" (Tier: 1) — Mana, Damage, Caster }
26(25-28)% more Spell Damage
+44(42-45) to maximum Mana
{ Suffix Modifier "of Finesse" (Tier: 1) — Caster, Speed }
29(28-30)% increased Cast Speed
{ Suffix Modifier "of Unmaking" (Tier: 1) — Caster, Critical }
70(60-73)% increased Critical Hit Chance for Spells
{ Desecrated Suffix Modifier "of Amanamu" (Tier: 1) — Elemental }
Enemies Hindered by you take 5(4-7)% increased Elemental Damage
`;

const TIME_LOST = `Item Class: Jewels
Rarity: Rare
Cataclysm Spark
Time-Lost Ruby
--------
Radius: Large
--------
Requires: Level 66
--------
Item Level: 82
--------
{ Prefix Modifier "Grand" }
Upgrades Radius to Large
25% reduced Effect of Small Passive Skills in Radius
{ Prefix Modifier "Blasting" }
Notable Passive Skills in Radius also grant 3(2-3)% increased Area of Effect
{ Suffix Modifier "of Potency" }
20(16-24)% increased Effect of Small Passive Skills in Radius
{ Suffix Modifier "of Regeneration" }
Notable Passive Skills in Radius also grant 4(3-5)% increased Life Regeneration rate
--------
Place into an allocated Jewel Socket on the Passive Skill Tree. Right click to remove from the Socket.
`;

const CHARM = `Item Class: Charms
Rarity: Magic
Evergreen Golden Charm of the Eternal
--------
Lasts 1.00 Second
Consumes 80 of 80 Charges on use
Currently has 80 Charges
Recover 300 Life when Used
--------
Requires: Level 64
--------
Item Level: 80
--------
{ Implicit Modifier }
Used when you Kill a Rare or Unique Enemy
--------
{ Prefix Modifier "Evergreen" (Tier: 1) — Life }
Recover 300(285-350) Life when Used
{ Suffix Modifier "of the Eternal" (Tier: 1) }
65(63-70)% increased Charges gained
--------
Used automatically when condition is met. Can only hold charges while in belt. Refill at Wells or by killing monsters.
`;

const FLASK = `Item Class: Life Flasks
Rarity: Magic
Saturated Ultimate Life Flask of the Sylvan
--------
Quality: +20% (augmented)
Recovers 1656 (augmented) Life over 3.00 Seconds
Consumes 10 of 75 Charges on use
Currently has 75 Charges
--------
Requires: Level 60
--------
Item Level: 82
--------
{ Prefix Modifier "Saturated" (Tier: 1) }
78(76-80)% increased Amount Recovered
{ Suffix Modifier "of the Sylvan" (Tier: 1) }
Gains 0.25 Charges per Second
--------
Right click to drink. Can only hold charges while in belt. Refill at Wells or by killing monsters.
`;

// Essence of the Breach: "+20% to Maximum Quality" as a fractured mod; quality over the old 40% cap.
const BREACH_AMULET = `Item Class: Amulets
Rarity: Rare
Plague Choker
Gold Amulet
--------
Quality (Life and Mana Modifiers): +46% (augmented)
--------
Requires: Level 60
--------
Item Level: 82
--------
{ Implicit Modifier }
15(12-20)% increased Rarity of Items found
--------
{ Fractured Prefix Modifier "Breachlord's" — Quality }
+20% to Maximum Quality
{ Prefix Modifier "Athlete's" (Tier: 1) — Life }
+217(140-159) to maximum Life
{ Desecrated Prefix Modifier "Amanamu's" (Tier: 1) — Defences }
20(15-25)% increased Global Armour, Evasion and Energy Shield
Cannot be Fractured
{ Suffix Modifier "of the Span" (Tier: 1) — Elemental, Fire, Cold, Lightning, Resistance }
+18(17-18)% to all Elemental Resistances
{ Suffix Modifier "of Sabotage" (Tier: 1) — Gem }
+3 to Level of all Trap Skills
{ Desecrated Suffix Modifier }
Desecrated Suffix
--------
Fractured Item
`;

// 1.0 belt prefix "Flasks gain # charges per Second" and the Fine Belt implicit with the same text.
const BELT = `Item Class: Belts
Rarity: Rare
Gloom Cord
Fine Belt
--------
Requires: Level 61
--------
Item Level: 82
--------
{ Implicit Modifier — Flask }
Flasks gain 0.3(0.25-0.33) charges per Second
--------
{ Prefix Modifier "Sylvan" (Tier: 1) — Flask }
Flasks gain 0.6(0.57-0.62) charges per Second
{ Prefix Modifier "Fecund" (Tier: 1) — Life }
+170(160-179) to maximum Life
{ Suffix Modifier "of Tzteosh" (Tier: 1) — Elemental, Fire, Resistance }
+42(41-45)% to Fire Resistance
--------
Corrupted
`;

// 1.0: crit chance rolls on gloves; a rune's crit on gloves is the global stat, its energy shield the local one.
const GLOVES = `Item Class: Gloves
Rarity: Rare
Dread Grip
Sirenscale Gloves
--------
Quality: +20% (augmented)
Energy Shield: 101 (augmented)
--------
Requires: Level 80, 116 Int
--------
Sockets: S S
--------
Item Level: 82
--------
+30 to maximum Energy Shield (rune)
15% increased Critical Hit Chance (rune)
--------
{ Suffix Modifier "of Unmaking" (Tier: 1) — Critical }
38(35-40)% increased Critical Hit Chance
{ Prefix Modifier "Virile" (Tier: 3) — Life }
+125(120-139) to maximum Life
`;

const SANCTIFIED_BODY = `Item Class: Body Armours
Rarity: Rare
Soul Shell
Warlord Cuirass
--------
Quality: +20% (augmented)
Armour: 1500 (augmented)
--------
Requires: Level 80, 151 Str
--------
Sockets: S S S
--------
Item Level: 82
--------
+90 to maximum Life (rune)
+140 to Stun and Ailment Threshold (rune)
--------
{ Prefix Modifier "Prime" (Tier: 1) — Life }
+290(225-250) to maximum Life
{ Prefix Modifier "Impenetrable" (Tier: 1) — Defences }
103(101-110)% increased Armour
{ Suffix Modifier "of the Titan" (Tier: 1) — Attribute }
+32(31-33) to Strength
--------
Sanctified
`;

const PLAIN_DAGGER = `Item Class: Daggers
Rarity: Rare
Viper Fang
Crescent Dagger
--------
Physical Damage: 105-212 (augmented)
Attacks per Second: 2.21 (augmented)
--------
Requires: Level 79, 99 Dex, 99 Int
--------
Item Level: 82
--------
172% increased Physical Damage
Adds 30 to 50 Physical Damage
65% increased Critical Hit Chance
27% increased Attack Speed
Desecrated Suffix
`;

describe('1.0 weapons', () => {
  it('a trap: Traps pool, local added damage in the DPS, trap levels and trap limit read', () => {
    const { p, r } = read(TRAP);
    expect(r.unmatched).toEqual([]);
    expect(r.warnings).toEqual([]);
    const s = r.state!;
    expect(p.itemClass).toBe('Traps');
    expect(s).toMatchObject({ pool: 'Traps', rarity: 'rare', ilvl: 81 });
    expect(p.sockets).toBe(2);
    expect(s.mods.map((m) => m.id)).toEqual(['LocalAddedFireDamageTwoHand9', 'AbyssModTrapUlamanPrefixTrapSurpassingRearmChance', 'GlobalTrapSkillGemLevelWeapon5', 'TrapGlobalLimit2', 'TrapCooldownRecoveryWeapon3']);
    expect(s.mods[1].desecrated).toBe(true);
    expect(s.fixed).toEqual({ base_number_of_traps_allowed: 1 }); // the implicit
    expect(weaponDps(game, s)!.ele).toBeCloseTo((101 + 160) / 2 * game.base(s.base)!.props!.aps!, 6);
  });

  it('a trap with physical, attack speed and crit mods (traps roll the bow attack speed ladder: "of Acclaim" 17-19% is the top)', () => {
    const { r } = read(TRAP_PHYS);
    expect(r.unmatched).toEqual([]);
    const s = r.state!;
    expect(s.mods.map((m) => m.id)).toEqual(['LocalIncreasedPhysicalDamagePercent8', 'LocalAddedPhysicalDamageTwoHand8', 'LocalIncreasedAttackSpeed5', 'LocalIncreasedCriticalStrikeChance4']);
    expect(s.mods.some((m) => m.crafted)).toBe(false); // not mistaken for a same-text essence mod
    const missing = s.mods.filter((m) => !inPool('Traps', m.id)).length;
    if (missing) expect(r.warnings).toContain(`${missing} modifier(s) are not in Omenry's modifier pool for this base yet; odds may be off until Omenry updates.`);
    expect(weaponDps(game, s)!.aps).toBeCloseTo(game.base(s.base)!.props!.aps! * 1.18, 6);
  });

  it('dagger, sword, claw: 1.0 local crit, shade limit, melee levels, twice corrupted', () => {
    const d = read(DAGGER).r;
    expect(d.unmatched).toEqual([]);
    expect(d.state!.pool).toBe('Daggers');
    expect(d.state!.mods.find((m) => m.id === 'LocalIncreasedCriticalStrikeChance6')!.values).toEqual([65]);
    const base = game.base(d.state!.base)!.props!;
    expect(weaponDps(game, d.state!)!.crit).toBeCloseTo(base.crit! * 1.65, 6);
    const sw = read(ONE_SWORD);
    expect(sw.r.unmatched).toEqual([]);
    expect(sw.p.corrupted).toBe(true);
    expect(sw.r.state!).toMatchObject({ pool: 'One_Hand_Swords', corrupted: true });
    expect(ids(CLAW)).toEqual(['LocalAddedPhysicalDamage7', 'LifeGainedFromEnemyDeath8']);
  });

  it('magic names: the base is found in the name (Bladed Spear, the 1.0 name of Sword Spear; Balanced Longsword)', () => {
    const sp = read(BLADED_SPEAR).r.state!;
    expect(game.base(sp.base)!.name).toBe('Bladed Spear');
    expect(sp).toMatchObject({ pool: 'Spears', rarity: 'magic' });
    expect(sp.mods.map((m) => m.id)).toEqual(['LocalAddedPhysicalDamage9', 'LocalIncreasedAttackSpeed8']);
    const ts = read(TWO_SWORD_MAGIC).r.state!;
    expect(game.base(ts.base)!.name).toBe('Balanced Longsword');
    expect(ts.pool).toBe('Two_Hand_Swords');
  });

  it('1.0 wand: more spell damage prefixes, spell level prefix, desecrated suffix', () => {
    const { r } = read(WAND);
    expect(r.unmatched).toEqual([]);
    expect(r.warnings).toEqual([]);
    expect(r.state!.mods.map((m) => `${m.side[0]}:${m.id}`)).toEqual([
      'p:MoreSpellDamageOnWeapon8', 'p:GlobalSpellGemsLevelWeaponPrefix3', 'p:MoreSpellDamageAndManaOnWeapon7',
      's:IncreasedCastSpeed7', 's:SpellCriticalStrikeChance6_', 's:AbyssModWandAmanamuSuffixHinderedEnemiesTakeIncreasedElemental',
    ]);
    expect(defaultGoal(game, r.state!).id).toBe('spell');
  });
});

describe('1.0 jewels, charms, flasks, jewellery', () => {
  it('Time-Lost jewel: "Notable Passive Skills in Radius also grant ..." lines match the data text', () => {
    const { r } = read(TIME_LOST);
    expect(r.unmatched).toEqual([]);
    expect(r.state!.pool).toBe('Time-Lost_Ruby');
    expect(r.state!.mods.map((m) => m.id)).toEqual(['JewelRadiusLargeSize', 'JewelRadiusAreaofEffect', 'JewelRadiusSmallNodeEffect', 'JewelRadiusLifeRegeneration']);
    // Text alone (no affix name) is enough now.
    const noNames = TIME_LOST.replace(/ "[^"]+"/g, '');
    expect(read(noNames).r.state!.mods.map((m) => m.id)).toEqual(['JewelRadiusLargeSize', 'JewelRadiusAreaofEffect', 'JewelRadiusSmallNodeEffect', 'JewelRadiusLifeRegeneration']);
  });

  it('charm and flask: magic names, pools, quality', () => {
    const c = read(CHARM).r;
    expect(c.unmatched).toEqual([]);
    expect(c.state!).toMatchObject({ pool: 'Charms', rarity: 'magic' });
    expect(game.base(c.state!.base)!.name).toBe('Golden Charm');
    const f = read(FLASK).r;
    expect(f.unmatched).toEqual([]);
    expect(f.state!).toMatchObject({ pool: 'Life_Flasks', rarity: 'magic', quality: 20 });
    expect(f.state!.mods.map((m) => m.id)).toEqual(['FlaskIncreasedRecoveryAmount8', 'FlaskFillChargesPerMinute3']);
  });

  it('Essence of the Breach amulet: fractured max quality, quality over 40%, desecrated and unrevealed mods', () => {
    const { p, r } = read(BREACH_AMULET);
    expect(r.unmatched).toEqual([]);
    expect(p.quality).toBe(46);
    expect(p.qualityTags).toEqual(['life', 'mana']);
    expect(p.fractured).toBe(true);
    const s = r.state!;
    expect(s.quality).toBe(46);
    const breach = s.mods.find((m) => m.id === 'EssenceBreach')!;
    expect(breach).toMatchObject({ side: 'prefix', fractured: true, crafted: true });
    expect(s.mods.find((m) => m.id === 'AbyssModAmuletAmanamuPrefixGlobalDefences')).toMatchObject({ desecrated: true, values: [20] });
    expect(s.mods.filter((m) => m.unrevealed)).toHaveLength(1);
    expect(s.mods.filter((m) => m.side === 'prefix')).toHaveLength(3);
    expect(s.mods.filter((m) => m.side === 'suffix')).toHaveLength(3);
    expect(s.fixed).toEqual({ 'base_item_found_rarity_+%': 15 });
  });

  it('belt: the 1.0 flask charge prefix and the Fine Belt implicit (same text) both count', () => {
    const { r } = read(BELT);
    expect(r.unmatched).toEqual([]);
    const s = r.state!;
    expect(s.corrupted).toBe(true);
    expect(s.mods[0].id).toBe('BeltFlaskChargeGeneration5');
    const t = totals(game, s);
    // per minute in the data: (0.6 + 0.3) per second. Not exact: textScales derives the 60x scale from the rounded
    // display range (37 / 0.62 = 59.7), so the prefix counts 35.8 instead of 36.
    expect(t.generate_x_charges_for_any_flask_per_minute).toBeCloseTo(54, 0);
  });
});

describe('1.0 armour', () => {
  it('gloves: crit chance mod, rune crit is the global stat and rune energy shield the local one', () => {
    const { r } = read(GLOVES);
    expect(r.unmatched).toEqual([]);
    expect(r.state!.mods.map((m) => m.id)).toEqual(['CriticalStrikeChance5', 'IncreasedLife8']);
    expect(r.state!.fixed).toEqual({ local_energy_shield: 30, 'critical_strike_chance_+%': 15 });
  });

  it('sanctified body armour: values over the tier range, runes, sockets', () => {
    const { p, r } = read(SANCTIFIED_BODY);
    expect(r.unmatched).toEqual([]);
    expect(p.sockets).toBe(3);
    expect(r.state!).toMatchObject({ sanctified: true, quality: 20, pool: 'Body_Armours_str' });
    expect(r.state!.mods.find((m) => m.side === 'prefix')!.values).toEqual([290]);
    expect(r.state!.fixed).toEqual({ base_maximum_life: 90 }); // "Stun and Ailment Threshold" (1.0 Stone Rune) has no data mod yet
  });

  it('1.0 shield classes: read by the trade check; the engine says the base is not in the data while poe2db has no table', () => {
    for (const [cls, base] of [['Tower Shields', 'Blacksteel Tower Shield'], ['Crest Shields', 'Stoic Crest Shield'], ['Targes', 'Hardwood Targe']]) {
      const txt = [`Item Class: ${cls}`, 'Rarity: Rare', 'Grim Wall', base, '--------', 'Block chance: 26%', 'Armour: 400', '--------', 'Item Level: 78', '--------',
        '{ Prefix Modifier "Virile" (Tier: 5) — Life }', '+70(70-84) to maximum Life', ''].join('\n');
      const { p, r } = read(txt);
      expect(p.itemClass).toBe(cls);
      if (game.base(base)) expect(r.state).toBeDefined();
      else expect(r.warnings[0]).toMatch(new RegExp(`^Unknown base type "${base}"`));
    }
  });
});

describe('other 1.0 classes and copies', () => {
  it("item classes Omenry does not craft say so (Prospero's Coin, augments, wombgifts, fishing rods)", () => {
    for (const [cls, name] of [['Coin', "Prospero's Coin"], ['Augment', 'Soul Core of Vizoma'], ['Wombgifts', 'Mysterious Wombgift'], ['Fishing Rods', 'Fishing Rod'], ['Breachstones', 'Xesht\'s Breachstone']]) {
      const r = resolveItem(game, parseItemText([`Item Class: ${cls}`, 'Rarity: Normal', name, '--------', 'Item Level: 80', ''].join('\n')));
      expect(r.state, cls).toBeUndefined();
      expect(r.warnings, cls).toEqual(['Omenry analyses equipment, jewels, flasks and charms; this item class is not supported.']);
    }
  });

  it('plain Ctrl+C: explicit lines kept for the price check, unrevealed desecrated marked, engine asks for the advanced copy', () => {
    const { p, r } = read(PLAIN_DAGGER);
    expect(p.advanced).toBe(false);
    expect(p.mods).toEqual([]);
    expect(p.plainMods.map((m) => m.lines[0])).toEqual(['172% increased Physical Damage', 'Adds 30 to 50 Physical Damage', '65% increased Critical Hit Chance', '27% increased Attack Speed', 'Desecrated Suffix']);
    expect(p.plainMods[4]).toMatchObject({ unrevealed: true, desecrated: true });
    expect(r.warnings).toEqual(['Copy the item with Ctrl+Alt+C (advanced descriptions) so modifier tiers can be read.']);
    expect(r.state!.pool).toBe('Daggers');
  });
});

describe('Liquid Contempt jewel mods (1.0: fractured)', () => {
  it('"+1 Prefix Modifier allowed" in a suffix slot: 3 prefixes, 1 suffix left', () => {
    const jewel = game.data.bases.find((b) => b.pool === 'Ruby')!;
    const txt = ['Item Class: Jewels', 'Rarity: Rare', 'Grim Spark', jewel.name, '--------', 'Item Level: 82', '--------',
      '{ Fractured Suffix Modifier — }', '+1 Prefix Modifier allowed', ''].join('\n');
    const r = resolveItem(game, parseItemText(txt));
    expect(r.unmatched).toEqual([]);
    expect(r.state!.extraCaps).toEqual({ prefix: 1, suffix: -1 });
    expect(caps(r.state!)).toEqual({ prefix: 3, suffix: 1 });
  });
});
