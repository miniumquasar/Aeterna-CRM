# 04 — Technical Requirements Document (TRD)

**Product:** AETERNA CRM · **Document date:** 28 Oct 2026 · **Code baseline:** written against `8a01ebf` on `docs/spec-driven-baseline` (`50457fa` added only the numbered documents under `docs/`), when the last recorded pass was **19, on `17f12eb`**; between `17f12eb` and `8a01ebf` only `CLAUDE.md` and `docs/PASSES.md` changed (`git diff --stat 17f12eb 8a01ebf`). Four changes since then are described: the test certificate (P1.2, `85f3998`), the pre-commit hook and secret scan (P1.3, `037f1ed`) and the Import screen's passwords panel (P3.94a, `758d029`, `bf2609b`), as at `bf2609b` and brought in line on 1 Nov 2026 (P1.16b); and the import commit held to the file its report was made from (P3.94b, `93e9d33`), which §5.8 describes as at `93e9d33`. §12.3 describes the smoke run as it is after P3.94e, later steps included, with its citations as at P3.94r. The installer in `release/` (pass 19) was built from `17f12eb`, so it lacks P3.94a's and P3.94b's changes; P1.2 and P1.3 change nothing the app runs. Later passes are in `docs/PASSES.md`. · **App version:** `1.0.0` (`package.json:4`)

> **How this document relates to the others.** This is document 04 of the numbered specification set (01 PRD, 02 AppFlow, 03 UI Spec, 04 TRD, 05 Schema, 06 Plan). It was written by reading the code and config, and every statement of current behaviour names the file it comes from. A few facts were measured, and say so: running the bundled Electron binary, reading the packaged installer's fuses, `npm audit`, and the GitHub Actions run history. Until their content is folded into the numbered set, **`docs/ARCHITECTURE.md` (the build contract), `docs/BUILDING.md` (per-domain helpers) and `docs/DOMAINS.md` (the 15 domains and ownership) remain the detailed references.** This document does not repeat them wholesale; it points to them. Where this document and the code disagree, the code says what happens today and this document says what is required.

## Status markers

| Marker | Meaning |
|---|---|
| **current** | The code or config does this today. A path (and line where useful) says where. |
| **target** | Required for production, but not in the code. |
| **gap** | The code does something, but it falls short of the production standard. A **GAP-TRD-nn** number names what is missing; every one is listed again in §14. |

GAP numbers from the other documents (PRD `GAP-nn`, AppFlow `GAP-AF-nn`) are cross-referenced, not repeated.

---

## Contents

1. [System context](#1-system-context)
2. [Technology stack and locked versions](#2-technology-stack-and-locked-versions)
3. [TypeScript, build and lint configuration](#3-typescript-build-and-lint-configuration)
4. [Code organisation and dependency rules](#4-code-organisation-and-dependency-rules)
5. [The IPC contract](#5-the-ipc-contract)
6. [Start-up, background jobs and shutdown](#6-start-up-background-jobs-and-shutdown)
7. [Local storage](#7-local-storage)
8. [Authentication and session protocol](#8-authentication-and-session-protocol)
9. [Security constraints](#9-security-constraints)
10. [Third-party integrations and network egress](#10-third-party-integrations-and-network-egress)
11. [Environment variables](#11-environment-variables)
12. [Build, test and release toolchain](#12-build-test-and-release-toolchain)
13. [Production-readiness checklist](#13-production-readiness-checklist)
14. [GAP register](#14-gap-register)

---

## 1. System context

### 1.1 What the system is

AETERNA CRM is an offline, local-first Electron desktop app for small UK accounting practices. There is **no web server, no HTTP API, no cloud backend and no multi-tenant database.** One installation holds one firm (`firm` table, `CHECK (id = 1)`, `src/main/db/migrations/0001_core.ts`) in one encrypted SQLite file in the Windows user's application-data folder (`src/main/app/paths.ts:1-11`).

| Persona | Technical footprint | Source |
|---|---|---|
| Partner, manager, staff of the practice | Signed-in users of the app, ranked `partner ≥ manager ≥ staff` | `src/shared/domain/roles.ts` |
| Vendor, Bitopi (the brief names Bitopi Services Limited; the code says `Bitopi`, see PRD GAP-01) | Issues Ed25519-signed licence keys offline with `tools/licence-generator/`. That tool is never shipped (`electron-builder.yml` `files:` packs only `out/**/*`). | `src/shared/product.ts`, `tools/licence-generator/README.md` |

### 1.2 Process model

```
┌──────────────────────── Electron main process (Node 24.19.0) ────────────────────────┐
│ src/main: start-up · SQLite (SQLCipher) · IPC registry · access policy · audit ·     │
│ background jobs · licence · backup · email · Companies House · Ollama client         │
└───────────▲──────────────────────────────────────────────────────────────▲───────────┘
            │ ipcMain.handle('aeterna:invoke')        webContents.send('aeterna:event')
┌───────────┴──────────── preload (sandboxed) ─────────────────────────────┴───────────┐
│ src/preload/index.ts: contextBridge → window.aeterna { invoke, on, info }            │
└───────────▲──────────────────────────────────────────────────────────────────────────┘
            │ window.aeterna (only through src/renderer/src/lib/api.ts)
┌───────────┴──── renderer (Chromium 148, sandboxed, contextIsolation, no Node) ───────┐
│ src/renderer/src: React 18 app, loaded from file://…/out/renderer/index.html         │
└──────────────────────────────────────────────────────────────────────────────────────┘
```

The two raw Electron channels are `aeterna:invoke` and `aeterna:event` (`src/shared/ipc/transport.ts:5-6`). Nothing else crosses between the processes.

---

## 2. Technology stack and locked versions

### 2.1 Runtime platform (measured)

Measured on 5 Dec 2026 by running the bundled binary (`ELECTRON_RUN_AS_NODE=1 node_modules/electron/dist/electron`) and querying the native module:

| Component | Version | How established |
|---|---|---|
| Electron | **42.11.18** | `package.json`, `package-lock.json`, `node_modules/electron/dist/version` |
| Chromium | 148.0.7778.280 | `process.versions.chrome` under the bundled Electron |
| Node.js inside Electron | **24.19.0** | `process.versions.node` |
| V8 | 14.8.178.38-electron.0 | `process.versions.v8` |
| `NODE_MODULE_VERSION` (ABI) | 146 | `process.versions.modules` |
| SQLite | 3.53.2 | `SELECT sqlite_version()` |
| SQLite3 Multiple Ciphers | 2.3.5 | `SELECT sqlite3mc_version()`; `node_modules/better-sqlite3-multiple-ciphers/deps/update-sqlite3mc.sh:25` (`SQLITE3MC_VERSION="v2.3.5"`) |

The first measurement, on 28 Oct 2026, read Electron 41.2.1 (Chromium 146.0.7680.188, Node 24.14.1, V8 14.6.202.33-electron.0, ABI 145) with the same SQLite and SQLite3 Multiple Ciphers. P1.6 moved Electron to 41.10.7 and P1.6a to 42.11.18 (11 Nov 2026), where OD-99 keeps it (§2.7).

### 2.2 Runtime dependencies (`dependencies`, shipped in `app.asar`)

Every version in `package.json` is an exact pin (no `^` or `~`). The resolved version in `package-lock.json` (lockfile version 3) and the installed `node_modules` version are the same for every package.

| Package | `package.json` | Lock resolved | Role | Engines (from lock) |
|---|---|---|---|---|
| `better-sqlite3-multiple-ciphers` | 12.11.1 | 12.11.1 | Native SQLite with SQLCipher-compatible encryption (main only) | node `20.x … 26.x` |
| `exceljs` | 4.4.0 | 4.4.0 | Reading the master workbook for import (`src/main/import/`) | node `>=8.3.0` |
| `nodemailer` | 10.2.1 | 10.2.1 | SMTP sending (`src/main/email/transports.ts`); 10.0.15 until P1.7 (§2.7) | node `>=20.0.0` |

The packaged `app.asar` has 173 entries directly under `node_modules/` (174 top-level packages when the two scope folders `@fast-csv` and `@types` are expanded; 197 `package.json` files including nested copies; listed with `@electron/asar` from a `npm run dist:win:linux` build on 2 Dec 2026), and its `package.json` lists exactly these three dependencies. From pass 19 until P4.26 the figures were 193, 194 and 217: `prebuild-install` and the 19 packages only it needs were packed too, and are now left out (§12.4, GAP-TRD-26). React and the other renderer libraries are bundled into `out/renderer` by Vite, so they are deliberately `devDependencies` (moved in commit `738cbcd`).

### 2.3 Development dependencies

| Package | `package.json` = lock resolved | Used for |
|---|---|---|
| `electron` | 42.11.18 | Runtime and test runner (`scripts/electron-node.mjs`); 42.x since P1.6a (§2.7) |
| `electron-vite` | 5.0.0 | Dev server and the three-target build |
| `vite` | 7.3.8 | Bundler under electron-vite (P1.9) |
| `@vitejs/plugin-react` | 5.2.0 | React transform |
| `react` / `react-dom` | 18.3.1 / 18.3.1 | UI (bundled) |
| `@types/react` / `@types/react-dom` | 18.3.31 / 18.3.7 | Types |
| `typescript` | 5.9.3 | Type checking (`tsc --noEmit`) |
| `tailwindcss` | 3.4.19 | Styling (`tailwind.config.ts`) |
| `postcss` / `autoprefixer` | 8.5.29 / 10.6.1 | CSS pipeline (`postcss.config.js`) |
| `zustand` | 5.0.15 | Renderer stores (`src/renderer/src/stores/`) |
| `@tanstack/react-query` | 5.104.1 | IPC query cache (`src/renderer/src/lib/api.ts`) |
| `framer-motion` | 11.18.2 | Motion |
| `recharts` | 2.15.4 | Charts |
| `lucide-react` | 1.52.0 | Icons |
| `vitest` | 5.1.0 | Unit and integration tests (P1.10) |
| `@vitest/coverage-v8` | 5.1.0 | Coverage on `npm test -- --coverage`, held to the floors in `vitest.config.ts` (P4.3, §12.2) |
| `jsdom` | 30.1.2 | DOM environment for renderer tests |
| `@testing-library/react` / `dom` / `user-event` | 16.3.3 / 10.4.2 / 14.6.7 | Component tests |
| `playwright` | 1.63.0 | `_electron` smoke test (`e2e/smoke.mjs`) and the end-to-end flows (`e2e/launch.mjs`, `e2e/flows/`; P4.18, §12.3) |
| `@axe-core/playwright` | 4.14.1 | The smoke test's accessibility scan (`AxeBuilder` in legacy mode, `e2e/smoke.mjs`; P4.13, §12.3) |
| `axe-core` | 4.14.1 | The design gallery's accessibility scan in jsdom (`tests/renderer/design/gallery.test.tsx`; P4.13c, §12.3); the one copy, which `@axe-core/playwright` and `eslint-plugin-jsx-a11y` use too |
| `electron-builder` | 26.17.0 | Packaging (NSIS; dmg configured) |
| `eslint` / `@eslint/js` | 9.39.5 / 9.39.5 | Lint |
| `typescript-eslint` | 8.71.1 | TS lint rules |
| `eslint-plugin-react-hooks` | 7.1.1 | Hooks rules |
| `eslint-plugin-jsx-a11y` | 6.10.2 | Accessibility rules for the renderer, errors since P4.12 (P4.11, §3.5) |
| `globals` | 16.5.0 | Lint globals |
| `tsx` | 4.23.15 | Runs the vendor tool and the smoke test's TypeScript imports |
| `@types/node` | 24.19.1 | Node types (matches Electron's Node 24 line) |
| `@types/better-sqlite3` / `@types/nodemailer` | 7.6.13 / 8.0.2 | Types |

### 2.4 Key transitive packages (resolved in `package-lock.json`)

| Package | Resolved | Why it matters |
|---|---|---|
| `esbuild` | 0.25.12 at the top level; 0.28.2 nested under `vite` and `tsx` | Transpilation |
| `rollup` | 4.64.12 | Vite's production bundler |
| `app-builder-lib` | 26.17.0 | electron-builder's core |
| `@electron/fuses` | 1.8.0 | Fuse flipping at package time |
| `@electron/asar` | 3.4.1 | Archive and integrity hash |
| `@electron/rebuild` | 4.2.1 | `postinstall` native rebuild (engines `>=22.12.0`) |
| `prebuild-install` | 7.1.3 | Fetching the native module's prebuilt binary (`scripts/release/build-win-on-linux.mjs`) |
| `playwright-core` | 1.63.0 | Under `playwright` |
| `uuid` | 8.3.2 | Under `exceljs` (see §2.7) |

### 2.5 Lockfile integrity

| Requirement | Status |
|---|---|
| Every direct dependency pinned exactly | **current** (`package.json`) |
| Lockfile committed and used by CI (`npm ci`) | **current** (`.github/workflows/build.yml`) |
| Lockfile root agrees with `package.json` | **current: GAP-TRD-05 closed by P1.6** (`6bde50d`, 11 Nov 2026), which regenerated the lockfile: its root entry lists the same `dependencies` and `devDependencies` as `package.json` (read on 5 Dec 2026). The gap as found on 28 Oct 2026: the root entry of `package-lock.json` still listed `@tanstack/react-query`, `framer-motion`, `lucide-react`, `react`, `react-dom`, `recharts` and `zustand` under `dependencies`, while `package.json` has them under `devDependencies`. They were moved in `738cbcd`, but the lockfile had last been changed in `382d8bb`. `npm ci` accepted it on CI (run 40561008563, which ran after `738cbcd`). **Required:** regenerate with `npm install --package-lock-only` and commit, so that `--omit=dev` installs and electron-builder's module collection see the same tree. |

### 2.6 Node.js version expectations

| Where | Says | Source |
|---|---|---|
| `package.json` `engines` | `node >=22.22.2` (P1.11) | `package.json:11-13` |
| `.nvmrc` | `22.22.2` | `.nvmrc` |
| CI | `actions/setup-node` v4.4.0, pinned by commit SHA (P1.12), with `node-version-file: .nvmrc` (all three jobs) | `.github/workflows/build.yml` |
| Release guide | Node.js 22 and Visual Studio Build Tools (C++) on a Windows build PC | `docs/RELEASING.md` §2 |
| Tests | Run under **Electron's Node** (24.19.0 with Electron 42.11.18, since P1.6a; 24.18.0 with 41.10.7 before) (`ELECTRON_RUN_AS_NODE=1`), so one native SQLite build serves app and tests | `scripts/electron-node.mjs`, `package.json` `test` |
| Tool minimums from the lock | `electron-vite`, `vite`, `@vitejs/plugin-react`: `^20.19.0 \|\| >=22.12.0`; `@electron/rebuild`: `>=22.12.0`; `jsdom`: `^22.22.2 \|\| ^24.15.0 \|\| >=26.0.0` | `package-lock.json` |

**GAP-TRD-06 (closed by P1.11).** As found on 28 Oct 2026: the declared `>=22` was looser than the tools need: on the 22 line, `@electron/rebuild` needs 22.12.0 and `jsdom` 22.22.2. The DOM tests also ran under Electron's Node 24.14.1, which is outside jsdom's declared `^24.15.0`. They passed then (pass 18: 1,491 tests), but nothing guaranteed that. There was no `.nvmrc` or `.node-version`, and no `engine-strict`. **Resolved by P1.11:** `engines.node` is `>=22.22.2`, `.nvmrc` names 22.22.2 and CI reads it. jsdom's range and Electron's Node: since the upgrade to Electron 41.10.7 the tests run under Node 24.18.0, and since P1.6a's 42.11.18 under 24.19.0, both inside jsdom's `^24.15.0`, so no exception is needed and jsdom is not pinned for this. An Electron upgrade that brings a Node outside jsdom's declared range must re-check this and either move jsdom or record an exception here. Developers on Node 22 below 22.22.2 (no `engine-strict`) get an `EBADENGINE` warning from npm, not a failure.

### 2.7 Known advisories (point-in-time)

`npm audit` was run on 28 Oct 2026 against the npm advisory database. It reported 9 vulnerable packages: 2 critical, 3 high, 4 moderate. The result changes as advisories are published; the requirement is the gate in GAP-TRD-04, not this table.

| Package (shipped?) | Severity | Advisories (examples) | npm's proposed fix |
|---|---|---|---|
| `electron` 41.2.1 (**shipped runtime**) | high | GHSA-h7rp-cf8h-j98x *Context isolation bypass via Function.prototype.bind hijack* (`<41.2.2`); GHSA-ff2p-hmqr-hxm4 *contextBridge object copy honors prototype setters* (`<41.2.2`); GHSA-j84w-jfhq-vhvj *File and HTTP protocol handlers allow cross-origin reads* (`<41.10.6`); GHSA-jr5w-w6x2-84p9 *compromised eMudhra intermediate certificates* (`<42.11.16`); 18 in all | 41.10.7 (same major). Some listed ranges reach into the 42 line, so check each advisory against the target version. |
| `nodemailer` 10.0.15 (**shipped**) | moderate | GHSA-8c8m-p3m8-cjg8, GHSA-m943-m63m-w62w, GHSA-85x2-q946-cp5h: address-parser flaws that can turn display text into a recipient (`<10.1.4`) | 10.2.1 |
| `exceljs` 4.4.0 (**shipped**), through `uuid` 8.3.2 | moderate | GHSA-w5hq-g745-h8pq (`uuid` buffer bounds) | npm offers only a downgrade to 3.4.0 (semver-major) |
| `vite` 7.3.6 (dev) | high | `launch-editor` advisories; GHSA-rq7h-c2jc-7f22 | 7.3.7 |
| `vitest` 3.2.7 (dev), `tinypool`, `@vitest/mocker` | critical | GHSA-5gmw-xhrv-c9v3, GHSA-85c8-ppgw-ccpr (`tinypool`); GHSA-82fw-gwwq-j7x9 | 5.0.5 (semver-major) |
| `extract-zip` (dev, under `electron`'s installer) | high | GHSA-jmr9-qjv8-65gv, GHSA-7pqw-9j4j-h8q3 | through `electron` 41.10.7 |

Every row of that table has since been cleared or assessed: `electron` by P1.6 and P1.6a (below; 42.11.18, no Electron advisory), `nodemailer` by P1.7 (10.2.1), `exceljs` through `uuid` assessed and accepted by P1.8 (below), `vite` by P1.9 (7.3.8), `vitest`, `tinypool` and `@vitest/mocker` by P1.10 (vitest 5.1.0), and `extract-zip` left the tree with P1.6's lockfile. What `npm audit` lists later is measured further down (17 Nov and 2 Dec 2026).

**Re-measured by P1.6 on 11 Nov 2026.** `electron` is pinned to 41.10.7, the newest 41.x (`npm view electron dist-tags`: `41-x-y` is 41.10.7). `npm audit` then lists, for `electron`, one high advisory and seven moderate or low ones, all fixed only in the 42 line:

| Advisory left at 41.10.7 | Severity | Fixed in | Assessment |
|---|---|---|---|
| GHSA-jr5w-w6x2-84p9 *Mitigation for compromised eMudhra intermediate certificates* | high | 42.11.16 | Assessed exception. The app's outbound HTTPS (HMRC, Companies House, licence checks, SMTP) trusts the bundled Chromium/Node roots, so a certificate issued under a compromised eMudhra intermediate could be accepted for one of those hosts by an attacker able to intercept the connection. No 41.x release carries the mitigation; it is cleared by moving to Electron 42.11.16 or later (P1.6a). Until then P1.12's audit gate runs at `critical`, as it says. |
| Permission attribution (HID/USB, pointer lock, `openExternal`), SameSite on link-opened windows, extension `tabs.query`, GPU frame geometry (frame subscription, macOS off-screen rendering) | moderate / low | 42.11.1 to 42.11.9 | Low exposure: the app grants no HID, USB or pointer-lock permission, loads no extensions, uses no off-screen rendering, and routes `openExternal` through its own allow-list (§9.8). Cleared by the same move (P1.6a). |

**Cleared by P1.6a on 11 Nov 2026.** `electron` is pinned to 42.11.18 (`cccf56f` gives the recovery sheet's `printToPDF` explicit zero margins, since Electron 42 drops `marginType`; `94778eb` upgrades). `npm audit` and `npm audit --omit=dev` list no Electron advisory, so the exception above is closed and P1.12's audit gate runs at `high`. The only other Electron 42 change the main process and preload met was that `printToPDF` margin type; typecheck, the related tests and the smoke pass on 42.

**Kept at 42 on 15 Nov 2026 (OD-99, pass 204).** Electron 42 is out of Electron's support window (the latest three majors are 43 to 45), but a trial on throwaway branches showed that 45.3.2 cannot build the database module (`better-sqlite3-multiple-ciphers` 12.11.1 fails against V8 15.6, and no ready-made binary exists for ABI 150), and that 44.11.3 passes every gate on Linux (4,233 tests, the smoke run) but has no ready-made Windows build of the module, so no Windows installer can be made. The owner's rule is to stay on the current version when an upgrade risks a breakdown. The way forward is the module's 13.x line (N-API, one binary for every Electron), moved to on its own branch and proved by an Installer pass on a real Windows PC before Electron itself is raised. An upgrade must also make `licence.clipboardKey` await the clipboard (Electron 44 returns a Promise; `src/main/licence/startup.ts`, `src/main/ipc/licence.ts`), ship the renamed `en-GB-10-2.bdic` dictionary from 45 (`src/main/release/spellcheck.ts`), and move `src/main/app/key-store.ts` off the synchronous `safeStorage` calls before 46. Exposure while on 42: the window loads only the app's own pages (sandboxed, context-isolated, a strict CSP, navigation and new windows refused), so a Chromium flaw needs content the app itself renders.

The advisories GAP-TRD-01 names (context isolation, `contextBridge`, protocol-handler cross-origin reads) are fixed at 41.10.7. Fuses were re-verified by the installer build (`npm run dist:win:linux`).

**`exceljs` and `uuid` 8.3.2: assessed by P1.8 on 11 Nov 2026.** GHSA-w5hq-g745-h8pq is a missing buffer bounds check in `uuid`'s v3, v5 and v6 functions when the caller passes an output buffer (`buf`). Findings:

- `exceljs` 4.4.0 calls `uuid` from one file only, `lib/xlsx/xform/sheet/cf-ext/cf-rule-ext-xform.js`, and only `v4()` with no arguments (to make an `x14Id` for a conditional-formatting rule). `v4` is not one of the affected functions and no buffer is passed.
- The app's own code (`src/`, including `src/main/import/adapters/master-workbook.ts` and the workbook export) does not import `uuid`; its identifiers come from other sources.
- So no call path from workbook import or export reaches `uuid` v3, v5 or v6, or passes a buffer to any `uuid` function.

**Decision: accept, with this reason.** npm's only proposed fix is `exceljs` 3.4.0, a semver-major downgrade that would lose current features and carry older advisories of its own. Replacing `exceljs` is not justified by an unreachable advisory. Revisit if `exceljs` releases a version that depends on `uuid` 11.1.1 or later, or if app code ever calls `uuid` v3, v5 or v6 with a buffer. `npm audit --omit=dev` will keep listing the advisory until then; P1.12's audit gate fails only on high or critical, so it does not fail on it.

**`exceljs` and `glob` 7.2.3: assessed by P1.8a on 6 Dec 2026.** GHSA-c6wh-w8c3-cv3g (moderate, `glob` `<=14.0.5`) is *Glob: Absolute `ignore` pattern silently bypassed when `root`/`cwd` path contains braces*: a caller that gives `glob` an absolute pattern in `ignore`, with a `root` or `cwd` whose path holds a brace, gets back paths that pattern should have left out. `npm audit --omit=dev` (npm 10.9.9, 6 Dec 2026, read only) lists it in the shipped tree on `glob` 7.2.3 and the packages above it, all under `exceljs` 4.4.0: `archiver` 5.3.2 → `archiver-utils` 2.1.0, `zip-stream` → `archiver-utils` 3.0.4, and `unzipper` 0.10.14 → `fstream` 1.0.12 → `rimraf` 2.6.3. P1.10b's run of the gate on 3 Dec 2026 counted one moderate advisory in the shipped tree, `uuid`'s; this one is listed from 6 Dec 2026. Findings, read from the installed packages at the lockfile:

- Two shipped packages call `glob`. `archiver-utils` (both versions) calls it only in `file.expand` (`file.js`), with the caller's options. `rimraf` 2.6.3 calls it only for a path holding a wildcard, with its own options, `{ nosort: true, silent: true }`, which have no `ignore`.
- Nothing shipped calls `file.expand`: `archiver` 5.3.2 finds a folder's files and a pattern's matches with `readdir-glob` (`lib/core.js`), and `zip-stream` uses nothing from `file.js`. `rimraf` is called only by `fstream`'s `Writer` and `LinkWriter`, with a path and no options, and `fstream` is required only by `unzipper`'s `Extract` (`exceljs/node_modules/unzipper/lib/extract.js`), which `exceljs` never calls: its streaming reader uses `unzipper.Parse` (`lib/stream/xlsx/workbook-reader.js`) and its streaming writer `archiver`'s `append` and `file` (`lib/stream/xlsx/workbook-writer.js`), neither of which globs.
- The app calls `exceljs` in one place, `readWorkbook()` in `src/main/import/core/xlsx.ts` (`src/main/import/adapters/master-workbook.ts` imports only its types), with `Workbook.xlsx.load()`, which unzips with `jszip` (`exceljs/lib/xlsx/xlsx.js`); it uses neither streaming class and writes no workbook with `exceljs`. No file in `src/` imports `glob`, `rimraf`, `fstream`, `archiver`, `archiver-utils` or `unzipper`.
- So `glob` 7.2.3 is loaded with `exceljs` (its entry file requires both streaming classes) but never called, and no shipped caller could pass it an `ignore` pattern.

**Decision: accept, with this reason.** For `glob`, `archiver-utils` and `archiver`, npm proposes `exceljs` 3.4.0 again, the semver-major downgrade P1.8 turned down; for `rimraf` and `zip-stream` it reports a fix in range, but no update in range can clear this advisory, since every `glob` 7.x is in the affected range, and `archiver-utils` 2 and 3 and `rimraf` 2 ask for `glob` 7. Revisit if `exceljs` releases a version that leaves `archiver` 5 and `unzipper` 0.10, or if app code ever calls `glob`, `rimraf`, `archiver`'s file helpers or `unzipper`'s `Extract`. `npm audit --omit=dev` will keep listing it until then; the audit gate fails only on high or critical, so it does not fail on it, and a moderate advisory needs no entry on `docs/audit-exceptions.json`.

**What CI audits, and the exception rule (P1.12, P1.12a; F11 of pass 203).** `build.yml`'s `checks` job runs two audits straight after `npm ci`, each failing on a high or critical advisory; since P1.10c (3 Dec 2026) each runs the audit gate below,
which fails on one not on the list of assessed advisories, in place of `npm audit --audit-level=high`.
`node scripts/audit-gate.mjs --omit=dev` (P1.12; `npm audit --omit=dev --audit-level=high` until P1.10c) reads only `dependencies`, the three packages shipped in `app.asar` (§2.2).
`node scripts/audit-gate.mjs` (P1.12a; `npm audit --audit-level=high` until P1.10c) reads the whole tree.
`--omit=dev` never audits Electron, because Electron is a devDependency (§2.3) even though it is the shipped runtime, and it never audits the screen libraries Vite bundles into `out/renderer` (§2.2) or the build tools.
So the `--omit=dev` readings above and in P1.6a's note said nothing about Electron; only the whole-tree `npm audit` beside them did.
Until 2 Dec 2026 an advisory with no fix the project may take was assessed here, as GHSA-jr5w-w6x2-84p9 was above, and lowered only the whole-tree step to `--audit-level=critical` until it was cleared (P1.12's exception rule).
That lowering gives way to the list of assessed advisories (OD-122 (b), below): an assessed advisory goes on `docs/audit-exceptions.json` by its id and package,
and neither step is lowered to `critical`, whether the advisory is in Electron while OD-99 keeps it at 42 or in a dev-only tool.
Measured on 17 Nov 2026, both exit 0: `--omit=dev` lists the two moderate `exceljs`/`uuid` advisories assessed above, and the whole tree lists 14 moderate (those two,
and `minimatch` 7.0.0 to 11.0.0 under `electron-builder` and `typescript-eslint`, dev-only), none high or critical.

**The build tools' `cross-spawn` and `tar`: measured by P1.10a on 2 Dec 2026.** The whole-tree audit listed one critical and one high package besides the 14 moderate: `cross-spawn` 7.0.6 (critical, GHSA-ghv9-86vm-4v8m, command injection on Windows when spawning batch files; under `eslint`, `builder-util` and `@electron/rebuild`) and `tar` 7.5.22 (high, eighteen advisories; under `app-builder-lib` and `node-gyp`). Neither is shipped: `npm audit --omit=dev --audit-level=high` exits 0. P1.10a moved both inside the ranges their dependents ask for, through the lockfile alone: `cross-spawn` to 7.1.2, which clears it, and `tar` to 7.5.24, the newest 7.x, which clears one advisory (GHSA-ph3c-p786-j4rp). Seventeen remain on `tar` (sixteen high, one moderate), all fixed only in `tar` 8: links that escape the folder an archive is unpacked into, forged or mis-read headers, and a hang, a crash or exhausted memory on a crafted archive. Each needs an archive made to attack. What these tools unpack are the headers `node-gyp` downloads from nodejs.org or electronjs.org and the tool archives electron-builder downloads from its GitHub releases, over HTTPS, on a developer's PC or GitHub's runner; none of it runs on a practice's PC.

No release of `app-builder-lib` (26.18.0) or `node-gyp` (13.1.0) asks for `tar` 8 (`^7.5.7` both). An `overrides` entry forcing `tar` 8.0.5 was tried and not kept: both audits passed at `high`, and `npm ci`, the gate and `npm run dist:win:linux` passed, but `node-gyp install` failed with `TypeError: extract needs input or file`, because `tar` 8's `extract()` no longer takes the stream `node-gyp` pipes its download into (`node-gyp/lib/install.js`). The database module is not built from source today (`@electron/rebuild` runs with `buildFromSource=false` and fetches the ready-made binary), so nothing run today would break, but a build from source on a machine without cached headers would.

So after P1.10a `npm audit --audit-level=critical` exits 0 on the whole tree, and `npm audit --audit-level=high` exits 1 on `tar` alone (15 packages: the 14 moderate of 17 Nov, and `tar`).
The whole-tree step of `build.yml` stays at `high` and fails there until P1.10b and P1.10c build what the owner chose on 2 Dec 2026 (OD-122 (b)):
both steps stay at `high`, and a script fails on any high or critical advisory whose id is not on a list of assessed advisories kept beside this section,
which holds the seventeen `tar` ones (nineteen since 3 Dec 2026 and twenty since 5 Dec 2026, below), so a new advisory, on `tar` or on anything else, still stops the run.

**The assessed advisories and the audit gate (P1.10b, OD-122 (b), 2 Dec 2026).**
`node scripts/audit-gate.mjs` runs `npm audit --json` on the whole tree, and `node scripts/audit-gate.mjs --omit=dev` on the shipped dependencies alone.
It reads every advisory npm reports (each object in a vulnerability's `via`; a string there names another vulnerable package, whose own advisories are read in turn),
and exits 1 when any high or critical advisory is not on `docs/audit-exceptions.json` for the package npm reports it on, printing its package, severity, GHSA id and title.
Moderate and low advisories never fail it. It prints the listed advisories npm reports as excepted, and a listed advisory npm no longer reports as one the list can lose.
It never passes on a fault: when `npm audit` can't run, is stopped by a signal or exits with a status other than 0 and 1, prints no JSON, reports an error (no network, no lockfile)
or a report of a shape it doesn't know, or the list can't be read or holds an entry without a GHSA id, a package and a known severity, it exits 2 and says why;
an error the script did not expect exits 2 as well, never 1. The level is fixed at `high`. npm audit exits 0 when it finds nothing and 1 when it finds anything, so the report decides between those two;
any other status, or a signal, means npm was killed, crashed or failed on an error of its own (it exits with the error's number), perhaps after printing a whole report, and is a fault.
npm rates a vulnerability at the highest severity of its advisories and of the packages its `via` strings name, so a high or critical vulnerability whose `via` reaches no advisory that severe
(an empty `via`, or strings that only lead to each other) is a report the gate can't trust, and a fault.
An advisory npm prints twice counts at the higher severity. Each entry on the list holds the severity it was assessed at: a listed advisory npm re-rates above it is excepted no longer,
and fails, named with the severity it was listed at, if it is now high or critical, until it is assessed again and the list given its new severity.
`--exceptions <file>` tries another list.
The list holds advisories assessed as outside the shipped dependencies, so the `--omit=dev` run excepts none of them: a listed high or critical advisory npm reports among the shipped dependencies fails there,
named as assessed as not shipped, as the shipped-dependency step never had an exception. Each run names its scope to npm (`--include=dev`, `--include=optional` and `--include=peer` on the whole tree;
`--omit=dev` with the last two on the shipped dependencies), so `NODE_ENV=production` or an `omit` setting in npm's config can't shrink the whole-tree run to the shipped dependencies.
The script runs by any path to it, a symlinked folder or file included: it compares real paths to tell a run from an import (repaired on 2 Dec 2026, after two reviews ran it through a symlink and saw it exit 0 without a word).

What is excepted: the twenty `tar` advisories npm reports on `tar` 7.5.24 (nineteen high and one moderate, GHSA-p96f-8xj2-g85p): the seventeen P1.10a counted,
the two its count missed, which the owner added on 3 Dec 2026, and one published after the list was made, which he added on 5 Dec 2026 (below). Each is listed by its GHSA id with the package `tar`,
its severity and title, the date it was assessed, why and what clears it. Why: `tar` 7.5.24 is reached only by `app-builder-lib` and `node-gyp`,
build tools that unpack archives fetched over HTTPS from nodejs.org, electronjs.org and GitHub on a developer's PC or GitHub's runner; none of it is shipped, and each advisory needs an archive made to attack.
What clears them: a release of `app-builder-lib` and of `node-gyp` that can use `tar` 8; once the tree has it, the gate names each entry as one the list can lose, and the entries go.
Nothing else is on the list. A new advisory, on `tar` or on anything else, still stops the run: it is fixed by an upgrade, or assessed in this section first and only then added to the list,
with its id, package, severity, title, date, reason and what clears it. Neither audit step is lowered to `critical` for it (the exception rule above gives way to the list).
CI runs the gate: P1.10c (3 Dec 2026) put it in `build.yml`'s two audit steps, which ran `npm audit --audit-level=high` until then, under the same names:
`node scripts/audit-gate.mjs --omit=dev` and `node scripts/audit-gate.mjs`, straight after `npm ci`. The comments above them and the file's header say that an assessed advisory
goes on `docs/audit-exceptions.json` instead of lowering a step to `critical`; `tests/main/release/packaging.test.ts` checks both steps run the gate after `npm ci`,
and that no step runs `npm audit` itself, at `--audit-level=critical` or any other level.

Measured on 2 Dec 2026 (23:10 UTC), npm reports nineteen advisories on `tar` 7.5.24, eighteen high and one moderate, not seventeen.
P1.10a's seventeen was its first run's eighteen (19:50 UTC, on `tar` 7.5.22) less the one 7.5.24 clears; its run after the upgrade (20:13 UTC) already listed two more,
published between the two runs: GHSA-xm6h-2993-3ch9 (quadratic memory in `PathReservations.getDirs()` through a deep chain of symlink link paths) and
GHSA-9hmx-4f52-v64x (decompression within the ratio limit buffered without backpressure, and zero-size entries queued without bound), both high and both fixed only in `tar` 8.
They are of the same kind as the seventeen (memory exhausted by an archive made to attack) and reached the same way. Asked whether they should go on the list too,
the owner answered on 3 Dec 2026 "Yes, add both (Recommended)" (OD-122), with the same assessment: both are on the list, assessed on that date, with the seventeen's reason
and what clears them, and a note that he added them after P1.10a's miscount. With the nineteen listed, `node scripts/audit-gate.mjs` and `node scripts/audit-gate.mjs --omit=dev` both exit 0.

On 5 Dec 2026 GitHub's `Build` run 47570046480, on the merge of `chore/merge-phase-4` (pass 314), stopped at the whole-tree audit step on a twentieth `tar` advisory,
published after the list was made: GHSA-9239-v992-p74f (denial of service by memory allocated without bound, getting past `maxDecompressionRatio`), high, fixed only in `tar` 8.0.0.
It is of the same kind as the nineteen and reached the same way; `app-builder-lib` 26.18.0 and `node-gyp` 13.1.0, the newest that day, still ask for `tar` ^7.5.7.
Asked whether it should go on the list, the owner answered on 5 Dec 2026 "Yes, add it (Recommended)" (OD-122), with the same assessment: it is on the list, assessed on that date,
with the nineteen's reason and what clears it, and a note that he added it after the run it stopped. With the twenty listed, both commands exit 0 again.

- **GAP-TRD-01 (high; closed by P1.6 and P1.6a).** The Electron shipped on 28 Oct 2026, 41.2.1, predated fixes for advisories that bear directly on this app's isolation model, `contextIsolation` and `contextBridge` (§9.8). **Required:** move to a patched Electron 41.x release (or later), rerun the full check and installer passes, and re-verify the fuses. Done: P1.6 moved it to 41.10.7, which fixes them, and P1.6a to 42.11.18, at which `npm audit` lists no Electron advisory (above); the Full check and Installer passes 245 and 246 (22 Nov 2026) ran on 42.11.18, the second with the fuses set. OD-99 keeps it at 42 (above).
- **GAP-TRD-02 (medium; closed by P1.7 and P1.8, 11 Nov 2026).** Shipped `nodemailer` 10.0.15 and `exceljs` (through `uuid`) carried advisories on 28 Oct 2026. `nodemailer` is upgraded to 10.2.1 (P1.7), which clears them. For `exceljs`, see the assessment above: the vulnerable path is not reachable, and the decision is to accept. GHSA-c6wh-w8c3-cv3g, on the `glob` 7.2.3 that `exceljs` also ships and listed from 6 Dec 2026, is assessed the same way by P1.8a (above): nothing the app runs calls `glob`, and the decision is to accept.
- **GAP-TRD-03 (medium; developer machines and CI only; closed by P1.6, P1.9 and P1.10).** On 28 Oct 2026 `vite`, `vitest`, `tinypool` and `extract-zip` carried advisories. **Required:** upgrade within the toolchain's compatibility (vitest 5 is semver-major). Done: P1.9 moved `vite` to 7.3.8 and P1.10 `vitest` to 5.1.0 (with `tinypool` and `@vitest/mocker`), and `extract-zip` left the tree with P1.6's lockfile; `npm audit` lists none of them.

---

## 3. TypeScript, build and lint configuration

### 3.1 TypeScript projects

| File | Covers | `lib` / `types` | Source |
|---|---|---|---|
| `tsconfig.base.json` | Shared compiler options and path aliases | — | `tsconfig.base.json` |
| `tsconfig.node.json` | `src/main`, `src/preload`, `src/shared`, `tools`, `scripts/**/*.ts`, `tests` (except `tests/renderer`), the three config files | `ES2023` / `node` | `tsconfig.node.json` |
| `tsconfig.web.json` | `src/renderer/src/**`, `src/shared`, `src/preload/index.d.ts`, `tests/renderer` | `ES2023, DOM, DOM.Iterable` / `vite/client`; `jsx: react-jsx` | `tsconfig.web.json` |
| `tsconfig.scripts.json` | `scripts/**/*.mjs` and `e2e/**/*.mjs`, plain JavaScript checked from its JSDoc (`allowJs`, `checkJs`; P4.16) | `ES2023, DOM, DOM.Iterable` / `node` (the DOM for the functions the e2e driver hands to the page) | `tsconfig.scripts.json` |
| `tsconfig.json` | Editor and `tsx` entry; references the node and web projects | — | `tsconfig.json` |

`npm run typecheck` runs `tsc --noEmit -p tsconfig.node.json && tsc --noEmit -p tsconfig.web.json && tsc --noEmit -p tsconfig.scripts.json` (`package.json:16`), and `npm run gate`'s typecheck runs the same three projects (`scripts/gate.mjs`), so the pre-commit hook, CI's `checks` job (`.github/workflows/build.yml`) and a merge's full check type-check the scripts and the e2e driver as well. `tsconfig.scripts.json` joined them on 3 Dec 2026 (P4.16e), once P4.16a to P4.16d had fixed the 205 problems it found in 12 of its 13 files when P4.16 added it (it stayed out until then because the hook runs the typecheck and would have refused every commit). An untyped parameter put into a script now fails both (TS7006, tried on 3 Dec 2026). The scripts project may not take types from `src` (TS6307: a file outside its `include`, and `composite` is on), so a script that needs one of the app's shapes, such as the page's `window.aeterna`, describes it in a local `@typedef`.

### 3.2 Compiler flags (`tsconfig.base.json`)

| Flag | Value | Status |
|---|---|---|
| `target` / `module` / `moduleResolution` | `ES2023` / `ESNext` / `Bundler` | current |
| `strict` | `true` (includes `strictNullChecks`, `noImplicitAny`, `strictFunctionTypes`, `useUnknownInCatchVariables`, and the rest) | current |
| `noImplicitOverride`, `noFallthroughCasesInSwitch`, `forceConsistentCasingInFileNames`, `isolatedModules` | `true` | current |
| `esModuleInterop`, `resolveJsonModule`, `skipLibCheck`, `composite`, `noEmit` | `true` | current |
| `noImplicitReturns` | `true` since P4.15: tried on its own on 3 Dec 2026, 0 errors in either project | current |
| `noUncheckedIndexedAccess` | absent. Tried on its own on 3 Dec 2026 (P4.15): 1,696 errors under `tsconfig.node.json` and 247 under `tsconfig.web.json`, 1,897 once `src/shared`'s, which both projects check, are counted once; in 238 files: 549 in 94 source files (410 `src/main`, 94 `src/renderer`, 45 `src/shared`), 1,331 in tests, 17 in `tools/licence-generator` | **gap, GAP-TRD-07**; left off until the owner decides to adopt it, with a task here for the fixes |
| `exactOptionalPropertyTypes` | absent. Tried on its own on 3 Dec 2026 (P4.15): 139 errors under `tsconfig.node.json` and 197 under `tsconfig.web.json`, 335 counted once; in 199 files: 275 in 163 source files (82 `src/main`, 192 `src/renderer`, 1 `src/shared`), 60 in tests | **gap, GAP-TRD-07**; left off until the owner decides, as above |
| `noUnusedLocals` / `noUnusedParameters` | absent (ESLint's `@typescript-eslint/no-unused-vars` is an error instead, `eslint.config.mjs`) | current (by lint) |

**GAP-TRD-07.** `strict` is on, and `noImplicitReturns` since P4.15, but the flags that catch unchecked index access and `undefined` passed to optional properties are off (their error counts are in the table; each waits for the owner: OD-125, open). `scripts/*.mjs`, `scripts/release/*.mjs` and `e2e/smoke.mjs` are JavaScript, and `tsconfig.node.json` includes only `scripts/**/*.ts`, of which there are none: `tsconfig.scripts.json` (P4.16) checks them with `checkJs` from their JSDoc, and is part of `npm run typecheck` and `npm run gate` since P4.16e, with no problem left (§3.1); that part of the gap is closed. **Target:** turn on `noUncheckedIndexedAccess` and `exactOptionalPropertyTypes` if the owner adopts them, fixing the fallout in the tasks filed then (`noImplicitReturns` is on, P4.15; the scripts are checked, P4.16 to P4.16e).

### 3.3 Path aliases

| Alias | Target | Declared in (all four agree) |
|---|---|---|
| `@shared/*` | `src/shared/*` | `tsconfig.base.json`, `tsconfig.json`, `electron.vite.config.ts` (`alias`), `vitest.config.ts` |
| `@main/*` | `src/main/*` | same |
| `@renderer/*` | `src/renderer/src/*` | same |

`e2e/smoke.mjs` imports TypeScript route tables by relative path through `tsx/esm/api`, not by alias. A few main files import shared code by relative path (`src/main/licence/format.ts:31`, `engine.ts:21-22`); this works but is inconsistent with the aliases.

### 3.4 electron-vite targets (`electron.vite.config.ts`)

| Target | Entry → output | Settings |
|---|---|---|
| main | `src/main/index.ts` → `out/main/index.js` (CommonJS) | `externalizeDeps: true` (the native module and every runtime dependency stay external); `sourcemap: true`. Maps are excluded from the package by `'!**/*.map'` in `electron-builder.yml`. |
| preload | `src/preload/index.ts` → `out/preload/index.js` (sandboxed, CommonJS) | `externalizeDeps: true`; defines `__APP_VERSION__` from `package.json` |
| renderer | `src/renderer/index.html` → `out/renderer/` | `@vitejs/plugin-react`; `sourcemap: false`; the `aeterna-dev-csp` plugin applies **only to the dev server** (`apply: 'serve'`). It adds `'unsafe-inline'` to `script-src` and `ws://localhost:* http://localhost:*` to `connect-src`. |

### 3.5 Lint (`eslint.config.mjs`)

ESLint 9 flat config: `@eslint/js` recommended, `typescript-eslint` recommended, and the react-hooks v7 `recommended` rule set for renderer files and renderer tests (mostly errors; `exhaustive-deps`, `incompatible-library` and `unsupported-syntax` are warnings in that set). Project rules: `consistent-type-imports` (inline), `no-unused-vars` (underscore-prefixed ignored), `eqeqeq` (null ignored), `no-empty-object-type` (interfaces allowed). Ignored paths: `node_modules`, `out`, `release`, `dist`, `coverage`, `test-results`, `recovered-from-claude-chat`, `docs`. `npm run lint` must report 0 errors (`docs/ARCHITECTURE.md`, Scripts). The full-check passes 14, 16 and 18 record no lint warnings (17 and 19 are installer passes, 15 a fix check); warnings do not fail the lint. Since P4.12, `eslint-plugin-jsx-a11y`'s recommended rules run on `src/renderer/**` at their own levels (errors), each with its own options and the ones the set leaves off left off (GAP-UI-11). P4.11 brought them in as warnings (70 in 58 files on 3 Dec 2026, 62 of them `no-autofocus`), and P4.12 cleared them: a surface marks the control it puts first focus on with `data-autofocus` instead of React's `autoFocus` (`docs/03_UI_Spec.md`, First focus), and the five focus stops whose reason the rules can't see (the command palette's options, the client kit's note mark, the backups table's two hint badges and the About screen's scrolling notices) stay under an `eslint-disable-next-line` that names its rules and says why. Since P4.14 the boundary blocks also refuse Node built-ins by bare name in the renderer and shared code and `@main` in the preload, and `aeterna/no-import-cycle` (`tools/lint/import-cycles.mjs`, no plugin) refuses import cycles in `src/main` (§4.6), all three as errors; the cycle rule went in as a warning for the one cycle it found and has been an error since P4.14b broke it, so the lint reports no warnings.

---

## 4. Code organisation and dependency rules

### 4.1 Top level

| Path | Holds | Shipped? |
|---|---|---|
| `src/main/` | Electron main process | yes (`out/main`) |
| `src/preload/` | The bridge | yes (`out/preload`) |
| `src/renderer/` | `index.html` and the React app in `src/renderer/src/` | yes (`out/renderer`) |
| `src/shared/` | Code both processes compile in: contracts, pure domain logic, theme data, product facts | bundled into each target |
| `tests/` | vitest: `tests/main`, `tests/shared`, `tests/renderer`, `tests/helpers`, `tests/fixtures`, `tests/contract.test.ts` | no |
| `e2e/` | `smoke.mjs` (Playwright `_electron`), `launch.mjs` (the launch, first-run and sign-in steps it shares with the flows, and the flow runner) and `flows/*.mjs` (§12.3) | no |
| `scripts/` | `electron-node.mjs`, `smoke.mjs`, `secret-scan.mjs` (the pre-commit secret scan, §9.15), `release/*.mjs` | no |
| `.githooks/` | `pre-commit`, which runs `npm run precommit`; `prepare` points git at this folder (§9.15) | no |
| `tools/licence-generator/` | Vendor key tool, and the development signing key in `dev/` (committed on purpose) | no |
| `build/` | Icons, `installer.nsh`, `entitlements.mac.plist`, `mac-unsigned.yml`, `dictionaries/en-GB-10-1.bdic` | the dictionary is shipped as `resources/dictionaries` |
| `recovered-from-claude-chat/` | The earlier build, as far as it was recovered: reference only, set aside | no (see below) |

**Why `recovered-from-claude-chat/` stays (OD-10, the owner, 11 November 2026; D-13).** The folder holds what was recovered of the earlier build: its release plan, the conversation it was built in, and the source files that could be rebuilt (283 tracked files, 3.6 MB). It is kept in the tree, set aside and marked, because it is the only record of where the ported logic and wording came from: `docs/ARCHITECTURE.md` and `docs/DOMAINS.md` name its files as the source of each port, and `docs/01_PRD.md` and `docs/legal/EULA.md` cite its `RELEASE_PLAN.md` for the product decisions. Removing it would leave those citations pointing at nothing. It is reference only:

- **Nothing may import it.** The `noRecovered` pattern in every block of `eslint.config.mjs` makes an import from it a lint error (§4.6, G-12). Logic is ported by reading a file there and writing it again in `src/`, never by importing or copying the file in.
- **It is not built.** No `include` in `tsconfig.node.json` or `tsconfig.web.json` reaches it, `vitest.config.ts` runs only `tests/**`, and ESLint ignores its contents.
- **It is not shipped.** `electron-builder.yml` packs only `out/**`, and nothing in `out/` comes from it.
- **It is not maintained.** Its files are left as recovered; many are incomplete or possibly outdated (its `MANIFEST.md` says which). Its `README.md` opens with a notice saying all of this.

**Open again (6 Dec 2026): OD-130.** The public-exposure audit at `e541a92` (pass 331) found that the folder names the practice, gives the real master workbook's file name and describes the practice's client book and how it keeps its clients' credentials. Whether it stays as it is, moves to a private place outside the repository with a one-line pointer (recommended), or is redacted in place is OD-130 (`06_Plan.md`); until the owner answers it stays as above. Its `README.md` no longer quotes the shared conversation's link, which the owner revokes (A19).

### 4.2 `src/main/` by layer

The domain code is not all under `records/`. Seven domains live in `records/<domain>`; the rest have their own top-level folders.

| Folder | What belongs there | Notes |
|---|---|---|
| `index.ts` | The nine-step start-up (§6), app-wide `web-contents-created` rules, quit handling | Only file that wires Electron's `app` lifecycle |
| `app/` | Window (`window.ts`), external-link allow-list (`external-links.ts`), data paths (`paths.ts`), logger, menu, runtime facts (`runtime.ts`), start-up notices, cross-domain registrations | Electron-facing plumbing |
| `startup/` | Step runner and log (`steps.ts`), database opening (`database.ts`), conversions, error window | |
| `db/` | Connection and cipher (`connection.ts`), key file, migrations runner (`migrate.ts`), `migrations/<range>_<domain>/`, settings table helpers, SQL helpers (`sql.ts`) | Migrations are the only schema source; see `05_Schema` |
| `access/` | `policy.ts` (roles and client scope), `audit.ts` (hash-chained log), `issues.ts`, `notify.ts` | The authorisation and audit layer every service calls |
| `ipc/` | `registry.ts`, `context.ts`, `errors.ts` (`UserFacingError`), `input.ts` (validators), `register-all.ts`, one `<domain>.ts` of thin handlers each | Handlers call services; `errors.ts` and `input.ts` are also used by services |
| `records/<domain>/` | Services for `aml`, `analytics`, `clients`, `comms`, `compliance`, `insights`, `work` | Take `db` and `actor` as parameters |
| `auth/` | Passwords, sessions, lockout, re-auth, invites, people, firm, setup | auth domain |
| `licence/` | Key format, Ed25519, engine, gate (`isReadOnly`), markers, machine id, trusted keys | licence domain |
| `backup/` | Backup crypto and file format, schedule, restore, recovery sheet record, unlock window | backup domain |
| `references/` | References, agent authorisations, vault | references domain |
| `import/` | Workbook adapters, pipeline, explorer | import domain |
| `email/` | Message building, SMTP and Resend transports, Microsoft 365 | owned by comms |
| `integrations/` | `companies-house/` (REST client, stream, watch), `assistant/` (Ollama client, redaction, tools), risk reasons | integrations domain |
| `services/` | `notifier.ts` (timer, push, desktop notifications) and `scheduler.ts` (what each person is told) | insights |
| `jobs.ts` (a file, not a folder) | `registerJob()`, `intervalJob()`, `startJobs()`, `stopJobs()` | §6.3 |
| `events.ts` | Main → renderer push, main window only | |
| `security/` | `field-crypto.ts`, `recovery-sheet.ts` | §9 |
| `system/` | Atomic writes, crash reports, database health | |
| `preferences/` | Appearance per OS user | design domain |
| `release/` | Menu template, offline spell-check | release domain |

Pattern: a service that needs Electron (dialogs, `shell`, `net`, `BrowserWindow` for printing) reaches it through a platform interface that is swapped in tests: `CommsPlatform` (`src/main/records/comms/platform.ts`), `BackupPlatform` (`src/main/backup/platform.ts`) and `ImportPlatform` (`src/main/import/platform.ts`). So the services run under plain Node in vitest.

### 4.3 `src/preload/`

`index.ts` (the bridge, §5.6), `index.d.ts` (the `window.aeterna` type for the renderer), `globals.d.ts`. It imports only `electron` and `@shared/ipc/*`.

### 4.4 `src/renderer/src/`

| Folder | What belongs there |
|---|---|
| `main.tsx`, `App.tsx` | Root, the gate between unlock, setup, sign-in and shell (see `02_AppFlow`) |
| `components/ui/` | The glass design system (`docs/ARCHITECTURE.md`, The design system) |
| `components/layout/`, `licence/`, `notifications/`, `recovery/`, `session/`, `system/` | Shell, banners, unlock and restore, re-auth prompt, idle |
| `screens/<area>/` | One folder per area (23: `about`, `activity`, `aml`, `assistant`, `auth`, `calendar`, `clients`, `comms`, `companies-house`, `compliance`, `data`, `forecast`, `home`, `import`, `licence`, `practice`, `reports`, `risk`, `security`, `settings`, `setup`, `system`, `work`) |
| `lib/` | `api.ts` (the only bridge user), `errors.ts` (`ApiCallError` and `errorMessage`, which take only types, so `LoadProblem` words an error without `api.ts`; `api.ts` throws the class and re-exports both, P3.170n), `format.ts`, `focus.ts`, `hooks.ts`, `cx.ts`; `design/`, the design-system primitives' hooks, one module per primitive, which each `components/ui` primitive calls as its own container (`03_UI_Spec.md` §7.1; `dialog.ts` since P3.170c, the rest with P3.170d to P3.170k; a reading of OD-2 for the design system that the owner decided on 2 Dec 2026, OD-120 (a)). `lib/` takes nothing from `components/` at run time |
| `stores/` | zustand: `router.ts`, `session.ts`, and `toast.ts` and `confirm.ts`, the app-wide toast queue and pending questions that hooks import, which `components/layout/Toaster.tsx` and `ConfirmHost.tsx` host and `components/ui`'s `ToastStack` and `ConfirmDialog` draw from props (each store takes its primitive's types with `import type`; OD-121 (a), P3.170o to P3.170u). `docs/ARCHITECTURE.md` also lists a `preferences` store, which does not exist; preferences are in `theme/storage.ts`. |
| `theme/` | `ThemeProvider`, `ThemeScope`, palette application, motion |
| `navigation/` | `routes.ts`, `nav.ts`, `searchProviders.ts` |
| `styles/`, `assets/` | Tokens, glass CSS, bundled fonts (no remote fonts) |
| `demo/` | `backend.ts`: answers every call `unavailable` when `window.aeterna` is absent (browser preview) |

### 4.5 `src/shared/`

| Folder | What belongs there |
|---|---|
| `contracts/<domain>.ts` | Each domain's channel types and flags table, shared constants (for example `MIN_PASSWORD_LENGTH`), label maps and `is…` type guards. Nothing that computes a business value: that lives in `domain/`, and importers take it from `@shared/domain/*`; a contract passes on only a domain module's types (P3.173). One constant is written out in a contract for a released migration's sake: `DEFAULT_TEMPLATES` in `contracts/comms.ts` (below; P3.173e). |
| `domain/` | Pure logic: `money.ts`, `dates.ts`, `deadlines.ts`, `references.ts`, `reference-types.ts`, `client-status.ts`, `roles.ts` |
| `ipc/` | `result.ts`, `spec.ts`, `contract.ts`, `events.ts`, `bridge.ts`, `transport.ts` |
| `theme/` | `palettes.ts`, `variables.ts`, `colour.ts`, `appearance.ts` (data; see `docs/design/PALETTES.md` and `03_UI_Spec`) |
| `product.ts` | Product facts (name, app ID, vendor, support, locale) |

**Rule: no logic in contracts (current, lint error since P2.40).** `eslint.config.mjs` refuses, in `src/shared/contracts/**`, an exported function declaration or an exported arrow-function or function-expression constant whose name doesn't match `^is[A-Z]` (`no-restricted-syntax`). Since P3.173 (P3.173d) it also refuses a value re-export of a domain module (`export * from '../domain/…'`, or a value name in `export { … } from` one) and a value import from one, which a contract could pass on; a contract passes on a domain module's types with `export type * from` or `export type { … } from` and takes them with `import type`. P3.173 to P3.173c removed the contracts' value re-exports (the ones P2.32–P2.40b left, and `contracts/compliance.ts`'s named re-export of `domain/deadlines`), once P3.172 had moved every importer of them to `@shared/domain` (the P3.171 count, 0, which `tests/shared/contract-reexports.test.ts` holds, with a case that no contract re-exports logic). The one exception is `contracts/import-dictionary.ts`, the data dictionary the schema tests check against the migrated tables, whose lookups (`tableSpec`, `columnLabel`, `maskValue`, …) read that table and stay with it. The two functions the rule found when it landed moved out with it: `riskBandFor` into `domain/risk.ts` (P2.40a) and `notificationGroup` into `domain/notifications.ts` (P2.40b).

**The one constant a released migration imports (current, P3.173e).** `contracts/comms.ts` writes out `DEFAULT_TEMPLATES`, the twelve templates every practice starts with, where it was when 1.0.0 shipped. The released migration `0801_comms` seeds from it by that path (`import { DEFAULT_TEMPLATES } from '@shared/contracts/comms'`), and a released migration is never edited (`CLAUDE.md`, *Schema changes only through migrations*; `05_Schema.md` §3.4 and §4.3 rule 3; OD-59 (b)), so the constant keeps that file, that name and that wording: `tests/main/migration-rules.test.ts` holds the migration's checksum and `tests/main/schema.test.ts` its seed. It is a constant the contract defines, not logic it re-exports, so the rule above holds as written and the P3.171 count stays 0. `domain/comms.ts` imports it from the contract and hands it on, the one value a domain module takes from a contract (the contract takes only types from the domain module, so the two do not form a cycle when the code runs); every importer but 0801 takes it from `@shared/domain/comms` today. That is where the importers stand, not a rule a check holds: the contract defines the constant, so the lint rule above and the P3.171 count both accept a file that imports it from `@shared/contracts/comms` (tried on 2 Dec 2026 on scratch files: the lint passes such an import under `src/main/records/comms/` and under `src/renderer/src/screens/comms/`, and the count stays 0 with one added), and such an import breaks nothing, since it is the same list. P3.172da had pointed 0801 at `@shared/domain/comms`; P3.173e put the file back byte for byte.

### 4.6 Dependency direction rules

| Rule | Enforced by | Status |
|---|---|---|
| Renderer never imports `electron` | `eslint.config.mjs`, renderer block, `no-restricted-imports` `paths` | **current (lint error)** |
| Renderer never imports `better-sqlite3-multiple-ciphers` | same | **current (lint error)** |
| Renderer never imports `@main/*` or `**/src/main/**` | same, `patterns`. A relative path that climbs out of the renderer (`../../../../main/db/migrate`) holds no `src/main`, so the lint passes it; `tsc -p tsconfig.web.json` refuses it, an `import type` included (TS6307: the file is outside the web project's `include`), so `npm run typecheck` fails (checked on 2 Dec 2026). TS6307 is reported only because `tsconfig.base.json` sets `composite: true`: with the option off, a View that imports `../../../../main/app/plain-error` passes the typecheck as it passes the lint (tried on 2 Dec 2026). Since P4.14a `tests/tools/process-boundary.test.ts` resolves every import of every renderer file (each form: `import`, `import type`, `export … from`, `import()`, `import('…')` as a type, `require()`) by its folder and the three aliases, and fails, naming the file and line, on one that lands in `src/main` or `src/preload`; it also holds `composite: true` | **current (lint error; by a relative path, a typecheck error and a test)** |
| Renderer never imports a Node built-in | same: `paths` names every module in Node's `builtinModules` by its bare name (`fs`, `path`, `fs/promises`, `path/posix`, …) and `patterns` refuses `node:*` (bare names since P4.14; `tests/tools/import-cycles.test.ts` tries both on text) | **current (lint error)**. None are imported today. |
| Only `src/renderer/src/lib/api.ts` touches `window.aeterna` | `no-restricted-syntax` on `MemberExpression[object.name='window'][property.name='aeterna']` | **current (lint error)** |
| Only the preload uses `ipcRenderer` | `no-restricted-properties` on `ipcRenderer` for `src/**` except `src/preload/**` | **current (lint error)** |
| Main and preload never import the renderer | main/preload block, `patterns` `@renderer/*`, `**/src/renderer/**`. A relative path (`../renderer/src/lib/cx`) passes the lint, and `tsc -p tsconfig.node.json` refuses it (TS6307: `src/renderer` is outside the node project's `include`; checked from `src/main` and `src/preload` on 2 Dec 2026), which rests on `composite: true` as in the row above; the same test (P4.14a) fails on a main or preload file that lands in `src/renderer` | **current (lint error; by a relative path, a typecheck error and a test)** |
| Shared imports neither process | shared block: `electron`, `@main/*`, `@renderer/*`, `**/src/main/**`, `**/src/renderer/**`. A relative path (`../main/db/migrate`, `../renderer/src/lib/cx`) passes the lint, and the typecheck refuses it (TS6307): `src/shared` is in both projects, `src/main` is outside the web project's `include` and `src/renderer` outside the node project's (checked on 2 Dec 2026); the same error, so it rests on `composite: true` too; the same test (P4.14a) fails on a shared file that lands in `src/main`, `src/preload` or `src/renderer` | **current (lint error; by a relative path, a typecheck error and a test)** |
| Shared has no Node APIs (it is compiled into the browser bundle) | shared block: the same bare names and `node:*` as the renderer (P4.14; the same test) | **current (lint error)**. None are imported today. |
| Preload imports only `electron` and `@shared` | preload block (P4.14): `@main/*` and `**/src/main/**` refused beside the renderer's patterns; the same test. A relative path out of the preload (`../main/app/plain-error`) holds no `src/main`, so the lint passes it, and the typecheck does too, because `tsconfig.node.json` includes both folders; `tests/tools/process-boundary.test.ts` (P4.14a) holds it | **current (lint error; by a relative path, a test)**. The preload imports only `electron` and `@shared/ipc/*` today. |
| Nothing imports `recovered-from-claude-chat/` | `noRecovered` pattern in every block | **current (lint error)** |
| Inside main: `ipc/<domain>.ts` → services → `access/`, `db/`; a domain's migrations reference only core and lower-numbered domains | convention (`docs/ARCHITECTURE.md`); migration ranges checked by a test (`docs/BUILDING.md`, Migrations) | **convention only** for imports; GAP-TRD-08 |
| No import cycles in `src/main` | `aeterna/no-import-cycle`, a rule of our own (`tools/lint/import-cycles.mjs`, registered in `eslint.config.mjs`; P4.14), on `src/main/**`. It reports a file at each import whose module leads back to it by imports that run (value imports, `import 'x'`, value re-exports and `export *`, `require()`, `import x = require()`, `import()`), naming the chain; TypeScript resolves the modules under `tsconfig.node.json`, so an alias and a relative path are one module. `import type`, names all marked `type`, `export type` and `import('x')` as a type are erased by the compiler and left out, as `eslint-plugin-import-x`'s `no-cycle` leaves them out. Chosen over that plugin because it adds nothing to the dependency tree (the plugin brings a native resolver and needs another for the aliases) and is as strict: the compiler's own resolution, every runtime form, a dynamic `import()` counted as the plugin counts it. `tests/tools/import-cycles.test.ts` tries it on a tree of its own. The linted file is read from ESLint's text and the others from disk, read again when they change; under `--cache` (the gate's lint) a file's report can outlast a fix made only on the other side, and `npm run lint` runs uncached | **current (lint error)**: P4.14 found one cycle on 3 Dec 2026, `src/main/integrations/assistant/ollama.ts` ↔ `verify.ts`; P4.14b moved `ollamaPlaces` (where Ollama is installed) into `verify.ts`, which `ollama.ts` imports and passes it on from, and made the rule an error. Type-only knots are not cycles at run time and stay: `src/main/backup/startup.ts` ↔ `unlock-window.ts`, and 23 files of `src/main/integrations/hmrc` (`http/client.ts`, `apis/**`, `sync/**` and others) |

**GAP-TRD-08.** The boundaries that matter most (renderer to main, renderer to Electron, shared to either process, the bridge and `ipcRenderer`) fail the lint. Since P4.14 so do Node built-ins by bare name in the renderer and shared code, `@main` from the preload, and import cycles in `src/main`. What remains is convention only: the layering inside `src/main`. **Target:** a layering rule for `src/main` (`ipc → records|auth|… → access|db`, never the reverse).

---

## 5. The IPC contract

`docs/ARCHITECTURE.md` (The IPC contract) and `docs/BUILDING.md` (Handlers and contracts) hold the working detail. This section states the requirements.

### 5.1 `Result<T>` and `ErrorCode` (`src/shared/ipc/result.ts`)

```ts
type ErrorCode = 'unauthenticated' | 'forbidden' | 'read_only' | 'not_found' | 'invalid'
               | 'conflict' | 'locked' | 'unavailable' | 'internal'
interface ApiError { code: ErrorCode; message: string; field?: string }
type Result<T> = { ok: true; data: T } | { ok: false; error: ApiError }
```

| Code | Produced by | Meaning to the renderer |
|---|---|---|
| `unauthenticated` | registry step 3 (`registry.ts:97`); `requireActor()`; `requireRole(null, …)` | Back to sign-in (`App.tsx`, per `docs/ARCHITECTURE.md`) |
| `forbidden` | `requireRole`, `assertClientAccess` (`src/main/access/policy.ts:21-51`); untrusted sender (`registry.ts:146`); `requireRecentReauth` with `field: 'reauth'` (`src/main/auth/reauth.ts`) | Explain; prompt for the password when `field === 'reauth'` |
| `read_only` | registry step 4 (`registry.ts:99`) | Licence lapsed |
| `not_found` | unknown channel (`registry.ts:89`, and the preload, `src/preload/index.ts:30`); services | |
| `invalid` | input validators (`src/main/ipc/input.ts`), services | `field` names the form field |
| `conflict`, `locked` | services (for example `locked` while the vault is locked, `src/main/references/vault.ts:170`) | |
| `unavailable` | channel with no handler (`registry.ts:104`); bridge unreachable or demo (`lib/api.ts`) | |
| `internal` | any non-`UserFacingError` thrown; detail logged, never sent (`registry.ts:117-121`) | Generic sentence |

`message` is a sentence a person can act on, never a stack trace or SQL (`result.ts:1-5`).

### 5.2 Channel flags (`src/shared/ipc/spec.ts:18-32`)

| Flag | Values | Rule |
|---|---|---|
| `kind` | `'read' \| 'write'` | Required. `write` = changes stored data. |
| `auth` | `'public'` | Callable signed out |
| `allowWhenReadOnly` | `true` | A write still allowed after the licence lapses |
| `audited` | `false` | A write whose change deliberately stays out of the audit log |

`tests/contract.test.ts` checks that every channel has a handler and every handler a channel, that `audited` is only ever `false` and only on writes, that `allowWhenReadOnly` is only ever `true`, and (P4.7, R-13) that every channel read from the channel tables in `src/shared/contracts/*.ts` is named, as a string literal that is the name and nothing else, in at least one `.ts` or `.tsx` file under `tests/` other than itself: 360 of 360 on 2 Dec 2026.

Counted from `CHANNELS` on 3 Nov 2026 (running `src/shared/ipc/contract.ts` under `tsx`):

| Domain | Channels | Read | Write | `public` | `allowWhenReadOnly` | `audited: false` |
|---|---|---|---|---|---|---|
| system | 6 | 5 | 1 | `system.ping`, `system.info`, `system.reportRendererError` | `system.reportRendererError` | `system.reportRendererError` |
| appearance | 2 | 1 | 1 | `appearance.get`, `appearance.set` | `appearance.set` | `appearance.set` |
| auth | 33 | 10 | 23 | `auth.status`, `auth.signIn`, `auth.completePasswordChange`, `auth.signOut`, `auth.checkInvite`, `auth.acceptInvite`, `dev.firstUser`, `setup.status`, `setup.saveFirm`, `setup.createFirstPartner` | 23 | `auth.signIn`, `auth.signOut`, `auth.activity`, `auth.reauth`, `setup.progress` |
| licence | 6 | 4 | 2 | `licence.status` | `licence.activate`, `licence.chooseTrial` | — |
| backup | 19 | 6 | 13 | `backup.chooseFile`, `backup.restoreFile`, `backup.restartToRestore`, `unlock.status`, `unlock.submit`, `unlock.quit` | 13 | `backup.restartToRestore`, `unlock.submit`, `unlock.quit` |
| clients | 38 | 11 | 27 | — | `clients.reveal` | — |
| compliance | 19 | 9 | 10 | — | — | — |
| work | 35 | 15 | 20 | — | `invoices.savePdf`, `invoices.print` | — |
| aml | 15 | 9 | 6 | — | `aml.reveal`, `audit.exportCsv` | — |
| comms | 31 | 14 | 17 | — | — | — |
| references | 26 | 5 | 21 | — | 5 (`references.revealAuthorisationCode`, `vault.unlock`, `vault.changePassphrase`, `vault.withdrawConsent`, `vault.reveal`) | — |
| import | 10 | 6 | 4 | — | `import.saveReport` | — |
| insights | 12 | 7 | 5 | — | 5 (`notifications.*`) | 4 (`notifications.refresh`, `markRead`, `markDone`, `reopen`) |
| analytics | 7 | 5 | 2 | — | `risk.exportCsv`, `reports.exportPdf` | — |
| integrations | 21 | 13 | 8 | — | — | `assistant.chat`, `assistant.deleteConversation` |
| **Total** | **279** | **120** | **159** | **21** | **57** | **15** |

The system row counts `system.reportRendererError` (P2.4, 11 Nov 2026): the page's own errors (`{ kind, message, stack?, route? }` and nothing else), cut to 8 KB, at most 20 saved a minute, written with `writeCrashReport('page', …)`. The totals are as counted on 3 Nov 2026 and don't include it.

Of the public channels, 11 are writes: `appearance.set`, `auth.signIn`, `auth.completePasswordChange`, `auth.signOut`, `auth.acceptInvite`, `setup.saveFirm`, `setup.createFirstPartner`, `backup.restoreFile`, `backup.restartToRestore`, `unlock.submit`, `unlock.quit`. Two public channels carry an explicit guard of their own:

- `backup.restoreFile` (a public write) works signed out only in setup mode, when nobody can sign in (`restoreActor`, `src/main/ipc/backup.ts:116-120`).
- `dev.firstUser` (a public read) refuses in a packaged copy (`src/main/ipc/auth.ts:58-59`).

How each of the other public writes limits itself is not tabulated here (unverified).

How read-only maps to the licence policy is PRD GAP-11.

### 5.3 Registry order (`src/main/ipc/registry.ts`)

Every call goes through `installIpc()` and then `dispatch()`, which never throws:

| # | Check | Outcome on failure | Line |
|---|---|---|---|
| 0 | Sender is trusted: `event.senderFrame` exists, is the top frame (`!parent`), and its URL is the app page (`isAppUrl`). Installed by `src/main/index.ts:133-135`. | `forbidden`, logged | `registry.ts:144-147` |
| 1 | Channel exists in `CHANNELS` | `not_found` | `:89` |
| 1a | Only with `RegistryDeps.gate` (P9.28; start-up installs the closing controller's from P9.32, none with `keep-open`, §9.18): `gate.enter(channel, senderId)` is asked before the database is fetched. A `Result` it returns is the call's answer, with no handler run and the database untouched; otherwise steps 2 to 7 run as below and `gate.leave(channel, senderId, result)` is called exactly once after them, whatever they gave. A throw from `enter` answers `internal`, logged; a throw from `leave` is logged and the call's answer stands (07 §53.8). A gate with `ready` (P9.55) is asked it at once after `enter` lets a call in: an answer it is still waiting for (an opening that waits for a network folder's lease) is waited for before step 2, a `Result` from it is the call's answer with no handler run, and `leave` is still called once, with that answer; a throw or a rejection answers `internal`, logged | The gate's answer | `dispatch` |
| 2 | Resolve the session bound to the sender's `webContents.id` (`resolveActor`) | — | `:95` |
| 3 | No actor and channel not `public` | `unauthenticated` | `:97` |
| 4 | `kind === 'write'`, not `allowWhenReadOnly`, and the licence gate is read-only | `read_only` | `:99` |
| 5 | Handler exists | `unavailable`, logged | `:101-105` |
| 6 | For audited writes, record `total_changes()` and `max(audit_log.id)`; run the handler; if rows changed and no audit row was added, call `onUnauditedWrite` (warning in the app; failure in `createTestIpc`) | Handler result | `:106-115` |
| 7 | `UserFacingError` → its `Result`; anything else → `internal`, with the detail logged | | `:117-121` |

Role and client-scope checks are **not** in the registry. Each handler or service calls `requireRole`, `assertClientAccess`, `clientScopeSql` or `requirePartnerToDelete` (§8.7). A handler that forgets is caught only by its own tests and by review.

### 5.4 Handler context (`src/main/ipc/context.ts:25-37`)

`db`, `actor` (or `null` on public channels), `requireActor()`, `now()`, `emit(event, payload)`, `session` (`id`, `bind`, `unbind`), `log` (scoped to the channel) and `senderId`.

### 5.5 Events (`src/shared/ipc/events.ts`)

There are 20 main → renderer events, declared in `ApiEvents` and `EVENT_NAMES`: `system.statusChanged`, `appearance.osChanged`, `session.ended`, `licence.changed`, `licence.reminderOpened`, `menu.goTo`, `menu.openGoTo`, `backup.progressed`, `backup.changed`, `recovery.changed`, `vault.changed`, `notifications.changed`, `notifications.raised`, `notifications.openRequested`, `assistant.pullProgressed`, `companiesHouse.checkProgressed`, `companiesHouse.changed`, `hmrcConnection.changed`, `hmrcSync.progressed`, `hmrcData.changed`. The two `menu.*` events (P2.51) are how the application menu asks the shell to open a screen or Go to…; the shell listens for them (`AppShell.tsx`), and the menu moves onto them in a later task (D-08). Events go only to the main window's `webContents` (`src/main/events.ts`; `setEventTarget`, `src/main/index.ts:177`). The preload drops any event name not in the table (`src/preload/index.ts:17`).

### 5.6 The bridge (`src/preload/index.ts`)

`contextBridge.exposeInMainWorld('aeterna', { invoke, on, info })`. `invoke` refuses a channel not in `CHANNELS` before it reaches IPC; `on` throws for an unknown event; `info` is frozen (`platform`, `versions.app` from `__APP_VERSION__`, `versions.electron`). Nothing else is exposed.

### 5.7 Renderer access (`src/renderer/src/lib/api.ts`)

`invoke` and `call`; `useApiQuery` and `useApiMutation` on @tanstack/react-query, with query keys `[channel, req ?? null]`. A refused call becomes an `ApiCallError` carrying `code` and `field`. When `window.aeterna` is absent, calls go to `demo/backend.ts`, which answers `unavailable`.

### 5.8 Special cases

- **Unlock window.** Before the registry is installed, `src/main/backup/unlock-window.ts` answers `aeterna:invoke` itself, only for `unlock.status`, `unlock.submit` and `unlock.quit`, and only from its own `webContents` (`event.sender !== wc` → `forbidden`). It removes the handler before resolving.
- **In-use window (P6.3).** Start-up step 2 opens it while another PC holds the data folder's lease (`src/main/startup/in-use-window.ts`, 07 §15.3 item 1, §15.5). It declares no channel: the main process puts what the page shows in the address it loads (`#/in-use?state=…&pc=…&user=…&since=…&heartbeat=…&checked=…`), and the page answers by moving to `#/in-use/try-again`, `#/in-use/take-over` or `#/in-use/quit`, which the window reads from its own main frame's `did-navigate-in-page` on the app's own page only (`src/shared/in-use.ts` reads and writes both). Each answer is checked against the lease as read again: a fresh lease, or one held by another PC than the one shown, is shown instead of being taken over. Like the unlock window it serves the app scheme itself and answers `aeterna:invoke` only from its own `webContents`, every call with `unavailable`, and removes both handlers before resolving. For a network folder's strict lease (07 §58.2 item 4, P6.3c), `takeNetworkFolderLease` opens the same window (unused until the `networkFolders` switch): another PC's `data-lease.lock` is shown with its PC, person and since when and no heartbeat, as `checking` while its counter hasn't been seen to move, for up to 75 seconds of this PC's monotonic clock, then `stale` (**Take over**, which sets aside only the lock that was shown), or `fresh` once the counter moves, the address changing in place as the lock is watched; an older build's fresh lease with no lock beside it is `fresh`, and **Try again** tries the strict lease again.
- **The network-folder channels (P6.4, P6.5; 07 §60.3, OD-105).** `data.location` (public read) answers the data folder's root and kind, `local` or `network`, from `dataPaths()`, and `unavailable` before start-up step 2 has set them. `data.chooseNetworkFolder` (public write, `allowWhenReadOnly`, not audited: it writes the pointer, a file outside the database, and no row) is handled in `src/main/ipc/system.ts` by `chooseNetworkFolder` (`src/main/app/network-folder.ts`). While `SEVERAL_PCS.networkFolders` is off (until P9.59) it answers `unavailable` and looks at nothing; outside setup (a person who can sign in, or a firm saved) it answers `conflict`, since changing place later goes through backup and restore. Otherwise it shows the folder chooser (`backupPlatform().chooseFolder`), or, with a token from an earlier `mismatch` answer (half an hour, as a chosen backup file's), uses that folder, so a path never comes from the renderer here either. The folder is taken by `realpathSync.native` (a mapped drive's is the share's UNC path) and refused in this order, writing nothing: a folder `syncFolderOf` (deep) says a sync program keeps (`sync_folder`), one `dataRootKind` (with the switch on) calls `local` (`local_folder`), one where a probe file can't be made with `wx` and removed (`not_writable`, as for a folder that can't be reached or read), and one whose `data-lease.lock` names another computer or can't be read, or whose version 1 lease is fresh from another PC (`in_use`, "In use on *PC-NAME* (*Jane*) since *09:12*. One PC at a time can use the practice's data."). A lock naming this computer is left to start-up's strict lease, which judges it by the PC's identity; the identity isn't loaded here, so nothing is written to the PC folder. `purpose: 'new'` needs an empty folder (only what a system or a NAS puts there by itself, such as `desktop.ini`, `.DS_Store` or `#recycle`) and `'open'` one holding `aeterna.db`; otherwise the answer is `mismatch` with a new token, `holdsPractice` and the root. A match writes `<appData>/AETERNA CRM/data-location.json` (`{ version: 1, root }`, checked with `parseDataLocation`, through `writeFileAtomic`), logs the folder chosen in the app log, and relaunches 1.2 seconds later as `backup.restartToRestore` does. Nothing is moved: the empty database start-up made in the standard folder stays there (07 §41), and at the next start a network root's key is made, or the recovery sheet asked for, in the PC folder (P9.46).
- **File paths never come from the renderer.** A file chosen in a main-process dialog is held behind a token that lasts half an hour (`pickedFile`, `src/main/ipc/backup.ts:122-129`). The renderer passes only the token. The import's chosen workbook is held the same way (`src/main/import/selections.ts`), but its half hour (`IMPORT_TOKEN_MINUTES`) runs from the token's last use, at most 20 are kept, and they live in memory only: after a long pause or a restart the workbook is chosen again. One token serves the report, Import and then the workbook's passwords in one sitting. Since P3.94a the passwords can also be previewed between the report and Import. A passwords preview reads the file as it is then (`src/main/import/service.ts:151-154`), but since P3.94b the import's preview keeps the SHA-256 of the file it was made from (`:102`) and the commit compares the disk with that (`:114-118`), so a workbook changed after its report is refused at Import even where the plan doesn't look (the logins on its Credentials sheet; that sheet's client and authentication-code columns do feed the plan, `src/main/import/adapters/master-workbook.ts:756-760`), and a saved report is audited under its own file's hash (`service.ts:143`). Adding a client's documents asks in main too: `documents.add` takes only `{ clientId, category }`, and the files come from the dialog the main process shows (`chooseDocuments`, `src/main/records/comms/platform.ts`). A request that carries `paths` is refused as `invalid` on `paths` before the dialog is asked or any path is looked at, so a screen can't make main read, sign in to (a UNC path) or store a file of its choosing (P2.48b; pass 203, F6). Opening a stored document already goes by its id.

### 5.9 Request validation

**Current.** Request types are compile-time only (`ChannelSpec<Req, Res>`). At run time each handler or service validates by hand with `src/main/ipc/input.ts` (`record`, `requiredText`, `optionalDate`, `optionalPence`, `oneOf`, `requiredId`, …).

**GAP-TRD-09.** Nothing guarantees that every channel validates its whole request: the registry passes `req: unknown` straight to the handler. **Target:** either a runtime schema per channel, checked in `dispatch()` before step 5, or a contract test that calls every channel with malformed requests (wrong types, extra keys, oversized strings) and expects `invalid`, never `internal`.

---

## 6. Start-up, background jobs and shutdown

### 6.1 Before step 1 (module load, `src/main/index.ts`)

- **The start-up probe** (`answerStartupProbe()`, `src/main/app/startup-probe.ts`; P1.19a), the first statement of `index.ts` after its imports; the imported modules' own top-level code runs before it, and none of it writes a file. Started with `--aeterna-startup-probe=<token>` (16 to 64 letters and digits), the app writes the one line `aeterna-startup-probe: <token>` to its standard output and exits with code 0 (`app.exit`); `start()` is never called, so nothing below happens: no single-instance lock, no data folder, no database, no licence state, no window. The switch with any other value is given no answer and the app exits with code 2. The release tamper check asks this of a packaged copy (§9.9), so an installed copy answers it too. It opens no data folder and writes nothing: on Linux, a trace of the packaged build's file calls during a probe showed every file opened read-only and none created (16 Nov 2026). It has not been run on Windows or macOS. The line doesn't hold the product's name, because the tamper check edits the first copy of the name in the main bundle.
- `app.commandLine.appendSwitch('lang', 'en-GB')`.
- With `AETERNA_DATA_DIR` set, in a copy run from source only, Chromium's `userData` moves to `<data dir>/chromium-profile`; an installed copy ignores the variable (P1.19, §11).
- `app.on('web-contents-created')`: every `webContents` refuses webviews, denies every `window.open`, and refuses navigation unless it is the main window, which applies its own rules (`:192-198`).

### 6.2 The nine steps (`StartupRunner(9)`, `src/main/startup/steps.ts`)

Each step is timed and logged to `logs/startup.log`. A failure throws `StartupFailure(step, name)`, and `showStartupError()` shows a plain-language window with the log path (`:213-223`). Nothing after the failed step runs.

| # | Step | What happens | Source |
|---|---|---|---|
| 1 | Single-instance lock and app ID | `requestSingleInstanceLock()`; a second copy quits and focuses the first; `setAppUserModelId('uk.co.bitopi.aeternacrm')` | `index.ts:61-76` |
| — | `await app.whenReady()` | | `:77` |
| 2 | Data folder | First the sync-folder guard, `runSyncGuard()` (`startup/sync-guard.ts`, 07 §40.3; behind `SEVERAL_PCS.syncFolderGuard`, off until P9.10): a folder a sync program keeps gives a start-up notice or a stop that offers this PC's own folder or Quit, before anything is created; a stop ends start-up with a restart or a quit, and a fault in the guard carries on. A stop is logged on this PC's own disk, never where a link leads or a sync program keeps: `logs/startup.log` in the standard folder when the stop is outside it, otherwise `%LOCALAPPDATA%\AETERNA CRM\logs\startup.log` (P9.10b; 07 §40.3). Then `resolveDataRoot()` (`AETERNA_DATA_DIR` or `appData/AETERNA CRM`); create `documents/`, `backups/`, `logs/`; attach the start-up log; file logger (echoes to the console only when unpackaged); runtime info; then the lease, through one call, `takeStartupLease()` (`startup/data-folder.ts`, P9.49): it asks `startupChoices()` (`startup/mode.ts`, 07 §57.3) once and takes today's lease (`takeDataFolderLease` with step 2's `readLease` and `holdLease`), or, with `SEVERAL_PCS.networkFolders` on (off until P9.59) and a network root, loads this PC's identity (`loadPcIdentity` with `osKeyProtector()`) and takes the strict lease as `{ pcId, pc, user }` (`takeNetworkFolderLease`, its loss logged); the way (`readDataMode`) is read only with the switch on, and a stop from the choices, or no identity, ends start-up through the error window before any lease is taken; **crash reports start**; earlier builds' folders reported, never read | `:80-96`; `app/paths.ts` |
| 3 | Database | `applyPendingRestore` (a restore staged by the last run is swapped in) → key file read or created → probe read-only, open, `quick_check`, set-aside rules → if the key is missing, damaged or wrong, `recoverDatabaseKey` opens the unlock window (recovery sheet) → `initFieldCrypto(key)` → `migrate()` → `closeAbandonedSessions()` → `markSendingReturnsUnknown()` → **`buildAutoClose()`** (P9.32, `startup/auto-close.ts`): with `keep-open` in the data folder it returns nothing (one log line) and the raw connection stays in `setDb`; otherwise `setDb` is given the gate's handle, the one object the app holds as its database from then on, open or closed (§9.18). For a network folder's strict lease (a network root with the `networkFolders` switch on; P9.53, 07 §58.3, §62 row 10), right after the open and before the pre-upgrade copy and `migrate()`, `checkAcceptedHead()` (`app/accepted-head.ts`) reads this PC's record of the newest audit entry it has accepted from the folder, `<pcFolder>/keys/accepted-<dataRootDigest>.json` (`{ version: 1, id, hash, at }`): a database whose `audit_log` has no row with that id and hash stops start-up through the error window with 07 §58.3's words, the connection closed and nothing written; with no record (this PC's first start there) it passes. `recordAcceptedHead()` writes the newest entry through a temporary name and a rename once step 3 has finished, and again at quit before the lease is let go, never to an entry outside the chain already recorded | `:104-120`; `startup/database.ts`; `db/connection.ts`; `backup/startup.ts` |
| 4 | Conversions | One-time re-sealing of values under an older scheme (`CONVERSIONS` is empty in this build), and the one-time encryption of documents stored as plain files before P2.48 (`convertStoredDocumentsAtStart()`, P2.49) | `startup/conversions.ts` |
| 5 | Licence | `startLicence()`: read and heal every marker copy, start the trial on first run, seal the high-water time, set the gate the registry asks | `licence/startup.ts`, `licence/boot.ts` |
| 6 | Handlers | `registerAllHandlers()` in the order system, appearance, auth, licence, backup, clients, compliance, work, aml, comms, references, import, insights, analytics, integrations; then `registerCrossDomainSources()`; then `installIpc(ipcMain, …, { isTrustedSender })`, its deps carrying the controller's gate (none with `keep-open`) | `ipc/register-all.ts`; `index.ts:131-136` |
| 7 | Wiring report | Logs any channel without a handler ("all 279 channels have handlers" otherwise) | `:139-147` |
| 8 | Main window | Offline spell-check installed; app menu; permission handlers (deny all but `clipboard-sanitized-write`); `createMainWindow()` with the saved theme's background; event target set | `:150-178` |
| 9 | Background jobs | With the controller, `controller.start()`: while nobody is on record every job starts, as before; otherwise only the theme listener (`appearance.osTheme`) starts, the practice's data closes three seconds on, and the first sign-in starts the rest once (logged to the app log). With `keep-open`, `startJobs()` as before | `:181-184`; `startup/auto-close.ts` |

**Shutdown.** `window-all-closed` quits once the main window has existed (`:203-205`). `will-quit` tells the controller first (`controller.quit()`: a close being considered is dropped, the backup check stops and nothing opens again), then stops assistant downloads and jobs, closes the database (nothing to close if it is already closed) and releases the lease (`:207-211`). When a window's `webContents` is destroyed, its session ends with reason `window_closed` (`onPageGone`, `:169-175`).

### 6.3 Background jobs (registered from each domain's `register…Handlers()`)

| Job name | First run | Every | Source |
|---|---|---|---|
| `insights.notifications` | 5 s | 5 min | `src/main/services/notifier.ts:95` |
| `licence.clock` | 20 s | 5 min | `src/main/ipc/licence.ts:66` |
| `licence.reminder` | 90 s | 60 min | `src/main/ipc/licence.ts:67` |
| `auth.idleSignOut` | 30 s | 30 s | `src/main/auth/sessions.ts:160-161` |
| `system.health` | 30 s | 60 s | `src/main/ipc/system.ts:60` |
| `backup.daily` | 60 s | 5 min (checks whether the daily backup is due) | `src/main/ipc/backup.ts:208` |
| `compliance.deadlines` | 60 s | 6 h | `src/main/ipc/compliance.ts:44` |
| `comms.followUps` | 90 s | 12 h | `src/main/ipc/comms.ts:36` |
| `aml.reviews` | 120 s | 12 h | `src/main/ipc/aml.ts:30` |
| `references.reminders` | 180 s | 12 h | `src/main/ipc/references.ts:55` |
| `work.creditNotes` | 150 s | 24 h (raises a data issue, source `work`, for each issued credit note whose invoice is gone; R-16, P2.30) | `src/main/ipc/work.ts` (`CREDIT_NOTE_CHECK`); `src/main/records/work/credit-note-check.ts` |
| `comms.startup` | one-off timer | — | `src/main/ipc/comms.ts:72` |
| `integrations.companiesHouse` | daily check 2 min after start; then looks every 60 min; at start whatever was last read over an hour ago is re-read, then every four hours while the app is open, with *Refresh now* (OD-66); stream if switched on | continuous | `src/main/ipc/integrations.ts:154`; `integrations/companies-house/service.ts` |
| `appearance.osTheme` | on `nativeTheme` `updated` | event-driven | `src/main/ipc/appearance.ts:61` |

Jobs never run in tests unless a test starts them (`src/main/jobs.ts:8-10`). A failing run is logged, and the job carries on.

**GAP-TRD-10 (low).** All work runs on the main process thread. That includes synchronous SQLite (better-sqlite3), synchronous `scryptSync` for passwords (code comment: "about 100 ms", `src/main/auth/passwords.ts:21`), and the vault key (N = 2¹⁷, "about half a second", `src/main/references/vault.ts:91-92`). While these run, IPC and window events wait. **Target:** move key derivation to `crypto.scrypt` (async) or a worker, and record a main-thread budget in `06_Plan` (for example, no IPC handler over 200 ms on the 1,000-client data set in PRD level 6). P4.10 holds every list and summary read to 200 ms in a test (§6.4), the figure the owner confirmed on 3 Dec 2026.

### 6.4 Main-thread budget for list and summary reads

**target (confirmed by the owner on 3 Dec 2026; P4.10, GAP-TRD-10).** Every list and summary read a screen makes finishes within **200 ms** on the main thread, on CI hardware. P4.10 proposed the figure and the owner confirmed it, in his words: "Yes, 200 ms (Recommended)".

`tests/main/performance.test.ts` holds the reads to it. It opens an encrypted practice database on disk and fills it with made-up data: 5,000 clients (the scale of `tests/main/clients/list.test.ts`, spread over the three people, every type and every status) and 20,000 entries of work in progress across them and the year. It signs in as a partner and calls 28 reads through the real IPC registry: `clients.list` (all, and with a search), `home.summary`, `wip.list`, `wip.summary`, `invoices.list`, `receipts.list`, `billing.summary`, `tasks.list`, `tasks.summary`, `deadlines.list`, `deadlines.summary`, `aml.list`, `aml.summary`, `risk.report`, `reports.practice`, `issues.list`, `issues.summary`, `onboarding.gaps`, `import.heldSummary`, `import.heldList`, `comms.summary`, `templates.list`, `notifications.list`, `audit.list`, `people.list`, `security.overview` and `practice.overview`. Each read is called once to warm up, then five times. The median of the five must be within the budget; a read over it fails with its five timings.

**Measured** on 3 December 2026 in the development container, not on CI: 4 CPUs shared with other work, load average 10 to 14, so single calls carry noise. Three runs of the whole test, 15 timed calls per read:

| Read | Median | Worst |
|---|---|---|
| `risk.report` | 77.1 ms | 210.9 ms |
| `home.summary` | 69.5 ms | 127.7 ms |
| `reports.practice` | 56.1 ms | 106.3 ms |
| `wip.list` | 46.3 ms | 335.9 ms |
| `clients.list`, searching | 39.5 ms | 87.4 ms |
| `onboarding.gaps` | 25.6 ms | 63.1 ms |
| `aml.list` | 24.7 ms | 39.5 ms |
| `clients.list` | 18.9 ms | 36.4 ms |
| `aml.summary` | 6.7 ms | 7.9 ms |
| `billing.summary` | 5.1 ms | 12.5 ms |
| `wip.summary` | 5.0 ms | 11.3 ms |
| `security.overview` | 1.2 ms | 6.0 ms |
| The other 16 reads | 0.4 ms or less | 23.9 ms (`templates.list`) |

No read's median was over half the budget. The two worst calls over 200 ms, `wip.list` at 335.9 ms and `risk.report` at 210.9 ms, were single calls while the machine was busy. Run on their own afterwards, the worst of five calls was 54.3 ms for `wip.list`, 104.4 ms for `risk.report` and 101.4 ms for `home.summary`.

**What it does not cover.** The test fills only clients and work in progress, as P4.10 asks. Tasks, deadlines, invoices, receipts, data issues, held import rows, messages and the audit log hold little or nothing, so the reads over them are measured at their floor; a larger data set is for the owner to ask for. Sign-in's `scryptSync` (about 100 ms) and the vault key (about half a second) also run on the main thread (above), but they are not list or summary reads and are outside this budget. Writes, imports, backups and exports are outside it too.

---

## 7. Local storage

The detailed schema is `05_Schema`. Technical requirements:

| Item | Current | Source |
|---|---|---|
| Data folder | `%APPDATA%\AETERNA CRM` (`app.getPath('appData')`), per Windows account; contains `aeterna.db` (with `-wal`, `-shm`), `database-key.json`, `documents/`, `backups/`, `logs/` (`startup.log`, `app.log`), `crash-reports/`. With `networkFolders` on, a network root holds only the practice's data (`aeterna.db`, `documents/`, `backups/`, the lease): its key (`keys/`, P9.46), `logs/` and `crash-reports/` (beside the logs, `crashFolderFor`; P6.5a) are in this PC's folder, and the Chromium profile stays in `app.getPath('userData')` on this PC (07 §15.3 item 5) | `src/main/app/paths.ts`, `src/main/system/crash-reports.ts` |
| Connection pragmas | `busy_timeout = 5000`, `journal_mode = WAL`, `foreign_keys = ON`, `synchronous = NORMAL` on a local data folder; on a network root (UNC path or mapped drive) `journal_mode = DELETE` and `synchronous = FULL` instead, since WAL can't work across machines (P6.2a, 07 §15.3). Neither sets `locking_mode = EXCLUSIVE`: way 2 runs without it, and the strict lease (07 §58.2) is what keeps a second PC out. P9.56 dropped it (07 §58.2 item 7) because the backups need a second connection to the live file, which that lock refuses by design. `backupEnvironment` checks the key file's key with `keyOpens`, a read-only connection of its own, the first time it is asked and again after every reopen (`forgetBackupKeys`). Under the lock, that connection would wait out `busy_timeout`'s 5 seconds, with the main process held, and then fail. Every backup, the automatic one included, and the restore check of a listed backup would then answer "The database key file can’t be read just now". The integrity check runs on the app's own connection and would pass. Trying the lock again would first need that key check made on the open connection | `src/main/db/connection.ts` (`applyConnectionPragmas`), `src/main/startup/database.ts`, `src/main/backup/environment.ts` (`backupEnvironment`), `src/main/backup/database-copy.ts` (`keyOpens`) |
| Data folder lease | **Local root (today's lease, unchanged):** `data-lease.json` in the root names the computer, the person and `since`, is read then written at start-up (`acquireLease`), refreshed every 60 s (`LEASE_REFRESH_MS`), judged fresh for 3 minutes (`LEASE_FRESH_MS`) and removed at quit. **Network root with `networkFolders` on (the strict lease, 07 §58.2, OD-106):** `data-lease.lock` is taken with an exclusive create (`wx`), naming `{ version: 1, pcId, pc, user, since, counter }`, with `data-lease.json` still written beside it for older builds; it is read back through a new handle after 2 s (`LEASE_SETTLE_MS`), and anything but this PC's id and `since` means another PC won; a stale lock is renamed aside under a name first claimed with `wx`, then created again with `wx`. Silence is judged by the counter, watched for 75 s (`LEASE_SILENT_MS`, every 5 s) on this PC's own steady clock, never by comparing two PCs' clocks; only then is **Take over** offered. The lease gate checks the lock before a write when its last check is over 30 s old (`LEASE_CHECK_MS`, P9.50), a job checks before each run, and a wake from sleep checks at once (`powerMonitor`, P9.51); a lost lease refuses the write and closes the data. The lease is let go at the last sign-out and taken again at the next sign-in (P9.55). No WAL on a network root (*Connection pragmas*), and `locking_mode = EXCLUSIVE` was not kept (P9.56) | `src/main/app/lease.ts`, `src/main/app/lease-gate.ts`, `src/main/startup/data-folder.ts`, `src/main/app/auto-close.ts` |
| SQL functions | `aeterna_words(…)`, the lists' word search, on every app connection; deterministic and direct-only, never in the schema (`05_Schema` §2.1) | `src/main/db/connection.ts` (`registerSqlFunctions`), `src/main/db/sql.ts` (`wordsMatchSql`) |
| Never lose a database | Probe read-only; never rename, empty or replace a database that can't be opened; set aside only a file that opens but fails `quick_check`, with its `-wal` and `-shm` as a set; an orphaned `-wal` stops start-up | `src/main/db/connection.ts:1-21`, `:110-138` |
| Migrations | 15 migration files in per-domain range folders, applied in id order, each in a transaction, recorded in `schema_migrations`; a database migrated by a newer version is refused | `src/main/db/migrate.ts`, `src/main/db/migrations/index.ts` |
| Pre-upgrade copy | When migrations are pending, start-up step 3 copies the database (checkpoint, then copy, encrypted) to `aeterna-pre-upgrade-YYYYMMDD-HHMMSS.db` (UTC) in the data folder before the first migration, and names it in the start-up log; with nothing pending no copy is made; if the copy fails, start-up stops with a plain message and no migration runs. Retention: the three newest copies are kept, older ones deleted (P1.22, R-03) | `src/main/startup/database.ts` (`copyBeforeMigrations`), `src/main/backup/database-copy.ts` (`snapshotDatabase`) |
| Ranges | `0001` core … `1100` insights (to 1149), **`1150` analytics (to 1199)**, `1200` integrations (`docs/ARCHITECTURE.md` omits the 1150 range) | `src/main/db/migrations/index.ts:30-45` |
| Money, dates, booleans | Integer pence `*_pence`; dates as `TEXT`; booleans as 0/1 | `docs/ARCHITECTURE.md`, Database |
| Atomic file writes | Temp file opened `wx` with mode `0o600`, then renamed; `writeStreamAtomic` writes the temp file piece by piece and removes it if writing fails, so nothing appears at the target | `src/main/system/atomic-write.ts` (`writeFileAtomic`, `writeStreamAtomic`) |
| Large CSV exports | The audit log CSV (`audit.exportCsv`) reads 2,000 rows a time and writes each page to the temp file as it is read (`writeStreamAtomic`), so the whole log is never held in memory (P2.29, R-12). The risk CSV (`risk.exportCsv`) is left writing in one piece: it saves a report already built in memory for the screen, one row per client, so streaming would save nothing | `src/main/records/aml/audit-log.ts` (`exportAuditCsv`), `src/main/ipc/analytics.ts` |

---

## 8. Authentication and session protocol

### 8.1 Passwords (`src/main/auth/passwords.ts`)

| Property | Value |
|---|---|
| Algorithm | scrypt (Node `crypto.scryptSync`) |
| Cost | `N = 2¹⁵ (32,768)`, `r = 8`, `p = 1` (`DEFAULT_COST`, `:18`); `maxmem = 256·N·r + 1 MiB` |
| Salt / output | 16 random bytes / 32 bytes |
| Normalisation | `password.normalize('NFKC')` before hashing |
| Stored form | `scrypt$N$r$p$<salt b64>$<hash b64>`: the cost is per hash, so it can be raised without breaking old hashes |
| Compare | `timingSafeEqual`; a malformed stored value never matches |
| Unknown user | Verified against a decoy hash so timing does not reveal whether the username exists (`decoyHash`, `:55-60`; used at `src/main/auth/service.ts:198`) |
| Length | 10 to 200 characters (`MIN_PASSWORD_LENGTH`, `MAX_PASSWORD_LENGTH`, `src/shared/contracts/auth.ts:443-444`) |

**Target (gap, GAP-TRD-10):** use async scrypt (§6.3). **Target:** review the cost on the slowest supported PC; the code's "about 100 ms" is not measured in the repository.

### 8.2 Sign-in and lockout

- Every attempt is recorded in `sign_in_events` with outcome `success`, `wrong_password`, `unknown_user`, `locked` or `access_off` (`0001_core.ts`).
- Five wrong passwords in a row lock the account, with a warning from the third. A lock that no other partner could lift lifts itself after 15 minutes (`LOCK_AFTER_FAILURES = 5`, `WARN_FROM_FAILURE = 3`, `SELF_UNLOCK_MINUTES = 15`; `src/shared/contracts/auth.ts:447-450`; `src/main/auth/lockout.ts`).
- Unknown usernames typed in the last hour are counted, so they get the same warning a real account gets (`recentUnknown`, `src/main/auth/service.ts:172-179`).
- **Optional TOTP second factor (OD-33 (b); `src/main/auth/totp.ts`, migration `0102_totp`).** Anyone may turn it on: a new secret is made and shown once, and is on only after a first code is confirmed. Once on, a password alone starts no session; the answer asks for the code. Codes are RFC 6238 (RFC 4226 HOTP, HMAC-SHA1, six digits, 30-second steps) and are accepted within a window of one step either side (`STEP_WINDOW = 1`); a code is never accepted twice, because `user_totp.last_used_step` holds the last step used. The secret is sealed with field-crypto under the context `user_totp.secret` (§9.4). A wrong code is counted by the lockout like a wrong password (recorded in `sign_in_events` as `wrong_password`, with a detail saying it was the code). A session signed in with a code records `sessions.second_factor_at`, which feeds `Gov-Client-Multi-Factor` (`type=TOTP`, the time, a hash of the factor's reference) for a person's HMRC call only. A person turns it off with their password confirmed; a partner can turn off someone's who lost their phone.

### 8.3 Sessions bound to the window

- A session id is 32 random bytes, hex, created in the main process and stored in `sessions` (`createSession`, `src/main/auth/service.ts:63-68`). **The renderer never holds it.**
- `bindSession(senderId, sessionId)` maps the calling `webContents.id` to the session (`src/main/ipc/context.ts:41-58`). Another window, or a page that reloads into a different `webContents`, has no session.
- Each call re-resolves the session. The auth resolver ends it when access has been turned off or the idle limit has passed (`src/main/auth/sessions.ts`). A session that resolves to nobody is unbound (`context.ts:88-94`).
- End reasons: `signed_out`, `idle`, `window_closed`, `expired`, `access_removed`, plus `app_restarted` for sessions left open by the last run (`context.ts:97-112`).

### 8.4 Idle sign-out

The practice's idle time is chosen by a partner from 5, 10, 15, 30 (default), 60, 120 or 240 minutes; a person's own choice applies if shorter. The renderer warns 60 s before and signs out. The main process allows a further 60 s grace (`IDLE_CHOICES`, `DEFAULT_IDLE_MINUTES`, `IDLE_WARNING_SECONDS`, `IDLE_GRACE_SECONDS`, `src/shared/contracts/auth.ts:453-458`). Only input counts as activity: the renderer reports it through `auth.activity` at most every 30 s (`ACTIVITY_REPORT_SECONDS`, `:460`), and background reads never keep a session open (`src/main/auth/sessions.ts:10-13`). Job `auth.idleSignOut` (every 30 s) ends idle sessions and emits `session.ended`.

### 8.5 Re-authentication window

`auth.reauth` checks the password and stores a proof **in main-process memory only**, keyed by session id, valid for `REAUTH_MINUTES = 5` (`src/shared/contracts/auth.ts:463`; `src/main/auth/reauth.ts`). Signing in or choosing a password also grants it. The proof is cleared at sign-out, at password change and when the session ends. Without a proof, `requireRecentReauth()` refuses with `forbidden` and `field: 'reauth'`. It is required for:

- restoring a backup (`src/main/ipc/backup.ts:289`, `:345`)
- printing or saving the recovery sheet (`:431`)
- changing the vault passphrase (`src/main/ipc/references.ts:120`)
- printing the vault passphrase sheet (`:127`)
- setting a temporary password (`src/main/ipc/auth.ts:170`)

### 8.6 Invitations (`src/main/auth/invites.ts`)

- Codes are 12 characters from `ABCDEFGHJKMNPQRSTUVWXYZ23456789`, drawn with `crypto.randomInt` (`INVITE_ALPHABET`, `INVITE_CODE_LENGTH`, `src/shared/contracts/auth.ts:587-588`).
- **Only a SHA-256 of the code is stored** (of `aeterna-invite:<code>`, `src/main/auth/invites.ts:53`). It is shown once, and works once.
- Expiry is 1, 3, 7 (default), 14 or 30 days.
- After 10 non-matching codes in 10 minutes, the window must wait (`INVITE_ATTEMPT_LIMIT`, `INVITE_ATTEMPT_WINDOW_MS`, `:41-42`), keyed by `window:<senderId>` (`src/main/ipc/auth.ts:66`).

### 8.7 Roles and data-access enforcement (no Row-Level Security)

SQLite has no Row-Level Security engine. Data-access rules are enforced **in the main process** by `src/main/access/policy.ts`, which services call:

| Function | Rule | Line |
|---|---|---|
| `requireRole(actor, minimum, action)` | `unauthenticated` without an actor; `forbidden` below the minimum (`partner ≥ manager ≥ staff`, `roleAtLeast`, `src/shared/domain/roles.ts`) | `:21-28` |
| `requirePartnerToDelete(actor, record)` | Partners only, for records the practice must keep | `:31-33` |
| `assertClientAccess(db, actor, clientId)` | `not_found` if the client is gone; staff `forbidden` unless `clients.assigned_to = actor.id` | `:44-51` |
| `clientScopeSql(actor, alias)` | `1 = 1` for managers and partners; `<alias>.assigned_to = ?` for staff. The alias is checked against `^[A-Za-z_][A-Za-z0-9_]*$` | `:65-69` |

Route `minRole` in the renderer is presentation only (PRD §2, GAP-05). The full permission matrix is PRD §3.2. **Single sign-on and passkeys are absent; an optional TOTP second factor exists (§8.2): PRD GAP-06.**

---

## 9. Security constraints

### 9.1 What is protected, against what

| Asset | Protection | Not protected against |
|---|---|---|
| Practice database at rest | SQLCipher-compatible encryption under a 256-bit random key (§9.2) | Anyone who can read the Windows account's `%APPDATA%`, because the key file sits beside the database (§9.3, PRD GAP-14) |
| Sensitive columns (NI number, Companies House auth code, ID document numbers, email and Companies House secrets) | Field-crypto under a key derived from the database key, bound to a column context (§9.4) | The same holder of the database key |
| Vault secrets and posted authorisation codes | A passphrase-derived key that is never stored (§9.5) | A person who has the passphrase |
| Backups | Database copied already encrypted; documents and index under keys derived from the database key (§9.6) | A person with the backup and the recovery sheet |
| Audit log | Append-only triggers and a SHA-256 hash chain with the head in `app_meta` (§9.7) | Someone holding the database key who rewrites the rows and recomputes the chain (GAP-TRD-15) |
| The app's code | asar integrity, fuses, no Node in the page (§9.8, §9.9) | An unsigned installer replaced before install (GAP-TRD-25) |
| Licence | Ed25519 signatures checked offline (§9.13) | — |

### 9.2 Database encryption

`applyKey()` (`src/main/db/connection.ts:52-57`) runs `PRAGMA cipher = 'sqlcipher'`, `PRAGMA legacy = 4`, then `PRAGMA key = "x'<64 hex>'"`. That is a **raw 256-bit key**, so no passphrase KDF is applied to it. With those two settings, the bundled SQLite3 Multiple Ciphers 2.3.5 reports (measured):

| Parameter | Value |
|---|---|
| `kdf_iter` | 256000 |
| `fast_kdf_iter` | 2 |
| `hmac_use` / `hmac_pgno` / `hmac_salt_mask` | 1 / 1 / 58 |
| `legacy_page_size` | 4096 |
| `kdf_algorithm` / `hmac_algorithm` | 2 / 2 (SHA-512 in SQLite3 Multiple Ciphers' numbering) |
| `plaintext_header_size` | 0 |

Backups copy the database file itself (a WAL checkpoint, then a file copy in the same synchronous step), never through SQLite's backup API, "which would write the copy without its encryption" (`src/main/backup/database-copy.ts:1-8`). A copy that begins `SQLite format 3\0` is detected as unencrypted (`isPlainSqlite`).

### 9.3 Database key file and recovery sheet

- **Key file.** `database-key.json` beside the database, holding the key (32 bytes from `crypto.randomBytes`) wrapped by the OS key store (OD-11, P1.20): `{ "version": 2, "wrappedKey": "<base64>", "createdAt": … }`. The key store is injected (`KeyProtector`, `useKeyProtector()` in `src/main/db/key-file.ts`): the app passes Electron `safeStorage` (`src/main/app/key-store.ts`: DPAPI on Windows), tests a fake. The key is created once and never replaced; the file is written `wx` with mode `0o600` under a temporary name and linked into place. Earlier builds wrote `{ "version": 1, "key": "<64 hex>", … }` in the clear: such a file still opens, and start-up rewrites it wrapped once its key has opened the database (`wrapPlainKeyFile()`: written under a temporary name, flushed, read back, then renamed over the plain file; if that fails the plain file stays and start-up carries on). A wrapped file opens only for the Windows account and PC that wrapped it. Anywhere else, or after that account's DPAPI keys are lost, reading it fails as `locked`, and start-up opens the unlock window (`#/unlock`, problem `unreadable_key`) for the recovery sheet, which sets the file aside and writes a new one wrapped for this account. Where there is no key store (Linux without a secret service, where `safeStorage` would use `basic_text`) the file stays plain. Field crypto is unchanged: its values are sealed under the database key, not by `safeStorage` (§9.4). The file is **never in a backup** (`src/main/app/paths.ts:7`).
- **Recovery sheet.** The key is printed in 13 groups of 5 characters, the last of each a check character, so a slip is caught and its group named. The fingerprint is the first 32 bits of SHA-256 over `'aeterna-crm/key-fingerprint/v1\n' ‖ key`, shown as `ABCD-1234` (`src/main/security/recovery-sheet.ts:1-25`). The page is drawn in a hidden window with `javascript: false`, `sandbox`, `contextIsolation` (`src/main/backup/platform.ts:62-66`). It is never written to disk except as the PDF a partner chooses to save. Only partners can print it, with re-authentication (§8.5). Each print is recorded by fingerprint in `recovery_sheets` and audited (`src/main/backup/recovery.ts`).

### 9.4 Field-level encryption (`src/main/security/field-crypto.ts`)

| Property | Value |
|---|---|
| Key | `HKDF-SHA256(ikm = database key, salt = 'aeterna-crm/field-crypto', info = 'v1 aes-256-gcm', 32 bytes)` (`:18-19`, `:41`) |
| Cipher | AES-256-GCM, fresh 12-byte nonce per value, 16-byte tag |
| Stored | `'v1:' + base64(nonce ‖ tag ‖ ciphertext)` in `*_enc` columns (or `_enc` settings keys) |
| Context | Optional string bound as AAD, so a value copied to another column won't open there |

Contexts used in the code:

| Context | Where |
|---|---|
| `clients.nino`, `clients.ch_auth_code`, `client_members.nino` | `src/main/records/clients/rows.ts:36-40` |
| `aml_checks.id_number` | `src/main/records/aml/checks.ts:83` |
| `companies_house.api_key`, `companies_house.stream_key` | `src/main/integrations/companies-house/settings.ts:19-20` |
| `settings.email.smtpPassword_enc`, `settings.email.m365RefreshToken_enc`, `settings.email.resendApiKey_enc` | `src/main/email/service.ts:52-63` |
| `hmrc_connections.refresh_token` | `src/main/integrations/hmrc/connections.ts` (`SEALED_REFRESH_TOKEN`); table from migration `1210_hmrc_connections` |
| `hmrc.sandbox.client_secret`, `hmrc.production.client_secret` | `src/main/integrations/hmrc/settings.ts` (`SEALED_CLIENT_SECRET`); stored in the `hmrc` settings group, no table of their own |
| `user_totp.secret` | `src/main/auth/totp.ts` (`SECRET_CONTEXT`); table from migration `0102_totp` |

The audit log never records these values. Fields named like secrets are dropped, and `*_enc` values appear only as `[sealed <8 hex of SHA-256>]` (`src/main/access/audit.ts:13-17`, `:74`). The assistant is never given NI numbers, UTRs, PAYE or Accounts Office references, or VAT numbers; they are replaced by `[withheld]` (`src/main/integrations/assistant/redact.ts`).

### 9.5 The vault (`src/main/references/vault.ts`)

| Property | Value |
|---|---|
| Key derivation | `scrypt(passphrase.normalize('NFKC'), salt, 32)` with `N = 2¹⁷`, `r = 8`, `p = 1` ("128 MiB of memory and about half a second"), `maxmem` 512 MiB (`:87-88`, `:138`) |
| Stored | Only a verifier: `HMAC-SHA256(key, 'aeterna-vault-verifier-v1')`, with salt and cost, one row per passphrase version in `vault_keys` |
| Secrets | Each secret sealed alone with AES-256-GCM, 12-byte IV, AAD `aeterna-vault:secret:<credentialId>:<field>:<label>`; posted authorisation codes use AAD `aeterna-vault:code:<authorisationId>`; stored as `'vault1:' + base64(iv ‖ tag ‖ ct)` (`:180-222`) |
| Unlocked state | Key in main-process memory only; wiped (`fill(0)`) after `VAULT_IDLE_MINUTES = 15` without use, on Lock, at exit, and whenever a session ends by any route (sign-out, the idle sign-out, access removed or reset, the window closing, someone else signing in on the window), through the session-end listener `onSessionEnd` in `src/main/ipc/context.ts` that `endSession` calls (P2.50a, owner request of 15 Nov 2026). The lock at a session's end is audited once, as the system's (`vault.lock`), and forgets a passphrase sheet waiting to be printed; an unlock whose session ends while the passphrase is being checked is refused and keeps the vault locked |
| Brute-force pause | 5 wrong passphrases → unlocking paused for 30 s (`MAX_FAILURES`, `PAUSE_MS`, `:89-90`) |
| Passphrase | 12 to 200 characters (`src/shared/domain/reference-types.ts:382-383`); the passphrase sheet can be printed once, within 30 minutes (`SHEET_WINDOW_MINUTES`) |
| Government sign-ins | Off by default; partner switch; stored only while the client's written permission is on record; withdrawing deletes them at once |
| Loss | A lost passphrase cannot be recovered. A copy of the database and key file is not enough, by design. |

### 9.6 Backup encryption (`src/main/backup/crypto.ts`, `file.ts`)

- **File.** Magic `AETBAK03`, a 4-byte header length and a JSON header. The header is readable without the key (date, version, counts, key fingerprint) and authenticated with an HMAC under a key derived from the database key, so a changed header is refused once the key is given. The header also holds `auditHead`, the audit chain's head (`app_meta.audit_head`, `{ id, hash }`, or null) read from the copied database at the moment of the backup, which anchors the chain outside the database file (OD-12, P2.47); restore refuses a database whose head doesn't match it (P2.47a). Backups made before P2.47 have no `auditHead` and restore without that check. Then the database file (already encrypted) and an encrypted document index.
- **Keys.** `HKDF-SHA256(database key)` with salt `'aeterna-crm/backup'` and infos `backup-header-v3` and `backup-document-names-v3`. Each encrypted stream uses a fresh 16-byte salt and info `backup-content-v3`.
- **Documents.** Streamed in 1 MiB AES-256-GCM chunks. The nonce is the chunk number. The chunk number, purpose and last-chunk flag are authenticated, so a chunk moved, removed, added or cut off is refused. Documents are stored once each under an HMAC-derived name that reveals nothing of their content.
- **Retention.** The newest 14 automatic backups are kept (`KEEP_AUTOMATIC_BACKUPS`, `src/shared/contracts/backup.ts:27`).
- **The list of backups through a restore (P4.22a).** The database a restore swaps in is the snapshot a backup takes before its own row in `backups` is written, so on its own it lists only the backups made before that one; until P4.22a, Settings → Backups then showed *None yet* and *0* after a restore, the backup just restored could be restored again only with *Restore from a file*, automatic backups the list no longer had were never pruned, and the backup due was made at once. Once the restored database opens with its key, `applyPendingRestore()` carries the list over from the database it replaced, its safety copy (`carryBackupList`, `src/main/backup/restore.ts`): every row of the list as it was, the backup restored and any made after it among them, is written over the restored database's row for the same file or added (keeping its id where that is free), with its note, its latest test and who made and tested it, so *Last backup*, the next automatic backup, the pruning of automatic backups beyond the newest 14 and the last-backup warnings carry on from the list as it was. A person is kept as who made or tested a backup only when the restored database has that same person (the same id, added at the same moment); otherwise the name is left empty, as after a restore of another installation's database. Rows only the restored database has (a backup deleted after its snapshot was taken, or, on a new PC, the other installation's backups) are left as they were, and the carry writes no audit entry (the restore's own, `backup.restore`, is written when it is prepared). The list is carried over rather than rebuilt from the backup folder's files because a file records neither who made the backup nor its note or test, and a folder that isn't there at that start (a drive unplugged) would lose its backups from the list; a row is carried whether or not its file is there, and one whose file is missing shows as missing, as it did before the restore. Backup files in this PC's folders that the list doesn't have are still added by the daily check (`adoptStrayBackups`, `src/main/backup/service.ts`), without a name for who made them. A safety copy the list can't be read from (a damaged database being replaced) never stops the restore: the start-up notice says, as a warning, that the list shows only the backups made before the one restored until the daily check adds those in the folder made with this key. Held by `tests/main/backup/startup-and-system.test.ts` (of four backups, the second is restored: all four are listed afterwards as they were, the earliest with the test it was given after the second was made; P4.22b adds a swap an earlier start was cut off in, finished with the list carried, and a restore of another installation's database, after which this PC's own backup is still listed under its own key with its note and made by nobody) and by `e2e/flows/backup-restore.mjs` (the backup restored still listed, by the partner). Whether a backup made with another key counts for *Last backup*, the next automatic backup, the last-backup warnings and the newest 14 kept is OD-129, open; until then every listed backup counts, whatever its key.
- **What a job cut off part-way leaves, and what clears it (P2.47b; pass 203, F20).** Quit closes the database without waiting for a backup, a test or a restore still running, and a crash does the same; the database is safe, and these leftovers are cleared. *The working folder* (`backup-work` in the data folder): a backup copies the database there as `snapshot-<pid>-<ms>.db` and a test as `test-<pid>-<ms>.db`, each removed in its own `finally`; `removeWorkLeftovers(workDir)` (`src/main/backup/create.ts`) removes files with exactly those names, with or without `-wal`, `-shm` or `-journal`, and nothing else, never throwing (a file still locked on Windows is left for next time). `makeBackup()` calls it before its snapshot and `testBackup()` before extracting, both inside `exclusive()` (`src/main/backup/service.ts`), so no running job's copy is touched. *The staging folder* (`restore-staging`): the request (`restore-pending.json`) is written last, so a restore cut off before it leaves a staged database no request names; at each start, with no request, `applyPendingRestore()` removes `restore-staging/aeterna.db` and its `-wal`, `-shm` and `-journal` and leaves everything else there (documents a restore couldn't place stay, as its notice says). *The documents folder*: a document being stored is written under a working name, `.<name>.<12 lowercase hex>.partial` (`src/main/records/comms/documents.ts`, `workingName`); a backup lists no file with that name, so one cut off is never backed up as a document. Backup folders' own `.partial` files are cleared as before (`removeLeftovers`, `src/main/backup/store.ts`).

### 9.7 Audit hash chain (`src/main/access/audit.ts`)

- `recordChange()` runs inside the caller's transaction. `hash = SHA-256(prev_hash ‖ '\n' ‖ canonicalEntry(row))`. The genesis value is `SHA-256('aeterna-crm audit log v1')` (`:46`, `:113-132`).
- The newest id and hash are kept in `app_meta` under `audit_head`, in the same transaction (`:82`), so removals from the end and additions after it are also detected.
- Triggers `audit_log_append_only_update` and `audit_log_append_only_delete` raise `ABORT` (`0001_core.ts:284-287`).
- `verifyAuditChain()` names the first broken entry; the audit-log check calls it (`src/main/records/aml/audit-log.ts:239`).

**GAP-TRD-15.** The chain is an unkeyed SHA-256. Anyone who can open the database, which means anyone with read access to the data folder (the key file is beside it), can drop the triggers, edit rows and recompute every hash and `audit_head`. The chain then still verifies. **Target:** key the chain with an HMAC whose key is not stored beside the database (for example derived from the vault passphrase or an OS-protected secret), or anchor the head externally: print or export the head hash with each backup and recovery sheet, and compare it on restore.

### 9.8 Electron hardening

| Control | Current setting | Source | Status |
|---|---|---|---|
| `contextIsolation` | `true` | `src/main/app/window.ts:125` | current |
| `sandbox` | `true` | `:126` | current |
| `nodeIntegration` / `nodeIntegrationInWorker` | `false` / `false` | `:127-128` | current |
| `webSecurity` / `allowRunningInsecureContent` | `true` / `false` | `:129-130` | current |
| `webviewTag` | `false`; every `webContents` also blocks `will-attach-webview` | `:131`; `src/main/index.ts:193` | current |
| `navigateOnDragDrop` | `false` | `:132` | current |
| `devTools` | only when unpackaged (`!o.isPackaged`); the Reload and Toggle DevTools menu items only when unpackaged | `:134`; `src/main/release/menu-template.ts:80` | current |
| New windows | `setWindowOpenHandler` → `deny`; an allow-listed URL is opened in the OS instead | `window.ts:141-144`; `index.ts:194` | current |
| Navigation | `will-navigate` allowed only to the app page (`isUrlOfAppPage`: exactly the built `index.html` with any `#route` or `?query`); other `webContents` refuse all navigation; `will-redirect` likewise | `window.ts:57-74`, `:145-152`; `index.ts:195-197` | current |
| Permission requests | Every request and check denied except `clipboard-sanitized-write` | `index.ts:159-161` | current |
| IPC sender | Top frame of the app page only | §5.3 step 0 | current |
| Crashed page | Reloaded at most 3 times a minute, then a static error page | `window.ts:85-93`, `:155-176` | current |
| Other windows | Print window: `javascript: false`, sandboxed, no devtools (`backup/platform.ts:66`). Start-up error window: sandboxed, no devtools (`startup/error-window.ts:57`). Unlock window: same preload, sandboxed, `contextIsolation` (`backup/unlock-window.ts:21-40`). Generated HTML pages carry `default-src 'none'; style-src 'unsafe-inline'` (`error-window.ts:24`, `recovery-sheet.ts:65`, `vault-sheet.ts:52`, `practice-report.ts:143`). | | current |
| TLS certificate errors | No `certificate-error` handler and no `setCertificateVerifyProc`, so Chromium's default (reject) applies to `net.fetch` (Microsoft 365, Resend and Companies House's REST calls and stream); Node's `https` is left only for reaching an HTTPS proxy for SMTP's tunnel (§10.6), with Node's default verification; SMTP sets `tls.minVersion: 'TLSv1.2'` (`transports.ts:210`), with its TLS end to end with the mail server even through a proxy's tunnel (§10.6) | grep of `src/main` | current |
| Patched Electron | 42.11.18: `npm audit` lists no Electron advisory (P1.6a; P1.6 had moved 41.2.1, with its open advisories on context isolation and `contextBridge`, to 41.10.7); out of Electron's support window, kept at 42 by OD-99 | §2.1, §2.7 | current, GAP-TRD-01 (closed) |

**Content-Security-Policy** (meta tag, `src/renderer/index.html:5-8`), shipped as:

```
default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline';
img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self';
media-src 'self' blob:; object-src 'none'; base-uri 'none'; form-action 'none';
frame-src 'none'; worker-src 'self' blob:
```

There is no CSP response header: the page is loaded from `file://`, so there are no headers, and no `onHeadersReceived` hook exists. In development only, `script-src` gains `'unsafe-inline'` and `connect-src` gains `ws://localhost:* http://localhost:*` (§3.4).

**GAP-TRD-11 (accepted risk, OD-15, owner, 14 November 2026).** `style-src 'unsafe-inline'` stays in production. Reason: React and `framer-motion` write inline `style` attributes (positions, sizes, animated values) at run time, and a `file://` page can neither send a header nor take a nonce for them; removing it would mean moving every inline style out. The risk is small: inline styles cannot run script, and `script-src 'self'` stays locked down (no `'unsafe-inline'`, no `'unsafe-eval'`), as do `object-src 'none'`, `base-uri 'none'` and `form-action 'none'`. Revisit if the page moves to a custom protocol that can send a CSP header (GAP-TRD-12).

### 9.9 Fuses and asar integrity

Set in `electron-builder.yml` (`electronFuses`) and read back from the pass 19 packaged binary (`node scripts/release/fuses.mjs "release/win-unpacked/AETERNA CRM.exe"`, 28 Oct 2026):

| Fuse | Configured | In the packaged exe | Status |
|---|---|---|---|
| `runAsNode` | `false` | false | current |
| `enableNodeOptionsEnvironmentVariable` | `false` | false | current |
| `enableNodeCliInspectArguments` | `false` | false | current |
| `enableEmbeddedAsarIntegrityValidation` | `true` | true | current (Windows and macOS; Linux has no such check, `docs/RELEASING.md` §7) |
| `onlyLoadAppFromAsar` | `true` | true | current |
| `enableCookieEncryption` | `false` (the app keeps no cookies) | false | current |
| `resetAdHocDarwinSignature` | `true` (macOS only) | n/a | current |
| `loadBrowserProcessSpecificV8Snapshot` | not set | false | current (default) |
| `grantFileProtocolExtraPrivileges` | `false` (since P2.44; the renderer is served from `aeterna://app/`, P2.41) | false (read back from a `npm run dist:win:linux` build on 14 Nov 2026; `scripts/release/fuses.mjs` fails a binary where it is on) | current |
| A ninth fuse byte, unnamed in `scripts/release/fuses.mjs` (printed as `fuse8`) | not set | true | **unverified**: the script's `FUSE_NAMES` lists eight names, so what this fuse controls is not established here |

- `asar: true`. `asarUnpack` covers `**/*.{node,dll,dylib,so}` and the whole `better-sqlite3-multiple-ciphers` package.
- `scripts/release/asar-tamper-check.mjs` proves an edited `app.asar` refuses to start (run by the Windows CI job and by hand, `docs/RELEASING.md` §3). It tells whether a copy's own code ran by the start-up probe (§6.1), never by a data folder (P1.19b):
  - a build whose main bundle doesn't hold the probe is refused before it is started (`holdsProbe()`), since it would start up in the PC's own data folder;
  - the build is copied to a temporary folder, and both launches are of that copy, so the edited byte is the only difference between them;
  - the copy, untouched, is started with `--aeterna-startup-probe=<token>` and Chromium's profile in a temporary folder (`--user-data-dir`), and must answer with its token's line and do nothing else (the control);
  - one byte of `out/main/index.js` in the copy's `app.asar` is changed and the copy is started the same way. On Windows and macOS it passes only if it gave no answer and ended by itself, as a refused app does; Electron's own message (`ASAR Integrity Violation`, or `Integrity check failed for asar archive` when the archive's index is what changed) is quoted when it is there, and its absence is said. A copy that answers fails. So does a launch that proves nothing: one that had to be stopped for saying nothing, one that ended with the probe's own exit code (0 or 2) though no answer was read, and one that could not be started. On Linux, which has no integrity check, the edited copy answers and the result is reported as not applicable;
  - a copy that begins start-up instead of answering (a `step n/9 …: started` line) is stopped as soon as that line is read, and fails the check on every platform. This is a last resort, not a guarantee: it races the app's own progress to step 2. The probe, and the refusal of a build without one, are what keep the check away from a data folder.

  `tests/main/release/packaging.test.ts` runs the control, and the whole check, against a stand-in that follows the app's own rules for a packaged copy (`answerStartupProbe()`, and `resolveDataRoot()` with `packaged: true`) and fails if a data folder is opened. On a packaged Linux folder (`npx electron-builder --linux --dir`, 16 Nov 2026) the control passed in about a second with no display, with the home and configuration folders pointed at an empty folder that was still empty afterwards. The refusal itself has not been run on Windows or macOS: the Windows job has never run (GAP-TRD-22) and the macOS job is off.
- **`onlyLoadAppFromAsar` also marks an installed copy (P2.50b).** Because the fuse makes the app load `resources/app.asar`, an app path ending in `app.asar` is how `installedCopy(app)` tells an installed copy whose program file was renamed `electron.exe` (which turns `app.isPackaged` false) from a run from source (§9.13). **Left open, accepted:** a copy unpacked from `app.asar` into a folder and run with a stock Electron has a folder as its app path, so it counts as run from source and trusts the development key, as any edited copy run that way would. That takes no less than writing the fuses back on the installed binary (one `@electron/fuses` command, §9.17 F3), so the rule adds no easier way in; it closes the rename, which needed no tool at all.

**GAP-TRD-12.** The app is served from `file://` (`win.loadFile`, `window.ts:188`), and the `grantFileProtocolExtraPrivileges` fuse is left on (turned off by P2.44). **Target:** serve the renderer from a privileged custom scheme (`protocol.handle`), turn that fuse off, and send the CSP as a response header (which also serves GAP-TRD-11).

### 9.10 Web-centric standards mapped honestly

| Web standard | Here | Status |
|---|---|---|
| CORS | **None, and none applies.** The page's own reach is limited by CSP `connect-src 'self'` (no network from the renderer). All network calls are made by the main process. | current |
| Origin check on API calls | `isTrustedSender` (top frame of the exact app page) before every IPC call | current |
| API surface | One bridge, `window.aeterna`; 279 typed channels; preload refuses anything else | current |
| Row-Level Security | **None (SQLite).** `policy.ts` in the main process (§8.7) | current |
| Session cookies or JWT | **None.** Session bound to `webContents.id` in main memory (§8.3); no token in the renderer | current |
| Rate limiting | Lockout per account; invite attempts per window; vault pause; Companies House client-side limiter | current |
| Outbound link policy | `isAllowedExternalUrl()` (§9.11) | current |
| Egress firewall | **None at run time.** Hosts are hard-coded per integration (§10); one register, `src/main/app/egress.ts`, lists them, and a test fails on a call or host it doesn't list (§10.1, P2.7) | register current; proxy rule current (OD-16, §10.6; P2.8 to P2.8b) |

### 9.11 External-link allow-list (`src/main/app/external-links.ts`)

`isAllowedExternalUrl(raw)` returns true only for:

- `mailto:` (any);
- `https:` URLs with no username, password or port, whose host is `wa.me`, or is `gov.uk`, `ollama.com`, `bitopi.co.uk` or `login.microsoftonline.com` or a subdomain of one of them (`ALLOWED_HOSTS`, `:7`; `:17-22`).

It gates `shell.openExternal` for the main window (`window.ts:99-105`). The comms platform narrows it further: `openExternal` accepts only `mailto:` and `https://wa.me/`, and `openBrowser` only `https://login.microsoftonline.com/` (`src/main/records/comms/platform.ts:37`, `:55-64`). HMRC's platform narrows it the same way: `HmrcPlatform.openBrowser` opens only HMRC's two authorise URLs and HMRC's own payment page, the `redirectURL` Initiate payment 1.0 returns: exactly the host `tax.gov.uk`, under `/payments/start/` with something after it, the same in the sandbox and production (HMRC's Initiate payment API page and OpenAPI file 1.0.3, last updated 7 October 2026, read 9 November 2026). No suffix or wildcard match, HTTPS only, no credentials, port (not even `:443`) or fragment, no `.` or `..` segments or encoded separators or dots, and `isAllowedExternalUrl` must pass too (`src/main/integrations/hmrc/platform.ts`, `mayOpenInBrowser` and `PAYMENT_PAGE`, P8.2, P8.47a).

### 9.12 Offline spelling checker (`src/main/release/spellcheck.ts`)

`build/dictionaries/en-GB-10-1.bdic` ships as `resources/dictionaries` (`electron-builder.yml` `extraResources`) and is copied into the profile's `Dictionaries` folder. `setSpellCheckerDictionaryDownloadURL('http://127.0.0.1:9/dictionaries/')` points Chromium's downloader at the local discard port (`:27`, `:124`), and `setSpellCheckerLanguages(['en-GB'])` is called only when the bundled dictionary was installed and Chromium lists `en-GB`; otherwise the language list is left empty (`:129-131`). `installDictionary()` opens the bundled file once and measures and reads it through that handle, so what is copied is what was measured, and writes the copy with `writeFileAtomic` (beside the target, then renamed over it); a copy of the same size is left alone (P1.15b). macOS uses its own checker. `electronLanguages: [en-GB, en-US]` drops Chromium's other locales.

### 9.13 Licence signature (`src/main/licence/`; summary, full policy in PRD §6)

- **Signature.** Ed25519 on Node's crypto (`ed25519.ts`). A key is the payload (format v2: 19 fixed bytes plus the firm name) followed by a 64-byte signature over `'AETERNA-CRM/licence/v2\0' ‖ payload`, in Crockford base32 (`format.ts:1-30`).
- **The HMRC block (OD-32 (a), C7.1a; P8.1a's design pass).** The vendor's production HMRC client secret travels with a licence key as a companion *HMRC block*; the key format stays at version 2, so issued keys, the key box and the key lengths are unchanged. The block (version 1) names the licence's signing-key id and serial, a generation (1–65535) and an issue date, and holds the secret sealed with AES-256-GCM under a key made with HKDF-SHA256 from the licence key's bytes, the 22-byte header bound in as associated data; it is signed with the same vendor key over `'AETERNA-CRM/hmrc-secret/v1\0' ‖ block` and written in grouped Crockford base32 (`format.ts`, *The HMRC block*; issued by `issueHmrcSecret` in `tools/licence-generator/issue.ts`). It opens only with the licence key it names and only under a trusted signing key. Rotation is by licence update: the vendor raises the generation each time the secret is changed at the Developer Hub; a higher generation replaces the stored secret, the same generation (a renewal re-delivering it bound to the new key) leaves it, a lower one is stale and refused (`hmrcSecretChange`). The app stores the opened secret sealed again with field-crypto in the HMRC settings (`production_client_secret_enc`). **Risk, recorded:** the app must open the secret to use it, so anyone holding a licensed copy and its key can recover it; the seal keeps it out of emails, backups and the database file, not from a determined licence holder (HMRC: a desktop secret "may be discoverable", KB §B3). On a leak the vendor rotates it at the Developer Hub and issues every firm a block of the next generation; OD-32 (b), a vendor service holding the secret, replaces this before more than about 10 firms are live. *Current:* `npm run licence -- hmrc-secret --serial N --generation G` (`tools/licence-generator/commands.ts`, P8.1c) issues a block for a licence in the register, asking for the secret without echoing it (or reading `HMRC_PRODUCTION_SECRET`), refuses a withdrawn licence or a generation lower than one already issued to the firm, records only the licence and generation in the register (a `hmrc-secret` line, never the secret), and prints the block under the licence key; `verify` names a block's licence and generation. *Current (P8.1d):* `enterLicenceSecret` in `src/main/integrations/hmrc/settings.ts` takes a partner's block in: it opens it with `openHmrcBlock` against the licence key that applies now and the trusted signing keys (`trustedKeysFor`: the development key only in a copy run from source), and by `hmrcSecretChange` replaces the sealed `production_client_secret_enc` and its generation (`production_secret_generation`), leaves it for the same generation (or puts it back when none that opens is saved), or refuses a stale, foreign or forged block with a plain sentence; a stale block stays refused after the secret is cleared. The change is audited as `hmrc.licence_secret` with the secret only as a fingerprint, and nothing returned carries the secret or the block. A typed production secret is taken in a development build only (it clears the generation, so any block replaces it); the sandbox's is typed in any build. *Current (P8.1e):* the licence service gives the key that applies now out in one place only: `LicenceService.activeKeyText()` (`src/main/licence/service.ts`) returns the canonical text of the key `activeKey()` chooses (the one `activeKeyHash` hashes for Gov-Vendor-License-IDs; the newest covering today, on the trial the next to start), or null on the trial before any key is entered, and `currentLicenceKey()` (`src/main/licence/gate.ts`) passes it to its one caller, main's HMRC settings (`enterLicenceSecret`, through the `hmrcConnection.enterLicenceSecret` handler, P8.1f). It is never sent to the renderer, logged or audited; everything else names the key by `currentLicenceHash()`. *Current (P8.1f, P8.16d):* the channel `hmrcConnection.enterLicenceSecret` (handler in `src/main/ipc/hmrc.ts`, re-authentication required) calls `enterLicenceSecret` with `currentLicenceKey()`, and the block's box is in `HmrcSettingsView` (`src/renderer/src/screens/hmrc/settings/HmrcSettingsView.tsx`, through `useHmrcSettings.ts`).
- **Trusted keys.** `TRUSTED_KEYS = { 0: 'ROXwuGuMM11822uu5DUkAHPhJ5jqHUsM_NpiBmSwQ-8' }`; `REVOKED` is empty (`public-keys.ts:19-24`). The development key (id 15) is trusted **only in a copy run from source** and is filtered out of the published set (`boot.ts:73-78`; `dev-key.ts`).
- **Installed or run from source (P2.50b; pass 203, F1).** `installedCopy(app)` (`src/main/app/runtime.ts`) decides it, and the licence start-up passes its answer as `packaged` (`src/main/licence/startup.ts`), so it sets the trusted keys, `development` and whether the licence copies stay inside an `AETERNA_DATA_DIR` folder (`isolatedRun`, `boot.ts:54-56`). **The rule:** a copy is installed when `app.isPackaged` is true, or when the last part of `app.getAppPath()` is `app.asar` (any case, either separator, a trailing separator ignored); otherwise it runs from source. `app.isPackaged` alone is not enough: Electron 42 sets it from the program file's name only (anything but `electron`/`electron.exe`), and a per-user install's `AETERNA CRM.exe` can be renamed `electron.exe` without an administrator (reproduced on 16 Nov 2026 with a scratch copy of 42.11.18: the same binary and `app.asar` read `isPackaged` false as `electron` and true as `aeterna-crm`, with `getAppPath()` …`/resources/app.asar` both times). The `onlyLoadAppFromAsar` fuse (§9.9) makes an installed copy load `resources/app.asar`, which a rename doesn't change; a run from source, the smoke run's `electron .` included (`e2e/smoke.mjs`), has the project folder as its app path. `tests/main/app/installed-copy.test.ts` holds the rule: a renamed copy at `C:\Users\a\AppData\Local\Programs\aeterna-crm\resources\app.asar` or `/Applications/AETERNA CRM.app/Contents/Resources/app.asar` trusts no key 15 and is not an isolated run; the project folder still trusts key 15. The main process's other reads use the same rule (P2.50c): `src/main/index.ts` computes `installedCopy(app)` once and passes it as the data folder's `packaged` (the sync-folder guard and `resolveDataRoot`, so `AETERNA_DATA_DIR` and its Chromium profile are ignored), the log echo, the runtime info's `packaged` (read by `ipc/auth.ts`, `ipc/hmrc.ts` and `ipc/integrations.ts`), the `ELECTRON_RENDERER_URL` guard, the spelling dictionary's source, the menu (no Reload or Toggle DevTools) and the main window's `isPackaged` (no developer tools); the unlock window (`src/main/backup/unlock-window.ts`) asks `installedCopy(app)` for its developer tools. The import's scripted workbook (`AETERNA_IMPORT_WORKBOOK`, `src/main/import/platform.ts`) is honoured only when `installedCopy(app)` is false (P2.50d), and a source scan in `tests/main/app/installed-copy.test.ts` fails naming any file under `src/` other than `src/main/app/runtime.ts` that contains `app.isPackaged`. The case left open is in §9.9.
- **Vendor's private key.** Sealed in a file with scrypt (N = 2¹⁷, r = 8, p = 1) and AES-256-GCM, header bound as AAD (`tools/licence-generator/vault.ts`). Kept offline by the owner (`CLAUDE.md`).
- **Issue register.** Hash-chained JSONL (`tools/licence-generator/register.ts`).
- **Licence state.** Kept in four places (data folder, database, beside the data folder, and on Windows `HKCU\Software\Bitopi\AETERNA CRM`), each HMAC-sealed to this PC's machine identifier (`store.ts:1-22`; `machine.ts`). The machine identifier is readable by any local user, so the seal is a deterrent, not a secret. It is current by design. What this leaves open (re-sealing, a new machine identity, MachineGuid binding) is listed in `01_PRD.md` §6.4, the 'Accepted residual risks' row.
- **Doc drift.** The header comment of `public-keys.ts:10-14` still says there is no key "until the vendor runs init". GAP-TRD-27.

### 9.14 Telemetry, crash reports and logs

| Item | Current | Source |
|---|---|---|
| Telemetry or analytics SDK | **None.** No analytics package in `package.json`; no `autoUpdater` or `electron-updater`; `publish: null` | `package.json`, `electron-builder.yml` |
| Crash dumps | `crashReporter.start({ uploadToServer: false, compress: true })`, dumps to `crash-reports/dumps` | `src/main/system/crash-reports.ts:98-99` |
| Crash reports | One JSON per uncaught error, unhandled rejection or page crash, a second in the same millisecond numbered `_2`, `_3` and so on, never written over the first (P4.9b); newest 50 kept; readable by managers and partners in the app | `crash-reports.ts:1-25`, `:58-62`; `src/main/ipc/system.ts:196-198` |
| Logs | Plain text, `logs/startup.log` and `logs/app.log`; each rotated to `<name>.1` past 5 MB by the one `rotateLog` (P4.9a), a move that fails noted in the log and never stopping start-up (P4.9a, P4.9c); "never log a key, a password, a token or a client's secrets" (convention, held by P4.9's test) | `src/main/app/logger.ts:1-3`, `:21`, `:53-85`; `src/main/startup/steps.ts:35-47` |
| Retention | See *Retention* below | `logger.ts:53-55`; `crash-reports.ts:28`, `:46-48`; `src/shared/contracts/system.ts:99-101` |

**GAP-TRD-18 (the leak test and the retention closed by P4.9; `startup.log`'s rotation by P4.9a).** Logs and crash reports are unencrypted in the data folder (in this PC's own folder for a network root, P6.5a). They hold error stacks and messages (`describe()` serialises `detail`, `logger.ts:23-30`), so nothing may put a secret in either. `tests/main/log-leak.test.ts` holds that: in a data folder on disk, the real file logger writes `logs/app.log`, the real start-up runner `logs/startup.log` and the real watcher of the main process `crash-reports/`, while, through the real registry, people sign in (a wrong password, a temporary one, an invitation, the second factor), sealed values (an NI number, a Companies House code) are revealed, the vault is set up, its sheet printed, unlocked and a login shown, a backup is made and the recovery sheet printed, start-up opens the database with the recovery sheet after another practice's is refused, a licence key is entered, HMRC is connected and tested with the practice's secret and tokens and the licence's HMRC block entered, and the Companies House key is tested and used by the daily check. Each also fails: a damaged password hash, a damaged sealed secret, a printer that stops, a backup folder that can't be written, a start-up that can't open the database, HMRC answering with a server error or unreachable, Companies House refusing the key or unreachable. Every error the app logs is then written as a crash report too, as if nothing had caught it. The test fails if any of its made-up secrets (each password, the database key as hex and as the sheet's groups, another practice's key, the vault passphrases as typed and as drawn on the sheet, the stored login, the sealed values, the second factor's secret, the invitation code, the licence key, HMRC's client secrets, tokens and block, the Companies House key), as typed, bare, in either case, JSON-escaped, URL-encoded or in base64, or anything shaped like an NI number, reaches `logs/` or `crash-reports/`. Not driven: Microsoft 365's tokens, Resend's key and the assistant, which take their own stand-ins. Encrypting the logs stays out of scope while they hold no secret.

**Retention.** Nothing in `logs/` or `crash-reports/` leaves the PC: nothing uploads them, and support reads them only when someone sends them.

| File | Kept | Source |
|---|---|---|
| `logs/app.log` | When the app opens it at over 5 MB it is renamed `app.log.1`, replacing the one before: the current file and at most one earlier (about 5 MB plus one run's lines). A move that fails never stops start-up (P4.9c), as for `startup.log`: the app appends to the old file, and the first line it writes is a warning that the move failed and why. Held by `tests/main/startup-log.test.ts` | `logger.ts:21`, `:53-85`; `src/main/index.ts:261` |
| `logs/startup.log` | Rotated as `app.log` is, by the same `rotateLog` (P4.9a): when a start attaches it at over 5 MB, before that start's lines, it is renamed `startup.log.1`, replacing the one before, and the start's lines go to a fresh file; at or under 5 MB the start appends to it. A move that fails never stops start-up: that start appends to the old file and says in it why the move failed. Held by `tests/main/startup-log.test.ts` | `src/main/startup/steps.ts:35-47`; `logger.ts:53-55` |
| `crash-reports/crash-*.json` | The newest 50 (`KEEP`); each report's detail cut to 20,000 characters, a page's to 8 KB, and at most 20 page reports a minute | `crash-reports.ts:28`, `:46-48`; `system.ts:99-101` |
| `crash-reports/dumps/` | Crashpad's minidumps, no limit (accepted, F10 in §9.17) | `crash-reports.ts:98-99` |

### 9.15 Secrets and the repository

`.gitignore` excludes `*.db`, `*.db-wal`, `*.db-shm`, `*.db-journal`, `database-key.json`, `.aeterna-licensing`, `/release/`, `out/`, `dist/`, `coverage/`, `test-results/` and `*.log`. It lists none of the other kinds the scan refuses by name (the workbooks and other spreadsheets, CSV exports, `.sqlite` files, `.env` files, key and certificate files, PDFs, backups), so such a file in the working tree shows in `git status` as waiting to be added, and only the scan stands in the way (the audit of 7 Dec 2026, pass 336; P1.3f lists them). The development signing key in `tools/licence-generator/dev/` is committed on purpose (`docs/ARCHITECTURE.md`, Git). Since P1.3 (`037f1ed`) a pre-commit hook, `.githooks/pre-commit`, runs `npm run precommit` (`package.json:21`): the secret scan (`scripts/secret-scan.mjs`) over the staged files as staged, then typecheck and lint. Since P4.2 (`0850353`) it then runs the tests related to the staged source files (`.ts`, `.tsx`, `.mts`, `.mjs`, `.js` and `.jsx`, the gate's extensions) with `npm run precommit:tests` (`package.json:22`: `vitest related --run --passWithNoTests` under `scripts/electron-node.mjs`); a failing test refuses the commit, and a commit with no source file staged runs none. Before the tests the hook drops git's own variables for the commit (`git rev-parse --local-env-vars`), so that a test which runs git in a folder of its own (`tests/repo`) cannot write to this repository's index; like typecheck and lint, the tests read the working tree, not the index. `prepare` (`package.json:34`), which `npm install` and `npm ci` run, points git's `core.hooksPath` at `.githooks`. The scan refuses `database-key.json`, any path with a `.aeterna-licensing` folder in it, a `.xlsx` or `.xlsm` file (the master workbook), any `.pdf` (since P1.3a, `ccbc36b`: the app saves both sheets as PDFs, whose words are font glyph codes the scan cannot read), a `.json` file holding a sealed or private licence signing key other than the development key, and any file holding the warning printed on the recovery and vault sheets, apart from the two templates that draw them. Since P1.3b it also refuses, by name: the other spreadsheets a client list is saved in (`.xls`, `.ods`, and Apple's `.numbers`, a file or a package folder), a `.csv` export, a database and its journals (`.db`, `.db-wal`, `.db-shm`, `.db-journal`, `.sqlite`, `.sqlite3`), a `.env` or `.env.*` file, and a key or certificate file (`.pem`, `.key`, `.p12`, `.pfx`; the Windows code-signing certificate is a `.pfx`); and, by what a file holds: a PEM private key block of any kind (`-----BEGIN … PRIVATE KEY-----`, PGP's `PRIVATE KEY BLOCK` too), an Ed25519 private key in base64 (the DER header every PKCS #8 Ed25519 key starts with, `MC4CAQAw…`, built from its bytes in the script) anywhere but `tools/licence-generator/dev/`, and a GitHub token (`ghp_`, `gho_`, `ghu_`, `ghs_` or `ghr_` and 36 letters or digits, or `github_pat_` and 22 more). Nothing tracked was excepted when P1.3b landed: `git ls-files` listed none of those kinds, no `.env.example` and no certificate fixture (the SMTP tests make their certificate and key at run time, `tests/main/comms/test-cert.ts`). Since P1.3c it also refuses the app's own copies of client data: by name, in any case, an AETERNA CRM backup (a name ending `.aeterna`, `BACKUP_EXTENSION` in `src/main/backup/store.ts:20`, or `.aeterna.partial`, the file a backup is written to before it is renamed), the whole practice database, encrypted, under a name that carries the practice's; and, by what a file holds, a saved import report (the line under its heading, which the scan joins at run time from its two sentences as it joins the sheet warning), apart from the two generators that print it, `src/main/import/core/report.ts` and its recovered copy under `recovered-from-claude-chat/early-bundles/crm-import/`: its heading names the workbook file and its body quotes client rows (`report.ts:172`, `:202`, `:209`). (`reasonToRefuse()`, `scripts/secret-scan.mjs:73-109`.) With `--all` it checks every tracked file, and the `checks` job runs it so (P1.4, `.github/workflows/build.yml:98`; `:89` until P1.4a), since P1.4a only when started by hand (OD-131; P1.16m files the scan with `--all` for the *Full check*). `tests/repo/secret-scan.test.ts` (P4.1, `55965f5`; P1.3b) runs the scan as a command in a temporary repository on a made-up file of each kind it refuses, checking the reason it gives, and on the files it must let through (the development key at its own path, a key in its folder, a public key, a certificate, a token's prefix alone, the report's two generators, a document naming `.aeterna`, the report's heading alone), both on staged files and with `--all`; it builds its made-up keys and tokens at run time, so it passes its own scan, and it runs `--all` on this repository. **Gaps:** the scan knows a spreadsheet, an export, a database or a backup only by its name, and a key, a token or an import report only by its text, so one renamed, zipped or encrypted passes, as does an import report whose dry-run line was edited out; it does not yet know Excel's binary and template workbooks (`.xlsb`, `.xltx`, `.xltm`), a `.tsv` export, SQLite's `.db3`, `.sqlite-wal` and `.sqlite-shm`, or a KeePass, PuTTY or Java key store (`.kdbx`, `.ppk`, `.jks`, `.keystore`), which pass (pass 336; P1.3d); a backup folder's `documents` files (each encrypted, named by its hash, `store.ts:23`) pass though the backup beside them is refused; `prepare` ignores a failed `git config`, so outside a git checkout, or with `--ignore-scripts`, the hook is not installed and nothing says so; a checkout of a branch without `.githooks/` runs no hook (git looks only there once `core.hooksPath` is set), and `git commit --no-verify` skips it (GAP-TRD-20). Static analysis is Semgrep CE (1.186.0, pinned), run over the tracked code by `npm run semgrep` (P1.16i) and in the *Full check*, `npm run gate -- --full` (P1.16l), before every merge (§12.8; OD-124, changed by the owner on 6 Dec 2026); CodeQL's workflow is removed (P1.15f, 7 Dec 2026). Until P1.15f this read: "CodeQL has run since P1.15 (`.github/workflows/codeql.yml`) but has passed only once, in push run 47699519278 on `e541a92` while the repository was public for a short while on the evening of 6 Dec 2026 (pass 331): code scanning is not enabled on this private repository (§12.6, GAP-TRD-21 item 6; OD-124 (b), A18; corrected after the final audit of Phase 4, 6 Dec 2026, where this said CodeQL runs)."

### 9.16 Accepted main-process behaviours (OD-17, P2.50)

Three behaviours were reviewed and are accepted as they are. Each states why and where the acceptance ends. The Ollama endpoint is not among them: under OD-17 (b) its responder is verified before anything but its version (`GET /api/version`, which carries no practice data) is sent (GAP-TRD-19, closed by P3.21a and P3.21b, §10.4).

| Behaviour | Where | Accepted because | Limit |
|---|---|---|---|
| A cancelled print is recognised by matching `/cancel/i` against Electron's failure reason (R-18) | `src/main/backup/platform.ts:125-127` (`printHtml`) | Electron gives no code for a cancelled print, only a reason string. A cancel read as a failure only shows the person a plain "couldn't be printed" message with the option to save a PDF; the sheet can be printed again. | If Electron adds a typed cancel reason, use it. |
| The vault's idle lock is applied lazily, on the next touch of the vault (R-18) | `src/main/references/vault.ts:157-172` (`idleMs`, `lockNow`, the check at `:172`) | The key is zeroed and the vault refuses to open once the idle time has passed, whether or not anything has touched it; what comes late is only the audit entry `vault.lock`, which is recorded on the next touch and says the vault locked itself after the idle minutes. `locksAt` (`:266`) tells the screen when it locks. | The audit entry may be late, never missing, and no vault data is readable after the idle time. A timer-driven lock is a new task if the owner wants the entry on time. |
| The AML list scores every client the person may see in JavaScript before filtering and paging (D-09) | `src/main/records/aml/checks.ts:293-375` (`clientRows`) | The scope is applied in SQL (`clientScopeSql`), the checks come in batches (not one query per client), and the list is for one practice's clients. | Revisit if a practice passes about 20,000 clients (the cap the other lists use), or the list takes over a second on the reference data. The other list services are handled by the plan's list tasks (R-05). |

### 9.17 Residual risks accepted after pass 203

The security audit of 15 Nov 2026 (pass 203) was re-checked finding by finding in pass 214: a reader confirmed each from the code, and a skeptic tried to refute it. These were confirmed as described but accepted, each for the reason given. The fixes that were kept are P1.12a, P2.46b, P2.47b, P2.48a to P2.48c and P2.50b to P2.50e in `06_Plan.md`; backup retention is the owner's decision OD-115.

- **F3, the database module's JavaScript outside the archive.** electron-builder unpacks the whole `better-sqlite3-multiple-ciphers` package (the `asarUnpack` line and its smart unpack), so its `lib/*.js` loads from `app.asar.unpacked`, which asar integrity does not check. Accepted because whoever can write the install folder can also turn the fuses off (`EnableEmbeddedAsarIntegrityValidation`, `OnlyLoadAppFromAsar`) with one `@electron/fuses` command, verified on a copy of 42.11.18, and Windows checks no signature at launch, so the fuses (§9.9) only deter the install folder's owner. Narrowing the unpack would change how the native module loads (medium break risk, an Installer pass). Limit: a per-machine install's folder is not writable by standard users.
- **F4, `reg.exe` by bare name** (`src/main/licence/store.ts:199`, `src/main/integrations/hmrc/platform.ts:193`, `src/main/app/sync-folders.ts:242`). Windows looks in the working folder (the install folder, for the shortcut) before PATH. Accepted because planting a file there needs the same write access as F3, which already allows more.
- **F10, crash dumps.** Crashpad minidumps go to `crash-reports/dumps` with no limit. Accepted because a minidump holds thread stacks and small regions around the registers, not the heap where the keys live, so a key in one needs a native crash at a matching moment; memory read from outside is already listed as unprotected (07 §53), and P4.9 covers `crash-reports/`.
- **F13, no workbook size limit** (`src/main/import/core/xlsx.ts:26-30`). Accepted because only a partner can choose the file, from the main-process dialog, and the worst a crafted file can do is run the main process out of memory, with nothing written before a previewed commit.
- **F14, the assistant's task tool and local endpoint.** Accepted as designed: the Ollama host is fixed at 127.0.0.1 (`src/main/integrations/assistant/ollama.ts`, `OLLAMA_HOME`), the program answering there is verified as Ollama before anything but its version (`GET /api/version`, which carries no practice data) is sent (GAP-TRD-19, closed; §10.4), and `create_task` runs as the signed-in person with client access checked and audited, at most three calls a turn.
- **F15, the backup list's document names** (`src/main/backup/restore.ts:160`, `:296`). Accepted because the list is sealed under a key derived from the database key, and a document reached outside the folder must still decrypt and match the hash its writer gave, so nothing of the practice's is read.
- **F16, no absolute session lifetime** (`src/main/auth/sessions.ts:106-153`). Accepted because the session id never leaves the main process, is bound to one window, and ends at most 240 idle minutes after the last real input, at the window's close and at restart; the second factor's real age is what HMRC is told.
- **F17, a second-factor step reserved after the hash** (`totp.ts:216-220`, `service.ts:301-305`). Accepted because it needs two password-change calls from the same window at once, which the sender check, the disabled button and mutations that never retry rule out.
- **F18, lockout without back-off.** A lapsed self-lifting lock clears the failures, so the only partner gets five tries each 15 minutes. Accepted because only someone at that Windows session's sign-in screen can guess, every try is recorded and shown on the partner's Security overview, passwords are at least 10 characters and checked against a common-password list, and a growing lock could shut the only partner out.

### 9.18 The practice's data closed after the last sign-out (07 §53, P9.32)

Three seconds after the last session ends, with a person on record and nothing holding the database, the closing controller (`src/main/app/auto-close.ts`, built by `src/main/startup/auto-close.ts`) takes a copy of the signed-out answers, stops every job but the theme listener, checkpoints the WAL (`TRUNCATE`), closes the connection and forgets what it held in memory: the field keys, the backup keys, the windows' session bindings, HMRC's access tokens, the Microsoft 365 access token and the opened copies of documents. One whole encrypted `aeterna.db` is left in the data folder, with no `-wal` or `-shm` beside it. The sign-in screen is answered from the copy; a sign-in (or a wrong password) opens the file again through `reopenDatabase`, which refuses a file that has changed while closed. While closed the automatic backup still runs: the file is opened for it when it is due, at most once an hour, and closed again (07 §53.9).

- **Closed is not locked.** The key file is still beside the database and still opens it for this Windows account, so closing protects against a copy taken of a half-written file and limits what the app holds in memory while nobody is signed in; it does not protect against someone who can read the account's `%APPDATA%` (§9.1, PRD §9). Locking, where a person's password brings the key, is stage 2 (07 §53.16).
- **An unforeseen touch** of the closed handle opens the file for it, logs a warning ("…opened with nobody signed in, for …") naming the caller, and closes again three seconds on. The smoke run fails on such a line.
- **Standing down.** A closing step that fails before the close leaves the data open, with the jobs running, for the rest of that run, and the log says why.
- **The way back.** A file named `keep-open` in the data folder, read once at start-up, puts the app on the earlier path exactly: the raw connection, no gate, the jobs at step 9 (`ADMIN-GUIDE.md`).
- **Closed at an I/O error (P9.54, 07 §55.2, §62 row 8).** `createDatabaseGate({ onIoError })` (`src/main/db/gate.ts`) watches what passes through its handle: its methods, the statements it prepares (with their iterators) and the transaction functions it makes. The first error whose code is `SQLITE_CANTOPEN` or in the `SQLITE_IOERR` family (`isIoError`) detaches the connection and closes it without a checkpoint, then calls `onIoError` once; the error still reaches its caller, and from then on every touch throws `DatabaseClosedError`, the opener is never asked and nothing can be attached. A constraint error, `SQLITE_BUSY` or `SQLITE_FULL` closes nothing, and `backup()`'s promise isn't watched (its errors can be the destination's). Without `onIoError` nothing is watched. Only a network folder's gate is given one (P9.54a): `guardNetworkFolder` (`src/main/app/lease-gate.ts`) wires it to the lease gate's `connectionLost`, which closes the data once as a lost lease does (Part E's controller told nothing opens again, the jobs stopped, the windows' sessions dropped), logs the error and shows "The connection to the practice's folder on *NAS* was lost. Nothing more was saved. Close AETERNA CRM and start it again once the folder is back.", *NAS* the server of the data root's UNC path as step 3 passes it (`shareLostMessage`; "the practice's shared folder" for a mapped drive or `AETERNA_ROOT_KIND`). Every later call that needs the database answers `unavailable` with those words; whichever comes first, a lost lease or the I/O error, closes the data, and the other changes nothing.
- **A network folder let go at the last sign-out (P9.55, 07 §58.2 item 6, §56.4, §58.4; behind `networkFolders`).** The controller takes two optional steps, `afterClose` and `beforeOpen`, which `networkFolderSteps` (`src/main/app/auto-close.ts`) makes from the strict lease; the builder passes them for a network folder's strict lease (P9.55a) and start-up hands it the lease (P9.55b). Last in the closing turn, once the jobs have stopped and the checkpoint has run, the newest audit entry is recorded as accepted (P9.53); once the connection has closed, `data-lease.lock` and `data-lease.json` are let go, each only while still this PC's. Before an opening the strict lease is taken again without the in-use window (no stale lock, no take-over), which waits for the read-back, so a call that needs the data waits for the opening through the gate's `ready` and any other such call waits for the same one. A lock another PC holds refuses it with `unavailable` and "The practice's data is open on *PC-NAME* (*Jane*) since *09:12*. You can sign in here once it has been signed out there.", the data staying closed and nothing written; a folder that can't be reached is refused in its own words. The reopened file is checked against this PC's record (P9.53, older data refused in 07 §58.3's words, the folder let go again) instead of against the file closed, which another PC may have written to; its newest migration must still match. Once it has passed, and before anything of the session is written, this PC starts a stretch of the audit log of its own unless the newest is already one of its own (07 §58.3): the builder runs `startNetworkStretchAgain()` (`src/main/access/audit-key.ts`, P9.55c) after the steps' check, with the audit key file step 3 read (P9.55d); a failure there refuses the opening as `other`, the folder let go again. While another PC holds the folder the backup check skips, with a line in the log and no desktop notice, and looks again an hour on. An unforeseen touch is refused rather than opened, since it can't wait for the folder. Without the steps the controller is as above.

---

## 10. Third-party integrations and network egress

### 10.1 Egress register (every outbound destination in `src/main`)

The same list is in code, `EGRESS` in `src/main/app/egress.ts` (P2.7): one entry a row, with its schemes, hosts, ports and the modules that make the call or name the host. `tests/main/egress.test.ts` keeps the two in step (each entry's `destination` is this table's Destination cell, its hosts the ones the cell names), and reads `src/main` and `src/shared` with TypeScript's parser: it fails on a network call (`net.fetch`, `fetch(`, `https.request` or anything else from Node's `http`, `https`, `net`, `tls`, `dgram` or `dns`, nodemailer, `shell.openExternal`, an uploading crash reporter, …) in a module no entry names, and on a URL or bare host written into the code that no entry lists for that module, scheme and port (a URL handed to `resolveProxy`, SMTP's question to Chromium about the PC's proxy, is not a destination, §10.6). A new destination is added to both before the code that calls it. HMRC's three rows (P8.20), and its payment page's (P8.47b), were added this way, before the modules they name are written; the test allows a named module that doesn't exist yet, and holds it to its destination once it does.

| Destination | Protocol | Module | When | Credentials and storage | Timeout | Uses OS proxy? |
|---|---|---|---|---|---|---|
| `https://api.company-information.service.gov.uk` | HTTPS GET, `net.fetch` (Chromium's network stack; no HTTP cache, no redirect followed) | `integrations/companies-house/client.ts:19`, `http.ts` | Search and lookup; daily check (if a key is saved) | REST API key as HTTP Basic username (`client.ts:359`); sealed `companies_house.api_key` | 15 s, the reply's body included (`client.ts:348`) | Yes (`net.fetch`, P2.8) |
| `https://stream.companieshouse.gov.uk` | Long-lived HTTPS GET, newline-delimited JSON, `net.fetch` (Chromium's network stack; the body read as it arrives; no HTTP cache, no redirect followed) | `integrations/companies-house/stream.ts:17` | Only if streaming is switched on | Separate stream key, Basic; sealed `companies_house.stream_key` | Treated as dead after 120 s silent (`SILENT_MS`, `:20`) | Yes (`net.fetch`, P2.8b) |
| `http://127.0.0.1:11434` | HTTP, Node `http.request` (loopback) | `integrations/assistant/ollama.ts` (`OLLAMA_HOME`); the responder check's `/api/version` request, `integrations/assistant/verify.ts` (§10.4); another port for a stand-in, unpackaged only (`ipc/integrations.ts`, `standIns()`) | Assistant status, model list, pull, generate, and the check of the program answering | None | `/api/version` 2.5 s (the check's, 3 s), `/api/tags` 5 s, `/api/generate` 90 s | n/a |
| `https://login.microsoftonline.com/<tenant>/oauth2/v2.0/{authorize,token}` | Browser (authorize); `net.fetch` POST (token) | `email/microsoft.ts:88`, `:119-132`, `:158-164` | Microsoft 365 sign-in and token refresh | Public client, no secret; refresh token sealed `settings.email.m365RefreshToken_enc`; access token in memory only | Sign-in 5 min overall (`:262`); token call 30 s (`REQUEST_TIMEOUT_MS`, `:48`) | Yes (`net.fetch`) |
| `https://graph.microsoft.com/v1.0/me`, `/v1.0/me/sendMail` | `net.fetch` | `email/microsoft.ts:179-184`, `:301-341` | Sign-in check; sending | Bearer access token | 30 s per request | Yes |
| `https://api.resend.com/emails` | `net.fetch` POST | `email/transports.ts:233-268` | Sending, if Resend is chosen | API key, Bearer; sealed `settings.email.resendApiKey_enc` | 30 s per request | Yes |
| Firm's SMTP host:port | SMTP with STARTTLS (`requireTLS`) or implicit TLS; TLS ≥ 1.2; through an HTTP `CONNECT` tunnel when the PC's proxy settings name a proxy | `email/transports.ts:163-229` (nodemailer; the way out in `smtpRoute`) | Sending, if SMTP is chosen | Username, and password sealed `settings.email.smtpPassword_enc` | proxy's tunnel 15 s, connection 15 s, greeting 15 s, socket 30 s | Yes (Chromium's `resolveProxy`, then the proxy's `CONNECT`, P2.8a) |
| `http://localhost:<random>`, served on `127.0.0.1` and `[::1]` (**inbound**, loopback) | One-off HTTP server for the OAuth redirect | `email/microsoft.ts:245-260` | During a Microsoft 365 sign-in only | `state` checked; only `GET /` | closes at the end of sign-in | n/a |
| `https://test-api.service.hmrc.gov.uk` (sandbox), `https://api.service.hmrc.gov.uk` (production) | HTTPS, `net.fetch` through `HmrcPlatform` (Chromium's network stack); `Accept: application/vnd.hmrc.<version>+json`; TLS 1.2+, no certificate pinning | `integrations/hmrc/config.ts` (base URLs, P8.1; *Current*), `integrations/hmrc/platform.ts` (the calls, P8.2; *Current*), through `http/client.ts` (`HmrcClient`, P8.11) and `oauth/authorize.ts` (`postToTokenEndpoint`) | Token exchange and refresh, client credentials, and every HMRC API call of Phase 8; sandbox and production are separate profiles (07 §26.1); §10.7 | OAuth 2.0: client secret sealed in the HMRC settings group (`*_enc`, P8.1); refresh token sealed per connection (`hmrc_connections.refresh_token_enc`, P8.5, P8.6); access tokens in memory only | 30 s per attempt, the reply included (`CALL_TIMEOUT_MS`, `http/client.ts`; `TOKEN_TIMEOUT_MS`, `oauth/authorize.ts`) | Yes (`net.fetch`, OD-16) |
| `https://test-www.tax.service.gov.uk/oauth/authorize` (sandbox), `https://www.tax.service.gov.uk/oauth/authorize` (production) | Handed to the OS (the system browser); HMRC's sign-in pages are never automated | `integrations/hmrc/config.ts` (P8.1), `integrations/hmrc/platform.ts` (`HmrcPlatform.openBrowser`, which opens only these two URLs and a checked payment redirect, P8.2) | Connecting to HMRC with the agent services account | PKCE S256 and `state`; the client secret is never sent to `/authorize` | n/a | n/a |
| `https://tax.gov.uk/payments/start/` (sandbox and production) | Handed to the OS (the system browser) | `integrations/hmrc/platform.ts` (`mayOpenInBrowser`, `PAYMENT_PAGE`, P8.47a; registered by P8.47b) | **Pay now**: the `redirectURL` an Initiate payment 1.0 journey returns (HMRC's OpenAPI file 1.0.3 names this one page for both environments; read 9 November 2026). Exactly the host `tax.gov.uk`, no subdomains | None; the page address is never stored | n/a | n/a |
| `http://localhost:8095/hmrc-callback` (ports 8095–8099), served on `127.0.0.1` and `[::1]` (**inbound**, loopback) | One-shot HTTP listener for HMRC's OAuth redirect; 8096–8099 tried in order only if the owner registers them with HMRC (A3) | `integrations/hmrc/config.ts` (the redirect URI, P8.1), `integrations/hmrc/oauth/loopback.ts` (`openHmrcLoopback`, P8.3; PKCE S256 and `state` in `oauth/pkce.ts`) | During an HMRC sign-in only | `state` checked in constant time; only `GET /hmrc-callback`; `error=access_denied` handled; a port is busy when another program holds `127.0.0.1` or `::1` | closes at the first answer that settles the sign-in, or after 10 minutes | n/a |
| `mailto:` / `https://wa.me/<number>?text=…` | Handed to the OS (`shell.openExternal`) | `records/comms/platform.ts:55-59`, `whatsapp.ts`; the link built in `shared/domain/comms.ts:457`; allowed by `app/external-links.ts` (§9.11) | Mail-app and WhatsApp messages | None | n/a | n/a |
| `http://127.0.0.1:9/dictionaries/` | Chromium's dictionary download, pointed at the discard port | `release/spellcheck.ts:27` | Never succeeds, by design | — | — | — |
| `https://gov.uk`, `https://ollama.com`, `https://bitopi.co.uk` and their subdomains | Handed to the OS (the browser), through the allow-list (§9.11) | `app/external-links.ts:7`, `app/window.ts:99-105`; the download page `shared/product.ts:17` | A link the person follows (HMRC and Companies House pages, the assistant's installer); Help → Download page (`release/menu-template.ts:92`) | None | n/a | n/a |

The app makes no other outbound calls. Ollama itself downloads models from its own registry when the app asks it to pull (`/api/pull`, `ollama.ts:173-174`); that traffic is Ollama's, not the app's.

**Not a destination: the bank-holiday list (P8.41a).** The filing grace of a VAT return (07 §27.4) counts working days with England and Wales bank holidays skipped. The list is GOV.UK's `england-and-wales` division of `https://www.gov.uk/bank-holidays.json`, copied into `src/shared/domain/bank-holidays.ts` (`isEnglandWalesBankHoliday`, `BANK_HOLIDAYS_LISTED_UNTIL`) and refreshed by hand at each release (`docs/RELEASING.md` §1); the app never fetches it, so it has no row above. `src/main/integrations/hmrc/vat-return.ts` takes it as an input: `filingGraceEnds`, `submissionBlock` and `VatReturnDeps.isBankHoliday` default to `isEnglandWalesBankHoliday`, and a caller may pass its own. For a date past the list only weekends are skipped; a grace that then ends a day early never sends a return twice, because HMRC's `DUPLICATE_SUBMISSION` is read as filed (P8.41).

### 10.2 Companies House REST

- Endpoints used: `/search/companies` (`items_per_page` ≤ 100), `/company/{n}`, `/company/{n}/officers`, `/company/{n}/persons-with-significant-control`, `/company/{n}/filing-history` (`client.ts:381-425`).
- **Rate limit.** `RateLimiter(max = 600, windowMs = 5 min)`, a fixed window refilled every five minutes (`client.ts:34-61`); over the limit, it throws `CompaniesHouseError(…, 429)` without calling (`:356`). The daily check paces requests at 1.1 s (`PACE_MS`, `companies-house/service.ts`), and gives up a run after 5 consecutive unreachable failures (`GIVE_UP_AFTER`).
- **Errors.** Status 401 means the key was refused, 404 not found, 429 too many requests; `null` means unreachable or timed out.
- **Storage.** Keys are entered in Settings → Companies House by managers or partners. They are stored sealed in `settings` (group `companiesHouse`, keys `api_key_enc` and `stream_key_enc`); only the last 4 characters are shown (`settings.ts`). A key sealed under another database key (a restore from another PC) reads as "no key".
- **Read-only state.** Nothing is written while the licence is read-only; the stream's saved place stays put (`service.ts:18-20`).

### 10.3 Companies House Streaming

- Endpoints: `/companies`, `/filings`, `/officers`, `/persons-with-significant-control`, `/charges`, `/insolvency-cases` (the defaults, `DEFAULT_STREAMS`), plus `/disqualified-officers`, `/company-exemptions` and `/persons-with-significant-control-statements` (`CH_STREAM_ENDPOINTS`, `src/shared/contracts/integrations.ts:23-49`).
- Resumes from the saved `?timepoint=` (`stream.ts:249`). On HTTP 416 (further back than Companies House keeps) it starts again from now.
- Reconnects with backoff: starting at 5 s, growing ×1.5, ×2 or ×4 by cause, capped at 60 s or 120 s (`stream.ts:207`, `:258-316`). Statuses 401, 403 and 429 are handled separately (`:263-274`).
- Only events about the practice's clients are kept (`watch.ts`).

### 10.4 Ollama (local assistant)

- Always `127.0.0.1:11434`, never `localhost`, because on Windows `localhost` can resolve to IPv6, where Ollama doesn't listen (`ollama.ts:12-14`).
- Default model `llama3.1:8b` (`DEFAULT_MODEL`, `src/shared/contracts/integrations.ts:496`).
- At most 20,000 characters of practice data per question (`MAX_CONTEXT`, `ollama.ts:25`), redacted (§9.4).
- Model choice and download are for managers and partners.
- Each request goes out on Node's default agent, which keeps a connection open between requests. Whether the assistant asks again when Ollama resets a kept connection is OD-128, open; until then it doesn't.

- The program answering is verified before anything but its version (`GET /api/version`, which carries no practice data) is sent, so before any practice context, as OD-17 asks (`verifyResponder()` in `ollama.ts`, `verifyOllama()` in `src/main/integrations/assistant/verify.ts`). The main process finds the one process listening on 127.0.0.1 at the port (Windows: PowerShell from `System32`, `Get-NetTCPConnection -LocalAddress 127.0.0.1 -LocalPort <port> -State Listen` for the owning process, then `Get-Process` for its program's path; Mac: `/usr/sbin/lsof -nP -iTCP@127.0.0.1:<port> -sTCP:LISTEN -Fp`, then `/bin/ps -o comm=`; Linux: `lsof`, then the process's `/proc/<pid>/exe` link). It passes only when that program, resolved through links, is one of `ollamaPlaces()` (on a Mac, anywhere inside `Ollama.app`) and `/api/version` answers with a JSON `version` string. Each command runs with `execFile` and fixed arguments, never a shell string, within 3 seconds; every failure is `{ ok: false, reason }`. The verified process id is kept, so a new process on the port is checked again. `listModels` (whose list Settings → Assistant waits for; P4.25c), `generate` and `pullModel` (P4.25d) first ask `/api/version`, as `ollamaStatus` does (it carries no practice data): when nothing answers, Ollama isn't running, and each says so at once (`OLLAMA_MISSING`) without starting the check, which on Windows starts PowerShell (0.7 to 3.7 seconds on GitHub's Windows machine). Anything that answers is checked before it is asked for models, an answer or a download, and a download cancelled before the version answers or before the check finishes asks for nothing more. `generate`, `listModels` and `pullModel` refuse until it passes and send nothing more, and the status is `not_verified`, whose next step names the reason ("Another program is answering on the assistant's address; quit it and start Ollama."). The stand-in port override (`setOllamaAddress`) is let through unchecked only in an unpackaged build, where alone it is honoured (`standIns()` in `src/main/ipc/integrations.ts`).

**GAP-TRD-19 (closed by P3.21a and P3.21b, OD-17 (b), decided by the owner on 23 Nov 2026).** The loopback endpoint is plain HTTP with no authentication, so any local process listening on 127.0.0.1:11434 would have received the redacted practice context. P2.50 had accepted that risk; the owner chose (b), to verify the responder, which the bullet above describes. *Limit:* the endpoint stays loopback only (never `localhost`, never another host), and the context cap and redaction stay (§9.4). The check proves which program is listening, not that the program is unmodified: a process that can replace Ollama's program file, or read the unlocked app's memory, is outside it. Anything that would send context to a non-loopback address, or remove the redaction or the check, needs a new owner decision.

### 10.5 Email methods (`src/main/email/service.ts`)

| Method | Behaviour | Status |
|---|---|---|
| `mail_app` (default) | Builds a `mailto:` link for the PC's own mail app; recorded as "opened in the mail app" | current |
| `smtp` | nodemailer; `secure` for `tls`, `requireTLS` for `starttls`; `tls.minVersion: 'TLSv1.2'`; `disableFileAccess` and `disableUrlAccess` true (no attachments from paths or URLs); plain-text body; the way the PC's proxy settings say, directly or through the proxy's tunnel (§10.6) | current |
| `microsoft365` | OAuth 2.0 authorisation code with **PKCE S256** in the system browser (`prompt=select_account`, `response_mode=query`); scopes **`offline_access https://graph.microsoft.com/User.Read https://graph.microsoft.com/Mail.Send`** (`microsoft.ts:89`). The practice registers a public client with redirect URI `http://localhost` and delegated `Mail.Send`, `User.Read`; tenant ID or domain and client ID are entered in Settings → Email (`:7-11`). `state` is 16 random bytes; the verifier is 32. Sending is `POST /v1.0/me/sendMail` with `saveToSentItems: true`. A 401 refreshes the token once; 429, 503 and 504 are retried twice, honouring `Retry-After` up to 10 s. | current |
| `resend` | `POST /emails` with an `Idempotency-Key` reused across retries; 429 retried twice | current |

Every send to a client is recorded in the client's conversation (`sending`, then `sent` or `not sent`) and in the audit log. Staff send only to their own clients (`service.ts:18-21`).

**GAP-TRD-14 (closed by P2.6).** Every Microsoft token, Graph and Resend call goes through `callWithTimeout` (`microsoft.ts:67`), which gives it an `AbortSignal` that aborts it after 30 s (`REQUEST_TIMEOUT_MS`), reading of the reply included; a Graph send that Microsoft has accepted (200 or 202) doesn't wait for the reply's body. A call that times out, or can't connect, becomes a plain sentence ("Microsoft 365 didn’t answer in time. Check the internet connection and try again.", as Companies House says), which the sign-in and the test email return as `unavailable` and a client's email records as not sent; a send that timed out says it isn't known whether the email went, and to check Sent Items (Microsoft 365) or Resend's Emails page before sending again. What the network said is kept as the error's `cause`, for the log.

### 10.6 How egress is enforced

**Current.**

- The renderer cannot reach the network (CSP `connect-src 'self'`; no Node).
- Every outbound call is in the main process, with its host hard-coded in one module, except SMTP, whose host is validated against a hostname or IPv4 pattern (`service.ts:61`).
- Stand-in hosts for Companies House and Ollama are honoured only when unpackaged and only on loopback (`src/main/ipc/integrations.ts:132-140`).

**The proxy rule (OD-16, P2.8).** Every outbound call takes the way this PC's proxy settings say, and none goes round them:

- **HTTPS goes through Chromium's network stack**, Electron's `net.fetch` on the default session, which applies the settings itself: the system proxy, a PAC script or automatic detection (WPAD), and the bypass list. The app sets no proxy of its own (no `session.setProxy`, no `--proxy-server` or `--no-proxy-server` switch), and no HTTPS call is made with Node's `http`, `https`, `net` or `tls`, which would go round the settings. *Current* for Companies House's REST calls (`companies-house/http.ts`, P2.8; `tests/main/integrations/client.test.ts` holds it), the Companies House stream (`fetchConnect`, `companies-house/stream.ts`, P2.8b; `tests/main/integrations/stream.test.ts`), Microsoft 365 and Resend (the comms platform's `fetch`, `records/comms/platform.ts`). *Current* for HMRC's transport too: `HmrcPlatform.request` (`integrations/hmrc/platform.ts`, P8.2) sends only to HMRC's two API hosts, with `net.fetch`, no HTTP cache and no redirect followed; `tests/main/integrations/hmrc/platform.test.ts` holds it.
- **SMTP**, which Chromium can't carry, asks Chromium which proxy the settings give for the mail server (`session.defaultSession.resolveProxy`, the answer `net.fetch` itself would use) and takes its entries in order: `DIRECT` connects directly; `PROXY` or `HTTPS` opens an HTTP `CONNECT` tunnel to the server, the next entry tried only when that proxy can't be reached; a SOCKS entry, which it can't use, is passed over the same way. A tunnel the proxy refuses, or no entry left, means the email isn't sent, with a sentence saying why, never a direct connection the settings don't list. *Current* (`smtpRoute`, `email/transports.ts`, P2.8a; `tests/main/comms/email.test.ts` holds it with a stand-in proxy and mail server). The egress test reads a URL handed to `resolveProxy` as this question to Chromium, not as a destination (§10.1).
- **Loopback** is never proxied: Ollama on `127.0.0.1` and the Microsoft 365 sign-in's redirect (§10.1). Links handed to the operating system go the browser's way.
- A proxy that asks for a sign-in the PC doesn't give on its own gets no prompt from the app (it has no `login` handler), so the call ends as unreachable and says so.

The proxy is the PC's, not a destination of the app's: the register (§10.1) lists where each call goes, and each reaches it through whatever proxy the settings name.

**GAP-TRD-13.** *The register: closed by P2.7.* `src/main/app/egress.ts` lists every destination, host and port, and `tests/main/egress.test.ts` fails on a network call or hard-coded URL or host it doesn't list (§10.1). The clients don't read it at run time yet; `egressFor(url)` is there for those that will. *The proxy: closed by P2.8 to P2.8b.* Every outbound call follows the rule above: Companies House's REST calls (P2.8) and stream (P2.8b), Microsoft 365 and Resend over `net.fetch`, and SMTP through the proxy Chromium names (P2.8a).

---

**Owner decision OD-16 (2 Nov 2026, `06_Plan.md`):** every outbound call follows the operating system's proxy, Companies House and HMRC included (P2.8).

### 10.7 The HMRC transport (Phase 8)

**Current**, as at the HMRC branches merged before this document was brought in line (P8.104; the design is `docs/07_Onboarding_Corrections.md` §25.3 and §26, decisions OD-32, OD-39 and OD-44). Everything is in `src/main/integrations/hmrc/`, owned by the integrations domain; paths below are relative to it. Nothing here calls HMRC except through `HmrcPlatform` (`platform.ts`), so every test runs against fakes and HMRC's published examples, never the network.

#### 10.7.1 Egress and environments

- **Hosts.** Sandbox and production are two profiles (`config.ts`, `profileFor`): each has its API host (tokens and every API call), its authorise page, its token URL, its redirect URIs and its scopes. The three HMRC rows of §10.1, the payment page's row and the loopback's are the whole of HMRC's egress; `tests/main/egress.test.ts` holds them.
- **Transport.** `HmrcPlatform.request` sends only to the two API hosts, with `net.fetch` (Chromium's network stack, so the OS proxy, PAC and bypass list apply, OD-16), no HTTP cache and no redirect followed; TLS 1.2 or later, no certificate pinning. `HmrcPlatform.openBrowser` hands the system browser only HMRC's two authorise URLs and a checked payment redirect (exactly `tax.gov.uk`, under `/payments/start/`, P8.47a). HMRC's sign-in pages are never automated, scripted or filled in.
- **Versions.** Each API's version is pinned in `HMRC_APIS` (`config.ts`): Agent Authorisation 2.0, VAT (MTD) 1.0, Check a UK VAT number 2.0, Initiate payment 1.0, Hello World 1.0, and Income Tax's (Individual Details 2.0, Business Details 2.0, Obligations 3.0, Individual Calculations 8.0, Self Assessment Accounts 4.0, Business Income Source Summary 3.0), each sent as `Accept: application/vnd.hmrc.<version>+json` (`acceptHeader`). The test APIs (Create Test User, Test Fraud Prevention Headers, Agent Authorisation Test Support, Self Assessment Test Support) are marked `sandboxOnly` and `HmrcClient` refuses them in production (`apiAvailableIn`); they are reached only from development builds' *Sandbox tools*.
- **Scopes.** One connection asks for every scope up front (`scopesFor`): Release 1's `read:vat`, `write:vat`, the five Agent Authorisation scopes and `hello`, plus `read:self-assessment` in the sandbox, and in production only once it is subscribed (`PRODUCTION_SUBSCRIBED_TO_INCOME_TAX`, false until P8.99 and P8.1b; OD-31).
- **Environment column.** Every HMRC table carries `environment` (`sandbox`, `production`) and every query filters on the current one (07 §26.5; `05_Schema.md` §6.3, §6.8, §6.9).

#### 10.7.2 OAuth and the loopback

- **Authorise** (`oauth/authorize.ts`, `oauth/pkce.ts`). `authorizeUrl()` carries the PKCE S256 challenge, a random `state`, every scope of the profile and the registered redirect URI; it is never given the client secret. The partner re-enters their password first (`requireRecentReauth`, §8.5) and signs in with the agent services account in the system browser.
- **The loopback** (`oauth/loopback.ts`, `openHmrcLoopback`). A one-shot plain Node `http` listener on `127.0.0.1` and `[::1]` at the registered `http://localhost:8095/hmrc-callback` (`REDIRECT_URI`, `config.ts`). It answers only `GET /hmrc-callback`, checks `state` in constant time (`stateMatches`), turns `error=access_denied` into "HMRC sign-in was cancelled", and closes at the first answer that settles the sign-in or after 10 minutes (`CALLBACK_TIMEOUT_MS`, the life of HMRC's code). Ports 8096–8099 (`FALLBACK_REDIRECT_URIS`) are tried in order only once the owner has registered them with HMRC (`FALLBACK_REDIRECTS_REGISTERED`, false until A3); until then a busy 8095 gives "Port 8095 is in use by another program". The page the browser lands on says "You can close this window and return to AETERNA CRM."
- **Exchange.** `exchangeCode()` sends the code at once, with the verifier, the client id and the client secret, through `postToTokenEndpoint()`, the one way to HMRC's `/oauth/token` (a form POST through `HmrcPlatform`, 30 s, HMRC's OAuth errors turned into plain sentences). The access token lasts 4 hours; the refresh token is single-use.
- **Storage** (`connections.ts`, `settings.ts`). The refresh token is sealed with field crypto in `hmrc_connections.refresh_token_enc` (context `hmrc_connections.refresh_token`, §9.4) with the ARN, the granted scopes, the grant's start and its end 18 months later (`GRANT_MONTHS`), and the status (`connected`, `needs_reconnect`, `disconnected`). The access token stays in memory only. The client secret is sealed in the HMRC settings group; the renderer sees at most its last four characters, in development builds. Tokens sealed under the database key open on any PC holding the same key, which the shared data folder needs; Electron `safeStorage` is not used. Disconnecting clears `refresh_token_enc`.
- **Application-restricted calls** (`oauth/client-credentials.ts`). Check a UK VAT number, Initiate payment, Create Test User, Test Fraud Prevention Headers and Hello World `/hello/application` use a client-credentials token, kept in memory for its 4 hours less a minute (`EXPIRY_MARGIN_MS`), shared by callers at the same moment, never written down. Agent Authorisation Test Support and Hello World `/hello/world` are open.

#### 10.7.3 The token lock

HMRC's refresh token is single-use: spending it issues a new one and ends the old access token, and two refreshes at once make the second fail. `HmrcConnectionTokens` (`oauth/refresh.ts`), one per process, holds each connection's access token and refreshes it:

- **In this process**, one refresh at a time per connection: every caller shares one refresh promise.
- **Across processes and PCs** (the shared data folder), a lease on the row: `takeRefreshLease()` (`connections.ts`) sets `refresh_lease_owner` (`<hostname>:<pid>`) and `refresh_lease_started_at` in one conditional `UPDATE`, which succeeds only when no other owner holds a fresh lease; a lease older than 2 minutes (`LEASE_STALE_MS`) is a crashed refresh and may be taken over.
- **Early.** A held access token is refreshed 5 minutes before it ends (`REFRESH_MARGIN_MS`).
- **Rotation.** The new refresh token is sealed and written synchronously the moment it arrives, and the lease released in the same statement (`storeRotatedToken`), before the new access token is handed out. If that write fails, the connection is marked `needs_reconnect` and the access token is not used.
- **In progress.** HMRC's 400 "Refresh operation is already in progress", or a lease another process holds: wait 2 s (`IN_PROGRESS_WAIT_MS`), read the row again (it may hold a newer token) and try again, three times (`IN_PROGRESS_TRIES`).
- **Reconnect.** `invalid_grant`, or the 18-month grant run out, sets the connection to `needs_reconnect` (`markNeedsReconnect`); the error has kind `invalid-grant`, and the screens show *Reconnect to HMRC*, never an error dialog. Partners and managers are told (`hmrc.reconnect`, `notices.ts`).

#### 10.7.4 Fraud-prevention headers

`fph/collect.ts` has one collector per header; `fph/encode.ts` encodes them as HMRC's specification says (US-ASCII, values percent-encoded and separators not, timestamps `yyyy-MM-ddThh:mm:ss.sssZ`); `fph/headers.ts` (`buildHeaderSet`) picks the set for the call's connection method (OD-39):

| Connection method | When (`METHOD_FOR_KIND`, `http/client.ts`) | Headers (`HEADERS_BY_METHOD`) |
|---|---|---|
| `DESKTOP_APP_DIRECT` | An `interactive` call: anything a person starts (connect, refresh now, request authorisation, file, pay) | The 14 of HMRC's desktop set |
| `BATCH_PROCESS_DIRECT` | A `batch` call: the background sync | The 11 of the batch set (no Multi-Factor, Screens or Window-Size) |

- **Device id.** A UUID made once per device and kept outside the data folder (`deviceIdPath`, `platform.ts`): Windows `%ProgramData%\Bitopi\AETERNA CRM\device-id`, readable by every Windows user of the PC; elsewhere a hidden file in the user's home. Not the database's `install_id`, which moves with backups and the shared folder.
- **Collected immediately before each request:** the local IPs and their timestamp and the MAC addresses (every interface except Node's `internal` ones and the all-zero MAC), the screens and window size, the time zone, the user agent (OS, maker and model), `Gov-Client-User-IDs` (`os=<OS user>&aeterna-crm=<CRM user id>`), `Gov-Vendor-License-IDs` (`aeterna-crm=<currentLicenceHash()>`), `Gov-Vendor-Product-Name` (`PRODUCT_NAME`) and `Gov-Vendor-Version` (the app's version, never Electron's or Node's). `Gov-Client-Multi-Factor` is sent only for a person's call in a session signed in with the optional second factor (`type=TOTP`, the time the code was checked and a hash of the factor's reference; OD-33 (b), P8.95e).
- **A value is never made up.** A fact that can't be read, a collector that throws, or a value that isn't US-ASCII comes back as a reason. In the **sandbox** the header is left out and the call goes ahead. In **production** it may be left out (or sent empty) only when it is on the list HMRC has agreed in writing (`HMRC_AGREED_OMISSIONS`, empty until A4 f answers); any other omission blocks the call: a write is refused with "A security detail HMRC requires could not be read on this PC" (`HEADERS_BLOCKED_MESSAGE`), and a read stops the run (`headers-blocked`). Every omission, agreed or not, goes in the API log's `omitted_headers` and in Settings → HMRC → *Diagnostics*, which in the sandbox also calls the Test Fraud Prevention Headers API (`apis/test-fph.ts`).

#### 10.7.5 The limiter and the retry policy

**The limiter** (`http/limiter.ts`, `HmrcRateLimiter`, one per process). HMRC allows 3 requests a second per application, shared by every installation of the product (07 §26.7), so each installation paces itself well under it: about 1 request a second sustained; bursts of at most 3, only for a person's own (`interactive`) call; the background sync (`batch`) never bursts; never more than 3 calls in any one second; a person's call goes ahead of queued background calls. Unlike the Companies House limiter, which refuses (§10.2), it makes the caller wait for a token; the caller's `AbortSignal` takes it out of the queue, and after a 429 the client may pause every caller (`pauseFor`). The sync adds its own pace of 1.1 s between calls (`PACE_MS`) and a budget of 600 calls a look (`LOOK_MAX_CALLS`, `sync/service.ts`). The limiter paces this process only; the shared limit is a known limitation (07 §26.7; OD-32 (b) before more than about 10 firms are live).

**`HmrcClient`** (`http/client.ts`) is the one pipeline for every API call: limiter → token (memory, or a refresh under the lock) → fraud headers for the connection method → `Accept` for the API → a 30 s `AbortSignal` (`CALL_TIMEOUT_MS`) → `HmrcPlatform.request` → map the result. Its table is the one retry policy; nothing else in the module retries an API call:

| Result | Handling |
|---|---|
| 2xx | Parsed; `Deprecation`, `Sunset`, `Link` and `Date` captured. `Deprecation` or `Sunset` tells partners once per API version (`notifyDeprecation`, `notices.ts`); a notice that can't be raised never fails the call |
| 401 | The access token is dropped, refreshed once under the lock and the call retried once. A second 401 probes the same token with Hello World `/hello/user` (`PROBE`), which names no client: a 401 there makes the connection `needs_reconnect`; a success means the problem is this client only (`client-not-reachable`), and the connection is left as it is. Trying the client's other connections is `relationships.ts`'s |
| `invalid_grant` on the refresh | `needs-reconnect`; the run stops |
| 403 `CLIENT_OR_AGENT_NOT_AUTHORISED`, `FORBIDDEN` | `not-authorised`: the client is skipped; the relationship is checked under every connection |
| 403 `RESOURCE_FORBIDDEN`, `INVALID_SCOPE` | `configuration`: the run stops and the partner is told |
| 404 `NOT_FOUND`, `MATCHING_RESOURCE_NOT_FOUND` | Not an error: the result says `nothingHeld` |
| 429 | Expected: full-jitter back-off, base 2 s, cap 120 s (`backoffMs`, `BACKOFF_BASE_MS`, `BACKOFF_CAP_MS`), up to 5 tries (`THROTTLE_TRIES`); then `throttled`, and the client stays due. More than 20 throttled calls in a look stop it until the next look (`THROTTLE_STOP`, `sync/service.ts`) |
| 500, 502, 504, a network error, the timeout | A read is retried twice with the same back-off (`SERVER_RETRIES`), then `server-error`. Five clients in a row with server errors stop the look (`ERROR_CLIENTS_STOP`) |
| 503 | `maintenance`: the run stops, to be tried again in 60 minutes (`MAINTENANCE_RETRY_MS`) |
| Any failure of a write (POST, PUT, DELETE) | Never retried. A write with no answer, or a 5xx, is `outcome-unknown` until the obligations are read again (07 §28); a VAT return is written `sending` before the POST (`vat-return.ts`) |

HMRC's error body (`{ code, message, errors[] }`) is read by `http/errors.ts` (`HmrcError`) for its code, message and paths only, so an identifier HMRC echoes back never travels with the error; the message a person sees is the plain sentence and next step from `src/shared/domain/hmrc/errors.ts`, and HMRC's own text is kept for Diagnostics only. The correlation header `X-CorrelationId` is kept for the log.

#### 10.7.6 The API log

`api-log.ts` (`writeApiLog`) writes one `hmrc_api_log` row for every HTTP attempt `HmrcClient` makes, whatever came of it (migration 1211; `05_Schema.md` §6.9.8): when, the environment, the run, the connection, the person (only for a person's own call; a batch call has none), the client, the API and its pinned version, the method, the path **template**, the status (null when no answer came), HMRC's error code and correlation id, the duration, the attempt number, the connection method, the fraud headers left out, and `Deprecation` and `Sunset`. It never holds a token, a body, a period key, a VRN or a NINO: the entry has no field for any of them, and a path template with six digits in a row is refused by the writer (`isSafePathTemplate`) and by the table's CHECK. Rows are never changed. Managers and partners read it (`hmrcApiLog.*`). It is kept 24 months (`API_LOG_RETENTION_MONTHS`, OD-44); `pruneApiLog()` deletes older rows by age, once a London day, from the notification scheduler's housekeeping (`services/scheduler.ts`, beside the 90-day notification clean-up; P8.11b closed **GAP-TRD-28**).

#### 10.7.7 What is not done yet

- **GAP-TRD-28 (low, closed for the API log by P8.11b).** `pruneApiLog()` (`api-log.ts`) now runs once a day from the notification scheduler's housekeeping. The run ledger's 400 days (07 §27.2 row 1221) still wants the same.
- The agreed omissions (`HMRC_AGREED_OMISSIONS`), the fallback redirect ports (`FALLBACK_REDIRECTS_REGISTERED`) and Income Tax's production scope (`PRODUCTION_SUBSCRIBED_TO_INCOME_TAX`) wait for HMRC and the owner (A3, A4; P8.1b, P8.99).
- A vendor relay (`DESKTOP_APP_VIA_SERVER`, five more headers) is OD-32 (b)'s, not built.

## 11. Environment variables

From `grep` of `process.env` and `env.` across `src`, `scripts`, `tools` and `e2e`:

| Variable | Read in | Purpose | Honoured by an installed app? |
|---|---|---|---|
| `AETERNA_DATA_DIR` | `src/main/app/paths.ts` (`dataDirOverride()`, `resolveDataRoot()`); `src/main/index.ts` (the `userData` line before step 1, and step 2); `src/main/licence/startup.ts` (`dataDirOverridden`) | Data folder override for tests and smoke runs; also moves Chromium's `userData` into it, and keeps the licence markers inside it (`isolatedRun()`, `licence/boot.ts`). | **No** since P1.19 (`1e3fcac`): in an installed copy (`installedCopy(app)`, §9.13; `app.isPackaged` before P2.50b), `resolveDataRoot()` and `dataDirOverride()` ignore it, step 2 logs `AETERNA_DATA_DIR is set but ignored: an installed copy always uses its own data folder.`, and the profile and the licence markers stay in their real places. **GAP-TRD-17**, closed. |
| `ELECTRON_RENDERER_URL` | `src/main/index.ts:227`; deleted from the child environment by `launchApp()` and `launchPackaged()` (`e2e/launch.mjs`) | electron-vite dev server URL | No (not in an installed copy: `installedCopy(app)`, §9.13) |
| `AETERNA_IMPORT_WORKBOOK` | `src/main/import/platform.ts:20` | Screenshot script: skip the file dialog | No (not in an installed copy: `installedCopy(app)`, §9.13) |
| `AETERNA_COMPANIES_HOUSE_BASE` | `src/main/ipc/integrations.ts:165` | Local stand-in Companies House (loopback only) | No (`runtimeInfo().packaged` guard) |
| `AETERNA_OLLAMA_PORT` | `src/main/ipc/integrations.ts:167` | Local stand-in Ollama port | No |
| `LOCALAPPDATA`, `ProgramFiles`, `PATH` / `Path` | `ollamaPlaces()`, `src/main/integrations/assistant/verify.ts:136-142` | Finding an installed Ollama to give next steps | Yes (read-only lookup) |
| `ELECTRON_RUN_AS_NODE` | set by `scripts/electron-node.mjs:27`; deleted from child environments by `launchApp()` and `launchPackaged()` (`e2e/launch.mjs:101`, `:164`), `scripts/release/asar-tamper-check.mjs:170` and `scripts/release/make-icons.mjs:249`, so the app they launch runs as Electron | Run Electron as Node for tests and scripts | No: the `runAsNode` fuse is off in packaged builds |
| `SMOKE_VERBOSE` | `launchApp()` and `launchPackaged()` (`e2e/launch.mjs`) | Echo main-process output during smoke and the flows | n/a (dev) |
| `AETERNA_SMOKE_EXE` | `smokeExe`, `e2e/launch.mjs:83` | The packaged program the smoke test (and a flow) starts instead of the build in `out/`, a relative path from the repository root; the `windows` job sets it to `release/win-unpacked/AETERNA CRM.exe` (P4.25, §12.3) | n/a (dev): nothing in the app reads it |
| `APPDATA`, `XDG_CONFIG_HOME` | `appDataFolder()`, `e2e/launch.mjs:113`, `:115` | With `AETERNA_SMOKE_EXE`, the OS's application-data folder, as Electron's `app.getPath('appData')` gives it on Windows and Linux (macOS: `~/Library/Application Support`), where the run puts the packaged copy's `data-location.json` (§12.3) | n/a (dev) |
| `DISPLAY`, `WAYLAND_DISPLAY` | `scripts/smoke.mjs:31`, `make-icons.mjs:251` | Decide whether to run under `xvfb-run` | n/a (dev) |
| `AETERNA_ICON_PREVIEW` | `scripts/release/make-icons.mjs:227-234` | Icon preview output | n/a (dev) |
| `LICENCE_HOME` | `tools/licence-generator/commands.ts:237` | Vendor tool's key and register folder (default `~/.aeterna-licensing`) | n/a (vendor tool) |
| `LICENCE_PASSPHRASE` | `tools/licence-generator/commands.ts:299` | Vendor tool's passphrase without a prompt | n/a (vendor tool) |
| `WIN_CSC_LINK`, `WIN_CSC_KEY_PASSWORD`, `CSC_*`, `APPLE_*` | `.github/workflows/build.yml` → electron-builder | Code signing and notarisation when the secrets exist | n/a (build) |
| `import.meta.env.DEV` | `AppShell.tsx:74`, `CommandPalette.tsx:39`, `Sidebar.tsx:47`, `SignInScreen.tsx:72` | Vite build-time flag: development-only UI (design gallery, first-user fill-in) | Compiled out (`false`) in production builds |

**GAP-TRD-17 (closed by P1.19, `1e3fcac`).** `AETERNA_DATA_DIR` was a test hook that an installed copy still obeyed: a user-level environment variable silently pointed the app at another data folder. An installed copy now ignores it and logs a warning; `tests/main/app.test.ts` holds the rule. Nothing that checks a packaged copy may rely on the variable: the release tamper check did, so after P1.19 its control run opened the default data folder and failed (found on 15 Nov 2026); it asks the start-up probe instead (P1.19a, P1.19b; §6.1, §9.9).

**One command-line switch** is read by the app's own code: `--aeterna-startup-probe=<token>` (§6.1). An installed copy honours it, by design: it makes the app answer one line and exit before step 1, and it opens no data folder and writes nothing, so it can't point the app at other data or change what the app does with its own.

---

## 12. Build, test and release toolchain

### 12.1 npm scripts (`package.json:14-35`)

| Script | Runs | In CI? |
|---|---|---|
| `dev` | `electron-vite dev` | — |
| `typecheck` | `tsc --noEmit` on the three projects, `tsconfig.node.json`, `tsconfig.web.json` and `tsconfig.scripts.json` (P4.16e, §3.1) | yes (both jobs) |
| `lint` | `eslint .` | yes |
| `test` | `node scripts/electron-node.mjs node_modules/vitest/vitest.mjs run` | yes: `checks` runs `npm test -- --coverage` on Linux and on Windows, held to the floors of §12.2 (P4.3a, P4.24, `.github/workflows/build.yml:93`); the `windows` installer job runs plain `npm test` |
| `build` | `typecheck && lint && test && electron-vite build` | Windows job runs the parts separately |
| `precommit` | `node scripts/secret-scan.mjs && npm run typecheck && npm run lint`, run by `.githooks/pre-commit` (§9.15) | not as one script: `checks` runs the scan with `--all` (P1.4), typecheck and lint |
| `precommit:tests` | `node scripts/electron-node.mjs node_modules/vitest/vitest.mjs related --run --passWithNoTests`, given the staged source files by `.githooks/pre-commit` after `precommit` (P4.2, §9.15) | no (`checks` runs the whole `npm test`) |
| `smoke` | `node scripts/smoke.mjs` → `e2e/smoke.mjs`; with `-- --flows`, then each of `e2e/flows/*.mjs` (P4.18, §12.3) | yes: after the app build, `checks` runs `npm run smoke -- --flows` on Linux, under the xvfb it installs first, and on Windows, which has a desktop (P1.14, P4.23, P4.24; `.github/workflows/build.yml:99-106`, held by `tests/main/release/packaging.test.ts:220-232`); the `windows` installer job runs `npm run smoke` against the packaged `release/win-unpacked/AETERNA CRM.exe`, with Chromium's sandbox on (P4.25; `AETERNA_SMOKE_EXE`, §12.3) |
| `budget` | `node scripts/release/bundle-budget.mjs`: the entry chunk, Home's first chunk and Home's first load of the built renderer held to their budgets (P4.28, P4.28d, §12.7) | yes: `checks` runs it as the step straight after the app build, before xvfb and the smoke test (P4.28a, `.github/workflows/build.yml:95-98`, held by `tests/tools/bundle-budget.test.ts:262-273`, P4.28f), and the Full check at a branch's merge runs it as a check of its own straight after the build (P4.28g; below); the Windows job doesn't |
| `semgrep` | `node scripts/semgrep.mjs`: Semgrep CE 1.186.0, pinned, with the registry's JavaScript and TypeScript rule packs over `src`, `scripts` and `tools` (P1.16i, OD-124, §12.8) | no: the *Full check* runs it, `npm run gate -- --full` (P1.16l); Semgrep is installed apart from the app, with pip or pipx |
| `dist:win` | `build`, `electron-builder --win --publish never`, `release:checksums` | — (CI calls electron-builder directly) |
| `dist:win:linux` | `scripts/release/build-win-on-linux.mjs` (unsigned test installer from Linux) | — |
| `dist:unpack` | `electron-vite build && electron-builder --dir --publish never` | — |
| `release:checksums` | `scripts/release/checksums.mjs release` → `SHA256SUMS.txt` | the Windows job calls the script directly, not the npm script (it first ran in run 45024906666, pass 243, §12.6) |
| `release:tamper-check` | `scripts/release/asar-tamper-check.mjs` | the Windows job calls the script directly with `release/win-unpacked` (it first ran in run 45021790450, pass 242, and failed; it first passed in run 45024906666, pass 243, §12.6) |
| `icons` | `scripts/release/make-icons.mjs` | — |
| `licence` | `tsx tools/licence-generator/cli.ts` | — |
| `postinstall` | `electron-builder install-app-deps` (rebuilds the native module for Electron's ABI) | yes (via `npm ci`) |
| `prepare` | `git config core.hooksPath .githooks`, a failure ignored, so `npm install` turns the hook on only in a git checkout (§9.15) | yes (via `npm ci`, where it only sets the runner's hooks path) |

*In CI?* says what `build.yml` runs when it runs: since P1.4a (OD-131) only when started by hand, by a push to `ci/build` or by a `v*` tag (§12.6).

Verification gates for any code change (`CLAUDE.md`): `npm run typecheck`, `npm run lint`, `npm test`, `npx electron-vite build`, and `npm run smoke` when a screen changed. Each run is a pass recorded in `docs/PASSES.md`. The pre-commit hook enforces the secret scan, typecheck and lint on each commit, then runs the tests related to the staged source files (P4.2, §9.15); nothing runs the whole suite, the build or smoke before a commit; CI ran them on every push until P1.4a (7 Dec 2026), and since then only when started by hand (OD-131, §12.6), so the Full check below is the gate; CI's first green run after `ad83b0d`'s was 41352615423 on 1 Nov 2026, and both its jobs first passed on the integration branch in run 45028269469 on 22 Nov 2026 (P1.5, pass 245; §12.6 item 1). The Full check at a branch's merge, `npm run gate -- --full`, runs the whole suite with `--coverage`, so it is held to the floors of §12.2 as `checks` is (P4.3a), then the app build and, straight after it, the bundle budget (`npm run budget`, §12.7) as a check of its own, whose failing lines are the script's own naming the chunk over its budget (P4.28g; `checksFor()` in `scripts/gate.mjs`, held by `tests/tools/gate.test.ts`). Until P4.28g only CI's `checks` job and a hand run held the budget, so a merge over it passed its Full check. Last, it runs Semgrep's scan of `src`, `scripts` and `tools` (`npm run semgrep`, §12.8) as a check of its own, whose failing lines are the script's own for each finding or gap in the scan, without the files it parsed in part (P1.16l); it needs Semgrep CE 1.186.0 and the network, and refuses without them, failing the Full check. The plain gate and the pre-commit hook don't run it.

### 12.2 Unit and integration tests

| Item | Current | Source |
|---|---|---|
| Runner | vitest 5.1.0 under Electron's Node; default environment `node`; DOM tests opt in with `// @vitest-environment jsdom`; `restoreMocks`; test and hook timeouts 20 s | `vitest.config.ts` |
| Scope | `tests/**/*.test.ts(x)`: 128 files since P1.2 added `tests/main/comms/test-cert.test.ts` (127 at `8a01ebf`); **1,500 tests passing** at pass 33 (`3b8a07a`), the full check of the merged branches; 1,491 at pass 18 (`17f12eb`), the full check before it; at pass 29 (`957c1db`) two of 1,499 failed, tied to 27 Oct 2026, until P1.2a | `docs/PASSES.md` |
| Helpers | `createTestDb()` (in-memory, every migration, partner, manager and staff seeded); `createTestIpc(db)` (real registry, `signInAs`, fails an unaudited write); `actorFor(role)` | `tests/helpers/db.ts`, `tests/helpers/ipc.ts` |
| Contract | Every channel has a handler and vice versa; flags valid; every channel named in a test (P4.7) | `tests/contract.test.ts` |
| Access matrix | Every channel classified *public*, *no client data* or *client-scoped* (public exactly when `auth: 'public'`): a public or no-client-data one by its entry in `ACCESS`, a client-scoped one by the `proveClientScoping()` fixture that proves it (an unassigned member of staff refused or left out, the assigned one, a manager and a partner served; P1.47a), the pending list that held the unproved ones (172 of 279 channels on 3 Nov 2026, P1.42; 10 after P1.47) empty since P1.47d, its baseline 0, so a client-scoped channel no fixture proves fails | `tests/main/access-matrix.test.ts`, `tests/helpers/access.ts` |
| Slots | Every route, settings section, client-file tab and setup step renders without `console.error` | `tests/renderer/slots.test.tsx` |
| Network | Integrations are tested against stand-ins (`HttpGet`, `Connect`, `FetchLike`, a local SMTP server with a throwaway certificate); no test calls a real service | `companies-house/http.ts:1-7`, `tests/main/comms/test-cert.ts` |
| Coverage | Measured with `@vitest/coverage-v8` 5.1.0 when asked (P4.3): `npm test -- --coverage` prints a summary and writes `coverage/coverage-summary.json` (`coverage/` is ignored). Every file under `src/` counts, loaded by a test or not, less `*.d.ts` and the generated schema. The whole suite on 2 Dec 2026 (279 files, 5,991 tests, on `test/coverage-floors`): statements 87.87 %, branches 80.32 %, functions 84.13 %, lines 90.41 %. The last Full check (pass 321, `b88e383`, 6 Dec 2026): 294 files; 6,273 passed, 1 skipped and 7 todo of 6,281; statements 88.04 %, branches 80.5 %, functions 84.3 %, lines 90.56 %, every floor held. Floors, the measured figures rounded down to whole percent (statements / branches / functions / lines; measured in brackets): `src/main/access` 96 / 94 / 100 / 97 (96.59 / 94.53 / 100 / 97.06), `src/main/security` 95 / 87 / 100 / 100 (95.51 / 87.50 / 100 / 100), `src/main/db` 96 / 85 / 99 / 97 (96.30 / 85.68 / 99.04 / 97.12), `src/shared/domain` 96 / 92 / 96 / 98 (96.94 / 92.34 / 96.90 / 98.42); below any of them the run fails, naming the folder and the figure. Coverage is off unless asked, so the gate, the pre-commit hook and a run of one file are not held to the floors (a part of the suite run with `--coverage` fails them all); the `checks` job (`npm test -- --coverage`, `.github/workflows/build.yml:93`) and the Full check at a merge (`npm run gate -- --full`, `scripts/gate.mjs:113`) ask for it, so each fails below a floor (P4.3a; `tests/main/release/packaging.test.ts:191-194` holds the step) | `vitest.config.ts`, `package.json` |

**GAP-TRD-24.** **Closed** by P4.3 for the measurement and the floors (above), the floors on the four folders R-13 names; the `checks` job and the Full check at a merge run it with the floors since P4.3a. The target first written here named `src/main/auth`, `src/main/backup` and `src/main/licence` as well, with a floor such as 90 % of lines, and no fall in the overall figure without a note in `docs/PASSES.md`; those folders and the overall figure have no floor.

### 12.3 Smoke test (`scripts/smoke.mjs`, `e2e/smoke.mjs`)

- Requires a built `out/`. It runs under `xvfb-run` when Linux has no display.
- Playwright `_electron.launch` runs `electron .` from the repository root, so it tests the **unpackaged** build, with a fresh temporary `AETERNA_DATA_DIR`. As root on Linux it adds `--no-sandbox` (`launchApp()`, `e2e/launch.mjs`, since P4.18; the line numbers below are the script's as at P3.94r).
- **The packaged app (P4.25).** With `AETERNA_SMOKE_EXE` naming a packaged program (a relative path is from the repository root), `launchApp()` starts that program instead. The name is the one P4.25 proposed, kept: it says what it holds, the program the smoke test starts, and nothing in the app reads it. The program is started as a practice starts it, with Chromium's sandbox on (`--no-sandbox` is never passed to it), and driven over Chromium's remote debugging port (`--remote-debugging-port`, on a free port), because the fuses turn off the Node inspector Playwright's own Electron launch needs (§12.4); the app's own page is the one at `aeterna://`. A packaged copy ignores `AETERNA_DATA_DIR` (§11), so the run points it at its fresh data folder the way a practice that moved its data is pointed: `data-location.json` in the copy's own folder under the OS's application-data folder (`dataLocationFile()`, `src/main/app/paths.ts`), taken away when the app closes. It never touches a PC whose own folder already holds a pointer or a practice (`aeterna.db`): the run stops and changes nothing. Closing closes the window as a person would (on Windows `taskkill` without `/F`; elsewhere `SIGTERM`), waits for the program to end, and forces it after 30 s. A program that doesn't answer on its port, or can't be connected to over it, is ended at once (`taskkill /F /T` on Windows, `SIGKILL` elsewhere) and the pointer taken away before the run stops (P4.25b). The launch prints the program it started and its arguments (`launch: the packaged program …, started with --remote-debugging-port=… alone (the sandbox on)`), and `tests/main/release/packaging.test.ts` holds that `AETERNA_SMOKE_EXE` is what `launchApp()` hands `launchPackaged()`, and that the port is the only argument it is started with (P4.25b). The `windows` job runs it after packaging, `npm run smoke` with `AETERNA_SMOKE_EXE: release/win-unpacked/AETERNA CRM.exe`, and keeps `test-results/smoke/` 14 days when it fails (`smoke-test-results-packaged`; `.github/workflows/build.yml`). A packaged copy draws no Sandbox tools in Settings → HMRC (`07_Onboarding_Corrections.md` §26.5), so there the smoke test checks that it draws none, and fails if it does, where a run from source checks they are drawn (P4.25a, `e2e/smoke.mjs`). The flows still run only on the unpackaged build.
- Flow (the script's header, `e2e/smoke.mjs:1-45`): the setup wizard (*Start a new practice* when it asks, the firm and first partner, the remaining steps skipped); sign out, open the invitation page and come back, sign in again after a wrong password; a made-up client added over IPC with HMRC's test VAT number (`:144-150`); every non-dev route in Day and in Night, each scanned with axe once settled (P4.13, below), and Go to… (Ctrl+K); the client file's tabs by keyboard (ArrowRight from Overview moves the focus and the address to Contacts, `:205-213`); every client-file tab, then *Show more tabs* pressed on the tab strip (`:242-256`); every settings section, with Settings → HMRC's five views scrolled into view; the client's HMRC tab, where *Prepare VAT return…* opens the VAT return dialog and it closes; every tab of the Companies House watch screen; and Settings → Appearance, Sapphire chosen and shown from the top, then Burgundy again (`:339-356`).
- It fails on any of these: a console error or page error (`:86-89`); a screen, tab or section still *Loading* (a `role=status` in `main`) 8 s after it opens (`:189-191`, `:217-221`); a figure still counting up 3 s after a screenshot is asked for (`:160-166`); the made-up client or its VAT number not saved (`:147`, `:150`); a tab strip with no *Show more tabs* (`:254`); a view of Settings → HMRC not drawn (`:287`); the VAT return dialog not reached or unable to read the VAT periods (`:304`, `:311`); a Companies House watch tab not reached (`:335`); Settings not shown from the top (`:352`); a route's axe scan, in either mode, finding a violation of impact *serious* or *critical*, or leaving anything undecided but `color-contrast` (the accessibility scan, below); and a run that stops, a step that times out or throws (`:358`). Screenshots and `report.json` go to `test-results/smoke/`; the run exits 1 with the list of problems. On 6 Dec 2026 the push run 47642347787 (on `6484739`) failed on `windows-latest` at the 8-second check, Settings → Assistant still loading: the model list waited for the program check, which on Windows starts PowerShell, even with nothing on Ollama's address. P4.25c fixed it at that cause (`ebfed83`, §10.4; pass 321), and the 8 seconds are unchanged.
- **Accessibility scan (P4.13; PRD GAP-03, metric M-07).** Each route visit, in Day and in Night (27 routes, 54 scans), runs axe-core 4.14.1 through `@axe-core/playwright` (`AxeBuilder`) on the window once the screen has settled and its screenshot is taken, with the tags `wcag2a`, `wcag2aa`, `wcag21a`, `wcag21aa`, `wcag22a` and `wcag22aa` (WCAG 2.0, 2.1 and 2.2 at A and AA). It runs in legacy mode (`setLegacyMode()`: `axe.run()` in the window itself), since the default opens a blank page for `axe.finishRun()`, which an Electron app's context can't do. A violation of impact *serious* or *critical* fails the run, with one line for the route in `report.json`'s problems naming each rule, its impact and how many nodes; every scan's violations and incomplete results (rule, impact, help, and each node's target, HTML and summary) go to `test-results/smoke/axe.json`. An incomplete result (one axe couldn't decide) fails the run too, with its own line for the route, unless its rule is `color-contrast` (P4.13d; `UNDECIDED_ALLOWED`, also named in `axe.json`): `target-size`, for one, reports a neighbour it can't place as incomplete, not as a violation. Every incomplete result is `color-contrast`, mostly text on glass over the backdrop's gradient, where axe can't find the background (2,987 of 3,255 nodes on 5 Dec 2026), which `docs/design/validate.py` and `tests/shared/design/combinations.test.ts` check instead (03_UI_Spec §2.9). The pass line gives the nodes with a violation and the nodes left undecided, by rule, for all the scans, so a green run in CI (which keeps `axe.json` only when the step fails) shows them. No rule is switched off and no node excluded. Not scanned: the client-file tabs and settings sections beyond each route's first, the Companies House watch screen's Changes and Not found tabs (the screen's own state, not route params), the dialogs, and the first-run, sign-in and invitation pages. The design gallery, a development-only route (`devOnly`) the built app doesn't have, is scanned by its own test instead (P4.13c, `tests/renderer/design/gallery.test.tsx`): axe-core in jsdom, with the same tags, in Day and in Night and again with its sample dialog open, failing on a serious or critical violation or on anything undecided but `color-contrast`. jsdom lays nothing out, so that scan checks names, roles, ARIA and structure, not target size or contrast.
- **Flows (P4.18).** `npm run smoke -- --flows` runs the smoke test and then each script in `e2e/flows/*.mjs`, in name order, each as its own run of the app on its own new data folder; the flows run whether or not the smoke test passed, and every one runs whatever the others did. A flow drives one piece of a practice's work through the real screens, the way a user would. It calls `runFlow(name, body)` (`e2e/launch.mjs`, which also holds the launch, first-run wizard, sign-in and `logs/app.log` steps the smoke test uses): the app is started on an empty folder and the first-run wizard done, so the flow begins with the first partner signed in; `flow.step()` says what it is doing, `flow.sees()` and `flow.seesNot()` wait for what the user would see (never a fixed pause) and add a line to the report, `flow.shot()` keeps a picture of a settled screen, and `flow.launch()` starts the app again on the same folder. A flow fails when something it waited for didn't come or a step timed out or threw (it stops there, with `failure.png` and the app's log kept), on a console error or page error, on a figure still counting up 3 s after a picture is asked for, and on a line in `logs/app.log` saying the data was "opened with nobody signed in". Each flow's pictures and `report.json` go to `test-results/flows/<name>/`, and `scripts/smoke.mjs` gathers a line for each into `test-results/flows/report.json`. The exit code is the smoke test's when it failed, otherwise 1 when any flow failed. CI runs it so, on Linux and on Windows (P4.24): after the app build, the `checks` job runs `npm run smoke -- --flows` (on Linux under xvfb, which it installs first), and keeps `test-results/smoke/` and `test-results/flows/` for 14 days when the step fails, one download for each leg (`smoke-test-results-ubuntu-latest`, `smoke-test-results-windows-latest`) (P4.23, P4.23a, P4.24; `.github/workflows/build.yml:94-116`).

**GAP-TRD-23.** The smoke test and the flows run in CI (the `checks` job, on Linux since P1.14 and P4.23 and on Windows since P4.24), but against the unpackaged app (developer tools allowed, development signing key trusted, sandbox off when run as root on Linux). Behaviour that only exists when packaged is checked only by scripts: fuses, asar integrity, `dev.firstUser` refusal and the published-keys-only licence trust. The rule that decides which copies are installed, `installedCopy(app)`, is held by a unit test with Windows and macOS install paths, a renamed program file included (`tests/main/app/installed-copy.test.ts`, P2.50b, §9.13), but no test launches a packaged binary to read what Electron reports there. Nothing drives the installed app end to end. **Target:** run the smoke test in CI against `release/win-unpacked` on Windows, with the sandbox on. **Since P4.25** the `windows` job (a tag or a run started by hand) runs the smoke test against `release/win-unpacked/AETERNA CRM.exe`, the packaged program, with the sandbox on (above); the flows, and an installed rather than unpacked copy, are still not driven by `Build` (the Windows acceptance workflow installs one and drives its first run, P9.9a, and since P5.40a imports the made-up workbook at the first-run wizard, runs the installer over the app and imports it again; pass 318).

### 12.4 Packaging (`electron-builder.yml`)

| Setting | Value |
|---|---|
| `appId` / `productName` | `uk.co.bitopi.aeternacrm` / `AETERNA CRM`. Both must never change: upgrades and the data folder depend on them (`docs/RELEASING.md` §1). |
| `files` | `out/**/*`, excluding `**/*.map`, the SQLite module's C sources, objects and `test_extension.node`, and `prebuild-install` with the 19 packages only it needs, each left out by name (P4.26, GAP-TRD-26) |
| `asar` / `asarUnpack` | `true` / native binaries and the SQLite module |
| `extraResources` | `build/dictionaries/*.bdic` → `dictionaries` |
| `electronLanguages` | `en-GB`, `en-US` |
| `publish` | `null` (no update feed, manual full installers) |
| `afterPack` | `./scripts/release/notices.mjs` (P4.27d): once `app.asar` is built, and before the fuses, signing and the NSIS installer, it writes `THIRD-PARTY-NOTICES.txt` (§12.5) into the app's folder, beside `LICENSE.electron.txt` and `LICENSES.chromium.html`, so the installer carries it to the folder the app is installed in (on macOS, into the app's `Contents/Resources`, where electron-builder moves Electron's two files); a shipped package with no notice stops the build. An `afterPack` hook because electron-builder runs it after packing the app files and before making the targets (`app-builder-lib`, `platformPackager.js`), where `extraFiles` would need the file before `app.asar`, which it lists, exists. `scripts/release/build-win-on-linux.mjs` runs electron-builder in a staging copy with no `scripts/` or `src/`, and electron-builder finds a hook path that starts with `.` from the folder it runs in, so it passes `-c.afterPack=` the hook's full path in the repository; `tests/main/release/notices.test.ts` holds both |
| Windows | NSIS x64; `oneClick: false`; `perMachine: false` (per user, no administrator); desktop and Start-menu shortcuts; `deleteAppDataOnUninstall: false`; `include: build/installer.nsh` (keep data unless "Also remove my data"); `differentialPackage: false` |
| macOS (configured, not built) | dmg arm64 and x64; hardened runtime; entitlements; `notarize: true`; unsigned fallback `build/mac-unsigned.yml` |
| Signing | **None.** Windows signs only if `WIN_CSC_LINK` and `WIN_CSC_KEY_PASSWORD` exist; they don't. |

Last installer: pass 320 (`4aa9268`, 6 Dec 2026), the first with the third-party notices file: `Build`'s `windows` job, dispatched by hand with the installers on the integration branch (run 47637620776), kept it as its run's download with its checksums and its SBOM: `AETERNA CRM Setup 5.1.0.exe`, 97,525,128 bytes, SHA-256 `ea1ec85e0a504a643bf6484c6f7e7b971031b61f30e8130c8629b8e7bf43fce2`, which its `SHA256SUMS.txt` matches (`sha256sum -c`), with `THIRD-PARTY-NOTICES.txt` beside the app (374,093 bytes, 225 components; §12.5). It was built before P4.25c (`ebfed83`, merged in `b88e383`), which changed the app's code, so the integration branch's code now has no recorded installer; the two `Build` runs started by hand with the installers for P4.25c (47646924212 and 47651774205, on `ebfed83`) built installers that no pass records. Before it: pass 318 (`2ee7fea`), built on GitHub's `windows-latest` machine by the *Windows acceptance* workflow (run 47610126397, P5.40), which installs and checks it and keeps only its reports; its installer, `AETERNA CRM Setup 5.1.0.exe`, 97,516,068 bytes, SHA-256 `6c06a94ca3e0146635c47722c313edb567b02265da79f8ed951e7edc2638bfd6`; and pass 316 (`117a0fe`, P4.29), the first Windows-built installer recorded with its SHA-256, `Build`'s `windows` job (run 47606171370), 97,516,140 bytes, SHA-256 `4efd60091ac1cf2f4f1b828501377464f51a6941d034ebf71b408189677f9181`. All are unsigned. Of the installer passes, the last built on Linux with `npm run dist:win:linux`, which fetches the SQLite module's Windows build with `prebuild-install`, is pass 304's (`82e91b3`, 23 Nov 2026, SHA-256 `19e6b125941a08c2128b6c6540154e6ae0867a9612c6e40f15c0c4357964ec7b`), made for the owner's Windows test (A11) while GitHub's machines refused every run: `docs/A11-WINDOWS-TEST.md` names the command, which pass 304's row in `docs/PASSES.md` does not. The last made that way for release is pass 246's (`cefa025`, P2.53). Corrected after the final audit of Phase 4 (6 Dec 2026), from `docs/PASSES.md` and `docs/A11-WINDOWS-TEST.md`: this paragraph had named pass 19 (`17f12eb`, `release/AETERNA CRM Setup 1.0.0.exe`) as the last. Corrected again by the audit of 6 Dec 2026 at `5420433`, from pass 320's row and `gh run view 47637620776`: it had named pass 318 as the last installer and pass 316 as the last kept as a run's download. The review of `docs/audit-gaps-6-dec` (6 Dec 2026) put back pass 318's file name and said that pass 316 is the first Windows-built installer recorded with its SHA-256, not the first: pass 304's above, and passes 17, 19, 202, 222 and 246 in `docs/PASSES.md`, give one too.

**GAP-TRD-26 (low, closed by P4.26).** `prebuild-install` and the packages only it needs (`tar-fs`, `simple-get`, `rc`, `tunnel-agent` and others, 20 packages with it) are runtime dependencies of `better-sqlite3-multiple-ciphers`, so they shipped inside `app.asar`, although the installed app never runs them: `prebuild-install` fetches the module's binary when the module is installed, and the module's own code loads only `bindings`. `electron-builder.yml` now leaves all twenty out in `files`. electron-builder packs every production package at the top of `node_modules`, whatever its place in the lockfile, so each is left out by name, and a name is all a pattern goes by: a package of the same name that the app does load would be left out with it. `tests/main/release/asar-contents.test.ts` therefore holds the list to `package-lock.json`. It fails when a package only `prebuild-install` needs is not on the list, when a name on the list is also a package the app loads, and when the database module's own code loads a package that is not packed. Checked on a `npm run dist:win:linux` build (2 Dec 2026, `npx @electron/asar list release/win-unpacked/resources/app.asar`): none of the twenty is listed; `app.asar` holds 197 packages where it held 217 (5,373 entries, was 5,536; 24,873,542 bytes, was 25,140,970); every other entry is as before, the database module's files and its copy in `app.asar.unpacked` (the Windows x64 `better_sqlite3.node` among its 16 files) included.

### 12.5 Release helper scripts (`scripts/release/`)

| Script | Does |
|---|---|
| `binary-arch.mjs` | Checks an exe or `.node` is the expected architecture (PE or Mach-O) |
| `fuses.mjs` | Reads the fuse wire bytes after the sentinel and compares them with `EXPECTED` |
| `asar-tamper-check.mjs` | Edits a copy of `app.asar` and proves the packaged app refuses to start, telling whether a copy's code ran by the start-up probe (§6.1, §9.9) |
| `checksums.mjs` | Writes `SHA256SUMS.txt`: one line per installer or disk image, not the SBOM (`docs/RELEASING.md` §4) |
| `sbom.mjs` | Writes the installer's SBOM, `<product name> <version> SBOM.cdx.json` (CycloneDX 1.5), from an unpacked app folder (P4.27): every package packed in its `app.asar` (read from the archive's index and each package's `package.json`, packed or unpacked), Electron, and the `devDependencies` `src/` imports with what they depend on (Vite bundles them into `out/`; Electron and `@types/` packages left out), each with npm's own record of it from `npm sbom --sbom-format cyclonedx` over the whole tree; a shipped package npm has no record of stops it. npm lists a package once for each place it is installed, so the file keeps one record of each, a copy the app uses rather than a dev tool's where npm has both, marked `required` (npm marks what only dev tools use `optional` and development), and one dependency entry for each with everything npm's entries for it name, so it validates against CycloneDX's `bom-1.5.schema.json` (P4.27a; before it, 37 repeated entries failed the schema's rule that entries are unique, and 49 shipped packages, Electron and the bundled libraries among them, were marked optional). `npm sbom --omit dev` can't make the list: npm 10.9's dev selector drops every production package a dev tool also needs (82 of 201 listed on 5 Dec 2026), and it leaves out Electron and the bundled libraries. The list is `shippedPackages()`, exported since P4.27c so the notices list the same components. It runs as a command by any path to it, a symlinked folder, a Windows junction or a `subst` drive included: `isMain()` compares the real paths of `argv[1]` and its own file, as `notices.mjs` and `scripts/gate.mjs` do (P4.27j; before it, started through a link it wrote nothing and exited 0 without a word) |
| `notices.mjs` | Writes `THIRD-PARTY-NOTICES.txt`, the third-party notices a firm reads, into an unpacked app folder (P4.27c; `node scripts/release/notices.mjs <unpacked app folder> [project folder]`, and electron-builder's `afterPack` hook from P4.27d): the components the SBOM lists, from the same function, `shippedPackages()` in `sbom.mjs` (225 on 6 Dec 2026), each with its name, version, licence id and the full text of its own licence files (`LICENSE`, `LICENCE` or `COPYING`, in any case, with any extension or suffix), or, where it ships none, the standard MIT or ISC text of the licence its `package.json` names with the copyright line from its author field, marked as such (5 packages: `binary`, `chainsaw`, `isarray`, `saxes`, `victory-vendor`); Electron's entry points at `LICENSE.electron.txt` and `LICENSES.chromium.html`, which electron-builder puts beside it, rather than repeating them, and the script stops if either is missing. Two packages npm records no licence for are settled by hand in its `SETTLED` table, keyed by name and version, each saying where its licence was read: `chainsaw@0.1.0`, whose `package.json` says `"MIT/X11"`, the MIT licence; and `buffers@0.1.1`, which states none at all (no licence field, no file, nothing in its README, and none on npm's registry for any version), listed as `NONE: none stated` (GAP-TRD-04's remainder, §13). A shipped package with no licence id, no licence file and no table entry, whose licence has no standard text in the script, or that is not installed in the project's `node_modules` (`writeNotices()`), stops it (exit 1), naming it, and nothing is written. A package's licence covers its own code, not what its compiled module builds in, so the `BUILT_IN` table, keyed by name and version and saying where it was read, lists that code (P4.27g): for `better-sqlite3-multiple-ciphers@12.11.1`, what `build/Release/better_sqlite3.node` compiles in from its `deps/sqlite3/sqlite3.c` (SQLite3 Multiple Ciphers 2.3.5 by Ulrich Telle and AEGIS by Frank Denis, each with the standard MIT text and the copyright line its files give; `sha2.c` by Olivier Gay, BSD-3-Clause, with its own notice; and SQLite 3.53.2, MD5, SHA-1, ChaCha20 and Poly1305, fast-pbkdf2, Argon2 and BLAKE2b, public domain or CC0, each named), after the package's own text, each under a `Built into it:` line (not `Licence:`, which the `windows` job counts). A package that packs a `.node` file in `app.asar` with no entry for its version stops the script, naming the file. The file's heading says it lists every package, with what a compiled module builds in, and that the typefaces' licences are on About |
| `bundle-budget.mjs` | Fails when the built renderer's entry chunk, Home's first chunk or Home's first load is over its budget (`npm run budget`, P4.28, P4.28d, §12.7) |
| `build-win-on-linux.mjs`, `wine-standin.mjs` | Cross-build an unsigned Windows installer on Linux |
| `windows-acceptance.mjs` | A11's single-PC checks on GitHub's Windows machine (`.github/workflows/windows-acceptance.yml`, P9.9a): installs the built installer silently, drives the installed copy over its remote debugging port and writes a report; it refuses to run outside GitHub Actions unless given `--this-is-a-test-machine` |
| `windows-import-check.mjs` | The import items of the hand check, run by the same workflow after A11's checks (P5.40a, `docs/RELEASING.md` §3): a fresh install, the made-up workbook imported at the first-run wizard through Windows' Open dialog, the installer run over the app, the workbook imported again from the Import screen, and a silent uninstall |
| `windows-dialog-buttons.mjs` | The part of `windows-acceptance.mjs`'s message box script that reads the sync-folder guard's buttons and presses one, through Win32 when UI Automation finds none (P9.9b) |
| `make-icons.mjs` | Renders `build/icon.svg` to every icon format |

### 12.6 CI workflow (`.github/workflows/build.yml`) and its status

| Job | Trigger | Steps |
|---|---|---|
| `checks` (a matrix of ubuntu-latest and windows-latest, `fail-fast: false` so each leg runs to the end, bash on both; 30 min on Linux, 45 on Windows: P4.24, P4.24a) | since P1.4a (OD-131) only when started: by hand, a push to `ci/build` or a tag `v*`; until then a push to any branch (P1.4), tags `v*`, every pull request, manual | `npm ci`, the two audit-gate steps (P1.12, P1.12a, P1.10c), the secret scan with `--all` (P1.4), typecheck, lint, `npm test -- --coverage` (P4.3a), `npx electron-vite build` (P1.4), `npm run budget` straight after it (P4.28a, §12.7), xvfb (Linux only), then `npm run smoke -- --flows` (P1.14, P4.23), its pictures and logs kept 14 days when it fails, one download for each leg |
| `windows` (windows-latest, 60 min) | tags `v*`, a push to `ci/build` (P1.4a) or manual with `installers` | `npm ci`, typecheck, lint, test, `electron-vite build`, `electron-builder --win`, architecture and fuse checks, a check that `release/win-unpacked` holds `THIRD-PARTY-NOTICES.txt` and it is not empty (P4.27e, §12.5; held by `tests/main/release/notices.test.ts`, which runs its commands with bash), the smoke test of `release/win-unpacked/AETERNA CRM.exe` with the sandbox on (P4.25, §12.3), tamper check, checksums, the SBOM (P4.27, §12.5), one download of the installer, `SHA256SUMS.txt` and the SBOM kept 30 days |
| `mac` | `if: ${{ false }}` (off) | — |

The Windows leg runs the same steps in about twice Linux's time: 24 min 53 s to 28 min 12 s in December 2026 (runs 47582020445, 47584632797 and 47590010231) against 15 min, `npm test -- --coverage` alone 18 to 21 min against 11 (tests 78 % of it, spread over the 289 files, none slow on its own), so it has 45 minutes where Linux has 30 (P4.24a); nothing had timed out, and no test or test timeout changed.

Every step can fail the run, and each runs on every leg and every run it belongs to: `tests/main/release/workflow-gates.test.ts` holds that the file has no `continue-on-error` and no command ended with `|| true`, `|| :` or `|| exit 0` (nor `set +e`), and that its only `if:` conditions are the xvfb install on Linux, the two downloads of a failed smoke test's pictures, the `windows` job's (a tag, a push to `ci/build`, or a run started by hand with the installers; P1.4a) and the switched-off `mac` job's, each held with the line after it (P4.27b); `packaging.test.ts` and `sbom.test.ts` hold what each step runs.

**Since OD-131** (the owner, 6 Dec 2026, 23:13 UTC: "Local only (Recommended)") the workflow starts only when started (P1.4a): by hand (`workflow_dispatch`, its *Build the installer* input kept), by a pushed `v*` tag, or by a push to `ci/build`, which also builds the installer; a push to any other branch and a pull request start nothing (`packaging.test.ts` holds the `on:` block exactly). The *Full check* in the session before every merge is the gate (rule 7), with Semgrep since P1.16l (§12.8). GitHub's machines still need the account's billing, which GitHub has refused since about 18:19 UTC on 6 Dec 2026 (item 1), so the runs the release needs wait on it or on the owner's own Windows PC (P4.31, P4.32). The *Windows acceptance* workflow (`windows-acceptance.yml`, P9.9a) likewise starts only by hand or on a push to `ci/windows-acceptance` (P9.9c), and `hmrc-sandbox.yml` (P8.96) already started only by hand or on its own branch. CodeQL's workflow is removed (P1.15f, item 6).

Permissions are `contents: read`. Actions are pinned by full commit SHA, with the version as a comment (`actions/checkout` v4.3.1, `setup-node` v4.4.0, `upload-artifact` v4.6.2; P1.12); they were pinned by major tag until then.

**Run history** on `miniumquasar/aterna-crm` (origin), read with `gh run list` and `gh run view` on 28 Oct 2026. All runs were `pull_request` events from `claude/aeterna-crm-build`:

| Run | Commit | Result |
|---|---|---|
| 40557957731 | `6d2c136` | success (checks) |
| 40561008563 | `ad83b0d` | success (checks); **last green run** |
| 40562301603 | `e610fdb` | cancelled |
| 40562798306 | `b054534` | **failure**: `npm test` (3 of 1,412 tests). The failing tests are in `tests/main/comms/email.test.ts` (SMTP send tests timed out at 20 s), and three unhandled errors were `ERR_OSSL_ASN1_INVALID_INTEGER` while loading the test certificate. |
| 40565445516 … 40584974985 | `ce879d8`, `7f91a11`, `62dc673`, `dc609f9`, `5571469` | **failure in 3–5 s: "The job was not started because recent account payments have failed or your spending limit needs to be increased."** |

On 28 Oct 2026 the `windows` job had **never run** on this repository: no tag had been pushed and no manual run made. It first ran in run 45010623799, started by hand on 22 Nov 2026 (pass 240), and failed at `npm test` on Windows; it first passed in run 45024906666 on `ci/windows-tests` (pass 243), and on the integration branch in run 45028269469, started by hand with the installers (P1.5, pass 245): green, with the full `npm test`, the tamper check, and the installer and its checksums kept as the run's download. Corrected after the final audit of Phase 4 (6 Dec 2026, from `gh api` and passes 240 to 243): this had said it first ran in 45028269469. The second remote, `aeterna` (`miniumquasar/aeterna-crm`), has runs on a `main` whose commits are not in this history, so they are not evidence for this code. From 3 November 2026 the project uses one repository, this one, which GitHub has named `miniumquasar/Aeterna-CRM` since 8 November 2026 (it was `aterna-crm`, then `Aterna-CRM`). The other repository's `main` (the earlier build 5.0.0) is kept here as the branch `archive/earlier-build-5.0.0`, with its own unrelated history and never merged. The owner deleted that repository on 8 November 2026, so its run history above can no longer be read (`docs/HANDOVER.md`).

The cause of the `b054534` failure, confirmed by P1.2 (`85f3998`; pass 21: the new test fails on the old fixture with `INVALID_INTEGER`): at `8a01ebf` the certificate serial was 8 random bytes with only the top bit cleared (`tests/main/comms/test-cert.ts:38-39` at that commit). When the first byte was `0x00` and the second below `0x80`, the DER `INTEGER` was non-minimal, and Electron's BoringSSL, which `npm test` runs under (`scripts/electron-node.mjs`), rejected it as `INVALID_INTEGER` (`ERR_OSSL_ASN1_INVALID_INTEGER` above). That was 1 certificate in 256 (1/128 × 1/2), and `email.test.ts` makes one per run (`tests/main/comms/email.test.ts:13`), so about 1 run in 256. The first byte is now `0x01`–`0x7f` (`test-cert.ts:41-42`), and `tests/main/comms/test-cert.test.ts` builds 2,000 certificates and parses each.

**GAP-TRD-21 (high for release; open for item 1 again (billing; jobs ran only while the repository was public for a short while on 6 Dec 2026, pass 331; since OD-131, decided that night, the workflows start only by hand, so billing, or the owner's own Windows PC, is needed only for the runs the release needs on Windows: P4.31, P4.32, P8.96) and for item 2 below, the release commit. Item 6's static analysis is Semgrep CE in the *Full check* since the owner changed OD-124 on 6 Dec 2026 (23:13 UTC; P1.15f, P1.16i to P1.16l, §12.8). Until 7 Dec 2026 this was also open for CodeQL in item 6, which waited on the owner's purchase of GitHub Code Security: OD-124 (b), A18, closed).** As found on 28 Oct 2026:
- CI had not produced a green run on any commit after `ad83b0d`: one test failure (the certificate fixture, since fixed by P1.2), then no runs at all because of account billing.
- `push` triggered only on `main`, which held only `Initial commit` (`git log origin/main`), while the work was on `claude/aeterna-crm-build`.
- There was no static analysis (CodeQL or similar), and CI ran no secret scan: the scan ran only in the local pre-commit hook (§9.15).

**Required:**
1. Restore GitHub Actions billing: **done** (OD-18, 22 Nov 2026). CI's first green run after `ad83b0d`'s (40561008563, 27 Oct) was 41352615423 on `3b8a07a` (1 Nov 2026), with P1.2's fix (`85f3998`) in: of the runs from 1 to 3 Nov, 27 passed, 3 were cancelled and none failed, each with the one job that then ran (typecheck, lint and tests). From 8 to 21 Nov none passed: the runs were refused before any step for billing (run 42496223987: "recent account payments have failed or your spending limit needs to be increased"). Both jobs first passed in run 45024906666 on `ci/windows-tests` (22 Nov 2026, pass 243), and on the integration branch in run 45028269469 (P1.5, pass 245). From 22:57 UTC that day GitHub refused every job again, "The job was not started because an Actions budget is preventing further use": first on `fix/screen-states` (push run 45080532369), on the integration branch from 23:18 UTC until 23 Nov (push runs 45082509215 to 45248410417), on other branches until 30 Nov (46381488352); jobs ran again from 2 Dec 2026 (46835598883; added by the audit of 6 Dec 2026 at `5420433`, from `gh run list` and `gh run view`, and dated from 22:57 rather than 23:18 by the review of `docs/audit-gaps-6-dec`, from the check-run annotations of 45080532369 and the runs after it). Corrected after the final audit of Phase 4 (6 Dec 2026, from `gh api 'repos/miniumquasar/Aeterna-CRM/actions/workflows/build.yml/runs'`): this item had called 45028269469 the first green run after `ad83b0d`. From about 18:19 UTC on 6 Dec 2026 GitHub again refused every job before it started, "The job was not started because recent account payments have failed or your spending limit needs to be increased" (first push run 47684560853 on `432415f`; on the integration branch 47684601008 and 47684606089 on `91825f8`); fixing it is A18's first step. That evening the owner made the repository public for a short while (from between 20:44 and 21:08 UTC until 22:14 UTC; pass 331). Standard GitHub-hosted runners are free on a public repository (GitHub Docs, *GitHub Actions billing*), so jobs ran: the second attempt of push run 47699519304 (`Build`) on `e541a92` passed on both legs, `ubuntu-latest` (21:08 to 21:17 UTC) and `windows-latest` (21:08 to 21:20 UTC), the installer and Mac jobs skipped as on every push. The repository is private again, and GitHub again refuses every job for billing (push runs 47712654358 at 22:51 UTC and 47712913788 at 22:54 UTC, each job refused in 2 to 3 s), so the payment was not fixed meanwhile and A18's first step stands.
2. Make `checks` green on the release commit (P4.32).
3. Diagnose and fix the certificate fixture (generate a minimal positive serial): **done** in P1.2 (`85f3998`, pass 21).
4. Merge to `main`, or add the release branch to the triggers: **done** in P1.4, `push` runs on every branch.
5. Pin actions by SHA: **done** in P1.12.
6. Add CodeQL (JavaScript/TypeScript) (P1.15), and run the secret scan in CI (P1.4): the secret scan **done**, with `--all` in `checks` (P1.4), which since P1.4a runs only when started by hand (OD-131; P1.16m files the scan for the *Full check*). CodeQL **removed** (P1.15f, 7 Dec 2026): on 6 Dec 2026 (23:13 UTC) the owner changed OD-124 from (b) to Semgrep, "Swap in Semgrep (Recommended)" ("Semgrep CE runs in the local full check. CodeQL's workflow is removed"), so `.github/workflows/codeql.yml` is deleted, A18 is closed, and the static analysis is Semgrep CE 1.186.0, pinned, run by `npm run semgrep` (P1.16i) and by `npm run gate -- --full` (P1.16l; §12.8). Semgrep CE is LGPL-2.1 and needs no GitHub product; its rules are downloaded from Semgrep's registry at each run and never copied into this repository (their licence, the Semgrep Rules License v1.0, forbids redistributing them). Until P1.15f this item read: CodeQL **not available** (corrected after the final audit of Phase 4, 6 Dec 2026; this item had said **done**). `.github/workflows/codeql.yml` (P1.15) runs on every pull request and every push to the integration branch or `main`. Its weekly schedule (Monday 03:17 UTC) has never fired: GitHub runs a scheduled workflow only from the default branch, which is `main` (`gh api repos/miniumquasar/Aeterna-CRM --jq .default_branch`), and `main` holds only `Initial commit`, with no workflow; of the 342 runs to 6 Dec 2026, 171 were pushes and 171 pull requests, and none was scheduled. As at 6 Dec 2026, before the public interval, none of its 342 runs from 11 Nov passed (`gh api 'repos/miniumquasar/Aeterna-CRM/actions/workflows/codeql.yml/runs?status=success' --jq .total_count` then gave 0; as at 7 Dec 2026 it gives 1, run 47699519278, of 358; figures dated by pass 336). 16 were cancelled and 268 never started (the Actions spending limit or budget, 11 to 23 Nov). All 58 that started, from 22 Nov, ran the analysis and failed at its upload with "Code scanning is not enabled for this repository" (each log read with `gh run view --log-failed`; the latest, run 47612471135, a pull request's, and the latest push run, 47612466491, both on 6 Dec 2026), and the code-scanning API answers 403 with the same words. On a private repository code scanning needs GitHub Code Security, a paid product sold with a GitHub Team or Enterprise plan, and this repository belongs to a personal account; CodeQL's own terms (`github/codeql-cli-binaries`, `LICENSE.md`) allow it in CI on a codebase that isn't open source (`package.json`: `"license": "UNLICENSED"`) only under a paid GitHub Advanced Security licence. P1.15 is ticked "closed: not available", as its *Acceptance* asks. The owner decided OD-124 (b) on 6 Dec 2026: the workflow stays, and he moves the repository to an organisation on a GitHub Team or Enterprise plan, buys Code Security for it and turns code scanning on with this workflow as the advanced setup, the default setup off (A18). Nothing about the app depends on it: `Build` neither waits on it nor reads it. While the repository was public for a short while on the evening of 6 Dec 2026 (pass 331), code scanning accepted the upload without Code Security: push run 47699519278 on `e541a92` passed at its second attempt (21:08 to 21:11 UTC), the only CodeQL run to pass (1 of 356 that evening; as at 7 Dec 2026, 1 of 358: the two since, push run 47723429804 and pull-request run 47723435315 on `35afed4`, were refused for billing). CodeQL's terms did not cover it either: a public repository is not an open-source codebase in their sense unless it is released under an OSI-approved licence, and this one has none. Its check (146248929068) posted 40 alerts on pull request #1, readable by anyone while the repository was public: two in shipped code (`src/renderer/src/stores/router.ts:32` and `src/main/release/spellcheck.ts:62`), one in the vendor's licence tool (`tools/licence-generator/commands.ts:547`), the rest in tests, the release scripts, a lint tool and `recovered-from-claude-chat/`. The two in shipped code are fixed by P1.15a and P1.15b, with P1.15c and P1.15d after their review (merged with pass 335); the licence tool's is a false positive (it writes with exclusive create), and P1.15b's note triages the other 37. Private again, the upload is refused as before, and OD-124 (b) and A18 stand.

**GAP-TRD-22 (high for release).** On 28 Oct 2026 no installer had been built on the Windows runner. Since then the `windows` job has built one and kept it as its run's download (first in run 45024906666 on `ci/windows-tests`, pass 243, and on the integration branch in run 45028269469, P1.5, pass 245), and the Windows acceptance workflow builds one on `windows-latest` and installs it (P9.9a; pass 265). **Since P4.29** (pass 316, 6 Dec 2026) one is recorded with its SHA-256: the `windows` job, dispatched by hand with the installers on `117a0fe` (run 47606171370), built `AETERNA CRM Setup 5.1.0.exe` and kept it with `SHA256SUMS.txt`, which it matches, and its SBOM (§12.4); the Windows acceptance run 47610126397 built another on `2ee7fea`, installed it and checked it (pass 318, P5.40); and run 47637620776 built the last recorded, on `4aa9268`, the first with the third-party notices file (pass 320, §12.4). Until then this paragraph said none was recorded (corrected after the final audit of Phase 4, 6 Dec 2026). The installers the passes recorded as made for release before then (passes 17 and 19, and passes 202 and 246 for P2.53) came from the Linux cross-build, which `docs/RELEASING.md` §2 says to "use … to try the installer; publish the Windows machine's"; so did the two made for the owner's Windows test, A11 (passes 222 and 304). **Required:** a tagged or manual run of the `windows` job, with its artifact's SHA-256 recorded as an installer pass, before publishing: done for `117a0fe` by P4.29; the release commit's own installer is still to be recorded (P4.32).

---

**Owner decision OD-18 (`06_Plan.md`): deferred on 2 Nov 2026, decided on 22 Nov 2026: billing restored.** Until then checks ran locally on each branch, and P1.5 and P8.96 waited for it; GitHub Actions runs again since run 45010623799 (pass 240).

### 12.7 Renderer bundle budget (`scripts/release/bundle-budget.mjs`)

R-14 (P4.28). `npm run budget` reads the built renderer that `npx electron-vite build` leaves in `out/renderer` and fails when any of three is larger than its budget:

- **the entry chunk**, the one module script the built `index.html` loads (`<script type="module" src>`), which every screen waits for;
- **Home's first chunk**, the one the router's lazy import names for the route `home` (`src/renderer/src/navigation/routes.ts`), read from the entry chunk's code: the object that has `id: "home"` as its own property, read from its `{` to its matching `}` with strings and comments skipped, and in it the `import("./…js")` in the value of its own `screen:`, whatever order the properties come in (P4.28b; until then the first import after `id: "home"` and `screen:` before another `id:`, which with `id` written last took the next route's chunk). An object with `id: "home"` and no `screen:` of its own is a place to go, not a route, and is passed over. It is the chunk Home's screen code is in; the chunks it imports in turn are not counted with it (they are counted in Home's first load), and the chart kit, with recharts, loads only when Home's chart is drawn (P3.43);
- **Home's first load** (P4.28d), Home's first chunk and every file the entry chunk preloads with it, each counted once: the indices in `__vite__mapDeps([…])` in the value of the same `screen:`, looked up in the list the entry chunk's `__vite__mapDeps` keeps (`m.f=[…]`). Vite lists there every chunk Home's chunk imports at once, so Home importing the chart kit's chunk at once again, R-14's own regression, fails this budget though Home's own chunk barely grows: on a copy of the build with that import added it is 1,011,535 bytes, 806,735 over. Until P4.28d only Home's own chunk was counted, and that copy passed. An import with no list (`void 0`, `[]`, or no preload) is Home's chunk alone.

All three are found by reading the built files, never by a file name guessed from the source, so a new hash or a renamed chunk is followed. Sizes are bytes on disk, as built, not gzipped: the app loads its files from disk, not over a network. A budget is the size measured on the integration branch's tip, rounded up to the next 50 KiB, where a KiB is 1,024 bytes (a step of 51,200 bytes; P4.28c, until then written kB). Vite's own build report counts a kB as 1,000 bytes, so it gives the entry chunk below as 753.20 kB.

| Chunk | Measured on the renderer code of `5ce1041` | Budget |
|---|---|---|
| The entry chunk (`assets/index-0glPs6BN.js`) | 753,203 bytes (735.5 KiB) | 768,000 bytes (750 KiB) |
| Home's first chunk (`assets/HomeScreen-dxvfwHFN.js`) | 36,223 bytes (35.4 KiB) | 51,200 bytes (50 KiB) |
| Home's first load (`assets/HomeScreen-dxvfwHFN.js` and the 29 files preloaded with it) | 173,856 bytes (169.8 KiB) | 204,800 bytes (200 KiB) |

Measured with `npx electron-vite build` and the script: the entry chunk and Home's first chunk on the integration branch's tip `5ce1041` (5 Dec 2026), Home's first load on `ci/bundle-budget` (6 Dec 2026, P4.28d), whose renderer code is `5ce1041`'s, with the same chunk names and sizes. The plan asks for the sizes "measured after P3.43–P3.47"; that tip holds P3.43 to P3.47 (Home's chart drawn by the shared kit and loaded lazily, the kit moved to `components/charts`) and everything merged since, so these are the sizes after them, not at them. For comparison, R-14 measured the entry chunk at 678,469 bytes on 27 Oct 2026, with Home pulling the 817,693-byte recharts chunk at once; the chunk holding the chart kit and recharts is now `assets/index-3B_VfN0Y.js`, 837,649 bytes, and Home imports it only lazily. The Full checks that run the budget (passes 319 and 321, 6 Dec 2026) measured the entry chunk at 753,521 bytes, 14,479 under its budget, and Home's first chunk and Home's first load at the sizes above; the table keeps the measurement the budgets were set from.

Exit status: 0 when each is within its budget, each printed with its size and budget; 1 when one is over, naming it, its size, its budget and by how much, and for Home's first load its three largest files; 2 on a fault, with the reason: no built renderer (no `index.html`), not exactly one module script in it, a script that is not a file of the build, a chunk or a preloaded file missing, no lazy import for the route `home` in the entry chunk, or more than one, or a preload list for it the script can't read (a list in another form than `__vite__mapDeps([…])`, an item that is not an index, an index the kept list hasn't, or no list kept). A fault never passes. CI runs it in the `checks` job as the step straight after `npx electron-vite build`, before xvfb and the smoke test (P4.28a, `.github/workflows/build.yml:95-98`), and the Full check at a branch's merge (`npm run gate -- --full`) runs it as its own check straight after the build (P4.28g, `tests/tools/gate.test.ts`); `tests/tools/bundle-budget.test.ts:262-273` holds that order, and that nothing on the step can switch it off (P4.28e; in that file since P4.28f, to keep `packaging.test.ts` under its size ratchet). To raise a budget, measure again and change `BUDGETS` in the script and this table together, with the reason; `tests/tools/bundle-budget.test.ts` tries the script on made-up built folders and holds its budgets to the figures here.

### 12.8 Static analysis (`scripts/semgrep.mjs`)

Since the owner changed OD-124 on 6 Dec 2026 (23:13 UTC, "Swap in Semgrep (Recommended)": "Semgrep CE runs in the local full check. CodeQL's workflow is removed") the static analysis is Semgrep CE, run in the session, not on GitHub; CodeQL's workflow is removed (P1.15f, §12.6 item 6). `npm run semgrep` (`node scripts/semgrep.mjs`, P1.16i) first runs `semgrep --version` and scans nothing unless it gives 1.186.0 (released 18 Nov 2026; `VERSION`, the one place the pin is kept), then runs `semgrep scan --config p/javascript --config p/typescript --metrics=off --disable-version-check --timeout 30 --error --json src scripts tools` from the repository's root (`ARGS` and `TARGETS`) and reads its JSON report. Semgrep CE is LGPL-2.1 and is installed apart from the app, `python -m pip install semgrep==1.186.0` (or `pipx install semgrep==1.186.0`): it is not an npm dependency, and the app neither ships nor loads it. The two packs are downloaded from Semgrep's registry (semgrep.dev) at each run, so the scan needs the network; they are under the Semgrep Rules License v1.0, which doesn't allow copying them into this repository, and none is. No metrics are sent (`--metrics=off`).

What it scans: the shipped app (`src`), the build, release and check scripts (`scripts`) and the vendor's own tools (`tools`: the licence generator, the HMRC sandbox regression and the import-cycle lint; the plan runner is Python, which the two packs don't read). Left out: `tests/` and `e2e/` (test code, never shipped, with made-up data and inputs that are wrong on purpose), `recovered-from-claude-chat/` (a record, never built), `node_modules/` (third-party code, which the audit gate covers, §2.7), the build's output (`out/`, `dist/`, `release/`) and `build/` (icons and installer settings). Semgrep skips what git ignores. `--timeout 30` gives a rule 30 seconds on a file, not Semgrep's 5: on 7 Dec 2026, with the machine busy, two rules timed out on `src/main/db/schema.generated.ts` (3,891 lines).

Exit status: 0 when nothing is found, printing the version, the packs and how many files were scanned where; 1 for a finding, one line each (file and line, the rule, its severity and the first sentence of its message), or for a gap in the scan: a file Semgrep could not parse at all, which it then did not scan, or a rule that timed out on a file; 2 when it can't scan, saying why: Semgrep not on the PATH (with the install line), another version (naming both, with the install line), no report (the rules not downloaded from semgrep.dev has a line of its own) or an error of Semgrep's own. None of these passes. A file Semgrep parsed but for some lines (`PartialParsing`) is listed with those lines and doesn't fail it. A finding reviewed and wrong for this code is marked with `// nosemgrep: <rule id>` on the line before it, the reason in a comment line above that (P1.16j). `tests/tools/semgrep.test.ts` holds the command, the pin, each exit and line with a stand-in for Semgrep, so it needs neither Semgrep nor the network, and runs the script with nothing on its PATH for the install line. The *Full check* runs it (P1.16l); the plain gate and the pre-commit hook don't, as a scan takes about two minutes and needs the network.

**The first scan** (7 Dec 2026, with the branch's script on the integration branch's code at `a27e714`; 991 files: `src` 966, `scripts` 18, `tools` 7) found 7, each ERROR:
- `javascript.node-crypto.security.gcm-no-tag-length.gcm-no-tag-length`, five: `createDecipheriv` for AES-256-GCM without `authTagLength`, in `src/main/backup/crypto.ts:101`, `src/main/licence/format.ts:497`, `src/main/references/vault.ts:267`, `src/main/security/field-crypto.ts:86` and `tools/licence-generator/vault.ts:53`. Fixed on `fix/gcm-tag-length`, a branch of its own; until it merges, the *Full check* fails on these five.
- `typescript.react.security.react-insecure-request.react-insecure-request`, two: the `fetch` of the app's own remote debugging address, `http://127.0.0.1:<port>/json/version`, in `scripts/release/windows-acceptance.mjs:375` and `scripts/release/windows-import-check.mjs:339`. Each script starts the app under test with that port on the same machine (P9.9a, P5.40a); the address is served only on the loopback interface and over plain http, so there is no TLS to use and nothing leaves the machine; the rule is for a web page's requests to other hosts. Marked as reviewed (P1.16j): on the line before each `fetch`, `// nosemgrep: typescript.react.security.react-insecure-request.react-insecure-request`, with the reason in a comment line above it, so the next scan (7 Dec 2026) found only the five above.

It could not parse `src/main/ipc/integrations.ts` at all, so scanned none of it: its local helper `using` (`:177`) reads to Semgrep's TypeScript parser as a `using` declaration (TypeScript 5.2), though TypeScript itself accepts it; renamed `watchOn` (P1.16k), the file parses and is scanned, with no finding. It parsed eight files but for one line each, the line `export type * from '…'` (TypeScript 5.0), which re-exports a domain module's types and holds no code to analyse: `src/shared/contracts/aml.ts:46`, `auth.ts:17`, `backup.ts:22`, `clients.ts:44`, `comms.ts:42`, `integrations.ts:32`, `licence.ts:60` and `work.ts:34`. They are listed on each run and don't fail it.

## 13. Production-readiness checklist

| Standard | Status | Evidence | GAP |
|---|---|---|---|
| Exact dependency pins and committed lockfile | current | `package.json`, `package-lock.json` | — |
| Lockfile consistent with manifest | current: the lockfile's root lists what `package.json` does (P1.6) | §2.5 | GAP-TRD-05 (closed) |
| Declared and pinned Node version | current: `engines` `>=22.22.2`, `.nvmrc` 22.22.2, read by every CI job (P1.11) | §2.6 | GAP-TRD-06 (closed) |
| No known high or critical advisories in shipped code | current: `node scripts/audit-gate.mjs --omit=dev` passes and `npm audit` lists no Electron advisory (P1.6a, P1.7; read on 5 Dec 2026, and again on 6 Dec 2026 by P1.8a); the shipped tree's two moderate advisories, both under `exceljs`, are assessed and accepted: `uuid`'s GHSA-w5hq-g745-h8pq (P1.8) and `glob`'s GHSA-c6wh-w8c3-cv3g, listed from 6 Dec 2026 (P1.8a). Until P1.8a this row named only `uuid`'s (corrected by the review of `docs/audit-gaps-6-dec`) | §2.7 | GAP-TRD-01, -02 (closed) |
| Dependency audit gate in CI | current: both steps pass in `Build` run 47030514738, on `5a30db2` (P1.10c); since P1.4a `Build` runs only when started (OD-131), and P1.16m files both steps for the *Full check* | `build.yml`'s `checks` job, straight after `npm ci`, runs two steps that fail on a high or critical advisory not on `docs/audit-exceptions.json`, by the audit gate (P1.10b, P1.10c): `node scripts/audit-gate.mjs --omit=dev`, the shipped `dependencies` (P1.12), and `node scripts/audit-gate.mjs`, the whole tree with Electron, the screen libraries Vite bundles and the build tools (P1.12a); `tests/main/release/packaging.test.ts` holds both; the list and how an advisory joins it are in §2.7 | GAP-TRD-04 (closed for the audit gate) |
| Automated dependency updates (Dependabot or Renovate) | current (P1.13) | `.github/dependabot.yml`: weekly npm and GitHub Actions updates, Electron's majors in a group of their own | GAP-TRD-04 |
| SBOM and third-party licence inventory for the installer | current: the SBOM (P4.27) and the notices (P4.27c–P4.27g), both in `Build` run 47637620776 (pass 320, on `4aa9268`) | `build.yml`'s `windows` job runs `node scripts/release/sbom.mjs release/win-unpacked release` after the checksums and keeps the CycloneDX file in the same download as the installer (§12.5); each component carries the licence npm records for it. The licence inventory a firm reads, `THIRD-PARTY-NOTICES.txt`, is written by electron-builder's `afterPack` hook (`scripts/release/notices.mjs`, §12.4, §12.5) into the folder the installer is made from, so it is installed beside the app with Electron's `LICENSE.electron.txt` and Chromium's `LICENSES.chromium.html`: every package the SBOM lists, each with its licence's full text, and in the database module's entry the code it compiles in from other projects (P4.27g); a package with no notice, or a compiled module with no entry in the script's `BUILT_IN` table, stops the packaging; the typefaces' licences are on About's Notices card. The `windows` job checks it is there and not empty (P4.27e; in run 47637620776: 225 components, 374,093 bytes, the database module's entry listing the 9 parts it compiles in; pass 320), and About's Notices card says where it is (P4.27f). This row had cited the release lane's run 47619436816 (on `f374994`, 367,344 bytes), built before P4.27g, which pass 320 does not record (corrected by the audit of 6 Dec 2026 at `5420433`). One shipped package, `buffers@0.1.1` (exceljs → unzipper → binary), states no licence anywhere and is listed as `NONE: none stated`: whether to ship it so is the owner's (OD-123, open) | GAP-TRD-04 |
| Static analysis | current: Semgrep CE 1.186.0 in the *Full check* (P1.16i to P1.16l; OD-124, changed 6 Dec 2026); its five `gcm-no-tag-length` findings are fixed on `fix/gcm-tag-length`; CodeQL removed (P1.15f) | §12.8; §12.6 item 6 | GAP-TRD-21 |
| Pre-commit hooks (secret scan, typecheck, lint, related tests) | current (the hook is local; the scan also runs in `checks`) | `.githooks/pre-commit` runs `npm run precommit` (`package.json:21`), then the tests related to the staged source files (`precommit:tests`, `:22`; P4.2), installed by `prepare` (`:34`); `--no-verify` skips it; the scan refuses PDFs (P1.3a) and, since P1.3b, other spreadsheets and CSV exports, databases, `.env` and key files, private keys and GitHub tokens, and since P1.3c a backup and a saved import report, has a test (`tests/repo/secret-scan.test.ts`, P4.1) and runs with `--all` in `checks` (P1.4, `.github/workflows/build.yml:89`) | GAP-TRD-20 (closed) |
| CI green on the release commit | gap | §12.6 | GAP-TRD-21 |
| Windows-built installer from CI | current: first recorded by P4.29 (run 47606171370, pass 316), last by pass 320 (run 47637620776, on `4aa9268`, before P4.25c's change to the code); the release commit's own waits for P4.32 | §12.4, §12.6 | GAP-TRD-22 |
| End-to-end test of the packaged app in CI | current for the smoke test (P4.25) | §12.3: the `windows` job smoke tests `release/win-unpacked/AETERNA CRM.exe` with the sandbox on (P4.25); the flows run in `checks`, on Linux and Windows, against the unpackaged build (P1.14, P4.23, P4.24) | GAP-TRD-23 |
| Test coverage measured with a floor | current (P4.3; in CI and the merge's Full check since P4.3a) | §12.2: `npm test -- --coverage`, floors on four folders in `vitest.config.ts` | GAP-TRD-24 (closed) |
| Code signing (Windows Authenticode; macOS Developer ID and notarisation) | **target** (absent) | `electron-builder.yml`; `docs/RELEASING.md` §5; PRD GAP-12 | GAP-TRD-25 |
| Signed or otherwise authenticated checksums | **target** (absent) | `SHA256SUMS.txt` is plain text | GAP-TRD-25 |
| Reproducible build provenance (build attestation) | **target** (absent) | — | GAP-TRD-25 |
| Strict TypeScript | current, with gaps | §3.2 | GAP-TRD-07 |
| Enforced architectural boundaries | current, with gaps | §4.6 | GAP-TRD-08 |
| Runtime validation of every IPC request | gap | §5.9 | GAP-TRD-09 |
| Electron security checklist: isolation, sandbox, no Node, CSP, navigation and permission lock-down, fuses, asar integrity | current, with gaps | §9.8, §9.9 | GAP-TRD-01, -11, -12 |
| Encryption at rest | current | §9.2 to §9.6 | PRD GAP-14 |
| Tamper-evident audit log | current, with a gap | §9.7 | GAP-TRD-15 |
| No telemetry; crash reports local | current | §9.14 | — |
| Secret-free logs, tested | current: `tests/main/log-leak.test.ts` (P4.9); both logs rotated at 5 MB (P4.9a, `tests/main/startup-log.test.ts`) | §9.14 | GAP-TRD-18 (closed) |
| Second factor for privileged roles | **partly current**: optional TOTP for anyone (§8.2); not required for any role; SSO and passkeys absent | `src/main/auth/totp.ts` | PRD GAP-06 |
| Request timeouts on every outbound call | current | §10.1 (30 s for Microsoft 365 and Resend, P2.6) | GAP-TRD-14 (closed) |
| Single egress register; consistent proxy support | current: the register (P2.7) and one proxy rule (OD-16; P2.8 to P2.8b) | §10.1, §10.6 | GAP-TRD-13 (closed) |
| Test hooks inert in production | current: an installed copy ignores `AETERNA_DATA_DIR` (P1.19); the start-up probe it answers opens nothing (P1.19a) | §6.1, §11 | GAP-TRD-17 (closed) |

---

## 14. GAP register

| ID | Area | Gap | Required | Severity |
|---|---|---|---|---|
| GAP-TRD-01 | Dependencies | Shipped Electron 41.2.1 has published advisories, including context-isolation and `contextBridge` bypasses fixed in 41.2.2 (`npm audit`, 28 Oct 2026). **Closed** by P1.6 (41.10.7) and P1.6a (42.11.18, no Electron advisory), with the Full check and Installer passes 245 and 246 on 42.11.18 (§2.7) | Upgrade to a patched Electron, rerun the full check and installer passes, re-verify fuses | High |
| GAP-TRD-02 | Dependencies | Shipped `nodemailer` 10.0.15 (address parser, fixed in 10.1.4) and `exceljs` 4.4.0 through `uuid` 8.3.2 carry advisories. **Closed** by P1.7 (`nodemailer` 10.2.1) and P1.8 (accepted) | `nodemailer` upgraded (P1.7); `exceljs`/`uuid` assessed and accepted, not reachable (§2.7, P1.8); `exceljs`/`glob` the same, listed from 6 Dec 2026 (§2.7, P1.8a) | Medium |
| GAP-TRD-03 | Dependencies | Dev toolchain advisories: `vite` 7.3.6, `vitest` 3.2.7 (`tinypool` critical), `extract-zip`. **Closed** by P1.9 (`vite` 7.3.8), P1.10 (`vitest` 5.1.0) and P1.6 (`extract-zip` gone from the tree) | Upgrade within compatibility | Medium |
| GAP-TRD-04 | Supply chain | No audit gate, no Dependabot or Renovate, no SBOM. **Audit gate closed** by P1.12 and P1.12a: CI's `checks` job runs the audit gate, `node scripts/audit-gate.mjs --omit=dev` (the shipped `dependencies`) and `node scripts/audit-gate.mjs` (the whole tree, since Electron and the screen libraries Vite bundles are `devDependencies` and `--omit=dev` never reaches them; §2.7). Dependabot added by P1.13. **SBOM closed** by P4.27: the `windows` job writes `scripts/release/sbom.mjs`'s CycloneDX file and keeps it with the installer (§12.5). **Notices closed** by P4.27c–P4.27g: `THIRD-PARTY-NOTICES.txt` is installed beside the app, the `windows` job checks it (run 47637620776, pass 320), About says where it is, and the database module's entry lists the code it compiles in from other projects (P4.27g). Left: `buffers@0.1.1` states no licence (§13) | The owner decides whether `buffers@0.1.1`, which states no licence, may ship (OD-123) | Medium |
| GAP-TRD-05 | Dependencies | `package-lock.json` root lists 7 renderer libraries as `dependencies`; `package.json` has them as `devDependencies`. **Closed** by P1.6, which regenerated the lockfile (§2.5) | Regenerate the lockfile | Low |
| GAP-TRD-06 | Toolchain | `engines` `>=22` looser than tool minimums (22.12, and 22.22.2 for jsdom); tests run on Electron's Node 24.14.1, outside jsdom's range; no `.nvmrc`. **Closed** by P1.11 (`>=22.22.2`, `.nvmrc`); the tests run on Node 24.19.0 since P1.6a, inside jsdom's range (§2.6) | True minimum in `engines`, `.nvmrc`, jsdom range resolved | Low |
| GAP-TRD-07 | TypeScript | No `noUncheckedIndexedAccess` (1,897 errors on 3 Dec 2026) or `exactOptionalPropertyTypes` (335), each waiting for the owner (`noImplicitReturns` on since P4.15; the `.mjs` scripts and the e2e driver type-checked in `npm run typecheck` since P4.16e) | Turn on the flags the owner adopts | Low |
| GAP-TRD-08 | Architecture | Boundaries partly lint-enforced: main-internal layering not checked (bare Node built-ins in renderer and shared, preload → main and cycles in `src/main` lint errors since P4.14 and P4.14b) | Add a layer check | Low |
| GAP-TRD-09 | IPC | No runtime request schema; validation by hand per handler | Schema per channel in `dispatch()`, or a malformed-input test over all 279 channels | Medium |
| GAP-TRD-10 | Performance | Synchronous scrypt (sign-in about 100 ms, vault about 0.5 s) and SQLite on the main thread block IPC | Async scrypt or a worker; a main-thread budget in `06_Plan` (P4.10 holds list and summary reads to 200 ms, confirmed by the owner on 3 Dec 2026, §6.4) | Low |
| GAP-TRD-11 | CSP | `style-src 'unsafe-inline'`; CSP as a meta tag only | Accepted risk (OD-15, §9.8); header with GAP-TRD-12 | Low |
| GAP-TRD-12 | Electron | Renderer served from `file://`; `grantFileProtocolExtraPrivileges` fuse on | Custom privileged scheme; fuse off | Medium |
| GAP-TRD-13 | Network | **Closed** by P2.7 (the register and its test, `src/main/app/egress.ts`, `tests/main/egress.test.ts`) and P2.8 to P2.8b (one proxy rule, OD-16, §10.6): Companies House's REST calls and stream, Graph and Resend over `net.fetch`; SMTP through Chromium's `resolveProxy` and a `CONNECT` tunnel | — | Low |
| GAP-TRD-14 | Network | **Closed** by P2.6 (§10.5): every Microsoft token, Graph and Resend call carries a 30 s `AbortSignal` | — | Low |
| GAP-TRD-15 | Audit | Hash chain unkeyed; recomputable by anyone holding the key file | HMAC with a key not beside the database, or an external anchor of the head | Medium |
| GAP-TRD-16 | Encryption | Database key in plain JSON beside the database | See PRD GAP-14 (DPAPI or OS keychain). **Closed by P1.20 and P1.20a (OD-11):** the key file is wrapped with `safeStorage` (§9.3) | Medium |
| GAP-TRD-17 | Configuration | **Closed** by P1.19 (`1e3fcac`): an installed copy ignores `AETERNA_DATA_DIR` and logs a warning (§11). The tamper check, which had relied on the variable, asks the start-up probe instead (P1.19a, P1.19b) | — | Low |
| GAP-TRD-18 | Logging | Logs and crash reports unencrypted; secret-free logging untested. **Closed** by P4.9: the leak test (`tests/main/log-leak.test.ts`) and the retention (§9.14); `startup.log` rotated as `app.log` is by P4.9a (`tests/main/startup-log.test.ts`) | — | Low |
| GAP-TRD-19 | Assistant | **Closed** by P3.21a and P3.21b (OD-17 (b), §10.4): the program on the Ollama loopback endpoint, which has no authentication, is verified as Ollama before anything but its version (`GET /api/version`, which carries no practice data) is sent | — | Low |
| GAP-TRD-20 | Process | **Closed** by P1.3 (`037f1ed`, the hook and the local scan), P1.3a (`ccbc36b`, PDFs refused), P1.4 (`9d92e38`, the scan with `--all` in `checks`) and P4.1 (`55965f5`, `tests/repo/secret-scan.test.ts`); P1.3b and P1.3c widened what it refuses (§9.15); since P4.2 (`0850353`) the hook also runs the related tests (§9.15). What is left is §9.15's gaps: `--no-verify`, a checkout without `.githooks/`, a failed `prepare`, a file renamed, zipped or encrypted past the scan; and, found by the audit of 7 Dec 2026 (pass 336), the kinds the scan doesn't yet know (P1.3d) and a `.gitignore` that lists none of the kinds it refuses (P1.3f) | — | Low |
| GAP-TRD-21 | CI | No green run after `ad83b0d`: `b054534` failed 3 SMTP tests (the certificate serial fixture, fixed by P1.2, `85f3998`), later runs not started (account billing); `push` only on `main`; actions pinned by tag; no CodeQL, and no secret scan in CI. Since: green again from run 41352615423 (1 Nov 2026, after P1.2) until billing stopped the runs (8 to 21 Nov); billing restored (OD-18), both jobs green in run 45024906666 (pass 243) and on the integration branch in 45028269469 (P1.5); every branch (P1.4); SHA pins (P1.12); CodeQL added (P1.15) but passed only once, in run 47699519278 while the repository was public for a short while on 6 Dec 2026 (pass 331), code scanning not being enabled on this private repository (§12.6 item 6); the scan in CI (P1.4). Open again for billing (6 Dec 2026, A18; jobs ran only during that public interval), for the release commit (P4.32) and for CodeQL (OD-124 (b): A18). Since 7 Dec 2026: the workflows start only by hand (OD-131; P1.4a, P9.9c), so billing, or the owner's own Windows PC, is needed only for the runs the release needs (P4.31, P4.32, P8.96); CodeQL's workflow removed (P1.15f) for Semgrep CE in the *Full check* (OD-124, changed 6 Dec 2026; P1.16i to P1.16l, §12.8), A18 closed | Restore billing or run on the owner's PC; green on the release commit; triggers; SHA pins; CodeQL (P1.15), replaced by Semgrep (P1.15f, P1.16l); the secret scan in CI (P1.4), in the *Full check* (P1.16m) | High (release) |
| GAP-TRD-22 | Release | Windows CI job never run; installers only from the Linux cross-build. Since: the job has run green and built one (run 45028269469, P1.5), and one is recorded with its SHA-256 (run 47606171370, P4.29, pass 316; the last, run 47637620776, pass 320); the checks run on `windows-latest` on every push (P4.24). Open for the release commit's own (P4.32) | Build, check and record a Windows-runner installer before publishing | High (release) |
| GAP-TRD-23 | Testing | The smoke test and the e2e flows run in CI (`checks`, on Linux and Windows; P1.14, P4.23, P4.24), but only against the unpackaged app (`--no-sandbox` as root on Linux). **Closed** for the smoke test by P4.25: the `windows` job smoke tests `release/win-unpacked/AETERNA CRM.exe` with the sandbox on (§12.3) | Packaged-app smoke on Windows in CI, sandbox on | Medium |
| GAP-TRD-24 | Testing | **Closed** by P4.3: `@vitest/coverage-v8` measures coverage on `npm test -- --coverage`, with floors on `src/main/access`, `src/main/security`, `src/main/db` and `src/shared/domain` (§12.2); the `checks` job and the merge's Full check are held to them (P4.3a) | — | Low |
| GAP-TRD-25 | Release | Unsigned installer and app; plain checksums; no provenance; macOS not built (PRD GAP-12) | Code signing when a certificate exists; signed checksums or attestation | High (public release) |
| GAP-TRD-26 | Packaging | **Closed** by P4.26 (§12.4): `prebuild-install` and the 19 packages only it needs are left out of `app.asar` in `files`, each by name, and `tests/main/release/asar-contents.test.ts` holds the list to `package-lock.json` | — | Low |
| GAP-TRD-27 | Documentation | `public-keys.ts:10-14` comment says no key is configured; `docs/ARCHITECTURE.md` lists a `preferences` store that doesn't exist and omits the `1150` analytics migration range | Correct the comment and fold the corrections into the numbered set | Low |
| GAP-TRD-28 | Integrations | `pruneApiLog()` (`integrations/hmrc/api-log.ts`) is never scheduled, so `hmrc_api_log` keeps rows past its 24 months (§10.7.6) | Run it from a background job | Low |
