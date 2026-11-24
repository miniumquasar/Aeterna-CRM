# CLAUDE.md - Engineering Constraints & Rules

## Core Workflow Constraints
- BEFORE executing or modifying any file, you MUST read the respective documents in `/docs/` to maintain absolute context sanity.
- You are strictly FORBIDDEN from writing new application features until Phase 1 and Phase 2 items in `/docs/06_Plan.md` are marked as fully completed. Three exceptions are built now, ahead of Phases 1 and 2, in the order `06_Plan.md` gives (OD-65); the owner decided the first two on 2 November 2026 and the third on 16 November 2026, and widened the third on 24 November 2026:
  - **HMRC and Companies House (OD-64):** the HMRC integration (Phase 8) and the Companies House watch (Phase 6B), with the tasks they depend on.
  - **The deadline corrections that fix today's behaviour (OD-29 (a), extended by OD-55 (a)):** they correct what the app does today, before any practice imports its workbook (OD-116 (a), decided by the owner on 22 November 2026), so they are corrections, not new features, and each cites GAP-19. OD-29's set (C6.1–C6.11 without C6.1a and C6.3b; C6.14–C6.14b; C6.17; the read-only health check C6.18, C6.18a and C6.18d; C6.19) is P7.1, P7.2, P7.3, P7.4, P7.4a, P7.5, P7.6, P7.7, P7.7a, P7.7b, P7.8, P7.8a, P7.9, P7.10, P7.10a, P7.11, P7.14, P7.14a, P7.14b, P7.17, P7.18, P7.18a, P7.18d and P7.19. OD-55's set (C15.1–C15.7 except C15.5c and C15.6b; C15.13) is P7.21, P7.22, P7.23, P7.23a, P7.23b, P7.23c, P7.24, P7.25, P7.25a, P7.25b, P7.26, P7.26a, P7.27 and P7.33. Every other Phase 7 task, P7.1a, P7.3b, P7.25c and P7.26b among them, waits for Phases 1 and 2 unless the first exception covers it as a task HMRC or the Companies House watch depends on. P7.3b (C6.3b) creates new recurring deadlines, so it joins this set only if the owner accepts it as a fix. A task split off a covered task under plan rule 2 (P7.29c), and the lettered partner of a one-unit pair (P7.28a), is covered with it.
  - **Several PCs and the closed database (OD-113, with OD-90 and OD-98), decided by the owner on 16 November 2026 and widened on 24 November 2026:** no practice uses the app yet, and buyers will keep its data in one of four ways (`07_Onboarding_Corrections.md` Part F), so blocks 9A, 9B and 9D of Phase 9 are built now. 9A is P9.1–P9.4, P9.6, P9.8, P9.8a, P9.8b, P9.9, P9.10, P6.9a–P6.9h and P9.40–P9.42 (P9.5, P9.7 and P9.7a are dropped, OD-104); 9B is P9.20–P9.32 with P9.25a, P9.26a and P9.29a. 9D, the network folder (way 2), is built under the owner's yes of 24 November 2026, ahead of 9C and the cloud gate, and stays behind the `networkFolders` switch until P9.59's Installer pass with two PCs on A14's NAS: it is P9.40d, P9.43–P9.47a, P9.48–P9.59 with P9.52a, and Phase 6's P6.3–P6.8 (with P6.3a–P6.3d, P6.6a and P6.7a) and P6.33. 9C, the cloud gate and 9E onward, and Phase 10's host, each wait for the owner's own yes, recorded under OD-113.
- Immediately after finishing any single code task, you MUST modify and update `/docs/06_Plan.md` with explicit progress checkboxes (`[x]`).

## Git & Task Management Rules
- Adopt a strict "One Feature = One Branch" workflow. Never make modifications directly on main development tracks unless instructed.
- Every git commit you generate must follow the Semantic Commits standard:
  - `feat(scope): ...` for new capabilities
  - `fix(scope): ...` for code corrections
  - `refactor(scope): ...` for architectural optimization without feature changes

## Code Quality & Architecture Limits
- **Strict File Limits (File Modification Sandbox)**: read as widely as you need, but modify a maximum of three (3) code files per task in `docs/06_Plan.md` to prevent accidental regression bugs. A prompt may take several tasks in a row, each committed, gated and ticked on its own (the owner, 2 November 2026, OD-64). A regenerated `schema.generated.ts` doesn't count towards the three (OD-60, 3 November 2026); it is written by a command and never edited by hand.
- **State Separation**: Do not write data fetching, business logic, or state management inside UI rendering components. UI components must remain visual-only ("dumb components").
- **Verification Gates**: Code is not considered "complete" until it successfully passes local type-checking, linting scripts, and build commands specified in the package manifests.

## Project-specific rules (carried over, still binding)

### Which documents to read
| Before touching | Read |
|---|---|
| Anything | `docs/01_PRD.md`, `docs/06_Plan.md`, `docs/GAP_ANALYSIS.md` |
| Phases 5–9 (import, issues, HMRC, Companies House, several PCs) | `docs/07_Onboarding_Corrections.md` |
| Screens, routes, dialogs, states | `docs/02_AppFlow.md`, `docs/03_UI_Spec.md` |
| Main process, IPC, build, security, integrations | `docs/04_TRD.md` |
| Tables, migrations, data access | `docs/05_Schema.md` |
| A domain's helpers and ownership | `docs/ARCHITECTURE.md`, `docs/BUILDING.md`, `docs/DOMAINS.md` (detailed references until folded into 01–06) |
| Picking the build up after a break | `docs/HANDOVER.md` (where it stopped, and how to run the next batch with `tools/plan-runner/`) |

### Verification gates, exactly
`npm run typecheck`, `npm run lint`, `npm test`, `npx electron-vite build`, and `npm run smoke` when a screen changed. `npm run build` runs the first four together. From 10 November 2026 (the owner's ruling), a task runs `npm run typecheck`, `npm run lint` and the tests related to the files it changed (and `npm run smoke` when a screen changed); the full `npm test` and `npx electron-vite build` run once per branch, in the *Full check* at its merge, and a branch does not merge until both pass.

### Passes
Every check, review or installer build is a pass and is recorded in `docs/PASSES.md` before moving on. Run one pass per state of the code. Until the app is built (the owner, 2 November 2026, OD-64), every task still runs the verification gates, but its result goes in the task's note, and a branch's checks are recorded once, as the *Full check* at its merge. Before starting a pass, run `git diff --stat <last-pass-commit> HEAD -- . ':!docs/PASSES.md'` with the last commit in that log. If it prints nothing, nothing has changed, so don't run the pass again; say so and point to the logged result. A merge whose diff is only `docs/**` and `*.md` takes no *Full check*; a merge that changes `CLAUDE.md` or `.cursorrules` does (`.cursorrules` is a code file under plan rule 2).

### Commits
Semantic commits as above; `docs(scope)`, `test(scope)`, `chore(scope)` and `ci(scope)` are used for changes that are not application code. Documentation files (`docs/**`, `*.md`) don't count towards the three-code-file limit.

### Schema changes only through migrations
Never change the database schema ad hoc: no `CREATE`, `ALTER` or `DROP` run by hand, from a script or a handler, and no edits to a released migration. Every schema change is a new migration file under `src/main/db/migrations/<range>/`, `{ id: 'NNNN_name', up(db) }` in the owning domain's number range (`src/main/db/migrate.ts`), described in `docs/05_Schema.md` and the import data dictionary (`src/shared/contracts/import-dictionary.ts`) in the same task, or in the lettered task that follows it at once on the same branch (OD-76, 10 November 2026): the two are one unit, ticked together, with the gates run on the pair's last commit; nothing else may come between them, and the branch does not merge with only the first done. `tests/main/migrate.test.ts`, `tests/main/schema.test.ts` and `tests/main/import/explorer.test.ts` must pass.

### Types follow the schema
Row types must match the migrated schema. Until P1.28 lands, a hand-written `…Row` interface is changed in the same task as the migration it describes. Once P1.28 lands, row types come from the generated `schema.generated.ts`: regenerate it after every migration, and never edit it by hand. A feature whose types don't compile, or whose generated file is stale, is not complete.

### Review & retrospective gate (clean slate)
Paused by the owner on 2 November 2026 until the app is built (OD-64), with the per-task reviews: then one clean-slate review covers everything since the last one (pass 46), and the gate applies again. After every five tasks ticked in `docs/06_Plan.md`, stop. Start a new, clean session for an alignment review: read `docs/01_PRD.md` to `docs/07_Onboarding_Corrections.md` and `docs/GAP_ANALYSIS.md`, compare them with the code written since the last review, and list every deviation, including minor ones. Record the review as a *Review* pass in `docs/PASSES.md`. File each deviation as a lettered task in `06_Plan.md`. Only then pick up the next task. The pass rule applies: if nothing has changed since the last pass, point to that pass and don't run the review again.

### Clean reversals
If a task goes wrong, discard it on its own branch with `git stash` or `git checkout -- .`, or delete the branch. Never undo it with a force-push to `main` or to the integration branch.

### Other agents
`.cursorrules` repeats these rules for Cursor. This file is the source of truth: when a rule changes, change it here first, then copy it there.

### Secrets and client data
The project uses one GitHub repository, `miniumquasar/Aeterna-CRM` (from 3 November 2026, named `Aterna-CRM` until 8 November 2026; `docs/HANDOVER.md` says why). It is private, but treat it as if public: never commit the master workbook, `database-key.json`, a licence signing key from `~/.aeterna-licensing`, its passphrase, a printed or saved recovery sheet or vault sheet (it prints the vault passphrase) or real client data. The one deliberate exception is the development signing key in `tools/licence-generator/dev/`, which only unpackaged builds trust.

### Licence signing key
The vendor's production key (id 0, public key `ROXwuGuMM11822uu5DUkAHPhJ5jqHUsM_NpiBmSwQ-8`) was made with `npm run licence -- init` on 27 October 2026. Only its public key is in the repository (`src/main/licence/public-keys.ts`). The sealed private key and its passphrase are kept offline by the owner and must never be committed or pushed.
