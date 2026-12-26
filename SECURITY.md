# Security

## Reporting a vulnerability

Please report it privately through
[GitHub private vulnerability reporting](https://github.com/adrien2431/omenry/security/advisories/new),
not in a public issue. You will get an answer within a week.

## What the app does, and does not do

- It reads the clipboard **once per copy key that you press in the game**. With the default Ctrl+Alt+C (or Ctrl+C) the
  game copies the item by itself and a passive keyboard listener only notices the key. With a custom copy key set in
  Settings, each press of that key makes the app press Ctrl+Alt+C once in the game, as Exiled Exchange 2 does: one
  key press of yours, one action. It never clicks in the game, and never reads game memory or game files.
- The screen is read for two panels only, which the game cannot copy: the Runic Remnant's Runeshape Combinations and
  the Well of Souls. While the game window has focus, the app captures it a few times a second, scaled down to 400
  pixels wide and without the app itself in the picture, to spot them. The Well of Souls is spotted by its title: when
  the picture holds still, at most every 2 seconds, the window is captured at half size and read with the OCR built
  into Windows. When a panel appears, it is captured at full size and read with that OCR; the last capture is saved as
  `remnant.png` or `well.png` in `%APPDATA%\Omenry` (overwritten each time). Nothing leaves your PC. Settings turn
  each one off.
- The stash key (Ctrl+Alt+V unless changed in Settings) captures the left part of the game window **once per press** to
  read the stacks of the open stash tab. The capture stays in memory: it is neither saved nor sent.
- A passive mouse listener (it never moves or clicks) gives the panel the mouse while you rest on it and gives it back
  to the game when you move off it.
- Network: [poe.ninja](https://poe.ninja) (prices), GGG's public Currency Exchange history on `web.poecdn.com` (prices:
  the last day at launch, then once an hour), the official
  [trade site](https://www.pathofexile.com/trade2) (price checks, read only, within its rate limits) and GitHub
  Releases of this repository (updates). No account, no login, no POESESSID, no telemetry.
- The AI coach runs the `claude` command line already installed on your PC; nothing is sent unless you use it.
- Settings stay on your PC in `%APPDATA%\Omenry`.

## Updates

Installers are built only by the [Release workflow](.github/workflows/release.yml) on GitHub-hosted runners, from a
version tag. Each release carries:

- `latest.yml` with the installer's SHA-512, which the updater checks before installing;
- `SHA256SUMS.txt`;
- a signed [build provenance attestation](https://github.com/adrien2431/omenry/attestations). Check a download
  with `gh attestation verify omenry-setup-X.Y.Z.exe --repo adrien2431/omenry`.

The installer is not code-signed yet, so Windows SmartScreen asks for confirmation on first install.
