# 05 - Craft of Exile (CoE): what it offers for PoE2, where its data lives, how it computes

Researched 2026-12-06. Sources: live site via curl (about 20 requests in total) and one headless Chrome session
(isolated context, page closed afterwards). Claims not checked against the game itself are marked UNVERIFIED.

## 0. TL;DR

- There are **two sites**. `www.craftofexile.com` (legacy) is frozen on PoE2 data from an older league
  ("Return of the Ancients" / "Runes of Aldur" prices) and shows a banner: *"It is highly recommended to use the new site version"*.
  **`beta.craftofexile.com` is the real, current PoE2 tool**: patch `0.5.5.5`, league "Forbidden Rites", version "Beta 0.6".
- All data is **static JSON-in-JS files** loaded by `<script>` tags. There is no API: the `/developers` page says
  *"There are no API endpoints nor are there plans for any at this time."* Only a URL import hook (`?game=poe2&eimport=<urlencoded item text>`) exists.
- **Weights are not from the game client.** The PoE2 client does not ship spawn weights. CoE's weights come from
  "Krakenbul and the Prohibited Library Discord" (recombinator experiments). For bases that cannot be recombined
  (charms, jewels, tablets, waystones), they come from parsing trade-site listings plus a normalisation script.
  **Desecrated mod weights are unknown: every one is stored as `1`.**
- **No licence and no reuse permission are stated anywhere**: about, developers, privacy and weightings pages; robots.txt
  falls through to the SPA. The data credits third parties. Treat it as "all rights reserved" and ask the author
  (Discord `discord.gg/bGscbKSygD`) before redistributing. Using it as a cross-check for numbers is low risk.
- Calculator = **Monte-Carlo with importance sampling in a Web Worker** (seeded PRNG, about 2e5 trials, "Confidence" output).
  It is not a closed-form calculation. It covers transmute/augment/regal/alchemy/chaos/exalt (incl. greater/perfect), annul,
  essences, reveal. Divine, fracture, Vaal, desecration, temple are emulator-only (not in calculator, per roadmap).
- Gaps we can exploit: no in-game overlay, no "what should I do next" strategy search (the user has to pick the method),
  PoE account import is a stub ("Upcoming feature..."), item import requires the Ctrl+Alt+C paste,
  no trade search links yet, uniform desecrated weights, cost = currency spent only (no base cost or EV of selling).

## 1. Sites, pages and features

### 1.1 Legacy `www.craftofexile.com/?game=poe2`
- Top-left `poe1`/`poe2` switch. Main menu for PoE2: **Calculator, Simulator, Emulator**. Top menu: How to use, Weightings, Changelog, About.
- UI strings seen in its HTML: "Import item", "ILvl", "RAW", "Export", "Advanced Options", "Annul bad mod", "Fractured",
  "Diagnostics V2", "Share link", "Learn how to craft", "Mass Simulation ... Start real-time simulation / Run fixed simulation # of items".
  Disclaimer advises re-checking probabilities <= 1/100 with >= 1,000,000 simulations.
- Shows "Please note that you are currently viewing a past league." It is effectively deprecated for PoE2.

### 1.2 Beta `beta.craftofexile.com/?game=poe2` (current)
Top nav: `*NEW*` (whats-new), Help, Roadmap, Changelog, **Compare** (patch data comparer), About, Discord, Patreon.
Main nav: **Crafting**, **Data** (data browser: items/modifiers, with patch selector), **Inventory**, POE1/POE2, settings, language flag.

Item groups offered for PoE2: Body Armour, Boots, Charm, Flask, Gloves, Helmet, Jewel, Jewellery, Offhand,
One-Handed Weapon, Relic, Strongboxes, Tablet, Two-Handed Weapon, Waystone. 104 classes in total (stat-split sub-classes,
e.g. "Body Armours (DEX/INT)", "Wands (Fire)", "Waystones (LOW/MID/HIGH/UBER)").

**Combined crafting view** ("The emulator and calculator are now a combined view"):
- Base picker (group, class, base) + search box + **ILvl** input (1-100). Item card with Edit / Data / Wiki / Export (incl. PoB export) / Paste / Save.
- **Mod pool tables**, one per (influence x type): "Base Prefixes", "Base Suffixes", "Essence Prefixes/Suffixes",
  "Destruction Prefixes/Suffixes", "Desecrated ...", "Corrupted Implicits", etc. Columns: **Tiers, ILvl (highest tier ilvl available),
  Weight, Type % (share within prefix or suffix), Weight % (share of the whole currently-rollable pool, prefixes+suffixes together)**,
  tag chips per mod, and a count of item mods in the same family. Rows can be expanded to tier details (per-tier weight, ilvl, values).
  Verified on Rattling Sceptre ilvl 82: prefixes total 39,600, suffixes 62,150. "#% increased Spirit" = 4,350 -> 10.985 % type, 4.275 % weight
  (4350/101750). Once suffixes are full, Weight % only counts prefixes (12.185 % = 4350/35700 after an alchemy roll with 3 suffixes).
- **Tag filter** chips (Attack, Caster, Fire, ... and Non-X variants) that filter the displayed pool.
- **Crafting methods** (from `coedata.methods.crafting`, PoE2 0.5.5.5), each gated by constraints like `rarity_magic`, `open_affix`:
  - Currencies: Transmutation (+Greater min mod lvl 44, Perfect 70), Augmentation (same), Regal (+Greater 35, Perfect 50),
    Alchemy, Chaos (+Greater 35, Perfect 50), Exalted (+Greater 35, Perfect 50), Annulment, Divine, Fracturing Orb
    (rare, >= 4 explicits), Vaal Orb, Ancient Infuser (tablets), Artificer's Orb, Whetstone/Etcher/Scrap/Bauble (quality),
    Vaal Armourer's/Blacksmith's/Arcanist's/Catalysing Infuser.
  - Distilled Emotions; Essences: Lesser / Normal / Greater (magic->rare) / Perfect / Corrupted / Alloy (rare).
  - Desecrate: Gnawed (ilvl <= 64), Preserved, Ancient (min mod lvl 40), Altered Collarbone ("breach"); Collarbone/Jawbone/Rib/Cranium/Vertebrae by base family.
  - Socketables (runes, soul cores, idols, abyssal eyes, congealed mist), Catalysts + Refined Catalysts, Fluxes (fire/ice/lightning/chaos),
    Temple (Architect's Orb, Yaomac/Kopec/Kamasa/Yugul Orb of Sacrifice), Recombinators (armour/jewellery/weapon),
    Generate (normal/magic/rare item), Misc: **Reveal** (pick 1 of 3 for an unrevealed desecrated mod, with a Reroll option for the omen).
  - Corruption outcomes are modelled per item type (`CORRUPTED_EQUIPMENT_OUTCOMES = ["no_change","reroll_up_to_three","add_corrupted_modifier","add_socket"]`, etc.).
- **Omens** (selected next to the method, filtered to the ones relevant to the method): Whittling, Sinistral/Dextral Erasure, Alchemy,
  Coronation, Homogenising Coronation/Exaltation, Exaltation, Greater Exaltation, Catalysing Exaltation, Annulment, Light,
  Crystallisation, Abyssal Echoes (reroll reveal options), Sinistral/Dextral Necromancy (abyss add prefix/suffix), lich-type mod omens,
  "Veil all and corrupt", Sanctify / Divine-implicit omens, Vaal "remove do-nothing outcome", waystone chaos omens, Expedition sagas.
  Incompatible omen pairs are blocked (`gameConstants.omenIncompatibilities`).
- **Emulator**: hover the item and click to apply the selected method. Ctrl+Z / **Undo** and an action counter, "Last changes" panel (Added/Removed mods with tier and values),
  **Total spending** (priced) with details, history. Left-click a pool row to add or remove that mod by hand, right-click opens a context menu. Values, quality,
  sockets and properties can be edited manually.
- **Calculator / Requirements**: requirement groups with **And / Or / Not**, "Matches: All / >= N", per-requirement **Tier** (>= tier) or value,
  META requirements: Number of Prefixes/Suffixes, Open Affix/Prefix/Suffix. Output: **Success chance** (% and "1 out of N tries"),
  **Expected costs** (currency x N, priced), **Confidence %** for a chosen number of tries, and the worker's step log
  ("Obtaining initial item states 4 of 4", "Crunching combinations of successes"...). Buttons: **Simulate this outcome**
  (emulate until success), **Create simulation**.
- **Simulator**: a node graph of steps (method + omens), routing links with conditions, loops, fail-forward routes, real-time mode,
  cost-per-success table, items output, export/import of simulations.
- **Inventory**: game-like stash tabs in browser storage, import/export, PoB export.
- **Pricing**: poe.ninja prices (league SC/HC, standard SC/HC), user-overridable, display currency chooser (Chaos/Exalted/Divine).
- **i18n**: English, French, German, Japanese, Korean, Portuguese, Russian, Spanish, Thai, Traditional & Simplified Chinese (a localization JSON per patch).
- **Patch selector**: 0.5.5.5, 0.5.5.3, 0.5.5.1.5 (Forbidden Rites), 0.5.4.1.2 ... 0.5.1.1.3 (Return of the Ancients), 0.4.0.4.3 (Fate of the Vaal).
- **Sharing**: the whole state lives in the URL query (no server):
  `?group=7&item=2217&class=56&details=<base64 JSON item>&method=0,4,0&flags=&ilvl=82&reqs=<base64 JSON requirements>&pinned=...`
  - `details` decoded: `{"i":"Metadata/Items/Weapons/OneHandWeapons/Sceptres/FourSceptre1","m":[{"k":"Intelligence6","v":[27],"f":[],"p":null},...],"l":82,"r":"rare","ns":0,"s":[],"q":null,...}`
    (mods by **game mod key** and rolled values, ilvl, rarity, sockets, quality).
  - `reqs` decoded: `[{"t":"and","m":null,"e":[{"i":"82","t":null,"b":true,"s":null}]}]` (requirement on modgroup 82 = IncreasedMana, any tier).
- **Import**: "Item Importer" dialog takes item text and requires the **Ctrl+Alt+C** advanced copy (screenshot below). The URL hook `eimport` does the same.
  "Connect POE account" exists, but `openPOEInventory()` only shows `"Upcoming feature..."`.
- Monetisation: ads (NitroPay) and Patreon (removes ads).

Roadmap (beta `/roadmap`, PoE2 calculator section): done = Transmutation, Augmentation, Regal, Alchemy, Chaos, Exalted, Annulment,
Essences, Generate; **not done = Divine, Fracturing, Vaal, Desecration, Temple crafts, Reveal**; omens not done in the calculator: Dextral/Sinistral Alchemy,
Greater Annulment, Corruption. Planned features not yet done include "trade search links ... with sliders", "best bench block suggestion",
"sortable modifier tables", "pastebin/gist import", pseudo stats (pdps/edps/total res) (UNVERIFIED which of these are already done; the list mixes done and pending items).

### Screenshots
- `research/samples/coe-modpool-rattling-sceptre-ilvl82.jpg`: full page, Rattling Sceptre ilvl 82, pool tables (Base / Essence / Destruction).
- `research/samples/coe-emulator-alchemy-then-chaos.png`: after Orb of Alchemy, Chaos Orb selected (Greater/Perfect variants, applicable omens), item card, Undo, spending, Last changes.
- `research/samples/coe-calculator-chaos-for-mana.png`: requirement "+# to maximum Mana (any tier)" with Chaos Orb on that item gives Success 16 %, 1 out of 7, expected 7 Chaos, confidence 66 % at 7 tries.
- `research/samples/coe-item-importer.png`: import dialog ("an ALT-CTRL-C paste is required").

## 2. Data files

### 2.1 Beta (current, PoE2 patch 0.5.5.5)
Loaded as plain scripts (each file is `var = {...}`, so strip up to the first `=` and parse JSON). The `?v=` values are epoch build stamps.

| URL | var | size raw / gz | content |
|---|---|---|---|
| `https://beta.craftofexile.com/json/poe2/0.5.5.5/data.json?v=1795701217` (2026-11-26) | `coedata` | 3.08 MB / 359 KB | everything |
| `https://beta.craftofexile.com/json/poe2/0.5.5.5/localization/english.json` | `coelang` | 338 KB / 89 KB | **array** of 6,313 strings; every `label` field is an index into it |
| `https://beta.craftofexile.com/json/poe2/0.5.5.5/prices.json?v=1796306047` (2026-12-03) | `coeprices` | 71 KB / 9 KB | poe.ninja-derived prices |
| `https://beta.craftofexile.com/json/settings.json`, `/json/localization/english.json` | `coesettings` | small | UI settings / UI strings |
| `https://beta.craftofexile.com/packages/files/package_poe2.js` | - | 516 KB minified | all app logic |
| `https://beta.craftofexile.com/packages/files/package_worker_calculator_processor_poe2.js` | - | 398 KB | calculator Web Worker |
| `.../package_worker_simulator_processor_poe2.js` | - | not fetched | simulator Web Worker |

Other patches: replace `0.5.5.5` with the patch "number" from the constants (`4.5.5.3`, `4.5.4.1.2`, ...; labels 0.5.x) (UNVERIFIED that the path uses `number` and not `label`).
Other languages: `.../localization/french.json` etc. (UNVERIFIED file names; the list is `["English","French","German","Japanese","Korean","Portuguese","Russian","Spanish","Thai","Traditional Chinese","Simplified Chinese"]`).

`coedata` top-level keys and shapes (collections are `{entries:[...], index:{id: position}, dictionary:{key: position}}`):
- `categories` (15), `classes` (104): `{"id":56,"label":149,"group":7,"class":32,"category":61,"veil":true,"corrupt":true,"influence":true,"dblcorrupt":true,"aspect":true,"upgrade":true,"icon":"sceptre_1","legacy":false,...}`
  `class` = game ItemClass index (32 = Sceptre). `classes.bygroup` maps item group to class ids.
- `items` (2,492 base types, currencies, omens...): `{"id":2217,"key":"Metadata/Items/Weapons/OneHandWeapons/Sceptres/FourSceptre1","label":652,"class":56,"drop":1,"implicits":[],"enchants":[],"skills":[458],"domain":1,"props":{"spirit":100},"tags":[1332,37,23,0],"image":"Art/2DItems/...","dim":[2,3],"sockets":1,"wiki":"Rattling Sceptre"}`
  plus `items.properties`, `items.maps` (waystone tiers), `items.descriptions`.
- `mods` (3,294 **tiers**, one entry per game mod row): `{"id":0,"key":"Strength1","label":2811,"group":48,"minlvl":1,"maxlvl":100,"power":6.5,"stats":[{"index":564,"label":2812,"range":[5,8],"scalable":true,"inverted":false,"values":true}],"desc":null}`.
  `label` = affix name ("Beryl"), `stats[].label` = stat text template. Also `mods.bymodgroups` (group -> tier ids), `stateffects`, `equivalencies`,
  `conversions`, `corruption_upgrades` (mod -> upgraded corrupted mod).
- `modgroups` (1,380): `{"id":82,"domain":1,"families":[...],"type":1,"tags":[...],"adds":[],"gtags":[...],"gvals":[...],"influence":6,"rank":0}`.
  `type` follows `enums.types` (1 PREFIX, 2 SUFFIX, 5 CORRUPTED, 11 ESSENCE...). `influence`: 6 Base, 1000 Desecrated, 1001 Essence, 1002 Chronomancy,
  1003 Soul, 1004 Berserking, 1005 Marksman, 1006 Decay, 1007 Destruction, 1008 Emotions, 1009 Genesis Tree, 1010 Otherworldly (labels from `gameConstants.influenceLabels`).
  `gtags`/`gvals` = generation-weight multipliers by item tag (value/100).
- **`classmods`**: `{ "<classId>": { "<modTierId>": weight } }`. **This is the mod pool with spawn weights per class.** E.g. class 56 has 165 tier entries:
  Base prefixes 70 tiers, Base suffixes 80, Destruction 9, Corrupted 6. Desecrated entries (influence 1000) exist for armour, jewellery, jewels, most weapons
  and waystones, **all with weight 1**. Sceptres (56) have **none** (UNVERIFIED whether sceptres can get desecrated mods in-game; the UI still enables "Desecrate").
- `families` (639): `{"id":0,"key":"IncreasedLife"}` (the "one mod per family" exclusion). `tags` (224): `{"id":..,"key":"mana","label":..}`.
- `essences`: `entries` (95) `{"id":0,"item":87,"label":2032,"level":null,"restriction":null,"type":0}` (type index into `essences.types`: Lesser, Normal, Greater, Perfect, Corrupted, Alloy),
  `byessences[essenceId][gameItemClass] = [modTierIds]`, `classmods[gameItemClass][mod] = ...`, `basemods`, `bymodgroups`.
- `socketables` (313): runes, soul cores... with per-slot effects (`martial`, `armour`, `caster`, `all`, `class`).
- `methods`: `crafting` (the method tree above, with handler names like `poe2_exalted_greater` and properties `min_mod_level`),
  `omens.entries` (`{"item":4436,"action":"OmenOnChaosPrefix","constraints":null}`), `socketables`, `modules`.
- `emotions` (distilled emotions -> mods by class), `skills`, `stats` (stat id metadata), `keywords`, `enums`.

`coeprices` = `{leagueSoftcore:{<item metadata path>: price}, leagueHardcore, standardSoftcore, standardHardcore, items:[...paths]}`.
**Prices are in Divine Orbs** (`CurrencyModValues` (Divine) = 1; base currency = `gameConstants.pricings.base`).
Example: Chaos `CurrencyRerollRare` 0.07543 div, Exalted `CurrencyAddModToRare` 0.0024 div (about 417 ex/div), Alchemy 0.006872. Source credited: poe.ninja.

### 2.2 Legacy (`www`, older PoE2 data)
`https://www.craftofexile.com/json/poe2/main/poec_data.json` (`poecd`, 3.0 MB), `.../lang/poec_lang.us.json` (`poecl`), `.../prices/poec_prices.json` (`poecp`),
`.../poec_common.json` (`poecc`: leagues, languages, `benchcosts`), `js/poe2.js`.
- `poecd.modifiers.seq[]`: `{"id_modifier":"5049","modgroups":"[\"LifeRegeneration\"]","affix":"suffix","id_mgroup":"1","name_modifier":"# Life Regeneration per second","mtypes":"|28|1|",...}`
  (`affix` in prefix/suffix/corrupted/socket; `id_mgroup` 1 Base, 10 Desecrated, 13 Essence).
- `poecd.basemods[id_base] = [id_modifier...]`; `poecd.tiers[id_modifier][id_base] = [{"ilvl":"82","weighting":"50","nvalues":"[[61,65]]","tord":0,"alias":null}, ...]`.
- `poecd.bitems.seq[]` (base items: `name_bitem`, `drop_level`, `implicits`, `imgurl`), `bases`, `bgroups` (`max_affix`), `mtypes` (tags), `essences` (`tiers` per base), `socketables`, `catalysts`.
- `poecp.data["Runes of Aldur"] = {currency, essences, omens, soulcores, talismans, runes, catalysts, abyss}` by English name, **priced in Chaos** (Chaos Orb = 1).

### 2.3 Excerpt saved
`research/samples/coe-data-excerpt.json` (157 KB): beta class 56 (Sceptres), the Rattling Sceptre item, `classmods[56]`,
the 165 tier entries with resolved English labels and weights, their modgroups/families/tags, essences + essence mods for sceptres, the Currencies and Desecrate
method nodes, all omens with names, 60 price entries; plus a legacy modifier and tier sample for base 17 and the legacy price categories.

## 3. Calculation logic (read from `package_poe2.js` and the calculator worker)

### 3.1 Pool building and rolling one mod: one weighted pool, no prefix/suffix coin flip
`EmulatorManager.rollAffix` builds the filtered pool, then draws one tier by weight from the **combined** raw pool (all allowed types together):
```js
rollAffix(e,...){let r=ModsManager.getFilteredModPool(this._modpool,null,this._item,e,s);if(0==r.totalWeight)return!1;
  let n=this.rollRandomAffix(r.raw,r.totalWeight,t); ... this._item.addModifier(n,...)}
rollRandomAffix(e,t,a=!0){let i=EmulatorManager.randomNumber(0,t+1,!0),s=null,r=0;
  return Object.entries(e).every(([e,t])=>r<=i&&r+t>=i?(s=e,!1):(r+=t,!0)), ... s}
```
So P(prefix) = (sum of rollable prefix weights) / (prefix + suffix). A type drops out once full: in `getFilteredModPool`, if
`item.modifierCountByType[type] >= maxAffixesPerType[type]` all its groups go inactive (max is 3/3 for rare, 1/1 for magic: `defaultMaximumAffixesPerTypes`).
(The integer draw `randomNumber(0,t+1)` with inclusive bounds on both sides `r<=i && r+t>=i` slightly favours the first entry
over boundaries. Negligible, UNVERIFIED semantics of `randomNumber`.)

Filters applied per modgroup in `getFilteredModPool`, in this order:
1. Tag blocks (e.g. "cannot roll attack/caster" flags, stat effects of implicits), required tag matches (`_tags`, used by omens and tag-forced crafts),
   `allowed` tags (Homogenising omens: `addHomogenizationTagsToEffects` adds every tag of existing mods as "allowed": the new mod must share at least one tag).
2. Generation multipliers: `if item.hasTag(gtags[i]) generation = gvals[i]/100` (the first match wins).
3. Positive/negative modulation (`getModulationForTags`), used by Catalysing Exaltation (quality-type tag weight x (1 + 0.2*quality ...)).
4. **Family exclusion**: a group is dropped if any existing explicit shares a family.
5. Per tier: excluded if `tier.minlvl > ilvl || tier.maxlvl < ilvl`, and the **minimum modifier level** rule:
   ```js
   tier.minlvl<minimumModifierLevel && tierIndex<highestTier   // -> excluded
   ```
   i.e. Greater/Perfect currencies drop tiers below the threshold, **but the highest tier available at this ilvl always stays**,
   even if it is below the threshold (so a low-ilvl item never has an empty pool). Thresholds (`getHandlerParameters`):
   transmute/augment Greater 44, Perfect 70; regal/exalt/chaos Greater 35, Perfect 50; desecrate "Ancient" 40; Gnawed bones need ilvl <= 64.
   Desecrated, Essence and Emotions influences ignore ilvl limits and modulation (`ignoreIlvlLimitsForInfluences:[1000,1001,1008]`).
6. Weight = `classmods[class][tier]` x modulation (rounded). "Sanctified" items get `weight + weight*((minlvl-40)/100)`.

### 3.2 Currency handlers (PoE2)
- Alchemy: `rerollAffixes(4)`, always 4 mods. With the Sinistral/Dextral Alchemy omen: fill that type to its max (3), then the rest from the other type.
- Chaos: remove one random removable mod (or the lowest `minlvl` mod with Whittling, restricted to the prefix/suffix side with Sinistral/Dextral Erasure),
  then `rollAffixes(1)` with the same parameters (so Greater/Perfect chaos apply the min level to the *added* mod only).
- Exalt/Regal: omens set `_types=[prefix]` / `[suffix]`, `_homogenize=true`, or `_positives` (Catalysing: quality tag weight bonus).
- Perfect Essence: removes a random mod (of the omen-chosen side, or the side the essence mod needs if that side is full), then adds the essence mod.
- Desecrate: adds an **unrevealed** ("veiled") mod of a type (random 50/50 if both sides open, Sinistral/Dextral Necromancy force a side and annul if full);
  if an Abyss essence mod is present, it is replaced and the min mod level is raised to `floor(0.4*ilvl)`.
- **Reveal** (`getRevealPicks`): 3 options. The number drawn from the **desecrated** pool is 1/2/3 with probabilities
  `DESECRATION_MOD_SPAWN_RATE=[.8,.15,.05]`. The remaining options are drawn without replacement from the normal pool of the same type
  (plus Otherworldly for breach). A tag-forced omen guarantees one desecrated option with that tag. Drawing a tier removes its whole modgroup.
  This is CoE's model, UNVERIFIED against the game. The "Reveal %" column = `sum_k rate_k * k * w/W` with W shrinking each step (an approximation).
- Corruption: equipment outcomes are uniform over `["no_change","reroll_up_to_three","add_corrupted_modifier","add_socket"]` (UNVERIFIED odds).

### 3.3 Calculator worker (`package_worker_calculator_processor_poe2.js`)
- `self.onmessage` creates `GameCalculatorProcessor(data)` and loops `process()`, posting step status, then a `termination` message with `outcome[0]` (success probability),
  `spentOmens`, `extraDraws`, `additionnalSpending`.
- Steps: initial item states with probabilities (e.g. Chaos: one state per removable mod, `probability: 1/a.length`; Essence: one per eligible essence mod;
  Annul and Reveal handlers), the affix-count table (`affixNumberGeneration`: rare 6 slots -> 4/5/6 mods at .667/.25/.083 for spawn-rare, magic 50/50 1 or 2 mods),
  then requirement combinations (And/Or/Not groups expanded into combinations of `"groupId.tier"`; the tier requirement turns into
  "fraction of the group weight that is at least tier T").
- Probability: `CalculatorProcessorHelper.runProbabilityEstimate({elements,typeMax,drawCount,requirements,...,trials:2e5,seed:12345,beta:20,mixtureWeights})`,
  a **weighted draw without replacement simulated with importance sampling** (`autoTuneBeta` targets a 5 % biased success rate, `mulberry32` seeded PRNG,
  likelihood-ratio correction). "Confidence" is shown for a user-set number of tries (default ceil(1/p)): 66.008 % at 7 tries with "16 %".
  This does not match 1-(1-0.16)^7 = 70.5 %, so the exact formula is UNVERIFIED (it may use the IS estimate's variance or an unrounded p).
- Expected cost = `ceil(1/p)` x (method spending + omens consumed per attempt), priced with `coeprices`. It does **not** include the base or the expected cost of reaching the starting state.
- Bug spotted: in `POE2essenceStatesHandler`, the Suffix branch does `e.spendOmen("OmenOnPerfectEssencePrefix")` (it spends the wrong omen in cost accounting).

## 4. Limitations and gaps our in-game tool can exploit
1. **No in-game presence**: browser only. Our overlay reads the hovered item (Ctrl+Alt+C) and answers in place, without alt-tabbing.
2. **No strategy search**: CoE answers "what is P(success) for method X with omens Y", but the user must pick X/Y. Nothing ranks *all* next actions
   (exalt vs Dextral exalt vs Greater chaos + Whittling vs desecrate...) by P(success) x cost, and nothing plans multi-step routes (the simulator needs a hand-built graph).
3. **Item import friction**: paste only (Ctrl+Alt+C text); the PoE account import is a stub (`"Upcoming feature..."`). There is no clipboard watcher or hotkey.
4. **Data quality**: weights are community estimates. Desecrated weights are uniform (all `1`), and the reveal probabilities are a model.
   Non-recombinable bases use trade-listing statistics. We can show uncertainty ranges and let users override them.
5. **Calculator coverage**: Divine, Fracture, Vaal, Desecrate, Temple, Reveal are not in the calculator (emulator only);
   Alchemy omens, Greater Annulment and Corruption omens are missing there.
6. **Cost model**: only currency spent per attempt; no base price, no "brick" risk value, no sell-value / EV, no "stop and sell" advice. Prices are a daily-ish static snapshot
   (prices.json stamped 2026-12-03), not live.
7. **No trade integration** yet (roadmap item: trade search links with sliders).
8. Sceptres: no desecrated pool in their data, although the UI allows Desecrate (possible data gap, UNVERIFIED).
9. Strengths to match: combined pool view with Type %/Weight %, tier drill-down, And/Or/Not requirements with "open prefix/suffix" meta-requirements,
   omen compatibility rules, URL-encoded shareable state, patch history and diff, 11 languages, PoB export.

## 5. Reuse / licensing notes
- About page credits: "Krakenbul and the Prohibited Library Discord for Path of Exile 2 weighting data", "POE.ninja for providing an API to get market prices".
  The weightings page credits Echo Shop and QuackQuack for data gathering.
- No licence, terms of use or API. The developers page only documents `eimport`. **No explicit permission to reuse the data.**
- Recommendation: build our own pipeline from game files (mod tiers, families, tags, ilvl; see other research notes) and use CoE's `classmods` weights only as a
  reference or with permission. Deep-linking to CoE with `?game=poe2&eimport=<item text>` is explicitly supported, so an "Open in Craft of Exile" button is fine.
- Be polite: the files are large (3 MB) and cache-busted by `?v=`. Fetch at most once per build stamp.
