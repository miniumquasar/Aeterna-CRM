# Releasing AETERNA CRM — building, checking and publishing a version

For the vendor. A release is the Windows installer, `AETERNA CRM Setup <version>.exe`, with its checksum in `SHA256SUMS.txt`, put on the download page. Firms install it over the version they have; their data stays (see [INSTALLING.md](INSTALLING.md)).

## 1. Before building

1. **The version.** Raise `"version"` in `package.json`: the last number for fixes (1.0.1), the middle one for new features (1.1.0). The installer's name, About and the title bar follow it.
2. **What's new.** Add the release at the top of `WHATS_NEW` in `src/renderer/src/screens/about/guides.ts`. About and help shows it.
3. **Released migrations.** Add each migration this release ships for the first time to `tests/fixtures/released-migrations.json`: a new entry at the end of `releases` with the version, and each migration's id, file and SHA-256 (`sha256sum` of the file as committed). Commit it on its own as `chore(db): …`. From then on `tests/main/migration-rules.test.ts` fails if one of them is edited, moved or renamed (`docs/05_Schema.md` §4.3).
4. **Bank holidays.** Refresh the bank-holiday list from GOV.UK's file; it must reach 31 December of the year after the release. Copy the `england-and-wales` division of `https://www.gov.uk/bank-holidays.json` into `src/shared/domain/bank-holidays.ts` (dates as GOV.UK gives them, substitute days included), move `BANK_HOLIDAYS_LISTED_UNTIL` and the header's "read on" date, and move `MUST_COVER_UNTIL` in `tests/main/integrations/hmrc/bank-holidays.test.ts` to 31 December of the year after the release. The app never fetches the file itself (07 §27.4, P8.41a).
5. **Checks:** `npm run build` (typecheck, lint, every test, the production build), then `npm run budget` (the renderer's size budget, `04_TRD.md` §12.7) and `npm run smoke`.

Two names must never change, because upgrades and the data folder depend on them:

- `appId: uk.co.bitopi.aeternacrm` (`electron-builder.yml`, from `src/shared/product.ts`): the installer recognises an earlier install by it;
- `productName: AETERNA CRM` (`electron-builder.yml` and `package.json`): the data folder, `%APPDATA%\AETERNA CRM`, is named after it.

## 2. Building

**On GitHub (the normal way).** Commit, then tag the version and push the tag:

```
git tag v1.0.1
git push origin v1.0.1
```

The *Build* workflow (`.github/workflows/build.yml`), about half an hour for the checks (they run on Linux and on Windows at once: about 15 minutes on Linux, 25 to 30 on Windows, which may take 45), and about an hour with the installer, which starts when both have passed (53 minutes in run 47584632797, December 2026):

1. the checks, on Linux and on Windows, each running to the end whatever the other does: the two dependency audits, of the shipped dependencies and of the whole tree, by the audit gate (`node scripts/audit-gate.mjs --omit=dev`
   and `node scripts/audit-gate.mjs`), which fail on a high or critical advisory not on `docs/audit-exceptions.json` (an assessed advisory goes on that list,
   `04_TRD.md` §2.7, and no step is lowered to `critical`); then the secret scan, typecheck, lint, every test, held to the coverage floors (`npm test -- --coverage`,
   `04_TRD.md` §12.2), the app build and its size budget (`npm run budget`, `04_TRD.md` §12.7), and the smoke test and the end-to-end flows (`npm run smoke -- --flows`, `04_TRD.md` §12.3; under xvfb on Linux);
2. on a Windows machine: the checks again, the production build, the installer (`npx electron-builder --win`, which writes the third-party notices, `THIRD-PARTY-NOTICES.txt`, into the app's folder before making the installer, so they are installed beside the app: every package the installer ships, the same list as the SBOM, each with its licence and the licence's text where it has one, and the code the database module compiles in from other projects with its licences; the typefaces' licences are on About; `scripts/release/notices.mjs`, `04_TRD.md` §12.5; a package with no licence id, no licence file and no entry in the script's settled table, or whose licence has no standard text in the script, or a compiled module its table of built-in code doesn't cover, stops the build, as `04_TRD.md` §12.5 lists; `buffers@0.1.1`, which states no licence, ships settled there as `NONE`, OD-123, open), then the checks on the result — the app and its database module are x64 builds, the fuses are set, the app's folder holds the notices and they are not empty, the smoke test passes on the packaged app with Chromium's sandbox on (`AETERNA_SMOKE_EXE`, `04_TRD.md` §12.3), and the packaged app refuses an edited archive (`scripts/release/asar-tamper-check.mjs`);
3. `SHA256SUMS.txt`, then the SBOM, `AETERNA CRM <version> SBOM.cdx.json` (CycloneDX: every package the installer ships, each with its version, licence and hash as npm records them; `scripts/release/sbom.mjs`, `04_TRD.md` §12.5), and the three kept as one download of the run (Actions → the run → *Artifacts* → `AETERNA-CRM-windows-x64`) for 30 days.

Since OD-131 (the owner, 6 December 2026: "Local only (Recommended)") the workflow starts only when started (P1.4a): by a pushed `v*` tag, as above; by hand (Actions → *Build* → *Run workflow*, or `gh workflow run build.yml --ref <branch>`), which builds the installer unless *Build the installer* is unticked; or by a push to the branch `ci/build` (`git push origin <commit>:refs/heads/ci/build`; delete the branch on GitHub first if it holds other commits, and never force-push), which builds the installer too. A push to any other branch and a pull request start nothing: until P1.4a each ran the checks, on both. The *Windows acceptance* workflow starts the same way, by hand or by a push to `ci/windows-acceptance` (P9.9c).

**GitHub's machines need the account's billing.** From about 18:19 UTC on 6 December 2026 GitHub refuses every job of this private repository before it starts ("recent account payments have failed or your spending limit needs to be increased"), so none of the above runs until the owner fixes the payment. Until then the installer and its checks come from a Windows PC, below, and the checks before every merge are the *Full check* in the session (`npm run gate -- --full`), the gate whatever GitHub does. The *Full check* ends with Semgrep CE's scan of the app, the scripts and the tools (`npm run semgrep`, `04_TRD.md` §12.8; OD-124): CodeQL's workflow is removed (P1.15f), because code scanning needs a paid GitHub product on a private repository and CodeQL's terms a paid licence for code that isn't open source. Semgrep CE is installed apart from the app: `python -m pip install semgrep==1.186.0` (or `pipx install semgrep==1.186.0`).

**On a Windows PC:** Node.js 22, the Visual Studio Build Tools (C++) and Git for Windows installed for all users (`npm run dist:win` runs the tests, and `tests/main/release/notices.test.ts` runs the Windows job's notices step with its bash, `C:\Program Files\Git\bin\bash.exe`, as GitHub's runner does), then `npm ci` and `npm run dist:win`. The installer and `SHA256SUMS.txt` land in `release/`.

**On Linux (a test installer, unsigned):** `npm run dist:win:linux`. The database module is native, and a Linux checkout holds its Linux build, so the script stages a copy of the project in `release/.win-stage`, fetches the module's ready-made Windows x64 build there with `prebuild-install --runtime electron --target <Electron's version> --platform win32 --arch x64`, and runs electron-builder on the copy with `npmRebuild` off. The real `node_modules` is never touched. The third-party notices are written into `release/win-unpacked` as on Windows. It then checks the packaged module is a Windows x64 build listed as unpacked in `app.asar`, reads the fuses back from the packaged exe, and writes the checksums. The result is the same installer the Windows machine makes, except that the app's exe keeps Electron's own icon and version details unless electron-builder's Wine toolset could run (see the script's notes); the installer itself has the app's icon and pages either way. Use it to try the installer; publish the Windows machine's.

**Building the Mac app on a Mac** (block 9G, OD-132: one app, for Apple silicon, signed ad hoc until there is an Apple Developer ID). On the Mac itself: a cloud session can't reach a folder on the Mac.

1. **What the Mac needs.** An Apple-silicon Mac with macOS 12 or later, and Node.js 22.22.2 or later for arm64 (`package.json`'s `engines`). `codesign` and `hdiutil` are part of macOS itself (`/usr/bin`). The Xcode Command Line Tools (`xcode-select --install`) give git and a compiler; the compiler is needed only if the database module's ready-made build can't be fetched.
2. **The code.** Clone the repository, or unzip the copy of the code the session sends you (one commit of the integration branch, with its `.git`).
3. **`npm ci`**, in that folder. It fetches Electron's Mac build and the database module's ready-made build for Electron on Apple silicon.
4. **`npm run dist:mac`.** It runs typecheck and lint, builds the app (`electron-vite build`), packages one disk image for arm64 with `build/mac-unsigned.yml` (`electron-builder --config build/mac-unsigned.yml --mac --arm64 --publish never`), checks the app (`scripts/release/mac-app-check.mjs`: the program and the database module are arm64 builds, the fuses are set, `Info.plist` is this app's, its hash of `app.asar` is the archive's, the notices are there, and `codesign --verify --deep --strict` passes) and writes the checksums. It signs ad hoc with Apple's own `codesign` (through electron-builder), so a Claude Code session on the Mac runs it only with the owner's yes; without that yes he runs it himself (OD-132 (4)). It does not run the tests: the suite has never run on a Mac, so the *Full check* on Linux is the gate, and the Mac checklist records one `npm test` run there (P9.69).
5. **What it makes.** `release/AETERNA CRM <version> arm64.dmg`, the app itself in `release/mac-arm64/AETERNA CRM.app`, and `release/SHA256SUMS.txt`. Open the disk image and drag the app to Applications. A copy built on the same Mac carries no quarantine flag, so it should open without the *Open Anyway* step a downloaded copy needs ([INSTALLING.md](INSTALLING.md), *On a Mac*).

This is not a release: no buyer gets the Mac app until it is signed and notarised (§5; A13 in `06_Plan.md`). `npm run release:mac-check` runs the app check alone, on `release/mac-arm64/AETERNA CRM.app` or on the `.app` whose path it is given.

**Building the Mac app here (on Linux, unsigned):** `npm run dist:mac:linux` (`scripts/release/build-mac-on-linux.mjs`, `04_TRD.md` §12.5). Linux can put the whole app together but can't finish it: `codesign` and `hdiutil` are parts of macOS, so the result is unsigned and there is no disk image. It is for trying the app on the vendor's own Mac before a build is made there.

1. **What it needs.** About 700 MB of free disk. The first run downloads Electron's Mac build for Apple silicon (a zip of about 121 MB, kept in `~/.cache/electron`) and the database module's ready-made Mac build; both are data the script copies and reads.
2. **What it does.** It builds the app (`electron-vite build`), stages a copy of the project in `release/.mac-stage` as the Windows script does in `release/.win-stage`, fetches the database module's Mac arm64 build into the copy, and runs `electron-builder --mac dir --arm64` there. The real `node_modules` is never touched: the script checks that its database module is still the Linux build, byte for byte. It then checks the app by its files (`mac-app-check.mjs`, and that every Mach-O file in it is for arm64 alone) and packs it.
3. **What it never does.** It signs nothing, even if a signing tool is on the PATH; it starts no Mac program and nothing it downloaded. It starts `npx`, Node and `/usr/bin/tar`, and refuses any other program.
4. **What it makes.** `release/mac-arm64/AETERNA CRM.app`, and the same app packed as `release/AETERNA CRM <version> arm64 unsigned.tar.gz` (about 117 MB) with `release/AETERNA CRM <version> arm64 unsigned.tar.gz.sha256` beside it. `SHA256SUMS.txt` is not touched.
5. **Getting it to the Mac.** Send both files: as a file in the Claude app, with the SHA-256 written in the message too. If the tarball is too large to send that way, a draft pre-release on the private repository, only with the owner's yes; or build on the Mac instead (above).
6. **On the Mac, by the owner's hand.** In Terminal, in the folder holding the two files (the script prints these lines; [INSTALLING.md](INSTALLING.md), *On a Mac*, explains each):

   ```
   shasum -a 256 -c "AETERNA CRM <version> arm64 unsigned.tar.gz.sha256"
   tar -xzf "AETERNA CRM <version> arm64 unsigned.tar.gz"
   xattr -cr "AETERNA CRM.app" && codesign --force --deep --sign - "AETERNA CRM.app" && codesign --verify --deep --strict "AETERNA CRM.app"
   ```

   Then move **AETERNA CRM** to Applications. Until the `codesign` line has run the app is closed by macOS as it starts: setting the fuses changes the Electron Framework after Electron's own build signed it, and Apple silicon runs nothing whose signature fails. Every new build needs the lines again. No session on Linux signs, downloads a signing tool or runs a Mac program (OD-132 (4)).

Like the build on a Mac, this is not a release. The Mac checklist (§3b) is run on the app either route makes.

**The tamper check and the SBOM for the Mac app.** Both run from the folder that holds the code (a source checkout or the unzipped copy), not from the installed app.

- **The tamper check, on the Mac only:** `npm run release:tamper-check -- release/mac-arm64`. With no folder it looks there on a Mac; it also takes the `.app`'s own path, and it refuses a folder holding more than one `.app` rather than check one by guess. It copies the app to a temporary folder and starts the copy twice, as §3's step 6 says, so it needs the Mac: it starts the app. It never runs on Linux against a Mac build, where it stops with `No app executable in …` and starts nothing. It signs nothing.
- **The SBOM, on any system that holds the built app and an installed `node_modules`:** `node scripts/release/sbom.mjs "release/mac-arm64/AETERNA CRM.app" release` (or `release/mac-arm64`, the folder holding the one `.app`). It only reads the app's archive.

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

A release candidate takes the full checklist in §3a instead, on both Windows versions, with its results recorded.

## 3a. The real-Windows checklist: install, upgrade and uninstall

Some things can't be settled by reading the code or by a test on Linux: what Windows says about an unsigned installer, whether the app comes back by itself after a restore, whether an edited `app.asar` is refused, whether the database key is tied to the Windows account, what an uninstall leaves, and whether Companies House and Ollama answer the installed app. This checklist settles them by hand. Run all of it on **Windows 10 (22H2) and on Windows 11, both 64-bit (x64)**, before a release is published, and record each run (*Recording a run*, below).

### Before you start

- **What the automated run doesn't do.** The *Windows acceptance* workflow (`.github/workflows/windows-acceptance.yml`, `scripts/release/windows-acceptance.mjs`) installs the installer silently on GitHub's Windows Server machine and checks the first-run wizard, a restart and a silent uninstall; then `scripts/release/windows-import-check.mjs` takes §3's import items (P5.40a): it installs afresh, imports the made-up workbook `tests/fixtures/workbook.ts` writes at the wizard's Import step (choosing it in Windows' Open dialog through UI Automation), runs the installer over the app, and imports the workbook again from the Import screen. It sees no SmartScreen prompt, no installer page, no second account, no printer and no live service, and it isn't Windows 10 or 11, so it doesn't replace this list.
- **The installer under test** is the one that will be published: the Windows machine's, from the *Build* run (§2), with its SHA-256 from `SHA256SUMS.txt`. A Linux-built test installer will do for a practice run of the list, but not for the run that is recorded.
  Take it from one run on the release commit, the version tag's or one started by hand, and publish that same file (§4). Two runs on the same commit make different files (on 6 December 2026, runs 47646924212 and 47651774205 gave two SHA-256s for one commit), so a later run's installer, the tag's included, is one the list hasn't run on.
- **An earlier installer**, for item 12: the last published release. Before the first release, use an earlier build of the app that has fewer database migrations than the one under test (one kept from an earlier *Installer* pass, or built from an earlier commit).
- **A clean PC or virtual machine for each Windows version**, up to date, with Microsoft Defender on, where AETERNA CRM has never been installed. Take a snapshot first if it is a virtual machine. Use an ordinary Windows account, not an administrator, and have a second ordinary account on the same PC for item 9.
- **Made-up data only:** a test firm ("Test Practice Ltd"), made-up people and made-up clients. Never a practice's real data, its workbook or its recovery sheet.
- **Also needed:** an internet connection (items 1, 5 and 6); the vendor's own Companies House live REST API key and streaming key, never a practice's; a printer, or Windows' own *Microsoft Print to PDF*; Node.js 22 on the test PC (items 6 and 8) and a checkout of the release commit (item 8; the two scripts it runs need nothing installed beside Node.js, so no `npm ci`).
- Type the commands in **PowerShell**, not as administrator. `$env:APPDATA` is the account's `AppData\Roaming` folder and `$env:LOCALAPPDATA` its `AppData\Local` folder.
- Take a screenshot (Win+Shift+S) of every message Windows or the app shows.
- **Never record a secret.** Not an API key, the recovery key, the vault passphrase, a licence key, or the contents of `database-key.json`, a licence file or the registry value. Record that a thing is there, never what it holds.

### The checklist

The items are in the order that lets one PC take them from top to bottom.

1. **A clean installation, and the unsigned-installer prompt.**
   Check the PC is clean: `Test-Path "$env:APPDATA\AETERNA CRM"` and `Test-Path "HKCU:\Software\Bitopi\AETERNA CRM"` both answer `False`. Download the installer with the PC's browser, so that Windows knows it came from the internet (an installer copied from a USB stick may show no prompt at all). Check it: `Get-FileHash "$env:USERPROFILE\Downloads\AETERNA CRM Setup <version>.exe" -Algorithm SHA256`. Run it and choose *Only for me*.
   *Pass if:* the hash matches `SHA256SUMS.txt`; Windows shows **Windows protected your PC**, and *More info* names the installer's file and an unknown publisher and offers **Run anyway**; no administrator is asked for; the pages are who it's for (*Only for me* already chosen), where (`%LOCALAPPDATA%\Programs\AETERNA CRM`), the progress page and the finish page with *Run AETERNA CRM* ticked (electron-builder's assisted installer has no welcome page); there is a shortcut on the desktop and one in the Start menu; the app starts from the finish page; Windows' list of installed apps shows AETERNA CRM with this version.
   *Record:* the Windows edition, version and build (`winver`); whether Defender's real-time protection was on and, on Windows 11, how Smart App Control was set (Windows Security → App & browser control); any warning the browser gave about the download; the words of the SmartScreen prompt (a screenshot); the title of each installer page; the folder it installed to; the installer's SHA-256.

2. **First-run setup.**
   The first start asks **"Does your practice already use AETERNA CRM?"**. Under **No: set up a new practice** choose **Start a new practice** and go through the wizard: the firm, the first partner, the recovery sheet (**Save as PDF…**, into a folder outside the data folder; items 7 and 9 need it), the vault passphrase, the free trial, and the import (a made-up workbook, or leave it for later). Add a made-up client. Sign out, sign in again, close the app and start it again. With the network unplugged, type a misspelt word in a note.
   *Pass if:* the question appears; the wizard finishes with no error; the client is still there after the restart; Settings → Licence shows **Free trial until** a date about 60 days on, with the days left "of the 60-day trial, counting today"; the misspelt word is underlined with the PC offline.
   *Record:* the version About and help shows; today's date, the *Free trial until* date and the days left beside it (item 11 compares with them); the lines of this start in `Get-Content "$env:APPDATA\AETERNA CRM\logs\startup.log"` (the nine start-up steps, and any warning).

3. **Where the data is.**
   List the data folder: `Get-ChildItem "$env:APPDATA\AETERNA CRM" | Select-Object Name, Length`. Look for data anywhere else: `Get-ChildItem "$env:LOCALAPPDATA\Programs\AETERNA CRM" -Recurse -Include *.db, database-key.json`. Then close the app and start it with the test override that an installed copy must ignore:
   ```powershell
   $env:AETERNA_DATA_DIR = "$env:TEMP\aeterna-elsewhere"; New-Item -ItemType Directory $env:AETERNA_DATA_DIR -Force; & "$env:LOCALAPPDATA\Programs\AETERNA CRM\AETERNA CRM.exe"
   ```
   *Pass if:* the data folder holds `aeterna.db`, `database-key.json`, `audit-key.json`, `licence-state.json`, `documents`, `backups`, `logs` (with `startup.log` and `app.log`) and, while the app is open, `data-lease.json`, beside the files Chromium keeps for the window; the install folder holds no database and no key file; with the override set the app still opens Test Practice Ltd, `Get-ChildItem $env:AETERNA_DATA_DIR` shows nothing, and `startup.log` has the line `AETERNA_DATA_DIR is set but ignored: an installed copy always uses its own data folder.` Close the app and that PowerShell window afterwards.
   *Record:* the listing (names and sizes only); the `data folder:` line and the warning line of `startup.log`; that the other folder stayed empty.

4. **Printing and PDF.**
   As the partner: the recovery sheet from Settings → Backups, **Save as PDF…** and **Print…** (each asks for the password again unless it was typed in the last few minutes); the vault sheet from Settings → Vault, **Print the passphrase sheet…** and **Save as PDF…** (each asks for the vault passphrase); and from Billing, an issued invoice for the made-up client, **Print** and **Save as PDF**. Print each once to the printer (or to *Microsoft Print to PDF*), and cancel one print from Windows' own print window.
   Afterwards, look for a copy the partner didn't save:
   ```powershell
   Get-ChildItem $env:TEMP, "$env:APPDATA\AETERNA CRM" -Recurse -Include *.pdf, *.html -ErrorAction SilentlyContinue | Where-Object LastWriteTime -gt (Get-Date).AddMinutes(-30)
   ```
   *Pass if:* each PDF opens in the PC's PDF reader as A4, with the firm's name, pound signs and dates right, nothing cut off at an edge and nothing spilling on to an extra page; the paper matches the PDF; printing opens Windows' print window; cancelling it shows no error; and the search lists no sheet and no invoice (a file another program wrote in that half hour is not a failure: say what it is).
   *Record:* the printer and its driver, or *Microsoft Print to PDF*; the PDF reader; the page count of each; what the search listed; anything out of place (a screenshot of the invoice is fine). **Never attach a sheet or a photograph of one:** the recovery sheet prints the key and the vault sheet prints the passphrase. Shred the printed sheets at the end, and delete the saved ones with the test practice.

5. **Companies House against the live service: the check and the stream.**
   Give the made-up client the company number of a real company (the vendor's own will do: the register is public). In Settings → Companies House paste the REST API key, choose **Test this key**, then **Save the key**. Still there, choose **Check every client company now** and wait for the check to finish, then open the client file's Companies House tab. Under *The stream (optional)*, paste the streaming key and choose **Save the streaming key**, tick the *Streams to follow* and turn on *Follow the stream*; leave it ten minutes; put the PC to sleep for five minutes and wake it. Then unplug the network, start the check again, and plug it back in. Last, test a key with one character changed, without saving it.
   *Pass if:* the key is accepted, and Settings afterwards shows only its last four characters; a message says "The check finished", and the notification bell has "Companies House check done: 1 company, …" with the changes and red flags; the tab shows the company as the register has it; the badge beside *The stream (optional)* goes from "Connecting" to "<n> of <n> connected" with every stream ticked counted, each stream says "Connected" under its name, and both are so again within a few minutes of waking (open the section again to see it afresh); offline, the check still finishes, the app carries on, and the client's Companies House tab shows a *Companies House problem* saying "Companies House couldn't be reached" and to check the internet connection; the changed key gets "Companies House refused the API key".
   *Record:* the date and time; the figures in the notification; each stream's state before the sleep and after it; the remote addresses and ports Resource Monitor (`resmon` → Network → TCP Connections) lists for `AETERNA CRM.exe` while the check and the stream run; every message shown. Not the keys.

6. **The assistant: Ollama on this PC only.**
   Before Ollama is installed, open **Assistant**. Install Ollama for Windows from ollama.com/download and leave it running. In the app choose **Download the model here** (a smaller model chosen in Settings → Assistant saves time), then ask a question about the made-up client. Unplug the network and ask another. Quit Ollama from its icon by the clock, ask a third question, then start Ollama again and watch the screen. Last, with Ollama quit, put another program on its address and choose **Check again**:
   ```powershell
   node -e "require('http').createServer((q, s) => s.end('{}')).listen(11434, '127.0.0.1')"
   ```
   *Pass if:* without Ollama the screen says Ollama "isn't installed on this computer yet" and what to do; with Ollama running and the model downloaded an answer comes, online and offline; with Ollama quit the third question gets a plain "The assistant isn't running" and the screen then says Ollama is installed but isn't running; within about ten seconds of Ollama starting again it is ready by itself; with the other program listening the assistant stays not ready, says a program is answering on the assistant's address but couldn't be confirmed as Ollama, and no question can be sent. `Get-NetTCPConnection -LocalPort 11434 -State Listen | Select-Object LocalAddress` shows `127.0.0.1` while Ollama runs, and Resource Monitor shows the app's assistant connections going to that address and port only.
   *Record:* Ollama's version (`ollama --version`) and the folder it installed to; the model and how long the first answer took; the words on the screen in each state; the listening address. Stop the `node` line with Ctrl+C afterwards.

7. **Restore, and the app coming back by itself.**
   In Settings → Backups choose a backup folder outside the data folder and **Back up now**. Add a second made-up client. Choose **Restore from a file…**, pick that backup, **Prepare the restore**, and when it says "The restore is ready" and the banner *A restore is waiting* appears, choose **Restart now** on the banner. Do nothing more until the sign-in page is back. Then take the other way in, the one a new PC uses: in the second Windows account (or on the other test PC), install the app, answer **Yes: bring it onto this PC** → **From a backup file** to the first-run question, pick the same backup, type the key from the recovery sheet and choose **Restore and restart**.
   *Pass if:* both times the app closes and opens again without being started by hand, once, with no "already running" message and no second window; after the first restore the second client is gone and the data folder holds the safety copy, `aeterna.before-restore-<date>-<time>.db` (the time in UTC); after the second the usual username and password sign in to Test Practice Ltd.
   *Record:* the seconds from the button to the window coming back, each time; how many `AETERNA CRM.exe` entries Task Manager's Details tab shows a minute later (one app's worth, as before the restore); the safety copy's name; the lines of the restart in `startup.log`. Remove the second account's copy afterwards (uninstall there, ticking *Also remove my data*), so item 9 starts clean.

8. **An edited `app.asar` is refused.**
   In the checkout, point the two release scripts at the installed copy. The tamper check copies it to a temporary folder and starts only the copy, twice, with a start-up probe, so it opens no data folder and changes nothing installed:
   ```powershell
   node scripts/release/fuses.mjs "$env:LOCALAPPDATA\Programs\AETERNA CRM\AETERNA CRM.exe"; node scripts/release/asar-tamper-check.mjs "$env:LOCALAPPDATA\Programs\AETERNA CRM"
   ```
   *Pass if:* the first reports every fuse as `electron-builder.yml` asks; the second says the untouched copy answered the probe, then that the copy with one byte changed gave no answer and ended by itself, and it ends with exit code 0 (`$LASTEXITCODE`).
   *Record:* what both print, in full, with Electron's own message if it gave one ("ASAR Integrity Violation", or "Integrity check failed for asar archive").

9. **The database key is tied to the Windows account.**
   In the first account, look at the key file's field names, not its values: `(Get-Content "$env:APPDATA\AETERNA CRM\database-key.json" | ConvertFrom-Json).PSObject.Properties.Name`. Close the app and copy the data folder to where the second account can read it: `Copy-Item "$env:APPDATA\AETERNA CRM" "C:\Users\Public\aeterna-copy" -Recurse`. Sign in to Windows as the second account, install the app there (*Only for me*, with *Run AETERNA CRM* unticked), check `Test-Path "$env:APPDATA\AETERNA CRM"` answers `False` (item 7 removed this account's data), copy the folder into place with `Copy-Item "C:\Users\Public\aeterna-copy" "$env:APPDATA\AETERNA CRM" -Recurse`, and start the app.
   *Pass if:* the names are `version`, `wrappedKey` and `createdAt`, with no `key`; in the second account the app opens the unlock page, headed "The database key file is damaged" (the file is whole, but it was sealed for the first account, so this one can't read it), and not the sign-in page; the key typed from the recovery sheet opens Test Practice Ltd, with a start-up notice that the audit log's key couldn't be opened on this PC and its keyed entries can't be checked here (expected: `audit-key.json` is sealed for the first account too, and is left as it is); the folder then holds the first account's file renamed `database-key.json.damaged-<date>-<time>` (the time in UTC) and a new `database-key.json`, and the next start goes straight to the sign-in page; back in the first account, its own copy still opens with no sheet asked for.
   *Record:* the field names; the heading of the unlock page (a screenshot, taken before the key is typed); the words of the start-up notices; the name the old file was given; that the first account still opens. Delete `C:\Users\Public\aeterna-copy` afterwards.

10. **Uninstalling, and what it leaves.**
    First keeping the data: Settings → Apps → Installed apps (Windows 10: Apps & features) → AETERNA CRM → Uninstall, leaving the box on the page **Your practice's data** unticked. List what is left (the command below), install again and start the app. Then removing it: uninstall again, tick **Also remove my data from this computer**, and answer the question that follows (it starts on *No*). List what is left again.
    ```powershell
    Get-ChildItem $env:APPDATA, $env:LOCALAPPDATA, "$env:LOCALAPPDATA\Programs", "$env:USERPROFILE\Desktop", "$env:APPDATA\Microsoft\Windows\Start Menu\Programs" -Filter "*aeterna*" -Force | Select-Object FullName
    ```
    *Pass if:* both times the install folder, both shortcuts and the entry in Windows' list of apps are gone. Keeping the data, `%APPDATA%\AETERNA CRM` is whole, and after installing again the sign-in page of Test Practice Ltd comes straight back. Removing it, `%APPDATA%\AETERNA CRM` is gone, and what stays is the file `%APPDATA%\.aeterna-crm-licence`, the registry key of item 11, the backup folder chosen in item 7 with its backups, and the second Windows account's own data.
    *Record:* both listings; the words of the page and of the question (screenshots); anything left that isn't named here, such as an empty folder or a shortcut.

11. **The licence's record outside the data folder.**
    Straight after item 10 has removed the data, check the two copies kept outside the data folder, by presence only: `Test-Path "$env:APPDATA\.aeterna-crm-licence"` and `[bool](Get-ItemProperty "HKCU:\Software\Bitopi\AETERNA CRM" -Name LicenceState -ErrorAction SilentlyContinue)`. Install again, set up Test Practice Ltd again and open Settings → Licence.
    *Pass if:* both answer `True`; the new installation starts at the first-run question, as a new one does; and the trial carries on from the first run in item 2, with the days that have passed taken off, not a fresh 60.
    *Record:* the two answers; the days the trial shows now, beside the figure from item 2 and the two dates.

12. **Upgrading from the earlier installer.**
    Uninstall, ticking *Also remove my data* (or go back to the clean snapshot). Install the **earlier** installer, set up Test Practice Ltd, add a made-up client, note what the licence screen shows, and close the app. Check no copy exists yet: `Get-ChildItem "$env:APPDATA\AETERNA CRM" -Filter "aeterna-pre-upgrade-*"`. With the app open again, run the installer under test over it and keep the answers it shows; it should ask for the app to be closed. Start the app.
    *Pass if:* the installer's pages start from the earlier install's answers (*Only for me*, and its folder), and it asks for the open app to be closed ("AETERNA CRM is running. Click OK to close it.") rather than failing; the client, the people and the settings are still there, and the licence or trial is as it was; the shortcuts still work; About and help shows the new version and *What's new* lists it; the data folder now holds `aeterna-pre-upgrade-<date>-<time>.db`, and `startup.log` has a line `pre-upgrade copy made before <n> migration(s): <that name>`. If the two builds have the same migrations no copy is made: say so, and run the item again with an older build, because the copy is what this item is for.
    *Record:* both versions and both installers' SHA-256; the copy's name and size and the log line; the licence screen before and after; the installer's words about the open app.

### Recording a run

Each Windows version gets its own *Installer* row in `docs/PASSES.md` (P4.31): the Windows edition, version and build, the installer's SHA-256 and the commit it was built from, and for each of the twelve items **pass**, **fail** or **not applicable**, with the reason for anything but a pass and the figures the item asks for. Keep the screenshots and the pasted output with the release's records, outside the repository. A failure becomes a task in `docs/06_Plan.md` and is fixed, and the item run again, before the release is published.

Afterwards, uninstall with *Also remove my data* ticked in every account used, delete the backup folder and any saved sheets, shred the printed ones, and take the Companies House keys out of anywhere they were pasted.

## 3b. The Mac checklist (the Apple-silicon app)

The Mac app is proven only as an installed app on a Mac (`07_Onboarding_Corrections.md` §56.5). A test on Linux can't show the Keychain, Gatekeeper, notifications, the panel's colours or the size the window opens at. This checklist is the Mac *Installer* pass (P9.69 in `06_Plan.md`). It has two halves: what the agent checks on Linux against the built app, and what the owner checks on his own MacBook Pro (M4 Max), on its built-in panel and on the Pro Display XDR. *(11 Dec 2026, P9.68f)* On its built-in panel, and on each external display connected if there is one (a Studio Display or Studio Display XDR, sold since 3 March 2026, or a Pro Display XDR); a line that needs an external display is *not run* without one, and doesn't hold GAP-28 open. Was: "on its built-in panel and on the Pro Display XDR". Every line gets **pass**, **fail** or **not run**, with the reason for anything but a pass.

Use made-up data only, and never record a secret, as in §3a.

### A. The agent's checks, on Linux

Against the app `npm run dist:mac:linux` made at the merge, which that merge records as a *Build* pass.

| | Check | Pass if |
|---|---|---|
| A1 | The app check: the build's own line, or `npm run release:mac-check` afterwards | It says `Mac app: no problems`. *Record:* the line after it, the macOS SDK the program files record beside Info.plist's `DTSDKName` (P9.62d; 26.2 and macosx15.5 for Electron 42.11.18, read on 11 Dec 2026): the SDK the files record is the one macOS goes by |
| A2 | The SBOM from the app: `node scripts/release/sbom.mjs release/mac-arm64 release` | It ends with a line beginning `SBOM: <n> packages (<n> packed in app.asar, Electron, <n> bundled into out/) in <the file>` (11 Dec 2026, pass 348. Was: "It ends `SBOM: <n> packages (<n> packed in app.asar, Electron, <n> bundled into out/)`"), and the file it writes lists Electron and the packed packages. Run it in a checkout with its own `node_modules`: where `node_modules` is a link to another checkout's, `npm sbom` stops with exit 1 (seen on 10 December 2026) |
| A3 | The tarball's checksum: in `release/`, `sha256sum -c "AETERNA CRM <version> arm64 unsigned.tar.gz.sha256"` | It answers `OK` |

The tamper check starts the app, so it is not run on Linux; it is line 18 below.

### B. Getting the app to the Mac

One of three ways, in this order of preference; record which was used.

1. The tarball and its `.sha256` from `npm run dist:mac:linux`, sent as files in the Claude app, with the SHA-256 written in the message too.
2. If the tarball is too large to send: a draft pre-release on the private repository, only with the owner's yes.
3. A build on the Mac with `npm run dist:mac` (§2), from a clone or from the unzipped copy of the code the session sends: by the owner's own hand, or in a Claude Code session on the Mac only with his yes, since it signs (OD-132 (4)).

### C. The owner's checks, on the Mac

Record first: the Mac's model and its macOS version (Apple menu → About This Mac; macOS 26.x Tahoe, or 27 Golden Gate, current since 14 Sep 2026 *(11 Dec 2026, P9.68f)*), which displays are connected, with each one's name, which of B's ways brought the app, and the SHA-256 of the tarball or the disk image.

1. **The checksum** (the tarball only). `shasum -a 256 -c "AETERNA CRM <version> arm64 unsigned.tar.gz.sha256"`.
   *Pass if:* it answers `OK`.
2. **Signing and installing.** For the tarball, §2's lines: `tar -xzf`, `xattr -cr`, `codesign --force --deep --sign -`, `codesign --verify --deep --strict`. For a disk image built on the Mac, open it. Then move the app to Applications.
   *Pass if:* no command gives an error, and the app is in Applications.
3. **The first open.** Open the app; if macOS stops a downloaded copy, use *Open Anyway* once ([INSTALLING.md](INSTALLING.md), *On a Mac*).
   *Pass if:* the app starts, the trial starts, and the Licence screen shows a machine code.
4. **Where the data is kept (way 1).**
   *Pass if:* the data folder is `~/Library/Application Support/AETERNA CRM`; and, with iCloud's *Desktop & Documents Folders* on, choosing a folder under `~/Documents` shows the sync-folder guard's warning.
5. **The Keychain.** Install a second build over the first and open it.
   *Pass if:* macOS asks for "AETERNA CRM Safe Storage", and *Always Allow* opens the data. Optional, on a test database only: *Deny* shows the locked-key message in its Mac wording (P9.64), and the recovery sheet unlocks it.
6. **Keys.**
   *Pass if:* ⌘K opens *Go to…*; Ctrl+K in a text box deletes to the end of the line and doesn't open *Go to…*; Ctrl+N outside a field opens nothing; ⌘[ and ⌘] go back and forward, and not while typing; ⌥← and ⌥→ still work; the title bar shows ⌘K.
7. **Words.**
   *Pass if:* Settings → Appearance and the mode switch say macOS, and Settings → Notifications says "Shown by macOS".
8. **Notifications.**
   *Pass if:* they appear. An app signed ad hoc may get none: record what happened either way.
9. **The quarantine flag.** Open a stored document, then run `xattr -p com.apple.quarantine <the opened copy>`.
   *Pass if:* it shows a value that begins `0081;`.
10. **Displays.**
    *Pass if:* the app's log has one `display:` line for each display, and each is right: the built-in panel internal, with its name, 120 Hz, P3; each external display connected with its own name and rate (a Studio Display 60 Hz; a Studio Display XDR up to 120 Hz) and its colour range: `P3`, or Chromium's own colour-space text for anything else (P9.67f). It passes on the built-in panel alone. *(11 Dec 2026, P9.68f)* Was: "the built-in panel internal, 120 Hz, P3; the Pro Display XDR 60 Hz, P3."
11. **The opening size.** On the built-in panel at *Default*, *More Space* and *Larger Text* (System Settings → Displays), and on an external display if one is connected (not run otherwise). *(11 Dec 2026, P9.68f)* Was: "and on the XDR".
    *Pass if:* the window opens centred on the display the pointer is on, at `03_UI_Spec.md` §6.1's sizes, and whole on screen at *Larger Text*.
12. **Full screen.** View → Full screen, on the built-in panel (beside the notch).
    *Pass if:* there is no gap at the left of the title bar; leaving full screen brings the 78-point inset back.
13. **The Dock.** Minimise the window and click the app's icon in the Dock.
    *Pass if:* the window comes back.
14. **Colour.** Open Digital Colour Meter (Applications → Utilities), choose *Display in P3* and View → Display Values → as Decimal. Measure danger text and a danger button, on the built-in panel and on the XDR.
    *Pass if:* both read the P3 values in the table below, and the two reds match. *(11 Dec 2026, P9.68f)* Now: on the built-in panel, and on any external display connected, with its preset recorded (System Settings → Displays → Presets) and the measurement made in the display's default preset. Chromium answers P3 for an Adobe RGB mode too, so in an Adobe RGB reference mode (a Studio Display XDR has them) the table's numbers are not expected; in an sRGB preset the sRGB values are. Not run on an external display without one.
15. **Dates.** Set the Mac's region to United States (System Settings → General → Language & Region).
    *Record:* whether the date boxes still show the day first.
16. **The icon.**
    *Pass if:* the Dock and Finder show the app's icon. Record the macOS version. *(11 Dec 2026, P9.68f)* On macOS 26 or 27, also look at it with the icon style (System Settings → Appearance) set to Default, Dark, Clear and Tinted, and record how each looks: macOS makes the styles an `.icns` doesn't supply, and the result decides the parked layered-icon row.
17. **HMRC**, only if the sandbox secrets are set.
    *Pass if:* HMRC's Test Fraud Prevention Headers API reports no errors for os-family, os-version or the device model.
18. **From a source checkout only** (a build made on the Mac). `npm run release:tamper-check -- release/mac-arm64`, then `npm test` once.
    *Pass if:* the tamper check ends with a line beginning `PASS:` (the edited archive was refused). *Record:* what `npm test` gave; it is a record, not a gate, because the suite has never run on a Mac.
19. **Optional.** `npm run dev` on the built-in panel: DevTools' frame rendering stats show up to 120 frames a second while scrolling (ProMotion). Also Activity Monitor's Energy Impact, on battery, while scrolling a long table. *(11 Dec 2026, P9.68f)* Also on a 120 Hz external display (a Studio Display XDR) if one is connected.
20. **What 9G's main-process fixes assume of macOS** (P9.69's line (20) in `06_Plan.md`), each read by hand in Terminal: the quarantine value's form on the opened copy, and a stored `.command` file opened through the app stopped or warned about by Finder; `/usr/sbin/ioreg -rd1 -c IOPlatformExpertDevice | grep IOPlatformUUID` prints an `"IOPlatformUUID" = "<uuid>"` line and the machine code stays the same after a restart; `/usr/sbin/sysctl -n hw.model` prints the model and `/usr/bin/xattr` exists; a Dock click brings a minimised window back. *(11 Dec 2026, P9.68f)* Was: no line 20 here, though the plan's checklist had it.

Lines 21 to 30 *(11 Dec 2026, P9.68f)*, for the owner's update of 10 Dec 2026, hold GAP-28 open in none; a line that needs a second display is *not run* without one.

21. **Several displays, with the app open.** Unplug an external display; then, with one connected, close the lid.
    *Pass if:* each time the window comes back whole on a remaining screen (P9.67f).
22. **The text size changed with the app open** (System Settings → Displays).
    *Pass if:* the window stays whole on screen, and the log has a `display changed` line.
23. **Full screen on an external display.**
    *Pass if:* the app goes full screen there, and the built-in panel stays usable.
24. **Split View and tiling** on the built-in panel (left and right halves).
    *Record:* what macOS does with the 1024-point minimum.
25. **The unlock window at Larger Text** (a test database only, as line 5).
    *Pass if:* it opens on the display under the pointer, whole on screen (P9.67g).
26. **The title bar under Liquid Glass** (macOS 26 or 27; the app records the macOS 26.2 SDK, line A1).
    *Pass if:* the three window buttons sit centred in the 40-point title bar, the 78-point gap clears them, and the window's rounder corners meet the app's panels cleanly.
27. **Memory.** Activity Monitor → Memory, for AETERNA CRM after sign-in, and again after visiting Clients, Deadlines and Settings.
    *Record:* both figures (no budget exists yet).
28. **Writing Tools.**
    *Record:* whether Edit → Writing Tools appears and whether it acts on the app's text boxes; the app itself sends no client text to it.
29. **Shortcuts' Open App.** In Shortcuts, a personal automation "When my display connects" → Open App, AETERNA CRM; with the app minimised, connect a display.
    *Pass if:* the window comes back (P9.63c).
30. **HMRC with two screens**, only if the sandbox secrets are set: the Test Fraud Prevention Headers API once with two screens attached.
    *Pass if:* no errors, and the screens header lists both.

Lines 31 to 80 *(13 Dec 2026, P9.77)*, for block 9I (OD-142, the Mac enhancements), are P9.69's lines (31) to (80). They need 9I's Close (`chore/merge-9i`): before it they are *not run*. None holds GAP-28 open. What each checks is a Mac-only feature; Windows is unchanged by it. Use a test database wherever a line changes or removes data.

31. **The right-click menu.** Right-click a misspelt word in a note, then select and right-click text you can't change.
    *Pass if:* the note offers up to five suggestions, Learn Spelling, Cut, Copy, Paste and Select All, and nothing else (no Look Up, Services, Share or Writing Tools: OD-137 (a)); the selected read-only text offers Copy only (P9.71). *(13 Dec 2026, pass 362, truth-F6)* Was: "right-click text you can't change" and "the read-only text offers Copy only": with nothing selected there is no menu.
32. **The Edit and app menus.**
    *Pass if:* Edit has Substitutions and no Speech, and the app menu has no Services (P9.71c). *Record:* whether macOS adds Writing Tools, AutoFill, Start Dictation or Emoji & Symbols to Edit by itself; Writing Tools or AutoFill appearing is a failure to file (OD-137 (a)).
33. **Look Up.** Force click (or tap with three fingers, if set) on a word in a note.
    *Record:* whether macOS's own Look Up opens. Stopping it needs native code (OD-135), so if it opens it goes to the owner under OD-137 (a). Also, on macOS 27.2 or later, whether adding AETERNA CRM to Excluded Apps keeps it out of Siri, Search and suggestions (M-171); correct [ADMIN-GUIDE.md](ADMIN-GUIDE.md) §12 to match. *(13 Dec 2026, pass 362, truth-F3)* Was: without Excluded Apps, which no line checked.
34. **Scrolling, pinch and sheets.** Scroll a long client list to its ends; pinch; open a save window.
    *Pass if:* the list bounces at the ends and the title bar stays put; a pinch zooms in, pinching back out returns, and ⌘0 still resets the page zoom (it doesn't undo a pinch); the save window drops below the app's own title bar (P9.71a). *Record:* whether pinch zoom is to stay (his choice).
35. **Print.** File → Print… (⌘P) on a screen, once to the end and once cancelled; then Edit → Substitutions.
    *Pass if:* the Mac's print window prints the screen, and Security's audit log has one *Printed the … screen with File → Print…* entry naming who printed, and none for the cancelled one (P9.71c, P9.71n, P9.71t). *Record:* whether Smart Quotes shows on or off.
36. **The Go menu.** Go → each screen, and ⌘1 to ⌘6, signed in and signed out; then with New client open.
    *Pass if:* they open Home, Clients, Deadlines, Calendar, Tasks and Activity; signed out, nothing but the sign-in; with the dialog open, ⌘2 and the Dock menu's Clients leave the dialog and what is typed in it as they are, and once it is closed they open the screen (P9.71d, P9.71o).
37. **The Dock.** Right-click the icon; run a backup; switch to another app before it ends; have an unread notice; sign out.
    *Pass if:* the menu shows Home, Clients, Deadlines and Calendar (P9.71e); the icon shows a progress bar during the backup and bounces once when it ends in the background; the unread count shows on the icon from sign-in and clears at sign-out (P9.71f, P9.71r).
38. **Back to the front.** With the app running and another app in front, start a second copy from Terminal (`open -n` on the app); then sign in to HMRC's sandbox (Settings → HMRC) and to Microsoft (Settings → Email) in the browser.
    *Pass if:* the second copy quits and the first comes to the front over the other app (P9.71g); after each browser sign-in the app comes to the front (P9.71h, P9.71i). Opening the app again from Finder is not this check: macOS keeps one copy itself and sends `activate`, which P9.63c handles.
39. **Coming back.** Switch to another app and back after a minute.
    *Pass if:* the status notice is read again; on the network folder, the log has the lease line (P9.71j).
40. **The Mac's facts.**
    *Pass if:* the app's log has one `mac:` line (arm64, not translated, GPU acceleration on, the memory), and a metrics line a minute after start and at quit (P9.71k). *Record:* the start-up step times from `logs/startup.log`, step 3 above all (M-075), and whether the code cache changes them (M-056).
41. **Two-finger swipe.** After sign-in, swipe left and right; then turn System Settings → Trackpad → Natural scrolling off, quit and reopen, and swipe again; then turn *Swipe between pages* off.
    *Pass if:* the fingers moving right go back and moving left go forward, with Natural scrolling on and off; nothing happens while typing, inside a table that scrolls sideways, or with *Swipe between pages* off (P9.71l, P9.71m, P9.71u, P9.71v). *Record:* if either way is reversed or too eager; and what `defaults read -g com.apple.swipescrolldirection` shows with Natural scrolling on, off and never changed, since the app takes only `0` as off (P9.72s).
42. **Move to Applications.** Run the app from Downloads; then, with the copy in Applications running, run another from Downloads.
    *Pass if:* the first offers Move to Applications and the moved copy starts (P9.72); the second offers *Switch to the running copy* or *Stay here*, and Switch brings the running copy to the front and closes this one (P9.72o).
43. **The keychain notes.** On a Mac that has never run AETERNA CRM, start it; then install a second build.
    *Pass if:* the first start shows *macOS may ask about AETERNA CRM's keychain item*, and the second build shows *This is a new build of AETERNA CRM: macOS may ask again*, once, before any keychain question (P9.72a, P9.72o). *Record:* whether macOS asked each time, and which permissions it asked for again (M-188); correct [INSTALLING.md](INSTALLING.md)'s *After each update* to match.
44. **Folders, words and the save windows.** Choose a backup folder on a USB drive, a network share, Documents, Desktop and Downloads; choose a backup to restore; save the recovery sheet into Dropbox or iCloud Drive, and into Documents; each with the main window open and, where it can be reached, without it.
    *Pass if:* macOS's question shows the app's own reason (P9.72b); each window shows the message line saying what is chosen; the save into Dropbox or iCloud Drive warns that a copy will leave this Mac, and into Documents that it may (P9.72n, P9.72u). *Record:* whether each window shows its title; and whether the menus and dates are British English with the Mac set to English (UK) and to English (US) (M-153).
45. **The disk image and a backup from Finder.** Open the disk image; look at a backup file in Finder; go to Settings → Backups normally; then double-click the backup; then, with Settings → Backups on screen, double-click a backup, choose it in the restore window and Cancel.
    *Pass if:* the image shows the app on the left and Applications on the right; the backup shows the backup icon; a normal visit, before any backup is opened from Finder, offers nothing new; the double-click opens Settings → Backups offering *Restore the backup you opened (…)*; with the section on screen the offer appears there, and choosing then Cancel takes it away (P9.72c, P9.72ca, P9.72g to P9.72i, P9.72r). *(13 Dec 2026, pass 362, truth-F9)* Was: the double-click before the normal visit, which then still offers the backup: the app holds it for ten minutes.
46. **Links.** In Notes, `aeterna-crm://client/<an existing client's Id>` and `aeterna-crm://deadline/<an existing deadline's Id>`, signed in, signed out, and with a dialog open; then `aeterna-crm://client/abc`.
    *Pass if:* signed in, the client's file opens, and the deadline's details open with the Deadlines filters unchanged; signed out, or with a dialog open, the app comes to the front and the screen doesn't change; the last does nothing and the log says refused (P9.72e, P9.72f, P9.72fa, P9.72fb, P9.72p). *Record:* whether a Shortcuts automation can open the app on such a link, and open the app by itself when a display connects (M-129); correct [USER-GUIDE.md](USER-GUIDE.md) §11 to match. *(13 Dec 2026, pass 362, truth-F4, truth-F7)* Was: "signed out, or with a dialog open, nothing changes", and the *Record* without the display or the guide.
47. **A low battery.** Below 20 % and not charging, open Settings → Backups, the restore window and the Import screen.
    *Pass if:* each shows the low-battery note, and nothing is blocked (P9.72j to P9.72m).
48. **A card or drive** (a test database). Back up to an SD card, pull it out during a backup, and back up to a full one; run a long backup and an import with the lid open.
    *Pass if:* a pulled card gives *The drive or network folder was removed or stopped answering…* and a full one *The drive is full…*, each with no backup recorded (P9.75f, P9.75o); the Mac doesn't idle-sleep during the backup or the import (P9.75d, P9.75e). *Record:* that no reminder to eject is shown on screen yet: the main process carries it (`ejectReminder`), and showing it waits for a task after the Close.
49. **Documents: drag and icons.** On a client's Documents tab, drag a document onto the Desktop and into a Mail message; open one with Open.
    *Pass if:* there is no Preview and no Share button (both wait for OD-143); each drag makes a read-only copy carrying the quarantine flag; each kind of file shows its own icon (P9.73i). *Record:* whether Open leaves a Quick Look thumbnail in `~/Library/Caches` (M-025), and whether a kind's icon appears though the app asks with a name that doesn't exist (`x.pdf`, `mac-documents.ts`).
50. **Documents: paste.** Take a screenshot to the clipboard (⇧⌃⌘4) and press ⌘V on the tab; copy a PDF in Finder and paste; copy two files and paste.
    *Pass if:* each paste asks for a name and files the document (P9.73j). *Record:* whether macOS shows a paste alert, and which of the two files is filed (`readBuffer('public.file-url')`).
51. **Documents: Open to edit.** Open to edit a PDF, sign it in Preview and save; file it; open another, save and discard it.
    *Pass if:* the tab offers *File as a new version*; filing adds it beside the original, and Discard removes the copy (P9.73k).
52. **The scan inbox.** Point the scanner or Image Capture at the scan inbox; scan a page with an iPhone through Finder (*Import from iPhone or iPad → Scan Documents*) into it.
    *Pass if:* the tab shows *File from scan inbox (n)*, and filing one moves the original to the Bin (P9.73l); the iPhone's scan files the same way (M-119). *Record:* whether the folder choice window shows its title or only the message line.
53. **Secure typing** (a test database). Type the recovery key while watching Terminal's Secure Keyboard Entry indicator.
    *Pass if:* it is on while a box has the cursor and off after (P9.73o, P9.73p).
54. **The unsaved dot.** Change a field in Settings → Firm details, and in a VAT return draft.
    *Pass if:* the red close button shows its dot; saving clears it (P9.73q, P9.73r), and so does signing out (P9.73ab).
55. **Remove AETERNA CRM from this Mac**, on a test Mac account only.
    *Pass if:* it lists what it deletes, refuses without a backup from the last hour, asks for the password and REMOVE, deletes and quits; the keychain item and the app remain, as it says (P9.73s, P9.73t).
56. **The look.**
    *Pass if:* on the built-in panel, colour washes are smooth, hairlines are half a point and corners squircles; on a 1x external display hairlines stay 1px; dialogs spring and headers frost only when content scrolls under; long notes end their lines well; HDR pictures are no brighter than white (P9.74 to P9.74b).
57. **Accessibility → Display.** Turn on Increase Contrast, then Differentiate Without Colour with the app open, then Reduce Motion.
    *Pass if:* panels go solid and lines firm (P9.74c); the status shapes appear and go as the setting changes (P9.74d to P9.74f); springs and the screen cross-fade stop (P9.74b, P9.74j, P9.74v). *Record:* whether the shapes follow at once (macOS's `updated` event) or only at the next sign-in.
58. **Text size.** Settings → Appearance → Text size: each choice, then a restart.
    *Pass if:* each applies at once and survives a restart; at Largest the 1024-point layouts still fit (P9.74g, P9.74h).
59. **Tooltips.**
    *Pass if:* hints stay on screen at every window edge and on a second display (P9.74i).
60. **Presenting mode.** Plug in a display or projector; turn the mode on; open a client and a dialog from the client's file; turn it off.
    *Pass if:* the app offers *Hide other clients while presenting*; with it on, table rows, Go to… results and the bell's count and open list are blurred, and the open client's file stays readable; the toggle and ⇧⌘P turn it off (P9.74k to P9.74n, P9.74z). *Record:* that a dialog opened from the client's file is still blurred (P9.74za and P9.74zb, filed).
61. **Offline.** Turn Wi-Fi off; start a check by hand; turn it on again.
    *Pass if:* the title bar says Offline and the log shows the HMRC sync and the Companies House watch held; the check by hand still runs and fails plainly; back online, the next background run goes ahead (P9.74o, P9.75g to P9.75i).
62. **Page numbers.** Save an invoice PDF, the practice report, the recovery sheet and a vault sheet; print a screen with File → Print….
    *Pass if:* each saved page's foot reads *Page n of m*, and the practice report's licence line is on every page; the printed screen has no page numbers (P9.74q, P9.74r, P9.74zc).
63. **Copied tables.** Copy this page in the Data explorer and Copy as table on Onboarding gaps; paste into Mail, Numbers and a plain-text TextEdit document.
    *Pass if:* Mail and Numbers get a table; TextEdit gets the same tab-separated text as before (P9.74s, P9.74t).
64. **Timings** (a test database).
    *Record:* the log's timing lines for a backup and a workbook import (P9.75, P9.75a). A step over 2 s is filed as a lettered task for workers or a utility process (M-074). The restore's timings wait for P9.75k.
65. **A Mac workbook.** Import a workbook saved in Excel's 1904 date system; choose the `~$` lock file; choose a `.numbers` file.
    *Pass if:* the dates in date cells are right; the lock file and the Numbers file each give the plain message (P9.75b). *Record:* whether any column holds bare numbers that come out four years and a day early (OD-143).
66. **The APFS copy.**
    *Pass if:* a backup's database step is near-instant on the internal SSD, and `df` shows no drop in free space by the database's size while the copy exists (an APFS clone); a pre-upgrade copy appears beside the database at the next build with a migration (P9.75c).
67. **The window hidden.** Minimise the app for ten minutes.
    *Pass if:* the log has no health-check lines while it is minimised, and the idle sign-out still comes on time (P9.75j).
68. **Notices.** Let deadline notices come, one of them overdue; click one.
    *Pass if:* they are silent except the overdue one, and a click brings the app forward; if none appear, the status notice says once that macOS isn't showing them, and the bell still lists them (P9.76 to P9.76b, P9.76n, P9.76o). *Record:* which, either way (OD-136).
69. **The alert sound.** Do something the role refuses, as staff.
    *Pass if:* the Mac's alert sound plays once (P9.76c).
70. **Disk encryption.**
    *Pass if:* Security → Overview's Disk encryption tile reads *In order* with FileVault on (P9.76d to P9.76f). *Record:* what an account that isn't an administrator shows (*Couldn't be read* is expected, P9.76p), and the exact lines `fdesetup status` prints (P9.76q).
71. **The clipboard.** Copy the authenticator set-up link; wait 30 seconds; then enter a licence key.
    *Pass if:* the clipboard no longer holds the link (P9.76g); the key box has no Paste key button, and ⌘V pastes without a macOS alert (P9.76h).
72. **The assistant's advice.**
    *Pass if:* on a Mac with more than 32 GB, Settings → Assistant names the memory and suggests a larger model (P9.76i, P9.76j). *Record:* qwen2.5:32b's download size and the memory it takes once loaded.
73. **A new Mac**, only if he moves to one.
    *Pass if:* the HMRC device id changes once on the new Mac and not after a macOS update (P9.76k), and [ADMIN-GUIDE.md](ADMIN-GUIDE.md) §12 matches what happened. *Record:* how the files came across (Migration Assistant or a Time Machine restore), and whether the IOPlatformUUID stayed the same across a macOS update.
74. **Lockdown Mode** on.
    *Pass if:* the app starts, opens a client and backs up to a USB drive (M-027).
75. **Other displays and colour settings.** A non-Apple sRGB monitor; a Studio Display XDR's reference mode; True Tone and Night Shift.
    *Pass if:* status colours and hairlines look right on the sRGB monitor, and the four tones stay distinct with True Tone and Night Shift (M-006, M-011). *Record:* the XDR's reference mode, and whether the status tones still read.
76. **HMRC's headers**, only if the sandbox secrets are set: the Test Fraud Prevention Headers API from the Mac, with Private Wi-Fi Address on.
    *Pass if:* no errors for all 14 headers (M-022).
77. **Shut down and log out** with the app open.
    *Pass if:* the next start finds no lease left behind, and the log has the quit lines (M-057).
78. **VoiceOver and Voice Control.**
    *Pass if:* Clients, Deadlines, a letter and Settings can be reached and named (M-161).
79. **System parts under Liquid Glass.**
    *Record:* any part (scroll bars, menus, window buttons) that is hard to read; the compatibility key is then a one-line lettered task (M-154).
80. **His choices**, after looking at the build.
    *Record:* yes or no to each idea OD-140 lists (Mac glass behind the sidebar, M-162; wide colour for the brand colour and charts, M-015; remembering the window's place, M-099; the Mac's own font, M-164, and scrollbars, M-165; its font smoothing, M-166), and to lighter glass on battery, heat or huge screens (M-078) and Mac panels and menus following the app's theme (M-163), both on OD-143's list. Each yes is filed as a lettered task (OD-140 (b)).

### The P3 values the colour check expects

On a Mac with a wide-gamut display the app shows the four status tones in Display P3 where sRGB clips them, at the same brightness and hue (OD-132 (8); `03_UI_Spec.md` §2.9). The table is for the default palette, Burgundy. "Reads" is what Digital Colour Meter shows in *Display in P3* as decimal values; "if not lifted" is what the plain sRGB colour would read there, so a reading in that column is a fail. A reading within 3 of the expected one on each channel is a match: measure a flat area (a button's fill, or the thickest stroke of large text), because the edges of small text are blended with what is behind them.

| Mode | Tone | sRGB colour | The app's P3 value | Reads | If not lifted |
|---|---|---|---|---|---|
| Day | danger | `#b01c00` | `color(display-p3 0.6661 0.1157 0.0000)` | 170, 30, 0 | 162, 44, 22 |
| Day | success | `#016933` | `color(display-p3 0.0895 0.4149 0.1833)` | 23, 106, 47 | 44, 103, 57 |
| Day | warning | `#7d5302` | `color(display-p3 0.4819 0.3265 0.0074)` | 123, 83, 2 | 119, 85, 26 |
| Day | info | `#2d5f8b` | none: it stays sRGB | 58, 94, 135 | the same |
| Night | danger | `#ff8f79` | `color(display-p3 0.9998 0.5482 0.4450)` | 255, 140, 113 | 240, 149, 127 |
| Night | success, warning, info | `#65ba7e`, `#daa34f`, `#7bafe0` | none: they stay sRGB | 122, 184, 131; 210, 165, 93; 134, 174, 220 | the same |

In Day the danger button's fill is the danger colour; in Night its label is. The values are those of the session's table of 9 December 2026, which P9.68 builds into `src/shared/theme/wide-gamut.ts` and its test works out again; if that file differs, it is right and this table is changed to match.

### Recording the pass

One *Installer* row in `docs/PASSES.md`, numbered by its rule: the Mac and its macOS version, the displays, how the app reached the Mac and its SHA-256, and a result for A1 to A3 and for each of the 80 lines *(13 Dec 2026, P9.77)* (was: "each of the 30 lines", before 9I's lines 31 to 80; *(11 Dec 2026, P9.68f)* "each of the 19 lines"). Lines 31 to 80 are *not run* in a pass before 9I's Close. Each failure becomes a lettered task after P9.69 in `06_Plan.md`. GAP-28 closes when lines 1 to 7 and 9 to 13 pass; a failure in another line is filed and does not hold it open.

## 4. Publishing

1. Download the run's artifact, and put the installer on the download page with its SHA-256 from `SHA256SUMS.txt` and the release notes (what's new, from step 1). Keep the SBOM with the release's records, and give it to a firm that asks what the app is made of. The installer itself puts the third-party notices, `THIRD-PARTY-NOTICES.txt`, in the folder the app is installed in, beside Electron's `LICENSE.electron.txt` and Chromium's `LICENSES.chromium.html`, so a firm can read every package's licence there, with the code the database module compiles in (About and help says where, and holds the typefaces' licences); the download holds no separate copy. `SHA256SUMS.txt` doesn't list it: that file holds one line per installer, the file a firm checks before it installs, and the SBOM isn't installed.
2. Keep earlier installers available for a while, in case a firm needs to go back. Going back to an earlier version over a database a newer version has changed isn't supported: restore the backup made before the upgrade instead.
3. Tell firms on a licence: the email can say *Make a backup, close AETERNA CRM, run the new installer; your data stays*.

## 5. Signing, when there is a certificate

Unsigned for now, as decided: Windows shows SmartScreen's warning until a certificate is used and the app builds a reputation. Everything else is ready but where the secrets go: in a `release` environment limited to `v*` tags (A20 in `06_Plan.md`), which the `windows` and `mac` jobs don't name yet (a code task A20 files). On the personal account's Free plan a private repository has no environments, so no certificate is stored there until the owner buys GitHub Pro or Team, or makes the repository public (A20, revised 7 December 2026: A18, which would have moved it to an organisation, is closed by OD-131 and OD-124's change). Until then a signed installer can only be built on the owner's own Windows PC, with the certificate there.

- **Windows.** Buy an OV or EV code-signing certificate in the vendor's name. Since 2023 their keys live on a hardware token or in a cloud signing service, not in a file you can copy, so how it plugs in depends on the one bought:
  - a certificate as a `.pfx` file: add `WIN_CSC_LINK` (the file, base64) and `WIN_CSC_KEY_PASSWORD` as secrets of the `release` environment (A20 in `06_Plan.md`), not as repository secrets; the `windows` job reads them only once it names that environment (the code task A20 files), and then electron-builder signs the app and the installer;
  - a hardware token on a Windows build PC: `win.signtoolOptions` (`certificateSubjectName` or `certificateSha1`) in `electron-builder.yml`, and build on that PC;
  - Azure Trusted Signing: `win.azureSignOptions` in `electron-builder.yml`, with its secrets in the workflow.

  An EV certificate removes the SmartScreen warning at once; an OV certificate removes it as downloads build up a reputation.
- **macOS.** Join the Apple Developer Program, create a *Developer ID Application* certificate, and add the secrets `MAC_CSC_LINK`, `MAC_CSC_KEY_PASSWORD`, `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD` and `APPLE_TEAM_ID` as secrets of the `release` environment (A20 in `06_Plan.md`), not as repository secrets; the `mac` job reads them only once it names that environment (the code task A20 files). Turn the workflow's `mac` job on (its `if:`). The next tagged build signs and notarises the disk image (one, for Apple silicon; hardened runtime, `build/entitlements.mac.plist`). Without the secrets the Mac build is signed ad hoc (`build/mac-unsigned.yml`): Apple silicon runs it, and each Mac allows it once in System Settings → Privacy & Security.

## 6. What the installer does

Set in `electron-builder.yml` (`nsis:`) and `build/installer.nsh`:

- pages: who it's for (*Only for me* to start with: no administrator), where, the progress page, then a finish page that can start the app (electron-builder's assisted installer has no welcome page; the uninstaller has one, then the data page);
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
