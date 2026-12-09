# Token Launch Radar Rebuild

[![make.fun Token Launch Radar](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01)
[![Competition rank](https://make.fun/badge/token-radar-01/Chickenguy05/radar/rank.svg)](https://make.fun/bounty/token-radar-01)
[![Competition reward](https://make.fun/badge/token-radar-01/Chickenguy05/radar/reward.svg)](https://make.fun/bounty/token-radar-01)

Offline dashboard for the sealed DefiLlama snapshot dated 2026-11-14. The CLI computes eligibility, valuation, research plans, and participation costs from the supplied records. Rankings express conditional valuation if a distinct token is issued. Scenario proceeds are editable assumptions.

## Run on Windows

Use Node.js 22.18 or later. The project has no npm dependencies. Open PowerShell in the project directory.

```powershell
node main.ts --input inputs --output out
Start-Process (Resolve-Path .\out\dashboard\index.html).Path
```

The dashboard opens over `file://`. The snapshot, reviewed source catalog and browser scripts ship with the project. The CLI also accepts a snapshot file, flags in `--key=value` form, and `--help`. When flags are omitted, it uses `MAKEFUN_INPUT_DIR` and `MAKEFUN_OUTPUT_DIR`, then `/input` and `/output`.

```powershell
node main.ts --input=inputs/snapshot.json --output=.work/preview --preview
node --test tests/radar.test.mjs tests/build.test.mjs
node scripts/check.mjs out
node scripts/browser.mjs out .work/browser
```

The browser check uses installed Chrome and blocks HTTP, HTTPS and WebSocket requests. Set `RADAR_CHROME` to use a different Chromium executable. The last command exercises the UI and writes fresh screenshots for inspection without touching the committed gallery. To update release images, build a preview, capture it with `scripts/browser.mjs`, check the three numbered screenshots, replace the committed gallery, then build without `--preview`.

## Views and routes

| Route | Contents |
|---|---|
| `#board` | Search, filter and sort rankings, save protocols, select two for comparison, and export filtered CSV |
| `#detail/<slug>` | Read the valuation, peer support, costs, research plan, and source record |
| `#compare` | Compare the selected protocols with the same shared assumptions and inspect possible order reversals |
| `#audit` | Search the full eligibility ledger by slug, name, or state |
| `#method` | Examine model experiments, time cohort, training membership, and held-out performance |

## Inputs and output

The included `inputs/snapshot.json` is the unmodified file from the public make.fun competition kit for `token-radar-01`. Its SHA-256 is `42a71213519479f3a180cc5010cbbf6bd18a2447fa0ad29e4c5122b6c9184393`. The kit's dataset notes are in `inputs/README.md`. `inputs/evidence.js` contains the source catalog and route assumptions from the evidence review in reference commit `d8ea7c0fb0ae98a5bd1b7ab183553a7440f84757`, converted to plain data. The official dossier helper and its notice are retained under `vendor/`.

Artifacts comprise `board.json`, `audit.json`, `data.js`, `evidence.js`, `dashboard/`, `screenshots/`, `dossier.json`, and `manifest.json`. Preview builds let you use smaller fixtures and clear any old dossier and screenshots. The CLI stages and verifies managed assets before publication. The dashboard computes its own projection of the sealed inputs and checks it against the build projection. `scripts/check.mjs` verifies output hashes and regenerates the dossier for byte comparison.

See [PARITY.md](PARITY.md) for the frozen comparison rules. `scripts/browser.mjs`, `scripts/visual.py`, and `scripts/parity.mjs` reproduce the local parity reporting when both builds are supplied. The sealed snapshot and the extracted evidence catalog are sufficient for ordinary builds and browser verification.
