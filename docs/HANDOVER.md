# Handover: where the build stands

This file says where the build stands, which repository to use, how to run the next batch, what the owner has to do and what waits for his answer.
The rules themselves stay in `CLAUDE.md` and `docs/06_Plan.md`. The plan's header line gives the current code baseline and last pass.

## Two repositories (from 13 December 2026)

On 13 December 2026 the owner decided that future Mac work goes into a second GitHub repository: "yes, do future Mac work in Aeterna-CRM-MAC" (OD-144, `06_Plan.md`).
Earlier that day he had asked for a copy of the full Mac build there, with the Windows version kept here.

| | `Aeterna-CRM` (this repository) | `Aeterna-CRM-MAC` |
|---|---|---|
| What it is | The Windows version: the integration branch `claude/aeterna-crm-build`, its plan, documents and passes | The Mac version: blocks 9G and 9I and every later Mac-only task |
| Visibility | Private | Public, with an MIT licence file the owner added (its `package.json` still says `UNLICENSED`); he will make it private later |
| Its start | This history | `main` at `0cc1c7e`: one snapshot commit of the combined Mac test build (`scratch/mac-preview-9i` at `c6fd096`), with no history |
| Passes | Its own `docs/PASSES.md`; 365 is the review of OD-144's records, 368 the review of the Windows research (14 Dec 2026, pass 368, R1-14; was "365 is the review of OD-144's records") | Its own `docs/PASSES.md`: 366 and 367, continuing this log's numbers (14 Dec 2026, pass 368, R1-14; was "from 366") |

- **What moves there:** blocks 9G and 9I and their Close (9G's P9.61 to P9.68c, with P9.62c to P9.68g, were built and ticked here on `chore/merge-9g`, passes 348 to 353, and the snapshot there holds them ticked); P9.69, the Mac Installer pass on the owner's M4 Max (A15's Mac half); the Mac test builds; P9.77b;
  the splits of the eleven files the combined Mac work made too long for the size ratchet (P4.17); and every later Mac-only task.
- **What stays here:** the Windows version. The integration branch never merges `chore/merge-9g`, 9G's five lane branches
  (`feat/mac-packaging`, `fix/mac-runtime`, `feat/mac-words-and-keys`, `feat/mac-displays`, `feat/mac-wide-colour`), `feat/mac-touch-id` or the 9I branches
  (`docs/mac-9i-records`, `feat/mac-9i-shell`, `feat/mac-9i-documents`, `feat/mac-9i-look`, `feat/mac-9i-performance`, `feat/mac-9i-notices`, `docs/mac-9i-guides`).
  They stay here, pushed and unmerged; no session deletes a branch or a worktree.
  Block 9G's rows stay in the plan, P9.61 to P9.69 unticked (P9.61 to P9.68c ticked only on `chore/merge-9g`), each with a dated pointer to OD-144.
  (13 Dec 2026, pass 365, F1, F7, F8.) Was: "never merges `chore/merge-9g`, `feat/mac-touch-id` or the 9I branches", "pushed and unmerged, for the owner to delete when he chooses;" and "What moves there: blocks 9G and 9I and their Close;".
- **Fixes for both platforms:** `fix/key-and-temp-store` (OD-141 (b)) merged here on 25 Dec 2026 (`d6eaf32`), at a Close of its own (P11.5) with its *Full check*, pass 370.
  (25 Dec 2026, P11.5.) Was: "still merges here, at a Close of its own with its *Full check*, which waits on OD-134 (a fixed exceljs)".
  Aeterna-CRM-MAC already holds it. Any later fix that applies to both platforms still goes to both (the owner's words). How is this session's proposal, for the owner to confirm:
  the fix is written in each repository, on a branch of its own there, and no commit or patch is carried from here into Aeterna-CRM-MAC.
  (13 Dec 2026, pass 365, F2.) Was: "Any later fix that applies to both platforms is built here and ported to Aeterna-CRM-MAC by patch."
  (25 Dec 2026, OD-157.) The owner decided how: by patch ("Carry it by patch"), each patch first searched for the protected words (`08_Client_Files_Messages_Onboarding.md` §12.3; *Phase 11*).
  The proposal above, to write each change afresh in each repository, was the choice he did not take.
- **While Aeterna-CRM-MAC is public:** nothing from this repository's history or its `recovered-from-claude-chat/` folder goes into it,
  and no file, commit or branch there names the practice, its workbook or the owner. Check before every push there: the privacy counts and `node scripts/secret-scan.mjs --all`.
- **Its records at its start:** its documents hold both sides of each scratch merge side by side (rows repeated, a task both ticked and unticked),
  and its size check fails on the eleven files above. Both are its own first tasks, recorded in its own passes.
- **`CLAUDE.md` and `.cursorrules`** still say the project uses one GitHub repository. No agent edits either file; the new wording waits for the owner to apply it.
  Proposed for both: replace "The project uses one GitHub repository, `<owner>/Aeterna-CRM` (from 3 November 2026, named `Aterna-CRM` until 8 November 2026;
  `docs/HANDOVER.md` says why). It is private, but treat it as if public:" with "The project uses two GitHub repositories: `<owner>/Aeterna-CRM`
  (from 3 November 2026, named `Aterna-CRM` until 8 November 2026; `docs/HANDOVER.md` says why), private, the Windows version; and `<owner>/Aeterna-CRM-MAC`
  (from 13 December 2026, OD-144), public for now, the Mac version, which never takes anything from the first's history or its `recovered-from-claude-chat/` folder.
  Treat both as if public:". `<owner>` is the account both files name today; the rest of the paragraph stays as it is.

## Windows enhancements (from 13 December 2026)

On 13 December 2026 the owner asked for the Windows version what the research of 10 December gave the Mac: "like mac research do a windows based hardware and software enhancement and animation and other features and keep all the research findings on windows repository so that the development can carried from there."

- **Where it is:** `docs/WINDOWS-ENHANCEMENTS.md` is the way in. The folder `docs/windows-enhancements/` holds the catalogue (`catalogue.json`, rendered as `CATALOGUE.md` and one file per group),
  every checked fact (`FACTS.md`), what was ruled out (`NOT-ADOPTED.md`), the comparison with the Mac (`MAC-PARITY.md`), what each research area returned (`research/`) and the probes it ran (`research/probes/`).
  `python3 -I docs/windows-enhancements/render.py` renders the Markdown, `WINDOWS-ENHANCEMENTS.md` included, from the JSON; `--check` fails when any of it disagrees.
- **What it found:** 366 enhancements, W-001 to W-366, in 16 groups: 6 the Windows version already has (A), 96 that can be built now (B), 213 that need the owner's ruling (C), 27 that need new parts (D), 8 that need signing or a package (E), 7 that need special hardware (F) and 9 that cannot or should not be done (G). W-366 was added on review (pass 368).
- **Nothing is built.** No task is filed and no code has changed. OD-145 (`06_Plan.md`) holds the choice of entries and the owner's twelve questions, DEC-W1 to DEC-W12; the plan's *Parked* table has its row.
  (25 Dec 2026, P11.5.) One entry is done, by a task that was already decided: W-140, *Merge the decided key and scratch-data fix* (OD-141 (b)), is `fix/key-and-temp-store`'s merge (`d6eaf32`, pass 370).
  Its `plannedAs` says so. The catalogue, `FACTS.md` and `MAC-PARITY.md` otherwise describe that branch as unmerged, as at `575f8d6`, the head they were checked against, and are left as the research wrote them.
- **How to carry on:** `WINDOWS-ENHANCEMENTS.md` §8. Record the owner's answers as owner decisions; check each chosen entry again against its sources and the code;
  design a block the way 9G was designed (P9.60), with its entry in `01_PRD.md`; set `plannedAs` on the entry and run `python3 -I docs/windows-enhancements/render.py` (then `--check`) in the same commit;
  build on branches; and prove on a real Windows PC what Linux cannot show.
- **The Mac:** `MAC-PARITY.md` sets each Mac catalogue entry and each built Mac task against Windows. A Windows task may read the Mac code (in `Aeterna-CRM-MAC`, and on the unmerged 9G and 9I branches here),
  but writes and tests its own on a branch here (OD-144 (2); how a both-platform fix travels awaits the owner, OD-144 (3), `WINDOWS-ENHANCEMENTS.md` §10, *Conflicts between areas* (5)).
- **Checked:** the research areas each had a second reviewer; the research and its records were reviewed as pass 368 (`PASSES.md`) and repaired on the same branch. Nothing was run on a Windows PC.
- (14 Dec 2026, pass 368, R1-6 to R1-8, R3-2, R4-5.) Was: "and what each research area returned (`research/`)", "`python3 docs/windows-enhancements/render.py` renders the Markdown from the JSON; `--check` fails when they disagree",
  "365 enhancements, W-001 to W-365, … 99 that can be built now (B), 209 that need the owner's ruling (C)", "design a block the way 9G was designed (P9.60); set `plannedAs` on the entry; build on branches",
  "but writes and tests its own on a branch here (OD-144)" and "the records were reviewed as pass 368".

## Phase 11: client files, messages and onboarding (from 25 December 2026)

On 25 December 2026 the owner approved one programme of new work: client folders with tags, email in and out, a WhatsApp link, and enquiries with onboarding ("Approve the whole plan", OD-146). He answered seventeen questions that day, put to him together with no answer assumed, as he asked.

- **Where it is:** `docs/08_Client_Files_Messages_Onboarding.md` is the plan: his requests, the seventeen decisions, the research, each part's design, the nine stages, the risks and the sources. OD-146 to OD-158 (`06_Plan.md`) are his answers, each with every choice its card offered; OD-13, OD-134 and OD-144 carry dated notes.
- **What is filed:** Phase 11's block 11A, P11.1 to P11.6, and block 11B, client folders and tags, P11.7 to P11.72, filed by P11.6 on 25 Dec 2026 (*Phase 11* in the plan). Each later block, 11C to 11I, is filed by its own design task, the way P9.60 designed block 9G; nothing of it is built before that.
  (25 Dec 2026, P11.6.) Was: "Phase 11's block 11A, P11.1 to P11.6 (*Phase 11* in the plan). Each later block, 11B to 11I, is filed by its own design task".
- **The order:** P11.1, the records, merged with `--no-ff` and no *Full check* (documents only). Then `chore/phase-11-clear-the-way`: P11.2 (the unzipper override the owner chose for OD-134), P11.3 (what else the audits report) and P11.4 (the plan tools), merged with the first *Full check* since pass 346. Then P11.5, the Close of `fix/key-and-temp-store`. Then P11.6, block 11B's design, and block 11B itself: client folders and tags, first by his choice (OD-156).
- **Where stage 0 stands (25 Dec 2026):** P11.1 to P11.5 are done. `docs/phase-11-records` merged as `0f38732` (documents only). `chore/phase-11-clear-the-way` merged as `0ca569d` with pass 369,
  the first *Full check* to pass since pass 346: the unzipper pin (P11.2, with P11.2a and P11.2b for what it changed in the packed app), `parse5` upgraded and two more `tar` advisories listed on the owner's answer (P11.3), and the plan tools (P11.4).
  `fix/key-and-temp-store` merged as `d6eaf32` with pass 370 (P11.5). The app's code is as at `33f2edb`. P11.6, block 11B's design, is on `docs/phase-11b-design`: documents only, so its merge takes no *Full check*.
- **Block 11B, how to build it:** one hundred and eighty-two tasks (ninety-one when filed; the rest split off or added while building, each with its reason in its row; counted from the plan on 30 Dec 2026, after pass 386: 15, 11, 6, 17, 10, 24, 13, 24, 11, 11, 23 and 13 on the feature branches below in their order, three on `feat/files-switch`, and one on the documents branch) on thirteen feature branches and one documents branch, in the order of the table under *11B* in the plan: `feat/files-domain`, `feat/files-location`, `feat/files-folders`, `feat/files-index`, `feat/files-tags`, `feat/files-actions`,
  `feat/files-sealed`, `feat/files-tab`, `feat/files-screen`, `feat/files-drop-paste`, `feat/files-backup`, `feat/files-on`, and then `feat/files-switch`, which waits on the owner and which nothing after it waits for. Cut each from the integration branch once the one before it has merged; one task, at most three code files, `npm run gate`, the tick; the *Full check* at the merge.
  Read 08 §5 and §5.7, `01_PRD.md` §4.16, `02_AppFlow.md` §11.4, §11.17, §12.2 and §13.12, `03_UI_Spec.md` §7.6, `04_TRD.md` §5.8 and §9.19 and `05_Schema.md` §6.7.4 to §6.7.8 first: they hold the block as *target*.
- **Where stage 1 stands (30 Dec 2026):** twelve of the thirteen branches are merged, one hundred and seventy-eight of the hundred and eighty-two tasks. What is left is the switch with its texts (P11.71, P11.71a and P11.71b), which waits on the owner, and P11.72, the design of stage 2, which doesn't. `feat/files-domain` merged as `c5a6a79` with pass 371 (P11.7 to P11.11): the `clientFolders` switch, off; the files domain in the contract;
  the page told which switches are on; migration `1301_client_files`; `pcFolder` in the data paths; the names of client folders. `feat/files-location` merged as `062f58c` with pass 372 (P11.12 to P11.16b, with P11.14a, P11.14b, P11.15a and P11.15b):
  the place the folders are kept (`src/main/files/location.ts`: its marker, each PC's own path, the refusals), the channels `fileLocation.get`, `.choose`, `.connect` and `.open`, and Settings → Client folders, listed only while the switch is on.
  `feat/files-folders` merged as `ac6fb48` with pass 373 (P11.17 to P11.19, with P11.17a, P11.18a and P11.18b), checked on its head `5a17ad8`: each client's folder (`src/main/files/folders.ts`). Its record is made inside the change that makes a client, with the switch on, and for any client found without one;
  `makeFolders()` is one pass over the place's top level that makes the folders, adopts ones already there, follows one a person renamed and records one that has gone; `remakeFolder()` makes one when a person asks; and two checks keep a client whose folder holds a file's record and a person who added one (`files.clientFiles`, `files.addedBy`).
  `feat/files-index` merged as `9b9fde9` with pass 374 (P11.19a and P11.20 to P11.28c, with P11.24a to P11.24c and P11.28ba), checked on its head `f94d2ec` at the second run: the index of the files in each client's folder (`src/main/files/file-id.ts`, `walk.ts`, `index-store.ts`, `match.ts`, `scan.ts`, `watch.ts`).
  `scanLocation()` runs only against the practice's own marked place, makes and adopts the folders, matches what it finds to the records and records each run; the jobs `files.scan` (45 seconds after start-up, then hourly) and `files.watch` (after a change, on a local disk) run it, and so does Scan now (`files.scanNow`, with its button in Settings → Client folders), which stays open while the app is read-only.
  `feat/files-tags` merged as `e12a2a4` with pass 375 (P11.29 to P11.32, with P11.29a to P11.29c, P11.30a, P11.31a and P11.31b), checked on its head `9f3610b` at the second run: tags. Migration `1302_file_tags` makes `file_tags` and `client_file_tags` and seeds the sixteen ready-made tags (Category with the ten sub-folders, Tax year, Source with Email, WhatsApp and Scan);
  `src/main/files/tags.ts` is the one module that writes them (`listTags()`, `saveTag()`, `removeTag()`, `setTags()`, `taxYearTag()`); the channels are `fileTags.list` (client-scoped by its counts), `fileTags.save` and `fileTags.remove`. Every change is audited and no file is touched.
  `feat/files-actions` merged as `341e05b` with pass 376 (P11.33 to P11.43c, with P11.34a to P11.34c, P11.36a, P11.38b, P11.39a, P11.40a, P11.41a and P11.42a), checked on its head `e98b62f` at the first run: what the app does with a file. `listing.ts` lists a client's files from the index; `place.ts` finds a client's folder, a sub-folder and a file on this PC's disk, each path held inside the place, and gives a file a name without replacing one; `add.ts` copies chosen files in; `open.ts` opens a file where it is, shows it and opens the folder, and runs nothing; `change.ts` renames a file, keeps a note on it, moves files between sub-folders or clients and forgets a missing file's record (a partner); and the scan asks the disk again before it calls a file missing or moved.
  The channels, each client-scoped and proved by a fixture: `files.list`, `files.open`, `files.show`, `files.openFolder`, `files.add`, `files.makeFolder`, `files.update`, `files.move`, `files.tag` and `files.forget`. No migration and no screen.
  `feat/files-sealed` merged as `f9326b4` with pass 377 (P11.44 to P11.48a, with P11.44a, P11.44b, P11.45a, P11.46a, P11.46b, P11.47a and P11.47b), checked on its head `f4a916c` at the first run: the sealed store. `seal.ts` seals a file from a client's folder into the comms domain's encrypted store and unseals it again (a manager or a partner), and whichever copy is about to be the only one is read back before the other goes, with the records written in between; the documents store gives the steps and stays the one writer of `documents` (`storeSealedFile()`, `releaseSealedFile()`); `sealed-index.ts` gives every stored document its record as a sealed file of its client's, when the client's files are listed and at a full scan; and `add.ts` adds files sealed from the start (`addSealedFiles()`), which is how an identity document is added.
  The channels `files.seal` and `files.unseal` (client-scoped and proved by fixtures; the second for managers and partners), and `files.add` with `sealAs`. A document the app makes is audited as `documents.generate`. No migration and no screen.
  `feat/files-tab` merged as `ce8dd16` with pass 381 (P11.49 to P11.56 with P11.49a, P11.49b, P11.50a, P11.50b, P11.51a to P11.51d, P11.52a, P11.53a to P11.53d, P11.54a, P11.54b and P11.55a; and P11.2c), checked on its head `de2d158` at the second run: the first screen of the files domain, the Files tab on a client's record, in seventeen files under `src/renderer/src/screens/files`. `ClientFilesTab` with its hook and view is the tab; `FileDialog`, `TagPicker`, `MoveDialog` and `SealDialog`, each with a hook and a view, are its dialogs; `filesState.ts` holds the list's pure rules (search, order, groups) and `NamedFiles.tsx` the list of named files the dialogs share.
  Nothing under `src/main` or `src/shared` changed: no channel, no table, no migration. `GlassTable`'s `hideBelow` takes `2xl`.
  With the switch on, a client's record has a **Files** tab where Documents was: the client's files as the index has them, a search as it is typed, groups by folder, tag, type and month, sorting, adding to a sub-folder or sealed, opening and showing, the file dialog (name, note, folder, another client), the tag picker with New tag and Manage tags, ticked files with **Tags…**, **Move…**, **Seal…** and **Unseal…**, a notice when an added file was filed already, a Copy badge, the missing files in a list of their own with **Forget** for a partner, and a list that is read again on `files.changed` and when the window comes back to the front.
  With the switch off the app is as it was (the smoke test shows 12 client-file tabs either way, 13 settings sections with it off and 14 with `AETERNA_CLIENT_FOLDERS=1`).
  `feat/files-screen` merged as `af628b2` with pass 382 (P11.56a to P11.59d), checked on its head `f8aeeca` at the second run: the Files list across clients, a tab of the Clients screen while the switch is on. `src/main/files/search.ts` is the search (words in the name or the note, tags with those under them, kinds, two days, states, one client, six orders, pages of fifty), the channel `files.search` a client-scoped read; `useFilesTab.ts`, `FilesTabView.tsx` and `FilesTab.tsx` are the list, with **Tags…** and **Seal…** for ticked files and each row's way to its client's own tab; and Go to… finds it (`searchProvidersFor`).
  The domain's two jobs moved to `src/main/ipc/files-jobs.ts`. No table and no migration. The app's code is as at `7104759`.
  `feat/files-drop-paste` merged as `4bda608` with pass 383 (P11.60 to P11.62a), checked on its head `c5f806a` at the first run: adding files to a client by dropping them on its Files tab and by pasting there. `src/main/files/clipboard.ts` reads what the clipboard holds to file (a file copied in File Explorer or Finder, or a picture); the channels are `files.paste` and `files.addDropped`, both client-scoped, settled with `files.add` by one function; the preload reads a dropped file's path (`addDropped()` on the bridge, which takes `File` objects); and `useAddingFiles.ts` holds the tab's three ways in.
  No table and no migration. The app's code is as at `fc64abf`.
  `feat/files-backup` merged as `16d5105` with pass 384 (P11.63c to P11.65l), checked on its head `beeb974` at the first run: backups that hold the client folders too. `src/main/backup/client-folders.ts` keeps their files in the backup's own store, checks them and puts them back; `keep.ts` is what every kind of file is kept by; the files domain hands the folders over (`src/main/files/for-backups.ts`) and writes a file back where it lay (`put-back.ts`).
  A backup says how many files it holds, or why it holds none. Settings → Backups has the figure and, for partners, **Put the client folders back** (`backup.restoreClientFolders`, with the password, open while read-only). A partner whose client folders are lost can connect a PC to an empty folder and start them again there (P11.64c). Migration `0303_backup_client_folders`, four columns on `backups`. The app's code is as at `ec1627c`.
  `feat/files-on` merged as `52b53d7` with pass 386 (P11.66b to P11.70f), checked on its head `da80906` at the first run: the stage driven end to end in the built app (`e2e/flows/client-files.mjs`), the guides, `RELEASING.md` §3c's checks for real PCs, the specifications as built, the review (pass 385) and its findings: a sealed file's category and its deletion in its dialog, Activity's words, and what a PC stopped half-way left behind, which the next scan of every folder settles (`src/main/files/leftovers.ts`).
  No table, no migration, no channel. The app's code is as at `11875c1`.
  `docs/phase-11c-design` (P11.72, 30 Dec 2026) designed stage 2 and filed it as block 11C. The switch, `feat/files-switch`, waits for A21 and A26.
- **Block 11C, how to build it (30 Dec 2026):** enquiries and the review list (08 §6, and §6.1 for what the design settled), 139 tasks, P11.73 to P11.203 with P11.89a, P11.89b, P11.102a, P11.125a, P11.178a, P11.178b, P11.178c and P11.197a, on the branches of the table under *11C* in the plan: `feat/intake-foundation`, `feat/enquiries`, `feat/enquiry-folders`, `feat/enquiry-convert`, `feat/enquiries-screen`, `feat/held-messages`, `feat/review-list` and `feat/intake-on`; then `docs/phase-11d-design` for stage 3; and `feat/intake-switch`, which waits for A27. Cut each from the integration branch once the one before it has merged.
  It doesn't wait for stage 1's switch: everything is behind a switch of its own, `enquiries` (`AETERNA_ENQUIRIES=1` for a copy run from source), and with it off the app must be as it was. Read 08 §6, `01_PRD.md` §4.17 and §4.18, `02_AppFlow.md` §11.4, §11.5, §11.27, §12.3 and §13.13, `03_UI_Spec.md` §7.7, `04_TRD.md` §9.20 and §9.21 and `05_Schema.md` §6.7.9 to §6.7.13 first: they hold the block as *target*.
  `feat/intake-foundation` merged as `d6d6037` with pass 387 (P11.73 to P11.89b), checked on its head `4f98889`: the switch, what an enquiry and a held message are (`src/shared/domain/intake.ts`, `src/shared/domain/messages.ts`), the two domains with no channel of their own yet (`src/main/ipc/intake.ts`, `src/main/ipc/messages.ts` and their contracts), and migrations `1401_enquiries` and `1501_messages`. Nothing shows on a screen yet. The app's code is as at `b106e23`.
  Since P11.89a a list somebody comes back to is read again if anything was changed while it was off the screen (`src/renderer/src/lib/live.ts`): a flow that waits for the old state, or presses a button the new state no longer has, fails, so follow what the screen shows now.
  `feat/enquiries` merged as `2cbf3ef` with pass 388 (P11.90 to P11.102a), checked on its head `21be139`: what the app does with an enquiry, in `src/main/intake` — who sees it (`access.ts`), saving and reading one (`enquiries.ts`), the list, what it may duplicate, the periods, its steps and its timeline — and their channels (`src/main/ipc/intake.ts`). Staff see their own; managers and partners see all. The audit log says what was done to which enquiry, by its number, and never whose it is. The app's code is as at `7ee3aaa`.
  `feat/enquiry-folders` merged as `7fd1955` with pass 389 (P11.103 to P11.115), checked on its head `30e3282`: an enquiry's folder, under *Enquiries* in the practice's place (`src/main/files/enquiry-folders.ts`). It is made with the enquiry's record, scanned with the clients' folders, filled, opened, handed over to a client whole or erased (`hand-over.ts`), and an erased enquiry's files are left out when the folders are put back from a backup. The files domain knows a folder and never whose it is: the intake domain says that, through `setEnquiryKeeper()` (`src/main/intake/folders.ts`). The app's code is as at `2c58d60`.
  `feat/enquiry-convert` merged as `22f8db1` with pass 390 (P11.116 to P11.125a), checked on its head `8453ddc`: an enquiry becomes a client once, whole or not at all, the folder on the disk included (`src/main/intake/convert.ts`: the folder moves first and is moved back when anything after it is refused); a lost one is erased with its folder after the practice's period, by a job once a day, or at once by a partner with the password (`erase.ts`), and is neither opened again nor erased twice while that runs; and the two periods are settings. The app's code is as at `523b42e`.
  `feat/enquiries-screen` merged as `218b5fd` with pass 391 (P11.126 to P11.154), checked on its head `ed52a48`: Clients → Enquiries, an enquiry's own screen with its timeline and its files, its dialogs, **Go to…**, and the flow `e2e/flows/enquiry.mjs`. `backup-queries` left the first-load file: something the first screen doesn't need is imported by the screen that does. The app's code is as at `a8d9e98`.
  `feat/held-messages` merged as `e36b194` with pass 392 (P11.155 to P11.178c), checked on its head `b369502`: the review list's own side, in `src/main/messages`. A message is held whole and encrypted, with its files (`held-files.ts`: under a number alone, read back before anything counts on them, and never opened if one is found plain); it is attached to a client or an enquiry, blocked or dismissed; and what nobody acts on goes after the practice's period. What a message brought has the tag Source / Email or Source / WhatsApp on a client's record. What is asked before the disk is waited for is asked again after it, inside the change that writes. The app's code is as at `e071a4a`.
  `feat/review-list` merged as `d59afac` with pass 393 (P11.179 to P11.196), checked on its head `b54bca1`: Communications → Review list with a message and its four actions, adding one by hand, Settings → Enquiries and messages, and the files kept with an enquiry on its screen. That a message was dealt with is heard before the answer to the call that did it comes, so a dialog holds the message it was opened for (`useHeldMessage.ts`). The app's code is as at `56c5e14`.
  `feat/intake-on` merged as `ff2dd14` with pass 395 (P11.197 to P11.201), checked on its head `6956dc2`: the flow `e2e/flows/review-list.mjs`, the test that neither log holds anything of an enquirer's (`tests/main/intake/log-leak.test.ts`), enquiries and the review list in the guides (USER-GUIDE §8b and §8c, ADMIN-GUIDE §3c), the checks for real PCs (`RELEASING.md` §3d), the specifications read against the code, and the review of stage 2. **The stage is built.** What is left of it is its switch, `feat/intake-switch` (P11.203), which waits for stage 1's (P11.71) and for the owner's checks (A27). The app's code is as at `56c5e14`.

- **Block 11D, how to build it (31 Dec 2026):** email in and out (08 §7, and what stands after §7.4 for what the design settled), 54 tasks, P11.204 to P11.257, on the branches of the table under *11D* in the plan: `feat/mailboxes`, `feat/email-in`, `feat/mail-channels`, `feat/email-out`, `feat/mail-screens` and `feat/mail-on`; then `docs/phase-11e-design` for the next stage; and `feat/mail-switch`, which waits for A28 and A22, a mailbox to try it with. Cut each from the integration branch once the one before it has merged.
  It waits for no earlier stage's switch: everything is behind a switch of its own, `mailboxes` (`AETERNA_MAILBOXES=1` for a copy run from source, with `enquiries` as well (`AETERNA_ENQUIRIES=1`)), and with it off the app must be as it was. Read 08 §7.1 to §7.4, `01_PRD.md` §4.19, `02_AppFlow.md` §12.4 and §13.14, `03_UI_Spec.md` §7.8, `04_TRD.md` §9.22 and §9.23 and `05_Schema.md` §6.7.14 first: they hold the block as *target*.
  `feat/mailboxes` merged as `367b1bb` with pass 396 (P11.204 to P11.212), checked on its head `8d64270`: what a mailbox is, its tables, and how one is read, in `src/main/messages/mail`: `reader.ts` is the interface the rules are written against, `imap.ts` the one that speaks IMAP (a folder opened with EXAMINE, a message fetched with PEEK: nothing on the server is changed), `parse.ts` and `html-text.ts` read what an email says, and `mailboxes.ts` sets one up with its password sealed. `tests/main/messages/mail/imap-server.ts` is a stand-in server that writes down every command. The app's code is as at `c5768d0`.
  `feat/email-in` merged as `70162cb` with pass 397 (P11.213 to P11.224), checked on its head `88e7ab8`: what becomes of an email. `mail/take.ts` holds it first, encrypted, and only then files it: exactly one client or open enquiry with the address, and it is theirs; otherwise it waits and says why, or is left on the server (the practice's own, a blocked sender's, a stranger's newsletter). `mail/check.ts` goes over every mailbox and remembers how far it has read after each message. Three rules of `access` take the app itself beside a person (P11.213). The app's code is as at `9196570`.
  `feat/mail-channels` merged as `bad720a` with pass 398 (P11.225 to P11.230), checked on its head `865b90c`: the switch `mailboxes` (`AETERNA_MAILBOXES=1` for a copy run from source, with `AETERNA_ENQUIRIES=1`: neither turns the other on), the channels and the hourly check (`src/main/ipc/mailboxes.ts`). One check at a time, ten minutes at most; nothing is read while the client folders' place can't be reached or the app is read-only. The app's code is as at `f046874`.

- **Block 11B, what building the first branch taught:** the pre-commit hook runs the tests related to the staged files and refuses a commit when one fails, so every commit has to pass by itself, and a commit that touches a file most tests reach
  (`src/shared/ipc/contract.ts`, `src/main/ipc/register-all.ts`, `src/shared/files-and-messages.ts`, `src/main/app/paths.ts`, `src/main/app/window.ts`, `src/main/db/migrations/index.ts`) runs most of the suite, about ten minutes here: commit it in the background and leave the tree alone meanwhile.
  A channel is declared, handled and classified in one commit (`handle()` is typed by the composed contract). A new table needs its dictionary entry, its CHECK lists' shared counterparts and its section of `05_Schema.md` in the commit that lists its migration, so write the migration first without listing it (P11.9), then list and describe it in one task (P11.9a).
  `tests/main/migrate.test.ts` may not grow and the dictionary may not gain a line over 250 characters (`tests/repo/size-ratchet.test.ts`): a new domain's tables get a test file of their own, and a dictionary entry is wrapped.
- **Block 11B, what building the second branch taught:** a folder that needs a person's word before it is taken is answered with a question and a token (`FileLocationToConfirm`; `askAbout()` and `confirmedFolder()` in `src/main/ipc/files.ts`), as `data.chooseNetworkFolder` answers: the main process keeps the folder it showed,
  for that person and that step, for half an hour, and takes the token once. Don't show the folder window twice, and never let a screen name a folder. Any later step that takes a folder from a window (P11.36's Add files chooses files, not a place) follows the same way if it has to ask.
  A screen for the end user is built against a short checklist of how the Settings sections are written, kept outside the repository, and then looked at in the built app: `AETERNA_CLIENT_FOLDERS=1` with a Playwright script that launches the app as `e2e/launch.mjs` does and stands in for the folder window in the main process
  (`app.evaluate(({ dialog }, folder) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [folder] }) }, folder)`; `shell.openPath` the same way). `e2e/flows/client-files.mjs` (P11.66) can choose the place that way. The smoke test visits every Settings section but takes no picture of one and runs no axe scan of one, so the section's states were scanned by that script.
  A commit's hook runs with whatever else is in the tree, so a later task's files may sit there unstaged; then check that commit by itself in a worktree before the push (typecheck, lint, its own tests). The hook's related tests are the ones that import a staged file: a test that reads the source from the disk is not among them.
  The branch's first *Full check* failed on one of those, `tests/shared/duplicate-messages.test.ts` (words written out in both `src/main` and a screen: a step's name in `requireRole()` and in a `ReadOnlyNote`), and P11.16b put it right. Before a branch that adds words to a screen is pushed, run `tests/shared`, `tests/repo` and `tests/docs` by hand; words both processes say go in `src/shared/domain/`. `tests/main/access-matrix.test.ts` is at 769 of its 800 lines and every channel adds one: the files domain has some twenty channels to come,
  so the matrix's list looked due to be split before `feat/files-actions` (it stood at 770 after `feat/files-index`). It was not needed: see the sixth branch's lessons. The section reads the place when it opens, on Try again and, since P11.28c, whenever `files.changed` arrives; *The last scan* was seen drawn with figures in the built app then.
  Seen and left: the titled block inside a Settings section is written by hand in seven files (a local `Block` in four views); one shared piece could replace them, which is a refactor of its own and nobody has asked for it.
- **Block 11B, what building the third branch taught:** the app doesn't guess whose a folder is. A folder under the record's own name is the client's before any code is read; then the one folder that starts with the client's code; where two folders start with one code, or a folder's code could be two clients'
  ('AB/1' and 'AB_1' both stand as 'AB_1' in a name: `folderCodeReader()` gives every code that fits, P11.17a), nothing is taken and nothing made, and `remakeFolder()` says why in words. A folder already there is given no sub-folders. A link or a junction is never a folder.
  A pass writes nothing unless the practice's marker is in the same listing it read: an empty folder left where a drive was would otherwise make every client's folder look gone. The scan (P11.24) must keep to that, and should walk `run.present`, whose names are as this PC's disk spells them (a name stored with its marks apart is taken silently; a mixed Mac and Windows practice may see the record's spelling change from pass to pass, with no audit entry).
  What a pass finds on the disk is the record's state and is not audited (OD-147); what it decides or does is: a record that takes another name, on its client's history, and one line for the folders a pass made or took. A function a write channel will call must audit every change it makes or write nothing, because the registry reports a write with no audit entry: `remakeFolder()` leaves a folder that is there, and recorded so, untouched.
  A disk counts a name in bytes or UTF-16 units, never in characters: the build machine refused a 120-character name in Bengali and in Chinese, so names are now cut to 240 bytes as well, between whole characters (P11.18b). Any later name the app makes for a file or a folder (P11.35 to P11.40, the Incoming folder's files in 11D) needs the same care; `folderNameWithEnd()` and the cut are in `names.ts`.
  The code read from a folder's name is the client's code today: after a client's code is changed its folder is still its own by name, but a later rename of it is no longer followed. Nothing tells anyone that a client's folder has gone missing but the record itself; the Files tab (P11.5x) should say so, and a notice may be wanted.
  A pass's problems (`two_folders`, `in_the_way`, `not_made`) are in its result and the log's counts, not in a table: `file_scans` has no column for them, so a screen that wants the reason for one client asks `remakeFolder()`.
  The size ratchet refuses a test file over 800 lines, and a second test file counts towards a task's three code files: a task whose tests will pass about 700 lines should be planned as two (P11.18 kept the pass and P11.18a took the remake). Helpers a later task needs from an earlier module (`within()`, `codeOf()` and `isSystemName()` from `location.ts`) were exported by a lettered task of their own, P11.17a, for the same reason.
  The listener `files.folders` is registered when the handlers are, as the jobs will be, so a test that needs both settings sets the switch before `practice()` and clears the listeners and checks after each test (`clearClientChangeListeners()`, `clearClientDeleteChecks()`; `tests/main/files/wiring.test.ts`).
  Measured on 5,000 made-up clients in memory: every folder record in about a second; one more client 2.6 ms, most of it reading the names already taken; 5,000 names read against 5,000 codes in milliseconds. A first pass makes twelve folders for each client, so a practice of 3,000 clients on a slow share may take a minute or two, once; it runs off the event loop's time and writes its records every hundred folders.
- **Block 11B, what building the fourth branch taught:** the index's rules are in `04_TRD.md` §9.19, and the ones a later edit breaks most easily are these. A file's ID is never taken alone, only with the record's size and time: some disks hand a deleted file's number to the next new file.
  A read that fails, whatever the code, is *unread* and never *gone*, and nothing at or under an unread place may be called missing. The marker is read before anything, after a walk that could not read something, and before any record is called missing. A copy is always a new file. Nothing a scan finds is audited.
  The run's record and the log name no file and no path, and a fault is logged by its code alone: the registry's own line for an unexpected error holds its words, which can hold a path, so whatever starts a scan catches the fault itself. One function starts a scan, `scanWhenReady()` in `src/main/ipc/files.ts`, for the two jobs and for Scan now.
  **Measure the scan's own work before trusting it.** The first loop matched every unread file again after each fifty read; nothing but a measurement showed it: with the reading stood in for, 20,000 new files in one folder cost 51 s and held the main process's one thread for up to 0.4 s at a time.
  P11.24b and P11.24c made it linear (`openRecords()`, `settleRead()`; 3.3 s, no hold over 34 ms; 50,000 files 8.4 s). Anything later that works through many files in the main process (the list, the search, a backup of the folders) should be timed at twenty and fifty thousand the same way, with `perf_hooks.monitorEventLoopDelay` for the longest hold.
  **A write that stays open while read-only is pinned in three places**, changed together (OD-6 (b)): `01_PRD.md` §6.3's table, which `tests/main/licence/handlers.test.ts` reads row by row, that test's own list, and the header of `src/shared/contracts/licence.ts`; the firm's guides (`docs/ADMIN-GUIDE.md` §5, `tools/licence-generator/README.md`) follow when the feature is switched on (P11.67 has the note).
  P11.28's first commit carried the flag and its hook refused it, so the flag went to P11.28a with the pinned list and the header to P11.28b, as P8.14a and P8.14b did. `backup.restoreClientFolders` (P11.65a) will be a `backup.*` write, and the table keeps `backup.*` open as a family: decide there whether it stays open.
  Tests that need the scan's clock stand in for `performance.now`, which nothing else on a scan's path reads: the ten-minute budget, and the place going between the look at it and the scan (`tests/main/files/scan-now.test.ts`). `scan.test.ts` is at 761 of 800 lines, so the scan's later tests have files of their own (`scan-many.test.ts`).
  A long-running step on a screen reads "busy" from the calls the window has running, not from the screen that asked (`useIsMutating` on the channel's key, as Scan now does), so a person who leaves and comes back still sees it busy and can't ask twice. In this section a refusal stands under the row and a result is a toast.
  After the environment restarts, look for the commit process itself (`ps` for `git commit`) and `/tmp/b11/last-commit.log` before starting a commit again: two overlapped at P11.27, harmlessly. A comment-only change to `src/shared/contracts/licence.ts` runs 190 test files in the hook, a quarter of an hour, and still misses one: `tests/tools/semgrep.test.ts` pins the line of the `export type *` re-export in eight contract files (`aml`, `auth`, `backup`, `clients`, `comms`, `integrations`, `licence`, `work`) and reads it from the disk, so a line added above it in any of them moves the pin. The branch's first *Full check* failed on it and P11.28ba put it right: after touching one of those eight files, run `tests/tools` by hand with `tests/shared`, `tests/repo` and `tests/docs`.
  Seen in the built app with the switch on (`AETERNA_CLIENT_FOLDERS=1`, a script that stands in for the folder window): the first scan makes each client's folder; 7,500 files saved outside the app were indexed by one Scan now in nine seconds; a rename, a delete, a new file and an edit came back as one moved, one missing, one added and one changed;
  and a file saved while the section was open showed as a scan after a change about seventy seconds after the start (the listening job starts a minute after the jobs do), with nothing pressed. None of it has been run on Windows, macOS, NTFS, APFS or a network share: that is A26, by the list P11.68 writes.
  `tests/main/access-matrix.test.ts` is at 772 of 800 lines after `feat/files-tags`, which added two entries (the third tag channel is client-scoped and proved by a fixture, which takes no entry): that branch's ten channels were all client-scoped and took no entry, so the list was not split (the sixth branch's lessons).
- **Block 11B, what building the fifth branch taught:** tags are in `04_TRD.md` §9.19 and `02_AppFlow.md` §13.12. **A migration added to a folder that is already listed applies at once**, so write it first without listing it in the folder's `index.ts` (P11.29), then list it, describe its tables in the dictionary and `05_Schema.md`, tie its value lists in `schema-enums.test.ts` and regenerate `schema.generated.ts` in one task (P11.29b), then test what the tables hold (P11.29c). A test of one migration's tables migrates up to that migration alone (`MIGRATIONS.filter((m) => m.id < '1303')`), and holds where the range starts, not its whole list, or the next migration fails it: `tables.test.ts` did both and P11.29 put it right.
  **Count what the schema document counts from the database, not by adding.** `05_Schema.md` §5's sentence on the keys to `clients` and `users` had fallen behind (48 and 97 where the schema had 51 and 108); a scratch test that reads `pragma_table_list`, `table_info` and `foreign_key_list` gives the figures in a second (84 tables; 764 TEXT, 411 INTEGER; 193 keys: 54 CASCADE, 102 SET NULL, 37 NO ACTION; 51 keys to `clients`, 111 to `users`).
  **A table can belong to a client through two others.** A tag on a file names the file, and the file's record names its folder, not its client: the dictionary's `via` link takes an optional `through` for that (P11.29a), and `clientScope()` follows it. The Data explorer orders pages by `rowid`, so a table described there is never `WITHOUT ROWID`.
  **Class a channel by the access matrix's own definitions (`tests/helpers/access.ts`), not by its plan row.** The row called all three tag channels *no client data*. The list comes with how many files carry each tag, and figures drawn from clients' records make a channel client-scoped: so the counts are of the files of the clients the person may see, and `fileTags.list` is proved by a fixture in `tests/main/access/files.test.ts`, where the files domain's later client-scoped channels go too. A client-scoped channel is declared, handled and proved in one task, so it was cut apart from the two that change the list.
  **Sign a test's callers in at the test's own time.** The helper's `ipc.signInAs()` signs in at the real time; with a fixed clock hours after the moment the test runs, every call is answered `unauthenticated`. A test written on the day of its own clock fails that way at once (P11.31b did); one whose clock is in the past never shows it. Use `bindSession(ipc.senderId, createSession(db, actorFor(role).id, NOW))`.
  **Leave the tree alone until both of `ct.sh`'s commits have landed** (its last lines print them): the tick's commit runs the hook's typecheck and lint on the working tree too. Chain commits that need no attention in one detached script and wait for its last line.
  Small things that cost a run each: a STRICT table's TEXT column takes a whole number by turning it into text, so that is no refusal (a BLOB is); two rows made in one test usually share a millisecond, so a rule about a pair of ids must be tested with different times or a key that wrongly took the time in passes; a tag's name is counted in characters as SQLite's `length()` counts them (`Array.from(name).length`), not in UTF-16 units; and a rule the code states ("found by its kind, never by its name") needs a test that tells the two apart, which only a wrong edit showed was missing.
  **A row type is derived from the generated schema, never written as `interface …Row`.** `tests/main/row-types-ratchet.test.ts` holds the hand-written ones under `src/main` at 61 and reads the source from the disk, so no commit's hook runs it: the branch's first *Full check* failed on `interface TagRow` in `tags.ts`, and P11.30a made it `Pick<FileTagsRow, …>` with its colour and kind narrowed. The tests that read the source from the disk are not all under `tests/shared`, `tests/repo`, `tests/docs` and `tests/tools`: before pushing a branch, run `tests/main/row-types-ratchet.test.ts`, `tests/main/egress.test.ts`, `tests/main/log-leak.test.ts`, `tests/main/integrations/hmrc/boundary.test.ts` and `tests/contract.test.ts` by hand with them.
  What the later branches should know: `setTags()` trusts its caller to have checked that the person may see each file's client (P11.42 does that, and turns each tax year into its tag with `taxYearTag()` first); it audits once for each client whose files changed; Category, Tax year and Source themselves are headings (`heading` in the list) and are never put on a file, so the tag picker gives them no tick box; the tag channels send no event, so a screen that changes a tag invalidates `fileTags.list` and its file lists itself; and `taxYearsOffered()` in `src/shared/domain/files.ts` is the one place the years offered are worked out, for the screen and the main process alike.
- **Block 11B, what building the sixth branch taught:** what the app does with a file is in `04_TRD.md` §5.8 and §9.19 (*Inside the place*, *Adding files*, *Nothing is run*, *Renaming and notes*, *Moving files*, *The app never deletes from a folder*, *The scan*) and `02_AppFlow.md` §11.17 and §13.12.
  **A scan and the app can cross.** A scan reads a folder's records after it has walked the folder, so a record the app writes in between names a file the walk could not have found where the record says it is. Two rules came of it. The app writes a file's record in the same turn of the main process as the file gets its name, with nothing waited for in between (`placeNew()` runs the caller's `record` the moment the link or the rename lands, P11.34c; a rename and a move write theirs straight after `moveTo()`; each has a test that fails if anything is awaited in between).
  And the scan asks the disk again before it believes its walk against a record (P11.43b): a record whose file is there is not called missing, and a record is not moved back to where the walk saw a file that is no longer there. It asks with one `lstat` and never lists a folder for it; a record the walk saw another file at the place of, under another spelling, is still called missing, or on a disk that keeps one file for 'A.pdf' and 'a.pdf' a deleted file's record would be kept for good. Anything later that writes a record of a file in a folder (sealing and unsealing, P11.44 and P11.45; a drop or a paste, P11.5x; mail and WhatsApp in 11D) keeps to the first rule.
  **Nothing replaces a file, and one name means one file on every PC.** A name is taken by anything in the folder that has it, however its letters are written, and by any present record still there (`takenIn()`); a file the app has just written takes its name by a hard link, which the system refuses when the name is taken; a file that is already someone's is renamed after a look (`moveTo()`). Two files added or moved together whose names differ only by case get one name and a number, though the build machine's disk would hold both: a test must say so, because on that disk the look alone lets the second through (P11.40a).
  **A known limit of `moveTo()`, to tell the owner.** Between its look and its rename another PC could take the name, and the file there would then be replaced: Node has no rename that refuses a taken name. The gap is a few thousandths of a second and needs two PCs to give two files one name in one folder at once; it is not among the risks the owner accepted with OD-147.
  **A client-scoped channel takes no entry in the access matrix's list.** It is declared in the contract, handled, and proved by a fixture in `tests/main/access/files.test.ts` in one task, and what it does beyond keeping staff to their clients is held through the registry by a test task that follows it (P11.36a, P11.38b, P11.41a, P11.42a, P11.43c). All ten of this branch's channels went that way, so `tests/main/access-matrix.test.ts` is still at 772 lines and was not split.
  **A channel that changes a file's record sends `files.changed`** for the clients whose lists changed, and only when something did: for a move to another client, the client the file left and the one it went to (`clientsOf()` reads each file's client before the change; `filesChanged()` gives the ids once, in order). `files.makeFolder` and `files.update` send it on every success.
  **Words, not paths.** No answer, audit entry or log line of these holds a path: a refusal for a place that is not ready says where it stands in words (`NOT_READY_HERE`), a disk's refusal is passed on as its code alone, and a history never names another client (a move to another client is written on both histories with both ids, and each summary says "another client's folder").
  **Try a later task in a scratch copy of the tree while a commit runs.** A commit that touches the contract runs most of the suite in its hook, ten minutes here, and the tree must be left alone meanwhile. A copy of the tree outside the repository (`tar` without `node_modules`, `.git` and `out`, with `node_modules` linked in) runs typecheck, lint and tests of the next task in that time; the tests that ask git (`tests/repo`) can't run there. Each task was then a script that applies it, so a chain could apply, check (`order.py`, `tests/docs`, `tests/repo`), commit and tick several in a row unattended, and stop at the first that fails. Rehearse a chain on a second fresh copy first, and compare the result with the copy that was tested.
  **Wrong edits keep finding the same kinds of gap.** A test that passes for the wrong reason because two ids are both 1 (give a sealed file and its document ids of their own); the time a change is written at, held by the module's test and not through the channel; a list sent as nothing; the role asked before a record is looked up; a short cut that only matters on a disk the build machine doesn't have (stand in for a disk that keeps one file for both spellings by wrapping `lstat` in the test); and a path the test never reached (a file put back was matched by reading it, not by its place and time, until the test set the time from the record).
  Measured: the list of 20,000 files in 0.2 s and of 50,000 in 0.5 s (16 MB), with every query on an index; 500 files added in 1.8 s with no hold of the main thread over 9 ms; 500 files moved within a folder of 5,000 in 0.35 s with no hold over 22 ms; a rename in that folder about 7 ms (it lists the file's folder and reads the folder's present records). All on the build machine's own disk: on a share each file costs a few questions of the disk, and that is not measured.
  What the later branches should know: a sealed row's name and note follow its document only when the change comes through `files.update` (`followDocument()`); `documents.update` changes a document without the index knowing, so P11.47's `reconcileSealed()` or the list must take a sealed file's name and note from its document. `filesNamed()` in `change.ts` gives the files a request names to someone who may see every one's client: use it for any channel that takes ids. `takenIn()` is the set of names taken in a sub-folder, for unsealing (P11.45). A move to another drive is refused, so nothing in the app copies and deletes; unsealing writes a new file with `placeNew()`.
  The file dialog's button still reads "Add to the client’s documents" (look at it in P11.66). The words for the audit actions `files.add`, `files.update`, `files.move`, `files.forget`, `files.tags.set` and the `files.folder.*` family are P11.66a's. A folder taken with files already in it shows them only after a scan: the Files tab should offer Scan now beside Make the folder.
  **For the owner to decide or change (none blocks the build):** (1) a rename keeps a file's ending or gives it one of a type the app opens, and a name is refused rather than cleaned (the plan's row let any typed ending stand); (2) a move to another drive is refused, not made by copying and deleting; (3) a client's history never names another client; (4) a move needs a sub-folder, and missing and sealed files don't move; (5) the path of a client's folder is told to anyone who may see the client, staff included; (6) at most 500 files a request for adding, moving and tagging, and 20 tax years; (7) a record is forgotten by its state alone, without asking the disk whether the file is back; (8) the limit of `moveTo()` above.
- **Block 11B, what building the seventh branch taught:** the sealed store is in `04_TRD.md` §9.19 (*Sealing* and *Unsealing*, each with the store's side and the folder's; *The store in the index*; *Added sealed from the start*), `02_AppFlow.md` §13.12 and §11.17. **Whichever copy is about to be the only one is read back before the other goes, and the records are written in between, on the disk before they return.** Sealing: the store encrypts the file and reads the copy back; the plain file is put aside under a working name; what was put aside is held to be the file that was encrypted; the document's record and the file's own are one transaction with `synchronous` at FULL (`durably()` in `seal.ts`); only then is the plain file removed. Unsealing is the same the other way, and the sub-folder is synced before the encrypted file goes. A failure before the records leaves everything as it was; after them the file is sealed (or unsealed) whatever follows, and the answer says what is left to delete by hand.
  **The documents store stays the one writer of `documents`.** Both sides ask it for steps and take them in their own change: `storeSealedFile()` answers `record()` and `discard()`, `releaseSealedFile()` answers `writeTo()`, `release()` and `discard()`. A document the app makes is audited as `documents.generate` (P11.46b), so the index can tell it from one a person stored; that action has no words yet (P11.66a).
  **Two files are near the size limit.** `src/main/records/comms/documents.ts` is at 788 lines of 800 and `src/main/ipc/files.ts` at 742: the next task that adds to either splits it first (the store's sealing and release steps into a file of their own; the location and scan handlers apart from the files' channels). `tests/repo`'s size ratchet holds test files too, and a long import line tripped it once: look for lines over 250 characters in the tests before a commit as well.
  **A list writes.** `files.list` is a read, and it gives a stored document its record as it reads (`reconcileSealed()`): the registry asks an audit entry only of a write, and the scan keeps the same index while the app is read-only, so this is allowed; it is told to the owner. A document that came into the store by any way but sealing has no fingerprint on its record (its content is not read), so *the same content* does not name it; a later task could read those within the scan's budget.
  **What a crash can leave.** (30 Dec 2026: settled by the scan of every folder since P11.70c to P11.70e, once it has lain there for half an hour; kept here for how it comes about.) A working file (`name.<8 hex>.partial`) in a client's folder: the whole plain file with nothing recorded if sealing stopped between putting it aside and the records, or a plain copy of a sealed file if it stopped after them; an unsealed file's working copy. And an encrypted file in the store with no record: unsealing stopped before it was removed, or the disk refused the removal. Nothing is lost in any of them.
  What the later branches should know: the Files tab's **Add files** offers *Identity document (sealed)* by `files.add` with `sealAs: 'identity'` and no `subFolder`, and the answer's files then have `subFolder: null`; **Seal** may leave `category` out, and each file is then stored under its sub-folder's (offer that, and send what the person leaves); a sealed file's `warning` says its plain copy is still in the folder; **Unseal** sends `confirmIdentity: true` only after the second question, and a file left sealed for that reason says so in `notUnsealed`. A sealed file is listed with `subFolder: null` and `folder: ''`.
  **A question of one client starts from that client's rows.** The list's check was first written as one question of every client's with a client let through (`? IS NULL OR d.client_id = ?`), and the database then read both tables whole on every list; `sealedQuestions()` now writes the two apart, and a test reads the steps the database says it takes (P11.47b). Timed by hand with 20,000 stored documents for 200 clients: 0.17 ms a list where it had been 3.4 ms, about 10 ms for every client at a full scan with nothing to do, 1.3 s to give all 20,000 their records the first time; 50 files of 1 MB sealed in about 1 s and one of 100 MB in 1.1 s, and unsealed in about 0.9 s each way. Time a read that runs on every list before its branch ends, and read its plan (`EXPLAIN QUERY PLAN`) when it grows with the practice.
  Wrong edits, 414 tries on this branch (379 failed a test at once, 28 showed a missing or weak test, 3 pointed at needless code, 4 changed no answer), found the same kinds of gap again: two ids that are both 1; the time a record or an entry is written at; a client told that nothing changed for.
  **For the owner to decide or change (none blocks the build):** (1) sealing writes the records after the file is put aside and before it is removed, not after the removal as the plan's row had it; (2) `files.seal` may leave the category out; (3) a document that another record names (a VAT return's client approval) can't be unsealed; (4) a document whose content is not what was sealed, by its fingerprint, can't be unsealed; (5) a document named as a shortcut or a system file stays sealed until it is renamed; (6) a document the app makes is audited as `documents.generate`; (7) listing a client's files gives its stored documents their records, so a read writes; (8) `sealAs` with a sub-folder is refused; (9) what a crash can leave, above; (10) a file over the documents store's size limit can't be sealed, and is refused in the store's own words; (11) a write to or from the store is given a minute and a second for each megabyte, and given up after that.
- **Block 11B, what building the eighth branch taught:** the Files tab is in `02_AppFlow.md` §13.12 and `03_UI_Spec.md` §7.6, as built. **A view calls nothing and imports no store**: a `*View.tsx` may not import `./filesState` (the lint rule for presenters), so the hook hands it what it needs, the groupings' labels too. **One dialog at a time**, chosen in the container (`ClientFilesTab.tsx`); a dialog's loading shell is a `GlassModal` that is replaced by the `FormDialog`, so a test asks for the dialog again once it has loaded.
  **The table has to fit 638 px** (the tab's box at the window's least width, 1,024 px; 894 px at 1,280). A long name widens a table, so the File column is the one that gives (`min-w-[12rem]` with an inner `w-0 min-w-full`), the tags stand under the name, Size hides below `2xl` and Modified and Added below `xl`, and the row's buttons are four at most. Measure in the built app after any change to a column or a button (`look.mjs measure` was the scratch way; P11.66 makes the kept flow).
  **Words the app already says win over the row's**: "N files ticked" (the other four bars say ticked), buttons that open a dialog end in "…", a question names its file in curly quotes, a Select's empty choice ends in "…". A hint on an icon inside a list that scrolls by itself is cut off: use a worded button there.
  **Kept live** (`useLiveFiles()`): `files.changed` for this client or for none re-reads `files.list` and `fileTags.list`; so does the window's return, at most once in five seconds by `performance.now()`. Every change made through the app both invalidates and is told by the event, so a change is read twice; that is harmless and was left. The ticks, the search and an open dialog are state and survive a re-read; a ticked file the list no longer has is no longer counted.
  **Tests.** The kit is `tests/renderer/files/kit.tsx` (`installBridge`, `renderWithApp`, `hearEvents`, `clientFiles()`, `file()`, `TAGS`). The app keeps one question open at a time in a store, so a test that opens one answers it before it ends. A test file may not pass 800 lines either: the tab's did, and its cases for copies went to `files-copies.test.tsx`. Tests that use tax years or the window's return set the clock (`vi.useFakeTimers({ toFake: ['Date'] })`, or `['performance']`).
  Wrong edits, 532 tries on this branch (509 failed a test at once, 18 showed a missing or weak check, 5 change nothing that can be seen), found these kinds of gap: a fallback that was right only because it stood first in a list; a search with spaces round it; an empty list sent beside a full one; a count taken against every file chosen and not those that could be acted on; a table drawn without its tick boxes. Check first that the test passes before trying wrong edits: a failing test refuses every one.
  **The stream reader (P11.2c).** exceljs's stream `WorkbookReader` can lose the archive's last entry on the pinned unzipper: most of the time on a Mac, and once on Linux, in this branch's first *Full check*. The app never uses it, and `tests/main/import/unzipper-override.test.ts` now holds that; its read is tried three times at most. If that case fails again, read `04_TRD.md` §2.7 before anything else: it is not the branch under check.
  **The entry chunk is at 754,558 bytes of 768,000.** The Files tab is loaded with the client file, not at start, but each shared piece a new screen pulls in presses on the budget (`npm run budget`); `feat/files-screen` is the next to add a screen.
  **For the owner to decide or change (none blocks the build):** (1) a file's tags stand under its name, not in a column of their own; (2) the tag picker is a dialog, since the app has no popover; (3) the files stand in name order; (4) the bar says "ticked"; (5) the other holders of a copy are a line under the name; (6) a file with no sub-folder of its own to go back to must be given one when it is unsealed; (7) the window's return re-reads at most once in five seconds.
- **Block 11B, what building the ninth branch taught:** the Files list is in `02_AppFlow.md` §3.4, §8.4 and §11.4 and `03_UI_Spec.md` §7.6, as built; the search's rules and figures are in `04_TRD.md` §9.19 (*The search across clients*). **A placeholder page is not the answered page**: with `placeholderData: keepPreviousData`, `data.page` is the page still shown while the next is read, and taking it for the answer undid **Next** at once (found by the list's test; `isPlaceholderData`). **A list for a copy's switches**: the client's tabs, the Settings sections and now Go to…'s providers are each built by a function of the switches (`clientFileTabsFor`, `sectionsFor`, `searchProvidersFor`), so with a switch off the list is the one it was and no member has to ask the switch itself. **A sentence both sides say is written once**, in `src/shared/domain/`: the branch's first *Full check* failed on the count of sentences written in both `src/main` and `src/renderer` (`tests/shared/duplicate-messages.test.ts`, 30), which no task's related tests include, so run that file whenever a screen repeats a refusal of the main process (a check before asking, as the list's two days). `tests/repo` is run by hand too: a line of 261 characters reached a commit and was wrapped in the next. **`src/main/ipc/files.ts` holds the channels and `files-jobs.ts` the two jobs**; a commit that stages `src/shared/contracts/files.ts`, `src/shared/domain/files.ts` or `src/main/ipc/files.ts` runs most of the suite (twelve minutes and more here). The list's own hooks are shared with the client's tab: `filesKit.tsx` (the columns and the notice), `useFileOpening.ts` and `useLiveFiles.ts`. The smoke test does not open `clients?tab=files`; P11.66's flow should. Decided on building, and the owner's to change: the tag filter takes one tag at a time; the two days are London's days, and a file with no modified time goes by the day it was added; names are in the database's order, capitals and small letters alike; ticks are kept from page to page.
- **Block 11B, what building the tenth branch taught:** dropping and pasting are in `02_AppFlow.md` §11.17 and `04_TRD.md` §5.6 to §5.8 and §9.8, as built. **A channel only the bridge may call**: `files.addDropped` carries paths, so it is in `BRIDGE_ONLY` (`src/shared/ipc/bridge.ts`), the preload's `invoke` refuses it, and `addDropped()` reads each path itself with `webUtils.getPathForFile`; a `File` made on the page has no path and is named among the skipped. **The three ways in are settled by one function**, `settledAdd()` in `src/main/ipc/files.ts`, so a new way in gets the same refusals, events and answer. **A hook hands on no ref**: `react-hooks/refs` refuses one inside the object a hook returns, so the drop area is found by an attribute (`data-files-tab`, `data-group`, and `data-row-key` on a table's row). **Trying a drag in the built app** takes real ones, through the debugger's `Input.dispatchDragEvent` with files on the disk; a made-up `DragEvent` has no path and proves nothing. **Look at 1,024 px** after adding a button to a row of them: the count of files had shrunk to a word a line, which no test sees. **Draft the next task in a second working tree** (`git worktree`) while a commit's hook or the full check runs in the first: nothing may change under either. Decided on building, and the owner's to change: a drop takes up to 500 files, as an add does; it is always sealed while *Identity document (sealed)* is chosen, wherever it lands; files are pasted one at a time; Ctrl or Cmd V works with the focus on the tab's name or nowhere, and never in a box one types in; a pasted picture is named by the minute in London's time; under 1,280 px **Open the folder** is its icon alone. Not tried: a file copied in a real File Explorer or Finder (P11.68, A26).
- **Block 11B, what building the eleventh branch taught:** the rules are in `04_TRD.md` §9.6 and §9.19, as built. **A new list in a backup must be known to the tidy first** (`blobsNeeded()` in `file.ts`, which `maintain.ts` goes by), or the next tidy removes its files from every backup. **Every backup is still made when the client folders can't be**: a place not reached, no room (2 GiB is always left), or a folder that gives no answer only leaves them out, and the backup, its row and the banner say so. **What counts as a file's date** goes back a hundredth of a millisecond late: a time given to the system in seconds came back a millisecond early, and every file put back would have been read again. **A refused write is never called a damaged backup** (P11.65j): what the drive refuses is told apart from what the backup folder gives. **A new write channel under `backup.*` is pinned in the same commit**: `01_PRD.md` §6.3 names the backups' channels with a wildcard, so `tests/main/licence/handlers.test.ts` asks for its name the moment it exists; P11.65a and P11.65l were committed as one unit for that. **The backups' list** needs 638 px with its fourth button where Settings has 598 at 1,280, so its size column gives way under 1,536 px. Decided on building, and the owner's to change: a backup is made without the client folders rather than not at all; they are put back by a partner, with the password, also while read-only, from the list or from a file; a file that is there and differs is never written over (the one from the backup gets a number); and a partner can start lost client folders again in an empty folder, which P11.15a had refused to everyone.
- **Block 11B, what building the twelfth branch taught:** **Drive a stage end to end before its review**: the flow found that Settings went on saying *Ready* with the client folders gone, which no test of a part had. **A review asks what the new screen took away**: the Files tab takes the Documents tab's place, and with it went the only way to delete a stored document (P11.70a). **What a power cut leaves is found by its name**: `asideName()` says which file was being sealed, added or unsealed, so `settleLeftovers()` can put a sealing stopped half-way back as it was and remove an unfinished copy; it leaves alone what is younger than half an hour, since another PC may be at it. **A backup knows what was sealed since**: putting the folders back writes no plain copy again of a file the practice has sealed. **The flows take the switches** through `runFlow()`'s third argument, and answer the system's own dialogs with `flow.answerDialog()`. Told to the owner, and his to change: a partner may delete a sealed file, and anyone who sees the client may change its category.
- **Block 11B, the rules that are easy to break:** everything stays behind `clientFolders`, off until P11.71, and with it off the app must be exactly as it was; no screen sends a file path; every path the files domain touches is checked to lie inside the place;
  no path or file content goes into a log or the audit log; tests use made-up clients and files in temporary folders. `AETERNA_CLIENT_FOLDERS=1` turns the switch on for a copy run from source (the smoke test and the flows), never for an installed copy.
- **Block 11B, what waits on the owner:** nothing until the switch. On 27 Dec 2026 he was asked the eight things decided on building the sixth branch one by one, and kept all eight as built (OD-161); the known limit of `moveTo()` and the eleven things decided on building the seventh (pass 377) were told to him and not asked, and stay his to change. The same day he answered "build locally" about the installer builds GitHub's billing stops (OD-131): an installer is built in the session with `npm run dist:win:linux`, each an *Installer* pass (378 was the first, from `0308abf`, sent to him in the chat), and watched to its end before any question is put to him, since the first run ended with the session's process while a question waited. And "dont worry now" about A1's sandbox call: it is not raised again unless he asks. The scan keeps running while the app is read-only (the hourly scan, the scan after a change and Scan now; `01_PRD.md` §6.3, P11.28a): told to him with pass 374's report, and settled as OD-160 (a) on 27 Dec 2026. His answer was "do the best suggestion", which names no option; the session took it as "go with what was recommended", told him that reading in the same reply, and the row changes if he meant otherwise. OD-159, the other question building it has raised (what a pass does in a place that already holds folders it can't match to a client), he answered on 26 Dec 2026: (b), as built, a folder is made for every client the app can't match and the practice tidies its own; P11.19a makes the question asked on choosing such a folder say so. P11.71 needs A21 (he chooses where his own practice's client folders live) and A26 (his Installer pass on a real Windows PC and his Mac, by `RELEASING.md` §3c, which P11.68 writes).
  Block 11C is built while that pass is awaited. Carrying stage 1 to Aeterna-CRM-MAC is S11.1, after A25.
- **The plan tools:** until P11.4, `tick.py` leaves progress row 11 and the stage table's row 11 alone, because `recount()` reads one digit. Set both by hand in the tick's commit. (25 Dec 2026, P11.4.) Done: `recount()` counts any number of digits, and `tick.py` sets rows 11.
- **Switches and packages:** each stage merges behind a switch that is off, as `networkFolders` is for block 9D, and its own task switches it on. A package is added only by the task that first needs it; the WhatsApp link's only after the trial of 08 §8.4.
- **The Mac repository:** each finished stage is carried to Aeterna-CRM-MAC by patch (OD-157; 08 §12.3): `git format-patch` here, then, before `git am` there, a search of each patch's author and committer lines, message and changed lines for the protected words (*Rules in force*). Before the first stage is carried: that repository's close (its `fix/mac-close-prep`, its P9.77of and its *Full check*), the unzipper override there too, and push access for the session (A25). *(28 Dec 2026)* All three are done: the session has push access; `fix/mac-close-prep` and the unzipper override (P11.2 to P11.4, by patch) are merged there with its pass 369; and its P9.77of, with the last tasks a session could build there (its P9.74za, P9.74zb, P9.75k, P9.75l and four test tasks so that the whole suite passes on a Mac), with its pass 370. A Mac installer was built on the owner's Mac with his yes (OD-162; its pass 371). One thing comes back from there: P11.2c, filed here and not built (the stream reader's test case, which is unreliable on a Mac with the override, and a case that holds that the app never uses that reader). Decision numbers OD-162 and OD-163 are used in that repository's plan; the next free number in either plan is OD-164. *(30 Dec 2026)* Stage 1 is there behind its switch: block 11B's 176 commits with code, ten of them put in by hand where that repository had changed the same lines, and 14 tasks of its own (the Mac's words for a drive, its icons, dragging a copy out and filing a scan on the Files tab); merged as `eec73e5` with its pass 373. Its switch (P11.71 to P11.71b) follows once A26 is done. *(31 Dec 2026)* Stage 2 is there too, behind its own (merged as `950de4b` with its pass 374): `at-rest.ts` there takes the opened copies from that repository's `opened-copies.ts`, so a patch that touches either file needs care.
- **What the owner needs to do:** A21 to A25 (`06_Plan.md`, *Owner actions and stage steps*): the client-folders location, a mailbox for the mail trial, a spare WhatsApp number, the practice's letter wording and fee table, and push access to the Mac repository.
- **What only a real PC can show:** each stage ends with a short list of checks for a real Windows PC and a real Mac: how Finder and File Explorer behave, a real mailbox, and the WhatsApp link.

## The Licence Desk (from 29 December 2026)

On 29 December 2026 the owner asked: "give me all the licence generator for mac and pc version in a gui app.exe version" (OD-164, `06_Plan.md`).
The answer is the Licence Desk: the vendor's licence tool in a window, a second small Electron app in `tools/licence-desk/` (`04_TRD.md` §12.9; the runbook, `tools/licence-generator/README.md`, *The Licence Desk*).

- **Where it stands.** Built on `feat/licence-desk` (P4.33 to P4.43, twenty tasks), merged as `f7d6164` with its *Full check* (pass 379).
  The Windows program, `AETERNA Licence Desk 1.0.0.exe` (92,550,389 bytes, SHA-256 `e231f40908c31a1ce4234233e82f763d02c2198917ea4927f7c4fcfa55417a6e`), was built on Linux from that merge (pass 380) and sent to the owner in the chat on 29 December 2026.
  It is in no repository and on no download page; `npm run desk:win` makes it again, though not byte for byte.
- **Not done.** Nobody has run the program on Windows: the session drove the same files only as the Linux pack, whose `app.asar` is the Windows program's byte for byte.
  The Mac app is not built: `npm run desk:mac` signs ad hoc with Apple's `codesign`, so a session runs it on the owner's Mac only with his yes (OD-132 (4)), and OD-162's yes was for the CRM's installer. He has been asked.
- **Both repositories.** The Desk was carried to `Aeterna-CRM-MAC` by patch (OD-157), commit for commit, on 29 December 2026: merged there with its own *Full check* (its pass 372; `main` at `9dc3311`), and that repository's plan and `HANDOVER.md` say how. It is the same code: the Desk packed for Linux there has this repository's `app.asar`, byte for byte. One Desk serves both versions of the app: a key isn't tied to Windows or the Mac.
- **Open: P4.34a.** The licence tool itself refuses `replace --serial N --key-id 1`, the runbook's way to move a firm to a new signing key ("There is no licence N in the register").
  Found on 29 December 2026 by the Desk's first tests; it is the command line's own fault, older than the Desk. The runbook says so at that step, with `revoke` and `issue --new-account` as the way round. It needs a branch of its own, `fix/licence-replace-key-id`, in this repository, then a patch to the other.
- **Two lessons, for the next branch.**
  Run `tests/repo` before a branch's *Full check*: it measures every file and imports none, so no commit's hook runs it, and the branch's first *Full check* failed on it (two lines over 250 characters).
  Pack a second app and start the packed program before calling it built: the Desk worked from `dist/desk/` and opened an empty window once packed, because a `file://` page inside `app.asar` is not found with the file-protocol fuse off (P4.36d). `npm run desk:smoke:packed` now does this in 20 seconds.
- **To change the Desk.** A new command or option goes in `tools/licence-generator/commands.ts`, then in `tools/licence-desk/contract.ts` as data; the window draws it (`BUILDING.md`, the licence domain). Its own version is in `licence-desk.yml`, apart from the app's.

## Where the build stands (7 December 2026)

- **Since 14 December** (25 Dec 2026): code merged again on 25 Dec 2026, each branch with its *Full check*: `chore/phase-11-clear-the-way` (`0ca569d`, pass 369), `fix/key-and-temp-store` (`d6eaf32`, pass 370), `feat/files-domain` (`c5a6a79`, pass 371) and `feat/files-location` (`062f58c`, pass 372),
  after `docs/phase-11-records` (`0f38732`) and `docs/phase-11b-design` (`37aac17`), documents only. The app's code is as at `abc0ec8`. *Phase 11* above has the order and what comes next.
- **Since 7 December** (13 Dec 2026): the integration branch is past `575f8d6`, the app's code still as at `929ee82`. Only documents were merged after `dec03bc`, with `--no-ff` and no *Full check*:
  P9.60 and block 9G filed (`28392e8`), then OD-133 to OD-140 recorded, then OD-144 (`docs/od-144-mac-repo`, pass 365, merged as `575f8d6`), then the Windows enhancements research (`docs/windows-enhancements`, OD-145, pass 368). `fix/key-and-temp-store` (OD-141 (b)) merged on 25 Dec 2026, at its Close (P11.5, `d6eaf32`, pass 370). Pushed and unmerged:
  the Mac branches (`chore/merge-9g` with 9G's five lanes, `feat/mac-touch-id` and the seven 9I branches), which never merge here (OD-144, *Two repositories*). Passes 348 to 364 are recorded on those branches; 365 is the review of OD-144's records, and 368 the review of the Windows research.
  (13 Dec 2026, pass 365, F3, F4.) Was: "(`chore/merge-9g`, `feat/mac-touch-id` and the six 9I branches)" and "365 records OD-144".
  (14 Dec 2026, pass 368, R1-5, R1-14.) Was: "the integration branch is at `9930b14`", "then OD-133 to OD-140 recorded." and "365 is the review of OD-144's records."
  (25 Dec 2026, P11.5.) Was: "Pushed and unmerged: `fix/key-and-temp-store` (OD-141 (b)), which merges here once OD-134 lets a *Full check* pass; and the Mac branches".
- **Branch:** the integration branch `claude/aeterna-crm-build`. The app's code is as at `929ee82` (P1.16r), on `fix/p1-16m-close`, from `43f29d3`, merged with its *Full check*, pass 346,
  straight after this writing; the next batch's records name that merge, as pass 345 named `43f29d3`.
  (7 Dec 2026, pass 345's repair.) Was: "The app's code is as at `1e55ade` (P1.16p), on `ci/full-check-audits`, merged with its *Full check*, pass 344, straight after this writing."
  That merge is `43f29d3`, at 06:18:08 UTC on 7 December (pass 345, A3).
  (7 Dec 2026, P1.16m merged.) Was: "The app's code is as at `57aac88`, the last of the five merges on `chore/merge-local-checks`."
  Five lanes of 7 December were combined on `chore/merge-local-checks`, from `a27e714`, and merged with its *Full check*, pass 340, as `12277ff`:
  `ci/local-checks-semgrep` (OD-131 and OD-124's change to Semgrep: P1.4a and P9.9c, GitHub's workflows start only by hand; P1.15f, CodeQL's workflow removed;
  P1.15g, a test that no workflow starts on its own; P1.16i to P1.16l, P1.16n and P1.16o, Semgrep CE 1.186.0 in the *Full check*),
  `fix/gcm-tag-length` (P8.1aa, P8.1ca, P9.26b, P2.12b, P2.12c and P2.48d: Semgrep's five `gcm-no-tag-length` findings fixed; data sealed before still opens),
  and pass 336's six code findings: `fix/scan-followups` (P1.3d to P1.3g, the secret scan and `.gitignore`), `fix/spellcheck-stat-test` (P1.15e)
  and `fix/import-names-followups` (P7.10i, P7.10j and P6.21a, the screenshot scripts and the firm's names). Passes 337 to 339 are the lanes' reviews; every finding was fixed on its lane before the merge.
  Pass 341 audited that batch, `a27e714` to `12c427d`: six minor findings, fixed in the documents on `fix/local-checks-close` (documents only, merged with `--no-ff` and no *Full check*, rule 7),
  with CodeQL's entry in GitHub's list of workflows disabled (F5).
  Before them, pass 336 audited the public-exposure batch, `e541a92` to `35afed4` (its three lanes merged with pass 335 as `35afed4`);
  its findings in documents were fixed on `docs/close-public-audit` (documents only, merged with `--no-ff` and no *Full check*, rule 7), and its six in code are the follow-ups above.
  Work goes on feature branches cut from the integration branch, each merged with `--no-ff` and a *Full check* (plan rules 4 and 7).
- **Last merged:** `fix/p1-16m-close`, from `43f29d3` (in `/home/user/p4-e`), merged into the integration branch with `--no-ff` straight after its *Full check*, pass 346, on `b21820d`.
  It closes pass 345, the audit of the P1.16m batch (`f74c857` to `43f29d3`), whose row went in first (`0961047`): P1.16q (`f23686a`), both audits give npm `--offline=false`,
  so npm's own `offline` setting can't make them pass without asking the registry (A1, major); P1.16r (`929ee82`), the gate's test holds the secret scan's cut to its last
  advice line and to a scan that prints none (A2); and the records (A3 to A6). Nothing is in progress.
  (7 Dec 2026, pass 345's repair.) Was: "`ci/full-check-audits`, from `f74c857` (in `/home/user/p4-b`), merged into the integration branch with `--no-ff` straight after its *Full check*, pass 344,
  on `131927f`." That merge is `43f29d3` (06:18:08 UTC, pushed at 06:19:43; pass 345, A3). What follows is that branch's record:
  It builds P1.16m (`0d73713`): `npm run gate -- --full` first runs the two dependency audits and the secret scan over every tracked file,
  the `node` steps of `build.yml`'s `checks` job, each a check of its own. Its first *Full check* was pass 342, on `a7dfabb`.
  The branch's review (pass 343, 7 December, at `0dfa6f1`) found four things, all minor, each fixed on the branch:
  the gate's cut could hide every file the scan refuses behind a name starting with a space or holding a line break (P1.16p, `1e55ade`),
  and three in the documents (these status lines, GAP-TRD-21's row in `04_TRD.md` §13, a parenthesis in P1.16m's note).
  P1.16p changed code after pass 342, so the merge took a *Full check* again, pass 344. Nothing is in progress.
  (7 Dec 2026, merged.) Was: "**In progress:** `ci/full-check-audits`, from `f74c857` (in `/home/user/p4-b`), pushed and not merged at this writing. […]
  Its *Full check* is pass 342, on `a7dfabb`. The branch's review (7 December, at `0dfa6f1`) found four things […]
  P1.16p changes code after pass 342, so the merge takes a *Full check* again (rule 7)."
- **Last pass:** 346, the *Full check* of `fix/p1-16m-close` on `b21820d`: `npm run gate -- --full` passed in 5 min 52 s (06:56:54 to 07:02:46 UTC),
  audit (shipped dependencies) 0.6 s, audit (whole tree) 2.0 s, secret scan (every tracked file) 0.2 s, typecheck 6.9 s, lint 1.4 s, the full tests with the coverage floors 308.0 s, build 11.3 s,
  bundle budget 0.1 s and semgrep 21.8 s (997 files, no finding). Coverage over 963 files 88.04, 80.51, 84.27 and 90.57 % (statements, branches, functions, lines); every floor held.
  Both audits alone after it exit 0, the 20 `tar` advisories excepted; the scan: 1,714 files, nothing refused. No screen changed, so no smoke test.
  Before it, 345, the audit of the P1.16m batch at `43f29d3`, a review, read only, recorded before its repair (`0961047`): six findings, one major (A1, npm's `offline` setting),
  each fixed on `fix/p1-16m-close` (above).
  Before it, 344, the *Full check* of `ci/full-check-audits` on `131927f`, after its review: `npm run gate -- --full` passed in 5 min 35 s, audit (shipped dependencies) 0.6 s,
  audit (whole tree) 1.7 s, secret scan (every tracked file) 0.1 s, typecheck 5.3 s, lint 1.1 s, the full tests with the coverage floors 293.0 s (every floor held), build 11.5 s,
  bundle budget 0.1 s and semgrep 21.8 s (997 files, no finding). No screen changed, so no smoke test.
  Before it, 343, the branch's review at `0dfa6f1`, read only, in two lenses (correctness and records): four findings, all minor, each fixed on the branch (above).
  Before it, 342, the *Full check* of the same branch on `a7dfabb`, before P1.16p: `npm run gate -- --full` passed in 5 min 4 s, audit (shipped dependencies) 0.6 s,
  audit (whole tree) 1.3 s, secret scan (every tracked file) 0.1 s, typecheck 5.3 s, lint 1.0 s, the full tests with the coverage floors 266.4 s, build 10.5 s,
  bundle budget 0.0 s and semgrep 18.4 s. No screen changed, so no smoke test.
  Before it, 341, the audit of the local-checks batch at `12c427d`, a review, read only: six findings, all minor, each recorded in `docs/PASSES.md` with where it went.
  The findings: `build.yml`'s line references left 9 lines early by P1.4a's header, two statements about the push trigger, A20's closing note, three merge messages ending with git's `# Conflicts:` lines,
  CodeQL still listed as active on GitHub, and two nits (Semgrep's time, A18's italics).
  The *Full check* before 342 is 340, of `chore/merge-local-checks` on `57aac88` (the commits after it change only `docs/**`). `npm run gate -- --full` passed: typecheck, lint,
  the full `npm test` with coverage (297 files; 6,488 passed, 1 skipped, 7 todo of 6,496; every coverage floor held), the build, the bundle budget (the entry chunk 753,680 of 768,000 bytes)
  and Semgrep CE 1.186.0 (74 rules, 997 files, no finding; 8 files parsed in part, each but for one `export type * from` line).
  Then `npm run smoke -- --flows`: 54 route visits, each scanned by axe with no violation, and all 4 business flows.
  Before it, 337 to 339, the lanes' reviews (four findings on `ci/local-checks-semgrep`, one major; none on `fix/gcm-tag-length`; three on the follow-ups),
  and 336, the audit of the public-exposure batch at `35afed4`, a review, read only (*The public interval*, below), with 332 to 334, the reviews of that batch's lanes, and 331, the public-exposure audit.
  The *Full check* before 340 is 335, of `chore/merge-public-audit`'s merge (`35afed4`).
- **CI:** since OD-131 (6 December, 23:13 UTC) GitHub's workflows start only by hand (P1.4a, P9.9c, on the integration branch since pass 340's merge), and the *Full check* in the session is the gate.
  The merge, `12277ff`, pushed at 04:32 UTC on 7 December, started no run: none for its push, none for pull request #1's update to it (the PR's head moved at 04:32:52 UTC),
  and none for `chore/merge-local-checks` (`gh api .../actions/runs`, 04:34 UTC: `total_count` 0 for each head; the newest run is still 47745032246, from before). The history below is from before.
  `fix/local-checks-close`'s first push (`22ff570`, 05:14 UTC) started none either. CodeQL's entry in GitHub's list of workflows, still active after P1.15f, was disabled at 05:06 UTC (pass 341, F5).
  `ci/full-check-audits`' pushes and its merge `43f29d3`, pushed at 06:19:43 UTC, started none, nor did pull request #1's test merges rebuilt for them (`02c1b87` for `43f29d3`):
  `total_count` 0 for each of the 13 commits `f74c857..43f29d3` and for `02c1b87`; the newest run still 47745032246, 1,804 in all (pass 345, A3).
  `fix/p1-16m-close` holds P1.4a's `build.yml` too, so its pushes and its merge start none; each is checked after its push and reported with the batch.
  The newest green `Build` run on the integration branch is push run 47699519304 on `e541a92`, at its second attempt (21:08 UTC), while the repository was public;
  before it, push run 47677875169, on `e09f6e0` (6 December 2026, 17:14 UTC), with pull-request run 47677879078;
  push runs there have been green since 47656725947, on `7f4a845` (13:44 UTC). Both legs passed in each, `ubuntu-latest` and `windows-latest`; a push skips the installer job.
  Each run read with `gh run view` on 6 December.
  From 18:19 UTC GitHub refused every job for billing (A18): first push run 47684560853 on `432415f`, then on the integration branch push run 47684601008 and pull-request run 47684606089 on `91825f8`.
  While the repository was public that evening (*The public interval*), jobs ran: push runs 47699519304 (`Build`, both legs) and 47699519278 (CodeQL) on `e541a92` passed at their second attempt.
  Private again, GitHub refused every job for billing again (push runs 47712654358 and 47712913788, 22:51 and 22:54 UTC), and does still; A18, whose first step it was, is closed.
  The three lanes' later pushes were refused the same way, each within seconds: 47714806128 and 47720138768 (`docs/public-interval-6-dec`),
  47718583812 (`fix/scan-and-codeql-alerts`) and 47718996587 (`fix/practice-name-out`); so was the first push of `chore/merge-public-audit`, run 47722764826 on `4d00a33`,
  and after the merge: 47723259471, 47723429820, 47723429804, 47723435317 and 47723435315 (CodeQL, pull request), each refused within seconds; none retried.
  `docs/close-public-audit`'s first push, run 47727719759 on `a91fd6f`, was refused the same way. Runs started after this writing are not listed here:
  each run on GitHub's machines is refused the same way until the account's billing is fixed (`gh run list --limit 20`, in a checkout of this repository, lists them).
  A18 is closed (OD-124's change and OD-131): the checks no longer need GitHub; only the runs the release needs on Windows do, or the owner's own PC (*How the checks run*).
- **Last installer recorded:** pass 320, run 47637620776 on `4aa9268`: `AETERNA CRM Setup 5.1.0.exe`, SHA-256 `ea1ec85e…fce2`, with the third-party notices file. It was built before the code changes of P4.25c, P4.25d and P4.27j.
- **Progress** (with `fix/p1-16m-close`, merged after pass 346): 1571 of 1582 plan tasks. Phase 1: 157 of 157; Phase 2: 85 of 85; Phase 3: 537 of 537; Phase 4: 108 of 110;
  Phase 5: 90 of 90; Phase 6: 52 of 52; Phase 7: 139 of 139; Phase 8: 331 of 339; Phase 9: 72 of 73.
  Phase 1 is complete with P1.16m and P1.16p, its last two, on that branch (7 Dec 2026).
  Was: "The one open in Phase 1, P1.16m, filed by `ci/local-checks-semgrep`, waits on no one."
  (7 Dec 2026, pass 345's repair.) P1.16q and P1.16r, filed from pass 345, are built on `fix/p1-16m-close`, so Phase 1 is complete again, at 157 of 157.
  Was: "(with `ci/full-check-audits`, merged after pass 344): 1569 of 1580 plan tasks. Phase 1: 155 of 155".
  The owner's actions and the stage steps (*Build order*): 16 of 44 (A19 and A20 added on 6 December; A18 closed on 6 December).
- **Done since 17 November 2026 (passes 240 to 346):**
  - the owner restored GitHub billing on 22 November (OD-18), and from P4.24 every push ran the checks on Linux and on Windows, until P1.4a (OD-131). CI was not green since without a break (each run read with `gh run view`):
    both jobs first passed on the integration branch in run 45028269469 (pass 245); push run 45054033906 (`533e5cc`) failed at the smoke test that evening;
    from 22:57 UTC on 22 November (45080532369, on `fix/screen-states`) GitHub refused every job for the Actions budget: on the integration branch from 23:18 UTC until 19:23 UTC on 23 November (push runs 45082509215 to 45248410417),
    and on other branches until 30 November (the last, 46381488352, 08:24 UTC); jobs ran again from 2 December (46835598883, 07:47 UTC);
    the whole-tree audit step failed on 2 December (46958570809, 46959109675, 46963338217, 46990935847) and on 5 December (47570046480), until OD-122 (b) and P1.10b, after which push run 47570671619 (`950b98c`) passed;
    on 6 December push run 47642347787 (`6484739`) failed at the Windows smoke test, the stall P4.25c fixed; push runs have been green since 47656725947 (`7f4a845`), the newest 47677875169 (`e09f6e0`);
    since 22 November four pull-request runs (pull request #1) failed where the push run on the same commit did not, each at a cause since fixed:
    45067678599 (`d6b90dd`), 45072648981 (`cdeca96`) and 45075165613 (`697e54c`, whose push run was cancelled) on 22 November at the smoke test's *Show more tabs* step, which P4.18a made wait;
    and 47572461813 (`5ce1041`) on 5 December at the deadline-filed flow, the lost message P3.113b fixed that evening (`270b666`);
  - Phases 1, 2, 3, 5, 6 and 7 are finished (P2.53, passes 244 to 246, closed Phases 1 and 2), and Phase 4 but for P4.31 and P4.32;
  - Phase 9's blocks 9A and 9B are switched on (P9.10, P9.32), and 9D is built behind its switch (P9.59);
  - the owner ran P9.10's Installer pass on a real Windows 11 PC with OneDrive on 23 November (pass 304), and signed the OD-54 sheet (A17);
  - the first installers kept as a run's download from GitHub's Windows machine were run 45024906666's (on `ci/windows-tests`, pass 243) and run 45028269469's (pass 245); run 45021790450 (pass 242) built one before them,
    which failed its tamper check and was not kept;
    the Windows acceptance workflow first built and installed one in runs 45033242091 and 45033963501 (pass 252), and again for pass 265 (45077009661); passes 316, 318 and 320 are the first Windows-built installers recorded with their SHA-256;
  - on 6 December: the final audit of Phase 4's records (OD-124 came from it), and P4.25c, a Windows-only stall in Settings → Assistant, fixed at its cause (pass 321);
    then the audit at `5420433` (pass 325), which recorded the day's reviews (passes 322 to 324), raised OD-125 to OD-129 and filed P4.32a; the review of its branch (pass 326) filed and built P1.8a, the shipped `glob` advisory assessed and accepted;
    and the audit's two branches were merged (pass 327): P4.27j, the SBOM command runs whatever path it is started by; P4.27ja, its comments; P4.25d, `generate()` and `pullModel()` refuse at once when nothing answers on Ollama's address;
    then the audit at `e09f6e0` (pass 329), which recorded the review of the code lane (pass 328), dated the corrections made after five ticks and named OD-125 to OD-129 where each is to be recorded;
    then OD-124 (b) (pass 330), and that evening the public interval and its audit (pass 331), which raised A19, A20 and OD-130;
  - on 7 December the audit's three lanes, reviewed (passes 332 to 334) and merged (pass 335): the practice's name out of the code, tests and documents (P7.10b to P7.10h),
    the secret scan widened to other spreadsheets, databases, key files, tokens, backups and saved import reports (P1.3b, P1.3c), and CodeQL's two shipped alerts fixed (P1.15a to P1.15d);
    then the audit of that batch (pass 336), whose findings in documents were fixed and whose six in code were filed (P1.3d to P1.3f, P1.15e, P7.10i, P7.10j);
  - the owner's OD-131 and OD-124's change to Semgrep (6 December, 23:13 UTC), built on `ci/local-checks-semgrep` (*How the checks run*), with Semgrep's five findings fixed
    on `fix/gcm-tag-length` and pass 336's six follow-ups on three branches; reviewed (passes 337 to 339) and merged (pass 340);
    then the audit of that batch (pass 341), whose six minor findings were fixed in the documents on `fix/local-checks-close`, and CodeQL's workflow entry disabled on GitHub;
  - on 7 December, P1.16m on `ci/full-check-audits`: the *Full check* runs the two dependency audits and the secret scan over every tracked file, as CI's `checks` job did
    on every push until P1.4a (OD-131); checked by pass 342; then, from the branch's review, P1.16p, every file the scan refuses shown in the gate's lines, whatever its name;
    the review recorded as pass 343, its four findings fixed on the branch, and the branch merged after its *Full check*, pass 344.
  - then the audit of that batch (pass 345), recorded before its repair: npm's `offline` setting let both audits pass without the registry, fixed by P1.16q;
    the gate's test held to two choices of `between()` by P1.16r; four in the records; all on `fix/p1-16m-close`, merged after its *Full check*, pass 346.
- **What is buildable now:** block 9G, the Mac app, on the owner's yes of 9 December 2026 (OD-132; *Block 9G* below): first P9.60, the records, on `docs/mac-9g-records`, reviewed and merged;
  then its five lane branches, P9.61 to P9.68c, which need no one; P9.69, the Mac Installer pass, is the owner's. Nothing else is buildable without the owner.
  `next_runs.py` builds 9G only when its ids are named as the prelude (*Starting a batch*, step 4).
  (9 Dec 2026, OD-132.) Was: "nothing without the owner. `fix/p1-16m-close`, which closes pass 345, is merged (pass 346)."
  (7 Dec 2026, pass 345's repair.) Was: "`ci/full-check-audits`, the last step that needed no one, is merged (pass 344)."
  (7 Dec 2026, merged.) Was: "The one step left that needs no one is the merge of `ci/full-check-audits`, with its *Full check* (rule 7)."
  Of the 38 open plan tasks (`grep -n "^- \[ \]" docs/06_Plan.md`), the 26 from P9.61 to P9.68c need no one; the other 12 wait on the owner or on an outside answer:
  P4.31, P4.32, P8.1b, P8.65c, P8.91, P8.92, P8.96, P8.97, P8.99, P8.100, P9.59 and P9.69 (*The open rows*).
  So do the 28 open owner actions and stage steps: A1 to A4, A6, A8, A11 to A16, A19 and A20;
  S4.5, S4.7, S5.1 to S5.4, S6.1 to S6.5 and S7.1 to S7.3 (*What the owner needs to do*, and the stage steps' table below).
  `next_runs.py` lists the HMRC path, which is built (`python3 tools/plan-runner/next_runs.py 32 P1.16m` gives no run, `tasks 0 runs 0`, since P1.16m is ticked),
  and 9G when its ids are named as the prelude (`next_runs.py 40 P9.61 … P9.69` gives its five lane branches and P9.69, `tasks 27 runs 6`).
  Every open task but those 26 waits on the owner or on an outside answer, as below.
  (9 Dec 2026, OD-132.) P9.60 filed block 9G's 28 tasks (1610 in all); once P9.60 is ticked, 27 of them are open, and all but P9.69 can be built without the owner.
  (9 Dec 2026, pass 347, R2.) Was: "Every one of the 11 open plan tasks waits on the owner or on an outside answer […]: P4.31, P4.32, P8.1b, P8.65c, P8.91, P8.92,
  P8.96, P8.97, P8.99, P8.100 and P9.59 (*The open rows*).", "`next_runs.py` lists only the HMRC path, which is built"
  and "Every open task waits on the owner or on an outside answer, as below."
  (7 Dec 2026, P1.16m and P1.16p built.) Was: "P1.16m (the *Full check* runs the secret scan over every tracked file and the two dependency audits, as CI's `checks` job did
  on every push until P1.4a), and nothing else without the owner. […] `python3 tools/plan-runner/next_runs.py 32 P1.16m` gives one run, `ci/full-check-audits` (P1.16m),
  which merges with a *Full check*. Every other open task waits on the owner or on an outside answer, as below."

### What waits, and on whom

(25 Dec 2026, P11.5.) The row "A fixed exceljs release (OD-134, the owner's choice on 11 Dec 2026)" is gone. The owner chose the unzipper override on 25 Dec 2026 (P11.2), the *Full check* passes again (pass 369),
and `fix/key-and-temp-store`, the first merge that row held, is merged (`d6eaf32`, pass 370). OD-134's row in `06_Plan.md` keeps the history, and `04_TRD.md` §2.7 says what lifts the pin.

| Waits on | Tasks | What unblocks it |
|---|---|---|
| A clean Windows 10 and Windows 11 PC (the owner's) | P4.31, then P4.32 | `RELEASING.md` §3a's twelve items run on each and recorded; then the release candidate's checks |
| S5.1 and S5.2, the owner's sandbox secrets | P8.96, P8.65c; S5.3, S5.4 | The secrets stored as `docs/HMRC.md` §10 says, and a scheduled run that passes |
| A2, then the owner's steps with HMRC | P8.91, then P8.97 | The production application set up, then HMRC's approval for VAT |
| A6, publishing on bitopi.co.uk | P8.92, then P8.97 | The two pages live; the drafts in `docs/legal/` are ready |
| A4 (a), SDST's answer | P8.99, then P8.1b | The letter in `docs/hmrc/A4-SDST-LETTER.md` sent and answered |
| The first practice, when the owner starts one | S4.5 and S4.7 (S4.6 is ticked); S6.1 to S7.3; P8.100 | The first release (S4.5) and the one import after it (OD-117 (a), OD-119 (a)) |
| A21 and A26: where the owner's own client folders live, and his Installer pass for stage 1 on a real Windows PC and his Mac | P11.71, the switch for client folders | He chooses the place in the app (A21), and runs `RELEASING.md` §3c's list, which P11.68 writes (A26). Everything before P11.71 is built and merged behind the switch without him. (25 Dec 2026, P11.6.) |
| A27: his Installer pass for stage 2, enquiries and the review list, on a real Windows PC and his Mac | P11.203, the switch for enquiries | He runs `RELEASING.md` §3d's list, which P11.199 writes. Everything before P11.203 is built and merged behind the switch without him. (30 Dec 2026, P11.72.) |
| A28: his Installer pass for stage 3, email in and out, on a real Windows PC and his Mac | P11.257, the switch for it | He runs `RELEASING.md` §3e's list, which P11.253 writes. Everything before P11.257 is built and merged behind the switch without him. (31 Dec 2026, the block's design.) |
| A14 and A15: a NAS, a spare Windows PC and a Mac | P9.59, after P9.69 | The owner's Installer pass with two PCs and his Mac on the NAS. (9 Dec 2026, OD-132.) Was: "P9.59", "The owner's Installer pass with two PCs on the NAS" |
| The owner's Mac (A15's Mac half), after 9G's Close | P9.69 | The owner's Mac Installer pass on his MacBook Pro (M4 Max): `RELEASING.md` §3b's checklist, which P9.62b writes (*Block 9G*). (13 Dec 2026, OD-144.) Now waits in Aeterna-CRM-MAC, which builds and records P9.69 |
| The owner's yes under OD-113 | 9C, the cloud gate, 9E, 9F and 9H, Phase 10's host (none filed); 9G has it (OD-132) | His yes, recorded under OD-113. (9 Dec 2026.) Was: "9C, the cloud gate, 9E onward, Phase 10's host (none filed)" |
| OD-123 and OD-125 to OD-130 | Nothing waits on them | His answers (*Questions for the owner*). (9 Dec 2026, pass 347, R3.) Was: "OD-123 and OD-125 to OD-130", "Nothing waits on them". (14 Dec 2026, pass 368, R1-4.) Was: "OD-123, OD-125 to OD-130 and OD-133" and "Nothing waits on them (on OD-133, only the parked Touch ID row)"; the owner decided OD-133 on 11 Dec 2026, (b) |
| OD-145, the Windows enhancements | No task; every entry of `docs/windows-enhancements/catalogue.json` and the parked *Windows enhancements* row | His answers to DEC-W1 to DEC-W12 and his choice of entries, recorded as rows of their own (`WINDOWS-ENHANCEMENTS.md` §4, §8). (14 Dec 2026, pass 368, R1-3, R4-2.) |
| GitHub's billing, or the owner's Windows PC (OD-131) | Runs on GitHub: the installer and release CI (P4.31, P4.32), *Windows acceptance*, P8.96 | The payment fixed, or the checks and `npm run dist:win` on his PC (`RELEASING.md` §2) |
| A19, partly done: the share link deleted (6 December) | No task; a possible breach report for the practice | The owner's check of the conversation and of the release-plan artifact's sharing, recorded (`06_Plan.md`, A19) |
| A20, the repository's settings | No task yet; the `release` environment's code task is filed once it exists | Dependabot alerts and *Keep my email addresses private* now; the rest only with a paid plan or a public repository (`06_Plan.md`, A20) |

### The open rows

Each open task, what it waits on and what unblocks it (`grep -n "^- \[ \]" docs/06_Plan.md`):

- **P4.31**, the real-Windows checklist: waits on someone with a clean Windows 10 (22H2) and a clean Windows 11 PC or virtual machine, both x64; this machine has neither.
  It is done when `RELEASING.md` §3a's twelve items have run on each and each version has its own *Installer* row in `docs/PASSES.md` (§3a, *Recording a run*). A failure becomes a task first.
  - **The twelve items:** a clean install and the unsigned-installer prompt; first-run setup; where the data is; printing and PDF; Companies House against the live service; the assistant with Ollama on the PC;
    restore, and the app coming back by itself; an edited `app.asar` refused; the database key tied to the Windows account; uninstalling and what it leaves; the licence's record outside the data folder; upgrading from an earlier installer.
  - **What a run needs** (§3a, *Before you start*): an ordinary Windows account and a second one, made-up data only, the vendor's own Companies House live and streaming keys, a printer or *Microsoft Print to PDF*,
    Node.js 22 and a checkout of the release commit, and an earlier installer for item 12.
  - **Where the installer comes from:** for the run that is recorded, the `windows` job's installer from one `Build` run on the release commit: the version tag's (`RELEASING.md` §2, the normal way) or one started by hand
    (Actions → *Build* → *Run workflow*, *Build the installer* ticked).
    Two runs on one commit make different files (runs 47646924212 and 47651774205 on `ebfed83`), so the file the checklist runs on, named by its run and SHA-256, is the one P4.32 records and §4 publishes.
    Download its *Artifacts* → `AETERNA-CRM-windows-x64`: the installer, `SHA256SUMS.txt` and the SBOM, kept 30 days (`RELEASING.md` §2).
    For a practice run: pass 320's (run 47637620776), or runs 47646924212 and 47651774205, which built `ebfed83`'s code (on `fix/windows-smoke-settings`) and are not recorded as passes.
    All three are kept until 5 January 2027. None holds P4.25d's change to `ollama.ts` (`bbdf9f5`), so no kept installer holds the current code.
    A run on GitHub's machines needs the account's billing fixed (OD-131); until then the installer can only come from the owner's own Windows PC (`npm run dist:win`, `RELEASING.md` §2).
- **P4.32**, the release candidate's checks: waits on P4.31 (it depends on every task above it). Then, on the release commit: CI green on both machines, a *Full check* row and an *Installer* row.
  Its *Acceptance* and *Verify* name the installer P4.31's checklist ran on, which `RELEASING.md` §4 publishes: the `windows` job's, from that `Build` run on the release commit (the tag's or one started by hand), with the SHA-256 P4.31's rows give,
  its download fetched with `gh run download` and checked with `sha256sum -c SHA256SUMS.txt` (P4.32a, which corrected the *Verify*'s `npm run dist:win:linux`).
- **P8.96**, the weekly sandbox regression: built on 23 November (`.github/workflows/hmrc-sandbox.yml`); without the secrets it skips and passes. Waits on S5.2 and a scheduled run that passes with the secrets.
  GitHub runs a schedule only from the default branch, `main`, which holds only its first commit, so no scheduled run can start until the workflow is on `main` or the owner makes another branch the default.
  Its runs are on GitHub's machines, so they also need the account's billing fixed (OD-131).
- **P8.65c**, the scenario matrix's fixtures recorded from the sandbox: waits on S5.2.
- **P8.91**, the production application: an owner action. Waits on A2 (A5 is done: it is named Bitopi). Done when the owner records a dated line, with no identifiers, saying it exists and which APIs it is subscribed to.
- **P8.92**, the privacy policy and terms: the drafts in `docs/legal/` describe the HMRC data (`e540752`), and `docs/legal/PUBLISHING.md` says where each goes. Waits on A6: the owner publishes them and records the URLs.
- **P8.97**, HMRC's approval for VAT: an owner action. Waits on P8.91, P8.92 and the sandbox testing with fraud headers, which needs the sandbox secret (S5.1). Then SDST is emailed, the two questionnaires sent and HMRC answers.
- **P8.99**, HMRC's approval for Income Tax: an owner action. Waits on SDST's answer to A4 (a) and on P8.97.
- **P8.1b**, the Income Tax scope in production: a code task (`feat/hmrc-income-tax-scope`). Waits on P8.99.
- **P8.100**, the production pilot: waits on P8.97 and on a practice using the app (S6.1 to S6.4). Then shadow mode for at least 14 days and 10 runs, and the pilot at 5, 25 and all clients, each recorded.
- **P9.59**, the network folder switched on: waits on A14 (an x86-64 Synology "Plus" NAS) and A15 (a spare Windows PC and a Mac).
  Its branch `feat/network-folders-on` merges only after the owner's Installer pass with two PCs on that NAS.
  (9 Dec 2026, OD-132.) It also waits on P9.69, the Mac Installer pass, and its pass includes the owner's Mac on the same share (way 2 on a Mac; 07 §62 row 13).
- **P9.61 to P9.69**, block 9G, the Mac app: P9.61 to P9.68c are code tasks that need no one; P9.69, the Mac Installer pass, waits on 9G's Close and the owner's Mac (*Block 9G*).
  (13 Dec 2026, OD-144, pass 365, F6.) P9.61 to P9.68c were built and ticked on `chore/merge-9g` (passes 348 to 353), which never merges here; 9G's Close and P9.69 are done in Aeterna-CRM-MAC (*Two repositories*), so none of these rows is taken here. P9.59's *Depends on* P9.69 is met when that repository records P9.69.
  P9.60, the records, is ticked (`88f591f`). (9 Dec 2026, pass 347, R2.) Was: "**P9.60 to P9.69**, block 9G, the Mac app: P9.60 is the records;".

The open stage steps (*Build order* → *Owner actions and stage steps*):

| Step | Waits on |
|---|---|
| S4.5, the first release (rule 5) | The owner starting the first practice. Its hand check also opens a data folder on a network share, whose rules stay off until P9.59 |
| S4.7, the first import's Data check | S4.5 and the practice's one import (OD-117 (a), OD-118 (a)) |
| S5.1, a fresh sandbox secret, the old one deleted | The owner. The plan put it before P8.20, which is long built |
| S5.2, the sandbox secrets in GitHub | S5.1; the owner stores them (`docs/HMRC.md` §10) |
| S5.3, the manual acceptance script of 07 §29.10 | S5.1, and a spare PC with a new, empty data folder |
| S5.4, the Stage 5 exit | P8.65c, P8.96's first passing scheduled run, and S5.3 |
| S6.1 to S6.5, Stage 6 | P4.32 installed at a practice, P8.97, the licence update with the sealed secret, the readiness counts, P8.100 |
| S7.1 to S7.3, Stage 7 | P8.1b released, a partner's reconnect, and the Income Tax counts, shadow mode and pilot |

## Block 9G: the Mac app (from 9 December 2026)

(13 Dec 2026, OD-144.) P9.61 to P9.68c, with P9.62c to P9.68g, were built and ticked here on `chore/merge-9g` (passes 348 to 353), which never merges into the integration branch; block 9G's Close, P9.69 and every later Mac task are done and recorded in Aeterna-CRM-MAC (*Two repositories*). (Pass 365, F1.) Was: "Block 9G's Close, P9.61 to P9.69 and every later Mac task are built and recorded in Aeterna-CRM-MAC".
What follows is the record of 9 to 11 December; this repository never merges its lanes or `chore/merge-9g`.

On 9 December 2026 the owner wrote: "keep the windows version intact, build one mac app considering apple silicon and pro display xdr enhancements", then "This is a m4 max macbook, recognise this macbook".
OD-132 records it as his yes to block 9G under OD-113, ahead of A13; OD-133, Touch ID on the Mac, was open then, and the owner decided it on 11 Dec 2026, (b) (`06_Plan.md`, *Owner decisions needed*).
(14 Dec 2026, pass 368, R1-4.) Was: "OD-133, Touch ID on the Mac, is open".

- **What 9G is:** one app for Apple silicon (arm64), with no Intel and no universal build, signed ad hoc until A13. It recognises the Mac and its displays at run time through Electron
  (`screen.getAllDisplays()`, `screen.getDisplayNearestPoint()`, `process.getSystemVersion()`), never through a table of models: the owner's MacBook Pro with M4 Max,
  its built-in Liquid Retina XDR panel (ProMotion, Display P3, the notch) and an external Pro Display XDR. 28 tasks, P9.60 to P9.69 with their letters (`06_Plan.md` Phase 9, *9G*).
  Way 1 on a Mac is proved by P9.69; way 2 by P9.59's Installer pass with the Mac on A14's NAS, so P9.59 now depends on P9.69; way 3 after 9E and 9F. No buyer gets the Mac app before A13 (07 §42.4).
- **Windows stays exactly as it is.** Every change is Mac-only packaging configuration or scripts, run-time code behind `process.platform === 'darwin'` or `html[data-platform='darwin']`,
  or a change on every platform whose Windows output a test pins; each task's *Acceptance* gives its Windows proof. 9G's code still ships in the Windows `app.asar`,
  so the Close runs the smoke and a `dist:win:linux` Build pass, and the next Windows release takes a new Installer pass (A11). No dependency, migration or Electron change.
- **The records first:** P9.60 on `docs/mac-9g-records` in /home/user/p4-b, documents only, reviewed, then merged with `--no-ff`; a documents-only merge takes no *Full check* (rule 7). No lane branch is cut before that merge.
- **Five branches in three worktrees**, each cut from `origin/claude/aeterna-crm-build` after P9.60's merge, the second in a worktree once the first's branch is pushed:

  | Lane | Branch | Tasks | Worktree |
  |---|---|---|---|
  | A1 | `feat/mac-packaging` | P9.61 to P9.62b | /home/user/p4-b |
  | A2 | `fix/mac-runtime` | P9.63 to P9.63c | /home/user/p4-b, after A1 |
  | B | `feat/mac-words-and-keys` | P9.64 to P9.66b | /home/user/p4-e |
  | C1 | `feat/mac-displays` | P9.67 to P9.67d | /home/user/mac-c (new) |
  | C2 | `feat/mac-wide-colour` | P9.68 to P9.68c | /home/user/mac-c, after C1 |

  The new worktree: `git -C /home/user/aterna-crm worktree add /home/user/mac-c -b feat/mac-displays origin/claude/aeterna-crm-build`, then
  `ln -s /home/user/aterna-crm/node_modules /home/user/mac-c/node_modules`. Never run `npm install` or `npm ci` in a worktree whose `node_modules` is a link (*Starting a batch*, step 6).
- **The lanes never edit `docs/PASSES.md`.** Each task's gate results go in its note. The Close records every pass in one commit.
- **The Close**, in the main checkout: cut `chore/merge-9g` from the integration branch and merge A1, A2, B, C1 and C2 into it with `--no-ff`. On its head run the *Full check* (`npm run gate -- --full`),
  `npx electron-vite build && xvfb-run -a npm run smoke -- --flows`, `npm run dist:win:linux` and `npm run dist:mac:linux`. Merge it into the integration branch with `--no-ff`, then record the *Full check*
  with `record_merge.py`, and the Smoke pass and the two Build passes, numbered in turn, in the same commit, and push. Then P9.69, the owner's Mac Installer pass.
- **Plan-tick conflicts:** each lane ticks its own rows, so merging the lanes conflicts on `06_Plan.md`'s progress table, its **All** line, the stage table and the header's *Code baseline*.
  Take either side of each conflicted hunk, then recount from `tools/plan-runner`:
  `python3 -c "from common import *; s = open(PLAN, encoding='utf-8').read(); open(PLAN, 'w', encoding='utf-8').write(recount(s))"`; `record_merge.py` sets the header after the merge.
  `python3 tools/plan-runner/order.py` must stay clean.
- **The owner's route on his Mac** (learnt on 9 December 2026): he can't sign in to GitHub on the Mac, so he can't clone. The session sent him the code as a zip, a one-commit copy of the integration branch
  with its `.git` (`git clone --depth 1 --single-branch`, zipped), which he unzipped into a folder on his Desktop. He added that folder to Remote Control, but the Mac doesn't offer it to cloud sessions,
  so a build on the Mac (`npm run dist:mac`, P9.62) runs on the Mac itself, from a clone or from the copy of the code the session sends him:
  by his own hand, or in a Claude Code session there only with his yes to its signing.
  `codesign` and `hdiutil` are part of macOS (`/usr/bin`); the Xcode Command Line Tools give git and a compiler, and the compiler is needed only if the database module's prebuilt binary can't be fetched.
  The other route is the unsigned app this machine builds (`npm run dist:mac:linux`, P9.62b), sent as a file with its SHA-256, which he signs ad hoc with Apple's own `codesign` (OD-132 (4)).
  No session here downloads, builds or runs a signing tool or a Mac binary. On the Mac, `npm run dist:mac` signs ad hoc with Apple's own `codesign` (through electron-builder),
  so a session on the Mac runs it only with the owner's yes. Whether a session may sign is his decision (OD-132 (4)). Without that yes, he runs `npm run dist:mac` himself.
  (9 Dec 2026, pass 347, R1.) Was: "so a build on the Mac (`npm run dist:mac`, P9.62) runs in a Claude Code session on the Mac itself, from a clone or from the copy of the code
  the session sends him." and "No session downloads, builds or runs a signing tool, or runs a Mac binary."
- **What the owner does for 9G:** take the app one of those two ways; on a downloaded copy's first open, System Settings → Privacy & Security → Open Anyway, once; after each update, Always Allow
  when macOS asks for "AETERNA CRM Safe Storage" (denying it locks the database until its recovery sheet is used); allow notifications and say whether they appear; run P9.69's checklist
  on the built-in panel and the Pro Display XDR; send the Licence screen's machine code if he wants a key for the Mac; A13 when he wants a signed, notarised release; OD-133 is decided, (b) (11 Dec 2026).
  Optional, and his decision alone: allow a signing tool in a Claude Code session's permissions on the Mac if he wants that session to run `npm run dist:mac`, which signs;
  until then, that build and the tarball's `codesign` step stay his (9 Dec 2026, pass 347, R1). (14 Dec 2026, pass 368, R1-4.) Was: "OD-133 when he chooses".
- **Drift in `CLAUDE.md` and `.cursorrules`:** neither has P9.40d's 9D wording. P9.40d's commit `3aeee38` widened their third exception to 9D ("decided by the owner on 16 November 2026 and widened on 24 November 2026"),
  but merge `c7ee19a` (parents `224af34` and `a1f43ce`, 2 December) took `224af34`'s side, which lacks it; `a1f43ce` has it (`git show a1f43ce:CLAUDE.md`, `git show a1f43ce:.cursorrules`), and so does `3aeee38`;
  `dec03bc` lacks it in both. No agent edits either file: the main session prepares the patch from `a1f43ce`'s text for the owner to apply or approve. The drift changes nothing for 9G:
  with Phases 1 and 2 fully ticked, the freeze that exception lifts no longer holds back new features, and OD-113's own rule, the owner's yes, is what OD-132 records.

## Questions for the owner

Each open question, and where it is recorded:

- **OD-123**, whether `buffers@0.1.1` may ship stating no licence: the decision table in `docs/06_Plan.md` (*Owner decisions needed*), with `04_TRD.md` §13 and GAP-TRD-04.
  Nothing waits on it; until he answers, every installer ships it as option (a).
- **OD-125**, whether to turn on `noUncheckedIndexedAccess` (1,897 errors) and `exactOptionalPropertyTypes` (335), the two TypeScript flags P4.15 left off: the same table, with `04_TRD.md` §3.2 and GAP-TRD-07.
  The row recommends (a), both off, until the release candidate (P4.32), then (b), `noUncheckedIndexedAccess`, if he wants the stricter check.
- **OD-126**, whether the four fields whose `autoFocus` P4.12 removed should take the first focus (the log dialog's body, the invoice editor's first line, the receipt's amount and the time dialog's description; none ever took it).
  The row recommends (a), as built. From P4.12p's, P4.12t's and P4.12u's notes, which left the choice to the owner.
- **OD-127**, where the first focus goes in a dialog opened while the app is read-only: the row recommends (a), the read-only note's button, as P4.12aa built it and `03_UI_Spec.md`'s *First focus* row records.
- **OD-128**, whether the assistant asks again when Ollama resets a kept-alive connection (P4.2a's note; P4.2a fixed the test's stand-in, not `ollama.ts`).
  The row recommends (a), as built; if he wants the case closed, (c), keeping no connection to Ollama, rather than (b), asking again once.
- **OD-129**, whether backups made with another key still count for *Last backup*, the next automatic backup and the warnings (`lastOf()` and `tidyAutomatic()` in `src/main/backup/service.ts` don't look at the key; P4.22b's note).
  The row recommends (b): those three count only the current key's backups, and the newest 14 kept still counts every automatic backup.
- **OD-130**, whether `recovered-from-claude-chat/` stays in the repository (it names the practice and describes its client book; OD-10 kept it as a record): the same table, with `04_TRD.md` §4.1.
  The row recommends (b): a private place outside the repository, with a one-line pointer. It also notes the archive branch, the owner's to keep or delete after a git bundle.
- OD-125 to OD-129 were raised by the audit of 6 December 2026 at `5420433` (pass 325), and OD-130 by the public-exposure audit (pass 331).
  Nothing waits on any of them; until he answers, the app works as built and the folder stays.
  Since pass 329 each is named as open in the documents its row gives under *Record in*, and OD-128 and OD-129 cite `04_TRD.md` §10.4 and US-BAK-02 as what asks for them.
- **OD-145**, the Windows enhancements (13 December 2026, from the research he asked for that day): which of the 366 entries are built, and DEC-W1 to DEC-W12, each with its options,
  the session's recommendation and the answer he gave the same kind of question for the Mac (`WINDOWS-ENHANCEMENTS.md` §4). Nothing waits on it but the parked *Windows enhancements* row; no task is filed until he answers.
  (14 Dec 2026, pass 368, R1-3, R1-4, R4-2.) Was: a bullet for OD-133, "Touch ID on the Mac (9 December 2026, from 9G's design): … the parked Touch ID row in `06_Plan.md` waits for his answer."; the owner decided OD-133 on 11 Dec 2026, (b).

## The public interval (6 December 2026)

- **When:** the owner made the repository public that evening and, after a read-only audit, private again (his answer: "Make it private again (Recommended)").
  Public from between 20:44 UTC (pull-request runs 47699522943 and 47699522915 still refused for billing) and 21:07:52 UTC, when the owner said he had made it public (the API read public at 21:08:18).
  Still public at 22:04 UTC (the audit read its pages without signing in); private again at 22:14:15 UTC (`updated_at`; the developer's session read private at 22:14:39).
  GitHub's events list one `PublicEvent` (22471744489) after the day's pushes and before the 21:11 UTC code-scanning comment, but its time field holds the repository's creation date.
  No event records the change back. The repository's `updated_at` reads 22:14:15 UTC, which falls between the question put to the owner (22:10:40) and the read of private (22:14:39).
  The end is known to the second; the start only to the bounds above.
- **The audit** (pass 331): four sweeps, secrets, personal data, CI and settings, records, each checked by a skeptic. No secret, forbidden file or real client record anywhere in history.
  `docs/PASSES.md` gives each confirmed finding and where it went: the names to P7.10b to P7.10h; the secret scan to P1.3b and P1.3c; the shipped code's CodeQL alerts to P1.15a to P1.15d (all merged, pass 335);
  the share link to A19 (this lane replaced it in the folder's `README.md` with plain words); settings to A20; `recovered-from-claude-chat/` to OD-130.
- **The audit of that batch** (pass 336, 7 December, at `35afed4`): no private name, address or number, and no share link, in any line or message the batch added; fourteen findings.
  The major one: the batch's lanes had saved the protected words as grep pattern files in the session's scratchpad, outside the repository; the nine files were deleted (*Privacy searches*).
  The documents' findings were fixed on `docs/close-public-audit`; the six in code are P1.3d to P1.3f, P1.15e, P7.10i and P7.10j, built and merged with pass 340 (with P1.3g and P6.21a, their review's).
- **What was visible while it was public:**
  - every branch, its history and pull request #1: the practice's name in code, tests and documents, the owner's name in two tests, and the claude.ai share link (A19);
  - the owner's personal email address, as author or committer of 7 commits: the root of every branch but the archive, five on the archive branch, and GitHub's test merge of pull request #1.
    It can't change without a history rewrite, which the rules forbid; the repository is private again.
    GitHub rebuilds pull request #1's test merge on every push to the integration branch, each time with the address (`4edee4b` on 7 December, pass 336), so the count grows while it is open;
    closing pull request #1, or turning A20's setting on before any return to public, stops that (A20).
    With *Keep my email addresses private* on (A20), GitHub's own web commits use a no-reply address; the commits already made keep theirs.
  - the archive branch, with the owner's name and mobile number and a `LICENSE` calling the code confidential (OD-130's note: his to keep or delete after a git bundle);
  - the runs' downloads, to any signed-in GitHub user: 9 unsigned installers (`AETERNA-CRM-windows-x64`), whose import vocabulary holds the practice's name,
    and the smoke and acceptance reports (made-up data only); all are kept until between 17 December 2026 and 5 January 2027;
  - CodeQL's check on `e541a92` (146248929068): 40 alerts, "35 high severity", as annotations on pull request #1 with the code-scanning bot's comment and review, readable without signing in;
    two are in shipped code (`router.ts:32`, `spellcheck.ts:62`), fixed by P1.15a and P1.15b with P1.15c and P1.15d (pass 335); P1.15b's note triages the other 38;
  - the run logs: the audit sampled them and found nothing secret (secrets masked, the signing secrets empty).
  No fork was made: forks 0 at the audit and after it.

## Where the build stood (11 November 2026)

- **Branch:** work happens on feature branches cut from `claude/aeterna-crm-build` in `miniumquasar/Aeterna-CRM`; each merges with a *Full check*. No branch is in progress at this writing: pass 142's corrections are all merged,
  and the tasks from the owner's rulings on OD-68 to OD-80 come next.
- **Last check of the app's code:** pass 150 on `f61d1d2`, the full check of `fix/review-142-docs`'s merge (`docs/PASSES.md`).
- **Progress:** 420 of 929 plan tasks are ticked. By phase:

  | Phase | Done |
  |---|---|
  | 1. Foundation alignment | 55 of 93 |
  | 2. Core backend and IPC | 12 of 55 |
  | 3. Dumb UI integration | 26 of 221 |
  | 4. Edge cases and integration | 0 of 32 |
  | 5. Import corrections | 2 of 59 |
  | 6. Part B: data folder, Companies House watch, vault | 23 of 36 |
  | 7. Deadline corrections | 21 of 105 |
  | 8. HMRC | 281 of 328 |

- **What waits:** the HMRC tasks that need real credentials or HMRC's approval (P8.91 to P8.94, P8.96 to P8.100 and P8.1b), the owner's actions below, and the Phase 1 to 5 tasks outside the HMRC path, which the feature freeze (OD-64,
  OD-65) holds back until the app is built.
- **Reviews:** pass 142 was the clean-slate review since pass 46; its findings are the lettered tasks P8.105a onwards.

### Continuing on the owner's Mac (from 11 November 2026)

History: the plan of 11 November. On 6 December 2026 the build runs in the cloud container (4 processors).

1. On the Mac: `git clone https://github.com/miniumquasar/Aeterna-CRM.git ~/Aeterna-CRM`, `cd ~/Aeterna-CRM`, `git checkout claude/aeterna-crm-build`, `npm install` (it rebuilds the database library for Apple Silicon),
   then `npm run gate -- --full` once to prove the machine: typecheck, lint, the full tests, the app build and the renderer's size budget must pass.
2. Start a session in that folder and follow *Starting a batch* below. Use the session's own scratchpad and trailer lines.
3. **State at the hand-over:** review pass 142's fixes are all built (passes 143 to 150). The owner ruled on OD-68 to OD-80 on 10 November 2026 (every recommended option, with an addition to OD-78 recorded in its row);
   their 33 tasks are filed and are what `next_runs.py` gives next, on nine branches from `feat/od-68-vat-drafts` to `docs/od-76-migration-pairs`. If the cloud session has already built some, `next_runs.py` skips them: always `git pull` first,
   and never run a batch in two places at once.
4. **Checks (the owner, 10 November 2026):** a task runs `npm run gate` (typecheck, cached lint, related tests); a branch's merge runs `npm run gate -- --full`, and `npm run smoke` when a screen changed.
   Pass `docsOnly` from `next_runs.py` to the workflow, and `docsModel` if the session offers a smaller model.
5. **Not in the repository:** two obsolete stashes on the cloud machine (P8.29g and P8.18a work in progress, both since rebuilt) hold nothing that is needed. The HMRC sandbox secret and credentials (S5.1,
   S5.2) are still the owner's to supply and never go in the repository.
6. The plan runner works one branch at a time in one working copy. To use the Mac's cores for more than tests, the next improvement is running independent branches in separate `git worktree`s; that is not built yet,
   so file it as a task before relying on it.

### History: the stopping point of 3 November 2026

The build stopped for a week on 3 November 2026 at pass 68 on `f503766` (91 of 731 tasks), after the merge of `chore/week-handover`. Nothing was half done.
Since then the HMRC integration, the Companies House watch, the second factor and the pass 142 corrections were built.

## One repository: `miniumquasar/Aeterna-CRM`

(13 Dec 2026, OD-144.) From 13 December 2026 there is a second repository, Aeterna-CRM-MAC, for the Mac version (*Two repositories*). What follows is the history of 3 to 8 November.

There were two repositories on GitHub. From 3 November the project uses one: **`miniumquasar/Aeterna-CRM`**.
It was created as `aterna-crm`, renamed `Aterna-CRM`, and renamed `Aeterna-CRM` by the owner on 8 November 2026. GitHub redirects both old names for git: the clone in `/home/user/aterna-crm` still fetches from `miniumquasar/aterna-crm`.

| | This repository (kept) | The other repository (deleted 8 Nov 2026) |
|---|---|---|
| The current build | `claude/aeterna-crm-build`: 4,030 commits at `e09f6e0`, passes 1 to 327 (328 and 329 since) | An older copy of the same branch, stopped at pass 19 (`5571469`) and already contained in the kept repository |
| Plan, documents, passes | All of them | Out of date |
| Feature branches | All merged, except the five under *Loose ends* and the archive below | None |
| The earlier build 5.0.0 | Now the branch `archive/earlier-build-5.0.0` | Its `main`: 5 commits from 25 Oct 2026, with a history of their own |

The kept repository holds all the work. The other one held nothing that isn't now in the kept one: its copy of the integration branch is already in this history. Its `main`, the earlier build 5.0.0 with its Windows and Mac installer set-up,
was pushed here on 3 November as `archive/earlier-build-5.0.0`. That branch is for reference only, for example for OD-1 (the version line) or for comparing with the build the practice uses now. It must never be merged,
because its history is unrelated. Its CI workflow runs on pushes to `main`, on `v*` tags and on pull requests, so the archive branch starts no CI runs unless someone opens a pull request from it. Don't.

This repository's default branch is `main`, which holds only `Initial commit` (`67c232d`, 20 October 2026).
Pull request #1, from the integration branch into `main`, has been open since 27 October 2026: each push to the integration branch ran `Build` and CodeQL twice, once for the push and once for the pull request,
until P1.4a and P1.15f (OD-131): a pull request starts no run now.

### What happened on 8 November 2026

- **The other repository was deleted** by the owner, at about 16:54 UTC, after a check that this one holds all its git data: every one of its commits and branches is here, and its `main` is `archive/earlier-build-5.0.0` at `30a3178`.
- **Its installers:** its two draft releases held the six installers of the earlier build 5.0.0. They were never copied to GitHub here; the owner keeps all six offline.
- **Its CI run logs** (8 runs) went with it. Nothing in the plan depends on them; `docs/04_TRD.md` quotes what they showed.
- **This repository was renamed** from `Aterna-CRM` to `Aeterna-CRM`. Use the new name in clones and in GitHub API calls: git follows the redirect, but some API calls under the old name fail.

## Starting a batch

1. Open the session on `miniumquasar/Aeterna-CRM`, with only that repository selected, on the branch `claude/aeterna-crm-build`. Check that `git status` is clean, then pull.
2. Read `CLAUDE.md`, this file, and lines 1 to 30 of `docs/06_Plan.md` (its rules 1 to 11). Search the plan; don't read it whole: it has over 16,000 lines.
3. Run `python3 tools/plan-runner/order.py`. It must print `dups [] missing [] unknown []` and `dependency after task: []` (on 7 December 2026, after `fix/p1-16m-close`'s merge: 1582 tasks, all in the order;
   after `ci/full-check-audits`' merge, 1580, before P1.16q and P1.16r; on 9 December, with block 9G filed by P9.60, 1610).
4. Make the next batch: `python3 tools/plan-runner/next_runs.py 32 > <scratchpad>/batch.json`. On 6 December 2026 it is empty (`path left 0`): the HMRC path is built.
   To build other open tasks, name them after the number as its prelude (*What is buildable now*): for 9G's first lane, `python3 tools/plan-runner/next_runs.py 40 P9.61 P9.61a P9.62 P9.62a P9.62b`.
5. A non-empty batch runs with the workflow `tools/plan-runner/build-hmrc-path.workflow`; the arguments are in `tools/plan-runner/README.md`.
6. In December 2026 the work ran as lanes: each branch in its own `git worktree` beside `/home/user/aterna-crm`, with `node_modules` a symbolic link to that checkout's.
   The lanes are merged into one `chore/merge-…` branch, which takes the *Full check* and is merged into the integration branch with `--no-ff`. Never run `npm install` or `npm ci` in a worktree whose `node_modules` is a link.

### The next tasks

Block 11B is being built, on the owner's approval of 25 December 2026 (OD-146): `feat/files-domain` and `feat/files-location` are merged, and `feat/files-folders` (P11.17 to P11.19) is next, then branch by branch (*Phase 11*). Block 11A is done. Nothing else is buildable without the owner (*What waits, and on whom*).
(25 Dec 2026, P11.16b.) Was: "`feat/files-domain` is merged, and `feat/files-location` (P11.12 to P11.16a) is next, then branch by branch (*Phase 11*)."
(25 Dec 2026, P11.11.) Was: "Block 11B is buildable now, on the owner's approval of 25 December 2026 (OD-146): P11.7 onward, branch by branch, starting with `feat/files-domain` (*Phase 11*). Block 11A is done with P11.6's merge."
(25 Dec 2026, P11.6.) Was: "Phase 11's block 11A has one task left, P11.6, block 11B's design, on the owner's approval of 25 December 2026 (OD-146); P11.1 to P11.5 are done (*Phase 11*). Block 11B is buildable once P11.6 files its rows; nothing else is without the owner (*What waits, and on whom*)."
(25 Dec 2026, P11.5.) Was: "Phase 11's block 11A is buildable now, on the owner's approval of 25 December 2026 (OD-146): P11.1's records first, then `chore/phase-11-clear-the-way` (P11.2 to P11.4), P11.5 and P11.6 (*Phase 11*); nothing else is without the owner (*What waits, and on whom*)."
(25 Dec 2026, OD-146.) Was: "Block 9G is buildable now, on the owner's yes of 9 December 2026 (OD-132): P9.60's records first, then the five lanes and the Close (*Block 9G*); nothing else is without the owner (*What waits, and on whom*)."
(9 Dec 2026, OD-132.) Was: "Nothing is buildable now without the owner (*What is buildable now*, *What waits, and on whom*); `fix/p1-16m-close` is merged (pass 346)."
(7 Dec 2026, pass 345's repair.) Was: "`ci/full-check-audits` is merged (pass 344)."
(7 Dec 2026, merged.) Was: "`ci/full-check-audits` waits only for its merge with a *Full check*."
(7 Dec 2026, P1.16m and P1.16p built.) Was: "P1.16m is buildable now (*What is buildable now*); nothing else is (*What waits, and on whom*)."
When an answer unblocks a task, build it on the branch its row names, or file a lettered task first (rule 2), and merge with a *Full check* (rule 7).
An owner action or stage step is ticked in *Owner actions and stage steps* with its date.

### Rules in force

- **Privacy searches:** derive the protected words at run time; never save them. To look for the practice's name, the real workbook's file name, or the owner's names, username,
  email address or mobile number, take them with `git show e541a92:<file>` into shell variables (the last entry of `OWN_PRACTICE_WORDS` in `src/main/import/adapters/master-workbook.vocab.ts`;
  `tests/main/auth.test.ts:33`), search with `grep -F -e "$P"` (`-w` for a short word), print counts or masked lines only, and write them into no file, the scratchpad included (pass 336, P1).
- **Feature freeze:** `CLAUDE.md` holds new features back until every Phase 1 and Phase 2 task is ticked, which they are. The later blocks of Phase 9 still wait for the owner's yes under OD-113; 9G has it (OD-132, 9 December 2026).
- **File limit:** at most three code files per task, but a prompt may take several tasks in a row, each committed, gated and ticked on its own. A regenerated `schema.generated.ts` doesn't count (OD-60).
- **Checks:** a task runs `npm run gate` (typecheck, lint and the tests related to what it changed).
  A branch's merge runs `npm run gate -- --full` (with the full `npm test`, the app build, since P4.28g the bundle budget, and since P1.16l Semgrep's scan) and `npm run smoke -- --flows` when a screen changed.
  Since P1.16m it first runs the two dependency audits and the secret scan over every tracked file, the `node` steps of `build.yml`'s `checks` job, each a check of its own.
  Both print one line for each check and only a failing check's failing lines (P1.16h, `docs/BUILDING.md`). The *Full check* is the gate (OD-131, *How the checks run*).
  No push of a branch that holds P1.4a's `build.yml`, on the integration branch since pass 340's merge, starts a run on GitHub; cut each branch from the integration branch.
  A branch cut before it still starts a `Build` run on each push, refused for billing in seconds (on 7 December: 47737113509 on `fix/gcm-tag-length`,
  47739030844, 47739472193 and 47740676774 on the follow-up lanes, and 47744203683 and 47745032246 after their reviews).
  On 7 December 327 of the 445 branches on GitHub held the old `build.yml` and 320 `codeql.yml` (whose entry is disabled, pass 341): before pushing such a branch again, merge the integration branch into it.
  Deleting merged branches on GitHub is the owner's call (the session's attempt to delete one was refused, HTTP 403; *Loose ends*).
  Semgrep's scan needs Semgrep CE 1.186.0 on the PATH and the network: `python -m pip install semgrep==1.186.0` (or `pipx install semgrep==1.186.0`); without it the *Full check* fails.
  The audits need the npm registry: an audit that can't reach it fails the *Full check* too (`scripts/audit-gate.mjs`'s fault, exit 2).
  (7 Dec 2026, P1.16q) Whatever npm's own `offline` setting says: each audit gives npm `--offline=false`; until then that setting let both pass without asking the registry (pass 345, A1).
- **Merge messages:** every commit message ends with the two trailers. Finish a conflicted merge with `git commit --cleanup=strip -F <file>`, or delete git's `# Conflicts:` block from the message file,
  so the trailers stay last: `12b44b7`, `9b7a06f` and `57aac88` end with that block after them (pass 341, F4; git still finds both trailers). Pushed history is never rewritten.
- **Reviews:** `CLAUDE.md` and plan rule 9 still pause the five-task review gate until the app is built (OD-64). Pass 142 was the clean-slate review since pass 46.
  A review's or audit's row goes in `docs/PASSES.md` before its repair commits, each finding marked with where it goes; the commits that fix them are added to the row after them.
  (7 Dec 2026, pass 345, A4: review 343's row followed its seven repair commits, as passes 337 to 339 did; pass 345's row came first, `0961047`.)

## What the owner needs to do

**Where the list is.** The owner's actions A1 to A20 and the stage steps are in `docs/06_Plan.md`, *Build order* → *Owner actions and stage steps* (from line 270 on 7 December 2026); A1 to A8 are written out in 07 §32, A10 to A16 in 07 §64.
A5, A7, A9, A10 and A17 are done. A1 is the only one with a date: **before about 11 January 2027**.
A19 is the most urgent: the share link is deleted, but if the conversation shows client data, the ICO's 72 hours run from becoming aware of the breach.
A18 is closed: the checks run in the session (OD-131), and the account's billing matters only for the runs the release needs on GitHub's Windows machines. A14 and A16 are due before a block: 9D's switch (P9.59) and 9E. A13 is due before any buyer gets the Mac app, which 9G builds now, signed ad hoc for the owner's own Mac (OD-132).
(9 Dec 2026, OD-132.) Was: "A13, A14 and A16 are due before a block: 9G, 9D's switch (P9.59) and 9E."

**The open owner actions**

- **A1:** one sandbox API call **before about 11 January 2027**, then at least every 6 months until P8.96 runs weekly. HMRC deletes a sandbox application that makes no call for 6 months. No call is recorded yet.
- **A2:** prune the sandbox subscriptions, keep Create Test User, subscribe Hello World, and register for Check a UK VAT number (about 2 weeks). P8.91 waits for it.
- **A3:** register the four fallback redirect addresses.
- **A4:** send the letter to SDST, drafted in `docs/hmrc/A4-SDST-LETTER.md`. The answer to (a) gates Stage 7 (P8.99, P8.1b).
- **A6:** publish the privacy policy and terms on bitopi.co.uk (`docs/legal/PUBLISHING.md`). P8.92 waits for it.
- **A8:** keep the research bundle outside the repository.
- **A11:** the two-PC part: two PCs sharing one OneDrive folder, for the cloud gate and 9F. The single-PC part ran for 9B on GitHub's Windows machine (pass 265) and for 9A on a real Windows 11 PC (pass 304, 23 November 2026).
- **A12:** a solicitor confirms the privacy notice's wording for each way, the position on iCloud Drive, and the business cloud account with a data-processing agreement.
- **A13:** dropped on 11 Dec 2026 (OD-136): the owner won't buy it, and the Mac app ships ad hoc only. Was: an Apple Developer ID, for a signed, notarised Mac release, before any buyer gets the Mac app (07 §42.4); 9G's app, signed ad hoc, doesn't wait for it (OD-132).
  (9 Dec 2026.) Was: "an Apple Developer ID, before 9G."
- **A14** and **A15:** a NAS (an x86-64 Synology "Plus", DS224+ class) and a spare Windows PC and a Mac, for P9.59's Installer pass.
  (9 Dec 2026, OD-132.) A15's Mac is the owner's MacBook Pro (M4 Max): first for P9.69's Mac Installer pass, then on the share in P9.59's.
- **A16:** whether licence keys carry a number of PCs and a binding to the practice (OD-109, decided as recommended, which he may overturn), before 9E.
- **A18:** closed on 6 December by OD-124's change to Semgrep and OD-131: no organisation, Code Security or billing fix is needed for the checks, which run in the session's *Full check*.
  The billing matters only for runs started by hand on GitHub's machines: the Windows installer built there, a *Windows acceptance* run and P8.96's weekly job (*How the checks run*).
- **A19:** partly done: the owner deleted the claude.ai share link of the earlier build's conversation on 6 December ("The shared link is deleted"); this session could not confirm it from outside, so his word is the record.
  Still to do: open the conversation signed in and check its command output for client data. If it shows any, treat it as a possible personal-data breach for the practice
  (the ICO as soon as possible, within 72 hours where feasible, if a risk is likely; the people too, without undue delay, if it is high); record the check and the decision either way, without the data.
  Also check that the release-plan artifact linked in `recovered-from-claude-chat/CONVERSATION.md` is not shared; if it is, stop sharing it.
- **A20:** the repository's settings, revised on 7 December (the repository stays private on the free plan): Dependabot alerts and *Keep my email addresses private* on now.
  Rulesets on `main`, the integration branch and `v*` tags, and a `release` environment with the signing secrets limited to `v*` tags, only if he buys GitHub Pro or Team or makes the repository public;
  GitHub Secret Protection only on GitHub Team, bought, or on a public repository. On the free plan nothing on GitHub blocks a force push to a private branch: the house rule is the guard. A20 names each GitHub Docs page.
  Before any return to public, close pull request #1 or let its test merge be rebuilt after the setting is on: its test merges carry his personal address (`4edee4b` on 7 December).
- **S5.1** and **S5.2:** a fresh sandbox secret, the old one deleted, then the sandbox secrets stored in GitHub (`docs/HMRC.md` §10). The plan put S5.1 before P8.20, which is built, so S5.1 is overdue.
  Keep the secret in a password manager, never in the repository, a document or a chat.

Real HMRC data can flow only after the sandbox credentials (S5.2, before P8.96) and HMRC's approval (Stage 6), and only for clients the practice's agent services account is authorised for. Until then,
everything is built and tested against fakes and fixtures.

**How the checks run (OD-131 and OD-124, decided by the owner at 23:13 UTC on 6 December 2026).** He chose "Local only (Recommended)": the *Full check* runs in the session before every merge, as it did,
and is the gate; GitHub's automatic runs are switched to manual-only, so nothing queues or shows red. And "Swap in Semgrep (Recommended)": Semgrep CE runs in the *Full check*, and CodeQL's workflow is removed.
- `Build` (`.github/workflows/build.yml`) starts only on a run started by hand (`gh workflow run build.yml --ref <branch>`, or Actions → *Build* → *Run workflow*), a pushed `v*` tag,
  or a push to `ci/build` (`git push origin <commit>:refs/heads/ci/build`; delete the branch on GitHub first if it holds other commits, never force-push), which builds the installer too (P1.4a).
- *Windows acceptance* (`windows-acceptance.yml`) starts by hand or on a push to `ci/windows-acceptance` (P9.9c). `hmrc-sandbox.yml` already started only by hand or on its own branch (OD-131's row).
- CodeQL's workflow is removed (P1.15f). Semgrep CE 1.186.0, pinned, scans `src`, `scripts`, `tools` and the root's configuration files with the registry's JavaScript and TypeScript rules:
  `npm run semgrep`, and the last check of `npm run gate -- --full` (P1.16i to P1.16o, `04_TRD.md` §12.8). Install it once: `python -m pip install semgrep==1.186.0` (or `pipx install semgrep==1.186.0`).
  A finding fails it; mark one reviewed only with the reason and `// nosemgrep: <rule>`. So does a file in its scope it did not scan (P1.16n), or a line it skipped that is not a type re-export (P1.16o).
  The scope is set in `scripts/semgrep.mjs` alone: `.semgrepignore` holds only comments, which turns Semgrep's own list of skipped folders off; add no pattern to it.
- Its first scan (7 December, at `a27e714`) found seven: five `gcm-no-tag-length` (AES-GCM decryption without the tag length), fixed on `fix/gcm-tag-length` (merged with pass 340, whose scan found nothing),
  and two requests to the app's own DevTools address in the Windows release scripts, marked reviewed (P1.16j). One file it could not parse was renamed out of the problem (P1.16k).
- A run on GitHub's machines still needs the account's billing fixed: the Windows installer built on GitHub and CI on the release commit (P4.31, P4.32), a *Windows acceptance* run (P9.9a, P5.40a) and P8.96's weekly job.
  Until then they wait on him, or run on his own Windows PC (`RELEASING.md` §2). The *Full check* runs the secret scan over every tracked file and the two audits, which CI ran on every push (P1.16m).
  (7 Dec 2026, P1.16m built on `ci/full-check-audits`.) Was: "What CI ran on every push that the *Full check* doesn't yet, the secret scan over every tracked file and the two audits, is P1.16m."

**GitHub billing and the Actions budget (OD-18).** Since OD-131 only runs started by hand need it (*How the checks run*).
The owner restored billing on 22 November 2026, but from 22:57 UTC that day GitHub refused every job before it started, first on `fix/screen-states` (45080532369):
"The job was not started because an Actions budget is preventing further use" (on the integration branch from 23:18 UTC to 19:23 UTC on 23 November, push runs 45082509215 to 45248410417, read with `gh run view`).
Runs on other branches were refused the same way on 22, 23, 24 and 30 November (the last, 46381488352);
no run was started between 30 November 08:24 UTC and 2 December 07:47 UTC, and jobs started again from 46835598883.
From about 18:19 UTC on 6 December GitHub has again refused every job before it started, "The job was not started because recent account payments have failed or your spending limit needs to be increased":
first push run 47684560853 on `432415f`, then 47684601008 and 47684606089 on `91825f8`. Fixing it was A18's first step; A18 is closed (OD-131), and the billing matters only for runs started by hand.
That evening the repository was public for a short while, and standard runners are free on a public repository (GitHub Docs, *GitHub Actions billing*), so jobs ran (47699519304).
Private again, the refusals came back (47712654358, 22:51 UTC): the payment is still to be fixed.
The budget may need raising for the Windows runs, because Windows minutes count double. In push run 47656725947 the Linux leg took 17.3 minutes and the Windows leg 23.4, about 64 minutes of the budget.
Until P1.4a's `build.yml` reached the integration branch (pass 340's merge), pull request #1 ran the same again for each push there; since then a pull request starts nothing.
A run started by hand with the installers adds the installer job (26.6 minutes in run 47637620776, about 53 more). This session cannot read the account's usage: it is under Settings → Billing and licensing.
Since OD-131 a refusal for billing stops no work: the *Full check* in the session is the gate. Only the runs the release needs on GitHub's Windows machines wait for the owner to fix the billing, or run on his own PC.

**CodeQL (OD-124), removed.** `.github/workflows/codeql.yml` ran on every push to the integration branch and every pull request from P1.15 until P1.15f (7 December 2026).
It passed once in 360 runs, push run 47699519278 on `e541a92`, while the repository was public: code scanning is not enabled on this private repository, and its terms needed a paid licence.
The last two, on `a27e714` (01:18 UTC on 7 December, push 47728158202 and pull request 47728166109), were refused for billing before `ci/local-checks-semgrep` began (`gh api`, 7 December).
The owner first decided (b), "I'll buy Code Security" (A18), then changed OD-124 to Semgrep that night (*How the checks run*); A18 is closed. OD-124's row keeps the old decision after *Was*,
P1.15 carries dated notes, and `04_TRD.md` §12.6 item 6 keeps the 40 alerts its check posted, two in shipped code, fixed by P1.15a to P1.15d.
GitHub kept listing the workflow as active after P1.15f; 320 of the 445 branches on GitHub still hold `codeql.yml`, whose `pull_request` trigger would start it for a pull request from one of them,
so its entry was disabled at 05:06 UTC on 7 December (`gh workflow disable`, `disabled_manually`; pass 341, OD-124). `gh workflow enable CodeQL` undoes it.

**`CLAUDE.md` and `.cursorrules`.** On the integration branch both lack P9.40d's change (`3aeee38`, 24 November 2026), which widens the third exception to block 9D.
`git diff --stat origin/claude/aeterna-crm-build origin/docs/part-b-records -- CLAUDE.md .cursorrules` shows 2 lines changed in each file. The owner said he would restore them himself; build sessions may not edit either file.

**Worktrees on this machine.** `/home/user` holds 24 worktrees of `/home/user/aterna-crm` besides its main checkout (`git worktree list`), all on merged branches, with three scratch folders and a clone of `main` in `/home/user/aeterna-crm`.
They are the owner's to remove if he wants; none was removed. `/home/user/wt-legal` has 155 staged, uncommitted changes on `docs/hmrc-production-readiness`: look before removing it.
Merged on 7 December with pass 340, so safe to delete, on GitHub and here (none deleted): `ci/local-checks-semgrep` (`p4-e`), `fix/gcm-tag-length` (`p4-a`), `fix/scan-followups`,
`fix/spellcheck-stat-test`, `fix/import-names-followups` (`p4-c`) and `chore/merge-local-checks` (`merge-lanes`). `p4-e` holds the real `node_modules` that `merge-lanes` links to: remove `merge-lanes` first.
Merged on 7 December with pass 341's records, documents only: `fix/local-checks-close` (`p4-b`). `p4-b`'s `node_modules` links to the main checkout's.
`p4-e` now holds `fix/p1-16m-close`, pass 345's repair, merged on 7 December after pass 346, so safe to delete on GitHub (not deleted); here, `merge-lanes` first, as above.
`ci/local-checks-semgrep` is no longer checked out in any worktree (7 Dec 2026).
`p4-b` now holds `ci/full-check-audits`, merged on 7 December after pass 344, so safe to delete, on GitHub and here (not deleted). (7 Dec 2026, merged.) Was: "not yet merged".

**Decisions.** Every decision-table row but OD-123, OD-125 to OD-130 and OD-145 is decided (*Questions for the owner*).
OD-54 was signed off on 23 November 2026 (A17), the owner said yes to block 9D on 24 November 2026 (OD-113), and to block 9G on 9 December 2026 (OD-132).
(9 Dec 2026, pass 347, R3.) Was: "Every decision-table row but OD-123 and OD-125 to OD-130 is decided" and "and the owner said yes to block 9D on 24 November 2026 (OD-113)."
(14 Dec 2026, pass 368, R1-2, R4-2.) Was: "Every decision-table row but OD-123, OD-125 to OD-130 and OD-133 is decided"

## Loose ends

- **P1.40b:** the member-dialog screenshot was not taken before the stop of 3 November, and no later pass records it.
  Run `xvfb-run -a node tests/renderer/clients/screenshots.mjs` against a build and look at `test-results/clients/night-member-dialog.png`.
- **One `isMain()` for the five scripts that have one** (audit-gate, bundle-budget, gate, notices, sbom):
  P4.27j gave `scripts/release/sbom.mjs` the real-path `isMain()` P4.27h and P4.28i gave the notices command and the gate (merged, pass 327).
  Left for a task of its own, one `isMain()` shared by the five, which changes more than three code files: each one's `catch` returns `false`,
  so where `realpathSync.native` throws (it is said to on some Windows volumes, such as RAM disks; not seen here) the command would exit 0 without a word,
  where falling back to `fs.realpathSync` would run it;
  and `scripts/gate.mjs`'s comment still lists a `subst` drive among the paths its old guard failed on, which P4.27ja's Why shows it didn't.
- **`ollama.ts`'s comment on `verifyResponder()`** (line 63) still says the program is checked "before anything is asked of it", where since P4.25c and P4.25d its version is asked first,
  as the file's header and `04_TRD.md` §10.4 say. It is a code file: correct it when `ollama.ts` next changes, or in a lettered task of one file (pass 329; not filed).
- **Branches on GitHub not in the integration branch:** `scratch/measure-assistant-stall` (`1d02be8`) must never be merged; deleting it was refused to the session (HTTP 403), so the owner deletes it.
  `chore/electron-44-trial` and `chore/electron-45-trial` are pass 204's trials; `fix/ollama-verify`'s work came in as `fix/ollama-verify-2` (pass 273); `wip/database-gate-p9.21` is a safety copy, not for merging.
  `fix/windows-smoke-settings`, `fix/sbom-guard-ollama-refusals`, `docs/audit-gaps-6-dec`, `chore/merge-audit-gaps` and `docs/close-audit-gaps` are merged and could be deleted,
  as are `docs/od-124-code-security`, `fix/practice-name-out`, `fix/scan-and-codeql-alerts`, `docs/public-interval-6-dec` and `chore/merge-public-audit` (pass 335), and `docs/close-public-audit` (pass 336's records, merged documents-only).
- **The old container:** it held a stash of an interrupted attempt at P7.7d. P7.7d was done again since (`bbc010f`), so the stash is obsolete and is not carried over.
  The build scripts that lived in the session's scratchpad are now in `tools/plan-runner/`.
