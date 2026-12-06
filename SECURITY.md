# Security

## Reporting a vulnerability

Please report it privately through
[GitHub private vulnerability reporting](https://github.com/adrien2431/poe2-crafter/security/advisories/new),
not in a public issue. You will get an answer within a week.

## What the app does, and does not do

- It reads the clipboard **once per Ctrl+Alt+C (or Ctrl+C) that you press in the game**, through a passive keyboard
  listener that never blocks or sends keys. It never reads game memory, game files or the screen, and never sends
  input to the game.
- Network: [poe.ninja](https://poe.ninja) (prices), the official
  [trade site](https://www.pathofexile.com/trade2) (price checks, read only, within its rate limits) and GitHub
  Releases of this repository (updates). No account, no login, no POESESSID, no telemetry.
- The AI coach runs the `claude` command line already installed on your PC; nothing is sent unless you use it.
- Settings stay on your PC in `%APPDATA%\PoE2 Crafter`.

## Updates

Installers are built only by the [Release workflow](.github/workflows/release.yml) on GitHub-hosted runners, from a
version tag. Each release carries:

- `latest.yml` with the installer's SHA-512, which the updater checks before installing;
- `SHA256SUMS.txt`;
- a signed [build provenance attestation](https://github.com/adrien2431/poe2-crafter/attestations). Check a download
  with `gh attestation verify poe2-crafter-setup-X.Y.Z.exe --repo adrien2431/poe2-crafter`.

The installer is not code-signed yet, so Windows SmartScreen asks for confirmation on first install.
