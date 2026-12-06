// Verbatim Ctrl+Alt+C samples from Exiled-Exchange-2 parser specs (research/02 §4.3).

export const MAGIC_MACE = `Item Class: Two Hand Maces
Rarity: Magic
Crackling Temple Maul of the Brute
--------
Physical Damage: 35-72
Lightning Damage: 1-50 (lightning)
Critical Hit Chance: 5.00%
Attacks per Second: 1.20
--------
Requires: Level 28, 57 (augmented) Str
--------
Item Level: 32
--------
{ Prefix Modifier "Crackling" (Tier: 7) — Damage, Elemental, Lightning, Attack }
Adds 1(1-4) to 50(46-66) Lightning Damage
{ Suffix Modifier "of the Brute" (Tier: 8) — Attribute }
+8(5-8) to Strength
`;

export const RARE_RING = `Item Class: Rings
Rarity: Rare
Rune Loop
Prismatic Ring
--------
Requires: Level 45
--------
Item Level: 79
--------
{ Implicit Modifier — Elemental, Fire, Cold, Lightning, Resistance }
+8(7-10)% to all Elemental Resistances
--------
{ Prefix Modifier "Vaporous" (Tier: 3) — Defences }
+143(124-151) to Evasion Rating
{ Suffix Modifier "of the Wrestler" (Tier: 7) — Attribute }
+12(9-12) to Strength
{ Suffix Modifier "of Warmth" (Tier: 3) — Mana }
8(8-12)% increased Mana Regeneration Rate
5% increased Light Radius
{ Suffix Modifier "of the Penguin" (Tier: 7) — Elemental, Cold, Resistance }
+15(11-15)% to Cold Resistance
`;

export const RARE_AMULET = `Item Class: Amulets
Rarity: Rare
Brood Locket
Gold Amulet
--------
Requires: Level 60
--------
Item Level: 81
--------
Allocates Cooked (enchant)
--------
{ Implicit Modifier }
18(12-20)% increased Rarity of Items found
--------
{ Prefix Modifier "Lady's" (Tier: 5) }
+30(30-33) to Spirit
{ Prefix Modifier "Gentian" (Tier: 6) — Mana }
+90(90-104) to maximum Mana
{ Prefix Modifier "Incanter's" (Tier: 1) — Damage, Caster }
29(27-30)% increased Spell Damage
{ Fractured Suffix Modifier "of the Ice" (Tier: 2) — Elemental, Cold, Resistance }
+37(36-40)% to Cold Resistance
{ Suffix Modifier "of the Sorcerer" (Tier: 1) — Caster, Gem }
+3 to Level of all Spell Skills
{ Desecrated Suffix Modifier "of Amanamu" (Tier: 1) — Elemental, Fire, Chaos, Resistance }
+17(13-17)% to Fire and Chaos Resistances
--------
Fractured Item
`;

export const RARE_CROSSBOW = `Item Class: Crossbows
Rarity: Rare
Storm Core
Gemini Crossbow
--------
Quality: +20% (augmented)
Physical Damage: 74-231 (augmented)
Lightning Damage: 10-273 (lightning)
Critical Hit Chance: 5.00%
Attacks per Second: 1.89 (augmented)
Reload Time: 0.93 (augmented)
--------
Requires: Level 78, 89 Str, 89 Dex
--------
Sockets: S S
--------
Item Level: 80
--------
45% increased Elemental Damage with Attacks (enchant)
--------
18% increased Physical Damage (rune)
Gain 30 Mana per enemy killed (rune)
--------
{ Implicit Modifier — Attack }
Loads an additional bolt
--------
Grants Skill: Level 18 Cackling Companions
--------
{ Fractured Prefix Modifier "Electrocuting" (Tier: 2) — Damage, Elemental, Lightning, Attack }
Adds 10(1-16) to 273(239-300) Lightning Damage
{ Prefix Modifier "Razor-sharp" (Tier: 3) — Damage, Physical, Attack }
Adds 24(23-35) to 51(39-59) Physical Damage
{ Prefix Modifier "Overpowering" (Tier: 2) — Damage, Elemental, Attack }
109(100-119)% increased Elemental Damage with Attacks
{ Suffix Modifier "of the Drought" (Tier: 1) — Mana, Physical, Attack }
Leeches 7.59(7-7.9)% of Physical Damage as Mana
{ Desecrated Suffix Modifier "of Siphoning" (Tier: 3) — Mana }
Gain 21(21-27) Mana per enemy killed
{ Suffix Modifier "of Acclaim" (Tier: 1) — Attack, Speed }
18(17-19)% increased Attack Speed
--------
Corrupted
--------
Fractured Item
`;

export const RARE_BODY = `Item Class: Body Armours
Rarity: Rare
Hate Pelt
Soldier Cuirass
--------
Quality: +20% (augmented)
Armour: 3075 (augmented)
--------
Requires: Level 65, 121 (unmet) Str
--------
Sockets: S S S
--------
Item Level: 80
--------
54% increased Armour, Evasion and Energy Shield (rune)
--------
{ Prefix Modifier "Impenetrable" (Tier: 1) — Defences }
103(101-110)% increased Armour
{ Prefix Modifier "Hardened" (Tier: 1) — Defences }
+70(70-86) to Armour
41(39-42)% increased Armour
{ Prefix Modifier "Unmoving" (Tier: 2) — Defences }
+256(226-256) to Armour (desecrated)
{ Suffix Modifier "of the Titan" (Tier: 1) — Attribute }
+32(31-33) to Strength
{ Suffix Modifier "of Allaying" (Tier: 3) — Physical, Ailment }
48(50-46)% reduced Duration of Bleeding on You
{ Suffix Modifier "of the Essence" (Tier: 1) }
Hits against you have 44(40-50)% reduced Critical Damage Bonus
--------
Note: ~b/o 10 divine
`;

// Hand-written in the same Ctrl+Alt+C format (real bases, mods and tier ranges from game-data.json) for grading tests.

export const RUNE_HAMMER = `Item Class: One Hand Maces
Rarity: Magic
Fortified Hammer of the Brute
--------
Quality: +10% (augmented)
Physical Damage: 66-80 (augmented)
Fire Damage: 7-11 (fire)
Critical Hit Chance: 5.00%
Attacks per Second: 1.40
--------
Requires: Level 79, 136 Str
--------
Sockets: S
--------
Item Level: 82
--------
Adds 7 to 11 Fire Damage (rune)
--------
{ Suffix Modifier "of the Brute" (Tier: 8) — Attribute }
+7(5-8) to Strength
`;

export const LIFE_RES_RING = `Item Class: Rings
Rarity: Rare
Storm Spiral
Prismatic Ring
--------
Requires: Level 54
--------
Item Level: 82
--------
{ Implicit Modifier — Elemental, Fire, Cold, Lightning, Resistance }
+9(7-10)% to all Elemental Resistances
--------
{ Prefix Modifier "Virile" (Tier: 1) — Life }
+112(100-119) to maximum Life
{ Suffix Modifier "of Tzteosh" (Tier: 1) — Elemental, Fire, Resistance }
+43(41-45)% to Fire Resistance
{ Suffix Modifier "of the Ice" (Tier: 2) — Elemental, Cold, Resistance }
+38(36-40)% to Cold Resistance
`;

export const MAGIC_TOP_MAUL = `Item Class: Two Hand Maces
Rarity: Magic
Heated Tawhoan Greatclub
--------
Physical Damage: 113-153
Fire Damage: 3-6 (fire)
Critical Hit Chance: 5.00%
Attacks per Second: 1.10
--------
Requires: Level 78, 151 Str
--------
Item Level: 82
--------
{ Prefix Modifier "Heated" (Tier: 10) — Damage, Elemental, Fire, Attack }
Adds 3(2-4) to 6(5-7) Fire Damage
`;

export const MAGIC_WEAK_MAUL = MAGIC_TOP_MAUL.replace(/Tawhoan Greatclub/g, 'Temple Maul').replace('113-153', '35-72').replace('Level 78', 'Level 28');

export const NORMAL_BODY = `Item Class: Body Armours
Rarity: Normal
Warlord Cuirass
--------
Armour: 496
--------
Requires: Level 80, 151 Str
--------
Item Level: 82
--------
`;

export const UNIQUE_RING = `Item Class: Rings
Rarity: Unique
Blackheart
Iron Ring
--------
Requires: Level 8
--------
Item Level: 50
--------
{ Implicit Modifier — Damage, Physical, Attack }
Adds 1(1-1) to 4(3-4) Physical Damage to Attacks
--------
{ Unique Modifier — Life }
3(2-3) Life Regeneration per second
{ Unique Modifier — Chaos, Resistance }
+17(15-20)% to Chaos Resistance
--------
`;
