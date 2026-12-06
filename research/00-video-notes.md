# Notes from the guide video "How to craft in PoE2" (transcript given by the user)

Source: transcript pasted by the user (a minion player/streamer, patch 0.5 era, league "Runes of Aldur").
Everything below is what the video states; cross-check with `01-crafting-mechanics.md`.

## 1. Fundamentals

| Rule | Detail |
|---|---|
| Magic (blue) | max 1 prefix + 1 suffix |
| Rare (yellow) | max 3 prefixes + 3 suffixes |
| Normal (white) | no mod, called a *base* |
| Upgrades | white → magic: Orb of Transmutation · white → rare: Orb of Alchemy · magic → rare: Regal Orb, or a (non-perfect) essence |
| Rarity is one-way | rare never goes back to magic, magic never back to white |
| Add a mod to a rare | Exalted Orb: adds a random prefix OR suffix among open sides |
| Chaos Orb | removes one existing mod and adds a new random one |
| Side forcing by fullness | 3 prefixes + 1 suffix → the next exalt is a guaranteed suffix. This is "the backbone of deterministic crafting": prefixes and suffixes draw from separate pools |
| Resistances | always suffixes, whatever the item class. Attributes are suffixes too |
| No duplicate | the same modifier can't appear twice on one item |
| Hybrid mods | one prefix/suffix carrying two stats (lower max values). e.g. body armour "% armour & evasion + max life" is one prefix, so a separate "+ max life" prefix can still roll |

Golden rule: read the open slots of each side before spending, and deduce what is still possible.

## 2. Item anatomy

- **Item level** (Alt held on hover shows it). Not the level requirement. It decides which mod tiers can roll.
- Each mod tier has an *ilvl requirement*. Rattling Sceptre examples: tier-1 % Spirit needs ilvl 82; "+4 to level of all minion skills" needs ilvl 78. An ilvl 76 sceptre can't roll either. ilvl 82 can roll everything on that base.
- **Base type** decides the defence mods: armour (STR), evasion (DEX), energy shield (INT), and hybrids (armour/evasion, armour/ES, evasion/ES) which also get hybrid defence mods. Suffixes are mostly the same across bases.
  - Grand Bracers (evasion gloves) prefixes: % evasion, hybrid evasion + life, accuracy, flat evasion, life, mana, added cold/fire/lightning/physical to attacks.
- **Mod weights** (shown on craftofexile.com): probability = weight / sum of eligible weights on that side.
  - Rattling Sceptre: every mana tier weighs 1000; tier-1 % Spirit 50; tier-1 "allies in your presence deal % damage" 50; "+4 minion skill levels" 100. Lower tiers of rare mods are easier to hit than the top ones.

## 3. Currency tiers (Greater / Perfect)

- Greater and Perfect orbs carry a **minimum modifier level**: Greater Augmentation = 44, Perfect = 70 (as said in the video). Tiers whose mod level is below the minimum are removed from the pool.
  - Ring example ilvl 75: with Greater Augmentation (min 44) the life mod can only land tier 1/2; mana tiers 1-6 stay in the pool, so mana gets relatively *more* likely while every tier is higher.
  - With Perfect (min 70) on an ilvl-75 ring, life can't roll at all (no life tier ≥ 70 that ilvl 75 allows).
- Use regular orbs on low-ilvl bases, greater/perfect on expensive bases where tier matters.

## 4. Essences

- Normal / Greater essences: magic → rare + one guaranteed ("crafted", teal) mod. Only one such mod per item.
  - Essence of the Body (normal): amulet/boots/gloves/ring → +70-84 max life. The *greater* version does not include rings.
  - Greater Essence of Thawing etc.: armour/belt/jewellery → guaranteed resistance. Blocked if the item already has a mod of that type ("The item already has a mod of this type").
  - Greater Essence of Command: sceptre → "Allies in your presence deal 75-89% increased damage" (prefix). Cost ~1 ex.
- **Perfect essences**: act like a chaos orb with a guaranteed result: remove a random mod, then add the essence mod (e.g. Perfect Essence of the Body: +8-10% increased max life, a prefix). Cheap (~0.5 ex in the video).
  - Trick: if the essence's mod side is FULL, the removal must be on that side (it needs to open a slot there). A prefix essence on an item with 3 prefixes only removes a prefix, protecting suffixes.

## 5. Omens (examples given)

| Omen | Effect stated |
|---|---|
| Dextral Exaltation | next exalt adds only a suffix |
| Sinistral Exaltation | next exalt adds only a prefix |
| Greater Exaltation | next exalt (regular/greater/perfect) adds TWO mods (prefix+suffix in the example). Cost-saver: 1 greater exalt (10 ex) + omen (3 ex) = 13 ex instead of 20 |
| Dextral Necromancy | next desecration adds only a suffix (~3 ex) |
| Sinistral Necromancy | next desecration adds only a prefix |
| Whittling | chaos orb removes the lowest-level modifier (~188 ex) |
| Sinistral Erasure | chaos only touches prefixes (combine with whittling: lowest prefix) |
| Light | next annulment removes only desecrated mods |
| (reveal reroll omen) | at the Well of Souls, reroll the 3 options once (Abyssal Echoes) |
| Sanctification | next Divine Orb sanctifies the item |

## 6. Desecration (Abyss)

- Bones by slot: collarbone → amulet/ring/belt; jawbone → weapons (sceptre example); rib → body armour.
- Tiers: Gnawed (max ilvl 64), Preserved, Ancient (min modifier level 40, expensive), Altered (gives access to "otherworldly"/breach-exclusive mods, ~98 ex).
- If the item has an open slot on the target side, desecration **adds** without removing; on a full item it removes a mod to make room.
- The added mod is **unrevealed**. At the **Well of Souls** you reveal it and pick 1 of 3 random modifiers. Higher bone tiers give higher-tier options.
- Unrevealed mod counts as a mod (for fracturing's 4-mod requirement) but can't be fractured itself.

## 7. Fracturing

- Fracturing Orb: rare item with ≥ 4 mods; locks one random mod forever (chaos, annulment can't remove it).
- Trick: fracture while a desecrated mod is still unrevealed → 4 mods counted, 3 eligible → 1/3 chance to lock the wanted mod instead of 1/4.
- Then loop: annul (fractured mod survives) → desecrate with omen to target a side → reveal; repeat until the wanted mod lands (belt "+2 minion levels" fractured, chasing "minion strikes splash" via Altered Collarbone).

## 8. Other systems (0.5)

- **Distilled emotions / liquids (Delirium)** on jewels work like a perfect essence: remove a random mod, add a guaranteed one (on Sapphire: Diluted Liquid Iron → % energy shield prefix; others: cold damage, chaos damage, cast speed, mana cost as life). Jewel example: 40 ex → 2 div after adding ES.
- **Alloys** (0.5): remove a random mod, add a guaranteed one on a rare. Runic Alloy: ring → max runic ward, amulet → % runic ward, belt → runic ward regen. Mystic Alloy: helmet → spell area, gloves → attack area, boots → flat spirit.
- **Verisium anvil**: gives runic ward to items (seen on boots).
- **Corruption** (Vaal orb): gamble; can add e.g. +minion levels; "double corruption" exists on helmets.
- **Sanctification** (omen + divine orb): multiplies every mod value by a random 78%-122%, item becomes unmodifiable. How +4 sceptres become +5.
- **Hinekora's Lock**: foresee the result of the next currency on the item (hover the orb to preview); any change removes it. ~110 div. Mirror-tier crafting.
- Exceptional bases: items that drop with 2 sockets where normally 1 (very valuable).

## 9. Worked recipes in the video

### A. Budget ring (ilvl 75 Topaz ring, magic with fire res)
1. Augmentation (regular: low-ilvl base) → prefix (got low cold damage).
2. Essence of the Body → rare + guaranteed life (7 ex).
3. Exalt until full (suffixes filled first → last exalt forced to prefix). Option: collarbone desecration (needs Preserved, ilvl > 64; 67 ex at the time, too expensive here).
4. Price check, list (~25-35 ex).

### B. Boots without movement speed: don't craft
Movement speed is the key boot mod. Already-rare boots without it and no open path → exalt/chaos slamming is gambling. Skip.

### C. Hybrid armour/ES body armour (ilvl 73, 2P+2S)
1. Dextral Necromancy + Preserved Rib → desecrated suffix (adds, nothing removed since a slot is open).
2. Reveal: picked 33% cold res.
3. Exalt the open prefix → hit 51 spirit (valuable, sold).
4. Fallback if a bad prefix lands: Perfect Essence of the Body (prefix) on full prefixes → removes a prefix only.

### D. Rattling Sceptre minion weapon (the streamer's profit craft)
1. Buy a magic base ilvl ≥ 78 that already has +4 minion skill levels (weight 100: never roll it yourself). ~12-14 div.
2. Perfect Augmentation → prefix (mana most likely, weight 1000 per tier).
3. Greater Essence of Command → rare + "allies in presence deal % damage" prefix.
4. Now 2P/1S. Every remaining prefix is acceptable → leave it to random. Put the desecration on a suffix: Dextral Necromancy + Preserved Jawbone (not Ancient: too expensive).
5. Omen of Greater Exaltation + Greater Exalted Orb → +1 prefix +1 suffix at once (13 ex instead of 20).
6. Reveal last, once the rest is known: choose the suffix that fits (crit damage for monkey builds, attack speed for attack minions, cast speed if spirit landed).
7. Price check vs trade; ~break-even (sold 15 div vs ~14 div cost).

### E. Jewel (Sapphire, minion)
Distilled emotion that adds % ES (prefix): 50/50 to remove one of the two prefixes; kept minion damage → 40 ex → 2 div.

### F. High-end minion belt
Sinistral Necromancy desecration on a 3-prefix belt (removal forced on a prefix, protects the key suffix) → fracture before revealing (1/3) → fractured +2 minion levels → annul loops + Dextral Necromancy + Altered Collarbone until "minion strikes splash" → exalt for life → whittling + sinistral erasure chaos to reroll the worst prefix.

## 10. Profit crafting method

1. poe.ninja → Builds → current league; filter by class/ascendancy; Ctrl-click several characters and compare their rare items.
2. Find the common pattern (e.g. martial artist boots: evasion/ES hybrid base, runic ward via anvil, "gain deflection rating equal to % of evasion", attributes/resistances; many skip movement speed).
3. Cost = static base cost (stable) + dynamic crafting cost (odds × currency). Price check similar items on trade; list slightly under the comparable.
4. Never publicize the profitable craft (the market saturates). Learning to craft = learning to value drops (e.g. 2-socket exceptional bases).

## 11. Tools mentioned

- craftofexile.com (PoE2 section): mod pool per base with ilvl filter, weights and %, plus an **emulator** to practise (build the item, apply currencies, undo).
- poe.ninja builds (meta demand), the official trade site (pricing).
