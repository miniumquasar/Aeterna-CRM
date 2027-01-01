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

**On Linux (a test installer, unsigned):** `npm run dist:win:linux`. The database module is native, and a Linux checkout holds its Linux build, so the script stages a copy of the project in `release/.win-stage`, fetches the module's ready-made Windows x64 build there with `prebuild-install --runtime electron --target <Electron's version> --platform win32 --arch x64`, and runs electron-builder on the copy with `npmRebuild` off. The real `node_modules` is never touched. The third-party notices are written into `release/win-unpacked` as on Windows. It then checks the packaged module is a Windows x64 build listed as unpacked in `app.asar`, reads the fuses back from the packaged exe, and writes the checksums. The result is the same installer the Windows machine makes, except that the app's exe keeps Electron's own icon and version details unless electron-builder's Wine toolset could run (see the script's notes); the installer itself has the app's icon and pages either way. Use it to try the installer; publish the Windows machine's. Since 27 December 2026 (the owner: "build locally", OD-131) this is how an installer is made while GitHub's machines are refused and no Windows PC is to hand. Each such build is an *Installer* pass in `PASSES.md` (pass 378 was the first). What it leaves undone, because nothing on Linux runs the installer or the packaged app, waits for a Windows PC: the checks of §3 and the checklist of §3a, the smoke test of the packaged app and the edited-archive check.

**The icons.** All come from one piece of artwork, `build/icon.svg`. After changing it, `npm run icons` draws it with Electron off screen and writes `build/icon.png` (1024 px), `build/icon.ico` (16 to 256 px, each drawn at its own size), `build/icon.icns` (the tile on Apple's grid), and the installer's sidebar and header pictures. Check them in: a normal build never runs it.

**The Licence Desk is not part of a release.** The vendor's licence tool in a window (`tools/licence-generator/README.md`, *The Licence Desk*) is built on its own, with its own version, by `npm run desk:win` (one portable `.exe`, on Windows or Linux) and `npm run desk:mac` (a disk image, on a Mac with Apple silicon; `desk:mac` signs ad hoc with Apple's own `codesign`, so a Claude Code session runs it only with the owner's yes, OD-132 (4)). Both go to `release/desk/` with their own `SHA256SUMS.txt`. Neither is ever put on the download page or sent to a firm, and the app's installer never holds it: `electron-builder.yml` packs only `out/`, the Desk is built into `dist/desk/`, and `tests/main/release/licence-desk-packaging.test.ts` holds the two apart. Before a release, its *Trust file* page does what `npm run licence -- trust-file --write` does (the runbook, *Before every release*).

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

## 3c. Stage 1 on real PCs: client folders and tags

The owner's *Installer* pass for client folders (A26 in `06_Plan.md`; 08 §12.4), on a real Windows PC and on his Mac, before the switch goes on for everyone (P11.71). The build sessions run on Linux, where every check below is a test on a stand-in at best: what NTFS, APFS and a network share do, what File Explorer and Finder put on the clipboard, and what Word and Excel do to a file as they save it can only be seen on the real thing. (§3b, the Mac checklist, is in the Mac app's own repository.)

### Before you start

- **The build.** A test installer from the branch that turns the switch on (`feat/files-on`): `npm run dist:win:linux` for Windows, and the Mac app's own build for the Mac (`RELEASING.md` §2 in its repository; it signs ad hoc, so a session runs it only with the owner's yes). Check its SHA-256 first. An installed copy ignores `AETERNA_CLIENT_FOLDERS`, so an ordinary build shows none of this.
- **Made-up clients and files only**, unless the owner chooses his own: a test firm, three clients (*TST001 Harbour Test Ltd*, *TST002 Meadow Test Ltd*, *TST003 Orchard Test Ltd*) and a dozen files: two Word documents, two workbooks, three PDFs, two pictures, a text file, an email saved as `.eml` or `.msg`, and one file whose name has an accent (*Café receipts.pdf*).
- **A folder on the PC's own disk** for the first run of the list. For items 13 to 15 also: a network share both computers can reach, an external drive or USB stick, and a second PC (or a second Windows account on the same one, with its own copy of the app).
- Write **pass**, **fail** or **not run** for each item, with the words on the screen for a fail. Items marked *Windows* or *Mac* are for that one only; the rest are for both.

### The checklist

1. **Choosing the place.** Settings → Client folders → **Choose where client folders are kept…**. Pick a folder inside OneDrive (on a Mac: iCloud Drive); then a folder that has something in it; then an empty folder on the PC's own disk.
   *Pass if:* the first is refused and the message names the sync program; the second asks a question first, and **Cancel** changes nothing; the third says "Client folders now have a place" and the badge says **Ready**. Each client then has a folder there, named by code and name, with eleven sub-folders.
2. **Opening from the app.** On a client's **Files** tab: **Open the folder**; add a PDF, a Word document and a picture with **Add files…**; open each from its row; press **Show in its folder** on one.
   *Pass if:* File Explorer or Finder opens at the client's folder, and at the chosen file with that file marked; each file opens in its own program, not as a read-only copy.
3. **A change shows by itself.** With the Files tab open, save a file into the client's *VAT* folder with File Explorer or Finder. Don't press anything.
   *Pass if:* it is listed within about ten seconds, with *Found in the folder*.
   *Record:* roughly how many seconds.
4. **Renaming and moving outside the app.** Tag two files. In File Explorer or Finder rename one, and move the other to another sub-folder. Press **Scan now**.
   *Pass if:* both keep their tags and notes, under the new name and in the new folder; nothing is listed as missing; the scan's words say *moved*, not *added*.
5. **Saving over a file.** Open a tagged Word document and a tagged workbook from the app, change them, save, close, and press **Scan now**.
   *Pass if:* each is still one row, with its tags, a new size or date, and no second row or missing one (Word and Excel save by putting a new file in the old one's place).
6. **A file held open.** Leave a workbook open in Excel, and press **Scan now**; then try to rename it, and to seal it, from the app.
   *Pass if:* the scan finishes and the file isn't listed as missing; no file named `~$…` is listed. Where the system refuses the rename or the sealing, the app says so in words and the file is as it was. On a Mac both may simply work.
7. **Dropping.** Drag three files from File Explorer or Finder onto the tab; then one onto a row of a file in another folder; then a folder.
   *Pass if:* a frame says where they will go; the three are added to the folder chosen in the list; the one goes to the row's folder; the folder is refused with a reason; the files dragged are still where they were.
8. **Pasting.** Copy one file in File Explorer or Finder, click the Files tab and press Ctrl V (⌘V). Take a screenshot to the clipboard (Win+Shift+S; ⌃⇧⌘4) and paste that. Copy two files and paste. Copy a line of text and paste.
   *Pass if:* the file is added under its own name; the picture is added, named by the date and time; text gives *Nothing to paste*. With two files copied, one is added and the message names it: Windows tells the app of one only, which is why the button says to paste one at a time.
   *Record:* what happened with the two files, on each computer.
9. **Sealing.** Seal a PDF; look in its folder; open it from the app; close it. Then **Unseal** it (a manager or a partner) into *General*.
   *Pass if:* the plain file is gone from the folder (and isn't in the Recycle Bin or Trash); it opens as a read-only copy; unsealing puts it back with the same content and its tags.
10. **Long and awkward names.** In File Explorer or Finder make folders inside a client's folder until the whole path is over 260 characters, and save a file at the bottom. Add a client whose name ends in a full stop (*Quay Test Co.*). In the app, rename a file to `CON.pdf`. Make a file named with an accent on the Mac, and look at it from the Windows PC.
    *Pass if:* the long one is listed and opens (if File Explorer itself can't make it, say so); the new client gets a folder, and it opens; the app refuses `CON.pdf` with a reason; the accented name is listed once and opens on both.
11. **Links are left alone.** *Windows:* in a client's folder make a shortcut to a file, and a junction to a folder elsewhere (`mklink /J "<client's folder>\Elsewhere" "C:\Users\Public"`). *Mac:* make an alias of a PDF, and rename it so it ends in `.pdf`. Press **Scan now**.
    *Pass if:* neither the shortcut nor anything under the junction is listed; the alias may be listed, and pressing it shows it in its folder instead of opening it. Remove the junction with `rmdir`, never by deleting it in File Explorer.
12. **An external drive, pulled out.** Start again with a place on the external drive (a second test practice is easiest). With files listed, unplug it, wait a minute, press **Try again**; plug it in and press **Try again**.
    *Pass if:* the app says the client folders can't be reached and goes on listing the files; **none is marked missing**; back in, everything is as it was, with no scan problem.
13. **A network share.** Choose a place on the share from one computer, then **Connect this PC…** on the other and pick the same folder. Repeat items 3 (then press **Scan now**), 4, 5 and 6. Then press **Scan now** on each computer in turn, twice.
    *Pass if:* both list the same files; tags survive the rename and the move; the second scan on each says *Nothing new, changed, moved or missing*. On a Windows Server share with Data Deduplication on, a file it has deduplicated is still listed.
    *Record:* the kind of share (a NAS and its make, Windows, a Mac).
14. **Backup and putting back, on a second PC.** Back up into a folder both can reach. On the second PC restore it (the setup wizard's *Restore from a backup*, with the recovery sheet), sign in, and connect that PC to an empty folder (**Connect this PC…**, then yes to starting the client folders again). In Settings → Backups press **Put the client folders back** on that backup.
    *Pass if:* the list says the backup holds the client folders, and how many files; every file is there afterwards, opens, and has the date it had; the tags are on them; doing it a second time says nothing was missing.
15. **Never over another file.** On either PC change a file in its folder, then put the folders back again.
    *Pass if:* the changed file is untouched, and the backup's own copy is beside it with a number (*(2)*) in its name.

### Afterwards

Send back the results, and a screenshot of anything that failed. They are recorded as an *Installer* pass in `docs/PASSES.md`, one row for each computer; a failure becomes a lettered task and its item is run again before the switch goes on. Then uninstall with *Also remove my data* ticked, and delete the test client folders and the test backups yourself: the app never deletes them.

## 3d. Stage 2 on real PCs: enquiries and the review list

The owner's *Installer* pass for enquiries and the review list (A27 in `06_Plan.md`; 08 §12.4), on a real Windows PC and on his Mac, before their switch goes on. §3c's *Before you start* applies here too, with a build from the branch that turns this switch on, and client folders already chosen. Use made-up people only, with addresses ending in `.example`.

### The checklist

1. **An enquiry and its folder.** Add an enquiry, *Robin Test*. Press **Open the folder**, and save a Word document into *General* with File Explorer or Finder. Press **Scan now** in Settings → Client folders.
   *Pass if:* the folder is `Enquiries` → `Robin Test` in the client folders, with *Incoming* and *General*; the document is listed on the enquiry within a minute, and opens from there.
2. **Dropping and pasting on an enquiry.** Drop two files on its card; paste a screenshot.
   *Pass if:* both go into *Incoming*, and are there in File Explorer or Finder.
3. **Converting while a file is open.** Leave the Word document open in Word. Press **Convert to a client…** and go through with it.
   *Pass if:* on Windows it is refused in words, the enquiry is unchanged and its folder is where it was. On a Mac it may simply work; if it does, the document can still be saved afterwards.
4. **Converting.** Close Word and convert again.
   *Pass if:* the client's file opens; its folder is named with the new code and has what the enquiry's had; `Enquiries` no longer has it; the timeline is in the client's conversation; the file is on its Files tab with its tags.
5. **On a share.** With client folders on a network share, repeat 3 and 4 with the document open **on the other PC**.
   *Pass if:* the same holds: refused whole, or done whole. Never a folder in both places.
6. **A message with files.** **Review list → Add a message**, with a PDF, a picture and a program (any `.exe` or `.dmg`). Open the PDF from the message.
   *Pass if:* the program is named as not kept; the PDF opens as a read-only copy; nothing of the message is in the client folders or can be found by searching the disk for its name.
7. **Office's own guard.** Add a message with a Word document, open it from the message; then attach the message to a client with the document going to *Incoming*, and open it from the client's Files tab.
   *Pass if:* on Windows Word opens both in Protected View. On a Mac, Finder shows the file as downloaded.
8. **Erasing with a file open.** Mark an enquiry as lost; open a file from its folder in Word; press **Erase now…** and give the password.
   *Pass if:* on Windows it is refused and nothing of the enquiry has gone; with Word closed it goes, folder and all, and isn't in the Recycle Bin or Trash. On a Mac it may go the first time.
9. **Erasing touches nothing else.** Look through the client folders after 8.
   *Pass if:* every client's folder and the other enquiries' are as they were.

Record it as §3c says.

## 3e. Stage 3 on real PCs, with a real mailbox: email in and out

The owner's *Installer* pass for email (A28 in `06_Plan.md`; 08 §12.4), on a real Windows PC and on his Mac, before its switch goes on. It needs the mailbox of A22: one with test messages only, with its IMAP and SMTP server names, its user name and an app password. Type the password into the app and nowhere else: not into this list, a message or a screenshot. Use a build from the branch that turns the switch on, client folders already chosen, and a second mailbox of your own (any provider) to write from, whose address is on a made-up client's record.

### The checklist

1. **Trying it.** Settings → Mailboxes → **Add a mailbox**. Try it with a wrong password, then with a wrong server name, then as it should be.
   *Pass if:* each of the first two is refused in words that say what to put right; the third says how many messages the Inbox has and names the Sent folder. Then add it.
2. **A client's email.** From the second mailbox send an email with a PDF and a Word document. Press **Check now**.
   *Pass if:* it is in the client's conversation with both files; the files are in *Incoming* and the email in *Correspondence*; the email opens in the computer's mail program from there. In the mailbox itself, seen in a browser, it is **still unread**.
3. **The marks a file has.** Open the Word document from the client's folder, with File Explorer or Finder.
   *Pass if:* on Windows Word opens it in Protected View; on a Mac, Finder's *Get Info* shows it came from the internet, or Office says so.
4. **Somebody nobody knows.** Send one from an address that is on no record.
   *Pass if:* it waits on the review list and says why.
5. **Sent from another program.** Write to the client from the provider's own web page or phone app. **Check now**.
   *Pass if:* it is in the conversation as sent.
6. **Answering with files.** In Settings → Email choose the SMTP server and give it the same mailbox. Press **Reply** on the client's email, attach two files, and send. **Check now** twice.
   *Pass if:* it arrives in the second mailbox in the same thread as the first email, with both files whole; it is in the conversation once, not twice.
7. **Too much.** Attach files that come to more than the limit. Then set the limit to 50 MB and send about 30 MB.
   *Pass if:* the first isn't sent and says why. For the second, either it arrives, or the app says that the server refused it and records it as not sent.
8. **The mail app.** Choose **Mail app** in Settings → Email. Write to the client with one file attached.
   *Pass if:* the mail program opens with the email, a window shows the file, and dragging it into the email works. Say which mail program.
9. **The network goes.** With twenty emails or more waiting, press **Check now** and turn Wi-Fi off a second later. Turn it on again and check again.
   *Pass if:* the app says the server stopped answering; the second check brings in the rest, and none twice.
10. **Asleep, and signed out.** Leave the app open, let the computer sleep for more than an hour, send an email meanwhile, wake it and sign in again if it asks.
    *Pass if:* the email is in a few minutes after signing in, or within an hour of waking if you were still signed in, with nobody pressing anything.
11. **Pausing, and stopping.** Pause the mailbox, send an email, check; go on with it, check. Then **Stop reading it**.
    *Pass if:* nothing comes while it is paused; the email comes after; and when it is stopped, everything that came stays.
12. **Nothing on the server changed.** Look at the mailbox in a browser.
    *Pass if:* every message is where it was, and what you hadn't read is unread.

Record it as §3c says. Then change or delete the app password with the provider.

## 3f. Stage 4 on real PCs, with a real mail service: group reminders

The owner's *Installer* pass for group reminders (A29 in `06_Plan.md`; 08 §12.4), on a real Windows PC and on his Mac, before their switch goes on. Use a build from the branch that turns the switch on, the mailbox and the SMTP settings of §3e, and made-up clients only, whose addresses are mailboxes of your own. **Never try it on real clients:** each email really goes.

### The checklist

1. **Through the mail app it can't.** With Settings → Email on **Mail app**, open Communications → Group reminders.
   *Pass if:* it says that none can be sent and why, and the button opens Settings → Email. Then choose the SMTP server.
2. **Three clients.** Two with mailboxes of your own, one with an address that doesn't exist at a real provider, and a fourth client with no address. Write one with {client_name} in the subject.
   *Pass if:* the list shows three who get it and one who can't, with why, and what each gets has their own name in it.
3. **Sending.** Send it.
   *Pass if:* the two arrive, 20 seconds or so apart, each to its own client alone and with nobody else's name or address anywhere in it.
4. **The address that doesn't exist.** Wait for the mail server's answer (some take an hour), and press **Check now** in Settings → Mailboxes.
   *Pass if:* it says *Came back*, or *Not sent* if the server refused it at once, in the group reminder and in that client's conversation. If neither ever shows, keep the email the server sent back and say which provider it is.
5. **Trying again.** If it was *Not sent*: put the address right and try it again.
   *Pass if:* it arrives at the new address, and nobody else gets a second one.
6. **Closing the app half-way.** Set the pace to 60 seconds, start one to three clients, and close the app after the first has gone. Open it again.
   *Pass if:* it is paused and says why, a notification says so too, nothing goes until you press **Go on**, and then only to those who hadn't had it. Do the same once more, signing out instead of closing the app: it is paused in the same way.
7. **Asleep, and no network.** Start one, let the computer sleep for five minutes, wake it. Start another and turn Wi-Fi off.
   *Pass if:* the first goes on after waking and sends nobody two. The second pauses after three that couldn't be sent, and says so.
8. **The provider's own limit.** Ask your provider, or look up, how many emails an account may send in a day and in a minute. Send one to as many mailboxes of your own as you have, at the usual pace.
   *Pass if:* none is refused for being too fast. Write the provider and its limit in the record.
9. **Somebody who takes none.** Turn off **Takes group reminders** for one client and look at the list of a new one.
   *Pass if:* they are under *Can't*.

Record it as §3c says.

## 3h. Stage 6 on real PCs: onboarding a client

The owner's *Installer* pass for onboarding (A30 in `06_Plan.md`; 08 §12.4), on a real Windows PC and on his Mac, before its switch goes on. Use a build from the branch that turns the switch on, and made-up clients only.

### The checklist

1. **Your own list.** Settings → Onboarding, as a partner. Read the eight steps against what the practice really does. Change a wording and the days of one, move one, add one.
   *Pass if:* a step can't be moved above the one it comes after, with why; and the four the app settles have no **Remove it**.
2. **A new client.** Add one, set the status to Onboarding, and open the Onboarding tab.
   *Pass if:* your list is there, in your order, and Clients → Onboarding has them.
3. **The gate.** Try to make them Active from Edit, and from the client list with the row ticked.
   *Pass if:* both are refused and say what is left, and nothing about the client changed.
4. **What the app settles.** Put the engagement letter date on the record; record an AML check.
   *Pass if:* each step says Verified when you come back to the tab, and the one that waited for the letter is now open. Take the date off again: the step opens again.
5. **Files.** Send an email with two attachments to a mailbox the app reads, from the client's address (needs §3e's mailbox), or add two files on the Files tab. Put one on a step from *Came from the client*, or with **Put files on it…**.
   *Pass if:* the step says Received, the file opens from it, and it isn't Verified until you say so.
6. **Asking again.** Set the days to 1 in Settings → Onboarding, and look at Communications → Chasers due the next day.
   *Pass if:* the client is there with everything they owe; **Email them** opens a message with those things in it; nothing goes before you press Send; and afterwards they are gone from the list until the day after.
7. **As staff.** Sign in as somebody who is staff and looks after another client.
   *Pass if:* they see their own clients' checklists only, and can't make one active early.
8. **Through early.** As a partner, make the client active with a reason.
   *Pass if:* the checklist says who, when, why and what was left, and Security → Audit log has it.

Record it as §3c says.

## 3i. Stage 7 on real PCs: proposals and letters

The owner's *Installer* pass for proposals and letters (A31 in `06_Plan.md`; 08 §12.4), on a real Windows PC and on his Mac, before its switch goes on. Use a build from the branch that turns the switch on, made-up clients, and an email address of your own.

1. **The wording.** Settings → Proposals and letters, as a partner. Paste the practice's own engagement terms in from Word, and put its services in the fee table.
   *Pass if:* numbers, bullets and paragraphs came across, each kind says *Written* once no blank is left, and nothing else was lost that matters.
2. **A proposal for an enquiry.** Write one, look at **How it reads**, make the PDF and open it.
   *Pass if:* the page reads as the screen showed it; the firm's details are right; and it is in the enquiry's folder in File Explorer, or the Finder, under *Engagement and letters*.
3. **On paper.** Print an engagement letter of more than one page.
   *Pass if:* the pages are numbered, no heading stands alone at the foot of a page, and the place to sign is on the page of the words above it.
4. **By email.** Send the proposal to your own address by the SMTP server, then another with the mail app chosen in Settings → Email.
   *Pass if:* the first arrives with the PDF and is marked as sent; the second opens in the mail app with the PDF shown to be dragged in, and isn't marked until you say so.
5. **Accepted.** Mark the proposal as accepted and make the enquiry a client.
   *Pass if:* the services and fees are on the client's record, and the proposal and its PDF are the client's.
6. **Signed.** Write their engagement letter, print it, sign it, photograph or scan it into the client's folder, and mark the letter as signed with that file.
   *Pass if:* it can't be marked without the file or a word on where it is; the engagement date is on the record; and, with onboarding on, that step is settled.
7. **As staff.** Sign in as somebody who is staff and looks after another client.
   *Pass if:* Communications → Letters has their own clients' alone, and Settings has no *Proposals and letters*.

Record it as §3c says.

## 3j. Stage 8 on real PCs, with a real Microsoft 365 organisation

The owner's *Installer* pass for mailboxes at Microsoft 365 (A32 in `06_Plan.md`; 08 §12.4), on a real Windows PC and on his Mac, before its switch goes on. It needs a Microsoft 365 organisation with a mailbox for tests, a shared mailbox, and its administrator. Use a build from the branch that turns the switch on, client folders already chosen, and a second mailbox somewhere else to write from, whose address is on a made-up client's record. Type passwords at Microsoft and nowhere else.

1. **The registration.** Follow Settings → Email's own steps as the administrator, with **Mail app** chosen as the way emails go out. Save the two IDs.
   *Pass if:* the steps match what the Entra admin centre shows today, the IDs are saved, and emails still open in the mail app.
2. **Without the permission.** Before granting **Mail.Read**, press **Add one at Microsoft 365** and sign in.
   *Pass if:* Microsoft or the app refuses, in words that say an administrator has to allow it. Then grant it.
3. **Your own mailbox.** Add it, reading from 7 days ago.
   *Pass if:* the browser opens at Microsoft and asks for reading alone; the page it ends on says to go back to the app; the mailbox is in the list, with who signed in.
4. **A client's email.** From the second mailbox send an email with a PDF and a Word document. **Check now**.
   *Pass if:* it is in the client's conversation with both files, and the files and the email are in the client's folder. In Outlook it is **still unread**.
5. **The shared mailbox.** Add it by its address, signed in as somebody it is shared with; then try it as somebody it isn't.
   *Pass if:* the first is read; the second is refused and says it has to be shared with them.
6. **Sent from Outlook.** Answer the client from Outlook. **Check now**.
   *Pass if:* it is in the conversation as sent.
7. **Sent from the app.** Choose Microsoft 365 in Settings → Email, sign in for sending, and write to the client from their record. **Check now** twice. Then answer that email from the second mailbox, and check.
   *Pass if:* what was sent is in the conversation once, not twice; and the answer is on the client's record.
8. **The network goes.** With more than fifty emails waiting, press **Check now** and turn Wi-Fi off a few seconds later. Turn it on and check again.
   *Pass if:* the app says Microsoft couldn't be reached; the second check brings in the rest, and none twice.
9. **A new sign-in.** Change the account's password, or have the administrator revoke its sessions, and check an hour later.
   *Pass if:* the list says Microsoft asks for a new sign-in; **Sign in again** puts it right, and what came meanwhile is read.
10. **A move.** In Outlook move a client's email from the Inbox to another folder and back.
    *Pass if:* it isn't on their record twice.
11. **Nothing changed.** Look at the mailboxes in Outlook, and at the app's permissions in the Entra admin centre.
    *Pass if:* every message is where it was, unread ones are unread, and the app has no permission that writes, but for *Mail.Send* where you send through Microsoft 365.

Record it as §3c says. Then stop reading the test mailboxes, and remove the registration if it was made for the test.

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
- **macOS.** Join the Apple Developer Program, create a *Developer ID Application* certificate, and add the secrets `MAC_CSC_LINK`, `MAC_CSC_KEY_PASSWORD`, `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD` and `APPLE_TEAM_ID` as secrets of the `release` environment (A20 in `06_Plan.md`), not as repository secrets; the `mac` job reads them only once it names that environment (the code task A20 files). Turn the workflow's `mac` job on (its `if:`). The next tagged build signs and notarises both disk images (hardened runtime, `build/entitlements.mac.plist`). Without the secrets the Mac build is signed ad hoc (`build/mac-unsigned.yml`): Apple silicon runs it, and each Mac allows it once in System Settings → Privacy & Security.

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
