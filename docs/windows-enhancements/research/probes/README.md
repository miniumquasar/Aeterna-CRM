# The research probes

The scripts the Windows enhancements research ran on 13 December 2026, and what they printed or wrote. They are kept so that a fact marked *measured here* or *probe* can be read again, and run again.

- **Where they ran.** On Linux, with the repository's own Electron 42.11.18 (Chromium 148) under `xvfb-run`, in the research session's working folder. Nothing ran on a Windows PC. A probe shows what the engine does on Linux; what only Windows shows (DirectComposition, the GPU process on a real card, Windows' own settings) still needs a Windows PC.
- **The paths.** Each file keeps the path it had under the working folder's `win-research/`. A source in `research/*.json`, `catalogue.json` or `FACTS.md` that reads `research/probes/<path>` is one of these files. A source that still reads `scratch/win-research/...` names a working file that was not kept: a researcher's notes (the research JSON holds what each area returned), a downloaded copy of a public page or of Electron's or Chromium's source (cite the upstream page or file instead), or a browser profile.
- **Running one.** Install the repository's dependencies, then run the script with the repository's Electron, for example `xvfb-run -a node_modules/.bin/electron --no-sandbox docs/windows-enhancements/research/probes/web/probe.js deny`. Each writes only beside itself or into a temporary profile. `motion/size/measure.cjs` takes the repository's root as its first argument. The Python scripts take their inputs as arguments and print to the terminal.
- **Privacy.** The pages the probes load are made-up test pages ("Probe client pack", "col col col"); no client data, no workbook and no real practice is in any of them.

| Folder | What it probed | Cited by |
|---|---|---|
| `web/` | `probe.js`: which web-platform features the app's window offers, with the app's own `aeterna://` scheme, Content-Security-Policy and permission rule (`deny`) or with every permission allowed (`allow`); output in `probe-deny.json` and `probe-allow.json`. `probe2.js`: cross-origin isolation on the app scheme, `@page` margin boxes in `printToPDF` (`sample.pdf`), the built-in PDF viewer served from memory (`pdf-false.png`, `pdf-true.png`) and forced-colours emulation | the web area (`05-web.json`) and the entries that cite it |
| `verify-web/probe/` | The web area's second reviewer, independently: the scheme and permission rule again, the built-in AI's `create()`, copying a chart as a picture, Ctrl+wheel zoom, forced colours with SVG fills, named pages in print (`out/`) | `05-web.json` |
| `motion/probe/` | What Electron 42 reports on the machine: animation settings, the theme, power, the display, the GPU's features and hardware acceleration, and what the page sees; `result.json`, `result2.json`, `result3.json` | the motion area (`07-motion.json`) |
| `motion/size/` | The size of the motion library's import sets, measured with the repository's esbuild (`result.txt`) | `07-motion.json` |
| `verify-motion/probe/` | The motion area's second reviewer's own probes: the same settings read again, and blur in the page (`blur.html`, `blur2.html`) | `07-motion.json` |
| `sceptic-news2026/probe/` | The 2026 area's second reviewer: which main-process and web features released in 2025 and 2026 exist in Electron 42 (`probe*.out`) | `15-news2026.json` |
| `electron/` | `marks.py`, `groups.py`, `decl.py`: every `@platform win32` mark in `node_modules/electron/electron.d.ts`, grouped; `uses.py`: which of those the app's `src/` calls | the Electron area (`04-electron.json`) |
| `electron-sceptic/` | `mymarks.py`: the Electron area's second reviewer's own count of the same marks | `04-electron.json` |
| `deploy/scripts/`, `verify-deploy/scripts/` | Reading the built installer and its files: signatures (`pesig.py`, `pecheck.py`), the installer's bitmaps and icon (`bmp.py`, `ico.py`) | the installing area (`10-deploy.json`) |
| `parity/` | Classing every Mac catalogue entry and built Mac task against Windows (`classify.py`, `prep.py`, `final.py` and helpers); their result is `mac-parity.json` | `13-parity.json`, `MAC-PARITY.md` |
