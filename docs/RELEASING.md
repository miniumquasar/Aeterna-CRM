# Releasing AETERNA CRM — building, checking and publishing a version

For the vendor. A release is the Windows installer, `AETERNA CRM Setup <version>.exe`, with its checksum in `SHA256SUMS.txt`, put on the download page. Firms install it over the version they have; their data stays (see [INSTALLING.md](INSTALLING.md)).

## 1. Before building

1. **The version.** Raise `"version"` in `package.json`: the last number for fixes (1.0.1), the middle one for new features (1.1.0). The installer's name, About and the title bar follow it.
2. **What's new.** Add the release at the top of `WHATS_NEW` in `src/renderer/src/screens/about/guides.ts`. About and help shows it.
3. **Released migrations.** Add each migration this release ships for the first time to `tests/fixtures/released-migrations.json`: a new entry at the end of `releases` with the version, and each migration's id, file and SHA-256 (`sha256sum` of the file as committed). Commit it on its own as `chore(db): …`. From then on `tests/main/migration-rules.test.ts` fails if one of them is edited, moved or renamed (`docs/05_Schema.md` §4.3).
4. **Bank holidays.** Refresh the bank-holiday list from GOV.UK's file; it must reach 31 December of the year after the release. Copy the `england-and-wales` division of `https://www.gov.uk/bank-holidays.json` into `src/shared/domain/bank-holidays.ts` (dates as GOV.UK gives them, substitute days included), move `BANK_HOLIDAYS_LISTED_UNTIL` and the header's "read on" date, and move `MUST_COVER_UNTIL` in `tests/main/integrations/hmrc/bank-holidays.test.ts` to 31 December of the year after the release. The app never fetches the file itself (07 §27.4, P8.41a).
5. **Checks:** `npm run build` (typecheck, lint, every test, the production build), then `npm run smoke`.

Two names must never change, because upgrades and the data folder depend on them:

- `appId: uk.co.bitopi.aeternacrm` (`electron-builder.yml`, from `src/shared/product.ts`): the installer recognises an earlier install by it;
- `productName: AETERNA CRM` (`electron-builder.yml` and `package.json`): the data folder, `%APPDATA%\AETERNA CRM`, is named after it.

## 2. Building

**On GitHub (the normal way).** Commit, then tag the version and push the tag:

```
git tag v1.0.1
git push origin v1.0.1
```

The *Build* workflow (`.github/workflows/build.yml`), about 15 minutes:

1. checks on Linux: the two dependency audits, of the shipped dependencies and of the whole tree, by the audit gate (`node scripts/audit-gate.mjs --omit=dev`
   and `node scripts/audit-gate.mjs`), which fail on a high or critical advisory not on `docs/audit-exceptions.json` (an assessed advisory goes on that list,
   `04_TRD.md` §2.7, and no step is lowered to `critical`); then the secret scan, typecheck, lint, every test, the app build and the smoke test;
2. on a Windows machine: the checks again, the production build, the installer (`npx electron-builder --win`), then the checks on the result — the app and its database module are x64 builds, the fuses are set, and the packaged app refuses an edited archive (`scripts/release/asar-tamper-check.mjs`);
3. `SHA256SUMS.txt`, and the installer kept as the run's download (Actions → the run → *Artifacts* → `AETERNA-CRM-windows-x64`) for 30 days.

Every push to `main` and every pull request runs the checks only. A run started by hand (Actions → Build → *Run workflow*) builds the installer too.

**On a Windows PC:** Node.js 22 and the Visual Studio Build Tools (C++), then `npm ci` and `npm run dist:win`. The installer and `SHA256SUMS.txt` land in `release/`.

**On Linux (a test installer, unsigned):** `npm run dist:win:linux`. The database module is native, and a Linux checkout holds its Linux build, so the script stages a copy of the project in `release/.win-stage`, fetches the module's ready-made Windows x64 build there with `prebuild-install --runtime electron --target <Electron's version> --platform win32 --arch x64`, and runs electron-builder on the copy with `npmRebuild` off. The real `node_modules` is never touched. It then checks the packaged module is a Windows x64 build listed as unpacked in `app.asar`, reads the fuses back from the packaged exe, and writes the checksums. The result is the same installer the Windows machine makes, except that the app's exe keeps Electron's own icon and version details unless electron-builder's Wine toolset could run (see the script's notes); the installer itself has the app's icon and pages either way. Use it to try the installer; publish the Windows machine's.

**The icons.** All come from one piece of artwork, `build/icon.svg`. After changing it, `npm run icons` draws it with Electron off screen and writes `build/icon.png` (1024 px), `build/icon.ico` (16 to 256 px, each drawn at its own size), `build/icon.icns` (the tile on Apple's grid), and the installer's sidebar and header pictures. Check them in: a normal build never runs it.

## 3. Checking a build before publishing it

Before the first release, and for any big change, try it by hand on a clean Windows 10 and a Windows 11 computer (or virtual machines):

1. **Install** for *Only for me*: SmartScreen's *More info → Run anyway*, the pages, shortcuts on the desktop and in the Start menu, the app starting at the end.
2. **First run:** the setup wizard; import a made-up workbook; make a backup; check the spelling checker underlines a misspelt word in a note with the computer offline.
3. **Upgrade:** install the previous release, add a client, then run the new installer over it. The client is still there, and so is the licence or trial.
4. **Uninstall, keeping the data:** reinstall afterwards; everything is still there.
5. **Uninstall, removing the data:** tick *Also remove my data*, confirm; `%APPDATA%\AETERNA CRM` is gone; a reinstall starts at the setup wizard and the trial doesn't restart.
6. **Tamper check** (the workflow runs it too): `npm run dist:unpack`, then `node scripts/release/asar-tamper-check.mjs release/win-unpacked`. It copies the build to a temporary folder and starts the copy twice with a start-up probe: first untouched, when the app must answer before it opens anything and then stop; then with one byte changed, when it must not answer at all. No data folder is opened or made and no trial is started, so it is safe on a PC that holds a practice's data. Build first, as here: the check refuses a build that has no probe (one built from the code as it was before 16 November 2026) rather than start it, because that build would open the PC's own data folder.
7. **Fuses:** `node scripts/release/fuses.mjs "release/win-unpacked/AETERNA CRM.exe"`.

## 4. Publishing

1. Download the run's artifact, and put the installer on the download page with its SHA-256 from `SHA256SUMS.txt` and the release notes (what's new, from step 1).
2. Keep earlier installers available for a while, in case a firm needs to go back. Going back to an earlier version over a database a newer version has changed isn't supported: restore the backup made before the upgrade instead.
3. Tell firms on a licence: the email can say *Make a backup, close AETERNA CRM, run the new installer; your data stays*.

## 5. Signing, when there is a certificate

Unsigned for now, as decided: Windows shows SmartScreen's warning until a certificate is used and the app builds a reputation. Everything else is ready.

- **Windows.** Buy an OV or EV code-signing certificate in the vendor's name. Since 2023 their keys live on a hardware token or in a cloud signing service, not in a file you can copy, so how it plugs in depends on the one bought:
  - a certificate as a `.pfx` file: add the repository secrets `WIN_CSC_LINK` (the file, base64) and `WIN_CSC_KEY_PASSWORD`; the workflow already passes them on, and electron-builder signs the app and the installer;
  - a hardware token on a Windows build PC: `win.signtoolOptions` (`certificateSubjectName` or `certificateSha1`) in `electron-builder.yml`, and build on that PC;
  - Azure Trusted Signing: `win.azureSignOptions` in `electron-builder.yml`, with its secrets in the workflow.

  An EV certificate removes the SmartScreen warning at once; an OV certificate removes it as downloads build up a reputation.
- **macOS.** Join the Apple Developer Program, create a *Developer ID Application* certificate, and add the secrets `MAC_CSC_LINK`, `MAC_CSC_KEY_PASSWORD`, `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD` and `APPLE_TEAM_ID`. Turn the workflow's `mac` job on (its `if:`). The next tagged build signs and notarises both disk images (hardened runtime, `build/entitlements.mac.plist`). Without the secrets the Mac build is signed ad hoc (`build/mac-unsigned.yml`): Apple silicon runs it, and each Mac allows it once in System Settings → Privacy & Security.

## 6. What the installer does

Set in `electron-builder.yml` (`nsis:`) and `build/installer.nsh`:

- pages: welcome, who it's for (*Only for me* to start with: no administrator), where, then a finish page that can start the app;
- shortcuts on the desktop and in the Start menu;
- an upgrade (the new installer run over the old version) shows the existing install's answers, replaces the app in place and keeps the data: the old version's uninstaller runs silently with `--updated`, which skips the data page and never removes data;
- uninstalling keeps the data unless *Also remove my data* is ticked and confirmed; a silent uninstall (`/S`) keeps it unless `--delete-app-data` is given; the trial's record in the registry always stays;
- full installers only: no update feed, no differential files (`publish: null`).

## 7. What protects the installed app

`electron-builder.yml` sets Electron's fuses in the packaged binary: the app can't be run as plain Node, `NODE_OPTIONS` and `--inspect` are ignored, only `app.asar` is loaded, and an edited `app.asar` refuses to start (the integrity check). Cookie encryption stays off: the app keeps no cookies. `scripts/release/fuses.mjs` reads them back from a built exe, and the tamper check proves the integrity refusal on Windows and the Mac (Linux has no such check).

The tamper check tells whether a copy's own code ran by asking it: started with `--aeterna-startup-probe=<token>`, the app writes one line holding the token and stops before start-up step 1 (`src/main/app/startup-probe.ts`). A copy of the build must answer while it is untouched, which is the control, and must not once one byte of its `app.asar` has been changed. It never uses `AETERNA_DATA_DIR`, which an installed copy ignores, and nothing else that checks a packaged copy may rely on that variable either. On Linux the edited copy answers, and the result is reported as not applicable.

The spelling checker never downloads a dictionary: `build/dictionaries/en-GB-10-1.bdic` ships in `resources/dictionaries` and is copied into the profile at start-up, with downloads pointed at the computer itself (`src/main/release/spellcheck.ts`). After raising the Electron version, fetch that version's `hunspell_dictionaries.zip` from Electron's releases and replace the file if it changed.

## 8. A security incident

HMRC's terms of use for software that calls its APIs ask the vendor to tell HMRC within 72 hours of a security incident, and UK data protection law asks whoever controls the personal data to tell the Information Commissioner's Office (ICO) within 72 hours of becoming aware of a personal data breach, unless it is unlikely to put anyone at risk. The two clocks are separate and both start when the incident is first known, not when it is understood. This section is the vendor's side; the practice's side is [ADMIN-GUIDE.md](ADMIN-GUIDE.md) §8a.

**What counts.** Anything that may have let someone outside the practice read, change or lose data the app holds or sends, or use the practice's HMRC connection: a lost or stolen PC, backup, recovery sheet or `database-key.json`; a leaked HMRC client secret, licence signing key or its passphrase; a published installer that was tampered with or that carries a flaw exposing data; a secret or real client data found in the repository, a build log or a support email.

**The steps, in order.**

1. **Write down when it was first known,** who noticed it and what is known so far. Both 72-hour deadlines run from this time.
2. **Contain it.** For a leaked HMRC client secret, generate a new one on the Developer Hub, delete the old one, and issue each affected practice a licence update carrying the new sealed secret ([HMRC.md](HMRC.md) §8). For a leaked licence signing key, stop issuing with it and release a build that trusts a new key (`src/main/licence/public-keys.ts`). For a bad installer, take it off the download page and publish the earlier one with its SHA-256 (§4). For a secret in the repository, rotate it first, then remove it: removing it doesn't make it secret again.
3. **Raise a ticket with HMRC within 72 hours.** Use the Developer Hub's support form (*Support* on <https://developer.service.hmrc.gov.uk>), signed in as the vendor, naming the production application. Say what happened, when it was first known, which HMRC APIs and which kinds of data are involved, how many practices and roughly how many of their clients, and what has been done. Send what is known within the 72 hours and add to the ticket later; don't wait for the full picture.
4. **Report to the ICO within 72 hours, where a report is due.** The practice controls its clients' data, so a breach of that data is the practice's to report (<https://ico.org.uk/for-organisations/report-a-breach/>); tell the practice at once and give it what it needs for the report. The vendor reports a breach of the data it controls itself, such as its customer and licence records. If the report can't be complete in 72 hours, the ICO takes it in stages; if the decision is not to report, record why.
5. **Tell the practices affected,** in plain words: what happened, what they should do (reconnect to HMRC, install a release, keep backups out of reach), and that they may have their own report to make. Leave clients' details out of the email.
6. **Keep a record** of the incident, the times, the HMRC ticket's reference, the ICO's reference if any, and what was changed afterwards. Keep it outside the repository; it may hold details that must not be published.

Never put the secret itself, a passphrase or real client data in the HMRC ticket, the ICO report, an email, the repository or a chat.
