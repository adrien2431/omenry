# Omenry

[![CI](https://github.com/adrien2431/omenry/actions/workflows/ci.yml/badge.svg)](https://github.com/adrien2431/omenry/actions/workflows/ci.yml)
[![Latest release](https://img.shields.io/github/v/release/adrien2431/omenry?label=download)](https://github.com/adrien2431/omenry/releases/latest)

*Omenry: the art of reading omens.*

An in-game item companion for **Path of Exile 2**. Copy an item with Ctrl+Alt+C, and a panel next to it tells you
what the item is worth, whether to keep or sell it, and which currency to use next, with the real odds.

<p align="center">
  <img src="docs/panel.png" alt="The panel on a rare ring: tier, verdict and price at the top, the next move and every currency move on the left, the trade search on the right" width="760">
</p>

- **Next move.** The best currency to use now, with the average gain, the chance it gets better or worse, and the
  cost. It also says when a move is worth waiting for, such as an omen you do not have yet.
- **Reforging (1.0).** Forgemarks (Iron, Hide, Gold, Raw Bloodstone) and Bloodvials (Komaki, Eldra, Rithva, Sevira) are
  moves like any currency: which modifiers to mark, with which material, and the exact odds of what the Reforging Bench
  makes of them. Bloodforged modifiers can be picked as targets, and a copied item with marks on it is read as such.
- **Tier S / A / B / C.** Compares any item, crafted or not, with the best it could roll for its build goal, so you
  know at a glance whether to keep, sell or vendor it.
- **Price check.** Searches the official trade site like Exiled Exchange 2 does, right beside the moves. You tick
  the modifiers to match, and you get a price range, a suggested listing price in the currency similar items are
  listed in (exalts, chaos, chance, divines...), or a plain "vendor it". Gems (Lineage supports too), waystones,
  tablets, relics and logbooks are priced as well: no crafting advice for them, only the price check.
- **Runic Remnant.** Open the Runeshape Combinations panel and nothing else to do: each reward gets its value
  and the runes its recipe inscribes (named by tier: Opulent, then Power, Death, Bond, then Time, Oath, Rebirth)
  beside it in the game's own panel. The pick follows a Grand Expedition guide: a reward of 3 div or more is kept, an
  Opulent row is rushed, else the best runes win, each counted once since runes do not stack. When the best runes sit
  on a short row, a second frame marks the 7+ rune row for the end of the expedition. A Remnant of 5 runes or fewer
  with no good purple rune and nothing worth 10 ex (change it in Settings) says "Reroll". Settings can switch the pick
  to price only (the most valuable reward, "Skip" under 10 ex) and hide the runes. Scroll and the new rows are read;
  close the panel and it all goes.
- **Well of Souls.** Reveal a desecrated modifier and each option shows its tier and roll from the game data
  ("T3 of 8, 33 (31–35)", or "Desecrated, Amanamu"). The one that adds most to your goal is framed. Copy the item
  before the Well to judge on that item; otherwise every base that can be offered those options is checked, and there
  is a pick only when they all agree.
- **Stash values.** Open a stash tab and press Ctrl+Alt+V: each stack gets what it is worth in its bottom right corner,
  in divines, chaos or exalts, whichever is the largest it makes one of. Prices are what players paid on the in-game
  Currency Exchange in the last full hour (GGG's public history). `~` marks a price with few trades or that jumps about
  (then the day's average), or a count the game itself shortens (18.2K). A stack that cannot be read for sure gets no
  label. Needs a game window 1440 pixels high for now.
- **Currency value.** Copy a stack of currency, essences, bones, omens or runes: the panel shows its value,
  the value of the stack, and the cheapest live offers on the official currency exchange.
- **Target planner.** Pick the modifiers you want, sorted by how likely they are to roll at this item level (from
  the game's spawn weights); the planner finds the cheapest sequence of currency to get there and simulates the
  budget it takes.
- **Your currency.** Tick the currencies you are willing to use, with their icons, and every suggestion sticks to
  them.
- **AI coach (optional).** Ask questions in plain words. It runs the `claude` command line already installed on your
  PC.

<p align="center">
  <img src="docs/panel-target.png" alt="The Target tab: the ring's three modifiers plus maximum Mana, the average cost, the next move with its odds, and the modifiers to add sorted by likelihood" width="400">
</p>

## Install

1. Download `omenry-setup-X.Y.Z.exe` from the
   [latest release](https://github.com/adrien2431/omenry/releases/latest) and run it.
   It installs for your Windows account only: no administrator rights, nothing to configure.
2. The installer is not code-signed yet, so Windows SmartScreen may show "Windows protected your PC". Click
   **More info**, then **Run anyway**.
3. Start Path of Exile 2. The app sits in the tray, and the panel appears when you copy an item.

If Path of Exile 2 runs as administrator, run Omenry as administrator too, or it cannot attach to the game
window.

### Updates

Updates are automatic. The app checks GitHub Releases at startup and every 4 hours, downloads a new version in the
background, checks its SHA-512, and installs it when you quit. To install it right away, use **Restart and update**
in Settings or in the tray menu. Your settings are kept.

## How to use it

| Key or action | What it does |
| --- | --- |
| Hover an item, **Ctrl+Alt+C** | Analyses the item and shows the panel (another key can be set in Settings) |
| Open a stash tab, **Ctrl+Alt+V** | Writes on each stack what it is worth, until your next click, key or scroll (change it in Settings) |
| **Shift+Space** | Shows the panel and lets you click it; pressed again, hides it (change it in Settings) |
| Rest the mouse on the panel | Lets you click it without a key |
| Move the mouse off the panel | Back to the game: hover your items as usual, the panel stays visible |
| **Esc**, or click away from the panel | Hides the panel (the game still gets the key and the click) |

The panel only opens when you ask: a copy of an item, Shift+Space or the tray. A Ctrl+C that copies nothing
(no item under the cursor) shows nothing.

The top of the panel sums up the item: its tier, a verdict (price check it, use or sell, craft it...), its price
and its score for the build goal. Below it, the tabs sit on the left and the price check on the right.

| Tab | What you find there |
| --- | --- |
| Moves | The next move, the item's modifiers with their tiers, and every currency move, the best first, with its odds and cost. The build goal (Auto, Spell, Life & res, Attack) changes what counts as better |
| Target | The modifiers you aim for (all of them, or any N), the cheapest plan and its cost, the next move, and easier versions of the target. Modifiers to add are listed with their odds at this item level |
| AI coach | Questions in plain words, answered for this item |
| Settings (gear) | Language, league, keys, AI model, prices, version and updates |

The price column on the right searches the trade site with the modifiers you tick and shows the listing price
(a bit under the cheapest real listing), the median and range of the five cheapest real listings, and the cheapest
listings. Price fixers, a seller's other copies and old listings are left out.

The button with the currency icon (top right) opens the currency picker. Presets (Leveling, Essences, All orbs,
Everything) tick common sets in one click.

The panel speaks English or French: **Auto** follows the Windows language, or choose it in Settings. Item, modifier
and currency names stay in English, as the game client copies them.

## Fair play

Omenry follows Grinding Gear Games'
[rules for third-party tools](https://www.pathofexile.com/developer/docs): one action of yours, one result.

- It reads the clipboard **once per copy key you press** in the game. With the default Ctrl+Alt+C the game copies the
  item itself and Omenry only listens. With a custom copy key, each press makes Omenry press Ctrl+Alt+C once for you,
  as Exiled Exchange 2 does.
- It never clicks in the game, and never reads the game's memory or files.
- It reads the screen only for the panels the game cannot copy, the Runic Remnant and the Well of Souls: while the
  game has focus, small captures of its window a few times a second spot them, and the OCR built into Windows reads
  them. Nothing leaves your PC, and Settings turn each one off.
- It reads the stash **once per press** of the stash key, never on its own.
- Price checks use the public trade site, read only, within its rate limits. No login, no POESESSID.

[SECURITY.md](SECURITY.md) lists every network call the app makes. There is no telemetry.

## Develop

Requirements: Windows 10 or 11, [Node.js 22](https://nodejs.org) and pnpm 10 (`corepack enable`).

```sh
pnpm install
pnpm dev          # panel in a normal window: paste an item with Ctrl+V
pnpm start        # real overlay, attached to the game window
pnpm test         # engine and overlay tests
pnpm typecheck
pnpm dist         # Windows installer in apps/overlay/release/
```

The README screenshots come from the real panel: `pnpm build && node scripts/screenshots.mjs` opens it on sample
items from `packages/engine/test/samples.ts` and writes `docs/panel.png` and `docs/panel-target.png`. The price
column queries the live trade site, so its numbers change between runs.

### Layout

```text
apps/overlay/       Electron app: main process, engine worker, panel, trade client, updater
  src/main/         main.ts (windows, keys, IPC), worker.ts (engine off the UI thread), trade.ts, updater.ts, ai.ts
  src/renderer/     the panel (plain TypeScript, no framework)
  electron-builder.yml  installer and update feed
packages/engine/    crafting engine: item parser, mod pools, odds, advisor, planner, grading, quality
packages/data/      builds game-data.json and currency icons from RePoE, poe2db and poe.ninja
research/           notes on crafting mechanics and strategies (the AI coach reads 04-strategies.md)
scripts/release.mjs cuts a release
scripts/screenshots.mjs  README screenshots
```

### Game data after a patch

`packages/data/dist/` (game data and currency icons) is committed, so a fresh clone builds without downloading
anything. After a game patch, refresh it and commit the result:

```sh
pnpm data:check     # do RePoE and poe2db carry the new patch yet? (exit code 0 when ready)
pnpm data:refresh   # fetch --force, build, icons, typecheck, test
```

The steps also run one by one: `pnpm data:fetch --force` (RePoE export, poe2db pools, poe.ninja; polite: sequential,
delayed, cached), `pnpm data:build`, `pnpm data:icons`. New currencies also need `python packages/data/src/stash_icons.py` (Pillow and
numpy) for the stash values. The build writes `packages/data/dist/build-report.txt`:
item classes with no pool rule, poe2db pages missing, pools with unknown weights. The 1.0 runbook is in
[docs/1.0-update.md](docs/1.0-update.md).

## Release

```sh
pnpm release patch   # or minor, major, or an exact version like 1.4.0
```

The script checks that `main` is clean and in sync, bumps the version, commits, tags `vX.Y.Z` and pushes. The
[Release workflow](.github/workflows/release.yml) then runs the checks again, builds the installer on a
GitHub-hosted runner, signs a build provenance attestation and publishes the GitHub release with:

| File | Purpose |
| --- | --- |
| `omenry-setup-X.Y.Z.exe` | Installer |
| `latest.yml` | Update feed read by installed apps (version, SHA-512) |
| `*.exe.blockmap` | Lets updates download only the changed parts |
| `SHA256SUMS.txt` | Checksums |

Verify a download came from this repository's workflow:

```sh
gh attestation verify omenry-setup-X.Y.Z.exe --repo adrien2431/omenry
```

### CI

Every pull request and push to `main` runs [CI](.github/workflows/ci.yml) on Windows: typecheck, tests and an
unpacked build of the app. Actions are pinned to commit SHAs, workflows get read-only tokens by default, and
Dependabot proposes dependency and action updates weekly, after a 7-day cooldown.

## Credits

- Game data: [RePoE](https://repoe-fork.github.io/poe2/) export and [poe2db](https://poe2db.tw) spawn weights.
- Currency prices: GGG's public hourly history of the in-game Currency Exchange, out seconds after each hour;
  [poe.ninja](https://poe.ninja) for what it cannot name (uncut gems, a few runes) and for the icons.
- Price checks: the official
  [trade site](https://www.pathofexile.com/trade2).
- Overlay model inspired by [Exiled Exchange 2](https://github.com/Kvan7/Exiled-Exchange-2); crafting references from
  [Craft of Exile](https://www.craftofexile.com).

This product isn't affiliated with or endorsed by Grinding Gear Games in any way.

## License

No license has been chosen yet, so all rights are reserved.
