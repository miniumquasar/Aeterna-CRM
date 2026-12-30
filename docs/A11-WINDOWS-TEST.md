# A11: the Windows test of stage 1 (P9.10)

The owner's *Installer* pass for P9.10 (`06_Plan.md`, A11; 07 §40, §41, §64), on one real Windows PC with OneDrive signed in. It checks the two switches P9.10 turns on: the stop at start-up before a data folder a sync program keeps, and the first-run question. P9.10 is ticked only once these results are back and recorded in `PASSES.md` as an *Installer* pass.

Use **made-up data only**: a test firm and a made-up client. Never use the practice's real data, its workbook or its recovery sheet for this.

Client folders and tags have a test sheet of their own, for a Windows PC and a Mac: [RELEASING.md](RELEASING.md) §3c (A26).

## Before you start

- **The installer.** `AETERNA CRM Setup 5.1.0.exe` (unsigned, about 93 MB), built from branch `feat/several-pcs-stage-1-on` at commit `82e91b3`. GitHub's machines refused every run on 23 Nov 2026 ("an Actions budget is preventing further use"), so it was built on Linux with `npm run dist:win:linux`, as pass 222's was, and handed to you directly. Its SHA-256 is `19e6b125941a08c2128b6c6540154e6ae0867a9612c6e40f15c0c4357964ec7b`. Check it in PowerShell before installing: `Get-FileHash "$env:USERPROFILE\Downloads\AETERNA CRM Setup 5.1.0.exe"`. Once Actions can run again, the same installer is the `AETERNA-CRM-windows-x64` download of a *Build* run started by hand on this branch (Actions → Build → Run workflow → branch `feat/several-pcs-stage-1-on`, *Build the installer* ticked).
- **SmartScreen** warns because the installer is unsigned: choose *More info* → *Run anyway*.
- **OneDrive** signed in and running, showing "Up to date". In OneDrive's settings, keep the test folders below on this device (right-click → *Always keep on this device*) so the hashes read the files, not placeholders.
- If an older AETERNA CRM is installed on this PC, uninstall it first and tick *Also remove my data* (only if it holds test data).
- Use **PowerShell** (not as administrator) for the commands, except step 4's `mklink`, `rmdir` and `ren`, which is in **Command Prompt**. `$env:OneDrive` is your OneDrive folder; type `$env:OneDrive` to see it. If it is empty, use the full path of your OneDrive folder instead.
- Take a screenshot (Win+Shift+S) of every message box the app shows.

## The steps

1. **A standard installation starts as before.**
   Run the installer. Start AETERNA CRM. It asks **"Does your practice already use AETERNA CRM?"**. Under **No: set up a new practice**, choose **Start a new practice** (not the one that brings in a workbook), and go through the wizard with a made-up firm ("Test Practice Ltd") and a made-up partner. Save the recovery sheet as a PDF somewhere outside OneDrive. Add one made-up client. Sign out, sign in again, then quit (close the window).
   *Pass if:* the question appeared, the wizard finished, and the client is there after signing in again. No warning about OneDrive appeared (the data folder, `%APPDATA%\AETERNA CRM`, is not in OneDrive).

2. **A pointer into OneDrive with no database gives the question, and *Use this PC's own folder* works.**
   With the app closed, make an empty folder in OneDrive and point the app at it:
   ```powershell
   New-Item -ItemType Directory "$env:OneDrive\AETERNA Empty" -Force; [IO.File]::WriteAllText("$env:APPDATA\AETERNA CRM\data-location.json", (@{version=1; root="$env:OneDrive\AETERNA Empty"} | ConvertTo-Json))
   ```
   Start AETERNA CRM.
   *Pass if:* before any window opens, a message box says the data folder is set to that folder, which OneDrive keeps, with the buttons **Use this PC's own folder** and **Quit**. Press **Use this PC's own folder**. The app restarts and opens this PC's own practice (the sign-in page for Test Practice Ltd). `Get-ChildItem "$env:APPDATA\AETERNA CRM" -Filter "data-location.json*"` shows the pointer renamed `data-location.json.set-aside-<date>`, and `Get-ChildItem "$env:OneDrive\AETERNA Empty"` shows the folder still empty. Quit the app.

3. **A pointer into a OneDrive folder holding a test practice is stopped with the same two choices, and the cloud folder's listing and hashes are unchanged.**
   With the app closed, copy the test practice into OneDrive and point the app at it:
   ```powershell
   Copy-Item "$env:APPDATA\AETERNA CRM" "$env:OneDrive\AETERNA Practice" -Recurse; Remove-Item "$env:OneDrive\AETERNA Practice\data-location.json*"; [IO.File]::WriteAllText("$env:APPDATA\AETERNA CRM\data-location.json", (@{version=1; root="$env:OneDrive\AETERNA Practice"} | ConvertTo-Json))
   ```
   Wait for OneDrive to show "Up to date". List and hash the cloud folder **before**:
   ```powershell
   Get-ChildItem "$env:OneDrive\AETERNA Practice" -Recurse -File | Get-FileHash -Algorithm SHA256 | Select-Object Path, Hash | Export-Csv "$env:USERPROFILE\Desktop\a11-before.csv" -NoTypeInformation
   ```
   Start AETERNA CRM. Press **Quit**. Then start it again and this time press **Use this PC's own folder**; once it has restarted on its own practice, quit it. Hash the folder **after**, and compare:
   ```powershell
   Get-ChildItem "$env:OneDrive\AETERNA Practice" -Recurse -File | Get-FileHash -Algorithm SHA256 | Select-Object Path, Hash | Export-Csv "$env:USERPROFILE\Desktop\a11-after.csv" -NoTypeInformation; Compare-Object (Import-Csv "$env:USERPROFILE\Desktop\a11-before.csv") (Import-Csv "$env:USERPROFILE\Desktop\a11-after.csv") -Property Path, Hash
   ```
   *Pass if:* both starts stopped with a message box naming the folder and OneDrive, with **Use this PC's own folder** and **Quit**; and the last command prints **nothing** (no file added, removed or changed in the cloud folder).

4. **A link from the data folder into OneDrive is stopped.**
   With the app closed, set this PC's data folder aside and put a link to a OneDrive copy in its place. In PowerShell:
   ```powershell
   Rename-Item "$env:APPDATA\AETERNA CRM" "AETERNA CRM.a11-kept"; Copy-Item "$env:APPDATA\AETERNA CRM.a11-kept" "$env:OneDrive\AETERNA Linked" -Recurse; Remove-Item "$env:OneDrive\AETERNA Linked\data-location.json*"
   ```
   Then in **Command Prompt**:
   ```bat
   mklink /J "%APPDATA%\AETERNA CRM" "%OneDrive%\AETERNA Linked"
   ```
   Start AETERNA CRM.
   *Pass if:* a message box says the data folder on this PC is a link into OneDrive, with **Use this PC's own folder** and **Quit**. Press **Quit**. `Get-ChildItem "$env:OneDrive\AETERNA Linked" -Recurse` still shows the practice's files. From the build that holds P9.10b, also: `Get-Content "$env:LOCALAPPDATA\AETERNA CRM\logs\startup.log" -Tail 5` shows the stop (`sync-folder guard stopped start-up (link, the folder is a link)`) and `Quit chosen; nothing was changed`, and `"$env:OneDrive\AETERNA Linked\logs"` holds no `startup.log` newer than the copy made above.
   Put things back, in Command Prompt (`rmdir` without `/S` removes the link only, never the OneDrive folder):
   ```bat
   rmdir "%APPDATA%\AETERNA CRM"
   ren "%APPDATA%\AETERNA CRM.a11-kept" "AETERNA CRM"
   ```
   Start the app once more: it opens Test Practice Ltd as before. Quit.

5. **A SharePoint library synced by OneDrive is recognised.**
   In a browser, open a SharePoint site of your Microsoft 365 account (a test site or a Teams channel's files) and press **Sync** on its document library, so OneDrive adds it under your profile (a folder such as `C:\Users\<you>\<Organisation>\<Site> - Documents`, outside the OneDrive folder). Do **not** use *Add shortcut to My files*: that puts it inside OneDrive and tests nothing new. Find the folder and the key OneDrive registered:
   ```powershell
   Get-ItemProperty "HKCU:\Software\SyncEngines\Providers\OneDrive\*" | Select-Object PSChildName, MountPoint
   ```
   With the app closed, point it at a new folder inside the library (put the library's folder in place of the path in quotes):
   ```powershell
   $lib = "C:\Users\<you>\<Organisation>\<Site> - Documents"; [IO.File]::WriteAllText("$env:APPDATA\AETERNA CRM\data-location.json", (@{version=1; root="$lib\AETERNA Test"} | ConvertTo-Json))
   ```
   Start AETERNA CRM.
   *Pass if:* it stops with the message that the folder is kept by OneDrive, with **Use this PC's own folder** and **Quit**. Press **Use this PC's own folder**; it opens Test Practice Ltd. Nothing was created in the library.

## Afterwards

Remove the test folders from OneDrive (`AETERNA Empty`, `AETERNA Practice`, `AETERNA Linked`, and `AETERNA Test` in the library if it exists): they hold the test practice's encrypted data. Uninstall AETERNA CRM with *Also remove my data* ticked if the PC is not kept for further tests.

## What to send back

- For each of steps 1 to 5: **PASS** or **FAIL**, and on a FAIL what happened instead.
- The screenshots of every message box.
- `a11-before.csv` and `a11-after.csv` from your Desktop, and what `Compare-Object` printed (nothing, or its lines).
- The output of the `Get-ItemProperty … SyncEngines …` command in step 5.
- The two logs in `%APPDATA%\AETERNA CRM\logs\`: `startup.log` and `app.log` (they hold no client data), and, from the build that holds P9.10b, step 4's `%LOCALAPPDATA%\AETERNA CRM\logs\startup.log`.
- Your Windows version (`winver`) and OneDrive's version (OneDrive → Settings → About).

The results are recorded as an *Installer* pass in `docs/PASSES.md`, and P9.10 is ticked then. A wrong match or a missed folder (most likely in step 5, whose registry read was written from Windows knowledge, 07 §40.1) is filed as a lettered task under P9.10.
