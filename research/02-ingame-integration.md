# 02 - In-game integration: how an overlay works *into* Path of Exile 2

Scope: how a third-party tool attaches to the PoE2 client, reads the hovered item, parses it, and which data it
ships, studied from the open-source overlay **Exiled-Exchange-2 (EE2)**, a PoE2 fork of Awakened PoE Trade (APT).
Plus GGG's rules for such tools and a survey of other in-game PoE2 tools.

- Date of study: 2026-12-06.
- Code studied: `https://github.com/Kvan7/Exiled-Exchange-2`, branch `master`, shallow clone at commit
  `cca30662bf31eaf38bd711e2ec1a6b899a06c40e` (2026-09-06, = release **v0.16.3**), cloned to
  `vendor/Exiled-Exchange-2`. Read only: nothing was installed, built or run.
- The `dev` branch is more recent (last commit 2026-12-05, "fix online filter radios in settings (#1087)"), so line
  numbers below are for `master`/v0.16.3.
- All paths below are relative to the clone root. `file:line` refers to that commit.
- Anything I could not confirm is marked **UNVERIFIED**.

---

## 1. Process layout

| Part | Tech | Where | Role |
|---|---|---|---|
| Main process | Electron 40 (`main/package.json`: `"electron": "^40.9.1"`), TypeScript bundled with esbuild | `main/src/` | Global hotkeys, synthetic key presses, clipboard, overlay window, game-window tracking, Client.txt tail, file writes, HTTP proxy, auto-update, tray |
| Renderer | Vue 3.2 + Vite 5 + Tailwind 3 + vue-i18n (`renderer/package.json`) | `renderer/src/` | All UI (widgets), the item **parser**, stat matching, trade queries, prices |
| Shared IPC types | TypeScript | `ipc/types.ts`, `ipc/KeyToCode.ts` | Event names/payloads, key-name maps |
| Data pipeline | Python (pandas) | `dataParser/` | Generates `renderer/public/data/<lang>/*.ndjson` + `client_strings.js` |
| Docs site | Markdown (GitHub Pages) | `docs/` | https://kvan7.github.io/Exiled-Exchange-2/ |

Native dependencies (only two, `main/package.json`):
- `electron-overlay-window@4.0.2` (SnosMe, MIT) - finds the game window by title and keeps the overlay glued to it.
- `uiohook-napi@1.5.x` (libuiohook binding) - low-level global keyboard/mouse **hook and injection**.

**Unusual IPC design.** The renderer is not wired with Electron `ipcRenderer`. The main process starts a plain HTTP
server on a random localhost port that serves the built renderer files and a WebSocket at `/events`
(`main/src/server.ts:14-80`, `startServer` ~`server.ts:90-140`; `--listen=[host][:port]` flag, see
`docs/cmd-flags.md`). The overlay `BrowserWindow` simply loads `http://localhost:<port>/index.html`
(`main/src/windowing/OverlayWindow.ts:77-92`), and the renderer connects back with `sockette`
(`renderer/src/web/background/IPC.ts:24-31`). Events are typed strings such as `MAIN->CLIENT::item-text`,
`OVERLAY->MAIN::focus-game`, `CLIENT->MAIN::update-host-config` (`ipc/types.ts:105-229`). Side effects:
- The UI can also run in a normal browser (`--no-overlay`, `OverlayWindow.ts:36`), handy for Linux/dev.
- All outbound HTTP from the renderer goes through `/proxy/<host>/...` on that local server, which re-issues it with
  Electron `net` (session cookies, CORS-free) to an allow-list of hosts (`main/src/proxy.ts:5-19`).

Startup (`main/src/main.ts`): single-instance lock (`:20`), hardware acceleration disabled on Win/Linux (`:24-26`,
needed for a transparent window), `app.enableSandbox()` (`:27`), then on `ready`: tray, logger, `GameConfig`,
`GameWindow`, `AppUpdater`, `HttpProxy`, `FileWriter`, `GameLogWatcher` (`:65-75`), and after a tick the
`OverlayWindow`, `OverlayVisibility`, `Shortcuts`, `uIOhook.start()` and the server (`:92-137`). When the renderer
sends `CLIENT->MAIN::update-host-config` the main process (re)applies overlay key, window title, shortcuts, clipboard
options, Client.txt path, game config path (`:104-126`).

---

## 2. Overlay window: attach, track, focus, click-through, display mode

### 2.1 Attaching to the PoE2 window
- `main/src/windowing/GameWindow.ts:33-46`: `OverlayController.attachByTitle(window, title, { hasTitleBarOnMac: true })`.
  The title is a user setting, default `"Path of Exile 2"` (`renderer/src/web/Config.ts:202`). APT users migrating
  must change `"windowTitle"` or the overlay attaches to PoE1 (README step 7).
- `electron-overlay-window` (native, Win32 hooks / X11 EWMH; README: "Finding target window by title - Keeping
  position and size of overlay window with target in sync - Emits lifecycle events"; "You can have only one overlay
  window") emits `attach`, `detach`, `focus`, `blur`, `moveresize`, `fullscreen`. Bounds are exposed as
  `OverlayController.targetBounds` (`GameWindow.ts:12-14`). Source read from upstream master
  (`https://github.com/SnosMe/electron-overlay-window/blob/master/src/index.ts`, v5.0.1; EE2 pins 4.0.2, behaviour
  assumed equivalent, **UNVERIFIED** for 4.0.2 specifics).
- If PoE2 runs as Administrator and EE2 does not, `attach` reports `hasAccess === false` and EE2 shows
  "PoE2 window - No access ... restart Exiled Exchange 2 with administrator rights" (`OverlayWindow.ts:170-190`).
- The overlay window is one full-size transparent `BrowserWindow` covering the game (`OverlayWindow.ts:43-53`,
  spreads `OVERLAY_WINDOW_OPTS`: `frame:false, transparent:true, show:false, skipTaskbar, fullscreenable,
  resizable, hasShadow:!mac, alwaysOnTop: mac` - upstream `index.ts:58-70`). The library resizes it on every
  `moveresize` (throttled to ~30 fps, upstream `index.ts:107-112`). Widgets are positioned inside it in CSS.
- `GameWindow.uiSidebarWidth` (`GameWindow.ts:27-31`) derives the in-game stash/inventory panel width from the window
  height (370 px at 800x600), used for stash-area detection and widget placement.

### 2.2 Click-through and focus model (two states)
1. **Game active / overlay passive (default).** On `attach`/`focus` the library calls
   `setIgnoreMouseEvents(true)` + `showInactive()` + `setAlwaysOnTop(true, 'screen-saver')` (upstream
   `index.ts:86-99, 125-139`). The overlay is drawn on top but every click goes to the game; the game keeps keyboard
   focus. Passive widgets (price-check popup that follows the cursor, stopwatch, image strip) render here.
2. **Overlay interactive.** `OverlayWindow.assertOverlayActive()` (`OverlayWindow.ts:94-103`) calls
   `OverlayController.activateOverlay()` -> `setIgnoreMouseEvents(false)` + native focus steal (upstream
   `index.ts:248-258`). `assertGameActive()` (`:105-113`) -> `OverlayController.focusTarget()` gives focus back to
   PoE2 and re-enables click-through.
- Toggle: overlay key (default `Shift + Space`, `Config.ts:161`) -> `toggleActiveState` (`OverlayWindow.ts:115-122`);
  `Escape` or `Ctrl + W` inside the overlay returns to the game (`:155-161`).
- **Hover-to-activate.** After a price check the renderer sends `OVERLAY->MAIN::track-area` with the widget rect;
  `WidgetAreaTracker` (`main/src/windowing/WidgetAreaTracker.ts:15-96`) listens to global `uiohook` mouse moves:
  if the cursor enters the widget it activates the overlay, if it moves away more than `closeThreshold` while not
  holding the modifier (Ctrl by default) it hides the "exclusive" widget. That is how "hold Ctrl and move into the
  window" works without clicking.
- `OverlayVisibility` (`main/src/windowing/OverlayVisibility.ts:15-70`) hides the overlay while **Alt alone** is held
  (275 ms delay, 85 ms if overlay is interactive) so it does not cover in-game Alt highlighting.
- Optional `hideOverlayOnBlur` hides the window when neither game nor overlay is focused (`OverlayWindow.ts:208-227`).
- Global shortcuts are **registered only while the game window is focused** and unregistered otherwise
  (`main/src/shortcuts/Shortcuts.ts:61-71, 178-290`), so the hotkeys do not leak into other apps.

### 2.3 Display mode and platform requirements (`docs/download.md:30-46`)
- "PoE display mode - ✔ Windowed Fullscreen, Windowed - ❌ Fullscreen". Exclusive fullscreen cannot be overlaid by a
  separate transparent window. Same constraint applies to any non-injecting overlay (ours included).
- Languages: "English, Russian, Portuguese, French, German, Spanish, Korean, Traditional Chinese, Japanese - ❌ Thai".
- "Not compatible with GeForce Now or any other cloud gaming service that do not forward clipboard data."
- Windows, Linux (X11 / Proton; Steam paths in `GameLogWatcher.ts`/`GameConfig.ts`), macOS (needs Accessibility
  permission, `main.ts:31-63`). Packaged as NSIS installer + portable exe, AppImage, dmg (`main/electron-builder.yml`).

---

## 3. Hotkeys and reading the hovered item

### 3.1 Hotkey plumbing
- Registration: Electron `globalShortcut.register` (`Shortcuts.ts:180`) on strings built from config
  (`renderer/src/web/Config.ts` `getConfigForHost()` ~`:692-800`). Defaults: price check `Ctrl + D`
  (`hotkeyHold: "Ctrl"`, `hotkey: "D"`, `renderer/src/web/price-check/PriceCheckWindow.vue:193-194`), locked price
  check `Ctrl + Alt + D`, wiki `Alt + W`, overlay `Shift + Space`, chat commands `F5` -> `/hideout`, `F9` -> `/exit`
  (`Config.ts:168-191`, `docs/quick-start.md`). Optional per-widget keys: open in poe2db, **open in Craft of Exile**,
  search similar in stash, item-check, library log-item (`Config.ts` ~`:715-760`).
- Game-reserved combos are refused: `Ctrl+C/V/A/F/Enter`, `Home`, `Delete`, `Enter`, arrows and the computed copy
  combo (`Shortcuts.ts:133-158`). Duplicates are dropped (`:160-175`).
- `uiohook-napi` is used (a) to **listen** globally (key logging for debug, wheel for Ctrl+scroll stash, mouse moves for
  the area tracker, Alt for visibility) and (b) to **inject** keystrokes (`keyToggle`/`keyTap`).
- Before acting, the handler force-releases the hotkey's own keys (`Shortcuts.ts:189-201`) so the injected Ctrl+C is
  not polluted by the user's still-held keys (unless `keepModKeys`, used for the "hold Ctrl" price check).

### 3.2 Simulated copy: Ctrl+C vs Ctrl+Alt+C
- EE2 **always copies with advanced mod descriptions**. It reads the game's own key binding for "Show advanced item
  descriptions" from `Documents/My Games/Path of Exile 2/poe2_production_Config.ini`,
  `[ACTION_KEYS] show_advanced_item_descriptions` (`main/src/host-files/GameConfig.ts:10-36, 87-89, 99-134`),
  default `Alt` (`GameConfig.ts:50-52`). Then `mergeTwoHotkeys("Ctrl + C", showModsKey)` -> `Ctrl + Alt + C`
  (`Shortcuts.ts:122-131, 297`).
- `pressKeysToCopyItemText()` (`Shortcuts.ts:293-324`): press modifiers down (skipping ones the user already holds,
  except on macOS), `keyTap(C)`, then release the modifiers after a **10 ms** timeout ("Game was dropping the release
  inputs for some reason").
- Order matters: `clipboard.readItemText()` is started *before* the key presses (`Shortcuts.ts:218-244`), and the
  cursor position is captured at press time (`:218`) so the popup opens next to the item.
- `docs/nothing-happens.md`: "compared to other third-party PoE tools APT uses 'Advanced Descriptions' key ...
  `Ctrl + Alt + C` is a frequent victim of global keyboard shortcuts" (ASUS GPU Tweak, Radeon Software, Discord clips,
  AHK scripts...). Log line when it fails: `warn [ClipboardPoller] No item text found.`
- Limits (`docs/faq.md`): nothing is copied in the Divination Card tab, Heist Curio display, Kirac map offers - the
  game simply does not put text on the clipboard there.

### 3.3 Clipboard polling / restoring (`main/src/shortcuts/HostClipboard.ts`)
- Constants: `POLL_DELAY = 48` ms, `POLL_LIMIT = 500` ms, `RESTORE_AFTER = 120` ms (`:4-11`). First poll after
  `initialDelay` (user setting `priceCheck.initialDelay`, default 48 ms, `Config.ts:659`, `Shortcuts.updateDelay`).
- `readItemText()` (`:31-83`): remember current clipboard; if it already holds a PoE item, blank it first so a stale
  item is not re-read (Linux writes a unique sentinel `__EE2_FORCE_EMPTY_<ts>` instead, for KDE/Proton quirks); then
  poll every 48 ms until the text starts with a localized `Item Class: ` / `Rarity: ` header (`isPoeItem`,
  `LANGUAGE_DETECTOR` for 11 locales, `:110-173`), or give up after 500 ms.
- Restoring the user's previous clipboard is **opt-in** (`restoreClipboard: false` by default, `Config.ts:166`).
- `restoreShortly()` (`:87-103`) is also used as a throttle for paste actions: one paste per 120 ms window,
  explicitly "helps against disconnects from 'Too many actions'".
- Concurrency: one poll promise at a time (`:33-35`).

### 3.4 Other input injections EE2 performs (relevant for the rules, section 7)
- Chat commands (`main/src/shortcuts/text-box.ts:16-55`): writes text to clipboard, `Enter`, `Ctrl+A`, `Ctrl+V`,
  `Enter` (+ `Enter, Up, Up, Esc` to restore last chat). One hotkey -> one chat message = one server action.
- Stash search (`text-box.ts:57-72`): `Ctrl+F`, `Ctrl+V`, `Enter` - client-side only.
- `Ctrl + wheel` outside the stash area -> `ArrowLeft/Right` tap to switch stash tab (`Shortcuts.ts:93-103`), one
  wheel notch -> one tab switch.
- OCR (Windows only): screenshot of the game window via `OverlayController.screenshot()` + Tesseract-WASM worker in
  `main/src/vision/*` for Heist gem names (`Shortcuts.ts:245-272`, `docs/ocr-guide.md`). Screen capture, no memory
  access.
- No mouse clicks are ever injected. No process memory reads, no DLL injection, no packet capture anywhere in
  `main/src` (only Win32 window tracking + global input hook).

---

## 4. Item text format and EE2's parser

### 4.1 Format (Ctrl+Alt+C, "advanced mod descriptions")
Sections separated by `--------`. First section is the name plate: `Item Class:`, `Rarity:`, name, base type.
Then (order varies by item class): properties (quality, armour, damage, spirit...), requirements, `Sockets:`,
`Item Level:`, enchant lines `(enchant)`, rune lines `(rune)`, implicit block, `Grants Skill:` block, explicit
block, flavour text, `Corrupted`, `Fractured Item`, `Note:` (price note), etc.

In advanced mode every mod is preceded by a header line in braces:
```
{ <Kind> Modifier "<affix name>" (Tier: N) — Tag1, Tag2 }
```
- `<Kind>` = `Prefix` / `Suffix` / `Implicit` / `Unique` / `Vaal Unique`, `Corruption Enhancement`, `Enhancement`,
  optionally prefixed by `Fractured `, `Desecrated `, `Crafted ` (EN strings in
  `renderer/public/data/en/client_strings.js:57-65`).
- `(Tier: N)` is the game's tier, **1 = best**, counted within the mod family for that base.
- Tags after the em dash `—` (U+2014) are the mod's display tags (Life, Defences, Elemental...). An optional third
  `—` part `N% Increased` exists for rolls scaled by a quality-like effect (`MODIFIER_INCREASED`, `client_strings.js:160`).
- Each stat line shows the rolled value and the **tier range in parentheses**: `+143(124-151) to Evasion Rating`,
  `Adds 10(1-16) to 273(239-300) Lightning Damage`. Values that do not scale end with ` — Unscalable Value`.
- **Hybrid mods** = one header followed by several stat lines (e.g. `"Hardened"`: `+70(70-86) to Armour` and
  `41(39-42)% increased Armour`; `"of Warmth"`: mana regen + light radius).
- Non-affix origins are marked with suffixes on the stat line: `(implicit)`, `(enchant)`, `(rune)`, `(added rune)`,
  `(desecrated)`, `(fractured)`, `(crafted)`, `(scourge)` (`renderer/src/parser/advanced-mod-desc.ts:6-13`).
- **Unrevealed desecrated mods** appear as a header with no tier and a placeholder line:
  `{ Suffix Modifier "of the Veil" }` + `Desecrated Suffix` (or `{ Prefix Modifier "Veiled" }` + `Desecrated Prefix`).
  EE2 treats them as `ModifierType.Veiled` and sets `item.isVeiled` (`advanced-mod-desc.ts:205-206`,
  `Parser.ts:1255-1256, 1300-1301`, `client_strings.js:43-44`).
- Revealed desecrated mods appear in two forms in the samples below: header `{ Desecrated Suffix Modifier ... }`
  (fixtures) or a normal header with `(desecrated)` at the end of the stat line (issue #618 sample). Both handled.
- Essence mods: no essence-specific marker exists in the parser or client strings; essence-only mods appear as normal
  `Prefix/Suffix Modifier` headers (e.g. `"of the Essence"` in `ArmourHighValueRareItem`). Whether *every* essence mod
  is indistinguishable in clipboard text is **UNVERIFIED**.
- Mod **spawn weights, mod groups/families, required ilvl of the tier, and the full list of tiers are NOT in the
  clipboard text**. Only: name, kind, tier number, tags, current roll and that tier's range.

### 4.2 Parser pipeline (`renderer/src/parser/Parser.ts`, 2269 lines)
- `parseClipboard(text)` (`Parser.ts:189-230`) -> `Result<ParsedItem, string>` (neverthrow). Steps:
  1. `itemTextToSections` (`:232-251`) splits on `--------`.
  2. Special case "You cannot use this item" section (`:193-197`).
  3. `parseNamePlate` (`:539-628`): `Item Class:`, `Rarity:` -> `ItemRarity` / category (Currency, Gem, DivCard...),
     name + base type (`markupConditionParser` strips `[tag|text]` markup). Wrong-language detection returns
     `item.wrong_language`.
  4. Ordered list of section parsers (`:132-187`). Each section is consumed by at most one parser
     (`SECTION_PARSED` / `SECTION_SKIPPED` / `PARSER_SKIPPED`). "Virtual" parsers run on the whole item:
     `normalizeName` (magic names -> base via `magic-name.ts`), `findInDatabase` (`:301`, base lookup in
     `items.ndjson`), then `parseItemLevel` (`:707`), `parseRequirements`, `parseArmour` (`:946`), `parseWeapon`
     (`:994`), `parseCaster`, `parseFlask`, `parseJewelery`, `parseCharmSlots`, `parseSpirit`, `parseStackSize`,
     `parseCorrupted` (`:666`, also `Twice Corrupted`, `Unmodifiable`), `parseSockets`/`parseAugmentSockets`
     (`:845-914`, `Sockets: S S S` = rune sockets), `parseMirrored`, `parseSanctified`, waystones/tablets...,
     then **five** passes of `parseModifiers` (`:1264-1318`: enchant, augment(rune), implicit, granted skill,
     explicit), then `parseFractured` (`:487`, `isFractured` if any mod is fractured), `applyAugmentSockets`,
     `applyElementalAdded`, `pickCorrectVariant`, `calcBasePercentile`.
  - Quality: `parseQualityNested` (`:916-944`) reads `Quality: +20% (augmented)` (and catalyst type on jewellery).
  - Unidentified: `Unidentified` / `Unidentified (Tier N)` regex (`client_strings.js` `UNIDENTIFIED`).
- Mod headers: `isModInfoLine` = starts with `{` and ends with `}` (`advanced-mod-desc.ts:170-172`);
  `groupLinesByMod` (`:179-198`) groups header + following stat lines (this is how hybrids stay together);
  `parseModInfoLine` (`:32-168`) splits on `—`, matches
  `MODIFIER_LINE = /^(?<type>[^"]+)(?:\s+"(?<name>[^"]*)")?(?:\s*\(Tier: (?<tier>\d+)\))?(?:\s*\(Rank: (?<rank>\d+)\))?$/`
  (`client_strings.js:159`, localized per language), strips `Fractured `/`Desecrated `/`Crafted ` prefixes into
  `ModifierType`, maps `Prefix/Suffix Modifier` to `generation`, returns `{type, generation, name, tier, rank, tags,
  rollIncr}`.
- Stat lines: `linesToStatStrings` (`stat-translations.ts:38-75`) tries growing multi-line windows so multi-line stats
  match; reminder text in parentheses is skipped. `_statPlaceholderGenerator` (`stat-translations.ts:~105-170`)
  replaces numbers with `#` and captures `value(min-max)` with the regex
  `/(?<value>(?<!\d|\))[+-]?\d+(?:\.\d+)?)(?:\((?<min>.[^)-]*)(?:-(?<max>[^)]+))?\))?/` (`:113-117`), then
  `STAT_BY_MATCH_STR` looks up the `#` template in `stats.ndjson`. Unmatched lines go to `item.unknownModifiers`.
- Output model (`renderer/src/parser/ParsedItem.ts`, `modifiers.ts`): `item.newMods: ParsedModifier[]`
  (`{ info: ModifierInfo, stats: ParsedStat[] }`, each stat with `roll {value,min,max,dp,unscalable}`) and
  legacy `statsByType` (stats summed across mods of compatible types, `sumStatsByModType`, `modifiers.ts:25-98`).
  `ModifierType` enum: pseudo, explicit, implicit, crafted, enchant, scourge, necropolis, veiled, fractured,
  rune, added-rune, sanctum, desecrated, skill (`modifiers.ts:~192-207`).
- `modsEqual(a,b)` (`modifiers.ts:~176-190`) and the Library widget's diff of `added/removed` prefix/suffix mods
  between two successive copies (`renderer/src/web/library/widget.ts:150-190`) is effectively a **craft-step logger**
  already (alpha feature, `enableAlphas` + `library`; writes CSV/NDJSON through `main/src/host-files/FileWriter.ts`).
- Tests: `renderer/specs/Parser/*.test.ts` (vitest), fixtures in `renderer/specs/Parser/items.ts` (1413 lines) and
  `mods.ts`. They are the best corpus of real clipboard texts to reuse.

### 4.3 Verbatim sample item texts (Ctrl+Alt+C)

**A. Magic item** - `renderer/specs/Parser/items.ts:183-201` (`MagicItem`)
```
Item Class: Two Hand Maces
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
```

**B. Rare with implicit and a hybrid suffix** - `items.ts:316-336` (`RareWithImplicit`)
```
Item Class: Rings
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
```

**C. Rare with fractured + desecrated (revealed) mods, enchant, fractured flag** - `items.ts:1048-1076`
(`NewExplicitTypeDefinitions`)
```
Item Class: Amulets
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
```

**D. "All modifier types": quality, rune sockets, runes, implicit, granted skill, fractured prefix, desecrated
suffix, corrupted** - `items.ts:1098-1142` (`ItemAllTheModifierTypes`)
```
Item Class: Crossbows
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
```

**E. Body armour with a hybrid prefix, a `(desecrated)` line and an essence-style suffix** - `items.ts:538-566`
(`ArmourHighValueRareItem`)
```
Item Class: Body Armours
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
```

**F. Partially revealed desecrated item (3 unrevealed suffixes)** - from EE2 issue #618
(https://github.com/Kvan7/Exiled-Exchange-2/issues/618, "half-revealed Sceptre hit with a Rib & Omen for 6 veils")
```
Item Class: Sceptres
Rarity: Rare
Dire Breaker
Rattling Sceptre
--------
Spirit: 136 (augmented)
--------
Requires: Level 14, 28 Int
--------
Item Level: 16
--------
Grants Skill: Level 5 Skeletal Warrior Minion
--------
{ Prefix Modifier "Lord's" (Tier: 7) }
36(30-36)% increased Spirit (desecrated)
{ Prefix Modifier "Instigative" (Tier: 6) — Damage }
Allies in your Presence deal 54(45-54)% increased Damage (desecrated)
{ Prefix Modifier "Snapping" (Tier: 7) — Damage, Elemental, Lightning, Attack }
Allies in your Presence deal 1 to 21(16-22) added Attack Lightning Damage (desecrated)
{ Suffix Modifier "of the Veil" }
Desecrated Suffix
{ Suffix Modifier "of the Veil" }
Desecrated Suffix
{ Suffix Modifier "of the Veil" }
Desecrated Suffix
--------
Corrupted
```
Other useful public samples: issue #963 (fractured suffix + `{ Prefix Modifier "Veiled" }` / `Desecrated Prefix` on a
rare amulet with `-1 Prefix Modifier allowed` implicit), issue #1060 (Heart of the Well, 4 unrevealed). A crafted
mod sample: `{ Crafted Suffix Modifier "of Calamity" (Tier: 3) — Attack, Critical }` (`items.ts:1371`,
`BowThreeAugments`).

Parser gotchas visible in samples: reversed ranges for "reduced" stats (`48(50-46)%`), decimals (`7.59(7-7.9)%`),
"Adds X to Y" two-value ranges, `(augmented)`/`(unmet)` annotations in properties, localized headers for 9 languages.

---

## 5. Data shipped with the app and how it is generated

### 5.1 Files (`renderer/public/data/<lang>/`, 10 locales: en, ru, de, fr, es, pt, ja, ko, cmn-Hant, th)
| File | Size (en) | Content |
|---|---|---|
| `stats.ndjson` | 880 KB, 2526 lines | One stat per line: `ref` (template with `#`), `matchers` (strings incl. negated forms), `better`, `trade.ids` per mod type, internal stat `id` |
| `items.ndjson` | 1.7 MB, 4063 lines | Base types, uniques, gems, currency: name/refName/namespace/icon/w/h/tags/`craftable.category`/armour ranges/rune `augment` data/tradeTag |
| `client_strings.js` | 8 KB | Localized UI strings and regexes of the game (`Item Class: `, `Prefix Modifier`, `MODIFIER_LINE`...) |
| `app_i18n.json` | 24 KB | EE2's own UI translations |
| `items-name.index.bin`, `items-ref.index.bin` | built by `npm run make-index-files` (`renderer/src/assets/make-index-files.mjs`) | FNV-1a hash -> byte offset indexes for binary search (`renderer/src/assets/data/index.ts:95-115, 157-200`) |

Snippets (verbatim, `renderer/public/data/en/stats.ndjson`):
```json
{"ref": "# to maximum Life", "better": 1, "matchers": [{"string": "# to maximum Life"}], "trade": {"ids": {"explicit": ["explicit.stat_3299347043"], "implicit": ["implicit.stat_3299347043"], "fractured": ["fractured.stat_3299347043"], "enchant": ["enchant.stat_3299347043"], "rune": ["rune.stat_3299347043"], "desecrated": ["desecrated.stat_3299347043"], "crafted": ["crafted.stat_3299347043"]}}, "id": "base_maximum_life"}
{"ref": "#% increased Physical Damage", "better": 1, "matchers": [{"string": "#% increased Physical Damage"}, {"string": "#% reduced Physical Damage", "negate": true}, {"string": "No Physical Damage", "value": -100}], "trade": {"ids": {"explicit": ["explicit.stat_1509134228"], "fractured": ["fractured.stat_1509134228"], "enchant": ["enchant.stat_1509134228"], "rune": ["rune.stat_1509134228"], "desecrated": ["desecrated.stat_1509134228"], "crafted": ["crafted.stat_1509134228"]}}, "id": "local_physical_damage_+%"}
```
`items.ndjson`:
```json
{"name": "Hunter Hood", "refName": "Hunter Hood", "namespace": "ITEM", "icon": "https://web.poecdn.com/gen/image/...HelmetDex05.png", "tags": ["dex_armour", "vaal_basetype"], "craftable": {"category": "Helmet"}, "w": 2, "h": 2, "armour": {"ev": [158, 158]}}
{"name": "Greater Iron Rune", "refName": "Greater Iron Rune", "namespace": "ITEM", ..., "tags": ["rune", "rune_greater"], "tradeTag": "greater-iron-rune", "craftable": {"category": "SoulCore"}, "augment": [{"categories": ["Bow", "Claw", ...], "string": "#% increased Physical Damage", "values": [18], "tradeId": ["rune.stat_1509134228"], ...}]}
```
Types: `renderer/src/assets/data/interfaces.ts` (`Stat`, `StatMatcher`, `BaseType`, `TranslationDict`...).

### 5.2 Pipeline (`dataParser/`, Python)
- `dataParser/src/main.py`: `--pull` runs `GameDataProvider().run_export()` = the **`pathofexile-dat`** CLI (SnosMe's
  exporter from `poe-dat-viewer`) in `dataParser/data/vendor` (`providers/game_api.py`), configured by
  `dataParser/data/vendor/config.json`: reads the **local Steam install** of PoE2 (bundles/GGPK), exports the
  `data/StatDescriptions/*.csd` files and these tables/columns: `BaseItemTypes, ArmourTypes, ItemClasses,
  WeaponTypes, ItemClassCategories, SkillGems, SkillGemInfo, Mods (Id, Domain, Name, Stat1..6, ModType,
  Stat1..6Value, RadiusJewelType, Level, GenerationType, Families, ImplicitTags), Tags, Words, Stats, ClientStrings,
  GoldModPrices, Blight*, PassiveSkills, ExpeditionFactions, SoulCore*, NPCs, WorldAreas, MonsterVarieties`, in 9
  translations.
- Then `TradeApiProvider(lang).pull()` downloads `/api/trade2/data/{filters,stats,items,static}` from each locale's
  pathofexile.com domain (`constants/urls.py`), with a header-driven rate limiter (`services/rate_limiter.py`).
- `NdBuilderService` merges game stat descriptions with trade stat ids -> `output/<lang>/stats.ndjson`,
  `items.ndjson`; `ClientStringsBuilder` -> `client_strings.js`; `--push` copies them into
  `renderer/public/data/<lang>/`. README: the author develops it "in a different private repo", so the public copy
  may lag.
- The README acknowledges RePoE, but the current pipeline uses `pathofexile-dat` + trade API, not RePoE.

### 5.3 Does EE2 know mod tiers / spawn weights? **No.**
- The `Mods` table export **omits** `SpawnWeight_*`, `GenerationWeight_*` and mod-group columns, and the builder
  only uses `Mods` for map gold prices (`dataParser/src/services/nd_builder_service.py:438-443`).
- Interfaces `StatTier`/`StatTierMod` exist in `renderer/src/assets/data/interfaces.ts:11-26` but are **unused**
  (legacy from APT; grep finds no reference).
- All tier display in the UI (`FilterModifierTiers.vue`, `SourceInfo.vue`, `create-stat-filters.ts:150, 483`) comes
  from `mod.info.tier` parsed from the clipboard header. EE2 cannot tell you which tiers exist above the current one,
  the ilvl needed, weights, or odds. **A crafting assistant needs its own mod database** (options in 7.7: repoe-fork PoE2
  export, poe2db, or our own `pathofexile-dat` export *with* weight columns).
- The only "crafting" integration in EE2 is a hotkey that opens Craft of Exile with the item pre-imported:
  `https://craftofexile.com/?game=poe2&eimport=<urlencoded clipboard>` (`renderer/src/web/item-check/hotkeyable-actions.ts:121-127`).
  Also poe2db and poe2wiki links (`:114-120`).

---

## 6. Other subsystems

- **Trade API (PoE2).** Endpoints: `/api/trade2/search/{league}` (`renderer/src/web/price-check/trade/pathofexile-trade.ts:1272`),
  `/api/trade2/fetch/{ids}?query=` (`:1316`), `/api/trade2/exchange/{league}` (`pathofexile-bulk.ts:79`),
  `/api/trade2/data/{stats,items,leagues}` (`web/background/TradeData.ts:54,104`, `Leagues.ts:53`). Realms
  `pc-ggg` / `pc-garena` (pathofexile.tw). Rate limits: client starts at 1 request / 5 s per policy (SEARCH,
  EXCHANGE, FETCH) then rebuilds its limiters from `x-rate-limit-rules`, `x-rate-limit-<rule>` and
  `x-rate-limit-<rule>-state` response headers with a configurable latency margin `apiLatencySeconds`
  (`price-check/trade/common.ts:51-110`); results cached with a TTL derived from the limits (`trade/Cache.ts`).
  Requests carry Electron's default user agent (`proxy.ts:50`) and the session cookie of the built-in browser (used
  for private leagues, `docs/private-leagues.md`). No OAuth.
- **Prices.** poe.ninja PoE2 economy data, fetched through the author's own mirror `api.exiledexchange2.dev/proxy/...`
  (`item-drop.json`, `namespaceMap.json`, `<league>/overviewData.json`, `web/background/Prices.ts:160-210`), refreshed
  on interest; links to `poe.ninja/poe2/economy/...` (`:287`). poeprices.info ML prediction kept but flagged as not
  supporting PoE2 advanced text (`price-prediction/poeprices.ts:69, 139`).
- **Client.txt.** Opt-in (`readClientLog: false` by default, `Config.ts:156, 232`). `main/src/host-files/GameLogWatcher.ts`
  guesses the standalone/Steam paths (`:9-33`), `fs.watchFile` every 450 ms (`:115`), reads appended bytes in 64 KB
  chunks and broadcasts lines (`:135-159`). Renderer parser `renderer/src/web/client-log/client-log-parser.ts`
  extracts zone loads (`Generating level N area "X" with seed`), level-ups, deaths, skill points, permanent bonuses,
  AFK, map navigation (documented in `docs/client-log-parser.md`). Used for the XP tracker / leveling widgets.
- **Chat commands.** User-configurable list `{text, hotkey, send}`, `@last` placeholder for last whisper
  (`Config.ts:135-191`, `text-box.ts`).
- **Multi-language.** Game-text parsing in 9 game languages via per-language `client_strings.js` + `stats.ndjson`
  (Thai not supported); UI translated via Codeberg Weblate (`app_i18n.json`, README badge); the clipboard detector
  knows 11 header variants (`HostClipboard.ts:117-173`).
- **Settings.** `%APPDATA%\exiled-exchange-2\apt-data\config.json` (`main/src/host-files/ConfigStore.ts:9-11`),
  versioned with migrations up to `configVersion 35` (`Config.ts` ~`:240-690`); edited in the Settings widget.
- **Widgets system.** A widget = Vue SFC with a static `widget: WidgetSpec` (`type`, `instances: single|multi`,
  `initInstance`, `defaultInstances`) registered in `renderer/src/web/overlay/widget-registry.ts:18-39`. Common
  state `Widget {wmId, wmType, wmTitle, wmWants, wmZorder, wmFlags}` (`web/overlay/widgets.ts:1-25`), flags like
  `hide-on-blur`, `invisible-on-blur`, `menu::skip`. Hotkeys reach widgets via `copy-item` actions with a `target`
  string (e.g. `"price-check"`, `"item-check"`, `"log-item"`) and the `MAIN->CLIENT::item-text` event
  (`hotkeyable-actions.ts:85-112`, `WidgetItemCheck.vue:82`). **There is no plugin API**: adding a "crafting" widget
  means a fork that (1) adds a Vue component + registry line, (2) adds a `copy-item` target + hotkey field in
  `Config.ts getConfigForHost()`, (3) reuses `parseClipboard`. That is ~3 touch points; the main process needs no
  change.
- **Auto-update.** `electron-updater` against GitHub releases (`main/src/AppUpdater.ts`, `electron-builder.yml`
  `publish: github`), check every 16 h and at startup, auto-download except portable/macOS, `--no-updates` flag.
- **Telemetry.** None found besides the price-data mirror requests. `RemoteLogger` is local log forwarding to the
  settings "Debug" tab (name is misleading; **UNVERIFIED** that nothing is sent remotely, I did not read it fully).
- **License.** MIT (`LICENSE`, "Copyright (c) 2020 Alexander Drozdov"), inherited from APT. Reuse/fork allowed with
  the copyright + permission notice kept. Separate note: `AI_POLICY.md` says "Maximum generally allowed is end of line
  completion. Please do not use agents or copy-paste blocks of code from llms." - a contribution policy for PRs to EE2,
  not a license term, but relevant if we ever upstream. Data files embed GGG game text/icons (GGG IP, common
  community practice). `electron-overlay-window` and `uiohook-napi` are MIT too.

---

## 7. GGG rules for third-party tools and status of other tools

### 7.1 Official rules (developer docs "Third-Party Policy", applies to PoE1 and PoE2)
Source: https://www.pathofexile.com/developer/docs (re-fetched and checked 2026-12-06). Verbatim excerpts:
- Overlays (screen, clipboard, logs): "Apps that use information sourced from the screen, the clipboard, or the
  game's logs must follow our overlay rules" - "You may only read this information as long as the user is aware of
  what you are doing with that data." - "**Reading from the screen or clipboard may only be performed once per manual
  key press.**"
- Macros: "Macros must be invoked manually by the user." (no timers, no reaction to file changes or to screen
  content - paraphrase) - "Each macro invocation must have one set function (it cannot cycle between actions)." -
  the resulting function may only perform **one action that interacts with the game** (example given: sending a
  single chat message or command).
- Breaking overlay/macro rules can lead to account termination for the developer and the users.
- Apps that interact with the game client or its files: "strictly against our Terms of Use" - "Creation or use of
  these type of applications will result in immediate account termination."
- Standalone executables: "While not encouraged, these are permitted." They must use a **public OAuth client** to
  call GGG APIs and must not embed keys. Web apps are described as the safest option.
- Required notice: "This product isn't affiliated with or endorsed by Grinding Gear Games in any way."
- API: identifiable `User-Agent: OAuth {clientId}/{version} (contact: {contact})`; dynamic rate limits announced in
  `X-Rate-Limit-*` headers, `Retry-After`; repeated 4xx count against you; "It is against our Terms of Use (section
  7i) to reverse-engineer endpoints outside of this documentation." **New OAuth applications are currently not
  accepted** ("We are currently unable to process new applications.").
- OAuth for desktop apps = public client, Authorization Code + PKCE, local redirect, no `service:*` scopes
  (https://www.pathofexile.com/developer/docs/authorization).
- The PoE2 trade search (`/api/trade2/search|fetch|exchange`) is **not** in the documented API reference
  (https://www.pathofexile.com/developer/docs/reference); every price-check tool uses it anyway. Grey zone.

### 7.2 Terms of Use (https://www.pathofexile.com/legal/terms-of-use-and-privacy-policy)
Defines "PoE" as "'Path of Exile' and/or 'Path of Exile 2'". Relevant clauses (per the sub-agent's fetch): 7.2
modifying the client or its data "including through third parties and third-party tools"; 7.3 automated software /
bots; 7.5 connecting through software other than the authorised client; 7.9 reverse engineering / establishing
"communication protocols" (covers packet sniffing). Memory reading is not named explicitly; it falls under 7.2 and
the "interact with the game" ban (explicit GGG wording on memory reading: **UNVERIFIED**). The privacy policy says the
client collects the running process list (PC). No PoE2-specific tool policy found.

The popular phrase "one server action per keypress" is community shorthand (e.g. EE2 FAQ: "does one server action
per button press and doesn't interact with the game client itself ... it can be considered safe", `docs/faq.md`); the
official wording is "one action that interacts with the game".

### 7.3 GGG statements about APT / EE2 / overlays
- No official whitelist. Chulainn_GGG (2024-01-04, about Awakened PoE Trade): "we do not encourage the creation or
  use of any third-party tools… we would be unable to guarantee if a specific tool is allowed or would remain allowed
  in the future." https://www.pathofexile.com/forum/view-thread/3474232/filter-account-type/staff
- CoryA_GGG (2024-12-15) gave the same answer for Overwolf PoE Overlay II: https://pathofexile.com/forum/view-thread/3637217
- Nichelle_GGG (2024-02-15): refrain from programs that automate or do "more than one action with a keystroke or
  mouse click", that interact with the client, or that "provide information that isn't normally visible".
  https://www.pathofexile.com/forum/view-thread/3491960/filter-account-type/staff
- ShaunB_GGG (2023-08-23) on a screen-reading auto-click macro: "would likely breach our Terms of Use".
  https://www.pathofexile.com/forum/view-thread/3415059
- A player thread "I got banned because of using Exiled Exchange 2" exists without visible staff answer
  (https://www.pathofexile.com/forum/view-thread/3777565); cause **UNVERIFIED**. No AutoHotkey-specific GGG statement
  found (**UNVERIFIED**).
- Note on "information that isn't normally visible": tiers/ranges are visible in-game with Alt (advanced
  descriptions), so showing them is fine. Showing **mod pools and odds** is data from external databases (like
  poe2db / Craft of Exile, both tolerated for years); not information extracted from the client. Low risk, but
  formally not endorsed.

### 7.4 How EE2 maps onto these rules
| Behaviour | Code | Assessment |
|---|---|---|
| 1 hotkey -> injected `Ctrl+Alt+C` -> clipboard polled for <= 500 ms until item text appears | `Shortcuts.ts:215-244`, `HostClipboard.ts:31-83` | Consistent with "once per manual key press" (one logical read per press; the 48 ms polling is an implementation detail, a strict reading could object - low risk, years of APT use) |
| Chat command: one hotkey -> several keystrokes -> one chat message | `text-box.ts:16-55` | Explicitly the official example of one action |
| `Ctrl+wheel` -> one arrow key per notch | `Shortcuts.ts:93-103` | One input -> one (client-side) action |
| Reads `Client.txt` (opt-in) | `GameLogWatcher.ts` | Allowed ("game's logs"); EE2 only displays, never triggers inputs from it |
| Reads `poe2_production_Config.ini` to learn the Alt key | `GameConfig.ts` | Read-only access to a game settings file; arguably "interacts with game files" in a very literal reading. Low risk, but we could ask the user instead |
| Screenshot + OCR on hotkey | `vision/*` | "Screen ... once per manual key press" OK |
| No mouse injection, no memory, no packets, no DLL | whole `main/src` | OK |

### 7.5 Other in-game PoE2 tools (status late 2026)
| Tool | What it does / crafting | Stack | License | Status | Link |
|---|---|---|---|---|---|
| **Exiled Exchange 2** (Kvan7) | PoE2 price check, item info, map/waystone check, XP/leveling tracker, library (alpha item log with mod diff), Craft of Exile / poe2db links. Item editor previews runes/catalyst quality. No crafting planner, no mod pools | Electron + Vue, uiohook-napi, electron-overlay-window | MIT | v0.16.3 (2026-09-06), dev branch pushed 2026-12-05, ~1.2k stars | https://github.com/Kvan7/Exiled-Exchange-2 |
| **Awakened PoE Trade** (SnosMe) | PoE1 price check; EE2 is the PoE2 fork | Electron + Vue | MIT | active for PoE1, v3.30.103 (2026-11-30), 2.6k stars | https://github.com/SnosMe/awakened-poe-trade |
| **Sidekick** | "A Path of Exile and Path of Exile 2 companion tool. Price check items, check for dangerous map modifiers". No crafting | C# .NET 10, Blazor UI in Avalonia + WebView (WebView2 on Windows), SharpHook (libuiohook), TextCopy | MIT | v2026.11.10 (2026-11-22) | https://github.com/Sidekick-Poe/Sidekick |
| **XileHUD** | PoE1+PoE2 overlay; Ctrl+Q copies item; mod lists **with weighting**, crafting-currency helper, PoE2 "Whittling Helper" showing parsed affixes/tiers. Closest existing thing to our idea | TypeScript, Vite, uiohook-napi (Electron per repo, details **UNVERIFIED**) | **GPLv3** (code reuse would force GPL) | beta, 2026 | https://github.com/XileHUD/poe_overlay |
| PoE-2-Craft-Assistant | Electron overlay: Ctrl+C then Alt+E -> fixed craft plan with per-attempt odds and brick risk, LLM explains the plan | Electron, React, TS, uiohook-napi | not stated (cannot reuse) | 5 commits, toy | https://github.com/LDanielMoletta/PoE-2-Craft-Assistant |
| Craft-master-67 / Exilewise | Web app (not overlay): paste item text, matches mod group/tier, plans craft by expected cost; data from repoe-fork PoE2 + poe2scout prices | Next.js, TS, SQLite | MIT | 0 stars | https://github.com/Cynfinitely/Craft-master-67 |
| Craft of Exile (PoE2 mode) | Reference crafting calculator/emulator/mass simulator for PoE2 (omens, desecration, fractures); imports EE2 clipboard via `?game=poe2&eimport=` | web | proprietary | active | https://www.craftofexile.com/?game=poe2 |
| Lailloken UI | AHK overlay (mostly PoE1 QoL); author states GGG "has never approved any (local) 3rd-party tool" | AutoHotkey v1.1 | - | - | https://github.com/Lailloken/Lailloken-UI |
| Others (small/unfinished) | ggwpaspera-main/craft-overlay, GabrielC0ut/poe2-craft-advisor, JerkyJesse/poe2-mirror-crafter, Aaroncrowcito/poe-companion (PoE2 crafting sim on PoB data) | - | - | **UNVERIFIED** details | GitHub search |

### 7.6 Alternative tech for an overlay
- **Electron + electron-overlay-window + uiohook-napi** (EE2, APT, XileHUD): proven on Win/Linux(X11)/macOS, ready
  focus/click-through handling; cost: ~150-250 MB RAM, Chromium bundle size.
- **C# .NET + Avalonia/WPF + SharpHook** (Sidekick): native Windows, good perf, WebView for UI; window tracking via
  Win32 (`SetWinEventHook`, `GetWindowRect`) must be written or borrowed from Sidekick (MIT).
- **Tauri (Rust + WebView2)**: small footprint, could reuse the Vue renderer and the TS parser as-is; but no
  equivalent of `electron-overlay-window` exists (must implement Win32 tracking, `WS_EX_TRANSPARENT`/`WS_EX_LAYERED`
  click-through, focus switching ourselves), and `rdev`/`global-hotkey` crates replace uiohook. No PoE2 Tauri overlay
  found (**UNVERIFIED** absence).
- **OCR-based** (screen reading): allowed once per key press, but strictly worse than clipboard for items (no tier
  headers, fonts/locales/HDR issues). Only useful where the game copies nothing (EE2 uses it for Heist gems only).
- Not allowed in any stack: memory reading, DLL injection/hooks into the game, packet sniffing, auto-clicking.

### 7.7 Data sources for mod tiers and weights (input for the crafting engine)
- poe2db: "Weight information cannot be obtained from game file." Weights compiled by the community (Krakenbul)
  from recombinator results and trade listings. https://poe2db.tw/us/weightings
- Craft of Exile: "the information regarding modifier weightings is not part of the game client's for Path of Exile
  2"; normalised community estimates, can change each patch. https://www.craftofexile.com/weightings?game=poe2
- **repoe-fork** PoE2 export (https://repoe-fork.github.io/poe2/, labelled "PoE2 version 0.5.5.10"): `mods.json`,
  `mods_by_base.json`, `base_items`, `stat_translations`, `tags`, `item_classes`, `augments` - tiers, required level,
  groups, stats, spawn tags; `spawn_weights` are read from the client tables so for PoE2 they are expected to be
  empty/placeholder (**UNVERIFIED**: file >10 MB not inspected).
- `pathofexile-dat` / poe-dat-viewer (SnosMe): supports PoE2 `.datc64`; EE2 already drives it (section 5.2) so we can
  export the same `Mods` table **including** `SpawnWeight_*`, `Families`, `Level`, `GenerationType` columns ourselves.
- Conclusion: tiers / ilvl / groups / pools = derivable from game data; **weights = community estimates** -> any odds we
  display must be labelled as estimates and versioned per patch.

---

## 8. Recommended architecture for the Crafter Assistant overlay

### 8.1 Recommendation in one paragraph
Build the Crafter Assistant as an **Electron + Vue overlay that reuses EE2's in-game layer and item parser (MIT)**
and adds a new, separate **crafting engine + mod database**. Fastest path: a **thin fork of EE2** that adds one
"Craft" widget (3 touch points, section 6) to validate the UX in-game within days, while the crafting engine is
written as an independent TypeScript package (no Vue/Electron dependency) so it can later move into a standalone app
(or a Tauri/C# shell) without rewrite. Keep the input model strictly "one manual key press -> one clipboard read ->
display", never click, never chain game actions.

### 8.2 Reuse from EE2 vs write new
| Layer | Decision | EE2 source |
|---|---|---|
| Window attach/track, click-through, focus toggle, admin-rights warning | **Reuse as-is** | `main/src/windowing/GameWindow.ts`, `OverlayWindow.ts`, `OverlayVisibility.ts`, `WidgetAreaTracker.ts`, dep `electron-overlay-window` |
| Global hotkeys registered only while PoE2 focused, reserved-key filtering | **Reuse** | `main/src/shortcuts/Shortcuts.ts:61-71, 110-176` |
| Injected `Ctrl + <AdvancedKey> + C` + clipboard poll | **Reuse** (keep 10 ms release hack, 48/500 ms polling, stale-item clearing, Linux sentinel) | `Shortcuts.ts:293-324`, `HostClipboard.ts` |
| Reading the Advanced-descriptions key from the game ini | Reuse, but **also offer a manual setting** (avoid touching game files if GGG ever objects) | `host-files/GameConfig.ts` |
| Main<->renderer transport (local HTTP + WS) | Reuse in the fork; in a standalone app plain Electron IPC is simpler | `main/src/server.ts`, `renderer/src/web/background/IPC.ts` |
| Item text parser (sections, rarity, base lookup, ilvl, quality, sockets/runes, corrupted, fractured, desecrated, veiled, tier headers, hybrid grouping, `value(min-max)` rolls, 9 languages) | **Reuse** - biggest saving; extend with: unrevealed prefix/suffix counts, `-N Prefix Modifier allowed`, omen/essence context if detectable | `renderer/src/parser/*`, `public/data/<lang>/{stats,items}.ndjson`, `client_strings.js` |
| Parser test corpus | **Reuse** and grow with crafting-specific samples | `renderer/specs/Parser/items.ts`, `mods.ts` |
| Mod-diff between two copies (what the last currency changed) | **Reuse idea/code** from Library widget | `renderer/src/web/library/widget.ts:150-190`, `modsEqual` |
| Widget shell (drag, hide, anchor, hide-on-blur) | Reuse | `renderer/src/web/overlay/*` |
| Price data (poe.ninja via EE2 mirror), trade search | Reuse only if we show craft cost; prefer documented/community sources (poe2scout, poe.ninja) with proper UA; do **not** depend on `api.exiledexchange2.dev` (author's private mirror) | `web/background/Prices.ts`, `price-check/trade/*` |
| Craft of Exile export link | Reuse (cheap "open in simulator" escape hatch) | `item-check/hotkeyable-actions.ts:121-127` |
| **Mod database** (per base/item class: all prefixes/suffixes, tiers, ilvl, groups/families, tags, ranges, desecrated/essence/corrupted pools, weights) | **New**: build from our own `pathofexile-dat` export (EE2's `dataParser/data/vendor/config.json` plus `SpawnWeight_*`, `Families`, `GenerationType`, `Level`) or repoe-fork PoE2 JSON; weights from community sources (licence/permission needed for poe2db/CoE numbers) | - |
| **Matching clipboard mods to DB mods** (header name + generation + item class/base tags -> mod id; tier number and roll range as cross-check) | **New** | - |
| **Crafting engine** (state = parsed item + open affix slots; actions = currency/omen/essence/desecration; outcome probabilities; next-step suggestion vs target spec) | **New**, pure TS package with unit tests | - |
| **Target spec UI** ("I want T1-T2 life + 2 res on this base") and craft log | **New** Vue widget | - |

Rough fork footprint: new widget component + registry line (`widget-registry.ts`), new `copy-item` target + hotkey
field (`Config.ts getConfigForHost()`), new data files under `public/data/`, the engine package. Main process:
unchanged.

### 8.3 Safe input model (respecting GGG rules)
1. **Explicit hotkey per read**, e.g. `Ctrl + Shift + X` = "analyse hovered item". One press -> one synthetic
   `Ctrl + Alt + C` -> one clipboard read -> display. Never read on a timer, on clipboard change alone, on mouse
   clicks, or on Client.txt events.
2. Optional **passive variant**: the user presses the game's own `Ctrl + Alt + C`; we observe that keydown with
   uiohook and read the clipboard once. Zero injection at all; same "once per manual key press" guarantee.
3. **Never inject mouse input**, never apply currency, never "reroll until hit". The user right-clicks the currency
   and left-clicks the item; the tool only tells what to do next and what changed (diff vs previous read).
4. Clipboard: restore the user's previous clipboard by default (EE2 has it opt-in) and never persist item text
   outside the user's machine; tell the user what is read (overlay rule "user is aware").
5. Read-only file access: Client.txt only if needed (e.g. league/zone context), never trigger actions from it.
   Do not read or write anything else in the game folder; prefer asking the Advanced-descriptions key in settings.
6. No memory reading, no DLL/overlay injection into the game process (no in-game DirectX overlay), no packet capture,
   no undocumented GGG endpoints beyond what price checkers already use; no OAuth needed for a pure crafting tool
   (and new OAuth apps are not accepted anyway).
7. Show "This product isn't affiliated with or endorsed by Grinding Gear Games in any way." in the app.
8. Hotkeys registered only while the PoE2 window is focused (EE2 behaviour).
9. Requirements to document: Windowed or Windowed Fullscreen (not exclusive Fullscreen); run as admin only if PoE2 is.

### 8.4 Risks
- **Policy risk**: GGG never approves tools; rules can change; enforcement is opaque (ban thread on EE2, cause
  unknown). Mitigation: minimal input model above, no automation, open source, clear notice.
- **Odds accuracy**: PoE2 spawn weights are not in the client; all public weights are community estimates that drift
  each patch. Mitigation: label as estimates, version the dataset per patch, show sample size/source, let the engine
  degrade to "pool + tiers without odds".
- **Data freshness**: every league/patch changes mods, bases, client strings and possibly the clipboard format.
  EE2's data pipeline is maintained in the author's private repo and pushed manually; a fork inherits that lag.
  Mitigation: own `pathofexile-dat` export job + parser tests on fresh samples on patch day.
- **Clipboard format gaps**: no essence/omen markers (**UNVERIFIED** for essence), unrevealed desecrated mods carry
  no tier, mod names can collide across item classes (need base-aware matching), localized headers. Some places copy
  nothing (Div card tab, Heist curio, Kirac).
- **Ctrl+Alt+C conflicts** with GPU/Discord/AHK global shortcuts ("No item text found").
- **Exclusive fullscreen and cloud gaming** unsupported; admin-rights mismatch blocks attachment.
- **Licensing**: EE2/APT/Sidekick MIT = reusable with notice; XileHUD GPLv3 = do not copy code unless we go GPL;
  PoE-2-Craft-Assistant unlicensed = do not copy; poe2db/Craft of Exile weight tables = ask permission before
  redistributing. GGG text/icons in data files = community-tolerated, not licensed. EE2 `AI_POLICY.md` forbids
  LLM-written code in PRs to EE2 (only matters if we upstream).
- **Fork maintenance**: EE2 changes often (dev branch daily); keep our additions isolated (separate widget + separate
  engine package) to rebase cheaply.
- **Undocumented trade API** (if we add cost estimates): rate-limit bans, not covered by GGG docs; prefer poe.ninja /
  poe2scout aggregates and cache aggressively.
- **Electron footprint/perf** (~200 MB RAM, hardware acceleration disabled for transparency): acceptable for a
  helper; Tauri/C# rewrite of the shell later is possible because engine + parser are plain TS.
