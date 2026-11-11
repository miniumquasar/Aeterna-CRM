# Handover: where the build stopped on 3 November 2026

The build stopped for the week on Tuesday 3 November 2026 and picks up again the week after. This file says where it stopped, which repository to use, what to do first, and what the owner has to do in the meantime. When the next session has read it and started the next batch, the rest of this file is history. The rules themselves stay in `CLAUDE.md` and `docs/06_Plan.md`.

## The stopping point

- **Branch:** `claude/aeterna-crm-build` in `miniumquasar/Aeterna-CRM` (then named `Aterna-CRM`), after the merge of `chore/week-handover`, the branch that added this file. Every feature branch is merged and nothing is half done.
- **Last check of the app's code:** pass 68 on `f503766`, the merge of `fix/value-rules`.
  - `npm run build` passes: typecheck, lint, the full `npm test` (1,913 of 1,913) and the `electron-vite` build.
  - `npm run smoke` passes.
- **Progress:** 91 of 731 plan tasks are done. The *shortest path to HMRC* (OD-65, row **H** of the stage table) is 52 of 214 done. By phase:

  | Phase | Done |
  |---|---|
  | 1. Foundation alignment | 30 of 76 |
  | 2. Core backend and IPC | 12 of 55 |
  | 3. Dumb UI integration | 26 of 221 |
  | 4. Edge cases and integration | 0 of 32 |
  | 5. Import corrections | 2 of 59 |
  | 6. Part B: data folder, Companies House watch, vault | 0 of 25 |
  | 7. Deadline corrections | 18 of 103 |
  | 8. HMRC | 3 of 160 |

- **Where batch 5 stopped:** it was stopped on purpose during P1.40b's last step, a screenshot. The task's code had already passed every gate, so it was committed, ticked and merged with its branch. There is no partial work anywhere.

### What this week built (1 to 3 November)

- **Decisions:** the owner decided OD-3 to OD-6, OD-9, OD-16, OD-21, OD-25 to OD-27, OD-29 to OD-45, OD-53, OD-55, OD-59, OD-60 and OD-63 to OD-67, and deferred OD-18. The plan and CLAUDE.md were changed to match. OD-64 and OD-65 put HMRC first.
- **HMRC and AML are now two screens** (P3.175 to P3.180a). The sidebar takes 16 entries with tighter spacing (OD-67).
- **Deadline corrections** (Phase 7, OD-29 and OD-55's set):
  - the planner's rules for the year in progress
  - historic periods
  - the confirmation statement's made-up date
  - the deadline health check and coverage, for managers and partners
- **Companies House facts source** (`src/main/integrations/companies-house/facts.ts`).
- **Every outbound call follows the PC's proxy** (OD-16).
- **The access matrix test** covers 279 channels.
- **Schema rule tests and generated row types** (P1.25 to P1.28, `schema.generated.ts`).
- **Indexes on foreign keys** (P1.33 to P1.36).
- **Value rules** (P1.37 to P1.40b): plan dates, tax years, and partners' capital that can't be below zero.
- **Passes 47 to 68** are in `docs/PASSES.md`.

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

## Starting next week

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
- **Checks:** every task runs the gates and puts the result in its note. A branch's checks are recorded once, as the *Full check* at its merge. From 10 November 2026 a task runs `npm run gate` (typecheck, lint and the tests related to what it changed), and the merge runs `npm run gate -- --full` (with the full `npm test` and the app build); both print one line for each check and only a failing check's failing lines (P1.16h, `docs/BUILDING.md`).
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
- **A7:** name the responsible individual and have the registration evidence ready.
- **A8:** keep the research bundle outside the repository.
- **A9:** count the deadline problems on a copy of the database (07 §23.4), delete the copy, and send the counts without names.

Real HMRC data can flow only after the sandbox credentials (S5.2, before P8.96) and HMRC's approval (Stage 6), and only for clients the practice's agent services account is authorised for. Until then, everything is built and tested against fakes and fixtures.

**GitHub billing (OD-18, deferred).** GitHub Actions jobs don't start ("recent account payments have failed or your spending limit needs to be increased"), so every check runs locally. P1.5 and P8.96 (the weekly sandbox run) wait for this.

**Decisions still open.** None of them blocks the path to HMRC. They are taken in the order of the plan's decision table when their stage comes: OD-1, OD-2, OD-7, OD-8, OD-10 to OD-15, OD-17, OD-19, OD-20, OD-22 to OD-24, OD-28, OD-54 and OD-56.

## Loose ends

- **P1.40b:** the member-dialog screenshot was not taken before the stop. Smoke passed, but the member dialog is not in the smoke run. Run `xvfb-run -a node tests/renderer/clients/screenshots.mjs` against a build and look at `test-results/clients/night-member-dialog.png`.
- **P1.41**, the last task on `fix/value-rules`, is not on the HMRC path. It comes with the rest of Phase 1.
- **The old container:** it held a stash of an interrupted attempt at P7.7d. P7.7d was done again since (`bbc010f`), so the stash is obsolete and is not carried over. The build scripts that lived in the session's scratchpad are now in `tools/plan-runner/`.
