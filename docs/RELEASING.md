# Releasing AETERNA CRM — building, checking and publishing a version

For the vendor. A release is four installers — Windows x64 and ARM64, and the Mac for Apple silicon and Intel — with their checksums, put on the download page. Firms install the one for their computer over the version they have; their data stays (see [INSTALLING.md](INSTALLING.md)).

The source is in the private repository `miniumquasar/Aeterna-CRM`. GitHub builds everything; nothing needs building on your own PC.

## 1. Before building

1. **The version.** Raise `"version"` in `package.json`: the last number for fixes (5.0.1), the middle one for new features (5.1.0). The installer's name, About and the title bar follow it.
2. **What's new.** Add the release at the top of `WHATS_NEW` in `src/renderer/src/screens/crm/help/guides.ts`. About and help shows it.
3. **The trust file.** In the Licence Desk, *Releases → Save the trust file…*, as `src/main/licence/public-keys.ts`. It carries your signing keys and every key withdrawn since (refunds, leaks, replacements), so this release honours them ([LICENSING.md](LICENSING.md)). The first release must have it: an app built without a signing key accepts no licence key at all.
4. **Checks on your PC:** `npm run build` (typecheck, lint, every test, the production build). With the real workbook's path in `CRM_TEST_WORKBOOK`, the real-workbook tests run too.

Two names must never change, because upgrades and the data folder depend on them:
- `appId: uk.co.bitopi.aeternacrm` (`electron-builder.yml`): the installer recognises an earlier install by it;
- `productName: AETERNA CRM` (`electron-builder.yml` and `package.json`): the data folder, `%APPDATA%\AETERNA CRM`, is named after it.

## 2. Building

**On GitHub (the normal way).** Commit, then tag the version and push the tag:

```
git tag v5.0.1
git push origin v5.0.1
```

The *Build* workflow (`.github/workflows/build.yml`), about 25 minutes:
1. checks: typecheck, lint, every test, and a scan of every commit for keys, passwords and tokens;
2. builds both Windows installers on a Windows machine, and both Mac disk images on an Apple silicon Mac, checking each app and its database module are for the right processor, and that each refuses an edited archive;
3. installs, starts and uninstalls the ARM64 installer on a Windows ARM machine, and starts the Intel app from its disk image on an Intel Mac;
4. puts the four installers, and `SHA256SUMS.txt` with their checksums, in the version's **draft release** (the repository's *Releases* page). Nothing is public: the repository is private, and the draft is only a draft.

It also builds the Licence Desk for Windows and the Mac, into a draft release of its own called **licence-desk** (*AETERNA Licence Desk (vendor only, never publish)*). Those are yours only: never publish that draft, and never put the Desk in the app's release.

The installers go into releases rather than the run's own downloads (*Artifacts*), because a private repository's storage for those downloads (500 MB on GitHub Free) holds only a few sets of installers.

Every push to `main` runs the checks and the scan only. A run started by hand (Actions → Build → *Run workflow*) builds everything too, into a draft release called **latest-build** that each such run replaces: for trying a build before tagging it, never for firms.

The private repository's build time comes from your GitHub plan's monthly minutes (2,000 on GitHub Free). Mac minutes count ten times and Windows minutes twice, and each job is rounded up to the minute, so one full build uses about 90 of them: roughly twenty full builds a month.

**On your own computer**, if ever needed: Node.js 22, then `npm ci` and `npm run build:win` on Windows (both installers) or `npm run build:mac` on a Mac (both disk images). They land in `release/`.

## 3. Checking a build before publishing it

The workflow's start checks cover a fresh install on each kind of machine. Before the first release, and for any big change, also try it by hand on a clean Windows 10 and a Windows 11 computer (or virtual machines), and on a Mac:

1. **Install** for *Only for me*: SmartScreen's *More info → Run anyway*, the pages, shortcuts on the desktop and in the Start menu, the app starting at the end.
2. **First run:** the setup wizard; import the made-up workbook; make a backup.
3. **Upgrade:** install the previous release, add a client, then run the new installer over it. The client is still there, and so is the licence or trial.
4. **Uninstall, keeping the data:** reinstall afterwards; everything is still there.
5. **Uninstall, removing the data:** tick *Also remove my data*, confirm; `%APPDATA%\AETERNA CRM` is gone; a reinstall starts at the setup wizard and the trial doesn't restart.
6. **Tamper check** (the workflow runs it too): `node scripts/asar-tamper-check.mjs release/win-unpacked`.
7. **On a Mac:** open the disk image, drag the app to Applications, allow it once in System Settings → Privacy & Security → *Open Anyway*, and go through steps 2 to 4.

## 4. Publishing

1. Download the draft release's files (Releases → the draft → *Assets*), and put the four installers on the download page, each with its SHA-256 from `SHA256SUMS.txt`, and the release notes (what's new, from step 1). Then publish the draft, or delete it: the repository stays private either way.
2. Keep earlier installers available for a while, in case a firm needs to go back. Going back to an earlier version over a database a newer version has changed isn't supported: restore the backup made before the upgrade instead.
3. Tell firms on a licence: the email can say *Close AETERNA CRM, run the new installer; your data stays*.

## 5. Signing, when there is a certificate

Unsigned for now, as decided: Windows shows SmartScreen's warning until a certificate is used and the app builds a reputation. Everything else is ready.

- **Windows.** Buy an OV or EV code-signing certificate in the vendor's name. Since 2023 their keys live on a hardware token or in a cloud signing service, not in a file you can copy, so how it plugs in depends on the one bought:
  - a certificate as a `.pfx` file: add the repository secrets `WIN_CSC_LINK` (the file, base64) and `WIN_CSC_KEY_PASSWORD`; the workflow already passes them on, and electron-builder signs the app and the installer;
  - a hardware token on a Windows build PC: `win.signtoolOptions` (`certificateSubjectName` or `certificateSha1`) in `electron-builder.yml`, and build on that PC;
  - Azure Trusted Signing: `win.azureSignOptions` in `electron-builder.yml`, with its secrets in the workflow.

  An EV certificate removes the SmartScreen warning at once; an OV certificate removes it as downloads build up a reputation.
- **macOS.** Join the Apple Developer Program ($99 a year), create a *Developer ID Application* certificate, and add the secrets `MAC_CSC_LINK`, `MAC_CSC_KEY_PASSWORD`, `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD` and `APPLE_TEAM_ID`. The next tagged build signs and notarises both disk images (hardened runtime, `build/entitlements.mac.plist`), and the *Open Anyway* step goes. Without the secrets the Mac build is signed ad hoc (`build/mac-unsigned.yml`): Apple silicon runs it, and each Mac allows it once in System Settings → Privacy & Security.

## 6. The icons and installer pictures

All are made from one picture, `build/icon-source.jpg` (1024 × 1024), with an amber copy for the Licence Desk in `build/desk/`. After changing it:

```
npm run icons
```

It needs Python 3 and Pillow (`pip install pillow`). It writes `build/icon.ico` (16 to 256 px, with the small sizes closer in on the crystal so they still read), `build/icon.icns`, `build/icon.png`, the installer's sidebar and header pictures, and `resources/icon.png` (the window's icon on Linux). Check them in.

## 7. What the installer does

Set in `electron-builder.yml` (`nsis:`) and `build/installer.nsh`:
- pages: welcome, who it's for (*Only for me* to start with: no administrator), where, then a finish page that can start the app;
- shortcuts on the desktop and in the Start menu;
- an upgrade (the new installer run over the old version) shows the existing install's answers, replaces the app in place and keeps the data: the old version's uninstaller runs silently with `--updated`, which skips the data page and never removes data;
- uninstalling keeps the data unless *Also remove my data* is ticked and confirmed; a silent uninstall (`/S`) keeps it unless `--delete-app-data` is given; the trial's record in the registry always stays;
- full installers only: no update feed, no differential files (`publish: null`).
