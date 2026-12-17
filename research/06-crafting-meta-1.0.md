# Crafting meta, 1.0 (Conquerors of Wraeclast), checked 2026-12-16

League week 1, patch 1.0.0b Hotfix 3 (15 Dec): no hotfix touched crafting. Guides are 3-9 days old; treat routes as early meta.

## Rules the engine relies on (confirmed for 1.0)
- Fracturing Orb: rare with at least 4 fracturable mods; desecrated mods cannot be fractured and do not count.
- One crafted mod per item (essence, Perfect essence, Alloy) and one desecrated mod per item.
- Greater / Perfect minimum mod level: Transmutation and Augmentation 44 / 70; Regal, Exalted and Chaos 35 / 50 (poe2db Stackable_Currency).
- Fluxes turn one random mod to their element (no stacking of one element any more).
- Essence of the Breach and the Contempt jewel liquids now add fractured mods (they take a slot).
- Catalysing Exaltation boosts only the first mod, so skip Greater Exaltation with it.
- Recombinators and Omen of Recombination are gone (0.5); Omen of Corruption no longer drops.

## New in 1.0: Reforging (modelled since 2026-12-17, see docs/1.0-update.md)
- A Forgemark replaces a mod you choose; at the bench each mark becomes a random fractured mod from the item's normal pool.
  Rares only, one reforge per item; an item with a fractured mod cannot be reforged and a reforged item cannot be fractured.
- Tiers: base / Greater (min mod level 35) / Perfect (min mod level 50). Weapons and quivers Crimson / Sanguine / Sovereign Iron;
  armour and belts Scarlet / Incurable / Undying Hide; jewellery Vermilion / Auric / Eternal Gold.
- Bloodvials (Komaki weapons, Eldra armour, Rithva jewellery, Sevira amulet or belt) mark a suffix: a "Bloodforged" mod, min level 65.
- Bench: Varric's Reforging Bench (Act 1 quest Forged in Blood). Keyword text: "Items can hold any number of Forgemarks, but not if they already have a Fractured Modifier".
- Bloodforged pools from RePoE match the community counts: Eldra 17, Rithva 11, Sevira 13 (Komaki 26 in RePoE: its two sceptre mods use a `scepter` tag no sceptre base has).
- Expert trick the planner finds by itself: Scarlet Hide (~1.4 ex) on unwanted suffixes locks them as fractured junk, so later Exalts / Chaos only hit prefixes.
- Still open: whether the new mod keeps the side (assumed yes), whether base materials are capped at item level 64 (assumed no).
- Prices are under poe.ninja's `Forgemarks` type (fetched since this note).

## Expert routes (sources below)
- ES body: Augment + Annul until two T1 mods, Perfect Regal, Flux the resistances, 4th mod, Fracture; then side Exaltation (+ Greater
  Exaltation) on the open side, Annul / Chaos, Whittling + Chaos last; Divine, quality, runes.
- Slot blocking: desecrate a junk mod so the Exalt lands elsewhere, then Omen of Light + Annul, desecrate again (Ancient bone, Echoes).
- One bad mod on a full rare: side Crystallisation + Perfect essence (specific mod), side Erasure + Chaos (any reroll), side Annulment (open slot).
- Martial weapons / wands: Perfect Transmutation + Augmentation, restart if no key damage prefix, Perfect Regal, Perfect Exalts, side Erasure fixes.
  Wand +2 spell levels: Perfect Essence of Sorcery + Sinistral Crystallisation (spell levels are prefixes in 1.0).
- Rings: Perfect Transmutation + Augmentation, Greater Essence of Opulence, Catalysing + side Exaltation + Perfect Exalt, Collarbone + Echoes.
- Corrupt and sanctify last, only below the price you would risk.

## Prices, poe.ninja 2026-12-16 (exalts; divine 193.5)
Hinekora's Lock 43.8k, Omen of Light 1,521, Abyssal Echoes 507, side Annulment ~480, side Erasure ~450, Whittling 445,
Ancient Jawbone 414 / Rib 244 / Collarbone 226, Fracturing 331, Perfect Exalted 236, Perfect Chaos 195, Orb of Annulment 39,
Perfect Augmentation 34, Perfect Regal 22, Greater Chaos 17, Perfect Transmutation 14, Greater Exalted 12. Copied into FALLBACK_EX.

## Sources
- Patch notes (translation): https://github.com/jackietieu/path-of-exile-2-1.0-patch-notes-en ; https://www.exiledbench.com/blog/poe2-1-0-crafting-changes
- Reforging: https://conquestcapped.com/guides/path-of-exile-2/fractured-reforging/ ; https://pathofexile.gg/conquerors-of-wraeclast-reforging-guide/ ; https://poe2db.tw/us/Sovereign_Iron
- Routes: https://guides-factory.com/guides/poe2-body-armour-crafting-guide ; https://guides-factory.com/guides/poe2-ring-crafting-guide ;
  https://bugfree.gg/guides/poe2-crafting-tricks-1-0 ; https://maxroll.gg/poe2/resources/how-to-craft-in-path-of-exile-2 ;
  https://rankedboost.com/path-of-exile-2/crafting/how-to-craft-wands/
- Corruption: https://maxroll.gg/poe2/resources/corruption-outcomes
