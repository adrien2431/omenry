# 04 - Crafting strategies (PoE2) - recipes, decision rules, breakpoints

Research date: 2026-12-06. Scope: methods, sequencing and decision rules. Raw currency/omen definitions and odds math
are covered by other research files (01-03); this file only restates mechanics where a recipe depends on them.

Convention: `UNVERIFIED` = single non-official source, inferred, or contradicted somewhere. `[0.5]` = valid in the
current 0.5.x ruleset. `[STD-ONLY]` / `[REMOVED]` / `[NERFED]` = flagged as not usable as written in current trade leagues.

---

## 0. Patch status (what "now" means)

| Item | State on 2026-12-06 |
|---|---|
| Live patch | **0.5.5** (0.5.0 "Return of the Ancients", 29 May 2026, league *Runes of Aldur*; 0.5.1-0.5.4 balance patches; 0.5.5 added the *Forbidden Rites* event league) |
| Next | **PoE2 1.0 launches 2026-12-11**, league *Conquerors of Wraeclast*. Full patch notes not published yet. |
| Rule of thumb for the assistant | Ship the 0.5.x ruleset now, tag every recipe with a patch, and re-validate everything on 1.0 notes day. |

### 1.0 crafting previews (interview summary, poe2db Version_1.0.0, 2026-12-03) - all UNVERIFIED until patch notes
- **Crimson Irons** (armour / weapon / jewellery variants, low / mid / endgame tiers, ilvl-restricted): replace a mod with a
  *random fractured* mod from the normal pool. Devs unsure whether omens interact with them.
- **Blood vials ("Blood forging")**, league-only: replace mods with out-of-pool mods (e.g. triggered skills), ~30-40 mods,
  each vial has a group of ~5 possible outcomes.
- A new early currency (usable before character level 30) **upgrades the tier of a chosen mod**.
- Devs call "fracture + chaos spam" the high-end meta and its "biggest wart"; no fix in 1.0. So recipe R10 stays valid.
- Essences may get upgraded later (not in 1.0 as described).
Source: https://poe2db.tw/us/Version_1.0.0

### Core 0.5 rules every recipe depends on (official)
1. **One crafted modifier per item.** "All crafted modifiers are now guaranteed, but items can only have 1 crafted
   modifier at a time. Desecrated modifiers no longer count as crafted modifiers, but items are limited to 1 Desecrated
   modifier." (https://www.pathofexile.com/forum/view-thread/3932540)
   - Crafted = essence mods (normal/greater/perfect/corrupted), Alloy mods. Liquid-emotion jewel mods probably also count: UNVERIFIED.
   - Whether a 2nd essence is *blocked* or *overwrites* the first: maxroll says "you cannot later also use a Perfect
     Essence" (blocked); switchbladegaming says it overwrites. UNVERIFIED - treat as blocked in the planner.
   - Exception: the **Astrid's Creativity** rune ("All Equipment: Can have 1 additional Crafted Modifiers") -> 2 crafted mods (R13).
2. **One desecrated mod per item** (revealed or unrevealed). Exception: Omen of Putrefaction (R12).
3. **Recombinator disabled**, Omen of Recombination deleted. [REMOVED]
4. **Omen of Homogenising Exaltation / Coronation**: drops disabled since 0.4.0, Standard-only in 0.5. [STD-ONLY]
5. **Omen of Corruption** no longer obtainable. [REMOVED]
6. **Fracturing Orb** needs Atlas specialization (Hidden Scars, Cleansed monsters, area 75+; The Immured Fury always drops
   one). Price fell to ~4-5 div (was 70-80 div in early EA). Needs >= 4 mods; picks one random non-desecrated mod.
7. **Sanctify** (Omen of Sanctification + Divine on a rare) multiplies every mod by 0.78-1.22 (0.01 steps) and **rounds up**,
   then locks the item. (patch note quote via https://timesaver.gg/blog/poe2-sanctified-omen-of-sanctification-guide)
8. Greater transmute/augment: min mod level 44. Perfect transmute/augment: min mod level 70. Perfect exalt: min mod level
   50, but a mod whose top tier is below 50 can still roll at that top tier.
9. Perfect Essence of Battle cut to +3 (2H melee / crossbow) and +2 (1H / bow). Was +5 / +3 before 0.5. [NERFED]
   Melee/projectile skill-level mods are capped at +5 on 2H and +4 on 1H. Quiver projectile level is now +1.
10. 0.5.4: Runefather "meta" runes cannot be socketed into corrupted or sanctified items.

---

## 1. Recipe blocks

Fields: Goal | Item classes | Tier | Patch | Preconditions | Steps (action + omens -> why safe/targeted) | Odds | Cost |
Failure branches | Do NOT use when | Source.

Price notes are 0.5.4-0.5.5 trade snapshots and only show the order of magnitude. The divine:exalt rate swung from 100:1 to
709:1 during 0.5. Always re-price.

---

### R01 - +4 minion Rattling Sceptre (desecrated suffix + double exalt finish)
- **Goal**: sceptre with T1 "+4 to Level of all Minion Skills", T1 Allies-in-Presence damage, 2 more good mods, then 2 slams.
- **Item classes**: Sceptre (Rattling Sceptre base for minion builds).
- **Tier**: mid. **Patch**: [0.5] (the one-crafted-mod rule does not bite: only 1 essence used).
- **Preconditions**: ilvl >= 78 (the +4 tier unlocks at 78; +3 at 55); ilvl 82 for top Allies damage (105-119%) and the
  King's spirit tier. Magic sceptre with +4 minion already rolled (buy it, or transmute/augment spam).
- **Steps**:
  1. *Perfect Orb of Augmentation* (if the prefix slot is empty) -> min mod level 70, so the added prefix is top-2-tier.
  2. *Greater Essence of Command* -> magic to rare plus guaranteed "Allies in your Presence deal 75-89% increased Damage".
     It is the only crafted mod, so it stays legal.
  3. *Omen of Dextral Necromancy* + *Preserved Jawbone* -> desecrated **suffix**. Keep it unrevealed for now; the slot is
     reserved, so later slams can't land a bad suffix there.
  4. *Omen of Greater Exaltation* + *Greater Exalted Orb* -> 2 mods at once, min mod level ~35 (greater exalt floor).
     Perfect Exalted Orb instead if the item is already strong (floor 50).
  5. Reveal at the Well of Souls, ideally with *Omen of Abyssal Echoes* (one reroll of the 3 choices).
- **Odds**: reveal is a 3-choice pick from the desecrated suffix pool; Echoes roughly doubles the useful-choice chance.
  Slam odds are weight-based; use Craft of Exile.
- **Cost**: base ~ a few ex to several div depending on +4 and ilvl; greater essence ~1/20 ex; omens + bone ~ low ex.
- **Failure branches**: bad slam -> *Omen of Whittling* + Chaos Orb if the bad mod is the lowest-level mod (R07), else
  *Omen of Sinistral/Dextral Erasure* + chaos. Bad reveal -> *Omen of Light* + Orb of Annulment removes only the desecrated
  mod, then re-desecrate (R11).
- **Do NOT use when**: ilvl < 78 (the +4 tier is impossible); the prefix side already holds an essence mod you want to keep.
  Also not when the base is not +4: the price ladder is +4 >> +3.
- **Optional finish**: R08 sanctify for a ~49% shot at +5 minion levels.
- **Source**: user-supplied guide video (method as described). ilvl data: https://poe2db.tw/us/Sceptres. Rule check:
  https://www.pathofexile.com/forum/view-thread/3932540. Greater Essence of Command text: https://poe2db.tw/us/Essence

### R02 - Guaranteed life on a magic ring via Essence of the Body
- **Goal**: rare ring that is guaranteed to have flat life, built on a good 2-mod magic ring (e.g. res + res).
- **Item classes**: Ring (also amulet, belt, armour pieces with Greater Body).
- **Tier**: budget. **Patch**: [0.5].
- **Preconditions**: magic ring with 1-2 good mods and a free prefix (life is a prefix). **Greater Essence of the Body is not
  listed for rings**; the normal Essence of the Body gives 70-84 life on rings. Greater Body covers belt, body, helmet and
  shield (100-119) and amulet, boots and gloves (85-99). Re-check the exact ring values on poe2db: UNVERIFIED.
- **Steps**: 1) Essence of the Body (magic -> rare + life). 2) Exalt the remaining slots, or desecrate with a Collarbone.
- **Why safe**: an essence upgrades magic to rare without removing anything, so both existing mods survive.
- **Failure**: if the ring already has a flat-life prefix, the essence can't add a second mod of the same group. Check
  before buying (UNVERIFIED whether it errors or is simply unusable).
- **Do NOT use when**: the ring needs a better life roll than the normal-essence tier (use perfect transmute/augment
  fishing instead), or a crafted slot is needed later for something rarer.
- **Source**: user-supplied guide video. Essence slots: https://www.switchbladegaming.com/path-of-exile-2/essence-crafting/
  and https://mobalytics.gg/poe-2/profile/lolcohol/guides/essence-guide-poe-2

### R03 - Perfect essence "side-full" replacement (with or without Crystallisation)
- **Goal**: add a high-value essence mod (e.g. +3 attack levels, +5 spell levels, Hysteria movement speed) to a rare
  without random collateral damage.
- **Item classes**: any rare with a perfect or corrupted essence available.
- **Tier**: mid to high. **Patch**: [0.5].
- **Rule**: a perfect or corrupted essence removes one mod and adds its own. If the essence's side (prefix or suffix) is
  full, it removes a mod *from that side*. On a 6-mod item it always removes from the side it adds to.
- **Steps (targeted variant)**:
  1. Make the essence side the only side that can lose a mod: either have that side full with exactly 1 bad mod (1/3
     random among 3 if not isolated), or
  2. Use *Omen of Sinistral/Dextral Crystallisation* -> the essence removes only a prefix/suffix. Example: 3 perfect
     suffixes + 1 bad prefix + Sinistral Crystallisation + a prefix perfect essence = the bad prefix is replaced deterministically.
  3. Fractured mods are never removed, so fracture + full side + crystallisation can isolate a single removable mod.
- **Odds**: 1 / (number of removable mods on the affected side), or 100% when isolated.
- **Cost**: perfect essences 10-55 ex. Crystallisation omens priced separately (see 02/03).
- **Failure**: if a good mod is removed, there is no recovery except re-rolling that side (chaos + Erasure omen).
- **Do NOT use when**: the item already has a crafted mod you need to keep (1-crafted-mod rule), unless Astrid's
  Creativity is socketed (R13). Also not when the target already has a mod of the same group (e.g. +levels).
- **Worked example (m_chrono)**: rare staff with cast speed + crit + 1 junk suffix, suffixes full, no +levels mod ->
  Perfect Essence of Sorcery (+5 spell levels) removes a random suffix: 1/3 to hit the junk one.
- **Source**: https://mobalytics.gg/poe-2/guides/ssf-crafting ;
  https://mobalytics.gg/poe-2/profile/paintmaster/guides/recoup-chronomancer-gear-crafting-guide ; user-supplied video.

### R04 - Sinistral Necromancy on a 3-prefix item forces a prefix replacement
- **Goal**: re-roll the worst prefix through a 3-choice desecrated reveal instead of a blind chaos.
- **Item classes**: weapons, armour and jewellery (pick the bone that matches the item).
- **Tier**: mid. **Patch**: [0.5].
- **Rule**: on a full side, a bone removes a random mod of that side and adds a desecrated mod of the same side. With
  *Omen of Sinistral Necromancy*, the desecration must be a prefix, so on a 3-prefix item one of the 3 prefixes is removed.
- **Steps**: 1) Sinistral Necromancy + Preserved bone. 2) Reveal (+ Abyssal Echoes). 3) If bad: Omen of Light + Annul, repeat.
- **Odds**: 1/3 that the removed prefix is the bad one (1/2 if one prefix is fractured; 100% if two are fractured or the
  others can't be hit). Reveal: choose 1 of 3.
- **Do NOT use when**: two good prefixes and no fracture -> 2/3 to lose a good mod. Exalt into an open suffix instead, or
  fracture first.
- **Warning**: desecration can replace a mod with a *weaker duplicate of the same family* (poe-vault).
- **Source**: user-supplied video; https://www.poe-vault.com/poe2/news/this-poe2-crafting-mistake-could-ruin-your-best-items ;
  https://mobalytics.gg/poe-2/guides/abyss-crafting

### R05 - 1/3 fracture using an unrevealed desecrated mod (or Mark of the Abyssal Lord)
- **Goal**: fracture one specific mod with better odds than 1/4.
- **Item classes**: any that can take a desecration (weapons, armour, jewellery).
- **Tier**: mid to high (Fracturing Orb ~4-5 div in 0.5).
- **Patch**: [0.5]. Confirmed in 2025 and 2026 guides (fubgun Sep 2025, +7 wand Jun 2026).
- **Preconditions**: item with exactly 3 real mods including the target, plus one free slot.
- **Steps**:
  1. Get the target + 2 others (fewer "real" mods is better: 4 mods is the minimum to fracture).
  2. Add a 4th mod that **cannot be fractured**: a desecrated mod via any bone (leave it unrevealed), or Essence of the
     Abyss ("Mark of the Abyssal Lord"; use crystallisation if it must replace a side).
  3. Fracturing Orb -> it picks among the 3 non-desecrated mods: 1/3.
  4. Then reveal or remove the desecrated mod (Omen of Light + Annul), or let a later desecration replace the Mark (a
     later desecration always replaces the Mark).
- **Odds**: 1/3 versus 1/4. With only 4 mods there is no way to go below 1/3.
- **Failure**: wrong mod fractured -> the item usually becomes a cheap base for a different craft; sell it as a fractured base.
- **Do NOT use when**: the target mod is cheap to chaos-spam directly, or a fractured base with the mod is cheaper on trade.
- **Source**: user-supplied video; https://mobalytics.gg/poe-2/profile/fubgun/guides/crafting-guide-for-lightning-arrow-deadeye ;
  https://mobalytics.gg/poe-2/guides/ssf-crafting ; https://timesaver.gg/blog/poe2-fracturing-orb-guide

### R06 - Fractured mod + annul loop + Altered Collarbone for Breach "otherworldly" jewellery mods
- **Goal**: ring, amulet or belt with a fractured core mod plus an otherworldly desecrated mod (e.g. minion "of
  Coherence / of Ravaging / of Multitudes", spell extra-damage "Storm Chaser's / Fire Breather's", Archon mods).
- **Item classes**: Ring, Amulet, Belt.
- **Tier**: high (Altered Collarbone ~7 div).
- **Patch**: [0.5] (Breach and Genesis Tree rework).
- **Steps**:
  1. Fracture the core mod (R05).
  2. Annul down to the fractured mod + few others. The fracture can't be annulled, so the loop is safe.
  3. Altered Collarbone (side omen as needed) -> reveal with Abyssal Echoes for the otherworldly mod.
  4. Bad reveal -> Omen of Light + Annul (removes only the desecrated mod), repeat step 3.
  5. Fill the rest with exalts and an essence.
- **Odds**: share of otherworldly mods inside the Altered Collarbone reveal pool: UNVERIFIED (not published). Treat it as a gamble.
- **Do NOT use when**: the build doesn't use the otherworldly mod families; without a fractured anchor (each Light retry
  is expensive).
- **Source**: user-supplied video; https://poe2db.tw/us/Altered_Collarbone ; https://mobalytics.gg/poe-2/guides/breach

### R07 - Isolation chaos: Whittling and Sinistral/Dextral Erasure
- **Goal**: re-roll exactly one bad mod on an otherwise finished item.
- **Item classes**: all.
- **Tier**: high (Whittling and Erasure omens are expensive; maxroll: "many divines").
- **Patch**: [0.5].
- **Rules**:
  - *Omen of Whittling*: the Chaos Orb removes the **lowest mod-level** mod (level requirement of its tier, not its tier
    rank). The UI highlights it: orange = certain, light yellow = tie (random among the tied mods).
  - *Omen of Sinistral/Dextral Erasure*: the chaos removes only a prefix/suffix. On a 6-mod item the add is then forced to
    the same side.
- **Steps**:
  1. Alt-check mod levels.
  2. If the bad mod is the unique lowest -> Whittling + chaos (Greater/Perfect chaos to raise the floor of the new mod).
  3. Else make it the only removable mod of its side (fracture the others, or it is the only mod on that side) -> Erasure + chaos.
- **Gotcha**: low-level but valuable mods (e.g. +2 minion on helmets is level 41, +2 melee on gloves is level 41) are prime
  Whittling victims. Never Whittle such items.
- **Video claim**: "Whittling + Sinistral Erasure on one chaos". If both apply, the chaos removes the lowest-level *prefix*.
  Plausible from the omen texts, but stacking is UNVERIFIED.
- **Source**: https://maxroll.gg/poe2/resources/how-to-craft-in-path-of-exile-2 ;
  https://mobalytics.gg/poe-2/guides/isolation-crafting ; https://mobalytics.gg/poe-2/guides/omen-crafting

### R08 - Sanctify to push a +4 sceptre (or any integer "+levels" mod) to +5
- **Goal**: exceed the max roll on a finished item.
- **Item classes**: any finished rare. Best on items whose key mod is a small integer.
- **Tier**: high (final step on an expensive item). **Patch**: [0.5]; mechanic reworked in 0.5.0.
- **Rule**: every mod x U(0.78..1.22, step 0.01), **rounded up**, then the item is locked.
- **Math for +4**: ceil(4 x m) = 5 iff m >= 1.01 -> 22 of 45 outcomes = **~49%**. The minimum is ceil(3.12) = 4, so the mod
  can never drop. Other % mods can drop up to 22%.
- **Steps**: finish everything first (quality, sockets, runes; meta runes can't be socketed after sanctify) -> Omen of
  Sanctification + Divine Orb.
- **Do NOT use when**: the item's value comes from near-max % rolls that would lose more than the integer gains; or more
  crafting is planned. Most crafting methods are blocked afterwards.
- **UNVERIFIED**: whether "+X to Level of all Minion Skills" is scalable by sanctify. The video says yes; some
  integer/unscalable mods are immune to corruption scaling.
- **Source**: user-supplied video; https://timesaver.gg/blog/poe2-sanctified-omen-of-sanctification-guide (0.5.5-verified page)

### R09 - Jewels with Liquid Emotions (perfect-essence-like) and 5-line jewels
- **Goal**: rare jewel with chosen mods; a 5-mod jewel via Potent Liquid Contempt.
- **Item classes**: Ruby, Emerald, Sapphire jewels (normal Emotions); Time-Lost jewels (Ancient Emotions).
- **Tier**: budget (Diluted, Paranoia, Envy, ...) to high (Potent Contempt, Ferocity).
- **Patch**: [0.5] (still listed Oct 2026).
- **Rule**: a Liquid Emotion on a rare jewel **removes a random mod and adds a specific one**, like a perfect essence.
  Jewels have only one tier per mod, so ilvl doesn't matter.
- **Key emotions**:
  - Potent Liquid Contempt: "+1 Suffix or Prefix Modifier allowed" -> 5-line jewel.
  - Potent Liquid Ferocity: "(40-60)% increased Effect of Suffixes or Prefixes".
  - Concentrated Isolation: +1% to max res.
  - Ancient Potent Melancholy: Time-Lost radius to Very Large.
- **Steps (5-line)**:
  1. Get a 4-mod rare jewel with 3-4 good mods.
  2. Apply Contempt (it removes a random mod).
  3. Exalt into the newly allowed slot.
  4. Apply the specific emotions last for missing mods (each removes a random mod). Use crystallisation-like side control
     only if confirmed: whether essence omens work on emotions is UNVERIFIED.
- **Odds**: removal is uniform over removable mods. Fracture a key jewel mod first to protect it (fracture rules apply).
- **Do NOT use when**: the jewel already has a crafted mod you need (if emotions count as crafted: UNVERIFIED).
- **Source**: https://mobalytics.gg/poe-2/guides/distilled-emotions ; 5-line methods:
  https://mobalytics.gg/poe-2/profile/gl1tch3d-uhqo2k/guides/the-ultimate-5-line-jewel-craft-guide-3-methods (fetched
  page body empty; content UNVERIFIED)

### R10 - Fracture + chaos spam (the endgame meta)
- **Goal**: lock the hardest or most valuable mod, then chaos-spam the second core mod on a minimal item.
- **Item classes**: all. Archetypes: +levels weapons, %mana amulet, mana-regen ring, +3 projectile quiver/amulet.
- **Tier**: high to mirror-tier. **Patch**: [0.5]; devs confirm it stays in 1.0.
- **Steps**:
  1. Fracture the rarest mod (R05) or buy a fractured base.
  2. Annul down to fracture + 1 (fewer mods = the chaos re-rolls the slot you care about).
  3. Chaos spam (Greater/Perfect chaos to cut low tiers) until the 2nd core mod hits.
  4. Fill with side-forced exalts. Use Crystallisation + perfect essence for the third key mod, desecration for the last.
  5. Optional: *Essence of the Breach* gives jewellery 40% quality; with *Catalysing Exaltation* it biases the slam (R15).
- **Odds**: per chaos = weight(target) / total weight of the eligible pool. Can be 300+ chaos for T1 spirit (fubgun).
- **Do NOT use when**: the fractured mod is common (wasted fracture); the budget can't absorb a long chaos spam.
- **Source**: https://mobalytics.gg/poe-2/profile/perra/guides/poe2-crafting-guide ;
  https://mobalytics.gg/poe-2/profile/fubgun/guides/crafting-guide-for-lightning-arrow-deadeye ;
  https://www.poe-vault.com/poe2/guides/currency-and-crafting ; https://poe2db.tw/us/Version_1.0.0

### R11 - Desecration loop: Necromancy + lord omens + Abyssal Echoes + Omen of Light
- **Goal**: the best possible last mod, with retries.
- **Item classes**: all (bone by class).
  - Jawbone: weapons, quivers. Rib: armour. Collarbone: rings, amulets, belts. Cranium: jewels.
  - Vertebrae: body armour (per timesaver; UNVERIFIED).
- **Tier**: budget (single reveal) to high (Light retries).
- **Patch**: [0.5]. 0.5.3 merged some desecrated mods and made Abyss bosses always drop desecrated currency.
- **Steps**:
  1. Pick the bone quality.
     - Gnawed: ilvl <= 64.
     - Preserved: any ilvl.
     - Ancient: min mod level 40. Use it on the final slot when budget allows.
  2. Side omen: *Sinistral/Dextral Necromancy*.
  3. Optional lord omen to force a lord's mod family on weapons and jewellery:
     - *Blackblooded* = Kurgal.
     - *Liege* = Amanamu.
     - *Sovereign* = Ulaman.
  4. Reveal at the Well of Souls with *Abyssal Echoes* active (one reroll of the 3).
  5. Bad -> *Omen of Light* + Orb of Annulment removes only the desecrated mod -> back to step 1.
- **Sequencing rule**: desecrate *before* slamming when you want the open slot reserved, and reveal *after* the slams. A
  reveal done later sees the final item and is not affected by later slams.
- **Example**: Blackblooded on a phys weapon gives a very high chance of "110-154% increased Physical Damage / 15% reduced
  Attack Speed" (m_chrono).
- **Do NOT use when**: the item can't afford a bad reveal and there are no Light omens (budget). Then reveal before investing.
- **Source**: https://maxroll.gg/poe2/resources/abyss ; https://mobalytics.gg/poe-2/guides/abyss-crafting ;
  https://mobalytics.gg/poe-2/profile/paintmaster/guides/recoup-chronomancer-gear-crafting-guide

### R12 - Omen of Putrefaction league-start boots (6 desecrated mods)
- **Goal**: 6-mod boots with no regal, essence or exalt spend.
- **Item classes**: boots (works on any gear, but boots and helmets have small pools, so you get good coverage).
- **Tier**: budget, league start. **Patch**: [0.5].
- **Steps**:
  1. Quality to 20% and add the socket(s) first: the omen **corrupts** the item.
  2. Omen of Putrefaction + bone -> all 6 mods desecrated and unrevealed.
  3. Reveal each slot, picking 1 of 3 every time.
- **Why it works**: each reveal sees 3 of the remaining pool. Helmets have only 8 prefixes, so the 3rd prefix reveal
  shows 3 of the last 6.
- **Do NOT use when**: you need essence mods (e.g. 30% movement speed via Hysteria); corrupted items can't be crafted further.
- **Source**: https://mobalytics.gg/poe-2/guides/league-start-gearing-guide ; https://mobalytics.gg/poe-2/guides/ssf-crafting

### R13 - Two crafted mods with Astrid's Creativity (+7 staff / +5 wand caster weapon)
- **Goal**: two crafted mods on one item (e.g. Greater Essence of Seeking crit + Transcendent or Celestial Alloy).
- **Item classes**: any equipment with an augment socket (rune is "All Equipment").
- **Tier**: high. **Patch**: [0.5]. Transcendent Alloy was removed from foci/wands in 0.5.2 and restored in 0.5.3.
- **Steps (paintmaster staff)**:
  1. Magic staff with +7 levels (or wand with +5), any prefix.
  2. Greater Essence of Seeking -> rare + spell crit. This is crafted mod #1.
  3. Socket Astrid's Creativity.
  4. *Omen of Sinistral Crystallisation* + Transcendent Alloy -> cast speed + extra cold; any prefix is removed, so the
     suffixes are safe. Alloys count as essences for crystallisation omens per the guide.
  5. Desecrate a prefix, reveal mana on purpose -> the **mana mod blocks itself** from the next slams (R14b).
  6. *Omen of Greater Exaltation* + Perfect Exalt -> 2 good prefixes.
  7. Omen of Light + Annul removes the mana -> Ancient Jawbone + Echoes for the 3rd prefix.
  8. Swap Astrid's for the final rune. Removing the rune keeps both crafted mods: UNVERIFIED but implied by every guide.
- **Do NOT use when**: the item is corrupted or sanctified (0.5.4: the rune can't be socketed); the socket is needed for a
  better rune during crafting.
- **Source**: https://poe2db.tw/us/Astrids_Creativity ;
  https://mobalytics.gg/poe-2/profile/bigdaddygaming/guides/0-5-7-wand-crafting-guide ;
  https://mobalytics.gg/poe-2/profile/paintmaster/guides/recoup-chronomancer-gear-crafting-guide

### R14 - "Numbers game" profit crafting (many cheap bases)
- **Goal**: currency profit by mass-producing sellable rares.
- **Item classes**: Rings, Amulets (strong low-ilvl pools), martial weapons, boots.
- **Tier**: budget to mid. **Patch**: [0.5].
- **Steps (perra template)**:
  1. Buy or loot many good-ilvl normal bases.
  2. Perfect transmute + perfect augment -> top-2-tier first mods (min level 70).
  3. Throw away bases with bad first mods.
  4. Essence (rare + guaranteed 3rd mod) -> exalts -> desecration finish.
  5. Sell every usable result. Price-check before each expensive step.
- **Decision**: continue only if price(next state) x P(success) > the step's cost plus the current resale value.
- **Source**: https://mobalytics.gg/poe-2/profile/perra/guides/poe2-crafting-guide ;
  https://maxroll.gg/poe2/resources/how-to-craft-in-path-of-exile-2

### R14b - Desecrated "blocker" (reveal a junk mod on purpose to shrink the slam pool)
- **Goal**: raise the odds of the next exalts by occupying a high-weight junk mod family with a desecrated copy.
- **Steps**:
  1. Desecrate the side, then reveal the most common junk mod (e.g. flat mana on caster weapons; accuracy on gloves).
  2. Slam: that mod family can't roll again.
  3. Omen of Light + Annul removes the blocker.
  4. Re-desecrate for a real mod.
- **Patch**: [0.5]. **Tier**: mid to high (needs Light omens).
- **Source**: https://mobalytics.gg/poe-2/profile/bigdaddygaming/guides/0-5-7-wand-crafting-guide ;
  https://mobalytics.gg/poe-2/profile/paintmaster/guides/recoup-chronomancer-gear-crafting-guide

### R15 - Catalyst-biased jewellery slams (Essence of the Breach + Catalysing Exaltation)
- **Goal**: raise the chance of slamming a tag-matched mod (life, mana, attack, caster, minion) on rings and amulets.
- **Item classes**: Ring, Amulet (catalysts only apply to jewellery). 12 jewel catalysts were added in 0.5. Catalysts come
  from the Genesis Tree. 0.5.2 added the Necrotic Catalyst (minion quality on rings and amulets).
- **Tier**: mid. **Patch**: [0.5].
- **Steps**:
  1. Catalyst quality to 20%, or to 40% with Essence of the Breach (pv_mf). Whether Breach-essence quality stacks with
     catalyst-type quality: UNVERIFIED.
  2. *Omen of Catalysing Exaltation* (+ Sinistral/Dextral Exaltation to narrow the side) + exalt.
  3. All quality is consumed.
- **Odds**: the bias size is unpublished ("still possible to miss").
  - Strongest when the side has one tag-matching mod: +X life is the only life prefix on rings.
  - With Greater Exaltation, the quality only affects the first of the 2 mods.
- **Source**: https://maxroll.gg/poe2/resources/how-to-craft-in-path-of-exile-2 ; https://mobalytics.gg/poe-2/guides/omen-crafting ;
  https://www.poe-vault.com/poe2/druid/shaman/mana-flare-build-guide (ring/amulet craft section)

### R16 - Lightning Arrow bow (fubgun) - fracture crit, chaos flat, Liege desecration, crystallised perfect essences
- **Goal**: endgame bow: crit fractured, T2+ elemental flat, Amanamu prefix, +levels / attack speed suffixes.
- **Item classes**: Bow. **Tier**: high.
- **Patch**: Sep 2025 (0.3). Partially [NERFED] for 0.5: step 5 stacks 3 perfect essences (Electricity, Haste, Battle),
  which breaks the 1-crafted-mod rule. In 0.5, keep only one perfect essence, or two with Astrid's Creativity. Perfect
  Battle on a bow is now only +2.
- **Steps (0.5-adapted)**:
  1. ilvl 81+ base: 3 mods with crit + an unrevealed desecrated (or Abyss Mark) -> Fracturing Orb (1/3, R05).
  2. Annul down to fracture + 1.
  3. Chaos spam for T2+ elemental flat.
  4. *Omen of the Liege* + *Sinistral Necromancy* + Preserved Jawbone, reveal with Echoes.
  5. *Dextral Exaltation* + exalt (suffix).
  6. *Dextral Crystallisation* + one perfect essence for the 3rd prefix or a key suffix (pick the most valuable crafted mod).
  7. Exalt the rest.
- **Source**: https://mobalytics.gg/poe-2/profile/fubgun/guides/crafting-guide-for-lightning-arrow-deadeye

### R17 - Movement-speed boots with Essence of Hysteria + Sinistral Crystallisation
- **Goal**: 30% movement speed (corrupted Hysteria essence, prefix) on boots with 3 good suffixes.
- **Item classes**: Boots. **Tier**: high (Hysteria ~400 ex in 0.5.4). **Patch**: [0.5].
- **Steps**:
  1. Boots with 3 good suffixes (resists, deflection, ...) and any prefixes.
  2. *Omen of Sinistral Crystallisation* + Essence of Hysteria -> it removes only a prefix and adds MS.
  3. Fill or replace prefixes with *Sinistral Necromancy* + Preserved Rib + Echoes. Alternatively exalt, then a second
     crystallised essence, but that is blocked by the 1-crafted rule without Astrid's.
- **Note**: the boots-native 35% MS tier needs ilvl 82 (30% at 65). Hysteria is a crafted mod, so it blocks other essences.
- **Do NOT use when**: you can buy native 35% MS boots cheaper. Fubgun's old boots recipe used Horror + Hysteria together:
  [NERFED] in 0.5 (two crafted mods).
- **Source**: https://mobalytics.gg/poe-2/guides/ssf-crafting ;
  https://mobalytics.gg/poe-2/profile/fubgun/guides/crafting-guide-for-lightning-arrow-deadeye

### R18 - Corrupted-essence finish on gloves/helmet/body (Horror, Hysteria, Delirium)
- **Goal**: unique corrupted-essence mods.
  - Gloves: Horror (100% socketed item effect) or Hysteria (25-29% crit bonus).
  - Helmet: Hysteria (+1 minion).
  - Body: Delirium (random notable). Belt: Insanity.
- **Tier**: mid to high (Horror ~230 ex, Delirium 90-100, Insanity 15-20; 0.5.4 prices).
- **Patch**: [0.5]. Essence of Hysteria on foci was nerfed in 0.5.
- **Steps**: build the item on the opposite side first, then *Crystallisation* omen + corrupted essence on the side you
  want replaced. It is the item's single crafted mod.
- **Source**: https://mobalytics.gg/poe-2/profile/lolcohol/guides/essence-guide-poe-2 ;
  https://timesaver.gg/blog/poe2-0-5-crafting-guide

### R19 - Alloy finish (Transcendent / Celestial / Runefather's / Runebinder's / Swift)
- **Goal**: guaranteed high-value weapon suffix via an Alloy (13 alloys exist). An alloy replaces a mod like a perfect essence.
- **Transcendent Alloy suffix**:
  - Staves: 39-47% cast speed + extra cold.
  - Foci and wands: 26-31% (removed from them in 0.5.2, back in 0.5.3).
  - Martial weapons: 15-20% increased physical damage + 7-10 all attributes.
  - Price ~1 div.
- **Steps**: full or near-full item -> *Dextral Crystallisation* + Transcendent Alloy (the alloy suffix replaces a suffix).
  Alloys count as crafted mods; crystallisation works on them per m_chrono.
- **Patch**: [0.5]. **Tier**: mid to high.
- **Source**: https://poe2db.tw/us/Transcendent_Alloy ;
  https://mobalytics.gg/poe-2/profile/paintmaster/guides/recoup-chronomancer-gear-crafting-guide

### R20 - Meta runes to widen a class's mod pool
- **Goal**: unlock off-pool mods, or a 4th suffix, during crafting.
  - Serle's Triumph: +1 suffix allowed (socket-bound).
  - Uhtred's Sidereus: boots can roll Chronomancy mods.
  - Kolr's Hunt: gloves can roll Marksman mods.
  - Vorana's Carnage: helmets can roll Berserking mods.
  - Thrud's Might: weapons can roll Destruction mods.
  - Medved's Tending: body armours can roll Soul mods.
  - Katla's Gloom: gloves can roll Decay mods.
  - Cadigan's Epiphany: gloves, converts augment sockets into a jewel socket.
- **Rules**: limit 1 Runefather augment; not on corrupted or sanctified items (0.5.4).
- **Open question (UNVERIFIED)**: do pool-unlock mods stay when the rune is removed after crafting? For the +1 suffix rune
  they are socket-bound, so removing it likely removes the extra slot.
- **Patch**: [0.5] (Runes of Aldur, may not survive 1.0). **Tier**: high.
- **Source**: https://poe2db.tw/us/Runes ; https://mobalytics.gg/poe-2/guides/runes-of-aldur

### R21 - Staff +5/+6 levels "gamble" (budget caster weapon)
- **Goal**: cheap endgame staff: +5/6 element levels, a damage prefix, spell crit, cast speed.
- **Tier**: budget. **Patch**: [0.5].
- **Steps**:
  1. Magic staff with +5/6 levels at ilvl 70+.
  2. Perfect Aug if there is no prefix (bin it on mana).
  3. Greater Essence of Seeking -> rare + spell crit.
  4. *Dextral Necromancy* + bone, unrevealed (reserves the suffix).
  5. *Greater Exaltation* + Greater Exalt (two prefixes).
  6. If 2 damage prefixes and no mana -> reveal with Echoes, hoping for cast speed. Otherwise recraft: Light retries cost
     more than a fresh base.
- **Source**: https://mobalytics.gg/poe-2/profile/paintmaster/guides/recoup-chronomancer-gear-crafting-guide

### R22 - Budget phys martial weapon (SSF template)
- **Goal**: +levels phys weapon.
- **Patch**: [0.5]-adapted. The original stacked Greater Abrasion + Perfect Battle; under 0.5 that is 2 crafted mods,
  so it is [NERFED] unless Astrid's is used.
- **Steps (0.5)**:
  1. Transmute/augment until T1-T2 %phys.
  2. Greater Essence of Abrasion (flat phys) OR plan Perfect Battle as the single crafted mod; regal instead if Battle is the plan.
  3. *Greater Exaltation* + *Dextral Exaltation* + Greater Exalt.
  4. Desecrate (Sinistral) for hybrid %phys/accuracy, with Blackblooded if a phys-heavy outcome is wanted.
  5. Perfect Essence of Battle to replace a suffix (only if no essence was used in step 2).
- **Source**: https://mobalytics.gg/poe-2/guides/ssf-crafting

### R23 - Opportunistic "underfilled rare" upgrade
- **Goal**: cheap upgrades by buying rares with 2 good mods and open slots, then finishing them.
- **Steps**:
  1. Trade search: high core mods + empty prefix/suffix + no crafted mod.
  2. Fill open slots with desecration (Echoes) and slams.
  3. Use a perfect essence on a full side to replace junk (R03).
- **Rule (m_chrono)**: "Before crafting anything, check the price of the finished item to find out if crafting is even worth it."
- **Patch**: [0.5]. **Tier**: budget.
- **Source**: https://mobalytics.gg/poe-2/profile/paintmaster/guides/recoup-chronomancer-gear-crafting-guide

### R24 - Low-ilvl base to thin the pool
- **Goal**: exclude unwanted high tiers or mods by using a base whose ilvl is just above the needed tier.
- **Examples**: boots only gain useful new tiers at 71 and 82, so a 71-81 base has nearly the same useful pool, costs less,
  and has fewer weights for junk T1s. Rings: all-res tops out at 68.
- **Patch**: [0.5]. **Tier**: budget. **Caveat**: Perfect/Greater currency floors interact with this (floor 70/44/50).
- **Source**: https://mobalytics.gg/poe-2/guides/league-start-gearing-guide ;
  https://maxroll.gg/poe2/resources/how-to-craft-in-path-of-exile-2 ; poe2db class pages.

### Deprecated or invalid recipes (keep for detection; tell the user why)
| Recipe | Why invalid in 0.5 | Source |
|---|---|---|
| Blood Mage amulet (Recombinator step + Homogenising) | Recombinator removed; Homogenising is Standard-only | https://mobalytics.gg/poe-2/guides/blood-mage-amulet-craft |
| +3 melee crit amulet (Recombinator) | same | https://mobalytics.gg/poe-2/guides/crafting-gg-3-melee-skill-crit-amulet |
| Attack Breach ring, step 4 (Homogenising) | Standard-only omen | https://mobalytics.gg/poe-2/guides/attack-breach-ring-craft |
| Cast-speed Blood Mage gloves (Homogenising) | Standard-only omen | https://mobalytics.gg/poe-2/guides/cast-speed-blood-mage-gloves-craft |
| fubgun quiver / gloves / helmet / boots (Homogenising, Hysteria + Horror) | Standard-only omen; 2 crafted mods | https://mobalytics.gg/poe-2/profile/fubgun/guides/crafting-guide-for-lightning-arrow-deadeye |
| perra 2H mace (greater + 3 perfect essences, Dec 2025) | 1-crafted-mod rule; Battle +5 -> +3 | https://mobalytics.gg/poe-2/profile/perra/guides/craft-two-handed-mace-for-herald-chaining |
| Talisman (Greater Abrasion + Perfect Ice + Perfect Battle) | 1-crafted-mod rule | https://mobalytics.gg/poe-2/guides/talisman-craft |
| Budget Reap staff (Homogenising + Dextral) | Standard-only omen | https://mobalytics.gg/poe-2/guides/reap-staff-budget-craft |
| Omen of Corruption to skip the "nothing happens" Vaal outcome | omen not obtainable | https://maxroll.gg/poe2/resources/corruption-outcomes |
| Desecrated instant-leech mods | removed in 0.5 | https://www.pathofexile.com/forum/view-thread/3932540 |

Count: **25 recipe blocks** (R01-R24 + R14b), of which **22 are valid in 0.5**. R16 and R22 are kept only in 0.5-adapted
form, and R17's old variant is nerfed. 10 deprecated recipes are listed above.

---

## 2. General decision rules (for the planner)

1. **Price the finished item first.** Expected value of a step = P(success) x price(success) + P(fail) x salvage - step cost.
   Stop when it is negative; sell the intermediate state.
2. **Hardest mod first.** Lock the rarest or most expensive mod early: fracture, a bought magic base, or an essence. Cheap,
   high-weight mods come last.
3. **Use the deterministic tools before the random ones.** Essence and alloy (guaranteed) -> side-forced exalt ->
   desecration with a 3-choice reveal -> blind exalt/chaos.
4. **Control the side.** Before any slam, essence, chaos, annul or desecration, count open and full slots per side.
   - A full side redirects: an exalt goes to the other side, a perfect essence or bone removes from its own side.
   - Add a Sinistral/Dextral omen whenever both sides are open.
5. **Isolate removals.** Removal steps (perfect essence, annul, chaos, bone on a full side) should have exactly one
   removable candidate.
   - Fractured mods can't be removed.
   - Use side omens.
   - Whittling hits the lowest mod level.
6. **One crafted, one desecrated.** Plan which mod uses the single crafted slot (the most valuable guaranteed mod) and when
   the desecrated slot is used. A blocker or dummy desecration can be removed later with Omen of Light.
7. **Reserve slots with unrevealed desecrations** before slamming, and reveal last.
8. **Block junk families** by revealing a junk desecrated mod before slams, then Light it away (R14b).
9. **Use the strongest tier of currency on the last slots** (Perfect exalt floor 50; Ancient bone floor 40). Use cheap
   currency while a step can still fail.
10. **Finish order**: quality and sockets -> meta rune crafting -> sanctify or corrupt (both lock the item; runes can't be
    socketed after in 0.5.4).
11. **Omen of Greater Exaltation needs 2 open slots**. Combined with Catalysing Exaltation, only the first mod is biased.
12. **The fracture needs 4+ mods**; make the 4th a desecrated or Mark dummy for 1/3.
13. **Don't Light-loop cheap items.** If the item before the reveal costs less than ~Light + annul + bone, recraft from a
    fresh base (paintmaster rule).

---

## 3. ilvl breakpoints (top or critical tiers, poe2db 0.5)

| Class | Mod -> ilvl needed |
|---|---|
| Sceptre | +3 minion 55; **+4 minion 78**; Allies-in-presence damage top (105-119%) 82; spirit top 82 |
| Wand | +4 spell levels 78; +5 elemental spell levels 81; %element damage 81; spell damage 80; cast speed 80; spell crit 76 |
| Staff | +5-6 spell levels 78; +7 elemental spell levels 81 |
| Focus | +2 spell levels 41 |
| Bow | %phys top (170-179) 82; +4 projectile 81; elemental flat top 81; phys flat top 75; attack speed top 37; crit 73; surpassing (additional) arrow 82 |
| Crossbow | +5 projectile 81 |
| Spear | +4 melee & projectile 81; attack speed top 77 |
| 2H mace / quarterstaff / talisman | +5 melee 81 |
| 1H mace | +4 melee 81 |
| Quiver | +1 projectile 5; surpassing arrow 80; projectile speed top 82; crit 72-74 |
| Amulet | +3 spell / minion / melee / projectile levels 75; %life 75; all-res top (18%) 80; single res top (41-45%) 82; cast speed top (25-28%) 66 |
| Ring | all-res top (15-16%) 68 |
| Belt | life top (150-174) 65 |
| Boots | 30% MS 65; **35% MS 82**; chaos res top 81; single res top 82 |
| Gloves | +2 melee 41; attack speed top 60; hybrid %def+life 78; attack flat damage top 75; accuracy top 76 |
| Helmet | +2 minion 41; life top 65; hybrid 78 |
| Body armour | life top (200-214) 80; ES top 79; spirit top 78 |
| Jewels | one tier per mod: ilvl irrelevant |

Content ilvls: waystone T1 = area level 65, T7 = 71, T11 = 75, T15/16 ~ 79-82. Bones: Gnawed only on ilvl <= 64.
Sources: https://poe2db.tw/us/Modifiers (class pages, attribute subpages such as Boots_dex for armour) ;
https://mobalytics.gg/poe-2/guides/league-start-gearing-guide

---

## 4. Per-class "what matters" summaries

- **Sceptre (minion / spirit)**: +minion levels (78 for +4) > Allies-in-presence damage (Greater Essence of Command) > spirit.
  Finish with R08 sanctify.
- **Wand / Staff / Focus**: +levels (element or all) is the anchor, plus cast speed (Transcendent Alloy) and spell crit
  (Greater Essence of Seeking). Mana is the junk mod to block (R13, R14b). Use Astrid's for 2 crafted mods.
- **Martial weapons**: %phys, flat phys, hybrid %phys/accuracy, +levels. Perfect Battle is now +3 (2H) / +2 (1H) and uses
  the crafted slot. Use Blackblooded for phys desecrations; Transcendent Alloy martial = %phys + attributes.
- **Bow / Crossbow / Quiver**: crit + elemental flat + projectile levels; surpassing arrow on quivers (ilvl 80-82).
  Fracture crit (fubgun).
- **Amulet**: +3 levels (75), %life / %mana, all-res, cast speed. %mana has the lowest weight, so it is the best fracture
  target (pv_mf). Use Essence of the Breach quality + catalysts.
- **Ring**: life, resistances (normal Essence of the Body for life; resist greater essences), mana regen, otherworldly
  Breach mods via Altered Collarbone. Rings have strong low-ilvl pools: good perfect-transmute profit targets.
- **Belt**: life (65), resistances; Essence of Insanity (corrupted) as the crafted slot.
- **Boots**: movement speed is mandatory (native 35% at 82 or Hysteria 30% prefix), then resistances and
  deflection/defences. Putrefaction for league start.
- **Gloves**: attack speed, flat damage, crit bonus (Hysteria), socketed-item effect (Horror), +2 melee (41, Whittling
  victim). Accuracy is the junk mod to block.
- **Helmet**: +2 minion (41) or +1 via Hysteria, ES/life hybrids (78), resistances.
- **Body armour**: life (80), ES (79), spirit (78); Delirium essence = random notable.
- **Jewels**: no ilvl; Liquid Emotions as guaranteed mods; Contempt for 5 lines; Ferocity for effect; Time-Lost with Ancient emotions.

---

## 5. Profit-crafting methodology

1. **Find demand**: poe.ninja builds page (top ascendancies, their main-skill gear) -> which item and mod set is in
   demand -> trade search for that exact set (count + pseudo filters) to get a sell price and listing depth.
2. **Base cost vs dynamic cost**:
   - *Base cost* = the starting item (magic or fractured base). Base prices jump at ilvl breakpoints, so buy the lowest
     ilvl that unlocks the target tier (R24).
   - *Dynamic cost* = the expected currency to finish, summed over steps as cost / P(success). Include retries (Light,
     Echoes) and failure salvage value.
   - Craft only if sell price x fill-rate > base cost + dynamic cost + time.
3. **Simulate** the step odds on Craft of Exile 2 (weights, tags, the slam pool after blockers) before buying.
4. **Volume over variance** at low budget: the numbers game (R14) on rings and amulets, with perfect transmute/augment,
   selling every usable result.
5. **Check after each step**: the intermediate item is sellable. Sell if price(now) > EV(continue).
6. **Currency inflation ladder** (league start to late): hoard and convert Abyssal Echoes -> Whittling / Light ->
   Hinekora's Lock -> Mirror. Omen prices rise over the league, so early omens are worth more as inventory than as inputs.
7. The divine:exalt rate is volatile (100:1 to 709:1 in 0.5). The assistant must re-price from live data
   (poe.ninja / trade API), never from constants.
Sources: https://mobalytics.gg/poe-2/profile/perra/guides/poe2-crafting-guide ;
https://mobalytics.gg/poe-2/guides/league-start-gearing-guide ;
https://maxroll.gg/poe2/resources/how-to-craft-in-path-of-exile-2

---

## 6. Common mistakes (to detect and warn about)

1. Using a 2nd essence, alloy or corrupted essence on an item that already has a crafted mod (0.5 rule) without Astrid's.
2. Desecrating an item that already has a desecrated mod (revealed or not): impossible. Light it first.
3. Bone on a full side without a side omen: it removes a random mod from that side, maybe a good one. A desecration can
   also replace a mod with a weaker duplicate.
4. Whittling an item whose most valuable mod has the lowest level (+2 minion helmet, +2 melee gloves).
5. Fracturing at 4 mods without a dummy (1/4 instead of 1/3), or fracturing a cheap, high-weight mod.
6. Greater Exaltation with only 1 open slot (wasted), or with Catalysing Exaltation expecting both mods to be biased.
7. Sanctifying, corrupting or Putrefying before quality, sockets and runes. All three lock the item; meta runes can't be
   socketed afterwards (0.5.4).
8. Buying the max-ilvl base when a lower ilvl already holds the target tier.
9. Following pre-0.5 guides: Homogenising omens, Recombinator, multi-perfect-essence stacking, Battle +5.
10. Buying sanctified items on trade to keep crafting them: they are locked.
11. Light-looping a cheap item instead of recrafting from a fresh base.
Sources: https://www.poe-vault.com/poe2/news/this-poe2-crafting-mistake-could-ruin-your-best-items ;
https://timesaver.gg/blog/poe2-sanctified-omen-of-sanctification-guide ; https://www.pathofexile.com/forum/view-thread/3932540

---

## 7. Open questions (to re-check on 1.0 notes, 2026-12-11)
- Is a 2nd essence **blocked** or does it **overwrite** the first crafted mod? (maxroll and switchblade disagree.)
- Do Liquid Emotions (jewel) and Alloys count as the single crafted mod? (Alloys: guides imply yes.)
- Does removing Astrid's Creativity keep both crafted mods? Do socket-bound pool runes keep their extra mods?
- Is "+X to Level of all Minion Skills" scaled by sanctify (+4 -> +5 at ~49%)?
- Do Whittling and Erasure stack on one chaos?
- Altered Collarbone otherworldly-mod odds; the Catalysing Exaltation bias size.
- 1.0: do omens work with Crimson Irons? Do Runes of Aldur meta runes and Alloys survive the league change? Do the
  Homogenising omens come back?

## 8. Sources and coverage notes
- Official: https://www.pathofexile.com/forum/view-thread/3932540 (0.5.0 notes). poe2db patch mirrors:
  https://poe2db.tw/us/Version_0.5.0 ... Version_0.5.5, https://poe2db.tw/us/Version_1.0.0
- maxroll: https://maxroll.gg/poe2/resources/how-to-craft-in-path-of-exile-2 ,
  https://maxroll.gg/poe2/resources/path-of-exile-2-crafting-overview , https://maxroll.gg/poe2/resources/abyss ,
  https://maxroll.gg/poe2/resources/ritual , https://maxroll.gg/poe2/news/0-5-0-patch-notes-return-of-the-ancients
- mobalytics (via r.jina.ai; direct fetch is 403): the guide URLs cited per recipe.
- poe-vault: https://www.poe-vault.com/poe2/guides/currency-and-crafting ,
  https://www.poe-vault.com/poe2/news/this-poe2-crafting-mistake-could-ruin-your-best-items
- timesaver: https://timesaver.gg/blog/poe2-0-5-crafting-guide , https://timesaver.gg/blog/poe2-fracturing-orb-guide ,
  https://timesaver.gg/blog/poe2-sanctified-omen-of-sanctification-guide
- switchbladegaming: https://www.switchbladegaming.com/path-of-exile-2/essence-crafting/ ,
  https://www.switchbladegaming.com/path-of-exile-2/crafting-guide-4/
- gamesfuze 0.5 explainer: https://gamesfuze.com/guides/path-of-exile-2-crafting-explained-after-patch-0-5/
- **Unreachable**: reddit (blocked for curl, jina and search), the official forum mirror on web.poecdn (403), and
  poe2wiki (stub pages via jina). No YouTube transcripts were fetched. The user-supplied video examples are verified
  against written sources where noted above. Raw copies are in `research/_raw/`.
