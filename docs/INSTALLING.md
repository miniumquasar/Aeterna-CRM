# Installing, upgrading and uninstalling AETERNA CRM

AETERNA CRM runs on Windows 10 and 11 (64-bit, Intel or AMD). Each release has one download, `AETERNA CRM Setup <version>.exe`; the same file installs the app the first time and upgrades it afterwards. There is a Mac version for Apple-silicon Macs too: what differs there is in [On a Mac](#on-a-mac), near the end of this guide.

## What you need

- Windows 10 or 11, 64-bit, with about 600 MB free for the app. The practice's data grows from there: the database, stored documents and any backups kept in the app's own folder.
- Permission to install apps for yourself. An administrator is needed only to install it for everyone who uses the computer.
- No internet connection. The app works entirely on this computer. It goes online only for the things you turn on: Companies House look-ups (with your own API key), sending email through a provider, and the optional local assistant's download. Nothing connects to the computer from outside.

## Checking the download (optional)

Each release comes with `SHA256SUMS.txt`, and the download page lists the same long number for each installer. To check yours, in PowerShell, in the folder you downloaded to:

```powershell
Get-FileHash '.\AETERNA CRM Setup 1.0.0.exe' -Algorithm SHA256
```

The number must match the one listed. If it doesn't, download the installer again and don't run the one that didn't match.

## Installing

1. **Run the installer.** Double-click `AETERNA CRM Setup <version>.exe`.
2. **"Windows protected your PC."** The first releases aren't signed with a code-signing certificate, so Windows SmartScreen doesn't know the publisher yet. Click **More info**, check it says *AETERNA CRM Setup …exe*, then click **Run anyway**. If there is no *Run anyway*, the computer's policy blocks unsigned apps: ask whoever looks after your IT to allow it, or to install it for you.
3. **Who it's for.** *Only for me* is chosen to start with and needs no administrator. *Anyone who uses this computer* installs it for every account and asks for an administrator. Each person's data is kept apart either way.
4. **Where.** The suggested folder is fine:
   - only for you: `%LOCALAPPDATA%\Programs\AETERNA CRM`;
   - for everyone: `C:\Program Files\AETERNA CRM`.
5. **Install**, then **Finish**. With *Run AETERNA CRM* ticked, it starts. There is a shortcut on the desktop and in the Start menu.

The first start opens the setup wizard: the firm's details, the first partner's account, the recovery sheet, the vault passphrase, the trial or licence, and the client workbook. [USER-GUIDE.md](USER-GUIDE.md) goes through it.

### Where the practice's data is kept

`%APPDATA%\AETERNA CRM`, for each Windows account. It holds:

- the encrypted database and its key file;
- stored documents;
- backups, unless a backup folder elsewhere has been chosen (Settings → Backups);
- the start-up log and crash reports, in `logs` and `crash-reports`.

The key file sits beside the database, so anyone signed in to that Windows account can reach both. A locked office, a locked computer and a Windows password for each person are what protect them. The printed recovery sheet is just as sensitive: keep it sealed and locked away.

## Upgrading to a new version

1. **Make a backup first**, to be safe: Settings → Backups → *Back up now*, onto another drive if you can.
2. **Close AETERNA CRM.** If it is still open, the installer asks you to close it.
3. **Run the new installer.** The SmartScreen steps are the same.
4. **Keep the answers it shows.** The page for who it's for says the app is already installed, and where; the folder is the one it's in. Change neither, so the new version replaces the old one rather than going in beside it.
5. It upgrades the app where it is, keeps the shortcuts, and **keeps all the practice's data**, the licence and the settings.
6. Start the app. About and help → *What's new* lists the changes.

An upgrade never removes data, whatever was chosen when it was installed.

## Uninstalling

1. Windows **Settings → Apps → Installed apps** (Windows 10: *Apps & features*), find **AETERNA CRM**, then **Uninstall**. The Start menu's right-click *Uninstall* goes to the same place.
2. The uninstaller's second page is **Your practice's data**:
   - **Leave the box unticked** (as it starts) to keep the data. Installing again later carries on where you left off, with nothing to restore.
   - **Tick *Also remove my data from this computer*** only when the data is safe elsewhere: a recent backup on another drive, and the recovery sheet. You are asked again before anything is removed, and it can't be undone. It removes `%APPDATA%\AETERNA CRM`: the database, its key, stored documents, settings, logs and the backups in that folder.
3. Either way:
   - backups in a folder you chose in Settings are not touched;
   - the record of the free trial stays on the computer, so a reinstall doesn't start a new trial;
   - other Windows accounts' data is not touched.

An administrator can uninstall without questions with `"<install folder>\Uninstall AETERNA CRM.exe" /S`. That always keeps the data, unless `--delete-app-data` is added.

## Moving to a new computer

Install AETERNA CRM on the new computer, then choose **Restore from a backup** on the setup wizard's first screen. You need the backup folder and the recovery sheet. [ADMIN-GUIDE.md](ADMIN-GUIDE.md) has the details. Once the new computer is working, uninstall from the old one and tick *Also remove my data*.

## On a Mac

The rest of this guide is written for Windows. On a Mac the app works the same way, and these are the differences.

The Mac app is for Apple-silicon Macs (M1 or later) with macOS 12 or later; it does not run on an Intel Mac. It is signed without an Apple Developer ID and Apple has not notarised it, so macOS doesn't know the publisher. That is how it stays: the vendor decided on 11 December 2026 not to sign it with a Developer ID (OD-136 (c)). So the first open below, and the questions after each update, are part of using the app on a Mac, not a stage that passes.

Everything in this part is for a Mac only; on Windows the steps above are unchanged.

These steps follow Apple's documented behaviour; the vendor's Mac confirms them in the Mac checklist (RELEASING §3b, P9.69), and this part is corrected where a Mac differs. (11 Dec 2026, pass 348: added.)

- **Installing.** Open `AETERNA CRM <version> arm64.dmg`: the app is on the left and Applications on the right. Drag **AETERNA CRM** onto **Applications**. To upgrade, make a backup, close the app and do the same with the new version, choosing *Replace*. The practice's data stays.
- **Moving it into Applications.** Started from anywhere else (the disk image or Downloads), the installed app offers **Move to Applications** or **Not now**. Moved, it restarts from Applications and stays put when the disk image is ejected; your data is not moved or changed. If Applications already has a copy, it asks before replacing it; if that copy is running, it offers **Switch to the running copy** or **Stay here**.
- **Installing from the unsigned file.** A build made on Linux comes as two files, `AETERNA CRM <version> arm64 unsigned.tar.gz` and the same name ending `.sha256`. It is not signed, and an Apple-silicon Mac runs nothing unsigned, so it is signed on the Mac before the first open. Put both files in one folder, open **Terminal** (Applications → Utilities), type `cd ` and drag that folder onto the Terminal window, press Return, then run these one at a time:
  1. `shasum -a 256 -c "AETERNA CRM <version> arm64 unsigned.tar.gz.sha256"`. It must answer `OK`. Anything else means the file is not the one that was built: stop, and ask for it again.
  2. `tar -xzf "AETERNA CRM <version> arm64 unsigned.tar.gz"`. It unpacks **AETERNA CRM** (the app) into the folder.
  3. `xattr -cr "AETERNA CRM.app"`. It removes the mark macOS puts on a downloaded file.
  4. `codesign --force --deep --sign - "AETERNA CRM.app"`. It signs the app for this Mac alone (the `-` means no certificate). `codesign` is part of macOS.
  5. `codesign --verify --deep --strict "AETERNA CRM.app"`. It answers nothing when the signature holds.

  Then drag **AETERNA CRM** from that folder onto **Applications**. If step 4 is left out, macOS closes the app the moment it starts. Every new build needs the five steps again, and each is a new signature, so the keychain question below may come back.
- **The first open.** macOS stops a downloaded copy the first time, saying it can't check the app. Close that message without moving the app to the Bin, then open **System Settings → Privacy & Security** (on macOS 12, System Preferences → Security & Privacy → General), find the line about AETERNA CRM and click **Open Anyway**. It asks once. A copy built on the same Mac, or one whose download mark was removed with `xattr -cr` (above), opens without this.
- **The first start.** Before the app first reads its key, it says that macOS may ask about AETERNA CRM's keychain item, and what to choose (below).
- **After each update.** Each new build is signed afresh, so macOS may treat it as a new app. On the first start of a new build, before it touches the key, the app shows *This is a new build of AETERNA CRM: macOS may ask again*. Then:
  - **The keychain.** The app keeps the database's key in your Mac's keychain. macOS may ask for your Mac's password so that AETERNA CRM can use "AETERNA CRM Safe Storage": type it and choose **Always Allow**. If you choose *Deny*, the app can't open the database and asks for the recovery sheet instead, so keep the sheet to hand.
  - **Notifications.** macOS may ask again whether the app may show notices. It may not show them at all for an app signed this way; then the notice at the top of the app says so once, and the bell still lists everything.
  - **Folders.** macOS may ask again before the app uses a folder in Documents, Desktop or Downloads, a removable drive or a network share (a backup folder or the scan inbox, for example). Allow it, or that folder can't be used.
  - **Every update.** These questions can come back after any update, for as long as the app is signed this way (OD-136 (c)). Which ones macOS asks again is recorded in the Mac checklist (RELEASING §3b) and corrected here.
- **Where the practice's data is kept.** `~/Library/Application Support/AETERNA CRM`, for each account on the Mac. It holds what the Windows folder holds (above). In Finder, choose **Go → Go to Folder…** and paste that path. Time Machine copies it with the rest of the Mac; the data folder in that copy stays encrypted, but Time Machine also copies the login keychain and the files the app saved elsewhere (a recovery sheet above all), so choose **Encrypt backups** for its disk. The app's own backups and the recovery sheet remain the way to bring the practice back ([ADMIN-GUIDE.md](ADMIN-GUIDE.md) §12).
- **Uninstalling.** Close the app and drag **AETERNA CRM** from Applications to the Bin. The practice's data stays in `~/Library/Application Support/AETERNA CRM`, so installing again carries on where you left off. To remove the data too, a partner uses Settings → Backups → **Remove from this Mac…** first, once the data is safe elsewhere (a backup from the last hour, and the recovery sheet): it deletes the data folder, the logs and the app's other files on this Mac, keeps every backup, and names the two things only you can remove, the app and the keychain item ([ADMIN-GUIDE.md](ADMIN-GUIDE.md) §12).
- **Moving to a new Mac.** As for any new computer (above): a backup and the recovery sheet. What else to expect is in [ADMIN-GUIDE.md](ADMIN-GUIDE.md) §12.

## If something goes wrong

- **"AETERNA CRM couldn't start".** The message names the step that failed and where the start-up log is (`%APPDATA%\AETERNA CRM\logs\startup.log`). Nothing in the practice's data has been changed. Send the log to support.
- **The installer says the app is still running** after you've closed it: wait a few seconds and try again, or sign out of Windows and back in.
- **Antivirus software quarantines the installer.** An unsigned installer is sometimes flagged. Check the checksum (above), then allow it, or ask support.
- **Support:** info@bitopi.co.uk, 07555 221010, or the form in About and help (Help → Guides and help), which writes the email for you with this copy's version and system.
