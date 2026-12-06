# 03 — Data sources and crafting probability math (PoE2)

Research date: **2026-12-06**. Live league state on that day: **Runes of Aldur** (0.5 league) and the
**Forbidden Rites** event league (patch 0.5.5, launched 2026-09-04) are both running. **PoE2 1.0 launches
2026-12-11, five days from now.** Every dataset below describes 0.5.5 and will need a re-pull after 1.0
(poe2db already has a `Version_1.0.0` page).

Craft of Exile is covered in another document, and so is the full list of currencies and omens. This one
covers the machine-readable data and the probability engine.

Legend: **VERIFIED** = I checked it on 2026-12-06 (curl, file contents or the game's own text).
**UNVERIFIED** = from a community source or my inference, so test it in game before relying on it.

All samples are in `research/samples/`, and the full downloads are in `research/raw/` (not curated, safe to delete). The extractor
script is `research/scripts/make_samples.py`.

---

## TL;DR

| Need | Best source | Weights? |
|---|---|---|
| Mod structure: ids, families (groups), tiers, ilvl, prefix/suffix, domain, mod tags, spawn-tag gate, stat ranges, `adds_tags` | **RePoE-fork PoE2** (`repoe-fork.github.io/poe2/mods.json`) | **No.** Only 0/1, a can/can't-spawn gate |
| Base items + tags + implicits + item class | RePoE `base_items.json` | n/a |
| Stat text templates + trade stat ids | RePoE `stat_translations/stat_descriptions.json` (has `trade_stats`) | n/a |
| **Real spawn weights** (normal mods) | **poe2db.tw** per-class pages, the JSON embedded in `new ModsView({...})`, field `DropChance` | **Yes, community-estimated** (recombinator experiments + trade parsing), with placeholder `1` on some mods |
| Desecrated weights | **Nobody.** poe2db/RePoE give `1`; POE2_HTC measured ~2500 relative to normal mods on one base | Unknown |
| Essence → mod per item class | PoB-PoE2 `src/Data/Essence.lua`, or poe2db per-class `essence` / `perfect_essence` arrays, or dat table `EssenceMods` | Deterministic, except `EssenceMods.OutcomeModWeights` (see §1.4) |
| Raw game tables (Mods, BaseItemTypes, ModFamily, Essences, EssenceMods, Tags, ItemClasses…) | `pathofexile-dat` (SnosMe) + `poe-tool-dev/dat-schema` | The PoE2 schema marks the SpawnWeight values column `_: [i32] # Was SpawnWeight_Values` |
| Currency/omen/bone prices | **poe.ninja PoE2 exchange API** (fast and simple), **poe2scout API** (has OpenAPI and history) | n/a |
| Rare item prices, parsing real items | Official **trade2** API (search+fetch). Item JSON carries per-mod `name`, `tier`, `level` and ranges | n/a |
| Parsing item text (Ctrl+C) to trade stat ids | Exiled-Exchange-2 `stats.ndjson` (MIT) | n/a |

---

## Part 1 — Data sources

### 1.1 RePoE fork, PoE2 export — primary structural source

- **URL:** https://repoe-fork.github.io/poe2/ (index page title: *"RePoE - PoE2 version 0.5.5.10"*).
  Code: https://github.com/repoe-fork/repoe (the `repoe-fork/repoe-fork` name redirects there).
- **Freshness (VERIFIED):** every file has `last-modified: Thu, 19 Nov 2026 02:14:59 GMT`. Last repo push was
  2026-12-04. It follows the game patch within days (it is regenerated from the GGPK with PyPoE and the
  poe-tool-dev schema). Expect a 1.0 regen shortly after 2026-12-11.
- **Format:** JSON, each file in a pretty and a `.min.json` version. Fetch with plain GET (GitHub Pages, no
  auth, no rate-limit headers).
- **License (VERIFIED):** the repo has no SPDX license (`NOASSERTION`). Its README says *"The contents of all `data`
  files obviously belong to [GGG]"*. Treat the data as GGG's: use it in a free, non-commercial tool,
  with credit and the GGG non-affiliation notice.
- **Files relevant to crafting** (sizes of the `.min.json` files):

| File | Size | Content |
|---|---|---|
| `mods.json` | 9.2 MB | 16,911 mods, keyed by mod id |
| `base_items.json` | 3.1 MB | 5,496 base types, keyed by metadata path |
| `mods_by_base.json` | 3.7 MB | item class → base tag-set → `{prefix,suffix,corrupted,unique}` → family → `{modId: required_level}` (a precomputed eligibility map, **no weights**) |
| `tags.json` | 29 KB | list of 1,339 tag ids |
| `tag_details.json` | 100 KB | tag → display name and `used_in_crafting` |
| `item_classes.json` | 16 KB | item class id → name and category |
| `stat_translations/stat_descriptions.json` | 3.3 MB | stat-id → text templates, with conditions, formats and `trade_stats` ids |
| `stats_by_file.json` | 9.5 MB | stat → which description file holds it |

**There is no `essences.json`, `fossils.json` or omen file in the PoE2 export (VERIFIED from the index listing).**
Essence mapping has to come from PoB, poe2db or the dat tables.

#### `mods.json` entry (real, `samples/mods.sample.json`)

```json
"Strength1": {
  "adds_tags": [], "domain": "item", "generation_type": "suffix", "generation_weights": [],
  "grants_effects": [], "groups": ["Strength"], "implicit_tags": ["attribute"],
  "is_essence_only": false, "name": "of the Brute", "required_level": 1,
  "spawn_weights": [{"tag":"ring","weight":1},{"tag":"amulet","weight":1},{"tag":"belt","weight":1},
    {"tag":"str_armour","weight":1}, … ,{"tag":"talisman","weight":1},{"tag":"default","weight":0}],
  "stats": [{"id":"additional_strength","max":8,"min":5}],
  "text": "+(5-8) to [Strength|Strength]", "type": "Strength", "grants_skill_gems": []
}
```

Field semantics for the engine:

- `groups` is the **mod family**, the exclusion key: one mod per family on an item. 3 item mods have 2 groups,
  e.g. `AlloyAttackSpeedRing1: ["IncreasedCastSpeed","IncreasedAttackSpeed"]`, so they block both families.
- `type` is the ModType, the tier-ladder id. Tiers = all mods with the same `type` and domain/generation type,
  sorted by `required_level`. **Careful:** some families (e.g. `IncreasedLife`, `BaseSpirit`, `AllDamage`,
  `IncreasedChaosDamage`) exist as **both prefix and suffix** in the data (VERIFIED, 10+ families), on
  different bases. Key tiers on `(family, generation_type, base-eligibility)`.
- `implicit_tags` are the **mod tags** (fire, life, attack…). They drive the Homogenising and Catalysing
  omens (UNVERIFIED mapping, see §2.1).
- `adds_tags` are tags the mod **adds to the item**, and they change later spawn eligibility. 233 item mods
  have them. Example (VERIFIED):
  ```json
  "FireDamagePrefixOnWeapon1": {"adds_tags": ["no_cold_spell_mods","no_lightning_spell_mods",
     "no_chaos_spell_mods","no_physical_spell_mods"], "groups": ["WeaponDamageTypePrefix"],
     "spawn_weights": [{"tag":"focus","weight":1},{"tag":"no_fire_spell_mods","weight":0},
                       {"tag":"wand","weight":1},{"tag":"trap","weight":1},{"tag":"default","weight":0}], …}
  ```
  On a **wand** with a fire spell prefix, the cold spell prefix (whose list has `no_cold_spell_mods: 0` before `wand`)
  becomes unrollable. On a **focus** the `focus` entry comes first, so it stays rollable. This is the
  **first-matching-tag rule**, and it shows why the order of `spawn_weights` matters.
- `spawn_weights`: **all item affix weights are 0 or 1** (VERIFIED: 3,811 zeros and 3,329 ones, nothing
  else across all `item` prefix/suffix mods). Use them **only as a gate**.
- `generation_weights`: empty for every mod in PoE2 (VERIFIED, 0 non-empty).
- `domain` values that matter: `item` (equipment affixes, essence-granted mods, corrupted implicits), `misc`
  (**jewels**: `JewelAccuracy`… with tags `strjewel/dexjewel/intjewel/*_radius_jewel`), `flask`,
  `desecrated` (Abyss lich mods **and** map/tablet unveiled mods: filter with `generation_type in
  (prefix,suffix)` and a non-`Map` id), `crafted`, `veiled` (the placeholder `VeiledPrefix/VeiledSuffix`
  mods used for unrevealed desecrations).
- `generation_type`: `prefix`, `suffix`, `corrupted` (108 item corruption implicits, e.g.
  `CorruptionLocalIncreasedEvasionRatingPercent1`), `unique`, `essence`…
- Essence-granted mods (e.g. `EssenceIncreasedLifePercent1`, `name: "Essences"`, `required_level: 72`) have
  `spawn_weights: [{"tag":"default","weight":0}]`, so they never roll naturally. `is_essence_only` is true for
  only 44 mods and is **not** a reliable "essence mod" flag. Use the essence mapping (PoB/poe2db) instead.

Desecrated item mod (VERIFIED):

```json
"AbyssModArmourJewelleryUlamanSuffixLightningChaosResistance": {
  "domain": "desecrated", "generation_type": "suffix", "groups": ["LightningAndChaosDamageResistance"],
  "implicit_tags": ["chaos_resistance","elemental_resistance","lightning_resistance","unveiled_mod","ulaman_mod",…],
  "name": "of Ulaman", "required_level": 65,
  "spawn_weights": [{"tag":"armour","weight":1},{"tag":"belt","weight":1},{"tag":"ring","weight":1},
                    {"tag":"amulet","weight":1},{"tag":"default","weight":0},{"tag":"ulaman_mod","weight":1}],
  "stats": [{"id":"lightning_and_chaos_damage_resistance_%","max":17,"min":13}],
  "text": "+(13-17)% to Lightning and Chaos Resistances", "type": "LightningAndChaosDamageResistance" }
```

Note the `ulaman_mod` entry placed **after** `default` (it can never be reached by first-match). The lich
omens (Sovereign/Liege/Blackblooded) are probably applied by a different filter on the mod tag
`ulaman_mod` / `amanamu_mod` / `kurgal_mod`, not through spawn tags (UNVERIFIED).

#### `base_items.json` entry

```json
"Metadata/Items/Rings/FourRing4": {"domain":"item","drop_level":12,
  "implicits":["RingImplicitColdResistance1"],"item_class":"Ring","name":"Sapphire Ring",
  "properties":{},"release_state":"released","tags":["ring","default"], …}
"Metadata/Items/Armours/BodyArmours/FourBodyStr1": {"name":"Rusted Cuirass","item_class":"Body Armour",
  "tags":["str_armour","ezomyte_basetype","body_armour","armour","default"],"drop_level":1,
  "properties":{"armour":{"max":45,"min":45},"movement_speed":-500}, …}
"Metadata/Items/Jewels/…": {"name":"Sapphire","domain":"misc","tags":["jewel","intjewel","default"]}
```

Currencies are also base items, with `properties.description`. That is a free, authoritative description of
each orb and omen (e.g. Chaos Orb: *"Removes a random modifier and augments a Rare item with a new random
modifier"*; Perfect Essence: *"Removes a random modifier and augments a Rare item with a new guaranteed
modifier"*; Omen of Whittling: *"your next Chaos Orb will remove the lowest level modifier"*). **Minimum
Modifier Level values (35/50, etc.) are NOT in RePoE (VERIFIED).** They are only on the in-game tooltip and
must be hard-coded.

#### `mods_by_base.json` (precomputed pool, levels only)

```json
{"Rings": {"ring,default": {"bases": ["Metadata/Items/Rings/RingDemigods1", …],
  "mods": {"suffix": {"Strength": {"Strength1":1,"Strength2":11,"Strength3":22, … ,"Strength8":74}, …},
           "prefix": {…}, "corrupted": {…}, "unique": {…}}}}}
```

This is handy for a quick check of a base's pool (e.g. a plain ring has 13 prefix families and 18 suffix
families), but you still need the weights from poe2db.

#### Stat translations (`stat_descriptions.json`)

```json
{"ids": ["local_physical_damage_+%","local_weapon_no_physical_damage"],
 "English": [{"condition":[{"min":1},{"min":0,"max":0}],"format":["#","ignore"],"index_handlers":[[],[]],
              "string":"{0}% increased [Physical] Damage"},
             {"condition":[{"min":-99,"max":-1},{"min":0,"max":0}],"format":["#","ignore"],
              "index_handlers":[["negate"],[]],"string":"{0}% reduced [Physical] Damage"}, …],
 "trade_stats":[{"id":"crafted.stat_1509134228","text":"#% increased Physical Damage","type":"crafted"},
                {"id":"desecrated.stat_1509134228", …},{"id":"enchant.stat_1509134228", …}, …]}
```

`[A|B]` is GGG markup for a keyword link: display `B`, or `A` if there is no `|`. `trade_stats` gives the
stat-id → trade-filter-id bridge directly.

**How to fetch:** `curl -sS -o mods.min.json https://repoe-fork.github.io/poe2/mods.min.json` (same for the
others). Check the page title or `last-modified` for the version, cache the files, and diff them on each patch.

### 1.2 poe2db.tw — the only public source of PoE2 spawn weights

- **URL pattern:** `https://poe2db.tw/us/<ClassPage>`, e.g. `Rings`, `Amulets`, `Wands`, `Body_Armours_str`,
  `Body_Armours_dex_int`, `Gloves_str`… (all VERIFIED 200, ~0.4–0.5 MB HTML each). Also `/us/Essence`, `/us/Omen`,
  `/us/Modifiers`, `/us/weightings`.
- **Format:** HTML with an **embedded JSON blob**: `new ModsView({...});` in a `<script>`. Extract it with
  `re.search(r'new ModsView\((\{.*?\})\);', html, re.S)`. There is no official JSON API.
- **Keys of the blob (Rings, VERIFIED):** `baseitem, config, gen, opt, normal (203 rows), corrupted (12),
  desecrated (22), breach_otherworldly (16), breach_minion (36), breach_caster (49), corruption_upgrade (12),
  essence (29), perfect_essence (8), …` (plus empty PoE1 legacy buckets).
- **A row** (`samples/poe2db_rings_modsview.sample.json`, HTML stripped):

```json
{"Name":"of the Brute","Level":"1","ModGenerationTypeID":"2","ModFamilyList":["Strength"],
 "DropChance":"1000","str":"+(5—8) to Strength","fossil_no":["attribute"],"adds_no":[],
 "spawn_no":["ring","amulet","belt","str_armour", … ,"default"]}
```

  `ModGenerationTypeID`: `"1"` = prefix, `"2"` = suffix (from `gen`). `DropChance` = **weight**. There is **no mod id**,
  so join it to RePoE on `(item class page, generation type, family, Level)`. POE2_HTC does exactly that
  (`(base, type, family, ilvl)`).
- **Weight values seen on Rings (VERIFIED):** `1000` ×109, `500` ×42, `800` ×13, `750` ×12, `400` ×9, `250` ×6,
  `300` ×3, `200` ×3, `600` ×1, **`1` ×5**. The `1`s are **placeholders = unknown**, e.g. every
  `IncreasedCastSpeed` tier on rings (`of Talent`… `of Legerdemain`) shows `DropChance: 1`. Within a family, tiers
  usually all have the same weight (e.g. 8 `IncreasedLife` ring tiers = 1000 each; `AllAttributes` = 400). Rows
  under `desecrated`, `corrupted`, `breach_*` have `DropChance: 1` (placeholder). `essence` rows have 0
  (deterministic).
- **Provenance (VERIFIED from https://poe2db.tw/us/weightings):** *"Modifier weight information cannot be obtained
  from game files."* Credited to community member Krakenbul / the Prohibited Library Discord. Compiled
  **"using recombinators"** for recombinable bases. For non-recombinable ones (Charms, Jewels, Tablets, Waystones)
  it was *"obtained from parsing trade-site listings"*. Desecrated mods were gathered from per-class trade queries.
  The page makes no accuracy claim and gives no sample sizes.
- **Known gaps (from other projects' issue trackers, UNVERIFIED by me):** no weights for claws, daggers, flails,
  1H/2H axes and swords, traps, jewels, flasks and charms, nor for some top tiers.
  (GitHub: `guybnd/woke-poe-trade` PR #1240; `Rasslabsya4el/crafting-system` issues #1846, #1848.) Treat
  `DropChance == 1` as **unknown**, not as weight 1.
- **Freshness:** poe2db updates within hours or days of each patch (it already has 1.0.0 notes). Weights may lag
  behind structure.
- **License:** the site footer says CC BY-NC-SA 3.0 *"unless otherwise noted"*. Scrape it gently, cache it, credit
  poe2db and Krakenbul, and keep the tool non-commercial.

### 1.3 Path of Building PoE2

- **Repo:** https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2 (branch `dev`, pushed 2026-12-04,
  license `NOASSERTION`). Data are generated Lua tables in `src/Data/`: `ModItem.lua` (1.06 MB),
  `ModItemExclusive.lua`, `ModCorrupted.lua`, `ModJewel.lua`, `ModFlask.lua`, `ModCharm.lua`, `ModRunes.lua`,
  `ModVeiled.lua`, **`Essence.lua`**, `Bases/*.lua`, `QueryMods.lua`, `TradeSiteStats.lua`.
- **Weights:** same 0/1 gate as RePoE (VERIFIED):
  ```lua
  ["Strength1"] = { type = "Suffix", affix = "of the Brute", "+(5-8) to Strength", statOrder = { 992 },
    level = 1, group = "Strength", weightKey = { "ring", "amulet", … , "default", },
    weightVal = { 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 0 }, modTags = { "attribute" },
    tradeHashes = { [4080418644] = { "+(5-8) to Strength" }, } },
  ```
  `tradeHashes` gives the trade stat hash directly (`explicit.stat_4080418644`).
- **`Essence.lua`, the best ready-made essence → mod-per-item-class map (VERIFIED):**
  ```lua
  ["Metadata/Items/Currency/CurrencyLesserEssenceLife"] = { name = "Lesser Essence of the Body", type = "Life",
    tierLevel = 12, mods = { ["Helmet"] = "IncreasedLife3", ["Body Armour"] = "IncreasedLife3", … ,
    ["Ring"] = "IncreasedLife2", ["Amulet"] = "IncreasedLife2", }, },
  ["Metadata/Items/Currency/CurrencyPerfectEssenceLife"] = { name = "Perfect Essence of the Body",
    type = "Life", tierLevel = 72, mods = { ["Body Armour"] = "EssenceIncreasedLifePercent1", }, },
  ```
  Sample: `samples/pob_Essence.head.lua`. Fetch it raw from
  `https://raw.githubusercontent.com/PathOfBuildingCommunity/PathOfBuilding-PoE2/dev/src/Data/Essence.lua`.
  Parse it with a small Lua-table-to-JSON regex or run it with `fengari` / `lua`.

### 1.4 Game files: pathofexile-dat + dat-schema (DIY extraction)

- **Tools:** `npm i -g pathofexile-dat` (v16.0.1, 2026-10-19; https://github.com/SnosMe/poe-dat-viewer, web viewer
  https://snosme.github.io/poe-dat-viewer/). Schema: https://github.com/poe-tool-dev/dat-schema
  (`dat-schema/poe2/_Core.gql`). The CLI downloads bundles from GGG's patch CDN by version. A `patch` that does
  not start with `3.` is treated as PoE2 (VERIFIED in `export-tables.ts`), e.g. `"patch": "4.5.x.y"`. Or point it at the
  Steam folder of "Path of Exile 2". `config.json` lists tables and columns, and the output is JSON.
- **PoE2 `Mods` schema (VERIFIED):**
  ```graphql
  type Mods { Id: string @unique  ModType: ModType  Level: i32  Domain: ModDomains  Name: string
    GenerationType: ModGenerationType  Families: [ModFamily]  Stat1Value: i32 @interval …
    SpawnWeight_Tags: [Tags]
    _: [i32] # Was SpawnWeight_Values
    Tags: [Tags]  … GenerationWeight_Tags: [Tags]  GenerationWeight_Values: [i32] …
    MaxLevel: i32  CraftingItemClassRestrictions: [ItemClasses] … ImplicitTags: [Tags] … }
  ```
  The schema maintainers renamed the spawn weight column to `_`. Together with RePoE's 0/1 values and poe2db's
  statement, this is strong evidence that **the client files no longer carry real spawn weights.** They are
  server-side.
- **Other useful PoE2 tables:** `BaseItemTypes`, `ItemClasses` (`CanHaveVeiledMods`…), `Tags`, `ModFamily`, `ModType`,
  `CurrencyItems`, `CurrencyPerItemClassConditions`, `Essences` (`Tier`, `Perfect`, `UpgradeResult`,
  `ReplacementType`), **`EssenceMods`** (`Essence`, `TargetItemCategory`, `Mod`, `DisplayMod`, `OutcomeMods`,
  **`OutcomeModWeights`**), `EssenceTargetItemCategories`, `Expedition2RunesWeights`. There is **no Omen
  table**: omens are `BaseItemTypes` plus server behaviour. `EssenceMods.OutcomeModWeights` is the one place in
  game data with crafting weights. Corrupted essences ("Essence of Hysteria", "the Abyss"…) seem to pick from
  several outcome mods (UNVERIFIED, worth a dat export).
- **ToS note:** GGG's developer docs forbid *"executables that interact with the game or game files"* (ToS 7b,
  7c, 7i). Extracting data offline from CDN bundles is what RePoE, PoB and poe2db all do, and it is tolerated in
  practice. Still, **ship derived JSON, not an extractor run on the user's install.** Use RePoE in the shipped
  app and keep pathofexile-dat as a dev-time tool.

### 1.5 Official PoE2 trade API (`/api/trade2/...`)

**Undocumented internal API** (GGG docs: *"We can only support resources defined in our API Reference…"*; requests
for other internal APIs *"will be denied"*). Widely used (Exiled Exchange 2, poe2scout). Use it sparingly,
with an identifying User-Agent, and respect the rate-limit headers. All tests below used
`User-Agent: poe2-crafter-research/0.1` and no cookies (VERIFIED 2026-12-06):

| Endpoint | Status / size | Cache | Shape |
|---|---|---|---|
| `GET https://www.pathofexile.com/api/trade2/data/leagues` | 200, 382 B | `max-age=14400` | `{"result":[{"id":"Forbidden Rites","realm":"poe2","text":…},{"id":"Runes of Aldur",…},{"id":"Standard"},…]}` |
| `GET …/data/stats` | 200, 855 KB | 4 h | groups `pseudo`(36), `explicit`(3108), `implicit`(182), `fractured`(1264), `crafted`(1081), `enchant`(1001), `rune`(595), **`desecrated`(755)**, `sanctum`, `skill`. Entry `{"id":"explicit.stat_3299347043","text":"# to maximum Life","type":"explicit"}` |
| `GET …/data/items` | 200, 187 KB | 4 h | categories `accessory, armour, currency, flask, gem, jewel, map, weapon, sanctum, wombgift` → `{type, text, name?, flags?}` |
| `GET …/data/static` | 200, 184 KB | 4 h | exchange ids for Currency, Essences(84), Ritual (omens), Abyss (bones), Runes… `{"id":"transmute","text":"Orb of Transmutation","image":…}` |
| `GET …/data/filters` | 200, 9.6 KB | 4 h | filter UI definitions |
| `POST …/search/poe2/{league}` | 200 | — | body `{"query":{"status":{"option":"securable"},"type":"Sapphire Ring","stats":[{"type":"and","filters":[{"id":"explicit.stat_3299347043","value":{"min":50}}]}]},"sort":{"price":"asc"}}` → `{"id":"<queryId>","complexity":6,"result":[<up to 100 ids>],"total":10000}` |
| `GET …/fetch/{id1,…,id10}?query={queryId}&realm=poe2` | 200 | — | up to 10 listings |

Rate limits (VERIFIED from headers, IP-based, dynamic):

```
search: x-rate-limit-ip: 5:10:60,15:60:300,30:300:1800,600:21600:3600   (hits:period_s:ban_s)
fetch:  x-rate-limit-ip: 12:4:10,16:12:300,50:300:300,1000:21600:1800
```

Back off on `X-Rate-Limit-*-State` and `Retry-After`. Invalid (4xx) requests have their own threshold.

**Fetched item JSON (very useful for parsing items and tiers, VERIFIED; account and stash fields removed in
`samples/trade2_fetch.sample.json`):**

```json
{"listing":{"method":"psapi","indexed":"2026-11-27T04:30:04Z","price":{"type":"~b/o","amount":1,"currency":"transmute"}, …},
 "item":{"baseType":"Sapphire Ring","rarity":"Rare","ilvl":81,"identified":true,
  "implicitMods":[{"description":"+21% to [Resistances|Cold Resistance]","domain":"implicit",
                   "hash":"stat.implicit.stat_4220027924","mods":[{"level":15,"magnitudes":[{"min":"20","max":"30"}]}]}],
  "explicitMods":[{"description":"+116 to maximum Life","domain":"explicit","hash":"stat.explicit.stat_3299347043",
                   "mods":[{"name":"Virile","tier":"P1","level":54,"magnitudes":[{"min":"100","max":"119"}]}]},
                  {"description":"+12 to [Strength|Strength]", … ,"mods":[{"name":"of the Wrestler","tier":"S7","level":11, …}]}, …],
  "extended":{"hashes":{"explicit":[["explicit.stat_3299347043",[3]], …]}}}}
```

`tier` is `P`/`S` + rank from the top (P1 = best available tier for that base), and `level` is the mod's required
level. Together with `name` that is enough to map back to a RePoE mod id: match on `(name, level, generation type,
base)`.

Price currency ids in listings (`transmute`, `exalted`, `divine`, `chaos`…) match the `data/static` ids.

### 1.6 Price sources

**poe.ninja PoE2 (no published API docs, unofficial but stable; be gentle and cache it, UNVERIFIED ToS):**

- `GET https://poe.ninja/poe2/api/data/index-state` → `{"economyLeagues":[{"name":"Forbidden Rites","url":"forbiddenrites","indexed":false,…},{"name":"Runes of Aldur","url":"runesofaldur","indexed":true,…}], …}`
- `GET https://poe.ninja/poe2/api/economy/exchange/current/overview?league=Runes%20of%20Aldur&type=<Type>`
  (VERIFIED 200 for `Currency`(47 lines), `Essences`(29), `Ritual`(34: omens), `Abyss`(12: bones), `Fragments`, `Runes`,
  `SoulCores`, `Breach`, `Delirium`, `Expedition`, `Idols`, `UncutGems`, `LineageSupportGems`, `Verisium`;
  `Omens` → empty):

```json
{"core":{"items":[{"id":"divine","name":"Divine Orb",…}],"rates":{"exalted":522.5,"chaos":6.98},
         "primary":"divine","secondary":"chaos"},
 "lines":[{"id":"exalted","primaryValue":0.001914,"volumePrimaryValue":61.5,"maxVolumeCurrency":"divine",
           "maxVolumeRate":522.5,"sparkline":{"totalChange":6.42,"data":[…7 days…]}}, …],
 "items":[{"id":"alch","name":"Orb of Alchemy","category":"Currency","detailsId":"orb-of-alchemy"}, …]}
```

  `primaryValue` = price in Divine Orbs. Price in exalts = `primaryValue * core.rates.exalted`. Use
  `volumePrimaryValue` as the liquidity signal: thin lines are noisy (POE2_HTC keeps the previous price when
  volume < 50/day and the price moved ≥50% in a week). Old endpoints (`/poe2/api/economy/temp/overview`,
  `…/stash/current/item/overview`) → 404. Refresh cadence: about hourly (UNVERIFIED). **Note:** on 2026-12-06 ninja
  only indexes Runes of Aldur. Forbidden Rites shows `indexed:false`.

**poe2scout (MIT code, https://github.com/poe2scout/poe2scout; API https://api.poe2scout.com, OpenAPI at
`https://api.poe2scout.com/openapi/v1.json`, VERIFIED):**

- `GET /Realms`, `GET /poe2/Leagues` → `[{"Value":"Forbidden Rites","IsCurrent":true,"DivinePrice":389.79,"ChaosDivinePrice":12.0,"BaseCurrencyApiId":"exalted",…}]`
- `GET /poe2/Leagues/{league}/Currencies/ByCategory?category=currency&page=1&perPage=50&referenceCurrency=…`
  → `{"CurrentPage":1,"Pages":19,"Total":38,"Items":[{"ApiId":"mirror","BaseItemTypeId":"Metadata/Items/Currency/CurrencyDuplicate","Text":"Mirror of Kalandra","PriceLogs":[{"Price":2459988.5,"Time":"2026-12-06T00:00:00Z","Quantity":4},…],"CurrentPrice":3508485.5,"CurrentQuantity":2}, …]}`
  (prices in exalts, the league's `BaseCurrencyApiId`). It carries **`BaseItemTypeId`** = RePoE metadata path, so you
  can join it straight to `base_items.json`.
- Other paths: `/Items/Categories`, `/Items/{id}/History`, `/Currencies/Pairs/{a}/{b}/History`, `/ExchangeSnapshot`,
  `/SnapshotPairs`, `/Uniques/ByCategory`.
- poe2scout considers **Forbidden Rites** the current league, while poe.ninja only indexes Runes of Aldur. Let
  the user pick the league.

**Recommendation:** use poe.ninja `exchange/current/overview` as the primary price source (one call per category,
covers currency + essences + omens + bones), with poe2scout as the fallback and for history. Use the trade2
search for priced finished items (sell rules).

### 1.7 Glue data

- **Exiled-Exchange-2** (https://github.com/Kvan7/Exiled-Exchange-2, MIT, 1.2k stars, pushed 2026-12-05):
  `renderer/public/data/en/stats.ndjson` (895 KB) and `items.ndjson`. This maps in-game text (Ctrl+C) to the
  internal stat id and trade ids:
  ```json
  {"ref":"# to maximum Life","better":1,"matchers":[{"string":"# to maximum Life"}],
   "trade":{"ids":{"explicit":["explicit.stat_3299347043"],"fractured":["fractured.stat_3299347043"],
            "desecrated":["desecrated.stat_3299347043"],"crafted":[…],"rune":[…]}},"id":"base_maximum_life"}
  ```
- **POE2_HTC** (https://github.com/Dboire9/POE2_HTC, AGPL-3.0, 51 stars, live at poe2htc.com). This is an existing
  PoE2 crafting optimiser built on **RePoE structure + poe2db weights**, cross-checked against Craft of Exile,
  with an MDP solver. Its `docs/ALGORITHM.md`, `docs/data-layer.md`, `docs/engineering-notes.md` and
  `docs/validation.md` are the best public write-up of PoE2 crafting rules as modelled (several rules confirmed
  by its author in game). AGPL means: **read it for the rules, do not copy its code** unless our project is also AGPL.

### 1.8 Are spawn weights in the game files? (summary)

1. **No.** RePoE (`mods.json`) and PoB (`weightVal`) only contain 0/1 for every item affix. The PoE2 dat-schema
   renamed `SpawnWeight_Values` to an unknown column (`_: [i32] # Was SpawnWeight_Values`). poe2db says so on
   `/us/weightings`. POE2_HTC: *"Game-file weights are useless (0/1 only)."*
2. **Community weights:** poe2db `DropChance` (recombinator studies + trade parsing), mostly 1000/800/750/500/400/250…
   Craft of Exile has its own set, probably related (another doc covers it). POE2_HTC found poe2db and CoE
   **identical** on Wands/Amulets/Rings/Body Armour/Quivers.
3. **Caveats:**
   - Placeholder `1` (and for desecrated also `1`/`1000` on CoE, per `Rasslabsya4el/crafting-system#1846`) means
     **unknown**, not "very rare".
   - **Desecrated-exclusive mods have no published weights.** The wiki says *"Regular affixes appear to use their usual
     weights, while exclusive modifiers appear to have uneven weights."* POE2_HTC's measured stand-in is 2500
     (40 bones, one helmet base, ML 2512, range 1995–3981).
   - Essence mods have weight 0 (`default: 0`). They are only reachable through the essence.
   - Weights can differ **per item class** (poe2db is per class page). The same mod id may have a different
     weight on rings vs amulets.
   - Jewels, charms, tablets and waystones come from trade-listing parsing and are less reliable.
   - Weights are re-estimated by the community after patches. 1.0 may change them, and fresh numbers can take
     weeks to appear.

---

## Part 2 — The probability engine

Notation: item `I` has base `B` (item class, tags `T_B`, ilvl `L`), rarity `r ∈ {normal, magic, rare}`, a mod list
`M = [(mod, flags)]` with flags `fractured`, `desecrated` (`unrevealed`|`revealed`), `essence`, `corrupted`.
`side(m) ∈ {P, S}`. Slot limits `cap(r, side)`: magic 1/1, rare 3/3 (VERIFIED wiki and in-game text: "Rare items can
have up to six random modifiers"). Some bases or uniques change this (POE2_HTC reads limits per base, e.g. a fourth
suffix). Floors `F(currency)` are hard-coded (§2.2).

### 2.1 Eligible set for an "add one random modifier" action

For a candidate mod `m` (one **tier** of a family), `m ∈ E(I, a)` iff **all** of:

1. **Domain:** `m.domain` matches what the action rolls: `item` for equipment, `misc` for jewels, `flask`,
   and `desecrated ∪ item` for bones (§2.5). `generation_type ∈ {prefix, suffix}`.
2. **Item-class gate (first-match tag rule):** let `tags(I) = T_B ∪ ⋃_{x∈M} x.adds_tags`. Walk
   `m.spawn_weights` **in order** and take the first entry whose tag ∈ `tags(I)`. Its weight must be > 0
   (`default` is always present, so there is always a match). VERIFIED as the data model; the rule is the
   long-standing PoE one and the `adds_tags` example above only makes sense under it.
3. **Item level:** `m.required_level ≤ L`.
4. **Side open:** `count(M, side(m)) < cap(r, side(m))`, and the side is allowed by the omen
   (Sinistral = prefix only, Dextral = suffix only, for Exaltation/Coronation/Necromancy).
5. **Family exclusion:** `m.groups ∩ ⋃_{x∈M} x.groups = ∅`. This includes fractured, essence and desecrated mods.
   An **unrevealed** desecrated mod has no family yet. Whether it reserves anything is UNVERIFIED; it does occupy a slot.
6. **Not essence-only / not weight-0** (covered by 2).
7. **Minimum modifier level `F`** (Greater/Perfect orbs, Ancient bones). From the poe2wiki *Perfect Exalted Orb*
   page (VERIFIED wiki text, revision 2025-09-12): *"Added random modifiers are at least this level or higher, except
   if a specific modifier type would be excluded entirely from being able to roll. In other words, at least one tier
   of each mod will always be eligible to roll, respecting item level."* Formally, per family `f`, with
   `T_f(L) = {tiers of f with level ≤ L}`:
   ```
   T_f^F = { t ∈ T_f(L) : level(t) ≥ F }          if non-empty
         = { argmax_{t∈T_f(L)} level(t) }           otherwise (keep the family's best reachable tier)
   ```
   ⚠ POE2_HTC instead **excludes** families whose tiers are all below `F` (*"or impossible, when the tier you want is
   below its floor"*). The wiki and a forum thread (pathofexile.com/forum/view-thread/3851632, 2025-09-12) both say
   the family stays. Implement the wiki rule behind a flag and test it in game (e.g. a Perfect Exalt on a base where
   Light Radius tops out at level 30).
8. **Homogenising omen** (Exaltation/Coronation: *"add a Modifier of the same type as an existing Modifier on the
   Item"*): restrict to mods sharing ≥1 **mod tag** (`implicit_tags`, minus non-type tags like `unveiled_mod`) with an
   existing mod. UNVERIFIED that "type" means mod tags. It could mean ModType/family group.
9. **Catalysing omen** (*"consume all Catalyst Quality to increase the chance of the corresponding type of
   Modifier"*): multiply weights of mods carrying the catalyst's tag by `(1 + q/100)`, by analogy with PoE1
   catalysts. UNVERIFIED in both magnitude and form.

**Weight** `w(m) = gate(m) × W_class(m)`, where `W_class` is the poe2db `DropChance` for the item's class page,
joined on `(class, side, family, level)`. If unknown (`1`/missing), use a fallback (CoE value, a family default
of 1000, or mark the result "approx").

### 2.2 Single random add, and how the side is chosen

```
P(m | I, a) = w(m) / Σ_{x ∈ E(I,a)} w(x)
P(family f) = Σ_{t ∈ f} w(t) / Σ_E w
P(tier ≥ t* of f) = Σ_{t ∈ f, level(t) ≥ level(t*)} w(t) / Σ_E w
```

**Prefix vs suffix when both are open:** model it as **one combined weighted pool** (prefixes ∪ suffixes):
`P(prefix) = Σ_{E∩P} w / Σ_E w`. This is what PoE1 does, what POE2_HTC implements (*"With both sides open the draw
is over both pools; with one full, over the other alone"*), and their numbers match Craft of Exile "exactly" on five
bases, so CoE uses the same model. One guide (pathofexile.gg) shows a 50/50 table, but I found no evidence behind
it. **UNVERIFIED either way against the game itself.** Keep a strategy switch (`'combined' | 'fiftyFifty'`) and,
once the app logs real outcomes, test which one fits (a chi-square test on prefix rate across items with different
prefix/suffix weight mass).

**Floors per currency** (item tooltips; verified by POE2_HTC's author in game; the wiki confirms the Greater/Perfect
Exalt numbers):

| Currency | Normal | Greater | Perfect |
|---|---|---|---|
| Exalted, Regal | 0 | 35 | 50 |
| Transmutation, Augmentation | 0 | 55 | 70 |
| Chaos (add part) | 0 | 35? | 50? (UNVERIFIED) |
| Desecration bones | Gnawed / Preserved: 0 | — | Ancient: 40 |

Item-level gates also apply to the currency (Greater/Perfect drop levels) but not to the roll.

**Multi-add** (Alchemy = 4 mods; Omen of Greater Exaltation = 2; Sinistral/Dextral Alchemy = max prefixes/suffixes):
draw **sequentially without replacement**, recomputing `E` after each draw (families and slots change). The
probability that a specific unordered set `{m1..mk}` lands is the sum over its `k!` orderings of the products of
sequential conditionals. For a "≥1 target among k draws" question, use the complement or a DP over
`(prefixes used, suffixes used, targets hit)`, or Monte Carlo. Alchemy's prefix/suffix split under sequential
draws is UNVERIFIED for PoE2. The game might first roll a split. Sinistral Alchemy ⇒ split 3P/1S, Dextral ⇒ 1P/3S.

**Magic items:**

- Transmute: normal → magic, 1 mod from the combined pool (cap 1/1).
- Augment: adds 1 to the open side only (the other is full). Fails/illegal if 2 mods.
- Alteration (*"Reforges a magic item with new random modifiers"*, released in 0.5 data): 1 or 2 mods.
  `P(1)` vs `P(2)` is **UNVERIFIED** (PoE1 rolls the affix count first).
- Regal: magic → rare + 1 add (Coronation omens apply).
- Essence (Lesser/normal/Greater): **magic → rare, existing mods kept, plus the essence's mod** for that item
  class (deterministic tier). It needs a free slot on the mod's side (always true on a magic item: 1/1 → 3/3) and no
  family clash (UNVERIFIED what happens when the magic item already has that family; probably cannot apply).

### 2.3 Removal actions

- **Chaos Orb** (*"Removes a random modifier and augments … with a new random modifier"*): two steps.
  1. Remove `x` uniformly from `R(I)` = explicit mods that are not fractured. Omens: Sinistral/Dextral **Erasure** →
     only prefixes/suffixes; **Whittling** → only mods of minimum `level`, ties uniform. "Uniform" is the PoE
     convention and what POE2_HTC models. GGG has not confirmed it (UNVERIFIED). Whether a desecrated mod is in
     `R` is UNVERIFIED.
  2. Add one per §2.2 on `I − x`. The removed mod's family is free again, so **the same mod can come back.**
  ```
  P(I → I − x + m) = (1/|R|) · w(m) / Σ_{E(I−x)} w
  ```
- **Annulment:** remove uniform from `R`. Omen of Greater Annulment = 2 removals without replacement.
  Sinistral/Dextral Annulment = side filter. **Omen of Light** = only desecrated mods.
- **Perfect / corrupted essence** (*"Removes a random modifier and augments a Rare item with a new guaranteed
  modifier"*): remove uniform from `R` (Sinistral/Dextral **Crystallisation** → side filter), then add the essence mod.
  Edge case: if the removal frees a slot on the *other* side than the essence mod needs, the result is UNVERIFIED
  (the game may restrict removal to the needed side, or fail). Perfect-essence mods are a separate pool from
  regular-essence mods (POE2_HTC: 317 vs 363 ids, zero overlap).
- **Fracturing Orb:** needs ≥4 mods; fracture uniform among explicit mods (UNVERIFIED uniformity).
- **Divine Orb:** re-roll each mod's values. For an integer range `[a,b]`, `P(value ≥ v) = (b − v + 1)/(b − a + 1)`
  if uniform (UNVERIFIED for PoE2; PoE1 is uniform per stat). Multi-stat mods roll each stat independently
  (UNVERIFIED).
- **Hinekora's Lock** (*"Allows an item to foresee the result of the next Currency item used on it"*): turns the next
  action into "peek, then decide whether to commit". If the foreseen result can be declined (by not using the
  currency), the action's expected value becomes `E[max(V(s'), V(s))]` instead of `E[V(s')]`. Semantics UNVERIFIED,
  but it matters for the optimiser.

### 2.4 Desecration (bones)

Rules (wiki *Desecrated modifier*, archived 2026-06-26, plus omen texts from RePoE `base_items`, VERIFIED text):

- Needs a **Rare**. Bone type by class: Jawbone = weapon/quiver, Rib = armour, Collarbone = amulet/ring/belt (VERIFIED
  descriptions for Jawbone). Grades Gnawed (drop 25) / Preserved (61) / Ancient (75, floor 40).
- *"Desecrating an item adds an Unrevealed Desecrated modifier. If modifiers are full then a random modifier is also
  removed."* At most one desecrated mod per item (except Omen of Putrefaction and some uniques). The unrevealed mod
  occupies a prefix **or** suffix slot. Which side, if both are open, is UNVERIFIED (Necromancy omens force it). A
  reasonable model is the combined weighted pool of §2.2 restricted to the desecration pool.
- **Reveal** (Well of Souls): **3 options, pick 1, no decline.** *"At least one of the options provided will be an
  exclusive desecrated modifier … as long as the item is of an appropriate item level (typically ilvl 65+ for
  non-jewels) and if there is at least one rollable exclusive desecrated modifier for that item type."* The three
  options *"cannot be different tiers of the same modifier"* (secondary sources). That implies **sampling without
  replacement at family level.**
- **Omen of Abyssal Echoes:** reroll all 3 options once. Per POE2_HTC it is consumed only if you reroll
  (user-confirmed there). **Lich omens** (Sovereign = Ulaman, Liege = Amanamu, Blackblooded = Kurgal) apply to
  *weapon or jewellery* only and *"guarantee a random <Lich> modifier"*. Model this as uniform over that lich's mods
  for the base (POE2_HTC: "count-uniform").

Proposed sampling model (UNVERIFIED in detail, but consistent with all of the above):

```
pool D = (normal eligible mods on side s, normal weights) ∪ (exclusive desecrated mods for the base, weight W_des)
opt1 ~ exclusive pool only (if ilvl ≥ 65 and the exclusive pool on side s is non-empty), weighted
opt2, opt3 ~ successive weighted sampling without replacement from D minus families already offered
player keeps argmin_k V(I + opt_k)   (or argmax of utility)
```

The probability that a target family `t` is offered, under successive sampling without replacement over families
with weights `w_i` (total `W`):

```
P(t ∉ 3 picks) = Σ_{i≠t} Σ_{j≠t,i} Σ_{k≠t,i,j} (w_i/W)·(w_j/(W−w_i))·(w_k/(W−w_i−w_j))
P(t offered)   = 1 − P(t ∉ 3 picks)
```

That is O(n³) with n ≈ 30–60 families per side, so under 0.2M terms: cheap. For "best of 3 by value", enumerate the
ordered triples, or use Monte Carlo with 10⁵ samples. The i.i.d. shortcut POE2_HTC uses
(`P(keep k) = T_k^m − T_{k+1}^m`, `T_k` = tail mass of outcomes sorted by value, `m = 3`) is exact for sampling with
replacement and slightly underestimates diversity. It is fine as a first version. With Abyssal Echoes:
reroll iff `V(best offer) > τ`, where `τ = E[V(best of a fresh 3)] + c_omen` (if the omen is spent only on reroll).

### 2.5 Multi-step: Markov chain / MDP

**State abstraction** (a full mod list is too big). For a target spec of `n` wanted mods (family + minimum tier,
or "any of"), store per target `{missing, present_ok, blocked}`, where blocked = family present at too low a tier.
Add per-side junk counts `(jP, jS)`, rarity, `hasDesecrated` (revealed/unrevealed), fractured mask, and optionally
"which omens are still in stock". POE2_HTC reports a few thousand states for 6 targets. Junk *family identity* is
mean-fielded (their measured error is under 2%). If the engine supports Whittling or a level-aware Chaos, store junk levels.

**Transitions:** for each action `a` (currency × strength × omen set), compute `P(s' | s, a)` from §2.1–2.4. Precompute
the per-side weight masses: `W_target_f(≥tier)`, `W_junk`, minus the families already present.

**Value (expected cost to finish), with prices `c(a)`** (currency + omen prices from poe.ninja, in exalt):

```
V(goal) = 0
V(s)    = min_a [ c(a) + Σ_{s'} P(s'|s,a) · V(s') ]
```

- An action with a self-loop probability `p_ss` gets a closed form:
  `V(s) = (c(a) + Σ_{s'≠s} P(s'|s,a) V(s')) / (1 − p_ss)`. Repeat until it changes, e.g. spamming an Exalt
  into a fixed state is `c/p`.
- Solve with value iteration from 0, or policy iteration. First drop states that cannot reach the goal with
  probability 1 (set them to ∞).
- **Restart / buy-new-base action:** `c = price(base) + V(start)`. That makes "brick → start over" explicit.

**Stop / sell rules (profit-maximising variant):** with `S(s)` = what the current item sells for (trade2 price
check, or 0) and `G` = target market value:

```
U(goal) = G
U(s)    = max( S(s),  max_a [ −c(a) + Σ_{s'} P(s'|s,a) · U(s') ] )
```

Recommend "stop and sell" when `S(s) ≥ continuation value`. Also report `P(reach goal within budget B)`. To get
it, add the remaining budget to the state, or run Monte Carlo under the optimal policy.

**Fixed recipes (CoE-calculator style):** for a fixed sequence of steps with success probabilities
`p_1..p_n` and costs `c_k`, restarting on any miss:

```
P(route) = Π p_k
E[cost]  = (c_1 + c_2·S_1 + … + c_n·S_{n−1}) / S_n,   S_k = p_1·…·p_k
```

The single-step classic "spam until hit" gives attempts ~ Geometric(p), `E = 1/p`, `median = ⌈ln 0.5 / ln(1−p)⌉`, and
`P(success within N) = 1 − (1−p)^N`. Craft of Exile's calculator shows exactly these per-method odds and average
cost (details in the CoE doc). Its "emulator" is a hand simulator. The MDP above dominates any fixed recipe,
because it recovers in place instead of restarting.

**Monte Carlo:** simulate the concrete item (real mod ids, real removal and family rules) under a policy, N = 10⁴–10⁶
runs. Report `p̂ ± 1.96·sqrt(p̂(1−p̂)/N)` and the cost distribution (mean, p50, p90). Use it (a) to validate the
analytic chain and (b) for actions that are awkward analytically: Alchemy, Putrefaction, desecration triples with
the exclusive guarantee, Whittling level ties. Seed it for reproducibility.

### 2.6 Worked example (shape only, using poe2db Ring weights)

A ring at ilvl 82 with 0 prefixes and 3 suffixes, normal Exalted Orb. The suffix side is full, so it is the prefix pool
only. Ring prefix families from poe2db: `IncreasedLife`(8 tiers ≤ 82, each 1000), `IncreasedMana` (12 × 1000), damage
families, rarity prefix, etc. `P(IncreasedLife any tier) = 8000 / Σ prefix weights`. `P(Virile, T1) = 1000 / Σ`. With
a Greater Exalt (F = 35), life tiers with level < 35 (Hale 1, Healthy 6, Sanguine 16, Stalwart 24, Stout 33) drop
out, so the family mass is 3000 (Robust 38, Rotund 46, Virile 54) and every other family shrinks too. That is why
Greater/Perfect orbs raise top-tier odds. Note Mana's top tier Zaffre requires 75: a ring below ilvl 75 can never
get it.

---

## Part 3 — Proposed TypeScript structures

```ts
// ---------- static data (built offline from RePoE + poe2db + PoB) ----------
export type Side = 'prefix' | 'suffix';
export type ModDomain = 'item' | 'misc' /*jewel*/ | 'flask' | 'desecrated' | 'crafted' | 'veiled';
export type ModSource = 'normal' | 'essence' | 'perfect_essence' | 'desecrated' | 'corrupted' | 'breach';

export interface SpawnTagWeight { tag: string; weight: number }   // RePoE order preserved; 0/1 gate

export interface ModTier {
  modId: string;             // RePoE id, e.g. "IncreasedLife10"
  name: string;              // affix name, e.g. "Fecund"
  level: number;             // required_level
  stats: { id: string; min: number; max: number }[];
  text: string;              // RePoE text with [A|B] markup stripped
  weightByClass: Record<string, WeightValue>; // poe2db DropChance per class page
}
export interface WeightValue { w: number; source: 'poe2db' | 'coe' | 'measured' | 'assumed'; known: boolean }

export interface ModDef {           // one ladder (family × side × source)
  key: string;                      // `${source}:${side}:${type}`
  type: string;                     // RePoE ModType
  families: string[];               // RePoE groups (exclusion keys)
  side: Side;
  domain: ModDomain;
  source: ModSource;
  modTags: string[];                // implicit_tags
  addsTags: string[];               // item tags added when present
  spawnTags: SpawnTagWeight[];      // first-match gate
  tiers: ModTier[];                 // sorted by level asc
  lich?: 'ulaman' | 'amanamu' | 'kurgal';
}

export interface BaseItem {
  id: string;                       // metadata path
  name: string;
  itemClass: string;                // "Ring", "Body Armour"…
  weightClass: string;              // poe2db page key, e.g. "Body_Armours_str"
  tags: string[];
  implicits: string[];
  dropLevel: number;
  affixCaps?: { prefix: number; suffix: number };   // default rare 3/3
  boneType?: 'jawbone' | 'rib' | 'collarbone';
}

export interface EssenceDef {
  id: string; name: string; tier: 'lesser' | 'normal' | 'greater' | 'perfect' | 'corrupted';
  modByClass: Record<string, string | { outcomes: { modId: string; weight: number }[] }>;
}

// ---------- dynamic state ----------
export type Rarity = 'normal' | 'magic' | 'rare';
export interface ItemMod {
  modId: string; side: Side; families: string[]; level: number;
  values?: number[];
  fractured?: boolean; essence?: boolean;
  desecrated?: 'unrevealed' | 'revealed';
}
export interface ItemState {
  baseId: string; ilvl: number; rarity: Rarity;
  mods: ItemMod[];
  corrupted: boolean; quality?: { type: string; value: number };
  foresee?: boolean;                // Hinekora's Lock active
}

// ---------- actions ----------
export type CurrencyId =
  | 'transmute' | 'augment' | 'alteration' | 'regal' | 'exalt' | 'chaos' | 'annul' | 'alchemy'
  | 'fracture' | 'divine' | 'scour' | 'essence' | 'desecrate' | 'reveal';
export type Strength = 'normal' | 'greater' | 'perfect';
export type OmenId = string;        // ids from the omen doc, e.g. 'sinistral_exaltation'
export interface Action {
  currency: CurrencyId;
  strength?: Strength;              // floor looked up in CURRENCY_FLOOR[currency][strength]
  essenceId?: string;
  bone?: { type: 'jawbone' | 'rib' | 'collarbone'; grade: 'gnawed' | 'preserved' | 'ancient' };
  omens: OmenId[];
}
export interface ActionCost { items: { id: string; qty: number }[]; exalt: number }

// ---------- results ----------
export interface Outcome<S = ItemState> { state: S; p: number; note?: string }
export interface ActionResult<S = ItemState> {
  action: Action;
  legal: boolean; reason?: string;
  outcomes: Outcome<S>[];            // sums to 1; offers expanded as separate branches
  offer?: { k: number; options: Outcome<S>[] }; // desecration reveal: choose-1-of-k
  exact: boolean;                    // false if any weight was assumed/unknown
  assumptions: string[];             // e.g. "desecrated weight 2500 (measured)"
}
export interface Plan {
  steps: Action[]; pSuccess: number; expectedCost: number; costP90?: number;
  policy?: Map<string, Action>;      // MDP policy keyed by abstract state hash
}
```

Engine API sketch: `eligible(state, action): {mod: ModTier, def: ModDef, w: number}[]` →
`apply(state, action): ActionResult` → `solve(start, target, prices, opts): Plan`, plus `simulate(start, policy, N)`.

---

## Part 4 — Open questions (test in game or with logged data)

1. **Prefix vs suffix choice** when both sides are open: combined weighted pool (assumed) or 50/50?
2. **Minimum modifier level semantics:** does a family whose tiers are all below the floor keep its top tier (wiki), or
   drop out (POE2_HTC)?
3. **Desecration:** desecrated-exclusive weights (only one measurement, ~2500); side choice; exact 3-option sampling
   (exclusive guarantee, with or without replacement); whether Chaos/Annul can remove a desecrated mod; whether an unrevealed mod
   reserves a family.
4. **Essences:** what corrupted essences do (`EssenceMods.OutcomeModWeights`); the Perfect Essence edge case when
   removal frees the wrong side; essence on a magic item with a clashing family.
5. **Omen definitions:** "same type" for Homogenising; Catalysing magnitude; Whittling ties.
6. **Alteration** 1-vs-2 mod split; **Alchemy** prefix/suffix split; **Divine** value distribution.
7. **Hinekora's Lock** semantics (can you decline after foreseeing?).
8. **Weight coverage gaps** in poe2db (claws, daggers, flails, axes, swords, traps, jewels, charms; `1` placeholders),
   and how fast weights are re-estimated after **1.0 (2026-12-11)**. Plan a data pipeline that tolerates unknown
   weights and flags results as approximate.
9. **ToS:** the trade2 API is undocumented. Ship with an identifying UA, caching and rate-limit compliance, and the
   GGG non-affiliation notice. Clipboard or screen reading is allowed only once per manual key press (GGG developer
   docs).

## Sources

- RePoE PoE2 export: https://repoe-fork.github.io/poe2/ · repo https://github.com/repoe-fork/repoe
- poe2db: https://poe2db.tw/us/Rings (ModsView JSON) · https://poe2db.tw/us/weightings
- PoB PoE2: https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2/tree/dev/src/Data
- dat-schema: https://github.com/poe-tool-dev/dat-schema/blob/main/dat-schema/poe2/_Core.gql · pathofexile-dat: https://github.com/SnosMe/poe-dat-viewer/tree/master/lib
- Trade API: https://www.pathofexile.com/api/trade2/data/stats (and items/static/leagues/filters), search/fetch as above
- GGG developer docs (UA, rate limits, policy): https://www.pathofexile.com/developer/docs
- poe.ninja: https://poe.ninja/poe2/api/data/index-state · https://poe.ninja/poe2/api/economy/exchange/current/overview?league=Runes%20of%20Aldur&type=Currency
- poe2scout: https://api.poe2scout.com/openapi/v1.json · https://github.com/poe2scout/poe2scout
- Exiled Exchange 2 data: https://github.com/Kvan7/Exiled-Exchange-2/tree/master/renderer/public/data/en
- POE2_HTC (rules, MDP, measured desecration weight): https://github.com/Dboire9/POE2_HTC/blob/main/docs/ALGORITHM.md , docs/data-layer.md, docs/engineering-notes.md
- poe2wiki (via Wayback, live site behind Anubis/429): Perfect Exalted Orb (min modifier level), Desecrated modifier, Modifier
- Forum, min modifier level: https://www.pathofexile.com/forum/view-thread/3851632
- Weight gaps: https://github.com/guybnd/woke-poe-trade/pull/1240 · https://github.com/Rasslabsya4el/crafting-system/issues/1846
- 1.0 date / Forbidden Rites: https://massivelyop.com/2026/08/28/path-of-exile-2-previews-september-4s-forbidden-rites-league-and-1-0s-new-duelist-class/
- Prefix/suffix 50/50 claim (unsupported): https://pathofexile.gg/path-of-exile-2-crafting-guide/
