# Handover: where the build stands

This file says where the build stands, which repository to use, how to run the next batch and what the owner has to do. The rules themselves stay in `CLAUDE.md` and `docs/06_Plan.md`. The plan's header line gives the current code baseline and last pass.

## Where the build stands (17 November 2026)

- **Branch:** feature branches cut from `claude/aeterna-crm-build`, each merged with a *Full check*. No branch is in progress.
- **Last check of the app's code:** pass 239 on `8bdddc2`, the full check of `fix/home-chart-caption`'s merge (`docs/PASSES.md`): typecheck, lint, the full `npm test` (4703 passed) and the app build, and the smoke run.
- **Progress:** 654 of 1027 plan tasks. Phase 1: 109 of 110; Phase 2: 81 of 82; Phase 3: 26 of 221; Phase 4: 0 of 32; Phase 5: 2 of 59; Phase 6: 31 of 44; Phase 7: 54 of 112; Phase 8: 322 of 336; Phase 9: 29 of 31.
- **Done on 17 November 2026:** P9.40a (the premise review, which raised OD-116 to OD-119), and every open deadline correction of OD-29's and OD-55's set except P7.27, with the lettered tasks split off them (passes 223 to 239).
- **What is buildable now:** nothing more under the freeze. Everything left waits on one of the items below.

### What waits, and on whom

| Waits on | Tasks | What unblocks it |
|---|---|---|
| GitHub billing (OD-18) | P1.5, then P2.53, then all of Phases 3 to 5 and the rest of 6 and 7 (the feature freeze) | GitHub Actions starting a job. On 17 Nov 2026 at 12:25 UTC a run (44082990020) was still refused: "recent account payments have failed or your spending limit needs to be increased". Check Settings → Billing and licensing: the payment history and the Actions budget. |
| A Windows PC (A11) | P9.10 and P9.32 (switching 9A and 9B on), and the hand checks of every release | The owner has no Windows PC at present (17 Nov 2026). The test installer from pass 222 (`AETERNA CRM Setup 5.1.0.exe`, SHA-256 `4491a4bb…7a61d`) is ready; when a PC is available, the session builds the switched-on installer from P9.10 and P9.32 for the A11 test. |
| OD-54 | P7.27 (first accounts over 12 months) | A qualified person signs off the statutory readings. |
| OD-116 to OD-119 | Nothing today; they decide whether the order of Stages 2 to 6 changes now that no practice uses the app | The owner's answers (`docs/06_Plan.md`, the decision table). OD-119 first. |
| HMRC credentials and approval | P8.91 to P8.94, P8.96 to P8.100, P8.1b | S5.2 and Stage 6. |

## Where the build stood (11 November 2026)

- **Branch:** work happens on feature branches cut from `claude/aeterna-crm-build` in `miniumquasar/Aeterna-CRM`; each merges with a *Full check*. No branch is in progress at this writing: pass 142's corrections are all merged, and the tasks from the owner's rulings on OD-68 to OD-80 come next.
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

- **What waits:** the HMRC tasks that need real credentials or HMRC's approval (P8.91 to P8.94, P8.96 to P8.100 and P8.1b), the owner's actions below, and the Phase 1 to 5 tasks outside the HMRC path, which the feature freeze (OD-64, OD-65) holds back until the app is built.
- **Reviews:** pass 142 was the clean-slate review since pass 46; its findings are the lettered tasks P8.105a onwards.

### Continuing on the owner's Mac (from 11 November 2026)

The owner is moving the build from the cloud container (4 CPUs, two build agents at a time) to an Apple M4 Max with 48 GB, where a workflow runs 12 to 14 agents at once. Nothing in the repository changes; GitHub stays the record and the Mac's clone is the second copy.

1. On the Mac: `git clone https://github.com/miniumquasar/Aeterna-CRM.git ~/Aeterna-CRM`, `cd ~/Aeterna-CRM`, `git checkout claude/aeterna-crm-build`, `npm install` (it rebuilds the database library for Apple Silicon), then `npm run gate -- --full` once to prove the machine: typecheck, lint, the full tests, the app build and the renderer's size budget must pass.
2. Start Claude Code in that folder and follow *Starting a batch* below. Use the session's own scratchpad and trailer lines.
3. **State at the hand-over:** review pass 142's fixes are all built (passes 143 to 150). The owner ruled on OD-68 to OD-80 on 10 November 2026 (every recommended option, with an addition to OD-78 recorded in its row); their 33 tasks are filed and are what `next_runs.py` gives next, on nine branches from `feat/od-68-vat-drafts` to `docs/od-76-migration-pairs`. If the cloud session has already built some, `next_runs.py` skips them: always `git pull` first, and never run a batch in two places at once.
4. **Checks (the owner, 10 November 2026):** a task runs `npm run gate` (typecheck, cached lint, related tests); a branch's merge runs `npm run gate -- --full`, and `npm run smoke` when a screen changed. Pass `docsOnly` from `next_runs.py` to the workflow, and `docsModel` if the session offers a smaller model.
5. **Not in the repository:** two obsolete stashes on the cloud machine (P8.29g and P8.18a work in progress, both since rebuilt) hold nothing that is needed. The HMRC sandbox secret and credentials (S5.1, S5.2) are still the owner's to supply and never go in the repository.
6. The plan runner works one branch at a time in one working copy. To use the Mac's cores for more than tests, the next improvement is running independent branches in separate `git worktree`s; that is not built yet, so file it as a task before relying on it.

### History: the stopping point of 3 November 2026

The build stopped for a week on 3 November 2026 at pass 68 on `f503766` (91 of 731 tasks), after the merge of `chore/week-handover`. Nothing was half done. Since then the HMRC integration, the Companies House watch, the second factor and the pass 142 corrections were built. The step list under *Starting next week* below is still how a batch is run, but read its task table as history: ask `next_runs.py` for the current batch.

## One repository: `miniumquasar/Aeterna-CRM`

There were two repositories on GitHub. From 3 November the project uses one: **`miniumquasar/Aeterna-CRM`**. It was created as `aterna-crm`, renamed `Aterna-CRM`, and renamed `Aeterna-CRM` by the owner on 8 November 2026. GitHub redirects both old names for git.

| | This repository (kept) | The other repository (deleted 8 Nov 2026) |
|---|---|---|
| The current build | `claude/aeterna-crm-build`, about 410 commits, passes 1 to 68 | An older copy of the same branch, stopped at pass 19 (`5571469`) and already contained in the kept repository |
| Plan, documents, passes | All of them | Out of date |
| Feature branches | All merged | None |
| The earlier build 5.0.0 | Now the branch `archive/earlier-build-5.0.0` | Its `main`: 5 commits from 25 Oct 2026, with a history of their own |

The kept repository holds all the work. The other one held nothing that isn't now in the kept one: its copy of the integration branch is already in this history. Its `main`, the earlier build 5.0.0 with its Windows and Mac installer set-up, was pushed here on 3 November as `archive/earlier-build-5.0.0`. That branch is for reference only, for example for OD-1 (the version line) or for comparing with the build the practice uses now. It must never be merged, because its history is unrelated. Its CI workflow runs on pushes to `main`, on `v*` tags and on pull requests, so the archive branch starts no CI runs unless someone opens a pull request from it. Don't.

### What happened on 8 November 2026

- **The other repository was deleted** by the owner, at about 16:54 UTC, after a check that this one holds all its git data: every one of its commits and branches is here, and its `main` is `archive/earlier-build-5.0.0` at `30a3178`.
- **Its installers:** its two draft releases held the six installers of the earlier build 5.0.0. They were never copied to GitHub here; the owner keeps all six offline.
- **Its CI run logs** (8 runs) went with it. Nothing in the plan depends on them; `docs/04_TRD.md` quotes what they showed.
- **This repository was renamed** from `Aterna-CRM` to `Aeterna-CRM`. Use the new name in clones and in GitHub API calls: git follows the redirect, but some API calls under the old name fail.

## Starting a batch

1. Open the session on `miniumquasar/Aeterna-CRM`, with only that repository selected, on the branch `claude/aeterna-crm-build`. Check that `git status` is clean and `git log -1` shows the merge of `chore/week-handover`.
2. Read `CLAUDE.md`, this file, and lines 1 to 31 of `docs/06_Plan.md`. Don't read the plan whole, because it is very large.
3. Run `python3 tools/plan-runner/order.py`. It must print `dups [] missing [] unknown []` and `dependency after task: []`.
4. Make the next batch: `python3 tools/plan-runner/next_runs.py 32 > <scratchpad>/batch.json`.
5. Run it with the workflow `tools/plan-runner/build-hmrc-path.workflow`. The arguments are in `tools/plan-runner/README.md`: the clone's path, the scratchpad, the session's two commit trailer lines, and the runs and dependencies from `batch.json`.
6. After each batch, report a progress bar and make the next batch. If a task comes back "blocked" on an owner decision, ask the owner and record the answer in the plan's decision table.

### The next tasks, in order

At the stopping point, `next_runs.py` gives these, one branch per line. A batch of 32 ends partway down this list, and the next batch carries on from there:

| Branch | Tasks |
|---|---|
| `test/access-matrix` | P1.46a, P1.47, P1.47a |
| `fix/role-rules` | P1.51, P1.51a, P1.52, P1.52a, P1.53 |
| `fix/read-only-policy` | P1.54, P1.55 |
| `feat/deadline-roll-forward` | P7.29 |
| `feat/data-folder` | P6.1, P6.2 |
| `feat/hmrc-egress` | P8.20 |
| `feat/hmrc-config` | P8.1 |
| `feat/hmrc-licence-secret` | P8.1a |
| `feat/hmrc-platform` | P8.2 |
| `feat/hmrc-oauth` | P8.3, P8.4 |
| `feat/hmrc-connections` | P8.5, P8.5a, P8.6 |
| `feat/hmrc-http` | P8.7, P8.7a |
| `feat/hmrc-fph` | P8.8, P8.9, P8.9a |
| `feat/hmrc-client` | P8.10, P8.10a, P8.11, P8.11a, P8.12 |
| `feat/hmrc-contract` | P8.13, P8.13a, P8.14, P8.14a, P8.15 |
| `feat/hmrc-settings-screen` | P8.16, P8.16a, P8.16b, P8.16c, P8.17, P8.17a |

After these, the path carries on in this order:

1. The rest of HMRC's foundation, agent authorisation, VAT and the sync (8A to 8D).
2. The Companies House watch (6B), with P6.17a: a check at each start and every four hours (OD-66).
3. 8E to 8G.

None of the 162 tasks left on the path names an open decision, or a task outside the path, in its *Depends on* line. The HMRC tasks that need real credentials or HMRC's approval (P8.91 to P8.94, P8.96 to P8.100 and P8.1b) are not on the path. They wait in Stages 5 to 7.

### Rules in force until the app is built (OD-64, 2 November 2026)

- **Feature freeze:** lifted for HMRC (Phase 8), the Companies House watch (6B) and the tasks they depend on. Also exempt are the deadline corrections OD-29 and OD-55 name (CLAUDE.md lists them). Everything else waits for Phases 1 and 2.
- **File limit:** at most three code files per task, but a prompt may take several tasks in a row, each committed, gated and ticked on its own. A regenerated `schema.generated.ts` doesn't count (OD-60).
- **Checks:** every task runs the gates and puts the result in its note. A branch's checks are recorded once, as the *Full check* at its merge. From 10 November 2026 a task runs `npm run gate` (typecheck, lint and the tests related to what it changed), and the merge runs `npm run gate -- --full` (with the full `npm test`, the app build and, straight after it, the renderer's size budget, `npm run budget`, since P4.28g); both print one line for each check and only a failing check's failing lines (P1.16h, `docs/BUILDING.md`).
- **Reviews:** paused. When the app is built, one clean-slate review covers everything since pass 46, and then the five-task review gate applies again.

## What the owner needs to do

**Before or early next week**

1. **Done on 8 November 2026:** the other repository was deleted instead of archived, after its git data was checked here and its installers were saved offline. Sessions should select only `miniumquasar/Aeterna-CRM`.
2. **S5.1: make a fresh HMRC sandbox secret and delete the old one** (07 §32, A8). The plan puts this before P8.20, which is in the first batch next week. The code doesn't need the secret, because every test uses fakes. But the old secret should not outlive the code that will read the new one. Keep the secret in a password manager, never in the repository, a document or a chat.

**HMRC registration (07 §32; the plan's Owner actions A1 to A8)**

- **A1:** one sandbox API call **before about 11 January 2027**, then at least every 6 months. HMRC deletes a sandbox application that makes no call for 6 months.
- **A2:** prune the sandbox subscriptions, keep Create Test User, subscribe Hello World, and register for Check a UK VAT number (about 2 weeks).
- **A3:** register the four fallback redirect addresses.
- **A4:** write to SDST with questions (a) to (j). The answer to (a) gates Stage 7.
- **A5:** choose the production application's name: the organisation's, not "Aeterna-CRM", and without "HMRC".
- **A6:** publish a product-specific privacy policy and terms on bitopi.co.uk.
- **A7:** name the responsible individual and have the registration evidence ready. *Left blank on purpose (owner, 23 Nov 2026): remind the owner before P8.92 and P8.91.*
- **A8:** keep the research bundle outside the repository.
- **A9:** count the deadline problems on a copy of the database (07 §23.4), delete the copy, and send the counts without names.

Real HMRC data can flow only after the sandbox credentials (S5.2, before P8.96) and HMRC's approval (Stage 6), and only for clients the practice's agent services account is authorised for. Until then, everything is built and tested against fakes and fixtures.

**GitHub billing (OD-18, deferred).** GitHub Actions jobs don't start ("recent account payments have failed or your spending limit needs to be increased"), so every check runs locally. P1.5 and P8.96 (the weekly sandbox run) wait for this.

**Decisions still open.** OD-54 is no longer open: the owner, a qualified person, signed off `docs/OD-54_SIGN-OFF.md` on 23 November 2026 (A17) with corrections to rows 12 and 14, which unblocked P7.27 and P7.46 to P7.52e and added P7.46b and P7.46c (the date HMRC's notice to file was served, FA 1998 Sch 18 para 14(1)(d)). A7 was decided the same day: the owner is the responsible individual for the HMRC production application. The owner decided OD-2 (a), OD-19 to OD-24, OD-28 (b), OD-56 and OD-115 to OD-119 on 22 November 2026, and OD-14 (b, copyable text) and OD-17 (b, verify the assistant's local program; P3.21a and P3.21b) on 23 November 2026. OD-1 (5.1.0), OD-10 (the folder kept, marked) and OD-11 (the OS key store) were decided on 11 November 2026, and OD-7 (password re-entry and manager or above for every reveal) on 12 November 2026, and OD-8 (services only), OD-12 (audit key in the OS key store, head anchored in backups), OD-13 (encrypt stored documents) and OD-15 (inline styles accepted) on 14 November 2026. On 24 November 2026 the owner said yes to block 9D now ("Yes, build 9D now.", OD-113), ahead of 9C and the cloud gate: its tasks are filed in `docs/06_Plan.md` Phase 9, block 9D (with P6.3 to P6.8 and P6.33 in 6A), P9.40d widens `CLAUDE.md`'s third exception to them, and the `networkFolders` switch stays off until P9.59's Installer pass with two PCs on A14's NAS (A14, A15).

## Loose ends

- **P1.40b:** the member-dialog screenshot was not taken before the stop. Smoke passed, but the member dialog is not in the smoke run. Run `xvfb-run -a node tests/renderer/clients/screenshots.mjs` against a build and look at `test-results/clients/night-member-dialog.png`.
- **P1.41**, the last task on `fix/value-rules`, is not on the HMRC path. It comes with the rest of Phase 1.
- **The old container:** it held a stash of an interrupted attempt at P7.7d. P7.7d was done again since (`bbc010f`), so the stash is obsolete and is not carried over. The build scripts that lived in the session's scratchpad are now in `tools/plan-runner/`.
