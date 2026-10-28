# 06 — Atomic Implementation Checklist

**Product:** AETERNA CRM · **Document date:** 28 Oct 2026 · **Code baseline:** branch `docs/onboarding-correction-area` (stacked on `chore/pre-commit-hook`); the last code commit is `037f1ed` · **Last recorded pass:** 22, on `037f1ed` (`docs/PASSES.md`) · **App version:** `1.0.0` (`package.json:4`)

> **How this document relates to the others.** This is the sixth and last of the numbered specification set named in `CLAUDE.md` (01 PRD, 02 AppFlow, 03 UI Spec, 04 TRD, 05 Schema, 06 Plan). It turns the gaps in `docs/GAP_ANALYSIS.md` (R-nn red list, D-nn drift) and the GAP markers in 01–05 (`GAP-nn`, `GAP-AF-nn`, `GAP-UI-nn`, `GAP-TRD-nn`, `GAP-SC-nn`) into ordered tasks. Until their content is folded into the numbered set, **`docs/ARCHITECTURE.md` (the build contract), `docs/BUILDING.md` (per-domain helpers) and `docs/DOMAINS.md` (the 15 domains and ownership) remain the detailed references.** Every task cites the gap it closes; nothing here is a new product feature.

---

## How to use this plan

1. **Read first.** Before any task, read the documents `CLAUDE.md` names for what you are touching (always `01_PRD.md`, this file and `GAP_ANALYSIS.md`; plus 02/03 for screens, 04 for main process, IPC, build and security, 05 for tables and data access).
2. **One task is one prompt.** A task changes **at most three code files**. For this plan a *code file* is any file outside `docs/**` that is not `*.md`: source, tests, fixtures, configuration, `package.json` and `package-lock.json` all count; a file moved with `git mv` and otherwise unchanged counts once. Where a task offers two file sets for the two answers to an owner decision, only the chosen set is changed. If a task turns out to need a fourth file, stop, split it into a new task with a letter suffix (`P2.14a`), add it here, and carry on.
3. **Dependencies are strict.** Start a task only when every id in *Depends on* is ticked and every owner decision (`OD-n`, table below) it names is recorded. No task depends on a later phase. **No new application feature may be started until every Phase 1 and Phase 2 task is ticked** (`CLAUDE.md`); feature ideas wait in the parked list at the end.
4. **Branches.** Branch from the integration branch `claude/aeterna-crm-build` (where every pass in `docs/PASSES.md` was recorded) unless the owner names another; never commit to `main` or the integration branch directly. Tasks that share a *Branch* value are one feature: do them in order on that branch and merge after the last one.
5. **Verify, then commit.** Run every command in *Verify*. Code is complete only when `npm run typecheck`, `npm run lint` and `npx electron-vite build` pass (`CLAUDE.md`), plus the named tests, and `npm run smoke` when a screen changed. Commit with the task's *Commit* line as the subject (semantic commits; add the session's attribution trailers).
6. **Tick immediately.** Straight after the commit, change the task's `[ ]` to `[x]`, append ` — <short sha>` to its title line, and update the progress table below. A task that an owner decision makes unnecessary is ticked with ` — closed by OD-n` and no commit.
7. **Passes.** Every check, review or installer build is a pass and is recorded in `docs/PASSES.md` before moving on. Before a pass, run `git diff --stat <last-pass-commit> HEAD -- . ':!docs/PASSES.md'` with the last commit in that log; if it prints nothing, do not run the pass again — point to the logged result. Run a *Full check* at each branch merge, and an *Installer* pass after any task marked "Installer pass" in *Verify*.
8. **Ratchets.** Several tasks add a test that holds a count at its current value (row interfaces, rendering files that call the API, duplicated messages, unclassified channels). A later task that lowers the count lowers the baseline in the same commit; nothing may raise it.
9. **Review gate.** After every five ticked tasks, run the clean-slate alignment review in `CLAUDE.md`. Record it as a *Review* pass, and add any deviation as a lettered task before you start the next task.
10. **Rolling tasks.** A few tasks produce a list that is only known when they run (for example P2.3). When such a task runs, add the follow-up rows here with letter suffixes, each within the three-file limit, before starting them.

### Status words used below

| Word | Meaning |
|---|---|
| **current** | What the code does today, with the file (and line) it is read from |
| **target** | What the task makes true; not in the code yet |
| **proposed** | A name or number this plan suggests (a new file, channel, event, migration id or budget). It does not exist in the code; the task fixes it and records it in the owning spec |

---

## Progress

| Phase | Scope | Progress |
|---|---|---|
| 1 | Foundation alignment: gates, CI, dependencies, secrets, schema, migrations, row types, indexes, data-access permissions | 3 of 58 done |
| 2 | Core backend and IPC: error mapping, records services in SQL, N+1 and in-memory work, one risk registry, contract logic into `src/shared/domain`, main-process security | 0 of 53 done |
| 3 | Dumb UI integration: presenter rule, states from 02_AppFlow, renderer rules moved to main or shared, design-system alignment, one chart kit, screen splits | 0 of 177 done |
| 4 | Edge cases and integration: hooks, coverage, untested channels, e2e business flows, accessibility scan, Windows CI and installer, bundle budget, release checklist | 0 of 32 done |
| 5 | Import corrections (after P2.53): held email addresses and orphan logins behind password re-entry, historic periods kept as history, leaving clients or sheets out of an import, the logins reachable any time, the data-issues workbench (`docs/07_Onboarding_Corrections.md`) | 0 of 55 done |
| **All** | | **3 of 375 done** |

---

## Corrections found while writing this plan

These change what some tasks do, so they are stated before the tasks. Each was settled by reading the code.

| Item | What the gap analysis says | What the code shows | Effect on the plan |
|---|---|---|---|
| R-09 (Registers tab spinner) | `RegistersTab.tsx` has no error branch (GAP_ANALYSIS since corrected) | `src/renderer/src/screens/clients/tabs/RegistersTab.tsx:59-72` returns `<ClientProblem … onRetry>` when `client.error ?? registers.error` is set, before the `Loading` at line 73 | **No task.** R-09 is not reproduced at this baseline. |
| R-13 (screens without renderer tests) | `screens/companies-house`, `reports`, `system` | Searching `tests/renderer` for each screen's component name finds no test for `RiskScreen`, `ForecastScreen`, `ReportsScreen`, `SecurityScreen`, `AssistantScreen`, `ClientCompaniesHouseTab`, `CompaniesHouseSection`, `AssistantSection` or `DesignGallery`; they are drawn only by `tests/renderer/slots.test.tsx` | Characterisation tests P3.4–P3.7 come before any split of those screens. |
| GAP-TRD-21 (CI failure at `b054534`) | "probably the certificate serial fixture" | `tests/main/comms/test-cert.ts:38-39` clears only the top bit of the first serial byte (`serial[0] &= 0x7f`). When that byte is `0x00` and the next is below `0x80`, `int()` (line 17) emits a non-minimal DER INTEGER, which strict DER parsers refuse | P1.2 fixes the fixture. |
| D-12 (untracked specs) | 01–04 untracked (GAP_ANALYSIS since corrected) | All five specs and the gap analysis are committed in `50457fa` | P1.1 only records the pass and this plan. |
| R-05 (Deadlines list) | `deadlines.ts:355` caps the *done* view at 20,000 rows | The *open* view (`deadlines.ts:337-338`) loads every open deadline with no cap and filters in JS | P2.18 and P2.19 cover both views. |
| R-15 (client fee) | Two sources | No code in `src/main` writes `clients.fee_pence` (only `0001_core.ts:197` defines it; `forecast.ts:192,250` reads it), so the fallback can only ever see `NULL` on databases made by this build | P2.31 is low risk whichever way OD-8 goes. |

---

## Owner decisions needed

A task naming `OD-n` cannot start until the owner's choice is recorded in the document shown. Each row cites the gap that asks for the decision.

| Id | Decision | Options | Record in | Gap | Blocks |
|---|---|---|---|---|---|
| OD-1 | Version line | (a) this build continues the earlier build's line (`5.0.0` on GitHub `main`) at 5.1.0 or later; (b) 1.0.0 stays as a new product line | `01_PRD.md` §1.3 | R-04 | P1.23, P1.24 |
| OD-2 | What a presenter (`*View.tsx`) may hold | (a) strict: no hooks except visual ones (`useId`, focus, `useReducedMotion`); (b) ephemeral UI state (open/closed, hover, which tab) may stay as `useState` | `03_UI_Spec.md` §7.1 | GAP_ANALYSIS §2.1 | P3.1 onward |
| OD-3 | Forecast, Reports and Security for staff | (a) manager-only: handlers refuse staff; (b) open to staff with their own-client scope: routes lowered to `staff` | `01_PRD.md` §3.2 | GAP-05, GAP-AF-08 | P1.51, P3.18 |
| OD-4 | Import for managers | (a) managers may choose and preview: route `minRole` → `manager`; (b) partner-only: main refuses managers | `01_PRD.md` §3.2 | GAP-08, R-18, D-07 | P1.52 |
| OD-5 | Who owns the licence and the vault | (a) partners and managers (code as is; fix the words); (b) partners only (fix the handlers) | `01_PRD.md` §3.2; `docs/ADMIN-GUIDE.md` | GAP-02 | P1.53 |
| OD-6 | Settings that stay open while read-only | (a) flag email, Companies House, assistant, billing numbering, practice identifiers and vault set-up `allowWhenReadOnly`; (b) change the policy text to list exactly what stays open | `01_PRD.md` §6.3 | GAP-11 | P1.54, P1.55 |
| OD-7 | Revealing sealed values | Per value (NI number `clients.reveal`, AML ID number `aml.reveal`, authorisation code `references.revealAuthorisationCode`): recent re-authentication yes/no; manager or above yes/no | `01_PRD.md` §3.2; `05_Schema.md` §7 | GAP-SC-13 | P1.56–P1.58 |
| OD-8 | Source of a client's fee | (a) services only (`client_services.fee_pence`), the fallback goes; (b) add a fee to `ClientInput` | `05_Schema.md` §6.1.1 | R-15, GAP-07 | P2.31 |
| OD-9 | Schema value rules | `client_members.capital_pence` may be negative or not; whether instants (`*_at`) get a shape check; whether orphan `ch_company_state` rows are kept on purpose or cleaned up | `05_Schema.md` §3.2, §6.1.6 | GAP-SC-05, -06, -07 | P1.40, P1.41 |
| OD-10 | `recovered-from-claude-chat/` | Keep in the tree, or remove (283 tracked files: removal needs a one-off exception to the three-file rule, which only the owner can grant) | `04_TRD.md` §4.1 | D-13 | P1.18 |
| OD-11 | Database key custody | Wrap `database-key.json` with the OS key store (Electron `safeStorage`: DPAPI on Windows), recovery sheet as fallback; or accept Windows account protection | `04_TRD.md` §9.3 | GAP-SC-11, PRD GAP-14, GAP-TRD-16 | P1.20, P2.46 |
| OD-12 | Audit chain key and anchor | Where the MAC key lives (not derivable from the database file) and where the chain head is anchored outside the file | `05_Schema.md` §9 | GAP-SC-10, GAP-TRD-15 | P2.46, P2.47 |
| OD-13 | Stored documents at rest | Encrypt with a key derived from the database key, or record that OS account protection is enough | `05_Schema.md` §8 | GAP-SC-15 | P2.48, P2.49 |
| OD-14 | Support phone on About | Allow `tel:` in the external-link allow-list, or show the number as copyable text | `02_AppFlow.md` §11.23 | GAP-AF-09 | P3.21 |
| OD-15 | CSP `style-src 'unsafe-inline'` | Remove (needs every inline style moved), or record as an accepted risk | `04_TRD.md` §9.8 | GAP-TRD-11 | P2.45 |
| OD-16 | Outbound proxy | Every outbound call follows the OS proxy, or none does | `04_TRD.md` §10.6 | GAP-TRD-13 | P2.8 |
| OD-17 | Ollama loopback endpoint | Accept an unauthenticated loopback responder in the threat model, or verify it | `04_TRD.md` §10.4 | GAP-TRD-19 | P2.50 |
| OD-18 | GitHub Actions billing | Restore it (5 of the latest 6 runs failed in 4-5 s, before any step; GAP-TRD-21) | `04_TRD.md` §12.6 | GAP-TRD-21 | P1.5 |
| OD-19 | Who opens Import corrections | (a) partners only; (b) managers too (follows OD-4) — recommended (a), (b) if OD-4 chooses (a) | `07_Onboarding_Corrections.md` §11 | GAP-15 | P5.16, P5.24 |
| OD-20 | Retention for held email addresses | A number of days from the import, then automatic deletion; recommended 90, no per-row extension | `07_Onboarding_Corrections.md` §11 | GAP-15 | P5.1, P5.20 |
| OD-21 | Historic periods | (a) import as `not_needed` with a reason; (b) a `historic` flag on `deadlines` — recommended; (c) a separate table | `07_Onboarding_Corrections.md` §11 | GAP-15, KL-19 | P5.2 |
| OD-22 | Omission unit | Per client and per optional sheet — recommended; or per row | `07_Onboarding_Corrections.md` §11 | GAP-15 | P5.6 |
| OD-23 | Reveal rule for held values | Recent password re-entry yes/no; partner-only yes/no — recommended yes to both, aligned with OD-7 | `07_Onboarding_Corrections.md` §11; `01_PRD.md` §3.2 | GAP-15, GAP-SC-13 | P5.16, P5.17 |
| OD-24 | Workbook passwords | (a) loaded from the workbook whenever it is chosen — recommended; (b) sealed into a holding store at import time | `07_Onboarding_Corrections.md` §11 | GAP-15 | P5.29 |

---

## Phase 1 — Foundation alignment

Gates and CI first (nothing else can be called complete without them), then dependencies, repository hygiene, secrets, schema and migrations, row types, indexes, and data-access permissions (the Row-Level Security equivalent: SQLite has none, so `src/main/access/policy.ts` — `requireRole`, `assertClientAccess`, `clientScopeSql`, `requirePartnerToDelete` — called from handlers behind `src/main/ipc/registry.ts`).

### 1A. Gates and CI

- [x] P1.1 Record the gap analysis as pass 20 and adopt this plan
  - Done: committed with this plan on `docs/spec-driven-baseline` (28 Oct 2026)
  - Why: GAP_ANALYSIS §4 (last paragraph); `CLAUDE.md` "Passes" and "Core Workflow Constraints"
  - Files: `docs/PASSES.md`, `docs/06_Plan.md` (documentation only; no code files)
  - Depends on: —
  - Acceptance: `docs/PASSES.md` has row 20 (kind *Review*, commit `8a01ebf`, scope "gap analysis against production standards and the new rules", result "see docs/GAP_ANALYSIS.md"); "Last pass" line updated; this file committed.
  - Verify: `git diff --stat 17f12eb HEAD -- . ':!docs/PASSES.md'` lists only `CLAUDE.md` and `docs/*.md`, so no code pass is due; `git diff --name-only HEAD` shows only `docs/**`
  - Branch: `docs/spec-driven-baseline`
  - Commit: `docs(plan): add the implementation checklist and record the gap analysis as pass 20`

- [x] P1.2 Make the SMTP test certificate's serial a valid DER integer — 85f3998
  - Why: GAP-TRD-21 (CI red since `b054534`, 3 SMTP tests); correction above
  - Files: `tests/main/comms/test-cert.ts`, `tests/main/comms/test-cert.test.ts` (new)
  - Depends on: P1.1
  - Acceptance: the first serial byte is always in `0x01`–`0x7f`; the new test builds 2,000 certificates and each parses with `new X509Certificate(cert)` (`node:crypto`); `tests/main/comms/email.test.ts` passes.
  - Verify: `npm test -- tests/main/comms`, `npm run typecheck`, `npm run lint`
  - Branch: `test/smtp-cert-serial`
  - Commit: `test(comms): keep the test certificate's serial a minimal DER integer`

- [x] P1.3 Add a pre-commit hook that runs a secret scan, typecheck and lint — 037f1ed
  - Why: R-01; GAP-TRD-20; `CLAUDE.md` "Verification Gates" and "Secrets and client data"
  - Files: `.githooks/pre-commit` (new), `scripts/secret-scan.mjs` (new), `package.json` (`prepare`: `git config core.hooksPath .githooks`; `precommit`: scan, `npm run typecheck`, `npm run lint`)
  - Depends on: P1.1
  - Acceptance: `scripts/secret-scan.mjs` (default: staged files; `--all`: tracked files) refuses a file named `database-key.json` (`src/main/app/paths.ts:28`), any path under `.aeterna-licensing`, any JSON whose `format` is `aeterna-licence-signing-key` (`tools/licence-generator/vault.ts:14`) or that holds `privateKeyPkcs8` (`tools/licence-generator/commands.ts:313`) except `tools/licence-generator/dev/development-signing-key.json`, any `*.xlsx`/`*.xlsm` (the master workbook), and any file containing the recovery sheet heading from `src/main/security/recovery-sheet.ts:97`; it exits non-zero with the path and the reason. `node scripts/secret-scan.mjs --all` passes on the current tree. A commit with a staged `database-key.json` is refused. No new dependency. A format check (`npm run format:check`) joins the hook in the same commit as the Prettier item (*Outside this plan's sequence*), not before.
  - Verify: `node scripts/secret-scan.mjs --all`, `npm run typecheck`, `npm run lint`
  - Branch: `chore/pre-commit-hook`
  - Commit: `chore(repo): add a pre-commit hook for the secret scan, typecheck and lint`

- [ ] P1.4 Run CI on every branch, scan for secrets and build in the checks job
  - Why: R-01; GAP-TRD-21 (`push` runs only on `main` and tags, `.github/workflows/build.yml`); `CLAUDE.md` "One Feature = One Branch"
  - Files: `.github/workflows/build.yml`
  - Depends on: P1.2, P1.3
  - Acceptance: `push` triggers on every branch; the `checks` job runs `node scripts/secret-scan.mjs --all`, `npm run typecheck`, `npm run lint`, `npm test`, then `npx electron-vite build`; the `windows` and `mac` conditions are unchanged.
  - Verify: `npm run typecheck`, `npm run lint`, `npx electron-vite build` locally; the workflow run on the pushed branch reaches the build step
  - Branch: `ci/checks-on-every-branch`
  - Commit: `ci(build): run the checks on every branch and add the secret scan and build`

- [ ] P1.5 Get one green CI run and record it
  - Why: R-01; GAP-TRD-21; PRD GAP-12
  - Files: `docs/PASSES.md` (documentation only)
  - Depends on: P1.4, OD-18
  - Acceptance: a `Build` run on the integration branch after P1.4's merge finishes green; `docs/PASSES.md` gets a *Full check* row naming the run id and commit.
  - Verify: `gh run list --workflow Build --limit 5` shows the run `completed success`; `git diff --stat <last-pass-commit> HEAD -- . ':!docs/PASSES.md'` before recording
  - Branch: `ci/checks-on-every-branch`
  - Commit: `docs(passes): record the first green CI run`

### 1B. Dependencies and toolchain

- [ ] P1.6 Upgrade Electron to a patched 41.x and regenerate the lockfile
  - Why: R-02; GAP-TRD-01 (high); GAP-TRD-05 (lockfile root lists 7 renderer libraries as `dependencies`)
  - Files: `package.json`, `package-lock.json`
  - Depends on: P1.4
  - Acceptance: `electron` pinned exactly to 41.10.7 (npm's proposed fix as measured by `npm audit` on 28 Oct 2026, `04_TRD.md` §2.7; not re-run for this plan, so re-check when the task starts) or a later 41.x patch; `npm audit --omit=dev` shows no high or critical Electron advisory at the pinned version, or each one left (some ranges reach into the 42 line, `04_TRD.md` §2.7) is assessed there and a major-upgrade task is added here; the lockfile root's `dependencies`/`devDependencies` match `package.json`; `npm ci` succeeds; fuses re-verified.
  - Verify: `npm ci`, `npm run build`, `npm run smoke`; Installer pass (`npm run dist:win:linux`, which checks the fuses and the database module's architecture)
  - Branch: `fix/electron-41-patch`
  - Commit: `fix(deps): upgrade Electron to a patched 41.x and regenerate the lockfile`

- [ ] P1.7 Upgrade nodemailer to a fixed release
  - Why: GAP-TRD-02 (address-parser advisories below 10.1.4)
  - Files: `package.json`, `package-lock.json`
  - Depends on: P1.6
  - Acceptance: `nodemailer` pinned to 10.2.1 (npm's proposed fix) or a later 10.x; `npm audit --omit=dev` lists no nodemailer advisory; email tests pass.
  - Verify: `npm ci`, `npm test -- tests/main/comms`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `fix/nodemailer-advisories`
  - Commit: `fix(deps): upgrade nodemailer past the address-parser advisories`

- [ ] P1.8 Record whether exceljs's uuid advisory is reachable
  - Why: GAP-TRD-02 (`exceljs` 4.4.0 through `uuid` 8.3.2; npm offers only a downgrade)
  - Files: `docs/04_TRD.md` §2.7 (documentation only)
  - Depends on: P1.1
  - Acceptance: §2.7 names whether any `uuid` call path is reachable from workbook import (`src/main/import/adapters/master-workbook.ts`) or export, and the decision (accept with reason, or replace); `GAP-TRD-02` updated.
  - Verify: `git diff --name-only` shows only `docs/**`
  - Branch: `docs/exceljs-uuid`
  - Commit: `docs(trd): record the exceljs uuid exposure and decision`

- [ ] P1.9 Upgrade vite within 7.x
  - Why: GAP-TRD-03 (`vite` 7.3.6; npm's proposed fix 7.3.7)
  - Files: `package.json`, `package-lock.json`
  - Depends on: P1.6
  - Acceptance: `vite` pinned to 7.3.7 or a later 7.x; `npm audit` lists no vite advisory; renderer build unchanged in output file set.
  - Verify: `npm ci`, `npm run build`, `npm run smoke`
  - Branch: `chore/dev-toolchain-advisories`
  - Commit: `chore(deps): upgrade vite past its advisories`

- [ ] P1.10 Upgrade vitest past the tinypool advisory
  - Why: GAP-TRD-03 (critical `tinypool` advisory; fix is vitest 5, semver-major)
  - Files: `package.json`, `package-lock.json`, `vitest.config.ts`
  - Depends on: P1.9
  - Acceptance: `npm audit` lists no vitest/tinypool advisory; the test count is not lower than before the upgrade (1,491 at pass 18); `scripts/electron-node.mjs` still runs the suite under Electron's Node; config changes only where vitest 5 requires them.
  - Verify: `npm ci`, `npm test`, `npm run typecheck`, `npm run lint`
  - Branch: `chore/dev-toolchain-advisories`
  - Commit: `chore(deps): upgrade vitest past the tinypool advisory`

- [ ] P1.11 Declare the true Node minimum
  - Why: GAP-TRD-06 (`engines` `>=22` looser than `@electron/rebuild` 22.12.0 and `jsdom` 22.22.2; no `.nvmrc`)
  - Files: `package.json` (`engines.node`), `.nvmrc` (new), `.github/workflows/build.yml` (`node-version-file: .nvmrc`)
  - Depends on: P1.10
  - Acceptance: `engines.node` is `>=22.22.2`; `.nvmrc` names a 22.x release at or above it; CI reads it; `04_TRD.md` §2.6 records how jsdom's range relates to Electron's Node 24.14.1 (pinned, or an accepted exception).
  - Verify: `npm ci`, `npm run build`
  - Branch: `chore/node-minimum`
  - Commit: `chore(repo): declare the true Node minimum and pin it for CI`

- [ ] P1.12 Add the dependency audit gate and pin actions by commit SHA
  - Why: GAP-TRD-04; GAP-TRD-21 (actions pinned by tag)
  - Files: `.github/workflows/build.yml`
  - Depends on: P1.7, P1.10
  - Acceptance: `checks` runs `npm audit --omit=dev --audit-level=high` and fails on a high or critical shipped advisory (if P1.6 left an assessed exception, the level is `critical` until that is cleared, recorded in `04_TRD.md` §2.7); every `uses:` is a full commit SHA with the version as a comment.
  - Verify: `npm audit --omit=dev --audit-level=high` exits 0 locally; the pushed run passes the step
  - Branch: `ci/audit-gate`
  - Commit: `ci(build): add an audit gate for shipped dependencies and pin actions by SHA`

- [ ] P1.13 Add Dependabot for npm and GitHub Actions
  - Why: GAP-TRD-04 (no update bot; `.github/` holds only `workflows/build.yml`)
  - Files: `.github/dependabot.yml` (new)
  - Depends on: P1.12
  - Acceptance: weekly update PRs for `npm` and `github-actions`; Electron majors grouped separately from patches.
  - Verify: GitHub shows the configuration as valid (Insights → Dependency graph → Dependabot)
  - Branch: `ci/audit-gate`
  - Commit: `ci(deps): add Dependabot for npm and GitHub Actions`

- [ ] P1.14 Run the smoke test in CI under xvfb
  - Why: R-01; GAP-TRD-23 (smoke not in CI)
  - Files: `.github/workflows/build.yml`
  - Depends on: P1.4
  - Acceptance: after the build step, `checks` runs `npm run smoke` (which uses `xvfb-run` with no display, `scripts/smoke.mjs:21-24`); `test-results/smoke/` is uploaded when the step fails.
  - Verify: the pushed run passes the smoke step
  - Branch: `ci/smoke-in-ci`
  - Commit: `ci(build): run the smoke test under xvfb`

- [ ] P1.15 Add CodeQL analysis
  - Why: GAP-TRD-21 (no CodeQL or secret scanning)
  - Files: `.github/workflows/codeql.yml` (new)
  - Depends on: P1.12
  - Acceptance: CodeQL for JavaScript/TypeScript runs on pull requests and weekly. The repositories are private (`CLAUDE.md`), so if the account has no code-scanning entitlement the task is ticked "closed: not available" with that fact recorded in `04_TRD.md` §12.
  - Verify: the workflow run completes, or the entitlement message is recorded
  - Branch: `ci/codeql`
  - Commit: `ci(security): add CodeQL analysis`

### 1C. Repository hygiene and documentation

- [ ] P1.16 Correct the documentation drift
  - Why: D-12; GAP-TRD-27 (document part); GAP-UI-13
  - Files: `README.md` (line 28 "This repository is public"), `docs/ARCHITECTURE.md` (line 10 cites `recovered-from-claude-chat/RELEASE_PLAN.md` as a source of product decisions; line 194 host list vs `src/main/app/external-links.ts`; line 233 omits `1150_analytics`; line 296 lists a `preferences` store that does not exist; Lite blur) — documentation only
  - Depends on: P1.1
  - Acceptance: each cited line matches the code; ARCHITECTURE.md points to 01–06 as the specification.
  - Verify: `git diff --name-only` shows only `*.md`
  - Branch: `docs/drift-fixes`
  - Commit: `docs(repo): correct the README and architecture drift`

- [ ] P1.17 Correct the trusted-keys comment
  - Why: GAP-TRD-27 (`src/main/licence/public-keys.ts:10-14` says no key is configured; key id 0 has been trusted since `17f12eb`)
  - Files: `src/main/licence/public-keys.ts`
  - Depends on: P1.1
  - Acceptance: the comment describes key id 0 and rotation; no code change; the trusted-keys test passes.
  - Verify: `npm test -- tests/main/licence`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `docs/drift-fixes`
  - Commit: `fix(licence): correct the trusted-keys comment now that key id 0 ships`

- [ ] P1.18 Act on the decision about `recovered-from-claude-chat/`
  - Why: D-13 (283 tracked files, 3.6 MB, including a 174 kB chat transcript)
  - Files: if removed: the folder (one-off exception to the three-file rule, granted by the owner in OD-10), `eslint.config.mjs` (the ban on importing it), `docs/ARCHITECTURE.md`; if kept: `docs/04_TRD.md` §4.1 only
  - Depends on: OD-10, P1.16
  - Acceptance: removed — `git ls-files recovered-from-claude-chat | wc -l` prints 0, lint passes, no document cites the folder as a source; kept — §4.1 states why and that nothing may import it (already enforced by lint, G-12).
  - Verify: `npm run lint`, `npm run typecheck`, `npx electron-vite build`
  - Branch: `chore/recovered-folder`
  - Commit: `chore(repo): remove the recovered chat folder from the tree` (or `docs(trd): record why the recovered folder stays`)

- [ ] P1.19 Ignore `AETERNA_DATA_DIR` in installed copies
  - Why: GAP-TRD-17 (`src/main/app/paths.ts:34` honours it whether packaged or not; `src/main/index.ts:57`)
  - Files: `src/main/app/paths.ts`, `src/main/index.ts`, `tests/main/app.test.ts`
  - Depends on: P1.1
  - Acceptance: with `app.isPackaged` true, the variable is ignored and a warning is logged; unpackaged runs (tests, smoke) behave as today; `tests/main/licence/boot.test.ts` passes unchanged.
  - Verify: `npm test -- tests/main/app.test.ts tests/main/licence`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `fix/data-dir-override`
  - Commit: `fix(app): ignore AETERNA_DATA_DIR in installed copies`

### 1D. Secrets handling

- [ ] P1.20 Wrap the database key with the OS key store
  - Why: GAP-SC-11 (high); PRD GAP-14; GAP-TRD-16 — the key sits in plain JSON beside the database (`src/main/db/key-file.ts:3`)
  - Files: `src/main/db/key-file.ts`, `src/main/startup/database.ts`, `tests/main/key-file.test.ts`
  - Depends on: OD-11, P1.6
  - Acceptance: protect/unprotect are injected (Electron `safeStorage` in the app, a fake in tests); a plain key file opens and is rewritten wrapped on first start, atomically; a wrapped file that cannot be unwrapped (another account or PC) sends start-up to the existing unlock window (`#/unlock`, `02_AppFlow.md` §3.2) where the recovery sheet still works; the plain key is never written again; backups unchanged (the key is never in a backup, `paths.ts:7`). If OD-11 accepts the current custody, tick "closed by OD-11".
  - Verify: `npm test -- tests/main/key-file.test.ts tests/main/startup-database.test.ts tests/main/backup`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`; Installer pass
  - Branch: `fix/key-store-wrap`
  - Commit: `fix(db): wrap the database key with the OS key store`

### 1E. Migrations and upgrade safety

- [ ] P1.21 Say which migrations were applied when a later one fails
  - Why: R-03 (`src/main/db/migrate.ts:97-102` says "nothing was changed" even when earlier pending migrations in the run committed)
  - Files: `src/main/db/migrate.ts`, `tests/main/migrate.test.ts`
  - Depends on: P1.1
  - Acceptance: when one or more pending migrations committed before the failure, the message names them and the failed step; when none did, it keeps "nothing was changed"; a new export `pendingMigrations(db, migrations)` (proposed) returns the ids `migrate()` would apply.
  - Verify: `npm test -- tests/main/migrate.test.ts`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `fix/upgrade-safety`
  - Commit: `fix(db): name the steps already applied when a migration fails`

- [ ] P1.22 Copy the database before applying pending migrations
  - Why: R-03 (`src/main/index.ts:116` runs `migrate()` on the live file with no copy first)
  - Files: `src/main/index.ts` (start-up step 3), `src/main/startup/database.ts`, `tests/main/startup-database.test.ts`
  - Depends on: P1.21
  - Acceptance: with nothing pending, no copy is made; with migrations pending, `snapshotDatabase()` (`src/main/backup/database-copy.ts:92`) writes a dated pre-upgrade copy in the data folder before the first migration, the copy opens with the key (`opensWithKey`, `:52`) and still has the old `schema_migrations`; if the copy fails, start-up stops with a plain message and no migration runs; the step line names the copy. Retention (proposed: keep the three newest) is recorded in `04_TRD.md` §7.
  - Verify: `npm test -- tests/main/startup-database.test.ts tests/main/migrate.test.ts`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `fix/upgrade-safety`
  - Commit: `fix(db): copy the database before applying pending migrations`

- [ ] P1.23 Set the version line and correct What's new
  - Why: R-04; PRD GAP-04 ("five colour themes", `src/renderer/src/screens/about/guides.ts:135`; eight ship)
  - Files: `package.json` (`version`), `src/renderer/src/screens/about/guides.ts`
  - Depends on: OD-1
  - Acceptance: `version` follows OD-1; `WHATS_NEW` has an entry for it at the top and says eight colour themes; any test that pins `1.0.0` is found with `grep -rn "1\.0\.0" tests` first — if one must change, it moves this task to three files.
  - Verify: `npm test -- tests/renderer/release`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `fix/version-line`
  - Commit: `fix(release): set the version line and correct the theme count in What's new`

- [ ] P1.24 Give backups from the earlier build an honest message
  - Why: R-04 (`src/main/backup/file.ts:24,154-156`: "before version 1.0" for a build that is 5.0.0)
  - Files: `src/main/backup/file.ts`, `tests/main/backup/engine.test.ts`; `docs/USER-GUIDE.md` (the supported route: import the master workbook)
  - Depends on: P1.23
  - Acceptance: an `AETBAK02` file is refused with a message that names the earlier build without a wrong version and points to the workbook import; the test asserts the message.
  - Verify: `npm test -- tests/main/backup`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `fix/version-line`
  - Commit: `fix(backup): explain earlier-build backups without a wrong version`

- [ ] P1.25 Write the email-template seed into migration 0801
  - Why: GAP-SC-02 (`0801_comms.ts` seeds from `DEFAULT_TEMPLATES` in `@shared/contracts/comms`, so editing that constant changes a fresh install's migration)
  - Files: `src/main/db/migrations/0800_comms/0801_comms.ts`, `tests/main/schema.test.ts`
  - Depends on: P1.1
  - Acceptance: 0801 holds a literal copy of the templates equal to `DEFAULT_TEMPLATES` at this commit and imports nothing from `src/shared`; a fresh database's `email_templates` rows are identical before and after (the test compares them field by field). This is the one sanctioned edit to a released migration: its output does not change. Recorded in `05_Schema.md` §4.3 rule 7.
  - Verify: `npm test -- tests/main/schema.test.ts tests/main/comms`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `test/schema-rules`
  - Commit: `refactor(comms): write the template seed into migration 0801`

- [ ] P1.26 Test that the migration rules hold
  - Why: GAP-SC-08 (never edit a released migration; reference lower-numbered domains only — conventions with no test)
  - Files: `tests/main/migration-rules.test.ts` (new), `tests/fixtures/released-migrations.json` (new)
  - Depends on: P1.25
  - Acceptance: every foreign key in a freshly migrated database points at a table created by the same or an earlier migration; each released migration file's SHA-256 matches the fixture, so editing one fails CI; `05_Schema.md` §4.3 says to add a checksum when a release ships.
  - Verify: `npm test -- tests/main/migration-rules.test.ts`, `npm run typecheck`, `npm run lint`
  - Branch: `test/schema-rules`
  - Commit: `test(db): enforce the released-migration and lower-domain rules`

- [ ] P1.27 Test that CHECK lists agree with the TypeScript unions
  - Why: GAP-SC-02 (module-private lists, e.g. `CLIENT_TYPES` in `0001_core.ts:16`, `DEADLINE_KINDS` in `0501_compliance.ts:22`)
  - Files: `tests/main/schema-enums.test.ts` (new)
  - Depends on: P1.25
  - Acceptance: for each `CHECK (c IN (…))` in the migrated schema, the list equals the exported array in `src/shared`; a mismatch found is fixed by a new migration task added here before this one is ticked.
  - Verify: `npm test -- tests/main/schema-enums.test.ts`, `npm run typecheck`, `npm run lint`
  - Branch: `test/schema-rules`
  - Commit: `test(db): check that enum CHECK lists match the shared unions`

### 1F. Generated schema description and row types

- [ ] P1.28 Generate the schema description and row types from a migrated database
  - Why: GAP-SC-01 (no generated row types; about 60 hand-written `…Row` interfaces cast with `as`); D-10
  - Files: `src/main/db/schema-describe.ts` (new), `src/main/db/schema.generated.ts` (new, generated), `tests/main/schema-generated.test.ts` (new)
  - Depends on: P1.26
  - Acceptance: `schema.generated.ts` lists every table's columns (name, SQLite type, NOT NULL, default, primary key), foreign keys and indexes, and exports one `<Table>Row` interface per table plus a `Tables` map; output is deterministic; the test migrates a fresh database, regenerates and fails with "run UPDATE_SCHEMA=1 npm test -- tests/main/schema-generated.test.ts" when the checked-in file is stale (that variable makes it rewrite the file).
  - Verify: `npm test -- tests/main/schema-generated.test.ts`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `chore/schema-types`
  - Commit: `chore(db): generate the schema description and row types from the migrations`

- [ ] P1.29 Hold hand-written row interfaces at today's count
  - Why: GAP-SC-01
  - Files: `tests/main/row-types-ratchet.test.ts` (new)
  - Depends on: P1.28
  - Acceptance: counts `interface \w+(Db)?Row` under `src/main` (baseline: **60 in 41 files**, measured with `grep -rhoE "interface \w+(Db)?Row\b" src/main | wc -l`) and fails if it rises, listing the files.
  - Verify: `npm test -- tests/main/row-types-ratchet.test.ts`, `npm run lint`
  - Branch: `chore/schema-types`
  - Commit: `test(db): hold hand-written row interfaces at their current count`

- [ ] P1.30 Derive the work list services' row types from the generated schema
  - Why: GAP-SC-01; these files are rewritten for SQL paging in P2.14–P2.17
  - Files: `src/main/records/work/wip.ts`, `src/main/records/work/tasks.ts`, `src/main/records/work/receipts.ts`
  - Depends on: P1.29
  - Acceptance: each file's `…DbRow` is built from `Pick<…Row, …>` plus its joined columns; ratchet baseline lowered by 3; work tests pass unchanged.
  - Verify: `npm test -- tests/main/work tests/main/row-types-ratchet.test.ts`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `chore/schema-types`
  - Commit: `refactor(work): derive list row types from the generated schema`

- [ ] P1.31 Derive the invoice and deadline row types from the generated schema
  - Why: GAP-SC-01; rewritten in P2.16, P2.18, P2.19
  - Files: `src/main/records/work/invoices.ts`, `src/main/records/compliance/deadlines.ts`
  - Depends on: P1.30
  - Acceptance: as P1.30; baseline lowered by 3 (two in `invoices.ts`, one in `deadlines.ts`).
  - Verify: `npm test -- tests/main/work tests/main/compliance tests/main/row-types-ratchet.test.ts`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `chore/schema-types`
  - Commit: `refactor(work): derive invoice and deadline row types from the generated schema`

- [ ] P1.32 Test that 05_Schema matches the generated schema
  - Why: D-10 (three descriptions of tables: `src/shared/contracts/import-dictionary.ts`, ARCHITECTURE.md's core-table list, `05_Schema.md`)
  - Files: `tests/docs/schema-doc.test.ts` (new); `docs/ARCHITECTURE.md` (replace the core-table list with a pointer to 05)
  - Depends on: P1.28
  - Acceptance: every table and column in `schema.generated.ts` appears in `docs/05_Schema.md` §6 and no other table is described there; the import dictionary keeps its own completeness test (`tests/main/import/explorer.test.ts:14`).
  - Verify: `npm test -- tests/docs`, `npm run lint`
  - Branch: `chore/schema-types`
  - Commit: `test(docs): keep the schema reference in step with the migrations`

### 1G. Indexes and value rules

- [ ] P1.33 Index `notifications.client_id` (insights migration 1102)
  - Why: R-11; GAP-SC-03 (scanned on every client delete, CASCADE; `src/main/records/clients/clients.ts:617`). `notifications` is a core table (`0001_core.ts:320`) already given indexes by insights' `1101_notification_seen`, so the change goes in insights' range (`05_Schema.md` §4.3 rule 8)
  - Files: `src/main/db/migrations/1100_insights/1102_notification_client.ts` (new, proposed id), `src/main/db/migrations/1100_insights/index.ts`, `tests/main/schema.test.ts`
  - Depends on: P1.28
  - Acceptance: `EXPLAIN QUERY PLAN SELECT id FROM notifications WHERE client_id = ?` uses the new index; `schema.generated.ts` regenerated.
  - Verify: `npm test -- tests/main/schema.test.ts tests/main/migrate.test.ts tests/main/schema-generated.test.ts`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `fix/fk-indexes`
  - Commit: `fix(insights): index notifications by client`

- [ ] P1.34 Index `assistant_conversations.client_id` (integrations migration 1203)
  - Why: R-11; GAP-SC-03 (SET NULL on every client delete; table from `1202_assistant.ts`)
  - Files: `src/main/db/migrations/1200_integrations/1203_conversation_client.ts` (new, proposed id), `src/main/db/migrations/1200_integrations/index.ts`, `tests/main/schema.test.ts`
  - Depends on: P1.33
  - Acceptance: as P1.33 for `assistant_conversations`.
  - Verify: as P1.33
  - Branch: `fix/fk-indexes`
  - Commit: `fix(integrations): index assistant conversations by client`

- [ ] P1.35 Index `payroll_schemes.payroll_contact_id` (clients migration 0411)
  - Why: R-11 (scanned on every contact delete; table from `0410_client_registers.ts`)
  - Files: `src/main/db/migrations/0400_clients/0411_payroll_contact_index.ts` (new, proposed id), `src/main/db/migrations/0400_clients/index.ts`, `tests/main/schema.test.ts`
  - Depends on: P1.34
  - Acceptance: as P1.33 for `payroll_schemes`.
  - Verify: as P1.33
  - Branch: `fix/fk-indexes`
  - Commit: `fix(clients): index PAYE schemes by payroll contact`

- [ ] P1.36 Test that every foreign key has a leading index or a recorded reason
  - Why: GAP-SC-04
  - Files: `tests/main/schema-fk-index.test.ts` (new)
  - Depends on: P1.35
  - Acceptance: lists foreign keys with no index whose first column they are; each must appear in an allow-list with a reason (74 entries once P1.33–P1.35 have landed: the 70 unindexed foreign keys to `users` — 68 `*_by` columns plus `invites.accepted_user_id` and `recovery_sheets.user_id` — "person removal only"; `import_links.first_batch_id`/`last_batch_id`, `credential_secrets.key_version`, `agent_authorisations.code_key_version`: "small table or bulk path", per GAP-SC-03); a new unlisted one fails.
  - Verify: `npm test -- tests/main/schema-fk-index.test.ts`, `npm run lint`
  - Branch: `fix/fk-indexes`
  - Commit: `test(db): require an index or a reason for every foreign key`

- [ ] P1.37 Refuse an invalid import plan date on new writes (import migration 1002)
  - Why: GAP-SC-06 (`import_batches.plan_date` is a civil date by comment with no `dateCheck`)
  - Files: `src/main/db/migrations/1000_import/1002_plan_date_check.ts` (new, proposed id), `src/main/db/migrations/1000_import/index.ts`, `tests/main/schema.test.ts`
  - Depends on: P1.36
  - Acceptance: `BEFORE INSERT` and `BEFORE UPDATE OF plan_date` triggers apply the same rule as `dateCheck()` (`src/main/db/sql.ts:7`) and raise on failure; existing rows are untouched (no table rebuild, so no user data is at risk); the migration log line reports how many existing rows would fail.
  - Verify: `npm test -- tests/main/schema.test.ts tests/main/import`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `fix/value-rules`
  - Commit: `fix(import): refuse an invalid plan date on new writes`

- [ ] P1.38 Refuse tax years whose second part does not follow the first (clients migration 0412)
  - Why: GAP-SC-06 (tax years check shape only; `2026-99` passes)
  - Files: `src/main/db/migrations/0400_clients/0412_tax_year_rule.ts` (new, proposed id), `src/main/db/migrations/0400_clients/index.ts`, `tests/main/schema.test.ts`
  - Depends on: P1.37
  - Acceptance: triggers on every column built with the local `TAX_YEAR()` helper in `0410_client_registers.ts` refuse a value whose last two digits are not the first year plus one (mod 100); existing rows untouched and counted in the log line.
  - Verify: `npm test -- tests/main/schema.test.ts tests/main/clients`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `fix/value-rules`
  - Commit: `fix(clients): refuse tax years that do not run on`

- [ ] P1.39 Refuse tax years whose second part does not follow the first (compliance migration 0502)
  - Why: GAP-SC-06
  - Files: `src/main/db/migrations/0500_compliance/0502_tax_year_rule.ts` (new, proposed id), `src/main/db/migrations/0500_compliance/index.ts`, `tests/main/schema.test.ts`
  - Depends on: P1.38
  - Acceptance: as P1.38 for the `TAX_YEAR()` columns in `0501_compliance.ts`.
  - Verify: `npm test -- tests/main/schema.test.ts tests/main/compliance`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `fix/value-rules`
  - Commit: `fix(compliance): refuse tax years that do not run on`

- [ ] P1.40 Apply the sign rule for partners' capital (clients migration 0413)
  - Why: GAP-SC-07 (`client_members.capital_pence` has no sign CHECK)
  - Files: `src/main/db/migrations/0400_clients/0413_capital_sign.ts` (new, proposed id), `src/main/db/migrations/0400_clients/index.ts`, `tests/main/schema.test.ts`
  - Depends on: OD-9, P1.39
  - Acceptance: if OD-9 says non-negative, triggers refuse a negative value on new writes and the log counts existing ones; if negative is allowed, tick "closed by OD-9" with the rule recorded in `05_Schema.md` §6.2.2.
  - Verify: `npm test -- tests/main/schema.test.ts tests/main/clients`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `fix/value-rules`
  - Commit: `fix(clients): refuse negative capital on new writes`

- [ ] P1.41 Record the remaining schema value decisions
  - Why: GAP-SC-05 (orphan `ch_company_state` rows), GAP-SC-06 (instants have no shape CHECK)
  - Files: `docs/05_Schema.md` §3.2, §6.1.6, §10 (documentation only)
  - Depends on: OD-9
  - Acceptance: both decisions recorded with reasons; if OD-9 chooses to enforce instant shapes, one task per domain range is added here (P1.41a…) before this is ticked.
  - Verify: `git diff --name-only` shows only `docs/**`
  - Branch: `docs/schema-decisions`
  - Commit: `docs(schema): record the instant-shape and Companies House orphan decisions`

### 1H. Data-access permissions (the RLS equivalent)

- [ ] P1.42 Classify every channel for client access
  - Why: GAP-SC-09 (no test walks every channel as partner, manager and staff)
  - Files: `tests/helpers/access.ts` (new), `tests/main/access-matrix.test.ts` (new)
  - Depends on: P1.1
  - Acceptance: the test enumerates `CHANNELS` (all 278) and fails on any channel not classified as *public*, *no client data* or *client-scoped*; client-scoped channels without a fixture are held in a pending list that may only shrink (ratchet).
  - Verify: `npm test -- tests/main/access-matrix.test.ts`, `npm run typecheck`, `npm run lint`
  - Branch: `test/access-matrix`
  - Commit: `test(access): classify every channel for client access`

- [ ] P1.43 Prove client scoping for the clients channels
  - Why: GAP-SC-09
  - Files: `tests/main/access/clients.test.ts` (new), `tests/main/access-matrix.test.ts`
  - Depends on: P1.42
  - Acceptance: for each client-scoped `clients.*` channel, a staff user not assigned to the seeded client gets `forbidden` or `not_found` (single record) or rows without that client (lists); the assigned staff user and a manager succeed; pending list shrinks. A real leak found stops the task and becomes a `fix(access)` task here.
  - Verify: `npm test -- tests/main/access tests/main/access-matrix.test.ts`, `npm run typecheck`, `npm run lint`
  - Branch: `test/access-matrix`
  - Commit: `test(access): prove client scoping for the clients channels`

- [ ] P1.44 Prove client scoping for the compliance and AML channels
  - Why: GAP-SC-09
  - Files: `tests/main/access/compliance-aml.test.ts` (new), `tests/main/access-matrix.test.ts`
  - Depends on: P1.43
  - Acceptance: as P1.43 for `deadlines.*`, `hmrc.*`, `onboarding.*`, `aml.*`, `issues.*` and `audit.*` client-scoped channels (names as in `src/shared/contracts/compliance.ts` and `aml.ts`).
  - Verify: as P1.43
  - Branch: `test/access-matrix`
  - Commit: `test(access): prove client scoping for compliance and AML`

- [ ] P1.45 Prove client scoping for the work and billing channels
  - Why: GAP-SC-09
  - Files: `tests/main/access/work.test.ts` (new), `tests/main/access-matrix.test.ts`
  - Depends on: P1.44
  - Acceptance: as P1.43 for the client-scoped channels in `src/shared/contracts/work.ts`.
  - Verify: as P1.43
  - Branch: `test/access-matrix`
  - Commit: `test(access): prove client scoping for work and billing`

- [ ] P1.46 Prove client scoping for the comms and references channels
  - Why: GAP-SC-09
  - Files: `tests/main/access/comms-references.test.ts` (new), `tests/main/access-matrix.test.ts`
  - Depends on: P1.45
  - Acceptance: as P1.43 for `src/shared/contracts/comms.ts` and `references.ts`, including reveals.
  - Verify: as P1.43
  - Branch: `test/access-matrix`
  - Commit: `test(access): prove client scoping for comms and references`

- [ ] P1.47 Prove client scoping for the remaining channels and empty the pending list
  - Why: GAP-SC-09
  - Files: `tests/main/access/other.test.ts` (new), `tests/main/access-matrix.test.ts`
  - Depends on: P1.46
  - Acceptance: as P1.43 for insights, analytics, integrations and import; the pending list is empty and the test now fails on any unclassified or unfixtured client-scoped channel.
  - Verify: as P1.43
  - Branch: `test/access-matrix`
  - Commit: `test(access): prove client scoping for every remaining channel`

- [ ] P1.48 Re-check client access when an assistant conversation is carried on
  - Why: R-10 (`src/main/integrations/assistant/chat.ts:169-172` puts a stored conversation's client into the prompt without `assertClientAccess`; the check at line 151 covers only a `clientId` in the request)
  - Files: `src/main/integrations/assistant/chat.ts`, `tests/main/integrations/assistant.test.ts`
  - Depends on: P1.47
  - Acceptance: a staff member who has lost the client carries on their own conversation and the prompt passed to `deps.generate` holds no client line (chosen over refusing, so the person's own conversation still works; R-10 allows either); a person who still has access gets the line as today.
  - Verify: `npm test -- tests/main/integrations`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `fix/assistant-client-access`
  - Commit: `fix(integrations): re-check client access when a conversation is carried on`

- [ ] P1.49 Refuse an audience notification that carries a client
  - Why: GAP-SC-14 (notifications are scoped by recipient and audience, not client; `src/main/access/notify.ts`)
  - Files: `src/main/access/notify.ts`, `tests/main/issues-notify.test.ts`
  - Depends on: P1.47
  - Acceptance: `notify()` with the `everyone` audience and a `clientId` throws a programming error (logged as `internal`); `managers` and `partners` audiences with a client still work; current callers unchanged.
  - Verify: `npm test -- tests/main/issues-notify.test.ts tests/main/insights`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `fix/notify-client-scope`
  - Commit: `fix(access): refuse a staff-wide notification that names a client`

- [ ] P1.50 Hold the access policy's own tests to every rule
  - Why: G-03 (`tests/main/policy.test.ts` has 3 tests for the 5 functions `policy.ts` exports); GAP-SC-09
  - Files: `tests/main/policy.test.ts`
  - Depends on: P1.47
  - Acceptance: each of `requireRole`, `requirePartnerToDelete`, `seesAllClients`, `assertClientAccess`, `clientScopeSql` has a test per role and the alias-pattern refusal (`policy.ts:66`) is tested.
  - Verify: `npm test -- tests/main/policy.test.ts`, `npm run lint`
  - Branch: `test/access-matrix`
  - Commit: `test(access): cover every rule in the access policy`

- [ ] P1.51 Make Forecast, Reports and Security agree between main and the routes
  - Why: GAP-05 (routes `minRole: 'manager'`, `src/renderer/src/navigation/routes.ts:115,116,118`; handlers serve staff a scoped view, `forecast.ts:99`, `practice-report.ts:37`, `security.ts:220`)
  - Files: OD-3 (a): `src/main/ipc/analytics.ts` (`requireRole(actor, 'manager')` on `forecast.get`, `reports.practice`, `reports.exportPdf`, `security.overview`, `security.signIns`), `tests/main/analytics/security.test.ts`; OD-3 (b): `src/renderer/src/navigation/routes.ts`, `tests/renderer/router.test.ts`
  - Depends on: OD-3, P1.47
  - Acceptance: one rule in both places; a test pins it (staff refused in main, or staff routed and served their own scope); `01_PRD.md` §3.2 updated.
  - Verify: `npm test -- tests/main/analytics tests/renderer/router.test.ts tests/main/access-matrix.test.ts`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `fix/role-rules`
  - Commit: `fix(analytics): make the Forecast, Reports and Security role rule one rule`

- [ ] P1.52 Make the Import role rule one rule
  - Why: GAP-08; R-18; D-07 (route `partner`, `routes.ts:127`; main lets a manager choose and preview, `src/main/import/service.ts:81,96`)
  - Files: OD-4 (a): `src/renderer/src/navigation/routes.ts`, `tests/renderer/router.test.ts`; OD-4 (b): `src/main/import/service.ts`, `tests/main/import/ipc.test.ts`
  - Depends on: OD-4, P1.51
  - Acceptance: as P1.51 for Import.
  - Verify: `npm test -- tests/main/import tests/renderer/router.test.ts`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `fix/role-rules`
  - Commit: `fix(import): make the Import role rule one rule`

- [ ] P1.53 Make the licence and vault role rule one rule
  - Why: GAP-02 (`ROLE_DESCRIPTIONS.partner`, `src/shared/contracts/auth.ts:474-475`, and `docs/ADMIN-GUIDE.md` §1, §4 say partner; code lets managers enter keys and use the vault)
  - Files: OD-5 (a): `src/shared/contracts/auth.ts`, `tests/main/licence/handlers.test.ts`, `docs/ADMIN-GUIDE.md`; OD-5 (b): `src/main/ipc/licence.ts`, `src/main/ipc/references.ts`, `tests/main/licence/handlers.test.ts`
  - Depends on: OD-5, P1.52
  - Acceptance: code, `ROLE_DESCRIPTIONS`, the admin guide and `01_PRD.md` §3.2 say the same; a test pins the rule.
  - Verify: `npm test -- tests/main/licence tests/main/references tests/shared/auth`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `fix/role-rules`
  - Commit: `fix(licence): make the licence and vault role rule one rule`

- [ ] P1.54 Align the read-only flags with the licence policy (comms, integrations, work)
  - Why: GAP-11 (policy says settings stay open; email, Companies House, assistant and billing numbering settings are refused)
  - Files: OD-6 (a): `src/shared/contracts/comms.ts`, `src/shared/contracts/integrations.ts`, `src/shared/contracts/work.ts` (`allowWhenReadOnly` on the settings channels); OD-6 (b): `src/shared/contracts/licence.ts` (header), `tools/licence-generator/README.md`, `docs/ADMIN-GUIDE.md` §5
  - Depends on: OD-6, P1.53
  - Acceptance: (a) each named settings write succeeds while read-only and every other write in those files is still refused, pinned by the list test in P1.55; (b) the policy text lists exactly what stays open.
  - Verify: `npm test -- tests/main/registry.test.ts tests/main/licence tests/contract.test.ts`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `fix/read-only-policy`
  - Commit: `fix(licence): keep the settings the policy names open while read-only`

- [ ] P1.55 Align the read-only flags with the licence policy (references) and pin the list
  - Why: GAP-11 (practice identifiers and vault set-up)
  - Files: OD-6 (a): `src/shared/contracts/references.ts`, `tests/main/licence/handlers.test.ts`; OD-6 (b): `tests/main/licence/handlers.test.ts` only
  - Depends on: P1.54
  - Acceptance: a test lists every channel with `allowWhenReadOnly` and compares it with the policy list in `01_PRD.md` §6.3.
  - Verify: `npm test -- tests/main/licence tests/main/references`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `fix/read-only-policy`
  - Commit: `fix(references): align read-only flags with the policy and pin the list`

- [ ] P1.56 Apply the reveal rule to NI numbers
  - Why: GAP-SC-13 (`clients.reveal`, `src/main/ipc/clients.ts:75`, needs client access only)
  - Files: `src/main/ipc/clients.ts`, `tests/main/clients/clients.test.ts`
  - Depends on: OD-7, P1.47
  - Acceptance: per OD-7, `requireRecentReauth(ctx, 'show the NI number')` (`src/main/auth/reauth.ts:71`) and/or `requireRole`; the refusal is `forbidden` with field `reauth` (`REAUTH_REQUIRED_FIELD`, `src/shared/contracts/auth.ts:469`), which the renderer recognises at `src/renderer/src/components/session/reauth.ts:66`; if the reveal's screen does not yet route that refusal to the password prompt, the screen change is added as P1.56a; the reveal is still audited.
  - Verify: `npm test -- tests/main/clients`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `fix/reveal-rules`
  - Commit: `fix(clients): ask for the password again before showing an NI number`

- [ ] P1.57 Apply the reveal rule to AML ID numbers
  - Why: GAP-SC-13 (`aml.reveal`, `src/main/ipc/aml.ts:59`)
  - Files: `src/main/ipc/aml.ts`, `tests/main/aml/checks.test.ts`
  - Depends on: P1.56
  - Acceptance: as P1.56.
  - Verify: `npm test -- tests/main/aml`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `fix/reveal-rules`
  - Commit: `fix(aml): ask for the password again before showing an ID number`

- [ ] P1.58 Apply the reveal rule to authorisation codes
  - Why: GAP-SC-13 (`references.revealAuthorisationCode`, `src/main/ipc/references.ts:92`)
  - Files: `src/main/ipc/references.ts`, `tests/main/references/authorisations.test.ts`
  - Depends on: P1.57
  - Acceptance: as P1.56; `01_PRD.md` §3.2 and `05_Schema.md` §7 record the final rule for all three values.
  - Verify: `npm test -- tests/main/references`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `fix/reveal-rules`
  - Commit: `fix(references): ask for the password again before showing an authorisation code`

---

## Phase 2 — Core backend and IPC

Main-process services and handlers, error mapping, SQL instead of in-memory lists, one risk registry, contract logic moved into `src/shared/domain`, and the main-process security items. No screen is restructured here; where a renderer file changes it is only to consume a backend change (P2.21, P2.51).

### 2A. Error handling and the IPC boundary

- [ ] P2.1 Raise a data issue when an audited write adds no audit entry
  - Why: GAP-SC-12 (the registry only logs a warning, `src/main/ipc/registry.ts:107-115`; handlers are not wrapped in a transaction there, so the write cannot be rolled back after the fact)
  - Files: `src/main/ipc/registry.ts`, `tests/main/registry.test.ts`
  - Depends on: Phase 1 complete
  - Acceptance: without `onUnauditedWrite` (production), the registry logs an error and calls `raiseIssue()` (`src/main/access/issues.ts:41`) with source `audit` and a dedupe key per channel (proposed: `unaudited_write:<channel>`), so it shows on Data issues and Security; the call still returns its result; tests keep their hook.
  - Verify: `npm test -- tests/main/registry.test.ts tests/main/aml/issues.test.ts`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `fix/unaudited-writes`
  - Commit: `fix(ipc): raise a data issue when a write skips the audit log`

- [ ] P2.2 Prove that no channel answers malformed input with `internal`
  - Why: GAP-TRD-09 (validation by hand per handler, no runtime schema)
  - Files: `tests/main/malformed-input.test.ts` (new)
  - Depends on: Phase 1 complete
  - Acceptance: through `createTestIpc` (`tests/helpers/ipc.ts`) as a partner, every channel is called with `undefined`, `null`, `{}`, `[]`, `'x'`, `1` and an object whose known fields have the wrong type; each result is `ok` or a `UserFacingError` code, never `internal`, and nothing throws; channels that fail today are listed in an exceptions set that may only shrink.
  - Verify: `npm test -- tests/main/malformed-input.test.ts`, `npm run typecheck`, `npm run lint`
  - Branch: `test/malformed-input`
  - Commit: `test(ipc): call every channel with malformed input`

- [ ] P2.3 Empty the malformed-input exceptions list
  - Why: GAP-TRD-09
  - Files: rolling — the handler or service files the list from P2.2 names, at most three per row; add P2.3a, P2.3b… here when P2.2 lands
  - Depends on: P2.2
  - Acceptance: the exceptions set is empty; each fix uses `src/main/ipc/input.ts` helpers so the refusal is `invalid` with a field.
  - Verify: `npm test -- tests/main/malformed-input.test.ts` plus the domain's tests, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `fix/malformed-input-<domain>`
  - Commit: `fix(<domain>): refuse malformed input with a plain message`

- [ ] P2.4 Accept renderer errors as crash reports
  - Why: GAP-AF-02 (renderer errors go to `console.error` only; nothing reaches `logs/` or `crash-reports/`)
  - Files: `src/shared/contracts/system.ts`, `src/main/ipc/system.ts`, `tests/main/backup/startup-and-system.test.ts`
  - Depends on: Phase 1 complete
  - Acceptance: a new write channel (proposed `system.reportRendererError`, flags `auth: 'public'`, `audited: false`, `allowWhenReadOnly`) takes `{ kind, message, stack?, route? }`, truncates to a fixed size (proposed 8 KB), never accepts client data fields, rate-limits per window (proposed 20 a minute), and saves through `writeCrashReport('page', …)` (`src/main/system/crash-reports.ts:46`); `tests/contract.test.ts` still finds a handler for every channel.
  - Verify: `npm test -- tests/main/backup tests/contract.test.ts`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `fix/renderer-error-reports`
  - Commit: `fix(system): save renderer errors as crash reports`

- [ ] P2.5 Log and report a page that stops responding
  - Why: GAP-AF-12 (no `unresponsive` handler in `src/main/app/window.ts`)
  - Files: `src/main/app/window.ts`, `tests/main/app.test.ts`
  - Depends on: Phase 1 complete
  - Acceptance: on `unresponsive` the main process logs and writes a crash report; if still unresponsive after a delay (proposed 10 s) it offers Wait / Reload; on `responsive` it logs.
  - Verify: `npm test -- tests/main/app.test.ts`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `fix/unresponsive-page`
  - Commit: `fix(app): log and offer a reload when the page stops responding`

- [ ] P2.6 Time out outbound email calls
  - Why: GAP-TRD-14 (no timeout on Microsoft token, Graph and Resend calls)
  - Files: `src/main/email/microsoft.ts`, `src/main/email/transports.ts`, `tests/main/comms/email.test.ts`
  - Depends on: Phase 1 complete
  - Acceptance: each `net.fetch` carries a 30 s `AbortSignal` (`04_TRD.md` §14); a timed-out call becomes a plain `unavailable` message.
  - Verify: `npm test -- tests/main/comms`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `fix/egress-timeouts`
  - Commit: `fix(comms): time out Microsoft and Resend calls after 30 seconds`

- [ ] P2.7 Keep one register of outbound destinations, with a test
  - Why: GAP-TRD-13 (no single egress register or test)
  - Files: `src/main/app/egress.ts` (new), `tests/main/egress.test.ts` (new)
  - Depends on: P2.6
  - Acceptance: the register lists every destination in `04_TRD.md` §10.1; the test searches `src/main` for `net.fetch`, `https.request`, `fetch(` and host literals and fails on any not in the register.
  - Verify: `npm test -- tests/main/egress.test.ts`, `npm run typecheck`, `npm run lint`
  - Branch: `fix/egress-timeouts`
  - Commit: `test(app): keep one register of outbound destinations`

- [ ] P2.8 Make proxy handling one rule
  - Why: GAP-TRD-13 (Companies House over Node `https` and SMTP ignore the OS proxy; Graph and Resend over `net.fetch` follow it)
  - Files: `src/main/integrations/companies-house/http.ts`, `src/main/email/transports.ts`, `tests/main/integrations/client.test.ts`
  - Depends on: OD-16, P2.7
  - Acceptance: every destination follows the OD-16 rule; `04_TRD.md` §10.6 records it.
  - Verify: `npm test -- tests/main/integrations tests/main/comms`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `fix/egress-timeouts`
  - Commit: `fix(integrations): apply one proxy rule to every outbound call`

- [ ] P2.9 Hash passwords off the main thread on the sign-in path
  - Why: GAP-TRD-10 (synchronous scrypt, about 100 ms per sign-in, blocks IPC)
  - Files: `src/main/auth/passwords.ts` (add async `hashPasswordAsync`/`verifyPasswordAsync`, proposed names), `src/main/auth/service.ts`, `tests/main/auth/sign-in.test.ts`
  - Depends on: Phase 1 complete
  - Acceptance: sign-in and re-authentication use the async variants (`crypto.scrypt`); hashes stay compatible; lockout and decoy timing (`decoyHash`) unchanged.
  - Verify: `npm test -- tests/main/auth tests/main/auth.test.ts`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `refactor/async-scrypt`
  - Commit: `refactor(auth): hash passwords asynchronously on the sign-in path`

- [ ] P2.10 Hash passwords asynchronously everywhere else
  - Why: GAP-TRD-10
  - Files: `src/main/auth/account.ts`, `src/main/auth/people.ts`, `src/main/auth/invites.ts`
  - Depends on: P2.9
  - Acceptance: no caller outside `passwords.ts` uses the synchronous functions; tests in `tests/main/auth` pass unchanged.
  - Verify: `npm test -- tests/main/auth`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `refactor/async-scrypt`
  - Commit: `refactor(auth): hash passwords asynchronously for accounts, people and invites`

- [ ] P2.11 Remove the synchronous password functions
  - Why: GAP-TRD-10
  - Files: `src/main/auth/passwords.ts`, `tests/main/auth.test.ts`
  - Depends on: P2.10
  - Acceptance: `hashPassword`/`verifyPassword` (`passwords.ts:36,43`) are gone or private; `grep -rn "scryptSync" src/main/auth` prints nothing.
  - Verify: `npm test -- tests/main/auth tests/main/auth.test.ts`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `refactor/async-scrypt`
  - Commit: `refactor(auth): drop the synchronous password functions`

- [ ] P2.12 Derive the vault key off the main thread
  - Why: GAP-TRD-10 (vault unlock about 0.5 s of synchronous scrypt, `src/main/references/vault.ts`)
  - Files: `src/main/references/vault.ts`, `tests/main/references/vault-passphrase.test.ts`
  - Depends on: Phase 1 complete
  - Acceptance: unlock and passphrase change use async scrypt; stored parameters and keys unchanged; vault tests pass.
  - Verify: `npm test -- tests/main/references`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `refactor/async-scrypt`
  - Commit: `refactor(references): derive the vault key asynchronously`

### 2B. Records services: lists in SQL

- [ ] P2.13 Give the database the work lists' search rule as a SQL function
  - Why: R-05, D-09 (search is `words()` then "every query word is a substring", `src/main/records/work/common.ts:72-79`, repeated in `deadlines.ts:290-296`)
  - Files: `src/main/db/connection.ts` (register a deterministic function, proposed `aeterna_words(text)`, with `db.function`), `src/main/db/sql.ts` (proposed `wordsMatchSql(expr, query)`), `tests/main/connection.test.ts`
  - Depends on: Phase 1 complete
  - Acceptance: `aeterna_words(x)` equals `words(x)` for a table of cases (accents, punctuation, empty, `NULL`); `wordsMatchSql` builds one `instr(aeterna_words(…), ?) > 0` per query word joined with `AND`, so SQL and JS agree exactly.
  - Verify: `npm test -- tests/main/connection.test.ts`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `refactor/lists-in-sql`
  - Commit: `refactor(db): give SQL the same word search the lists use`

- [ ] P2.14 Search, count and page work-in-progress in SQL
  - Why: R-05 (`src/main/records/work/wip.ts:120-121`: `LIMIT 20000` then JS filter and slice)
  - Files: `src/main/records/work/wip.ts`, `tests/main/work/wip.test.ts`
  - Depends on: P2.13
  - Acceptance: filtering, search, totals (`count(*)` and sums) and `LIMIT`/`OFFSET` in SQL; labels searched in JS today (service label) are produced in SQL (`CASE` or a join); with 20,050 matching rows the total is 20,050 and page 2 is correct; existing tests unchanged; no `LIMIT 20000` in the file.
  - Verify: `npm test -- tests/main/work`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `refactor/lists-in-sql`
  - Commit: `refactor(work): search and page work in progress in SQL`

- [ ] P2.15 Search, count and page tasks in SQL
  - Why: R-05 (`tasks.ts:226-227`)
  - Files: `src/main/records/work/tasks.ts`, `tests/main/work/tasks.test.ts`
  - Depends on: P2.14
  - Acceptance: as P2.14, including the assignee filter (`matchesAssignee`, `tasks.ts:152`) and facets as `GROUP BY` queries.
  - Verify: `npm test -- tests/main/work`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `refactor/lists-in-sql`
  - Commit: `refactor(work): search and page tasks in SQL`

- [ ] P2.16 Search, count and page invoices in SQL
  - Why: R-05 (`invoices.ts:268-271`)
  - Files: `src/main/records/work/invoices.ts`, `tests/main/work/invoices.test.ts`
  - Depends on: P2.15
  - Acceptance: as P2.14.
  - Verify: `npm test -- tests/main/work`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `refactor/lists-in-sql`
  - Commit: `refactor(work): search and page invoices in SQL`

- [ ] P2.17 Search, count and page receipts in SQL
  - Why: R-05 (`receipts.ts:101-102`)
  - Files: `src/main/records/work/receipts.ts`, `tests/main/work/invoices.test.ts` (holds the `receipts.list` tests)
  - Depends on: P2.16
  - Acceptance: as P2.14.
  - Verify: `npm test -- tests/main/work`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `refactor/lists-in-sql`
  - Commit: `refactor(work): search and page receipts in SQL`

- [ ] P2.18 Search, count and page done deadlines in SQL
  - Why: R-05 (`deadlines.ts:355`, done view capped at 20,000)
  - Files: `src/main/records/compliance/deadlines.ts`, `tests/main/compliance/deadlines.test.ts`
  - Depends on: P2.17
  - Acceptance: as P2.14 for `view: 'done'`, with trading names and kind labels searchable in SQL.
  - Verify: `npm test -- tests/main/compliance`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `refactor/lists-in-sql`
  - Commit: `refactor(compliance): search and page done deadlines in SQL`

- [ ] P2.19 Search, count and page open deadlines in SQL
  - Why: R-05; correction above (`deadlines.ts:337-338` loads every open deadline)
  - Files: `src/main/records/compliance/deadlines.ts`, `tests/main/compliance/deadlines.test.ts`
  - Depends on: P2.18
  - Acceptance: due-window facets computed with `date()` arithmetic against today in Europe/London (`todayInLondon(now)`, passed as a parameter) in SQL; results identical to the JS version for every existing test; no unbounded load of open rows.
  - Verify: `npm test -- tests/main/compliance tests/shared/compliance`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `refactor/lists-in-sql`
  - Commit: `refactor(compliance): search and page open deadlines in SQL`

- [ ] P2.20 Bill every unbilled entry for a client in main
  - Why: R-05 (Bill client asks for at most 2,000 entries, `WipScreen.tsx:74` with `MAX_WORK_LIMIT = 2000`, `src/shared/contracts/work.ts:135`, and bills them without checking the total)
  - Files: `src/shared/contracts/work.ts` (`BillWipInput`, `:318`, gains `allUnbilled?: true`, proposed), `src/main/records/work/invoices.ts` (`billWip`, `:624`), `tests/main/work/wip.test.ts`
  - Depends on: P2.14
  - Acceptance: `wip.bill` with `{ clientId, allUnbilled: true }` selects every unbilled, billable entry for that client in one transaction; with 2,500 entries the draft holds all 2,500; one audit entry as today.
  - Verify: `npm test -- tests/main/work tests/contract.test.ts`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `fix/bill-client-all`
  - Commit: `fix(work): bill every unbilled entry for a client in one step`

- [ ] P2.21 Use it from Bill client
  - Why: R-05
  - Files: `src/renderer/src/screens/work/WipScreen.tsx`, `tests/renderer/work/screens.test.tsx`
  - Depends on: P2.20
  - Acceptance: `billClient` sends `{ clientId, allUnbilled: true }` and no longer reads `wip.list` with `limit: 2000`; "Nothing unbilled" still shows when the result says so.
  - Verify: `npm test -- tests/renderer/work`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `fix/bill-client-all`
  - Commit: `fix(work): let Bill client bill everything unbilled`

- [ ] P2.22 Work out an invoice's credited total in main
  - Why: R-07 (`src/renderer/src/screens/work/InvoiceDialog.tsx:82` sums credit notes in the renderer)
  - Files: `src/shared/contracts/work.ts` (`InvoiceDetail.creditedPence`), `src/main/records/work/invoices.ts`, `tests/main/work/invoices.test.ts`
  - Depends on: P2.16
  - Acceptance: `creditedPence` excludes cancelled and draft credit notes, as the dialog does today; tested with a mix.
  - Verify: `npm test -- tests/main/work`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `refactor/rules-in-main`
  - Commit: `refactor(work): work out an invoice's credited total in main`

- [ ] P2.23 Share the invoice validator between main and the renderer
  - Why: R-07 (`InvoiceEditor.tsx:99-118` repeats `invoices.ts:410,480`)
  - Files: `src/shared/domain/invoices.ts` (new; `validateInvoiceInput()` returning `{ field, message }[]`, proposed), `src/main/records/work/invoices.ts`, `tests/shared/work/invoices.test.ts` (new)
  - Depends on: P2.22
  - Acceptance: main uses the shared validator; every message is byte-identical to today's; `tests/main/work` unchanged and passing.
  - Verify: `npm test -- tests/shared/work tests/main/work`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `refactor/rules-in-main`
  - Commit: `refactor(work): share the invoice validator between main and screens`

- [ ] P2.24 Share the register validators between main and the renderer
  - Why: R-07 (`RegisterDialogs.tsx` repeats 3 messages from `src/main/records/clients/registers.ts`)
  - Files: `src/shared/domain/registers.ts` (new), `src/main/records/clients/registers.ts`, `tests/shared/clients/registers.test.ts` (new)
  - Depends on: P2.23
  - Acceptance: as P2.23 for the registers.
  - Verify: `npm test -- tests/shared/clients tests/main/clients`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `refactor/rules-in-main`
  - Commit: `refactor(clients): share the register validators between main and screens`

- [ ] P2.25 Hold duplicated validation sentences at today's count
  - Why: R-07 (18 sentences in both trees by the GAP_ANALYSIS method, a lower bound)
  - Files: `tests/shared/duplicate-messages.test.ts` (new)
  - Depends on: P2.24
  - Acceptance: counts single-quoted strings over 25 characters present in both `src/main` and `src/renderer` (the gap analysis's method); fails if the count rises; prints them.
  - Verify: `npm test -- tests/shared/duplicate-messages.test.ts`, `npm run lint`
  - Branch: `refactor/rules-in-main`
  - Commit: `test(shared): hold duplicated validation sentences at their current count`

### 2C. N+1, in-memory exports and one risk registry

- [ ] P2.26 Read Companies House risk reasons in one query
  - Why: R-08 (`src/main/integrations/risk-reasons.ts:81-85`: a prepare and query per client, 2N per Risk report)
  - Files: `src/main/integrations/risk-reasons.ts`, `tests/main/integrations/handlers.test.ts`
  - Depends on: Phase 1 complete
  - Acceptance: one statement joins `clients` to `ch_company_state` on the normalised company number for `c.id IN (SELECT value FROM json_each(?))`; for 500 clients `db.prepare` is called once per report; reasons identical to today's.
  - Verify: `npm test -- tests/main/integrations tests/main/analytics/risk.test.ts`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `refactor/one-risk-registry`
  - Commit: `fix(integrations): read Companies House risk reasons in one query`

- [ ] P2.27 Stop registering into the integrations risk registry
  - Why: R-08, D-03 (`src/main/ipc/integrations.ts:167` registers; `riskReasonsFor()` is called only from `tests/main/integrations/handlers.test.ts:158`)
  - Files: `src/main/ipc/integrations.ts`, `tests/main/integrations/handlers.test.ts`
  - Depends on: P2.26
  - Acceptance: the registration is gone; the test asserts the Risk report's Companies House reasons through the analytics path instead of `riskReasonsFor`.
  - Verify: `npm test -- tests/main/integrations tests/main/analytics`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `refactor/one-risk-registry`
  - Commit: `refactor(integrations): stop feeding the unused risk registry`

- [ ] P2.28 Delete the integrations risk registry and keep one set of points
  - Why: D-03 (two registries; `src/main/app/cross-domain.ts:21-31` re-maps codes and points: 30/25/20/15/10/5 in integrations vs `RISK_POINTS`, `src/shared/contracts/analytics.ts:40`)
  - Files: `src/main/integrations/risk-reasons.ts`, `src/main/integrations/index.ts`, `src/main/app/cross-domain.ts`
  - Depends on: P2.27
  - Acceptance: `risk-reasons.ts` exports only `companiesHouseRiskReasons()`, returning codes without points; points come only from `RISK_POINTS`; `records/analytics/registry.ts` is the only registry; `tests/main/analytics/risk.test.ts` passes unchanged.
  - Verify: `npm test -- tests/main/analytics tests/main/integrations`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `refactor/one-risk-registry`
  - Commit: `refactor(analytics): keep one risk-reason registry and one set of points`

- [ ] P2.29 Stream the audit log CSV export
  - Why: R-12 (`src/main/records/aml/audit-log.ts:303-315` pages reads but holds every line). The risk CSV (`src/main/ipc/analytics.ts:33`) writes a report that is already in memory, so it is left as is and recorded in `04_TRD.md`
  - Files: `src/main/system/atomic-write.ts` (a streaming writer to a temp file in the target folder, renamed at the end, proposed `writeStreamAtomic`), `src/main/records/aml/audit-log.ts`, `tests/main/aml/audit-log.test.ts`
  - Depends on: Phase 1 complete
  - Acceptance: each 2,000-row page is written as read; a failure mid-way leaves no file at the target; the output is byte-identical to today's for the existing tests; file mode `0o600` kept.
  - Verify: `npm test -- tests/main/aml`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `fix/stream-audit-export`
  - Commit: `fix(aml): stream the audit log export to disk`

### 2D. Data integrity in services

- [ ] P2.30 Raise a data issue for credit notes whose invoice is gone
  - Why: R-16 (`credits_invoice_id … ON DELETE SET NULL`, `0601_work.ts:78`; older versions left orphans counted as money on account)
  - Files: `src/main/records/work/credit-note-check.ts` (new), `src/main/ipc/work.ts` (register it as the work domain's start-up or daily job, `04_TRD.md` §6.3), `tests/main/work/invoices.test.ts`
  - Depends on: Phase 1 complete
  - Acceptance: one `raiseIssue()` per credit note with `credits_invoice_id IS NULL` (source `work`, dedupe per invoice id), naming the credit note and client; running twice raises nothing new.
  - Verify: `npm test -- tests/main/work tests/main/aml/issues.test.ts`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `fix/orphan-credit-notes`
  - Commit: `fix(work): list credit notes whose invoice has gone`

- [ ] P2.31 Read a client's fee from one source
  - Why: R-15; PRD GAP-07 (`forecast.ts:192,250` read `clients.fee_pence`, which no handler writes)
  - Files: OD-8 (a): `src/main/records/analytics/forecast.ts`, `tests/main/analytics/forecast.test.ts`; OD-8 (b): `src/shared/contracts/clients.ts` (`ClientInput`, `:736`), `src/main/records/clients/clients.ts`, `tests/main/clients/clients.test.ts`
  - Depends on: OD-8, Phase 1 complete
  - Acceptance: (a) Forecast reads only `client_services.fee_pence`; (b) the fee is saved and audited through the clients handlers; either way `05_Schema.md` §6.1.1 records the decision.
  - Verify: `npm test -- tests/main/analytics tests/main/clients`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `fix/client-fee-source`
  - Commit: `fix(analytics): read a client's fee from one source`

### 2E. Contract logic into `src/shared/domain`

Rule (target, recorded in `04_TRD.md` §4.5 by P2.40): contract files hold channel types, flags, constants, label maps and `is…` type guards; anything that computes a business value lives in `src/shared/domain`. Each move below keeps a re-export in the contract so no importer changes in the same task; the re-exports go in P3.173.

- [ ] P2.32 Move the clients contract's logic into `src/shared/domain/clients.ts`
  - Why: D-02 (`src/shared/contracts/clients.ts`, 1,307 lines, the largest source file, e.g. `annualPence` at line 168)
  - Files: `src/shared/domain/clients.ts` (new), `src/shared/contracts/clients.ts`
  - Depends on: Phase 1 complete
  - Acceptance: every function moved verbatim; the contract re-exports them; tests pass unchanged.
  - Verify: `npm test`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `refactor/contract-logic`
  - Commit: `refactor(clients): move client rules out of the contract`

- [ ] P2.33 Move the AML contract's logic into `src/shared/domain/aml.ts`
  - Why: D-02
  - Files: `src/shared/domain/aml.ts` (new), `src/shared/contracts/aml.ts`
  - Depends on: P2.32
  - Acceptance: as P2.32.
  - Verify: as P2.32
  - Branch: `refactor/contract-logic`
  - Commit: `refactor(aml): move AML rules out of the contract`

- [ ] P2.34 Move the auth contract's logic into `src/shared/domain/auth.ts`
  - Why: D-02
  - Files: `src/shared/domain/auth.ts` (new), `src/shared/contracts/auth.ts`
  - Depends on: P2.33
  - Acceptance: as P2.32.
  - Verify: as P2.32
  - Branch: `refactor/contract-logic`
  - Commit: `refactor(auth): move account rules out of the contract`

- [ ] P2.35 Move the comms contract's logic into `src/shared/domain/comms.ts`
  - Why: D-02
  - Files: `src/shared/domain/comms.ts` (new), `src/shared/contracts/comms.ts`
  - Depends on: P2.34
  - Acceptance: as P2.32.
  - Verify: as P2.32
  - Branch: `refactor/contract-logic`
  - Commit: `refactor(comms): move communications rules out of the contract`

- [ ] P2.36 Move the work contract's logic into `src/shared/domain/work.ts`
  - Why: D-02 (`parseMinutes`, `formatMinutes`, `invoiceStanding`, `invoiceNumber`, `prefixProblem`, task helpers; `contracts/work.ts:27` re-exports money logic)
  - Files: `src/shared/domain/work.ts` (new), `src/shared/contracts/work.ts`
  - Depends on: P2.35
  - Acceptance: as P2.32.
  - Verify: as P2.32
  - Branch: `refactor/contract-logic`
  - Commit: `refactor(work): move task and invoice helpers out of the contract`

- [ ] P2.37 Move the integrations contract's logic into `src/shared/domain/companies-house.ts`
  - Why: D-02 (`companyNumber`, `humanise`, label functions)
  - Files: `src/shared/domain/companies-house.ts` (new), `src/shared/contracts/integrations.ts`
  - Depends on: P2.36
  - Acceptance: as P2.32.
  - Verify: as P2.32
  - Branch: `refactor/contract-logic`
  - Commit: `refactor(integrations): move Companies House helpers out of the contract`

- [ ] P2.38 Move the backup contract's logic into `src/shared/domain/recovery.ts`
  - Why: D-02 (`parseRecoveryKey`, `recoveryGroups`, `checkRecoveryGroup`, …)
  - Files: `src/shared/domain/recovery.ts` (new), `src/shared/contracts/backup.ts`
  - Depends on: P2.37
  - Acceptance: as P2.32.
  - Verify: as P2.32
  - Branch: `refactor/contract-logic`
  - Commit: `refactor(backup): move recovery-key helpers out of the contract`

- [ ] P2.39 Move the licence contract's logic into `src/shared/domain/licence-keys.ts`
  - Why: D-02 (`normaliseKeyText`, `keyShapeProblem`, `findKeyInText`, `licensedFileName`, …)
  - Files: `src/shared/domain/licence-keys.ts` (new), `src/shared/contracts/licence.ts`
  - Depends on: P2.38
  - Acceptance: as P2.32.
  - Verify: as P2.32
  - Branch: `refactor/contract-logic`
  - Commit: `refactor(licence): move key-text helpers out of the contract`

- [ ] P2.40 Stop new logic being defined in contracts
  - Why: D-02
  - Files: `eslint.config.mjs`; `docs/04_TRD.md` §4.5 (the rule above)
  - Depends on: P2.39
  - Acceptance: in `src/shared/contracts/**`, exported function declarations and exported arrow-function constants are refused except names matching `^is[A-Z]` and re-exports; `src/shared/contracts/import-dictionary.ts` (the test-enforced data dictionary) is listed as the one exception with its reason; lint passes.
  - Verify: `npm run lint`, `npm run typecheck`
  - Branch: `refactor/contract-logic`
  - Commit: `refactor(shared): refuse new logic in contract files`

### 2F. Main-process security

- [ ] P2.41 Serve the renderer from a privileged app scheme
  - Why: GAP-TRD-12 (renderer on `file://`; `isAppUrl` accepts only `file:`, `src/main/app/window.ts:73`; `loadFile`, `:188`)
  - Files: `src/main/index.ts` (`protocol.registerSchemesAsPrivileged` before ready and a handler serving `out/renderer` only), `src/main/app/window.ts`, `tests/main/app.test.ts`
  - Depends on: Phase 1 complete
  - Acceptance: the main window loads from the scheme (proposed `aeterna://app/`); paths outside the renderer folder and `..` segments are refused; `isAppUrl` accepts the scheme and, until P2.42, `file:` for the unlock window; the trusted-sender check (`src/main/index.ts:134`) passes for the new URL.
  - Verify: `npm test -- tests/main/app.test.ts`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `fix/app-scheme`
  - Commit: `fix(app): serve the renderer from a privileged app scheme`

- [ ] P2.42 Move the unlock window to the scheme and stop trusting `file://`
  - Why: GAP-TRD-12 (`src/main/backup/unlock-window.ts:84` uses `loadFile`)
  - Files: `src/main/backup/unlock-window.ts`, `src/main/app/window.ts`, `tests/main/app.test.ts`
  - Depends on: P2.41
  - Acceptance: both windows load from the scheme; `isAppUrl` refuses `file:`; the start-up error window keeps its `data:` page (`src/main/startup/error-window.ts:62`).
  - Verify: `npm test -- tests/main/app.test.ts tests/main/backup`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `fix/app-scheme`
  - Commit: `fix(backup): load the unlock window from the app scheme`

- [ ] P2.43 Send the Content-Security-Policy as a response header
  - Why: GAP-TRD-11, GAP-TRD-12 (CSP is a meta tag only, `src/renderer/index.html:5-8`)
  - Files: `src/main/index.ts` (the scheme handler), `tests/main/app.test.ts`
  - Depends on: P2.42
  - Acceptance: every scheme response carries the same policy as the meta tag; a test compares the two strings so they cannot drift.
  - Verify: `npm test -- tests/main/app.test.ts`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `fix/app-scheme`
  - Commit: `fix(app): send the content security policy as a header`

- [ ] P2.44 Turn the file-protocol fuse off
  - Why: GAP-TRD-12 (`grantFileProtocolExtraPrivileges` is not set in `electron-builder.yml:57-64`, so it keeps Electron's default, on)
  - Files: `electron-builder.yml`, `scripts/release/fuses.mjs`
  - Depends on: P2.43
  - Acceptance: the fuse is off in the packaged app and `scripts/release/fuses.mjs` fails a build where it is on.
  - Verify: `npx electron-vite build`; Installer pass (`npm run dist:win:linux`)
  - Branch: `fix/app-scheme`
  - Commit: `fix(release): turn the file protocol fuse off`

- [ ] P2.45 Settle `style-src 'unsafe-inline'`
  - Why: GAP-TRD-11
  - Files: OD-15 remove: `src/renderer/index.html`, `src/main/index.ts`, `tests/main/app.test.ts` (and add tasks for each inline-style source found by `npm run smoke` with the stricter policy); OD-15 accept: `docs/04_TRD.md` §9.8 only
  - Depends on: OD-15, P2.43
  - Acceptance: either the policy has no `'unsafe-inline'` and smoke shows no CSP violation, or §9.8 records the accepted risk with its reason (inline style attributes from `framer-motion` and components).
  - Verify: `npm test -- tests/main/app.test.ts`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `fix/csp-style`
  - Commit: `fix(app): drop unsafe-inline styles from the content security policy` (or `docs(trd): accept inline styles in the content security policy`)

- [ ] P2.46 Key the audit hash chain
  - Why: GAP-SC-10, GAP-TRD-15 (unkeyed chain; anyone with the key file can rewrite it)
  - Files: `src/main/access/audit.ts`, `tests/main/audit.test.ts`
  - Depends on: OD-12, P1.20
  - Acceptance: entries after a recorded switch-over entry carry a MAC under the OD-12 key, which cannot be derived from the database file alone; `verifyAuditChain()` checks the unkeyed prefix as today and the keyed part with the MAC; rewriting a keyed entry with only the database key fails verification.
  - Verify: `npm test -- tests/main/audit.test.ts tests/main/aml/audit-log.test.ts`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `fix/audit-chain-key`
  - Commit: `fix(access): key the audit hash chain`

- [ ] P2.47 Anchor the audit chain head in each backup
  - Why: GAP-SC-10 (head lives in the same file, `app_meta.audit_head`)
  - Files: `src/main/backup/file.ts` (header field), `src/main/backup/create.ts`, `tests/main/backup/engine.test.ts`
  - Depends on: P2.46
  - Acceptance: a backup's authenticated header holds the chain head at the moment of backup; restore checks the restored database's head against it and refuses a mismatch with a plain message.
  - Verify: `npm test -- tests/main/backup tests/main/audit.test.ts`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `fix/audit-chain-key`
  - Commit: `fix(backup): anchor the audit chain head in every backup`

- [ ] P2.48 Encrypt stored documents at rest
  - Why: GAP-SC-15 (`copyFileSync` into the data folder, `src/main/records/comms/documents.ts:218`)
  - Files: `src/main/records/comms/documents.ts`, `src/main/backup/crypto.ts` (reuse the chunked AES-256-GCM), `tests/main/comms/documents.test.ts`
  - Depends on: OD-13, Phase 1 complete
  - Acceptance: new documents are written encrypted under a key derived from the database key; opening one decrypts to a temp file that is removed after use; backups keep working. If OD-13 accepts plain files, tick "closed by OD-13" with the decision in `05_Schema.md` §8.
  - Verify: `npm test -- tests/main/comms tests/main/backup`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `fix/documents-at-rest`
  - Commit: `fix(comms): encrypt stored documents at rest`

- [ ] P2.49 Convert documents stored before P2.48
  - Why: GAP-SC-15
  - Files: `src/main/startup/conversions.ts` (start-up step 4, "Conversion of older sealed values"), `tests/main/startup-database.test.ts`
  - Depends on: P2.48
  - Acceptance: plain documents are encrypted once, atomically, each recorded so a crash part-way resumes; closed with P2.48 if OD-13 accepts plain files.
  - Verify: `npm test -- tests/main/startup-database.test.ts tests/main/comms`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `fix/documents-at-rest`
  - Commit: `fix(comms): encrypt documents stored by earlier versions`

- [ ] P2.50 Record the accepted main-process behaviours
  - Why: R-18 (print cancel detected by `/cancel/i`, `src/main/backup/platform.ts:125-127`; vault idle lock applied lazily, `src/main/references/vault.ts:163`); D-09 (AML list scores every visible client in JS, batched, `src/main/records/aml/checks.ts:293-375`); GAP-TRD-19 (Ollama loopback)
  - Files: `docs/04_TRD.md` (documentation only)
  - Depends on: OD-17
  - Acceptance: each is recorded as accepted with its reason and limit, or turned into a task here.
  - Verify: `git diff --name-only` shows only `docs/**`
  - Branch: `docs/accepted-behaviours`
  - Commit: `docs(trd): record the accepted main-process behaviours`

### 2G. Menu actions as typed events

- [ ] P2.51 Declare the menu events and listen for them in the shell
  - Why: D-08 (the menu runs `executeJavaScript('window.location.hash = …')` and sends a synthetic Ctrl K, `src/main/app/menu.ts:35,44-45`)
  - Files: `src/shared/ipc/events.ts` (proposed events `menu.goTo { route }` and `menu.openGoTo`), `src/renderer/src/components/layout/AppShell.tsx`, `tests/renderer/design/shell.test.tsx`
  - Depends on: Phase 1 complete
  - Acceptance: the shell navigates on `menu.goTo` and opens Go to… on `menu.openGoTo`; the preload's event allow-list follows the contract (`src/preload/index.ts`); the menu itself is unchanged in this task.
  - Verify: `npm test -- tests/renderer/design tests/contract.test.ts`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `refactor/menu-events`
  - Commit: `refactor(design): listen for typed menu events in the shell`

- [ ] P2.52 Send menu actions as typed events
  - Why: D-08
  - Files: `src/main/app/menu.ts`, `tests/main/release/menu-and-spellcheck.test.ts`
  - Depends on: P2.51
  - Acceptance: `menu.ts` uses `emitEvent` for both actions; `grep -n "executeJavaScript\|sendInputEvent" src/main/app/menu.ts` prints nothing.
  - Verify: `npm test -- tests/main/release`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `refactor/menu-events`
  - Commit: `refactor(release): send menu actions as typed events`

- [ ] P2.53 Record the Phase 2 full check
  - Why: `CLAUDE.md` "Passes"; gate before any new feature
  - Files: `docs/PASSES.md` (documentation only)
  - Depends on: every Phase 1 and Phase 2 task
  - Acceptance: a *Full check* and an *Installer* pass recorded on the merged commit; every Phase 1 and 2 box is ticked. New features may start after this.
  - Verify: `npm run build`, `npm run smoke`, `npm run dist:win:linux`
  - Branch: integration branch (record only)
  - Commit: `docs(passes): record the full check that closes phases 1 and 2`

---

## Phase 3 — Dumb UI integration

The target layering for every screen (`03_UI_Spec.md` §7.1; GAP_ANALYSIS §2.1):

| Layer | Holds | May import |
|---|---|---|
| Presenter `*View.tsx` | JSX only; props in, callbacks out; hooks as allowed by OD-2 | `components/ui`, `lib/format`, types, `@shared/domain` |
| Screen hook `use<Screen>.ts` | Queries, mutations, events, invalidation through the domain's `…_QUERIES` constant, form state, server-error-to-field mapping, shared validators | `lib/api.ts`, stores, `@shared/domain` |
| Container (the existing default export) | Calls the hook; chooses `Loading` / `LoadProblem` / `EmptyState` / the view | the hook, the view, `components/ui` |

Small connected components that exist to read one value everywhere — `WriteButton` and `ReadOnlyNote` (`components/licence/WriteButton.tsx` and `ReadOnlyNote.tsx`, both through `useReadOnly()` in `components/licence/useLicence.ts`) — are containers by this definition and stay as they are; P3.1 records that.

### 3A. Rules and safety nets

- [ ] P3.1 Record the presenter rules
  - Why: OD-2; GAP-UI-15; D-01 (zustand stores beside screens, `screens/*/…State.ts`, not in `stores/`)
  - Files: `docs/03_UI_Spec.md` §7.1, `docs/ARCHITECTURE.md` (renderer section) — documentation only
  - Depends on: OD-2, P2.53
  - Acceptance: §7.1 states the three layers, what a presenter may hold (OD-2), that a screen store lives beside the hook that owns it and is never imported by a presenter, and the container exception above.
  - Verify: `git diff --name-only` shows only `docs/**`
  - Branch: `docs/presenter-rules`
  - Commit: `docs(ui): record the container, hook and presenter rules`

- [ ] P3.2 Add the presenter lint rule as a warning
  - Why: R-06; GAP_ANALYSIS §2.1
  - Files: `eslint.config.mjs`
  - Depends on: P3.1
  - Acceptance: for `src/renderer/src/**/*View.tsx` and `src/renderer/src/components/ui/**`, `no-restricted-imports` warns on `@renderer/lib/api`, `@renderer/stores/*`, `zustand`, `@tanstack/react-query` and `**/*State`; if OD-2 is strict, `no-restricted-syntax` warns on `useState`/`useEffect` there too; lint passes with no warnings today (no `*View.tsx` exists yet).
  - Verify: `npm run lint`
  - Branch: `refactor/presenter-lint`
  - Commit: `refactor(design): warn when a presenter reaches for data or stores`

- [ ] P3.3 Hold the number of rendering files that call the API at today's count
  - Why: R-06 (111 of 186 files; 122 `useApiQuery`, 173 `useApiMutation`, 27 `useApiEvent` and 19 `call(`/`invoke(` call sites in those `.tsx` files); D-06 (15 files under `screens` and `components` call `useQueryClient()`, 14 of them `.tsx`)
  - Files: `tests/renderer/presenter-ratchet.test.ts` (new)
  - Depends on: P3.2
  - Acceptance: counts, over `src/renderer/src/screens/**/*.tsx` and `components/**/*.tsx` excluding containers named in an allow-list, the files that call those functions or `useQueryClient(`; fails if either count rises; baseline 111 files.
  - Verify: `npm test -- tests/renderer/presenter-ratchet.test.ts`, `npm run lint`
  - Branch: `refactor/presenter-lint`
  - Commit: `test(design): hold API calls in rendering files at their current count`

- [ ] P3.4 Characterise the Risk and Forecast screens
  - Why: R-13 and the correction above (no renderer test beyond `slots.test.tsx`)
  - Files: `tests/renderer/analytics/screens.test.tsx` (new)
  - Depends on: P2.53
  - Acceptance: with mocked API, each screen's loading, empty, problem and data states render, and its controls call the expected channels.
  - Verify: `npm test -- tests/renderer/analytics`, `npm run lint`
  - Branch: `test/analytics-screens`
  - Commit: `test(analytics): characterise the Risk and Forecast screens`

- [ ] P3.5 Characterise the Reports and Security screens
  - Why: as P3.4
  - Files: `tests/renderer/analytics/reports-security.test.tsx` (new)
  - Depends on: P3.4
  - Acceptance: as P3.4, including Security's tabs (`OverviewTab`, `AuditLogTab`, `SignInHistory`).
  - Verify: as P3.4
  - Branch: `test/analytics-screens`
  - Commit: `test(analytics): characterise the Reports and Security screens`

- [ ] P3.6 Characterise the Assistant screen and settings
  - Why: as P3.4
  - Files: `tests/renderer/integrations/assistant.test.tsx` (new)
  - Depends on: P2.53
  - Acceptance: as P3.4 for `AssistantScreen`, `AssistantBriefing` and `AssistantSection`.
  - Verify: `npm test -- tests/renderer/integrations`, `npm run lint`
  - Branch: `test/integrations-screens`
  - Commit: `test(integrations): characterise the Assistant screen and settings`

- [ ] P3.7 Characterise the Companies House tab, dialog and settings
  - Why: as P3.4
  - Files: `tests/renderer/integrations/companies-house.test.tsx` (new)
  - Depends on: P3.6
  - Acceptance: as P3.4 for `ClientCompaniesHouseTab`, `UpdateFromCompaniesHouseDialog` and `CompaniesHouseSection`.
  - Verify: as P3.6
  - Branch: `test/integrations-screens`
  - Commit: `test(integrations): characterise the Companies House screens`

### 3B. States from 02_AppFlow

- [ ] P3.8 Put a root error boundary around the app
  - Why: GAP-AF-01 (only the route screen is inside `ScreenBoundary`; a render error elsewhere empties the window)
  - Files: `src/renderer/src/components/layout/RootBoundary.tsx` (new), `src/renderer/src/App.tsx`, `tests/renderer/design/shell.test.tsx`
  - Depends on: P2.53
  - Acceptance: a throw in the Gate, `SignInScreen` or `SetupWizard` shows a plain message with **Try again** (remount) and **Restart AETERNA CRM**; sign-in and setup each have their own boundary.
  - Verify: `npm test -- tests/renderer/design`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `fix/error-boundaries`
  - Commit: `fix(design): catch render errors outside the screen`

- [ ] P3.9 Put an error boundary around the shell chrome
  - Why: GAP-AF-01 (`TitleBar`, `Sidebar`, banners, `CommandPalette`, `IdleWarning`/`ReauthHost`, `ConfirmHost`, `Toaster`)
  - Files: `src/renderer/src/components/layout/AppShell.tsx`, `tests/renderer/design/shell.test.tsx`
  - Depends on: P3.8
  - Acceptance: a throw in any chrome part leaves the screen usable and shows the boundary's message in that part's place.
  - Verify: as P3.8
  - Branch: `fix/error-boundaries`
  - Commit: `fix(design): keep the screen when a shell part fails to draw`

- [ ] P3.10 Report renderer errors to the main process
  - Why: GAP-AF-02
  - Files: `src/renderer/src/lib/reportError.ts` (new), `src/renderer/src/main.tsx` (`error` and `unhandledrejection` listeners), `tests/renderer/api.test.tsx`
  - Depends on: P2.4, P3.8
  - Acceptance: uncaught errors and rejections are sent once each through the P2.4 channel without client data; a failed report never throws.
  - Verify: `npm test -- tests/renderer/api.test.tsx`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `fix/error-boundaries`
  - Commit: `fix(design): report uncaught renderer errors to the app log`

- [ ] P3.11 Report boundary errors to the main process
  - Why: GAP-AF-02 (`ScreenBoundary` logs to `console.error` only)
  - Files: `src/renderer/src/components/layout/ScreenBoundary.tsx`, `src/renderer/src/components/layout/RootBoundary.tsx`, `tests/renderer/design/shell.test.tsx`
  - Depends on: P3.10
  - Acceptance: each boundary reports through `reportError` with the route id.
  - Verify: as P3.8
  - Branch: `fix/error-boundaries`
  - Commit: `fix(design): report boundary errors to the app log`

- [ ] P3.12 Show a problem in place of Billing's totals
  - Why: GAP-AF-03 (`BillingScreen.tsx:41,99-102`: `billing.summary` has no error branch; tiles load for ever)
  - Files: `src/renderer/src/screens/work/BillingScreen.tsx`, `tests/renderer/work/screens.test.tsx`
  - Depends on: P2.53
  - Acceptance: on error the tiles become `LoadProblem size="sm"` "The totals couldn’t be worked out" with Try again; the tabs keep working.
  - Verify: `npm test -- tests/renderer/work`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `fix/screen-states`
  - Commit: `fix(work): show a problem instead of endless totals on Billing`

- [ ] P3.13 Show a problem in place of Data issues' totals
  - Why: GAP-AF-04 (`IssuesScreen.tsx:45,61-69`)
  - Files: `src/renderer/src/screens/data/IssuesScreen.tsx`, `tests/renderer/aml/screens.test.tsx`
  - Depends on: P3.12
  - Acceptance: as P3.12.
  - Verify: `npm test -- tests/renderer/aml`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `fix/screen-states`
  - Commit: `fix(aml): show a problem instead of endless totals on Data issues`

- [ ] P3.14 Give the bell's error a Try again
  - Why: GAP-AF-05
  - Files: `src/renderer/src/components/notifications/NotificationBell.tsx`, `tests/renderer/insights/screens.test.tsx`
  - Depends on: P3.13
  - Acceptance: the panel's error is `LoadProblem size="sm"` calling `list.refetch()`.
  - Verify: `npm test -- tests/renderer/insights`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `fix/screen-states`
  - Commit: `fix(insights): let the bell try again after a problem`

- [ ] P3.15 Say when a Go to… provider fails
  - Why: GAP-AF-06 (a failing provider reads "Nothing matches …")
  - Files: `src/renderer/src/components/layout/CommandPalette.tsx`, `tests/renderer/design/shell.test.tsx`
  - Depends on: P3.14
  - Acceptance: a failed provider shows "Clients couldn’t be searched just now" (or its own noun) under its heading; other providers' results still show.
  - Verify: `npm test -- tests/renderer/design`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `fix/screen-states`
  - Commit: `fix(design): say when a Go to search fails`

- [ ] P3.16 Show loading and problem states for a task opened by link
  - Why: GAP-AF-07 (`TasksScreen.tsx`, `TaskById`)
  - Files: `src/renderer/src/screens/work/TasksScreen.tsx`, `tests/renderer/work/screens.test.tsx`
  - Depends on: P3.15
  - Acceptance: a modal with `Loading` "Opening the task…" and `LoadProblem` with Try again, as `InvoiceDialog` does.
  - Verify: `npm test -- tests/renderer/work`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `fix/screen-states`
  - Commit: `fix(work): show progress and problems when a task opens by link`

- [ ] P3.17 Show an empty state when the client file has no client
  - Why: GAP-AF-10
  - Files: `src/renderer/src/screens/clients/ClientFileScreen.tsx`, `tests/renderer/clients/screens.test.tsx`
  - Depends on: P3.16
  - Acceptance: `EmptyState` "No client chosen" with **Open the client list** and the Go to… hint.
  - Verify: `npm test -- tests/renderer/clients`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `fix/screen-states`
  - Commit: `fix(clients): show an empty state when no client is chosen`

- [ ] P3.18 Offer Security on Home only to people it is open to
  - Why: GAP-AF-08 (`HomeScreen.tsx:367` offers Security to every role; `SecurityScreen` has an unreachable staff branch)
  - Files: `src/renderer/src/screens/home/HomeScreen.tsx`, `src/renderer/src/screens/security/SecurityScreen.tsx`, `tests/renderer/insights/screens.test.tsx`
  - Depends on: P1.51, P3.5, P3.17
  - Acceptance: matches the OD-3 rule: the action shows only to roles the route admits, and a branch no role can reach is removed.
  - Verify: `npm test -- tests/renderer/insights tests/renderer/analytics`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `fix/screen-states`
  - Commit: `fix(insights): offer Security only to the roles it is open to`

- [ ] P3.19 Show loading day cells on the calendar
  - Why: GAP-AF-11 (an unread range shows empty days)
  - Files: `src/renderer/src/screens/calendar/CalendarScreen.tsx`, `tests/renderer/insights/screens.test.tsx`
  - Depends on: P3.18
  - Acceptance: day cells use a loading style (or `Skeleton`) until `calendar.range` is read; an error shows `LoadProblem`.
  - Verify: `npm test -- tests/renderer/insights`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `fix/screen-states`
  - Commit: `fix(insights): show the calendar loading instead of empty`

- [ ] P3.20 Say when the database status cannot be checked
  - Why: GAP-AF-13 (a failed `system.databaseStatus` hides the banner, and with it "Changes can’t be saved just now")
  - Files: `src/renderer/src/components/system/DatabaseStatusBanner.tsx`, `tests/renderer/backup/screens.test.tsx`
  - Depends on: P3.19
  - Acceptance: after repeated failures (proposed: three in a row) a quiet line "The database’s status couldn’t be checked" with **Check again**; a single failure still shows nothing.
  - Verify: `npm test -- tests/renderer/backup`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `fix/screen-states`
  - Commit: `fix(backup): say when the database status can’t be checked`

- [ ] P3.21 Show the support phone number in a way that works
  - Why: GAP-AF-09 (`AboutScreen.tsx:23` builds a `tel:` link; `src/main/app/external-links.ts` allows `https:`, `mailto:` and `wa.me` only, so it is refused and logged)
  - Files: OD-14 allow: `src/main/app/external-links.ts`, `tests/main/app.test.ts`; OD-14 text: `src/renderer/src/screens/about/AboutScreen.tsx`, `tests/renderer/release/about.test.tsx`
  - Depends on: OD-14, P3.20
  - Acceptance: pressing the phone number either opens the dialler through the allow-list or copies the number with a toast; no refused link is logged.
  - Verify: `npm test -- tests/main/app.test.ts tests/renderer/release`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `fix/screen-states`
  - Commit: `fix(release): make the support phone number usable`

- [ ] P3.22 Record the Phase 3 states pass
  - Why: `CLAUDE.md` "Passes"
  - Files: `docs/PASSES.md`
  - Depends on: P3.21
  - Acceptance: a *Full check* row for the merged `fix/error-boundaries` and `fix/screen-states` branches, with a look at the smoke screenshots.
  - Verify: `npm run build`, `npm run smoke`
  - Branch: integration branch (record only)
  - Commit: `docs(passes): record the screen-states full check`

### 3C. Rules out of the renderer

- [ ] P3.23 Use main's credited total in the invoice dialog
  - Why: R-07 (`InvoiceDialog.tsx:82`)
  - Files: `src/renderer/src/screens/work/InvoiceDialog.tsx`, `tests/renderer/work/screens.test.tsx`
  - Depends on: P2.22, P3.22
  - Acceptance: the dialog shows `d.creditedPence`; no credit-note sum in the renderer.
  - Verify: `npm test -- tests/renderer/work`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `refactor/rules-out-of-screens`
  - Commit: `refactor(work): show main's credited total in the invoice dialog`

- [ ] P3.24 Use the shared invoice validator in the editor
  - Why: R-07 (`InvoiceEditor.tsx:99-118`)
  - Files: `src/renderer/src/screens/work/InvoiceEditor.tsx`, `tests/renderer/work/invoice-editor.test.tsx`, `tests/shared/duplicate-messages.test.ts` (lower the baseline)
  - Depends on: P2.23, P3.23
  - Acceptance: `values()` calls `validateInvoiceInput()`; messages unchanged; the duplicate-message baseline drops by the number removed.
  - Verify: `npm test -- tests/renderer/work tests/shared`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `refactor/rules-out-of-screens`
  - Commit: `refactor(work): validate invoices with the shared rules in the editor`

- [ ] P3.25 Use the shared register validators in the register dialogs
  - Why: R-07
  - Files: `src/renderer/src/screens/clients/dialogs/RegisterDialogs.tsx`, `tests/renderer/clients/screens.test.tsx`, `tests/shared/duplicate-messages.test.ts`
  - Depends on: P2.24, P3.24
  - Acceptance: as P3.24 for the registers.
  - Verify: `npm test -- tests/renderer/clients tests/shared`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `refactor/rules-out-of-screens`
  - Commit: `refactor(clients): validate registers with the shared rules`

### 3D. Design-system alignment

- [ ] P3.26 Add `FieldPair`, `FormProblem` and `Fact` to the design system
  - Why: D-05 (`Problem` and `Pair` byte-identical in `screens/work/kit.tsx:334-346` and `screens/comms/kit.tsx:215-227`; `Pair` again in `clients/kit/ui.tsx:344`; `Fact` in `aml/kit.tsx:134` and `practice/kit.tsx:96`)
  - Files: `src/renderer/src/components/ui/FormParts.tsx` (new; names proposed), `src/renderer/src/components/ui/index.ts`, `tests/renderer/ui.test.tsx`
  - Depends on: P3.22
  - Acceptance: props documented in the file (`03_UI_Spec.md` §11); `FormProblem` takes either `children` or `message` so both current shapes fit (`practice/kit.tsx:320` takes `message`); tests for each.
  - Verify: `npm test -- tests/renderer/ui.test.tsx tests/renderer/design`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `refactor/kit-primitives`
  - Commit: `refactor(design): add shared form pair, problem and fact components`

- [ ] P3.27 Use them in the work, comms and clients kits
  - Why: D-05
  - Files: `src/renderer/src/screens/work/kit.tsx`, `src/renderer/src/screens/comms/kit.tsx`, `src/renderer/src/screens/clients/kit/ui.tsx`
  - Depends on: P3.26
  - Acceptance: the local `Pair`/`Problem` definitions are replaced by re-exports or direct imports; screens unchanged.
  - Verify: `npm test -- tests/renderer`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `refactor/kit-primitives`
  - Commit: `refactor(design): use the shared form parts in the work, comms and clients kits`

- [ ] P3.28 Use them in the practice and AML kits
  - Why: D-05
  - Files: `src/renderer/src/screens/practice/kit.tsx`, `src/renderer/src/screens/aml/kit.tsx`
  - Depends on: P3.27
  - Acceptance: as P3.27.
  - Verify: as P3.27
  - Branch: `refactor/kit-primitives`
  - Commit: `refactor(design): use the shared form parts in the practice and AML kits`

- [ ] P3.29 Add a presentational `SealedValue`
  - Why: D-05 (four near-identical reveal components: `aml/kit.tsx:154 SealedIdNumber`, `clients/kit/ui.tsx:125 SealedReference`, `clients/kit/fields.tsx:61 SealedField`, `practice/kit.tsx:257 SecretReveal`)
  - Files: `src/renderer/src/components/ui/SealedValue.tsx` (new), `src/renderer/src/components/ui/index.ts`, `tests/renderer/ui.test.tsx`
  - Depends on: P3.28
  - Acceptance: props in (`label`, masked text, revealed text, `busy`, `error`), `onReveal`/`onHide` out; no data access (`components/ui` stays free of API calls, G-08).
  - Verify: `npm test -- tests/renderer/ui.test.tsx`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `refactor/kit-primitives`
  - Commit: `refactor(design): add a presentational sealed-value component`

- [ ] P3.30 Use `SealedValue` in the AML and practice kits
  - Why: D-05
  - Files: `src/renderer/src/screens/aml/kit.tsx`, `src/renderer/src/screens/practice/kit.tsx`
  - Depends on: P3.29
  - Acceptance: the kits keep their reveal calls and draw with `SealedValue`; behaviour and tests unchanged.
  - Verify: `npm test -- tests/renderer/aml tests/renderer/references`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `refactor/kit-primitives`
  - Commit: `refactor(design): draw AML and practice sealed values with SealedValue`

- [ ] P3.31 Use `SealedValue` in the clients kits
  - Why: D-05
  - Files: `src/renderer/src/screens/clients/kit/ui.tsx`, `src/renderer/src/screens/clients/kit/fields.tsx`
  - Depends on: P3.30
  - Acceptance: as P3.30.
  - Verify: `npm test -- tests/renderer/clients`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `refactor/kit-primitives`
  - Commit: `refactor(design): draw client sealed values with SealedValue`

- [ ] P3.32 Make the Tabs panel's focus visible
  - Why: GAP-UI-08 (`ui/Tabs.tsx` gives the panel `tabIndex={0}` with `outline-none`)
  - Files: `src/renderer/src/components/ui/Tabs.tsx`, `tests/renderer/design/components.test.tsx`
  - Depends on: P3.22
  - Acceptance: the panel shows the focus ring, or is not focusable when it holds focusable content.
  - Verify: `npm test -- tests/renderer/design`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `fix/a11y-components`
  - Commit: `fix(design): show focus on the tab panel`

- [ ] P3.33 Make the clear-search and toast-dismiss targets at least 24 px
  - Why: GAP-UI-09 (about 18 px and 23 px; WCAG 2.2, 2.5.8)
  - Files: `src/renderer/src/components/ui/SearchInput.tsx`, `src/renderer/src/components/ui/Toast.tsx`, `tests/renderer/design/components.test.tsx`
  - Depends on: P3.32
  - Acceptance: both hit areas are at least 24 × 24 CSS px; icons unchanged in size.
  - Verify: as P3.32
  - Branch: `fix/a11y-components`
  - Commit: `fix(design): enlarge the clear and dismiss targets`

- [ ] P3.34 Let tooltip content be hovered and dismissed
  - Why: GAP-UI-10 (`ui/Tooltip.tsx` is `pointer-events: none` and hides when the pointer leaves the trigger; WCAG 1.4.13)
  - Files: `src/renderer/src/components/ui/Tooltip.tsx`, `tests/renderer/design/components.test.tsx`
  - Depends on: P3.33
  - Acceptance: the pointer can move onto the tooltip without it closing; Escape dismisses it.
  - Verify: as P3.32
  - Branch: `fix/a11y-components`
  - Commit: `fix(design): keep tooltips open while hovered`

- [ ] P3.35 Name the radius and type scales
  - Why: GAP-UI-03 (`rounded-card`, `rounded-control`, `shadow-glass` defined, never used); GAP-UI-04 (17 arbitrary pixel sizes)
  - Files: `tailwind.config.ts`; `docs/03_UI_Spec.md` §4.3, §5.2
  - Depends on: P3.22
  - Acceptance: named `borderRadius` and `fontSize` entries for the roles in §4.3 and §5.2; unused names removed; no screen changes here — presenters written in §3G and §3H use the names.
  - Verify: `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `refactor/design-scales`
  - Commit: `refactor(design): name the radius and type scales`

- [ ] P3.36 Settle the literal colours outside the tokens
  - Why: GAP-UI-02 (`Checkbox`, `Toggle`, `RadioCards`, `.btn-primary`, `BrandMark`, `AppearanceSection`, `DesignGallery`, print background)
  - Files: `src/renderer/src/components/ui/Checkbox.tsx`, `src/renderer/src/components/ui/Toggle.tsx`, `src/renderer/src/components/ui/RadioCards.tsx`; `docs/03_UI_Spec.md` §5.3
  - Depends on: P3.35
  - Acceptance: each literal is replaced by a token or listed in §5.3 as a documented pure-white/black exception with its reason (both are allowed by GAP-UI-02); the rest (`styles/index.css`, `BrandMark.tsx`, `AppearanceSection.tsx`, `DesignGallery.tsx`) are settled the same way in P3.36a added here.
  - Verify: `npm test -- tests/renderer/design tests/shared/design`, `python3 docs/design/validate.py`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `refactor/design-scales`
  - Commit: `refactor(design): replace or document literal colours in the controls`

- [ ] P3.37 Apply the serif rule to the setup wizard heading
  - Why: GAP-UI-14 (`SetupWizard.tsx:89` is Inter)
  - Files: `src/renderer/src/screens/setup/SetupWizard.tsx`
  - Depends on: P3.35
  - Acceptance: the heading follows §4.4, or §4.4 records the exception.
  - Verify: `npm test -- tests/renderer/auth`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `refactor/design-scales`
  - Commit: `fix(auth): apply the serif rule to the setup heading`

- [ ] P3.38 Add a text money formatter with bracket negatives
  - Why: GAP-UI-06 (text figures read `-£12.50`; `<Amount>` shows `(£12.50)`)
  - Files: `src/renderer/src/lib/format.ts`, `tests/renderer/format.test.ts`
  - Depends on: P3.22
  - Acceptance: a renderer formatter (proposed `formatAmountText`) gives `(£12.50)` for negatives and `—` for none, matching `<Amount>`; `formatMoney` in `src/shared/domain/money.ts:113` is unchanged because main uses it.
  - Verify: `npm test -- tests/renderer/format.test.ts`, `npm run typecheck`, `npm run lint`
  - Branch: `fix/money-display`
  - Commit: `fix(design): add a text money format with bracketed negatives`

- [ ] P3.39 Show standalone figures with `<Amount>` on Forecast, the client's work tab and Billing
  - Why: GAP-UI-06 (53 calls in 12 files; the most in `ForecastScreen.tsx`, `ClientWorkTab.tsx`, `BillingScreen.tsx`)
  - Files: `src/renderer/src/screens/forecast/ForecastScreen.tsx`, `src/renderer/src/screens/work/ClientWorkTab.tsx`, `src/renderer/src/screens/work/BillingScreen.tsx`
  - Depends on: P3.38, P3.4
  - Acceptance: figures shown on their own (including `StatTile` values) use `<Amount>`; text, `aria-label`s and chart axes use the P3.38 formatter; existing tests pass unchanged (if one must change, move a screen to the next task).
  - Verify: `npm test -- tests/renderer`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `fix/money-display`
  - Commit: `fix(work): show standalone money figures with Amount on Forecast and Billing`

- [ ] P3.40 Show standalone figures with `<Amount>` in work in progress and receipts
  - Why: GAP-UI-06
  - Files: `src/renderer/src/screens/work/WipScreen.tsx`, `src/renderer/src/screens/work/ReceiptDialog.tsx`, `src/renderer/src/screens/work/WipDialog.tsx`
  - Depends on: P3.39
  - Acceptance: as P3.39.
  - Verify: as P3.39
  - Branch: `fix/money-display`
  - Commit: `fix(work): show standalone money figures with Amount for WIP and receipts`

- [ ] P3.41 Show standalone figures with `<Amount>` in invoices and Reports
  - Why: GAP-UI-06
  - Files: `src/renderer/src/screens/work/InvoiceEditor.tsx`, `src/renderer/src/screens/work/InvoiceDialog.tsx`, `src/renderer/src/screens/reports/ReportsScreen.tsx`
  - Depends on: P3.40, P3.5
  - Acceptance: as P3.39.
  - Verify: as P3.39
  - Branch: `fix/money-display`
  - Commit: `fix(work): show standalone money figures with Amount in invoices and Reports`

- [ ] P3.42 Show standalone figures with `<Amount>` in the remaining screens
  - Why: GAP-UI-06
  - Files: `src/renderer/src/screens/work/OwedTab.tsx`, `src/renderer/src/screens/compliance/DeadlineDialog.tsx`, `src/renderer/src/screens/clients/dialogs/ServiceDialog.tsx`
  - Depends on: P3.41
  - Acceptance: as P3.39; `grep -rn "formatMoney\|formatPence" src/renderer/src/screens` lists only text uses, each with a reason in the P3.39–P3.42 commits.
  - Verify: as P3.39
  - Branch: `fix/money-display`
  - Commit: `fix(work): show standalone money figures with Amount everywhere else`

### 3E. One chart kit

- [ ] P3.43 Draw Home's deadline chart with the shared kit and load it lazily
  - Why: R-14 (Home pulls the 817,693-byte recharts chunk; entry chunk 678,469 bytes); D-04; GAP-UI-01; GAP-UI-02 (gridline `rgba(…)`, `DeadlinesChart.tsx:44`)
  - Files: `src/renderer/src/screens/home/HomeScreen.tsx`, `src/renderer/src/screens/home/DeadlinesChart.tsx` (deleted), `src/renderer/src/screens/forecast/charts/Charts.tsx` (a variant if one is missing)
  - Depends on: P3.4, P3.22
  - Acceptance: `grep -rln "from 'recharts'" src/renderer` lists only `Charts.tsx`; Home imports the chart with `React.lazy` inside a `Suspense` with `Skeleton`; after `npx electron-vite build` the Home chunk does not statically import the recharts chunk (read the chunk's imports in `out/renderer/assets`); colours from tokens.
  - Verify: `npm test -- tests/renderer/insights tests/renderer/analytics`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `refactor/one-chart-kit`
  - Commit: `refactor(insights): draw Home's chart with the shared kit and load it lazily`

- [ ] P3.44 Take chart ink colours from tokens
  - Why: GAP-UI-02 (`inkOn()` returns `#111318` / `#ffffff`, `screens/forecast/charts/scale.ts:38`)
  - Files: `src/renderer/src/screens/forecast/charts/scale.ts`, `tests/renderer/analytics/scale.test.ts`
  - Depends on: P3.43
  - Acceptance: `inkOn()` returns token-based colours (or a documented exception, as P3.36); contrast checks unchanged.
  - Verify: `npm test -- tests/renderer/analytics`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `refactor/one-chart-kit`
  - Commit: `refactor(analytics): take chart ink colours from tokens`

- [ ] P3.45 Add a `components/charts` entry point and move Reports and the scale test to it
  - Why: GAP-UI-01 ("one chart kit in `components/`")
  - Files: `src/renderer/src/components/charts/index.ts` (new, re-exporting the kit), `src/renderer/src/screens/reports/ReportsScreen.tsx`, `tests/renderer/analytics/scale.test.ts`
  - Depends on: P3.44, P3.5
  - Acceptance: both import from `@renderer/components/charts`.
  - Verify: `npm test -- tests/renderer/analytics`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `refactor/one-chart-kit`
  - Commit: `refactor(analytics): import the chart kit from components`

- [ ] P3.46 Move Forecast to the chart entry point
  - Why: GAP-UI-01
  - Files: `src/renderer/src/screens/forecast/ForecastScreen.tsx`, `src/renderer/src/screens/forecast/words.ts`
  - Depends on: P3.45
  - Acceptance: nothing outside the kit imports `screens/forecast/charts/*`.
  - Verify: as P3.45
  - Branch: `refactor/one-chart-kit`
  - Commit: `refactor(analytics): import the chart kit from components in Forecast`

- [ ] P3.47 Move the chart kit's files into `components/charts`
  - Why: GAP-UI-01
  - Files: `src/renderer/src/screens/forecast/charts/Charts.tsx` → `src/renderer/src/components/charts/Charts.tsx`, `src/renderer/src/screens/forecast/charts/scale.ts` → `src/renderer/src/components/charts/scale.ts`, `src/renderer/src/components/charts/index.ts`
  - Depends on: P3.46
  - Acceptance: `screens/forecast/charts/` no longer exists; the gallery and both screens draw as before.
  - Verify: `npm test -- tests/renderer`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `refactor/one-chart-kit`
  - Commit: `refactor(design): move the chart kit into components`

- [ ] P3.48 Give chart series a non-colour encoding in print
  - Why: GAP-UI-12 (`docs/design/PALETTES.md` §8.9)
  - Files: `src/renderer/src/components/charts/Charts.tsx`, `src/renderer/src/styles/index.css`
  - Depends on: P3.47
  - Acceptance: under `@media print` each series has a distinct pattern fill; on screen unchanged.
  - Verify: `npm test -- tests/renderer/analytics`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `refactor/one-chart-kit`
  - Commit: `fix(design): add pattern fills to chart series in print`

- [ ] P3.49 Show the new components in the design gallery
  - Why: `03_UI_Spec.md` §11 ("show every state in `DesignGallery.tsx`")
  - Files: `src/renderer/src/screens/system/DesignGallery.tsx`
  - Depends on: P3.31, P3.47
  - Acceptance: `FormParts`, `SealedValue` and the chart kit appear with every state, in Day and Night.
  - Verify: `npm test -- tests/renderer/slots.test.tsx`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `refactor/kit-primitives`
  - Commit: `refactor(design): show the new components in the gallery`

### 3F. UI stores out of `components/ui`

- [ ] P3.50 Move the toast store out of the design system
  - Why: GAP-UI-15 (`ui/Toast.tsx` holds a zustand store); D-01
  - Files: `src/renderer/src/stores/toast.ts` (new; store and the `toast` API), `src/renderer/src/components/ui/Toast.tsx` (draws from props; re-exports `toast` for existing importers), `tests/renderer/ui.test.tsx`
  - Depends on: P3.2
  - Acceptance: `components/ui/Toast.tsx` imports no `zustand`; every existing `toast.…` call works unchanged.
  - Verify: `npm test -- tests/renderer`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `refactor/ui-stores`
  - Commit: `refactor(design): move the toast store out of the design system`

- [ ] P3.51 Move the confirm store out of the design system
  - Why: GAP-UI-15 (`ui/Confirm.tsx`)
  - Files: `src/renderer/src/stores/confirm.ts` (new), `src/renderer/src/components/ui/Confirm.tsx`, `tests/renderer/ui.test.tsx`
  - Depends on: P3.50
  - Acceptance: as P3.50 for `confirm`.
  - Verify: as P3.50
  - Branch: `refactor/ui-stores`
  - Commit: `refactor(design): move the confirm store out of the design system`

- [ ] P3.52 Use one Companies House query list
  - Why: D-06 (`CH_QUERIES`, 4 channels, `screens/settings/CompaniesHouseSection.tsx:19`, and `COMPANIES_HOUSE_QUERIES`, 10 channels, `screens/companies-house/kit.tsx:14`)
  - Files: `src/renderer/src/screens/settings/CompaniesHouseSection.tsx`
  - Depends on: P3.7
  - Acceptance: `CH_QUERIES` is gone; the section invalidates `COMPANIES_HOUSE_QUERIES`.
  - Verify: `npm test -- tests/renderer/integrations`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `refactor/ch-queries`
  - Commit: `refactor(integrations): use one Companies House query list`

### 3G. Splitting the ten worst files

Each split below and in §3H is a pure refactor: the container keeps its file name and default export, so routes, slots and tests do not change; **acceptance for every split** is (1) the existing renderer tests pass unchanged, (2) the new `*View.tsx` raises no presenter-lint warning, (3) the presenter-ratchet baseline drops by one, (4) invalidation uses the domain's `…_QUERIES` constant, not hand-written keys, (5) logic the screen re-derives moves to `@shared/domain`, and a raw `<table>` becomes `GlassTable` or meets its checklist (GAP-UI-07).

- [ ] P3.53 Add one hook for the register dialogs' saves and removals
  - Why: R-06 (`RegisterDialogs.tsx`: 815 lines, 16 mutations in 8 dialogs)
  - Files: `src/renderer/src/screens/clients/dialogs/useRegisterDialog.ts` (new), `src/renderer/src/screens/clients/dialogs/RegisterDialogs.tsx`
  - Depends on: P3.25, P3.31
  - Acceptance: `PayrollSchemeDialog` and `PayrollYearDialog` (`:90`, `:186`) take save/remove from the hook; the split acceptance holds.
  - Verify: `npm test -- tests/renderer/clients`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `refactor/split-register-dialogs`
  - Commit: `refactor(clients): give the register dialogs one hook for saves and removals`

- [ ] P3.54 Use the hook in the pension, Self Assessment and income dialogs
  - Why: R-06
  - Files: `src/renderer/src/screens/clients/dialogs/RegisterDialogs.tsx`
  - Depends on: P3.53
  - Acceptance: `PensionDialog`, `SaDialog`, `IncomeSourceDialog` (`:268`, `:355`, `:456`) call no `useApiMutation`.
  - Verify: as P3.53
  - Branch: `refactor/split-register-dialogs`
  - Commit: `refactor(clients): use the register hook in three more dialogs`

- [ ] P3.55 Use the hook in the link, other-name and member dialogs
  - Why: R-06
  - Files: `src/renderer/src/screens/clients/dialogs/RegisterDialogs.tsx`
  - Depends on: P3.54
  - Acceptance: `LinkDialog`, `OtherNameDialog`, `MemberDialog` (`:520`, `:614`, `:672`) call no `useApiMutation`; the file has none left.
  - Verify: as P3.53
  - Branch: `refactor/split-register-dialogs`
  - Commit: `refactor(clients): use the register hook in the last three dialogs`

- [ ] P3.56 Move the payroll dialogs into their own file
  - Why: R-06; D-11 (file over 800 lines)
  - Files: `src/renderer/src/screens/clients/dialogs/PayrollDialogs.tsx` (new), `src/renderer/src/screens/clients/dialogs/RegisterDialogs.tsx` (re-exports)
  - Depends on: P3.55
  - Acceptance: importers unchanged through the re-export.
  - Verify: as P3.53
  - Branch: `refactor/split-register-dialogs`
  - Commit: `refactor(clients): move the payroll dialogs into their own file`

- [ ] P3.57 Move the pension and Self Assessment dialogs into their own files
  - Why: R-06; D-11
  - Files: `src/renderer/src/screens/clients/dialogs/PensionDialog.tsx` (new), `src/renderer/src/screens/clients/dialogs/SaDialog.tsx` (new), `src/renderer/src/screens/clients/dialogs/RegisterDialogs.tsx`
  - Depends on: P3.56
  - Acceptance: as P3.56.
  - Verify: as P3.53
  - Branch: `refactor/split-register-dialogs`
  - Commit: `refactor(clients): move the pension and Self Assessment dialogs out`

- [ ] P3.58 Move the income and link dialogs into their own files
  - Why: R-06; D-11
  - Files: `src/renderer/src/screens/clients/dialogs/IncomeSourceDialog.tsx` (new), `src/renderer/src/screens/clients/dialogs/LinkDialog.tsx` (new), `src/renderer/src/screens/clients/dialogs/RegisterDialogs.tsx`
  - Depends on: P3.57
  - Acceptance: as P3.56.
  - Verify: as P3.53
  - Branch: `refactor/split-register-dialogs`
  - Commit: `refactor(clients): move the income and link dialogs out`

- [ ] P3.59 Move the other-name and member dialogs into their own files
  - Why: R-06; D-11
  - Files: `src/renderer/src/screens/clients/dialogs/OtherNameDialog.tsx` (new), `src/renderer/src/screens/clients/dialogs/MemberDialog.tsx` (new), `src/renderer/src/screens/clients/dialogs/RegisterDialogs.tsx`
  - Depends on: P3.58
  - Acceptance: as P3.56; `RegisterDialogs.tsx` holds only re-exports and `useRemove`; ratchet baseline drops by one.
  - Verify: as P3.53
  - Branch: `refactor/split-register-dialogs`
  - Commit: `refactor(clients): move the last register dialogs out`

- [ ] P3.60 Split Activity → Today
  - Why: R-06 (`screens/activity/TodayTab.tsx`: 312 lines, 6 queries, 2 mutations, 5 events, and hand-written invalidation at lines 58-60, D-06)
  - Files: `src/renderer/src/screens/activity/TodayTab.tsx`, `src/renderer/src/screens/activity/TodayTabView.tsx` (new), `src/renderer/src/screens/activity/useTodayTab.ts` (new)
  - Depends on: P3.3, P3.49
  - Acceptance: the split acceptance above; `nextBackupWords` (`:48`) stays exported from `TodayTab.tsx`.
  - Verify: `npm test -- tests/renderer/insights`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `refactor/split-today-tab`
  - Commit: `refactor(insights): split Today into a hook and a presenter`

- [ ] P3.61 Split Settings → Backups
  - Why: R-06 (`screens/settings/BackupsSection.tsx`: 2 queries, 9 mutations, 2 events)
  - Files: `src/renderer/src/screens/settings/BackupsSection.tsx`, `src/renderer/src/screens/settings/BackupsSectionView.tsx` (new), `src/renderer/src/screens/settings/useBackupsSection.ts` (new)
  - Depends on: P3.3, P3.49
  - Acceptance: the split acceptance above.
  - Verify: `npm test -- tests/renderer/backup`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `refactor/split-backups-section`
  - Commit: `refactor(backup): split the backups section into a hook and a presenter`

- [ ] P3.62 Split the notification bell
  - Why: R-06 (`components/notifications/NotificationBell.tsx`: 3 queries, 3 mutations, 3 events, a store)
  - Files: `src/renderer/src/components/notifications/NotificationBell.tsx`, `src/renderer/src/components/notifications/NotificationBellView.tsx` (new), `src/renderer/src/components/notifications/useNotificationBell.ts` (new)
  - Depends on: P3.14, P3.3
  - Acceptance: the split acceptance above.
  - Verify: `npm test -- tests/renderer/insights`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `refactor/split-notification-bell`
  - Commit: `refactor(insights): split the bell into a hook and a presenter`

- [ ] P3.63 Split the invoice dialog
  - Why: R-06 (`screens/work/InvoiceDialog.tsx`: 1 query, 7 mutations)
  - Files: `src/renderer/src/screens/work/InvoiceDialog.tsx`, `src/renderer/src/screens/work/InvoiceDialogView.tsx` (new), `src/renderer/src/screens/work/useInvoiceDialog.ts` (new)
  - Depends on: P3.23, P3.41, P3.3
  - Acceptance: the split acceptance above.
  - Verify: `npm test -- tests/renderer/work`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `refactor/split-invoice-dialog`
  - Commit: `refactor(work): split the invoice dialog into a hook and a presenter`

- [ ] P3.64 Split the compose dialog
  - Why: R-06 (`screens/comms/ComposeDialog.tsx`: 4 queries, 2 mutations, 2 `invoke`)
  - Files: `src/renderer/src/screens/comms/ComposeDialog.tsx`, `src/renderer/src/screens/comms/ComposeDialogView.tsx` (new), `src/renderer/src/screens/comms/useComposeDialog.ts` (new)
  - Depends on: P3.3, P3.49
  - Acceptance: the split acceptance above; the two `invoke` calls move into the hook.
  - Verify: `npm test -- tests/renderer/comms`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `refactor/split-compose-dialog`
  - Commit: `refactor(comms): split the compose dialog into a hook and a presenter`

- [ ] P3.65 Split Settings → Companies House
  - Why: R-06 (`screens/settings/CompaniesHouseSection.tsx`: 2 queries, 4 mutations, 2 events)
  - Files: `src/renderer/src/screens/settings/CompaniesHouseSection.tsx`, `src/renderer/src/screens/settings/CompaniesHouseSectionView.tsx` (new), `src/renderer/src/screens/settings/useCompaniesHouseSection.ts` (new)
  - Depends on: P3.52
  - Acceptance: the split acceptance above.
  - Verify: `npm test -- tests/renderer/integrations`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `refactor/split-ch-section`
  - Commit: `refactor(integrations): split the Companies House section into a hook and a presenter`

- [ ] P3.66 Split Tasks
  - Why: R-06 (`screens/work/TasksScreen.tsx`: 4 queries, 3 mutations)
  - Files: `src/renderer/src/screens/work/TasksScreen.tsx`, `src/renderer/src/screens/work/TasksScreenView.tsx` (new), `src/renderer/src/screens/work/useTasksScreen.ts` (new)
  - Depends on: P3.16, P3.3
  - Acceptance: the split acceptance above.
  - Verify: `npm test -- tests/renderer/work`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `refactor/split-tasks-screen`
  - Commit: `refactor(work): split Tasks into a hook and a presenter`

- [ ] P3.67 Split the client's Documents tab
  - Why: R-06 (`screens/comms/ClientDocumentsTab.tsx`: 1 query, 6 mutations)
  - Files: `src/renderer/src/screens/comms/ClientDocumentsTab.tsx`, `src/renderer/src/screens/comms/ClientDocumentsTabView.tsx` (new), `src/renderer/src/screens/comms/useClientDocumentsTab.ts` (new)
  - Depends on: P3.3, P3.49
  - Acceptance: the split acceptance above.
  - Verify: `npm test -- tests/renderer/comms`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `refactor/split-client-documents`
  - Commit: `refactor(comms): split the documents tab into a hook and a presenter`

- [ ] P3.68 Split the invoice editor
  - Why: R-06 (`screens/work/InvoiceEditor.tsx`: 3 queries, 3 mutations)
  - Files: `src/renderer/src/screens/work/InvoiceEditor.tsx`, `src/renderer/src/screens/work/InvoiceEditorView.tsx` (new), `src/renderer/src/screens/work/useInvoiceEditor.ts` (new)
  - Depends on: P3.24, P3.41, P3.3
  - Acceptance: the split acceptance above; `invoiceTotals` imported from `@shared/domain/money`, not the contract.
  - Verify: `npm test -- tests/renderer/work`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `refactor/split-invoice-editor`
  - Commit: `refactor(work): split the invoice editor into a hook and a presenter`

### 3H. Splitting the remaining rendering files

The 101 files below are every other `.tsx` under `src/renderer/src/screens` and `components` that calls `useApiQuery`, `useApiMutation`, `useApiEvent`, `call(` or `invoke(` (the R-06 count of 111, less the ten in §3G), worst first by number of calls, then by length. Counts are per file: **q** queries, **m** mutations, **e** events, **c** direct `call(`/`invoke(` (method: `grep -o` per function over each file). New file names are proposed. Each row is one prompt and meets the split acceptance in §3G; each also checks first whether a renderer test other than `tests/renderer/slots.test.tsx` exercises the file (search `tests/renderer` for its component name) and, if none does, adds a characterisation test as its own row with a letter suffix before splitting.

- [ ] P3.69 Split `screens/clients/ClientsScreen.tsx`
  - Why: R-06 (516 lines; 3 q, 2 m, 0 e, 1 c)
  - Files: `src/renderer/src/screens/clients/ClientsScreen.tsx`, `src/renderer/src/screens/clients/ClientsScreenView.tsx` (new), `src/renderer/src/screens/clients/useClientsScreen.ts` (new)
  - Depends on: P3.3, P3.49
  - Acceptance: the split acceptance in §3G; presenter-ratchet baseline lowered by one.
  - Verify: `npm test -- tests/renderer`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `refactor/split-clients-screen`
  - Commit: `refactor(clients): split ClientsScreen into a hook and a presenter`

- [ ] P3.70 Split `screens/auth/people/PersonDialog.tsx`
  - Why: R-06 (280 lines; 0 q, 5 m, 0 e, 1 c)
  - Files: `src/renderer/src/screens/auth/people/PersonDialog.tsx`, `src/renderer/src/screens/auth/people/PersonDialogView.tsx` (new), `src/renderer/src/screens/auth/people/usePersonDialog.ts` (new)
  - Depends on: P3.3, P3.49
  - Acceptance: the split acceptance in §3G; presenter-ratchet baseline lowered by one.
  - Verify: `npm test -- tests/renderer`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `refactor/split-person-dialog`
  - Commit: `refactor(auth): split PersonDialog into a hook and a presenter`

- [ ] P3.71 Split `screens/activity/NotificationsTab.tsx`
  - Why: R-06 (147 lines; 2 q, 4 m, 0 e, 0 c)
  - Files: `src/renderer/src/screens/activity/NotificationsTab.tsx`, `src/renderer/src/screens/activity/NotificationsTabView.tsx` (new), `src/renderer/src/screens/activity/useNotificationsTab.ts` (new)
  - Depends on: P3.3, P3.49
  - Acceptance: the split acceptance in §3G; presenter-ratchet baseline lowered by one.
  - Verify: `npm test -- tests/renderer`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `refactor/split-notifications-tab`
  - Commit: `refactor(insights): split NotificationsTab into a hook and a presenter`

- [ ] P3.72 Split `screens/clients/ClientEditDialog.tsx`
  - Why: R-06 (512 lines; 1 q, 3 m, 0 e, 1 c)
  - Files: `src/renderer/src/screens/clients/ClientEditDialog.tsx`, `src/renderer/src/screens/clients/ClientEditDialogView.tsx` (new), `src/renderer/src/screens/clients/useClientEditDialog.ts` (new)
  - Depends on: P3.3, P3.49
  - Acceptance: the split acceptance in §3G; presenter-ratchet baseline lowered by one.
  - Verify: `npm test -- tests/renderer`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `refactor/split-client-edit-dialog`
  - Commit: `refactor(clients): split ClientEditDialog into a hook and a presenter`

- [ ] P3.73 Split `screens/compliance/DeadlineDialog.tsx`
  - Why: R-06 (376 lines; 2 q, 3 m, 0 e, 0 c)
  - Files: `src/renderer/src/screens/compliance/DeadlineDialog.tsx`, `src/renderer/src/screens/compliance/DeadlineDialogView.tsx` (new), `src/renderer/src/screens/compliance/useDeadlineDialog.ts` (new)
  - Depends on: P3.3, P3.49, P3.42
  - Acceptance: the split acceptance in §3G; presenter-ratchet baseline lowered by one.
  - Verify: `npm test -- tests/renderer`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `refactor/split-deadline-dialog`
  - Commit: `refactor(compliance): split DeadlineDialog into a hook and a presenter`

- [ ] P3.74 Split `screens/settings/VaultSection.tsx`
  - Why: R-06 (363 lines; 0 q, 5 m, 0 e, 0 c)
  - Files: `src/renderer/src/screens/settings/VaultSection.tsx`, `src/renderer/src/screens/settings/VaultSectionView.tsx` (new), `src/renderer/src/screens/settings/useVaultSection.ts` (new)
  - Depends on: P3.3, P3.49
  - Acceptance: the split acceptance in §3G; presenter-ratchet baseline lowered by one.
  - Verify: `npm test -- tests/renderer`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `refactor/split-vault-section`
  - Commit: `refactor(references): split VaultSection into a hook and a presenter`

- [ ] P3.75 Split the practice kit
  - Why: R-06 (329 lines; 1 q, 2 m, 2 e, 0 c)
  - Files: `src/renderer/src/screens/practice/kit.tsx`, `src/renderer/src/screens/practice/PracticeKitView.tsx` (new), `src/renderer/src/screens/practice/usePracticeKit.ts` (new)
  - Depends on: P3.3, P3.49, P3.30
  - Acceptance: the split acceptance in §3G; every component the kit exports keeps its name and props, so importers do not change; presenter-ratchet baseline lowered by one.
  - Verify: `npm test -- tests/renderer`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `refactor/split-practice-kit`
  - Commit: `refactor(references): split the practice kit into a hook and a presenter`

- [ ] P3.76 Split `screens/work/WipScreen.tsx`
  - Why: R-06 (309 lines; 2 q, 2 m, 0 e, 1 c)
  - Files: `src/renderer/src/screens/work/WipScreen.tsx`, `src/renderer/src/screens/work/WipScreenView.tsx` (new), `src/renderer/src/screens/work/useWipScreen.ts` (new)
  - Depends on: P3.3, P3.49, P2.21, P3.40
  - Acceptance: the split acceptance in §3G; presenter-ratchet baseline lowered by one.
  - Verify: `npm test -- tests/renderer`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `refactor/split-wip-screen`
  - Commit: `refactor(work): split WipScreen into a hook and a presenter`

- [ ] P3.77 Split `screens/assistant/AssistantScreen.tsx`
  - Why: R-06 (296 lines; 3 q, 2 m, 0 e, 0 c)
  - Files: `src/renderer/src/screens/assistant/AssistantScreen.tsx`, `src/renderer/src/screens/assistant/AssistantScreenView.tsx` (new), `src/renderer/src/screens/assistant/useAssistantScreen.ts` (new)
  - Depends on: P3.3, P3.49, P3.6
  - Acceptance: the split acceptance in §3G; presenter-ratchet baseline lowered by one.
  - Verify: `npm test -- tests/renderer`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `refactor/split-assistant-screen`
  - Commit: `refactor(integrations): split AssistantScreen into a hook and a presenter`

- [ ] P3.78 Split `screens/comms/TemplatesTab.tsx`
  - Why: R-06 (273 lines; 2 q, 3 m, 0 e, 0 c)
  - Files: `src/renderer/src/screens/comms/TemplatesTab.tsx`, `src/renderer/src/screens/comms/TemplatesTabView.tsx` (new), `src/renderer/src/screens/comms/useTemplatesTab.ts` (new)
  - Depends on: P3.3, P3.49
  - Acceptance: the split acceptance in §3G; presenter-ratchet baseline lowered by one.
  - Verify: `npm test -- tests/renderer`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `refactor/split-templates-tab`
  - Commit: `refactor(comms): split TemplatesTab into a hook and a presenter`

- [ ] P3.79 Split `screens/settings/EmailSection.tsx`
  - Why: R-06 (242 lines; 1 q, 4 m, 0 e, 0 c)
  - Files: `src/renderer/src/screens/settings/EmailSection.tsx`, `src/renderer/src/screens/settings/EmailSectionView.tsx` (new), `src/renderer/src/screens/settings/useEmailSection.ts` (new)
  - Depends on: P3.3, P3.49
  - Acceptance: the split acceptance in §3G; presenter-ratchet baseline lowered by one.
  - Verify: `npm test -- tests/renderer`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `refactor/split-email-section`
  - Commit: `refactor(comms): split EmailSection into a hook and a presenter`

- [ ] P3.80 Split `screens/work/ReceiptDialog.tsx`
  - Why: R-06 (183 lines; 3 q, 2 m, 0 e, 0 c)
  - Files: `src/renderer/src/screens/work/ReceiptDialog.tsx`, `src/renderer/src/screens/work/ReceiptDialogView.tsx` (new), `src/renderer/src/screens/work/useReceiptDialog.ts` (new)
  - Depends on: P3.3, P3.49, P3.40
  - Acceptance: the split acceptance in §3G; presenter-ratchet baseline lowered by one.
  - Verify: `npm test -- tests/renderer`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `refactor/split-receipt-dialog`
  - Commit: `refactor(work): split ReceiptDialog into a hook and a presenter`

- [ ] P3.81 Split `screens/security/OverviewTab.tsx`
  - Why: R-06 (176 lines; 1 q, 0 m, 4 e, 0 c)
  - Files: `src/renderer/src/screens/security/OverviewTab.tsx`, `src/renderer/src/screens/security/OverviewTabView.tsx` (new), `src/renderer/src/screens/security/useOverviewTab.ts` (new)
  - Depends on: P3.3, P3.49, P3.5
  - Acceptance: the split acceptance in §3G; presenter-ratchet baseline lowered by one.
  - Verify: `npm test -- tests/renderer`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `refactor/split-overview-tab`
  - Commit: `refactor(analytics): split OverviewTab into a hook and a presenter`

- [ ] P3.82 Split `screens/home/HomeScreen.tsx`
  - Why: R-06 (495 lines; 1 q, 0 m, 3 e, 0 c)
  - Files: `src/renderer/src/screens/home/HomeScreen.tsx`, `src/renderer/src/screens/home/HomeScreenView.tsx` (new), `src/renderer/src/screens/home/useHomeScreen.ts` (new)
  - Depends on: P3.3, P3.49, P3.18, P3.43
  - Acceptance: the split acceptance in §3G; presenter-ratchet baseline lowered by one.
  - Verify: `npm test -- tests/renderer`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `refactor/split-home-screen`
  - Commit: `refactor(insights): split HomeScreen into a hook and a presenter`

- [ ] P3.83 Split `screens/security/AuditLogTab.tsx`
  - Why: R-06 (338 lines; 2 q, 1 m, 0 e, 1 c)
  - Files: `src/renderer/src/screens/security/AuditLogTab.tsx`, `src/renderer/src/screens/security/AuditLogTabView.tsx` (new), `src/renderer/src/screens/security/useAuditLogTab.ts` (new)
  - Depends on: P3.3, P3.49, P3.5
  - Acceptance: the split acceptance in §3G; its raw `<table>` becomes `GlassTable` or meets its checklist (GAP-UI-07); presenter-ratchet baseline lowered by one.
  - Verify: `npm test -- tests/renderer`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `refactor/split-audit-log-tab`
  - Commit: `refactor(analytics): split AuditLogTab into a hook and a presenter`

- [ ] P3.84 Split `screens/compliance/OnboardingGapsScreen.tsx`
  - Why: R-06 (335 lines; 1 q, 3 m, 0 e, 0 c)
  - Files: `src/renderer/src/screens/compliance/OnboardingGapsScreen.tsx`, `src/renderer/src/screens/compliance/OnboardingGapsScreenView.tsx` (new), `src/renderer/src/screens/compliance/useOnboardingGapsScreen.ts` (new)
  - Depends on: P3.3, P3.49
  - Acceptance: the split acceptance in §3G; presenter-ratchet baseline lowered by one.
  - Verify: `npm test -- tests/renderer`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `refactor/split-onboarding-gaps-screen`
  - Commit: `refactor(compliance): split OnboardingGapsScreen into a hook and a presenter`

- [ ] P3.85 Split `screens/practice/AuthorisationDialog.tsx`
  - Why: R-06 (327 lines; 0 q, 3 m, 0 e, 1 c)
  - Files: `src/renderer/src/screens/practice/AuthorisationDialog.tsx`, `src/renderer/src/screens/practice/AuthorisationDialogView.tsx` (new), `src/renderer/src/screens/practice/useAuthorisationDialog.ts` (new)
  - Depends on: P3.3, P3.49
  - Acceptance: the split acceptance in §3G; presenter-ratchet baseline lowered by one.
  - Verify: `npm test -- tests/renderer`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `refactor/split-authorisation-dialog`
  - Commit: `refactor(references): split AuthorisationDialog into a hook and a presenter`

- [ ] P3.86 Split `screens/clients/tabs/OverviewTab.tsx`
  - Why: R-06 (292 lines; 4 q, 0 m, 0 e, 0 c)
  - Files: `src/renderer/src/screens/clients/tabs/OverviewTab.tsx`, `src/renderer/src/screens/clients/tabs/OverviewTabView.tsx` (new), `src/renderer/src/screens/clients/tabs/useOverviewTab.ts` (new)
  - Depends on: P3.3, P3.49
  - Acceptance: the split acceptance in §3G; presenter-ratchet baseline lowered by one.
  - Verify: `npm test -- tests/renderer`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `refactor/split-overview-tab`
  - Commit: `refactor(clients): split OverviewTab into a hook and a presenter`

- [ ] P3.87 Split `screens/comms/LogDialog.tsx`
  - Why: R-06 (261 lines; 1 q, 3 m, 0 e, 0 c)
  - Files: `src/renderer/src/screens/comms/LogDialog.tsx`, `src/renderer/src/screens/comms/LogDialogView.tsx` (new), `src/renderer/src/screens/comms/useLogDialog.ts` (new)
  - Depends on: P3.3, P3.49
  - Acceptance: the split acceptance in §3G; presenter-ratchet baseline lowered by one.
  - Verify: `npm test -- tests/renderer`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `refactor/split-log-dialog`
  - Commit: `refactor(comms): split LogDialog into a hook and a presenter`

- [ ] P3.88 Split `screens/companies-house/ClientCompaniesHouseTab.tsx`
  - Why: R-06 (256 lines; 3 q, 0 m, 1 e, 0 c)
  - Files: `src/renderer/src/screens/companies-house/ClientCompaniesHouseTab.tsx`, `src/renderer/src/screens/companies-house/ClientCompaniesHouseTabView.tsx` (new), `src/renderer/src/screens/companies-house/useClientCompaniesHouseTab.ts` (new)
  - Depends on: P3.3, P3.49, P3.7
  - Acceptance: the split acceptance in §3G; presenter-ratchet baseline lowered by one.
  - Verify: `npm test -- tests/renderer`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `refactor/split-client-companies-house-tab`
  - Commit: `refactor(integrations): split ClientCompaniesHouseTab into a hook and a presenter`

- [ ] P3.89 Split `screens/practice/IdentifierDialog.tsx`
  - Why: R-06 (248 lines; 0 q, 4 m, 0 e, 0 c)
  - Files: `src/renderer/src/screens/practice/IdentifierDialog.tsx`, `src/renderer/src/screens/practice/IdentifierDialogView.tsx` (new), `src/renderer/src/screens/practice/useIdentifierDialog.ts` (new)
  - Depends on: P3.3, P3.49
  - Acceptance: the split acceptance in §3G; presenter-ratchet baseline lowered by one.
  - Verify: `npm test -- tests/renderer`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `refactor/split-identifier-dialog`
  - Commit: `refactor(references): split IdentifierDialog into a hook and a presenter`

- [ ] P3.90 Split `screens/settings/PeopleSection.tsx`
  - Why: R-06 (245 lines; 1 q, 3 m, 0 e, 0 c)
  - Files: `src/renderer/src/screens/settings/PeopleSection.tsx`, `src/renderer/src/screens/settings/PeopleSectionView.tsx` (new), `src/renderer/src/screens/settings/usePeopleSection.ts` (new)
  - Depends on: P3.3, P3.49
  - Acceptance: the split acceptance in §3G; presenter-ratchet baseline lowered by one.
  - Verify: `npm test -- tests/renderer`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `refactor/split-people-section`
  - Commit: `refactor(auth): split PeopleSection into a hook and a presenter`

- [ ] P3.91 Split `screens/work/TaskDialog.tsx`
  - Why: R-06 (222 lines; 2 q, 2 m, 0 e, 0 c)
  - Files: `src/renderer/src/screens/work/TaskDialog.tsx`, `src/renderer/src/screens/work/TaskDialogView.tsx` (new), `src/renderer/src/screens/work/useTaskDialog.ts` (new)
  - Depends on: P3.3, P3.49
  - Acceptance: the split acceptance in §3G; presenter-ratchet baseline lowered by one.
  - Verify: `npm test -- tests/renderer`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `refactor/split-task-dialog`
  - Commit: `refactor(work): split TaskDialog into a hook and a presenter`

- [ ] P3.92 Split `screens/import/PasswordsPanel.tsx`
  - Why: R-06 (213 lines; 0 q, 1 m, 0 e, 3 c)
  - Files: `src/renderer/src/screens/import/PasswordsPanel.tsx`, `src/renderer/src/screens/import/PasswordsPanelView.tsx` (new), `src/renderer/src/screens/import/usePasswordsPanel.ts` (new)
  - Depends on: P3.3, P3.49
  - Acceptance: the split acceptance in §3G; presenter-ratchet baseline lowered by one.
  - Verify: `npm test -- tests/renderer`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `refactor/split-passwords-panel`
  - Commit: `refactor(import): split PasswordsPanel into a hook and a presenter`

- [ ] P3.93 Split `screens/clients/QuickAddDialog.tsx`
  - Why: R-06 (198 lines; 3 q, 1 m, 0 e, 0 c)
  - Files: `src/renderer/src/screens/clients/QuickAddDialog.tsx`, `src/renderer/src/screens/clients/QuickAddDialogView.tsx` (new), `src/renderer/src/screens/clients/useQuickAddDialog.ts` (new)
  - Depends on: P3.3, P3.49
  - Acceptance: the split acceptance in §3G; presenter-ratchet baseline lowered by one.
  - Verify: `npm test -- tests/renderer`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `refactor/split-quick-add-dialog`
  - Commit: `refactor(clients): split QuickAddDialog into a hook and a presenter`

- [ ] P3.94 Split `screens/import/ImportFlow.tsx`
  - Why: R-06 (194 lines; 0 q, 0 m, 0 e, 4 c)
  - Files: `src/renderer/src/screens/import/ImportFlow.tsx`, `src/renderer/src/screens/import/ImportFlowView.tsx` (new), `src/renderer/src/screens/import/useImportFlow.ts` (new)
  - Depends on: P3.3, P3.49
  - Acceptance: the split acceptance in §3G; presenter-ratchet baseline lowered by one.
  - Verify: `npm test -- tests/renderer`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `refactor/split-import-flow`
  - Commit: `refactor(import): split ImportFlow into a hook and a presenter`

- [ ] P3.94a Reach the passwords panel whenever a workbook is chosen after an import
  - Why: `07_Onboarding_Corrections.md` §1, §8; GAP-15. `PasswordsPanel` is mounted only in the render after a commit, while the file token lives (`ImportFlow.tsx:173-183`); Settings → Import's button promises "load the passwords" but leads to a flow that needs another Import
  - Files: `src/renderer/src/screens/import/ImportFlow.tsx` (or `ImportFlowView.tsx` and `useImportFlow.ts` if P3.94 has run), `src/renderer/src/screens/import/ImportScreen.tsx`, `tests/renderer/import/screens.test.tsx`
  - Depends on: P1.1
  - Acceptance: `ImportFlow` takes an optional `imported: boolean` (ImportScreen passes `status.data.imported`; the wizard passes nothing); when it is true and a recognised file is chosen, the shell "The workbook's passwords" with `PasswordsPanel` shows under the report before Import is pressed, and still after the done panel; with no import in place the panel shows only after the commit, as today; every existing test id and the fold titles are unchanged; the renderer test covers the three cases.
  - Verify: `npm test -- tests/renderer/import`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `fix/passwords-panel-reachable`
  - Commit: `fix(import): reach the passwords panel whenever a workbook is chosen after an import`

- [ ] P3.95 Split the assistant kit
  - Why: R-06 (162 lines; 1 q, 2 m, 1 e, 0 c)
  - Files: `src/renderer/src/screens/assistant/kit.tsx`, `src/renderer/src/screens/assistant/AssistantKitView.tsx` (new), `src/renderer/src/screens/assistant/useAssistantKit.ts` (new)
  - Depends on: P3.3, P3.49, P3.6
  - Acceptance: the split acceptance in §3G; every component the kit exports keeps its name and props, so importers do not change; presenter-ratchet baseline lowered by one.
  - Verify: `npm test -- tests/renderer`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `refactor/split-assistant-kit`
  - Commit: `refactor(integrations): split the assistant kit into a hook and a presenter`

- [ ] P3.96 Split `screens/aml/AmlCheckDialog.tsx`
  - Why: R-06 (485 lines; 1 q, 2 m, 0 e, 0 c)
  - Files: `src/renderer/src/screens/aml/AmlCheckDialog.tsx`, `src/renderer/src/screens/aml/AmlCheckDialogView.tsx` (new), `src/renderer/src/screens/aml/useAmlCheckDialog.ts` (new)
  - Depends on: P3.3, P3.49
  - Acceptance: the split acceptance in §3G; presenter-ratchet baseline lowered by one.
  - Verify: `npm test -- tests/renderer`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `refactor/split-aml-check-dialog`
  - Commit: `refactor(aml): split AmlCheckDialog into a hook and a presenter`

- [ ] P3.97 Split `screens/clients/tabs/RegistersTab.tsx`
  - Why: R-06 (434 lines; 3 q, 0 m, 0 e, 0 c)
  - Files: `src/renderer/src/screens/clients/tabs/RegistersTab.tsx`, `src/renderer/src/screens/clients/tabs/RegistersTabView.tsx` (new), `src/renderer/src/screens/clients/tabs/useRegistersTab.ts` (new)
  - Depends on: P3.3, P3.49, P3.59
  - Acceptance: the split acceptance in §3G; presenter-ratchet baseline lowered by one.
  - Verify: `npm test -- tests/renderer`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `refactor/split-registers-tab`
  - Commit: `refactor(clients): split RegistersTab into a hook and a presenter`

- [ ] P3.98 Split `screens/work/WipDialog.tsx`
  - Why: R-06 (274 lines; 1 q, 2 m, 0 e, 0 c)
  - Files: `src/renderer/src/screens/work/WipDialog.tsx`, `src/renderer/src/screens/work/WipDialogView.tsx` (new), `src/renderer/src/screens/work/useWipDialog.ts` (new)
  - Depends on: P3.3, P3.49, P3.40
  - Acceptance: the split acceptance in §3G; presenter-ratchet baseline lowered by one.
  - Verify: `npm test -- tests/renderer`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `refactor/split-wip-dialog`
  - Commit: `refactor(work): split WipDialog into a hook and a presenter`

- [ ] P3.99 Split `screens/clients/PasteImportDialog.tsx`
  - Why: R-06 (262 lines; 1 q, 2 m, 0 e, 0 c)
  - Files: `src/renderer/src/screens/clients/PasteImportDialog.tsx`, `src/renderer/src/screens/clients/PasteImportDialogView.tsx` (new), `src/renderer/src/screens/clients/usePasteImportDialog.ts` (new)
  - Depends on: P3.3, P3.49
  - Acceptance: the split acceptance in §3G; presenter-ratchet baseline lowered by one.
  - Verify: `npm test -- tests/renderer`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `refactor/split-paste-import-dialog`
  - Commit: `refactor(clients): split PasteImportDialog into a hook and a presenter`

- [ ] P3.100 Split `components/licence/KeyEntry.tsx`
  - Why: R-06 (242 lines; 0 q, 3 m, 0 e, 0 c)
  - Files: `src/renderer/src/components/licence/KeyEntry.tsx`, `src/renderer/src/components/licence/KeyEntryView.tsx` (new), `src/renderer/src/components/licence/useKeyEntry.ts` (new)
  - Depends on: P3.3, P3.49
  - Acceptance: the split acceptance in §3G; presenter-ratchet baseline lowered by one.
  - Verify: `npm test -- tests/renderer`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `refactor/split-key-entry`
  - Commit: `refactor(licence): split KeyEntry into a hook and a presenter`

- [ ] P3.101 Split `screens/compliance/SubmissionDialog.tsx`
  - Why: R-06 (242 lines; 1 q, 2 m, 0 e, 0 c)
  - Files: `src/renderer/src/screens/compliance/SubmissionDialog.tsx`, `src/renderer/src/screens/compliance/SubmissionDialogView.tsx` (new), `src/renderer/src/screens/compliance/useSubmissionDialog.ts` (new)
  - Depends on: P3.3, P3.49
  - Acceptance: the split acceptance in §3G; presenter-ratchet baseline lowered by one.
  - Verify: `npm test -- tests/renderer`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `refactor/split-submission-dialog`
  - Commit: `refactor(compliance): split SubmissionDialog into a hook and a presenter`

- [ ] P3.102 Split `screens/settings/AccountSection.tsx`
  - Why: R-06 (205 lines; 1 q, 2 m, 0 e, 0 c)
  - Files: `src/renderer/src/screens/settings/AccountSection.tsx`, `src/renderer/src/screens/settings/AccountSectionView.tsx` (new), `src/renderer/src/screens/settings/useAccountSection.ts` (new)
  - Depends on: P3.3, P3.49
  - Acceptance: the split acceptance in §3G; presenter-ratchet baseline lowered by one.
  - Verify: `npm test -- tests/renderer`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `refactor/split-account-section`
  - Commit: `refactor(auth): split AccountSection into a hook and a presenter`

- [ ] P3.103 Split `components/recovery/UnlockApp.tsx`
  - Why: R-06 (176 lines; 1 q, 2 m, 0 e, 0 c)
  - Files: `src/renderer/src/components/recovery/UnlockApp.tsx`, `src/renderer/src/components/recovery/UnlockAppView.tsx` (new), `src/renderer/src/components/recovery/useUnlockApp.ts` (new)
  - Depends on: P3.3, P3.49
  - Acceptance: the split acceptance in §3G; presenter-ratchet baseline lowered by one.
  - Verify: `npm test -- tests/renderer`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `refactor/split-unlock-app`
  - Commit: `refactor(backup): split UnlockApp into a hook and a presenter`

- [ ] P3.104 Split `components/session/IdleWarning.tsx`
  - Why: R-06 (167 lines; 1 q, 0 m, 1 e, 1 c); GAP-UI-15 (shell component fetching data)
  - Files: `src/renderer/src/components/session/IdleWarning.tsx`, `src/renderer/src/components/session/IdleWarningView.tsx` (new), `src/renderer/src/components/session/useIdleWarning.ts` (new)
  - Depends on: P3.3, P3.49
  - Acceptance: the split acceptance in §3G; presenter-ratchet baseline lowered by one.
  - Verify: `npm test -- tests/renderer`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `refactor/split-idle-warning`
  - Commit: `refactor(auth): split IdleWarning into a hook and a presenter`

- [ ] P3.105 Split `components/system/DatabaseStatusBanner.tsx`
  - Why: R-06 (113 lines; 1 q, 0 m, 2 e, 0 c); GAP-UI-15 (shell component fetching data)
  - Files: `src/renderer/src/components/system/DatabaseStatusBanner.tsx`, `src/renderer/src/components/system/DatabaseStatusBannerView.tsx` (new), `src/renderer/src/components/system/useDatabaseStatusBanner.ts` (new)
  - Depends on: P3.3, P3.49, P3.20
  - Acceptance: the split acceptance in §3G; presenter-ratchet baseline lowered by one.
  - Verify: `npm test -- tests/renderer`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `refactor/split-database-status-banner`
  - Commit: `refactor(backup): split DatabaseStatusBanner into a hook and a presenter`

- [ ] P3.106 Split the work kit
  - Why: R-06 (355 lines; 2 q, 0 m, 0 e, 0 c)
  - Files: `src/renderer/src/screens/work/kit.tsx`, `src/renderer/src/screens/work/WorkKitView.tsx` (new), `src/renderer/src/screens/work/useWorkKit.ts` (new)
  - Depends on: P3.3, P3.49, P3.27
  - Acceptance: the split acceptance in §3G; every component the kit exports keeps its name and props, so importers do not change; presenter-ratchet baseline lowered by one.
  - Verify: `npm test -- tests/renderer`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `refactor/split-work-kit`
  - Commit: `refactor(work): split the work kit into a hook and a presenter`

- [ ] P3.107 Split `screens/risk/RiskScreen.tsx`
  - Why: R-06 (306 lines; 1 q, 1 m, 0 e, 0 c)
  - Files: `src/renderer/src/screens/risk/RiskScreen.tsx`, `src/renderer/src/screens/risk/RiskScreenView.tsx` (new), `src/renderer/src/screens/risk/useRiskScreen.ts` (new)
  - Depends on: P3.3, P3.49, P3.4
  - Acceptance: the split acceptance in §3G; presenter-ratchet baseline lowered by one.
  - Verify: `npm test -- tests/renderer`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `refactor/split-risk-screen`
  - Commit: `refactor(analytics): split RiskScreen into a hook and a presenter`

- [ ] P3.108 Split `screens/reports/ReportsScreen.tsx`
  - Why: R-06 (259 lines; 1 q, 1 m, 0 e, 0 c)
  - Files: `src/renderer/src/screens/reports/ReportsScreen.tsx`, `src/renderer/src/screens/reports/ReportsScreenView.tsx` (new), `src/renderer/src/screens/reports/useReportsScreen.ts` (new)
  - Depends on: P3.3, P3.49, P3.5, P3.41, P3.45
  - Acceptance: the split acceptance in §3G; its raw `<table>` becomes `GlassTable` or meets its checklist (GAP-UI-07); presenter-ratchet baseline lowered by one.
  - Verify: `npm test -- tests/renderer`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `refactor/split-reports-screen`
  - Commit: `refactor(analytics): split ReportsScreen into a hook and a presenter`

- [ ] P3.109 Split `screens/practice/ClientReferencesTab.tsx`
  - Why: R-06 (254 lines; 1 q, 1 m, 0 e, 0 c)
  - Files: `src/renderer/src/screens/practice/ClientReferencesTab.tsx`, `src/renderer/src/screens/practice/ClientReferencesTabView.tsx` (new), `src/renderer/src/screens/practice/useClientReferencesTab.ts` (new)
  - Depends on: P3.3, P3.49
  - Acceptance: the split acceptance in §3G; presenter-ratchet baseline lowered by one.
  - Verify: `npm test -- tests/renderer`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `refactor/split-client-references-tab`
  - Commit: `refactor(references): split ClientReferencesTab into a hook and a presenter`

- [ ] P3.110 Split `screens/work/ClientWorkTab.tsx`
  - Why: R-06 (253 lines; 1 q, 1 m, 0 e, 0 c)
  - Files: `src/renderer/src/screens/work/ClientWorkTab.tsx`, `src/renderer/src/screens/work/ClientWorkTabView.tsx` (new), `src/renderer/src/screens/work/useClientWorkTab.ts` (new)
  - Depends on: P3.3, P3.49, P3.39
  - Acceptance: the split acceptance in §3G; presenter-ratchet baseline lowered by one.
  - Verify: `npm test -- tests/renderer`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `refactor/split-client-work-tab`
  - Commit: `refactor(work): split ClientWorkTab into a hook and a presenter`

- [ ] P3.111 Split the import kit
  - Why: R-06 (247 lines; 1 q, 1 m, 0 e, 0 c)
  - Files: `src/renderer/src/screens/import/kit.tsx`, `src/renderer/src/screens/import/ImportKitView.tsx` (new), `src/renderer/src/screens/import/useImportKit.ts` (new)
  - Depends on: P3.3, P3.49
  - Acceptance: the split acceptance in §3G; every component the kit exports keeps its name and props, so importers do not change; presenter-ratchet baseline lowered by one.
  - Verify: `npm test -- tests/renderer`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `refactor/split-import-kit`
  - Commit: `refactor(import): split the import kit into a hook and a presenter`

- [ ] P3.111a Say in the report which exclusions are loaded later, and where
  - Why: `07_Onboarding_Corrections.md` §1, §8 (3); GAP-15. The report says passwords are "Never part of the import" while the panel loads them (`master-workbook.ts:775-776`); `ImportExclusion` carries only what, count and reason (`src/shared/contracts/import.ts:101-105`)
  - Files: `src/shared/contracts/import.ts`, `src/main/import/adapters/master-workbook.ts`, `src/main/import/core/project.ts`
  - Depends on: P1.1
  - Acceptance: `ImportExclusion` gains `later?: string` (where and how the data comes in later); Passwords: reason "Not written by the import. Loaded into the vault afterwards, from the workbook, once each client's permission is on record." with `later` "Import → The workbook's passwords (Settings → Import → Import again, or load the passwords)"; Login IDs: reason "Loaded into the vault with the passwords, not into the client record." with the same `later`; the unattributed-emails and historic-periods entries keep their reasons and no `later` until Phase 5; the `what` values are unchanged (`tests/main/import/workbook.test.ts:127`).
  - Verify: `npm test -- tests/main/import`, `npm run typecheck`, `npm run lint`
  - Branch: `fix/report-held-wording`
  - Commit: `fix(import): say which exclusions are loaded later, and where`

- [ ] P3.111b Show "Held for later" and "Left out" apart in the report and the Markdown
  - Why: `07_Onboarding_Corrections.md` §4.3; GAP-15
  - Files: `src/renderer/src/screens/import/kit.tsx` (or `ImportKitView.tsx` after P3.111), `src/main/import/core/report.ts`, `tests/renderer/import/screens.test.tsx`
  - Depends on: P3.111a
  - Acceptance: the fold keeps its title "Not imported, and why" and test id `import-report-excluded` (`tests/renderer/import/screenshots.mjs:144`) and lists two groups — *Held for later* (every exclusion with `later`, each with its `later` sentence) and *Left out* (the rest); `renderMarkdown`'s "## Not imported" gets the same two sub-lists; no button or link inside the fold (the kit stays free of `navigate`); the renderer test asserts both headings and the `later` text.
  - Verify: `npm test -- tests/renderer/import tests/main/import`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `fix/report-held-wording`
  - Commit: `fix(import): show what is held for later apart from what is left out`

- [ ] P3.112 Split `screens/data/DataExplorer.tsx`
  - Why: R-06 (234 lines; 2 q, 0 m, 0 e, 0 c)
  - Files: `src/renderer/src/screens/data/DataExplorer.tsx`, `src/renderer/src/screens/data/DataExplorerView.tsx` (new), `src/renderer/src/screens/data/useDataExplorer.ts` (new)
  - Depends on: P3.3, P3.49
  - Acceptance: the split acceptance in §3G; presenter-ratchet baseline lowered by one.
  - Verify: `npm test -- tests/renderer`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `refactor/split-data-explorer`
  - Commit: `refactor(import): split DataExplorer into a hook and a presenter`

- [ ] P3.113 Split `screens/compliance/DeadlinesScreen.tsx`
  - Why: R-06 (233 lines; 2 q, 0 m, 0 e, 0 c)
  - Files: `src/renderer/src/screens/compliance/DeadlinesScreen.tsx`, `src/renderer/src/screens/compliance/DeadlinesScreenView.tsx` (new), `src/renderer/src/screens/compliance/useDeadlinesScreen.ts` (new)
  - Depends on: P3.3, P3.49
  - Acceptance: the split acceptance in §3G; presenter-ratchet baseline lowered by one.
  - Verify: `npm test -- tests/renderer`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `refactor/split-deadlines-screen`
  - Commit: `refactor(compliance): split DeadlinesScreen into a hook and a presenter`

- [ ] P3.114 Split `components/recovery/RestoreDialog.tsx`
  - Why: R-06 (223 lines; 0 q, 2 m, 0 e, 0 c)
  - Files: `src/renderer/src/components/recovery/RestoreDialog.tsx`, `src/renderer/src/components/recovery/RestoreDialogView.tsx` (new), `src/renderer/src/components/recovery/useRestoreDialog.ts` (new)
  - Depends on: P3.3, P3.49
  - Acceptance: the split acceptance in §3G; presenter-ratchet baseline lowered by one.
  - Verify: `npm test -- tests/renderer`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `refactor/split-restore-dialog`
  - Commit: `refactor(backup): split RestoreDialog into a hook and a presenter`

- [ ] P3.115 Split `screens/practice/LoginDialog.tsx`
  - Why: R-06 (208 lines; 0 q, 2 m, 0 e, 0 c)
  - Files: `src/renderer/src/screens/practice/LoginDialog.tsx`, `src/renderer/src/screens/practice/LoginDialogView.tsx` (new), `src/renderer/src/screens/practice/useLoginDialog.ts` (new)
  - Depends on: P3.3, P3.49
  - Acceptance: the split acceptance in §3G; presenter-ratchet baseline lowered by one.
  - Verify: `npm test -- tests/renderer`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `refactor/split-login-dialog`
  - Commit: `refactor(references): split LoginDialog into a hook and a presenter`

- [ ] P3.116 Split `screens/auth/SignInScreen.tsx`
  - Why: R-06 (195 lines; 1 q, 1 m, 0 e, 0 c)
  - Files: `src/renderer/src/screens/auth/SignInScreen.tsx`, `src/renderer/src/screens/auth/SignInScreenView.tsx` (new), `src/renderer/src/screens/auth/useSignInScreen.ts` (new)
  - Depends on: P3.3, P3.49
  - Acceptance: the split acceptance in §3G; presenter-ratchet baseline lowered by one.
  - Verify: `npm test -- tests/renderer`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `refactor/split-sign-in-screen`
  - Commit: `refactor(auth): split SignInScreen into a hook and a presenter`

- [ ] P3.117 Split `screens/auth/InviteFlow.tsx`
  - Why: R-06 (189 lines; 0 q, 2 m, 0 e, 0 c)
  - Files: `src/renderer/src/screens/auth/InviteFlow.tsx`, `src/renderer/src/screens/auth/InviteFlowView.tsx` (new), `src/renderer/src/screens/auth/useInviteFlow.ts` (new)
  - Depends on: P3.3, P3.49
  - Acceptance: the split acceptance in §3G; presenter-ratchet baseline lowered by one.
  - Verify: `npm test -- tests/renderer`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `refactor/split-invite-flow`
  - Commit: `refactor(auth): split InviteFlow into a hook and a presenter`

- [ ] P3.118 Split `screens/practice/VaultPanel.tsx`
  - Why: R-06 (179 lines; 0 q, 1 m, 0 e, 1 c)
  - Files: `src/renderer/src/screens/practice/VaultPanel.tsx`, `src/renderer/src/screens/practice/VaultPanelView.tsx` (new), `src/renderer/src/screens/practice/useVaultPanel.ts` (new)
  - Depends on: P3.3, P3.49
  - Acceptance: the split acceptance in §3G; presenter-ratchet baseline lowered by one.
  - Verify: `npm test -- tests/renderer`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `refactor/split-vault-panel`
  - Commit: `refactor(references): split VaultPanel into a hook and a presenter`

- [ ] P3.119 Split `screens/clients/dialogs/ContactDialog.tsx`
  - Why: R-06 (172 lines; 0 q, 2 m, 0 e, 0 c)
  - Files: `src/renderer/src/screens/clients/dialogs/ContactDialog.tsx`, `src/renderer/src/screens/clients/dialogs/ContactDialogView.tsx` (new), `src/renderer/src/screens/clients/dialogs/useContactDialog.ts` (new)
  - Depends on: P3.3, P3.49
  - Acceptance: the split acceptance in §3G; presenter-ratchet baseline lowered by one.
  - Verify: `npm test -- tests/renderer`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `refactor/split-contact-dialog`
  - Commit: `refactor(clients): split ContactDialog into a hook and a presenter`

- [ ] P3.120 Split `screens/setup/SetupWizard.tsx`
  - Why: R-06 (159 lines; 1 q, 1 m, 0 e, 0 c)
  - Files: `src/renderer/src/screens/setup/SetupWizard.tsx`, `src/renderer/src/screens/setup/SetupWizardView.tsx` (new), `src/renderer/src/screens/setup/useSetupWizard.ts` (new)
  - Depends on: P3.3, P3.49, P3.37
  - Acceptance: the split acceptance in §3G; presenter-ratchet baseline lowered by one.
  - Verify: `npm test -- tests/renderer`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `refactor/split-setup-wizard`
  - Commit: `refactor(auth): split SetupWizard into a hook and a presenter`

- [ ] P3.121 Split `screens/comms/Timeline.tsx`
  - Why: R-06 (157 lines; 0 q, 2 m, 0 e, 0 c)
  - Files: `src/renderer/src/screens/comms/Timeline.tsx`, `src/renderer/src/screens/comms/TimelineView.tsx` (new), `src/renderer/src/screens/comms/useTimeline.ts` (new)
  - Depends on: P3.3, P3.49
  - Acceptance: the split acceptance in §3G; presenter-ratchet baseline lowered by one.
  - Verify: `npm test -- tests/renderer`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `refactor/split-timeline`
  - Commit: `refactor(comms): split Timeline into a hook and a presenter`

- [ ] P3.122 Split `screens/work/BillingSettingsDialog.tsx`
  - Why: R-06 (154 lines; 1 q, 1 m, 0 e, 0 c)
  - Files: `src/renderer/src/screens/work/BillingSettingsDialog.tsx`, `src/renderer/src/screens/work/BillingSettingsDialogView.tsx` (new), `src/renderer/src/screens/work/useBillingSettingsDialog.ts` (new)
  - Depends on: P3.3, P3.49
  - Acceptance: the split acceptance in §3G; presenter-ratchet baseline lowered by one.
  - Verify: `npm test -- tests/renderer`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `refactor/split-billing-settings-dialog`
  - Commit: `refactor(work): split BillingSettingsDialog into a hook and a presenter`

- [ ] P3.123 Split `screens/data/IssuesScreen.tsx`
  - Why: R-06 (153 lines; 2 q, 0 m, 0 e, 0 c)
  - Files: `src/renderer/src/screens/data/IssuesScreen.tsx`, `src/renderer/src/screens/data/IssuesScreenView.tsx` (new), `src/renderer/src/screens/data/useIssuesScreen.ts` (new)
  - Depends on: P3.3, P3.49, P3.13
  - Acceptance: the split acceptance in §3G; presenter-ratchet baseline lowered by one.
  - Verify: `npm test -- tests/renderer`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `refactor/split-issues-screen`
  - Commit: `refactor(aml): split IssuesScreen into a hook and a presenter`

- [ ] P3.124 Split `screens/settings/FirmSection.tsx`
  - Why: R-06 (142 lines; 1 q, 1 m, 0 e, 0 c)
  - Files: `src/renderer/src/screens/settings/FirmSection.tsx`, `src/renderer/src/screens/settings/FirmSectionView.tsx` (new), `src/renderer/src/screens/settings/useFirmSection.ts` (new)
  - Depends on: P3.3, P3.49
  - Acceptance: the split acceptance in §3G; presenter-ratchet baseline lowered by one.
  - Verify: `npm test -- tests/renderer`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `refactor/split-firm-section`
  - Commit: `refactor(auth): split FirmSection into a hook and a presenter`

- [ ] P3.125 Split `screens/comms/CommunicationsScreen.tsx`
  - Why: R-06 (132 lines; 2 q, 0 m, 0 e, 0 c)
  - Files: `src/renderer/src/screens/comms/CommunicationsScreen.tsx`, `src/renderer/src/screens/comms/CommunicationsScreenView.tsx` (new), `src/renderer/src/screens/comms/useCommunicationsScreen.ts` (new)
  - Depends on: P3.3, P3.49
  - Acceptance: the split acceptance in §3G; presenter-ratchet baseline lowered by one.
  - Verify: `npm test -- tests/renderer`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `refactor/split-communications-screen`
  - Commit: `refactor(comms): split CommunicationsScreen into a hook and a presenter`

- [ ] P3.126 Split `screens/compliance/ClientDeadlinesTab.tsx`
  - Why: R-06 (123 lines; 1 q, 1 m, 0 e, 0 c)
  - Files: `src/renderer/src/screens/compliance/ClientDeadlinesTab.tsx`, `src/renderer/src/screens/compliance/ClientDeadlinesTabView.tsx` (new), `src/renderer/src/screens/compliance/useClientDeadlinesTab.ts` (new)
  - Depends on: P3.3, P3.49
  - Acceptance: the split acceptance in §3G; presenter-ratchet baseline lowered by one.
  - Verify: `npm test -- tests/renderer`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `refactor/split-client-deadlines-tab`
  - Commit: `refactor(compliance): split ClientDeadlinesTab into a hook and a presenter`

- [ ] P3.127 Split `screens/settings/AssistantSection.tsx`
  - Why: R-06 (119 lines; 1 q, 1 m, 0 e, 0 c)
  - Files: `src/renderer/src/screens/settings/AssistantSection.tsx`, `src/renderer/src/screens/settings/AssistantSectionView.tsx` (new), `src/renderer/src/screens/settings/useAssistantSection.ts` (new)
  - Depends on: P3.3, P3.49, P3.6
  - Acceptance: the split acceptance in §3G; presenter-ratchet baseline lowered by one.
  - Verify: `npm test -- tests/renderer`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `refactor/split-assistant-section`
  - Commit: `refactor(integrations): split AssistantSection into a hook and a presenter`

- [ ] P3.128 Split `screens/clients/dialogs/ServiceDialog.tsx`
  - Why: R-06 (116 lines; 0 q, 2 m, 0 e, 0 c)
  - Files: `src/renderer/src/screens/clients/dialogs/ServiceDialog.tsx`, `src/renderer/src/screens/clients/dialogs/ServiceDialogView.tsx` (new), `src/renderer/src/screens/clients/dialogs/useServiceDialog.ts` (new)
  - Depends on: P3.3, P3.49, P3.42
  - Acceptance: the split acceptance in §3G; presenter-ratchet baseline lowered by one.
  - Verify: `npm test -- tests/renderer`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `refactor/split-service-dialog`
  - Commit: `refactor(clients): split ServiceDialog into a hook and a presenter`

- [ ] P3.129 Split `screens/setup/VaultStep.tsx`
  - Why: R-06 (116 lines; 0 q, 2 m, 0 e, 0 c)
  - Files: `src/renderer/src/screens/setup/VaultStep.tsx`, `src/renderer/src/screens/setup/VaultStepView.tsx` (new), `src/renderer/src/screens/setup/useVaultStep.ts` (new)
  - Depends on: P3.3, P3.49
  - Acceptance: the split acceptance in §3G; presenter-ratchet baseline lowered by one.
  - Verify: `npm test -- tests/renderer`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `refactor/split-vault-step`
  - Commit: `refactor(auth): split VaultStep into a hook and a presenter`

- [ ] P3.130 Split `screens/companies-house/UpdateFromCompaniesHouseDialog.tsx`
  - Why: R-06 (106 lines; 1 q, 1 m, 0 e, 0 c)
  - Files: `src/renderer/src/screens/companies-house/UpdateFromCompaniesHouseDialog.tsx`, `src/renderer/src/screens/companies-house/UpdateFromCompaniesHouseDialogView.tsx` (new), `src/renderer/src/screens/companies-house/useUpdateFromCompaniesHouseDialog.ts` (new)
  - Depends on: P3.3, P3.49, P3.7
  - Acceptance: the split acceptance in §3G; its raw `<table>` becomes `GlassTable` or meets its checklist (GAP-UI-07); presenter-ratchet baseline lowered by one.
  - Verify: `npm test -- tests/renderer`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `refactor/split-update-from-companies-house-dialog`
  - Commit: `refactor(integrations): split UpdateFromCompaniesHouseDialog into a hook and a presenter`

- [ ] P3.131 Split `screens/settings/NotificationsSection.tsx`
  - Why: R-06 (106 lines; 1 q, 1 m, 0 e, 0 c)
  - Files: `src/renderer/src/screens/settings/NotificationsSection.tsx`, `src/renderer/src/screens/settings/NotificationsSectionView.tsx` (new), `src/renderer/src/screens/settings/useNotificationsSection.ts` (new)
  - Depends on: P3.3, P3.49
  - Acceptance: the split acceptance in §3G; presenter-ratchet baseline lowered by one.
  - Verify: `npm test -- tests/renderer`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `refactor/split-notifications-section`
  - Commit: `refactor(insights): split NotificationsSection into a hook and a presenter`

- [ ] P3.132 Split `screens/setup/DoneStep.tsx`
  - Why: R-06 (85 lines; 1 q, 1 m, 0 e, 0 c)
  - Files: `src/renderer/src/screens/setup/DoneStep.tsx`, `src/renderer/src/screens/setup/DoneStepView.tsx` (new), `src/renderer/src/screens/setup/useDoneStep.ts` (new)
  - Depends on: P3.3, P3.49
  - Acceptance: the split acceptance in §3G; presenter-ratchet baseline lowered by one.
  - Verify: `npm test -- tests/renderer`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `refactor/split-done-step`
  - Commit: `refactor(auth): split DoneStep into a hook and a presenter`

- [ ] P3.133 Split `screens/setup/FirmStep.tsx`
  - Why: R-06 (78 lines; 1 q, 1 m, 0 e, 0 c)
  - Files: `src/renderer/src/screens/setup/FirmStep.tsx`, `src/renderer/src/screens/setup/FirmStepView.tsx` (new), `src/renderer/src/screens/setup/useFirmStep.ts` (new)
  - Depends on: P3.3, P3.49
  - Acceptance: the split acceptance in §3G; presenter-ratchet baseline lowered by one.
  - Verify: `npm test -- tests/renderer`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `refactor/split-firm-step`
  - Commit: `refactor(auth): split FirmStep into a hook and a presenter`

- [ ] P3.134 Split the clients kit’s ui
  - Why: R-06 (346 lines; 0 q, 1 m, 0 e, 0 c)
  - Files: `src/renderer/src/screens/clients/kit/ui.tsx`, `src/renderer/src/screens/clients/kit/ClientKitUiView.tsx` (new), `src/renderer/src/screens/clients/kit/useClientKitUi.ts` (new)
  - Depends on: P3.3, P3.49, P3.31
  - Acceptance: the split acceptance in §3G; every component the kit exports keeps its name and props, so importers do not change; presenter-ratchet baseline lowered by one.
  - Verify: `npm test -- tests/renderer`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `refactor/split-client-kit-ui`
  - Commit: `refactor(clients): split the clients kit’s ui into a hook and a presenter`

- [ ] P3.135 Split `screens/about/AboutScreen.tsx`
  - Why: R-06 (337 lines; 1 q, 0 m, 0 e, 0 c)
  - Files: `src/renderer/src/screens/about/AboutScreen.tsx`, `src/renderer/src/screens/about/AboutScreenView.tsx` (new), `src/renderer/src/screens/about/useAboutScreen.ts` (new)
  - Depends on: P3.3, P3.49, P3.21
  - Acceptance: the split acceptance in §3G; presenter-ratchet baseline lowered by one.
  - Verify: `npm test -- tests/renderer`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `refactor/split-about-screen`
  - Commit: `refactor(release): split AboutScreen into a hook and a presenter`

- [ ] P3.136 Split the clients kit’s fields
  - Why: R-06 (311 lines; 1 q, 0 m, 0 e, 0 c)
  - Files: `src/renderer/src/screens/clients/kit/fields.tsx`, `src/renderer/src/screens/clients/kit/ClientKitFieldsView.tsx` (new), `src/renderer/src/screens/clients/kit/useClientKitFields.ts` (new)
  - Depends on: P3.3, P3.49, P3.31
  - Acceptance: the split acceptance in §3G; every component the kit exports keeps its name and props, so importers do not change; presenter-ratchet baseline lowered by one.
  - Verify: `npm test -- tests/renderer`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `refactor/split-client-kit-fields`
  - Commit: `refactor(clients): split the clients kit’s fields into a hook and a presenter`

- [ ] P3.137 Split `screens/calendar/CalendarScreen.tsx`
  - Why: R-06 (290 lines; 1 q, 0 m, 0 e, 0 c)
  - Files: `src/renderer/src/screens/calendar/CalendarScreen.tsx`, `src/renderer/src/screens/calendar/CalendarScreenView.tsx` (new), `src/renderer/src/screens/calendar/useCalendarScreen.ts` (new)
  - Depends on: P3.3, P3.49, P3.19
  - Acceptance: the split acceptance in §3G; its raw `<table>` becomes `GlassTable` or meets its checklist (GAP-UI-07); presenter-ratchet baseline lowered by one.
  - Verify: `npm test -- tests/renderer`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `refactor/split-calendar-screen`
  - Commit: `refactor(insights): split CalendarScreen into a hook and a presenter`

- [ ] P3.138 Split `screens/forecast/ForecastScreen.tsx`
  - Why: R-06 (265 lines; 1 q, 0 m, 0 e, 0 c)
  - Files: `src/renderer/src/screens/forecast/ForecastScreen.tsx`, `src/renderer/src/screens/forecast/ForecastScreenView.tsx` (new), `src/renderer/src/screens/forecast/useForecastScreen.ts` (new)
  - Depends on: P3.3, P3.49, P3.4, P3.39, P3.46
  - Acceptance: the split acceptance in §3G; its raw `<table>` becomes `GlassTable` or meets its checklist (GAP-UI-07); presenter-ratchet baseline lowered by one.
  - Verify: `npm test -- tests/renderer`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `refactor/split-forecast-screen`
  - Commit: `refactor(analytics): split ForecastScreen into a hook and a presenter`

- [ ] P3.139 Split the comms kit
  - Why: R-06 (232 lines; 1 q, 0 m, 0 e, 0 c)
  - Files: `src/renderer/src/screens/comms/kit.tsx`, `src/renderer/src/screens/comms/CommsKitView.tsx` (new), `src/renderer/src/screens/comms/useCommsKit.ts` (new)
  - Depends on: P3.3, P3.49, P3.27
  - Acceptance: the split acceptance in §3G; every component the kit exports keeps its name and props, so importers do not change; presenter-ratchet baseline lowered by one.
  - Verify: `npm test -- tests/renderer`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `refactor/split-comms-kit`
  - Commit: `refactor(comms): split the comms kit into a hook and a presenter`

- [ ] P3.140 Split `screens/compliance/AmlTab.tsx`
  - Why: R-06 (228 lines; 1 q, 0 m, 0 e, 0 c)
  - Files: `src/renderer/src/screens/compliance/AmlTab.tsx`, `src/renderer/src/screens/compliance/AmlTabView.tsx` (new), `src/renderer/src/screens/compliance/useAmlTab.ts` (new)
  - Depends on: P3.3, P3.49
  - Acceptance: the split acceptance in §3G; presenter-ratchet baseline lowered by one.
  - Verify: `npm test -- tests/renderer`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `refactor/split-aml-tab`
  - Commit: `refactor(compliance): split AmlTab into a hook and a presenter`

- [ ] P3.141 Split `screens/aml/IssuesTable.tsx`
  - Why: R-06 (214 lines; 0 q, 1 m, 0 e, 0 c)
  - Files: `src/renderer/src/screens/aml/IssuesTable.tsx`, `src/renderer/src/screens/aml/IssuesTableView.tsx` (new), `src/renderer/src/screens/aml/useIssuesTable.ts` (new)
  - Depends on: P3.3, P3.49
  - Acceptance: the split acceptance in §3G; presenter-ratchet baseline lowered by one.
  - Verify: `npm test -- tests/renderer`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `refactor/split-issues-table`
  - Commit: `refactor(aml): split IssuesTable into a hook and a presenter`

- [ ] P3.142 Split the aml kit
  - Why: R-06 (202 lines; 0 q, 1 m, 0 e, 0 c)
  - Files: `src/renderer/src/screens/aml/kit.tsx`, `src/renderer/src/screens/aml/AmlKitView.tsx` (new), `src/renderer/src/screens/aml/useAmlKit.ts` (new)
  - Depends on: P3.3, P3.49, P3.30
  - Acceptance: the split acceptance in §3G; every component the kit exports keeps its name and props, so importers do not change; presenter-ratchet baseline lowered by one.
  - Verify: `npm test -- tests/renderer`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `refactor/split-aml-kit`
  - Commit: `refactor(aml): split the aml kit into a hook and a presenter`

- [ ] P3.143 Split `screens/practice/PracticeScreen.tsx`
  - Why: R-06 (196 lines; 1 q, 0 m, 0 e, 0 c)
  - Files: `src/renderer/src/screens/practice/PracticeScreen.tsx`, `src/renderer/src/screens/practice/PracticeScreenView.tsx` (new), `src/renderer/src/screens/practice/usePracticeScreen.ts` (new)
  - Depends on: P3.3, P3.49
  - Acceptance: the split acceptance in §3G; presenter-ratchet baseline lowered by one.
  - Verify: `npm test -- tests/renderer`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `refactor/split-practice-screen`
  - Commit: `refactor(references): split PracticeScreen into a hook and a presenter`

- [ ] P3.144 Split `screens/clients/ClientFileScreen.tsx`
  - Why: R-06 (193 lines; 1 q, 0 m, 0 e, 0 c)
  - Files: `src/renderer/src/screens/clients/ClientFileScreen.tsx`, `src/renderer/src/screens/clients/ClientFileScreenView.tsx` (new), `src/renderer/src/screens/clients/useClientFileScreen.ts` (new)
  - Depends on: P3.3, P3.49, P3.17
  - Acceptance: the split acceptance in §3G; presenter-ratchet baseline lowered by one.
  - Verify: `npm test -- tests/renderer`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `refactor/split-client-file-screen`
  - Commit: `refactor(clients): split ClientFileScreen into a hook and a presenter`

- [ ] P3.145 Split `screens/compliance/ClientAmlTab.tsx`
  - Why: R-06 (172 lines; 1 q, 0 m, 0 e, 0 c)
  - Files: `src/renderer/src/screens/compliance/ClientAmlTab.tsx`, `src/renderer/src/screens/compliance/ClientAmlTabView.tsx` (new), `src/renderer/src/screens/compliance/useClientAmlTab.ts` (new)
  - Depends on: P3.3, P3.49
  - Acceptance: the split acceptance in §3G; presenter-ratchet baseline lowered by one.
  - Verify: `npm test -- tests/renderer`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `refactor/split-client-aml-tab`
  - Commit: `refactor(compliance): split ClientAmlTab into a hook and a presenter`

- [ ] P3.146 Split `screens/auth/people/InviteDialog.tsx`
  - Why: R-06 (167 lines; 0 q, 1 m, 0 e, 0 c)
  - Files: `src/renderer/src/screens/auth/people/InviteDialog.tsx`, `src/renderer/src/screens/auth/people/InviteDialogView.tsx` (new), `src/renderer/src/screens/auth/people/useInviteDialog.ts` (new)
  - Depends on: P3.3, P3.49
  - Acceptance: the split acceptance in §3G; presenter-ratchet baseline lowered by one.
  - Verify: `npm test -- tests/renderer`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `refactor/split-invite-dialog`
  - Commit: `refactor(auth): split InviteDialog into a hook and a presenter`

- [ ] P3.147 Split `screens/compliance/HmrcTab.tsx`
  - Why: R-06 (166 lines; 1 q, 0 m, 0 e, 0 c)
  - Files: `src/renderer/src/screens/compliance/HmrcTab.tsx`, `src/renderer/src/screens/compliance/HmrcTabView.tsx` (new), `src/renderer/src/screens/compliance/useHmrcTab.ts` (new)
  - Depends on: P3.3, P3.49
  - Acceptance: the split acceptance in §3G; presenter-ratchet baseline lowered by one.
  - Verify: `npm test -- tests/renderer`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `refactor/split-hmrc-tab`
  - Commit: `refactor(compliance): split HmrcTab into a hook and a presenter`

- [ ] P3.148 Split `screens/work/InvoicesTab.tsx`
  - Why: R-06 (157 lines; 1 q, 0 m, 0 e, 0 c)
  - Files: `src/renderer/src/screens/work/InvoicesTab.tsx`, `src/renderer/src/screens/work/InvoicesTabView.tsx` (new), `src/renderer/src/screens/work/useInvoicesTab.ts` (new)
  - Depends on: P3.3, P3.49
  - Acceptance: the split acceptance in §3G; presenter-ratchet baseline lowered by one.
  - Verify: `npm test -- tests/renderer`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `refactor/split-invoices-tab`
  - Commit: `refactor(work): split InvoicesTab into a hook and a presenter`

- [ ] P3.149 Split `screens/licence/LicenceScreen.tsx`
  - Why: R-06 (156 lines; 1 q, 0 m, 0 e, 0 c)
  - Files: `src/renderer/src/screens/licence/LicenceScreen.tsx`, `src/renderer/src/screens/licence/LicenceScreenView.tsx` (new), `src/renderer/src/screens/licence/useLicenceScreen.ts` (new)
  - Depends on: P3.3, P3.49
  - Acceptance: the split acceptance in §3G; presenter-ratchet baseline lowered by one.
  - Verify: `npm test -- tests/renderer`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `refactor/split-licence-screen`
  - Commit: `refactor(licence): split LicenceScreen into a hook and a presenter`

- [ ] P3.150 Split `screens/setup/PartnerStep.tsx`
  - Why: R-06 (155 lines; 0 q, 1 m, 0 e, 0 c)
  - Files: `src/renderer/src/screens/setup/PartnerStep.tsx`, `src/renderer/src/screens/setup/PartnerStepView.tsx` (new), `src/renderer/src/screens/setup/usePartnerStep.ts` (new)
  - Depends on: P3.3, P3.49
  - Acceptance: the split acceptance in §3G; presenter-ratchet baseline lowered by one.
  - Verify: `npm test -- tests/renderer`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `refactor/split-partner-step`
  - Commit: `refactor(auth): split PartnerStep into a hook and a presenter`

- [ ] P3.151 Split `screens/setup/LicenceStep.tsx`
  - Why: R-06 (151 lines; 0 q, 1 m, 0 e, 0 c)
  - Files: `src/renderer/src/screens/setup/LicenceStep.tsx`, `src/renderer/src/screens/setup/LicenceStepView.tsx` (new), `src/renderer/src/screens/setup/useLicenceStep.ts` (new)
  - Depends on: P3.3, P3.49
  - Acceptance: the split acceptance in §3G; presenter-ratchet baseline lowered by one.
  - Verify: `npm test -- tests/renderer`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `refactor/split-licence-step`
  - Commit: `refactor(auth): split LicenceStep into a hook and a presenter`

- [ ] P3.152 Split `screens/comms/ClientConversation.tsx`
  - Why: R-06 (146 lines; 1 q, 0 m, 0 e, 0 c)
  - Files: `src/renderer/src/screens/comms/ClientConversation.tsx`, `src/renderer/src/screens/comms/ClientConversationView.tsx` (new), `src/renderer/src/screens/comms/useClientConversation.ts` (new)
  - Depends on: P3.3, P3.49
  - Acceptance: the split acceptance in §3G; presenter-ratchet baseline lowered by one.
  - Verify: `npm test -- tests/renderer`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `refactor/split-client-conversation`
  - Commit: `refactor(comms): split ClientConversation into a hook and a presenter`

- [ ] P3.153 Split `screens/aml/IssueDialog.tsx`
  - Why: R-06 (139 lines; 0 q, 1 m, 0 e, 0 c)
  - Files: `src/renderer/src/screens/aml/IssueDialog.tsx`, `src/renderer/src/screens/aml/IssueDialogView.tsx` (new), `src/renderer/src/screens/aml/useIssueDialog.ts` (new)
  - Depends on: P3.3, P3.49
  - Acceptance: the split acceptance in §3G; presenter-ratchet baseline lowered by one.
  - Verify: `npm test -- tests/renderer`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `refactor/split-issue-dialog`
  - Commit: `refactor(aml): split IssueDialog into a hook and a presenter`

- [ ] P3.154 Split `screens/work/BillingScreen.tsx`
  - Why: R-06 (139 lines; 1 q, 0 m, 0 e, 0 c)
  - Files: `src/renderer/src/screens/work/BillingScreen.tsx`, `src/renderer/src/screens/work/BillingScreenView.tsx` (new), `src/renderer/src/screens/work/useBillingScreen.ts` (new)
  - Depends on: P3.3, P3.49, P3.12, P3.39
  - Acceptance: the split acceptance in §3G; presenter-ratchet baseline lowered by one.
  - Verify: `npm test -- tests/renderer`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `refactor/split-billing-screen`
  - Commit: `refactor(work): split BillingScreen into a hook and a presenter`

- [ ] P3.155 Split the compliance kit
  - Why: R-06 (133 lines; 0 q, 1 m, 0 e, 0 c)
  - Files: `src/renderer/src/screens/compliance/kit.tsx`, `src/renderer/src/screens/compliance/ComplianceKitView.tsx` (new), `src/renderer/src/screens/compliance/useComplianceKit.ts` (new)
  - Depends on: P3.3, P3.49
  - Acceptance: the split acceptance in §3G; every component the kit exports keeps its name and props, so importers do not change; presenter-ratchet baseline lowered by one.
  - Verify: `npm test -- tests/renderer`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `refactor/split-compliance-kit`
  - Commit: `refactor(compliance): split the compliance kit into a hook and a presenter`

- [ ] P3.156 Split `screens/work/TaskTable.tsx`
  - Why: R-06 (130 lines; 0 q, 1 m, 0 e, 0 c)
  - Files: `src/renderer/src/screens/work/TaskTable.tsx`, `src/renderer/src/screens/work/TaskTableView.tsx` (new), `src/renderer/src/screens/work/useTaskTable.ts` (new)
  - Depends on: P3.3, P3.49
  - Acceptance: the split acceptance in §3G; presenter-ratchet baseline lowered by one.
  - Verify: `npm test -- tests/renderer`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `refactor/split-task-table`
  - Commit: `refactor(work): split TaskTable into a hook and a presenter`

- [ ] P3.157 Split `screens/auth/people/ResetPasswordDialog.tsx`
  - Why: R-06 (124 lines; 0 q, 1 m, 0 e, 0 c)
  - Files: `src/renderer/src/screens/auth/people/ResetPasswordDialog.tsx`, `src/renderer/src/screens/auth/people/ResetPasswordDialogView.tsx` (new), `src/renderer/src/screens/auth/people/useResetPasswordDialog.ts` (new)
  - Depends on: P3.3, P3.49
  - Acceptance: the split acceptance in §3G; presenter-ratchet baseline lowered by one.
  - Verify: `npm test -- tests/renderer`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `refactor/split-reset-password-dialog`
  - Commit: `refactor(auth): split ResetPasswordDialog into a hook and a presenter`

- [ ] P3.158 Split `screens/clients/tabs/ContactsTab.tsx`
  - Why: R-06 (114 lines; 1 q, 0 m, 0 e, 0 c)
  - Files: `src/renderer/src/screens/clients/tabs/ContactsTab.tsx`, `src/renderer/src/screens/clients/tabs/ContactsTabView.tsx` (new), `src/renderer/src/screens/clients/tabs/useContactsTab.ts` (new)
  - Depends on: P3.3, P3.49
  - Acceptance: the split acceptance in §3G; presenter-ratchet baseline lowered by one.
  - Verify: `npm test -- tests/renderer`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `refactor/split-contacts-tab`
  - Commit: `refactor(clients): split ContactsTab into a hook and a presenter`

- [ ] P3.159 Split `screens/practice/ConsentDialog.tsx`
  - Why: R-06 (112 lines; 0 q, 1 m, 0 e, 0 c)
  - Files: `src/renderer/src/screens/practice/ConsentDialog.tsx`, `src/renderer/src/screens/practice/ConsentDialogView.tsx` (new), `src/renderer/src/screens/practice/useConsentDialog.ts` (new)
  - Depends on: P3.3, P3.49
  - Acceptance: the split acceptance in §3G; presenter-ratchet baseline lowered by one.
  - Verify: `npm test -- tests/renderer`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `refactor/split-consent-dialog`
  - Commit: `refactor(references): split ConsentDialog into a hook and a presenter`

- [ ] P3.160 Split `components/licence/LicenceBanner.tsx`
  - Why: R-06 (104 lines; 0 q, 0 m, 1 e, 0 c); GAP-UI-15 (shell component fetching data)
  - Files: `src/renderer/src/components/licence/LicenceBanner.tsx`, `src/renderer/src/components/licence/LicenceBannerView.tsx` (new), `src/renderer/src/components/licence/useLicenceBanner.ts` (new)
  - Depends on: P3.3, P3.49
  - Acceptance: the split acceptance in §3G; presenter-ratchet baseline lowered by one.
  - Verify: `npm test -- tests/renderer`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `refactor/split-licence-banner`
  - Commit: `refactor(licence): split LicenceBanner into a hook and a presenter`

- [ ] P3.161 Split `screens/work/ReceiptsTab.tsx`
  - Why: R-06 (98 lines; 1 q, 0 m, 0 e, 0 c)
  - Files: `src/renderer/src/screens/work/ReceiptsTab.tsx`, `src/renderer/src/screens/work/ReceiptsTabView.tsx` (new), `src/renderer/src/screens/work/useReceiptsTab.ts` (new)
  - Depends on: P3.3, P3.49
  - Acceptance: the split acceptance in §3G; presenter-ratchet baseline lowered by one.
  - Verify: `npm test -- tests/renderer`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `refactor/split-receipts-tab`
  - Commit: `refactor(work): split ReceiptsTab into a hook and a presenter`

- [ ] P3.162 Split `components/session/ReauthDialog.tsx`
  - Why: R-06 (93 lines; 0 q, 0 m, 0 e, 1 c)
  - Files: `src/renderer/src/components/session/ReauthDialog.tsx`, `src/renderer/src/components/session/ReauthDialogView.tsx` (new), `src/renderer/src/components/session/useReauthDialog.ts` (new)
  - Depends on: P3.3, P3.49
  - Acceptance: the split acceptance in §3G; presenter-ratchet baseline lowered by one.
  - Verify: `npm test -- tests/renderer`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `refactor/split-reauth-dialog`
  - Commit: `refactor(auth): split ReauthDialog into a hook and a presenter`

- [ ] P3.163 Split `screens/home/QuickActions.tsx`
  - Why: R-06 (89 lines; 0 q, 1 m, 0 e, 0 c)
  - Files: `src/renderer/src/screens/home/QuickActions.tsx`, `src/renderer/src/screens/home/QuickActionsView.tsx` (new), `src/renderer/src/screens/home/useQuickActions.ts` (new)
  - Depends on: P3.3, P3.49
  - Acceptance: the split acceptance in §3G; presenter-ratchet baseline lowered by one.
  - Verify: `npm test -- tests/renderer`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `refactor/split-quick-actions`
  - Commit: `refactor(insights): split QuickActions into a hook and a presenter`

- [ ] P3.164 Split `screens/auth/NewPasswordForm.tsx`
  - Why: R-06 (81 lines; 0 q, 1 m, 0 e, 0 c)
  - Files: `src/renderer/src/screens/auth/NewPasswordForm.tsx`, `src/renderer/src/screens/auth/NewPasswordFormView.tsx` (new), `src/renderer/src/screens/auth/useNewPasswordForm.ts` (new)
  - Depends on: P3.3, P3.49
  - Acceptance: the split acceptance in §3G; presenter-ratchet baseline lowered by one.
  - Verify: `npm test -- tests/renderer`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `refactor/split-new-password-form`
  - Commit: `refactor(auth): split NewPasswordForm into a hook and a presenter`

- [ ] P3.165 Split `screens/assistant/AssistantBriefing.tsx`
  - Why: R-06 (80 lines; 0 q, 0 m, 0 e, 1 c)
  - Files: `src/renderer/src/screens/assistant/AssistantBriefing.tsx`, `src/renderer/src/screens/assistant/AssistantBriefingView.tsx` (new), `src/renderer/src/screens/assistant/useAssistantBriefing.ts` (new)
  - Depends on: P3.3, P3.49, P3.6
  - Acceptance: the split acceptance in §3G; presenter-ratchet baseline lowered by one.
  - Verify: `npm test -- tests/renderer`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `refactor/split-assistant-briefing`
  - Commit: `refactor(integrations): split AssistantBriefing into a hook and a presenter`

- [ ] P3.166 Split `screens/data/ClientIssuesTab.tsx`
  - Why: R-06 (76 lines; 1 q, 0 m, 0 e, 0 c)
  - Files: `src/renderer/src/screens/data/ClientIssuesTab.tsx`, `src/renderer/src/screens/data/ClientIssuesTabView.tsx` (new), `src/renderer/src/screens/data/useClientIssuesTab.ts` (new)
  - Depends on: P3.3, P3.49
  - Acceptance: the split acceptance in §3G; presenter-ratchet baseline lowered by one.
  - Verify: `npm test -- tests/renderer`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `refactor/split-client-issues-tab`
  - Commit: `refactor(aml): split ClientIssuesTab into a hook and a presenter`

- [ ] P3.167 Split `screens/security/SignInHistory.tsx`
  - Why: R-06 (65 lines; 1 q, 0 m, 0 e, 0 c)
  - Files: `src/renderer/src/screens/security/SignInHistory.tsx`, `src/renderer/src/screens/security/SignInHistoryView.tsx` (new), `src/renderer/src/screens/security/useSignInHistory.ts` (new)
  - Depends on: P3.3, P3.49, P3.5
  - Acceptance: the split acceptance in §3G; presenter-ratchet baseline lowered by one.
  - Verify: `npm test -- tests/renderer`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `refactor/split-sign-in-history`
  - Commit: `refactor(analytics): split SignInHistory into a hook and a presenter`

- [ ] P3.168 Split `components/layout/TitleBar.tsx`
  - Why: R-06 (59 lines; 1 q, 0 m, 0 e, 0 c); GAP-UI-15 (shell component fetching data)
  - Files: `src/renderer/src/components/layout/TitleBar.tsx`, `src/renderer/src/components/layout/TitleBarView.tsx` (new), `src/renderer/src/components/layout/useTitleBar.ts` (new)
  - Depends on: P3.3, P3.49
  - Acceptance: the split acceptance in §3G; presenter-ratchet baseline lowered by one.
  - Verify: `npm test -- tests/renderer`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `refactor/split-title-bar`
  - Commit: `refactor(design): split TitleBar into a hook and a presenter`

- [ ] P3.169 Split `screens/work/OwedTab.tsx`
  - Why: R-06 (54 lines; 1 q, 0 m, 0 e, 0 c)
  - Files: `src/renderer/src/screens/work/OwedTab.tsx`, `src/renderer/src/screens/work/OwedTabView.tsx` (new), `src/renderer/src/screens/work/useOwedTab.ts` (new)
  - Depends on: P3.3, P3.49, P3.42
  - Acceptance: the split acceptance in §3G; presenter-ratchet baseline lowered by one.
  - Verify: `npm test -- tests/renderer`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `refactor/split-owed-tab`
  - Commit: `refactor(work): split OwedTab into a hook and a presenter`

### 3I. Closing Phase 3

- [ ] P3.170 Turn the presenter lint rule into an error
  - Why: R-06; `CLAUDE.md` "State Separation"
  - Files: `eslint.config.mjs`, `tests/renderer/presenter-ratchet.test.ts` (baseline fixed at 0)
  - Depends on: P3.169
  - Acceptance: lint fails on a presenter that imports data access or stores; the ratchet's baseline is 0.
  - Verify: `npm run lint`, `npm test -- tests/renderer/presenter-ratchet.test.ts`
  - Branch: `refactor/presenter-lint`
  - Commit: `refactor(design): make the presenter rule an error`

- [ ] P3.171 Hold renderer imports of logic from contracts at today's count
  - Why: D-02 (the renderer imports `invoiceTotals` and other logic through contracts, e.g. `contracts/work.ts:27`)
  - Files: `tests/shared/contract-reexports.test.ts` (new)
  - Depends on: P2.40
  - Acceptance: counts imports, from `@shared/contracts/*`, of names that P2.32–P2.39 moved to `@shared/domain`; fails if the count rises; splits lower it.
  - Verify: `npm test -- tests/shared/contract-reexports.test.ts`, `npm run lint`
  - Branch: `refactor/contract-logic-reexports`
  - Commit: `test(shared): hold logic imported through contracts at its current count`

- [ ] P3.172 Move the remaining logic imports to `@shared/domain`
  - Why: D-02
  - Files: rolling — the importer files the P3.171 test prints, three per row (P3.172a…)
  - Depends on: P3.171, P3.169
  - Acceptance: the P3.171 count is 0.
  - Verify: `npm test`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `refactor/contract-logic-reexports`
  - Commit: `refactor(<domain>): import shared rules from the domain module`

- [ ] P3.173 Remove the logic re-exports from the contracts
  - Why: D-02
  - Files: rolling — the contract files from P2.32–P2.39, three per row (P3.173a…), and `eslint.config.mjs` (forbid re-exports of logic) in the last row
  - Depends on: P3.172
  - Acceptance: contracts hold only types, flags, constants, labels and type guards; lint enforces it.
  - Verify: `npm test`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `refactor/contract-logic-reexports`
  - Commit: `refactor(shared): drop logic re-exports from the contracts`

- [ ] P3.174 Record the Phase 3 full check
  - Why: `CLAUDE.md` "Passes"
  - Files: `docs/PASSES.md`
  - Depends on: P3.173
  - Acceptance: a *Full check* row with a look at the smoke screenshots in Day and Night.
  - Verify: `npm run build`, `npm run smoke`
  - Branch: integration branch (record only)
  - Commit: `docs(passes): record the full check that closes phase 3`

---

## Phase 4 — Edge cases and integration testing

- [ ] P4.1 Test the secret scanner
  - Why: GAP-TRD-20; `CLAUDE.md` "Secrets and client data"
  - Files: `tests/repo/secret-scan.test.ts` (new)
  - Depends on: P3.174
  - Acceptance: in a temporary repository, each refused kind from P1.3 is refused with its reason, and the development key path is allowed.
  - Verify: `npm test -- tests/repo`, `npm run lint`
  - Branch: `test/repo-guards`
  - Commit: `test(repo): cover every case the secret scan refuses`

- [ ] P4.2 Run related tests in the pre-commit hook
  - Why: R-01; `CLAUDE.md` "Verification Gates"
  - Files: `.githooks/pre-commit`, `package.json` (`precommit`)
  - Depends on: P4.1
  - Acceptance: after the secret scan, typecheck and lint, the hook runs `vitest related --run` (under `scripts/electron-node.mjs`) on the staged source files; a failing related test refuses the commit.
  - Verify: stage a change to `src/shared/domain/money.ts` that breaks a test and confirm the commit is refused; `npm run lint`
  - Branch: `test/repo-guards`
  - Commit: `chore(repo): run related tests before each commit`

- [ ] P4.3 Measure coverage with floors on the security-critical folders
  - Why: R-13; GAP-TRD-24
  - Files: `package.json`, `package-lock.json` (`@vitest/coverage-v8`), `vitest.config.ts`
  - Depends on: P4.2
  - Acceptance: `npm test -- --coverage` reports coverage; thresholds for `src/main/access`, `src/main/security`, `src/main/db` and `src/shared/domain` are set to the measured figures rounded down to whole percent and recorded in `04_TRD.md` §12.2; CI fails below them.
  - Verify: `npm test -- --coverage`, `npm run typecheck`, `npm run lint`
  - Branch: `test/coverage-floors`
  - Commit: `test(repo): measure coverage with floors on security-critical code`

- [ ] P4.4 Test the three untested assistant channels
  - Why: R-13 (`assistant.cancelPull`, `assistant.conversation`, `assistant.deleteConversation` appear in no test)
  - Files: `tests/main/integrations/assistant.test.ts`
  - Depends on: P3.174
  - Acceptance: each channel's success path and its refusal for another person's conversation are tested.
  - Verify: `npm test -- tests/main/integrations`, `npm run lint`
  - Branch: `test/untested-channels`
  - Commit: `test(integrations): cover the untested assistant channels`

- [ ] P4.5 Test the two untested register removals
  - Why: R-13 (`clients.removeIncomeSource`, `clients.removePayrollYear`)
  - Files: `tests/main/clients/registers.test.ts`
  - Depends on: P4.4
  - Acceptance: removal, audit entry, partner-or-not rule and client access are tested for each.
  - Verify: `npm test -- tests/main/clients`, `npm run lint`
  - Branch: `test/untested-channels`
  - Commit: `test(clients): cover the untested register removals`

- [ ] P4.6 Test `companiesHouse.checkNow`, `email.microsoftSignIn` and `unlock.quit`
  - Why: R-13
  - Files: `tests/main/integrations/handlers.test.ts`, `tests/main/comms/email.test.ts`, `tests/main/backup/startup-and-system.test.ts`
  - Depends on: P4.5
  - Acceptance: each channel is called through the registry with its fakes and its result and refusals asserted.
  - Verify: `npm test -- tests/main/integrations tests/main/comms tests/main/backup`, `npm run lint`
  - Branch: `test/untested-channels`
  - Commit: `test(ipc): cover the last three untested channels`

- [ ] P4.7 Fail when a channel is named in no test
  - Why: R-13 (270 of 278 named at the baseline)
  - Files: `tests/contract.test.ts`
  - Depends on: P4.6
  - Acceptance: the test parses channel names from `src/shared/contracts/*.ts` and fails on any not found as a string literal in `tests/**` (the gap analysis's method).
  - Verify: `npm test -- tests/contract.test.ts`, `npm run lint`
  - Branch: `test/untested-channels`
  - Commit: `test(ipc): require every channel to be named in a test`

- [ ] P4.8 Test the design gallery screen
  - Why: R-13 (`screens/system` has no test beyond `slots.test.tsx`)
  - Files: `tests/renderer/design/gallery.test.tsx` (new)
  - Depends on: P3.174
  - Acceptance: the gallery renders every section in Day and Night with no console error; it stays dev-only (`routes.ts:133`, `devOnly: true`).
  - Verify: `npm test -- tests/renderer/design`, `npm run lint`
  - Branch: `test/gallery`
  - Commit: `test(design): cover the design gallery`

- [ ] P4.9 Prove logs and crash reports hold no secrets
  - Why: GAP-TRD-18 (secret-free logging untested)
  - Files: `tests/main/log-leak.test.ts` (new)
  - Depends on: P3.174
  - Acceptance: with a file logger in a temp folder, sign-in, a reveal, vault unlock, a backup, a recovery-sheet print and a failing handler run; no password, database key, recovery key, vault passphrase or sealed plaintext appears in `logs/` or `crash-reports/`; retention recorded in `04_TRD.md` §9.14.
  - Verify: `npm test -- tests/main/log-leak.test.ts`, `npm run lint`
  - Branch: `test/log-leak`
  - Commit: `test(system): prove logs and crash reports carry no secrets`

- [ ] P4.10 Measure handlers against a main-thread budget
  - Why: GAP-TRD-10 (asks for a main-thread budget in 06_Plan; SQLite and scrypt run on the main thread)
  - Files: `tests/main/performance.test.ts` (new)
  - Depends on: P3.174
  - Acceptance: at the 5,000-client scale of `tests/main/clients/list.test.ts`, plus 20,000 WIP entries, each list and summary read finishes within the budget (proposed 200 ms on CI hardware; the owner confirms and `04_TRD.md` records it); a slower read fails with its timing.
  - Verify: `npm test -- tests/main/performance.test.ts`, `npm run lint`
  - Branch: `test/main-thread-budget`
  - Commit: `test(app): hold list reads to a main-thread budget`

- [ ] P4.11 Add accessibility lint as a warning
  - Why: GAP-UI-11; PRD GAP-03
  - Files: `package.json`, `package-lock.json` (`eslint-plugin-jsx-a11y`), `eslint.config.mjs`
  - Depends on: P3.174
  - Acceptance: the recommended rules run on `src/renderer/**` as warnings; the warning count is recorded here as the starting point.
  - Verify: `npm run lint`, `npm run typecheck`
  - Branch: `test/a11y`
  - Commit: `test(design): add accessibility lint as warnings`

- [ ] P4.12 Clear the accessibility lint warnings and make them errors
  - Why: GAP-UI-11
  - Files: rolling — the files lint names, three per row (P4.12a…), and `eslint.config.mjs` in the last row
  - Depends on: P4.11
  - Acceptance: zero jsx-a11y warnings; the rules are errors.
  - Verify: `npm run lint`, `npm test -- tests/renderer`, `npx electron-vite build`, `npm run smoke`
  - Branch: `test/a11y`
  - Commit: `fix(design): clear the accessibility lint findings`

- [ ] P4.13 Scan every route for accessibility in the smoke test
  - Why: PRD GAP-03 (target: WCAG 2.2 AA, every route, Day and Night; metric M-07: 0 serious); GAP-UI-11
  - Files: `package.json`, `package-lock.json` (`@axe-core/playwright`), `e2e/smoke.mjs`
  - Depends on: P4.12
  - Acceptance: smoke runs the scan on each route in both modes and fails on a serious or critical violation; findings go to `test-results/smoke/`.
  - Verify: `npx electron-vite build`, `npm run smoke`
  - Branch: `test/a11y`
  - Commit: `test(design): scan every route for accessibility in the smoke test`

- [ ] P4.14 Check bare Node built-ins, preload imports and cycles in lint
  - Why: GAP-TRD-08 (bare built-ins in renderer and shared, preload → main, main-internal layering and cycles unchecked)
  - Files: `package.json`, `package-lock.json` (`eslint-plugin-import-x`, or record a plugin-free alternative), `eslint.config.mjs`
  - Depends on: P3.174
  - Acceptance: lint refuses `fs`/`path`-style bare built-ins in `src/renderer` and `src/shared`, any `@main/*` import from `src/preload`, and import cycles in `src/main`; any cycle found today is listed and fixed in P4.14a… rows.
  - Verify: `npm run lint`, `npm run typecheck`
  - Branch: `test/boundary-lint`
  - Commit: `test(repo): check built-ins, preload imports and cycles in lint`

- [ ] P4.15 Turn on the stricter TypeScript flags that already pass
  - Why: GAP-TRD-07 (no `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `noImplicitReturns`)
  - Files: `tsconfig.base.json`
  - Depends on: P3.174
  - Acceptance: each flag is tried; those with zero errors are turned on; the error counts of the others are recorded in `04_TRD.md` §3.2, with a task here per flag the owner wants to adopt.
  - Verify: `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `test/ts-strict`
  - Commit: `chore(repo): turn on the stricter TypeScript flags that already pass`

- [ ] P4.16 Type-check the scripts and the e2e driver
  - Why: GAP-TRD-07 (`.mjs` scripts and e2e not type-checked)
  - Files: `tsconfig.scripts.json` (new, `checkJs`), `package.json` (`typecheck` also runs it)
  - Depends on: P4.15
  - Acceptance: `scripts/**/*.mjs` and `e2e/**/*.mjs` are type-checked; findings fixed in P4.16a… rows.
  - Verify: `npm run typecheck`
  - Branch: `test/ts-strict`
  - Commit: `chore(repo): type-check the scripts and the e2e driver`

- [ ] P4.17 Hold file size and line length at today's level
  - Why: D-11 (no formatter or size rule; 2,792 lines over 160 characters, 327 over 250; 11 files over 800 lines)
  - Files: `tests/repo/size-ratchet.test.ts` (new)
  - Depends on: P4.1
  - Acceptance: the test fails if a file passes 800 lines or the count of lines over 250 characters rises (a test, not lint, so the pass criterion "no lint warnings" keeps meaning something).
  - Verify: `npm test -- tests/repo`, `npm run lint`
  - Branch: `test/repo-guards`
  - Commit: `test(repo): hold file size and line length at their current level`

- [ ] P4.18 Add an e2e flow runner
  - Why: R-13 (e2e drives no business flow, `e2e/smoke.mjs:66-126`); GAP-TRD-24
  - Files: `e2e/launch.mjs` (new; launch and sign-in helpers taken from `e2e/smoke.mjs`), `e2e/smoke.mjs`, `scripts/smoke.mjs` (`--flows` runs `e2e/flows/*.mjs` after the smoke test)
  - Depends on: P3.174
  - Acceptance: `npm run smoke` behaves as today; `npm run smoke -- --flows` also runs each flow with a fresh data folder.
  - Verify: `npx electron-vite build`, `npm run smoke`, `npm run smoke -- --flows`
  - Branch: `test/e2e-flows`
  - Commit: `test(release): add an e2e flow runner beside the smoke test`

- [ ] P4.19 E2E: issue an invoice and record its receipt
  - Why: R-13
  - Files: `e2e/flows/invoice-to-receipt.mjs` (new)
  - Depends on: P4.18
  - Acceptance: through the UI, a client is added, WIP recorded, billed, the draft issued, a receipt recorded; Billing's owed figure returns to zero.
  - Verify: `npx electron-vite build`, `npm run smoke -- --flows`
  - Branch: `test/e2e-flows`
  - Commit: `test(work): drive an invoice through to its receipt end to end`

- [ ] P4.20 E2E: mark a deadline filed and reopen it
  - Why: R-13
  - Files: `e2e/flows/deadline-filed.mjs` (new)
  - Depends on: P4.18
  - Acceptance: the deadline leaves the open list when filed, appears in the done view, and returns when reopened.
  - Verify: `npx electron-vite build`, `npm run smoke -- --flows`
  - Branch: `test/e2e-flows`
  - Commit: `test(compliance): file and reopen a deadline end to end`

- [ ] P4.21 E2E: record an AML check
  - Why: R-13
  - Files: `e2e/flows/aml-check.mjs` (new)
  - Depends on: P4.18
  - Acceptance: a check is recorded with an ID number; the client's AML status updates; the ID number shows masked until revealed under the P1.57 rule.
  - Verify: `npx electron-vite build`, `npm run smoke -- --flows`
  - Branch: `test/e2e-flows`
  - Commit: `test(aml): record an AML check end to end`

- [ ] P4.22 E2E: back up and restore
  - Why: R-13; `02_AppFlow.md` §13.3
  - Files: `e2e/flows/backup-restore.mjs` (new)
  - Depends on: P4.18
  - Acceptance: a backup is made, a client added, the backup restored; after the relaunch the client is gone and the earlier data is intact.
  - Verify: `npx electron-vite build`, `npm run smoke -- --flows`
  - Branch: `test/e2e-flows`
  - Commit: `test(backup): back up and restore end to end`

- [ ] P4.23 Run the flows in CI
  - Why: R-13; GAP-TRD-23
  - Files: `.github/workflows/build.yml`
  - Depends on: P4.22
  - Acceptance: the `checks` job runs `npm run smoke -- --flows`.
  - Verify: the pushed run passes the step
  - Branch: `test/e2e-flows`
  - Commit: `ci(build): run the e2e flows`

- [ ] P4.24 Run the checks on `windows-latest`
  - Why: GAP-TRD-22 (the Windows job has never run); PRD GAP-12
  - Files: `.github/workflows/build.yml`
  - Depends on: P4.23
  - Acceptance: `checks` runs on a matrix of `ubuntu-latest` and `windows-latest` on every push; both green on the integration branch.
  - Verify: `gh run list --workflow Build --limit 3` shows both legs green
  - Branch: `ci/windows-checks`
  - Commit: `ci(build): run the checks on Windows as well as Linux`

- [ ] P4.25 Smoke the packaged app on Windows with the sandbox on
  - Why: GAP-TRD-23 (smoke tests the unpackaged app, `--no-sandbox` as root)
  - Files: `e2e/launch.mjs` (launch a given executable when `AETERNA_SMOKE_EXE` is set, proposed name), `.github/workflows/build.yml` (the `windows` job runs smoke against `release/win-unpacked/AETERNA CRM.exe`)
  - Depends on: P4.24
  - Acceptance: the packaged app passes smoke on the Windows runner without `--no-sandbox`.
  - Verify: a `workflow_dispatch` run with installers passes the step
  - Branch: `ci/windows-checks`
  - Commit: `ci(release): smoke the packaged app on Windows with the sandbox on`

- [ ] P4.26 Keep `prebuild-install` out of the packaged app
  - Why: GAP-TRD-26
  - Files: `electron-builder.yml` (`files` exclusions)
  - Depends on: P3.174
  - Acceptance: `app.asar` holds no `prebuild-install` tree; the database module still loads.
  - Verify: Installer pass (`npm run dist:win:linux`), then list `app.asar` with `npx @electron/asar list`
  - Branch: `fix/asar-contents`
  - Commit: `fix(release): leave prebuild-install out of the packaged app`

- [ ] P4.27 Publish an SBOM with each installer
  - Why: GAP-TRD-04 (no SBOM)
  - Files: `.github/workflows/build.yml` (`npm sbom --omit dev --sbom-format cyclonedx` uploaded beside the installer)
  - Depends on: P4.25
  - Acceptance: the Windows run's download holds a CycloneDX file listing every shipped package.
  - Verify: a `workflow_dispatch` run produces the file
  - Branch: `ci/windows-checks`
  - Commit: `ci(release): publish an SBOM with each installer`

- [ ] P4.28 Hold the renderer bundle to a size budget
  - Why: R-14
  - Files: `scripts/release/bundle-budget.mjs` (new), `package.json` (`budget` script), `.github/workflows/build.yml`
  - Depends on: P3.47, P4.23
  - Acceptance: after the build, the script fails if the entry chunk or the chunk Home loads first exceeds its budget; budgets are the sizes measured after P3.43–P3.47 rounded up to the next 50 kB, recorded in `04_TRD.md` §12.
  - Verify: `npx electron-vite build`, `npm run budget`
  - Branch: `ci/bundle-budget`
  - Commit: `ci(build): hold the renderer bundle to a size budget`

- [ ] P4.29 Build the installer on the Windows runner and record it
  - Why: GAP-TRD-22 (installers so far only from the Linux cross-build)
  - Files: `docs/PASSES.md`
  - Depends on: P4.27
  - Acceptance: a `workflow_dispatch` run with installers is green; an *Installer* row records its run id, size and SHA-256.
  - Verify: `gh run list --workflow Build --limit 3`; download and check `SHA256SUMS.txt`
  - Branch: integration branch (record only)
  - Commit: `docs(passes): record the first Windows-built installer`

- [ ] P4.30 Write the real-Windows install, upgrade and uninstall checklist
  - Why: GAP-TRD-22, GAP-TRD-23; PRD GAP-12, GAP-13; the gap analysis's items that cannot be settled by reading (restore relaunch, asar integrity, install and upgrade, real Companies House and Ollama traffic)
  - Files: `docs/RELEASING.md` (new section)
  - Depends on: P4.29
  - Acceptance: a numbered checklist for Windows 10 and Windows 11 x64: clean install and the unsigned-installer prompt; first-run setup; data folder location; upgrade from the previous installer keeping data and taking the pre-upgrade copy (P1.22); restore and relaunch; an edited `app.asar` refused; key wrapping across accounts (P1.20); uninstall and what it leaves (`build/installer.nsh`); licence markers outside the data folder; Companies House check and stream against the live service; Ollama on loopback; printing and PDF; each with what to record.
  - Verify: `git diff --name-only` shows only `docs/**`
  - Branch: `docs/windows-checklist`
  - Commit: `docs(release): add the real-Windows install, upgrade and uninstall checklist`

- [ ] P4.31 Run the checklist on Windows 10 and Windows 11 and record it
  - Why: as P4.30
  - Files: `docs/PASSES.md`
  - Depends on: P4.30
  - Acceptance: an *Installer* row per Windows version with the result of each checklist item; any failure becomes a task here before release.
  - Verify: the checklist itself
  - Branch: integration branch (record only)
  - Commit: `docs(passes): record the real-Windows checklist runs`

- [ ] P4.32 Record the release-candidate full check and installer pass
  - Why: `CLAUDE.md` "Passes"; GAP-TRD-21 (green on the release commit)
  - Files: `docs/PASSES.md`
  - Depends on: every task above
  - Acceptance: on the release commit: CI green on both operating systems, a *Full check* row (`npm run build`, `npm run smoke -- --flows`, budget, coverage floors) and an *Installer* row.
  - Verify: `npm run build`, `npm run smoke -- --flows`, `npm run budget`, `npm test -- --coverage`, `npm run dist:win:linux`
  - Branch: integration branch (record only)
  - Commit: `docs(passes): record the release-candidate checks`

---

## Phase 5 — Import corrections (after P2.53)

The onboarding correction area specified in `docs/07_Onboarding_Corrections.md`: held email addresses and orphan logins behind password re-entry, historic periods kept as history, leaving clients or sheets out of an import on purpose, the workbook's logins reachable at any time, and the data-issues workbench. **No task here may start before P2.53 is ticked** (`CLAUDE.md`), and none before the owner decision it names (OD-19 to OD-24) is recorded in `07_Onboarding_Corrections.md` §11. Read `07_Onboarding_Corrections.md` before any of them; its section numbers are cited as §n. Tasks come in pairs where a table or channel and its tests would make four code files: the lettered task carries the tests and must be ticked before the next pair starts. Row types come from `schema.generated.ts` (P1.28), regenerated in the same task as each migration.

### 5A. Schema

- [ ] P5.1 Add the `import_held_rows` table (import migration 1003)
  - Why: §3.2, §7.1; PRD GAP-15
  - Files: `src/main/db/migrations/1000_import/1003_import_held_rows.ts` (new, proposed id), `src/main/db/migrations/1000_import/index.ts`, `src/main/db/schema.generated.ts` (regenerated)
  - Depends on: P2.53, OD-20
  - Acceptance: the table as §7.1 (STRICT; `kind` CHECK `email`/`login`; `status` CHECK `held`/`attributed`/`discarded`/`expired`; `payload_enc` with `encryptedCheck()`; `expires_on` with `dateCheck()`; the two table CHECKs tying `payload_enc` and `resolved_at` to `held`; UNIQUE `(source_system, external_key)`; `client_id` → `clients` ON DELETE CASCADE; `contact_id` → `client_contacts` ON DELETE SET NULL; `resolved_by`, `created_by`, `updated_by` → `users` SET NULL; indexes on `(status, expires_on)` and `(client_id) WHERE client_id IS NOT NULL`); `tests/main/migrate.test.ts` and `tests/main/schema.test.ts` pass; the generated types carry the new row.
  - Verify: `npm test -- tests/main/migrate.test.ts tests/main/schema.test.ts`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `feat/held-rows-schema`
  - Commit: `feat(import): add the import_held_rows table`

- [ ] P5.1a Describe `import_held_rows` in the data dictionary and the schema document
  - Why: `05_Schema.md` §4.3 rule 9 (`tests/main/import/explorer.test.ts:14`); §7.1
  - Files: `src/shared/contracts/import-dictionary.ts`; `docs/05_Schema.md` §6.10.4, §7.3, §8.3 — the document edits are not code files
  - Depends on: P5.1
  - Acceptance: a `TableSpec` under domain `imports`, grain "row the import held back", `browse: 'managers'`, `orderBy: 'expires_on'`, labels for `payload_enc` ("Held value (sealed)"), `external_key`, `client_ref`, `match_words`; the explorer shows the sealed column as "held" and never the value; `tests/main/import/explorer.test.ts` passes with the 'never' list unchanged; `05_Schema.md` gets the §6.10.4 entry in the per-table form, a §7.3 row and the `import_held_rows.payload` context in §8.3.
  - Verify: `npm test -- tests/main/import/explorer.test.ts`, `npm run typecheck`, `npm run lint`
  - Branch: `feat/held-rows-schema`
  - Commit: `feat(import): describe import_held_rows in the data dictionary`

- [ ] P5.2 Add `deadlines.historic` (compliance migration 0503)
  - Why: §3.3 (b), §6; PRD KL-19
  - Files: `src/main/db/migrations/0500_compliance/0503_deadline_historic.ts` (new, proposed id; 0502 is P1.39's), `src/main/db/migrations/0500_compliance/index.ts`, `src/main/db/schema.generated.ts` (regenerated)
  - Depends on: P2.53, OD-21
  - Acceptance: `ALTER TABLE deadlines ADD COLUMN historic INTEGER NOT NULL DEFAULT 0 CHECK (historic IN (0, 1))` (pattern `0410_client_registers.ts:47`) and `CREATE INDEX deadlines_historic ON deadlines(client_id, period_end) WHERE historic = 1`; existing rows read 0; the three status CHECKs and the UNIQUE key of `0501_compliance.ts:79-82` are untouched; migrate and schema tests pass.
  - Verify: `npm test -- tests/main/migrate.test.ts tests/main/schema.test.ts`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `feat/historic-periods`
  - Commit: `feat(compliance): add the historic flag to deadlines`

- [ ] P5.2a Describe `deadlines.historic` in the dictionary and the schema document
  - Why: `05_Schema.md` §4.3 rule 9; §6
  - Files: `src/shared/contracts/import-dictionary.ts`; `docs/05_Schema.md` §6.3.1 — the document edit is not a code file
  - Depends on: P5.2
  - Acceptance: the `deadlines` entry lists `historic` under `bools` with the label "Historic (no known outcome)"; the explorer shows Yes/No; `05_Schema.md` §6.3.1 gains the column, the index and the sentence "A historic row is open with no known outcome; it is hidden from every open list (`openWhere`)".
  - Verify: `npm test -- tests/main/import/explorer.test.ts`, `npm run typecheck`, `npm run lint`
  - Branch: `feat/historic-periods`
  - Commit: `feat(compliance): describe the historic flag`

### 5B. The pipeline: held rows, history, omission

- [ ] P5.3 Carry held email and orphan credential rows in the bundle
  - Why: §7.2; the rows are counted and dropped today (`src/main/import/adapters/master-workbook.ts:808-819`, `:756`)
  - Files: `src/main/import/core/canonical.ts`, `src/main/import/adapters/master-workbook.ts`, `tests/main/import/workbook.test.ts`
  - Depends on: P5.1a
  - Acceptance: `CanonicalBundle` gains `heldEmails: CanonicalHeldEmail[]` (key `email:<EMAIL_ID>`, source, `clientRef`, `matchWords`, and the sealed payload fields `address`, `nameOnRecord`, `matchedTo`, `action`, `source`, `notes`) and `heldLogins: CanonicalHeldLogin[]` (key `login:<CRED_ID>`, `clientRef`, `platform`, `loginId`, `lastVerified`, `notes` — no password field exists on the type); an unattributed `Email_Directory` row goes to `heldEmails` instead of only being counted; an orphan `Credentials` row goes to `heldLogins` and still raises its `orphan_row` finding; the `excluded` counts and `what` values are unchanged (`workbook.test.ts:127`); the fixture yields one held email and one orphan login; a test asserts `JSON.stringify(bundle.heldLogins)` contains no password from the fixture.
  - Verify: `npm test -- tests/main/import/workbook.test.ts`, `npm run typecheck`, `npm run lint`
  - Branch: `feat/held-rows-pipeline`
  - Commit: `feat(import): carry held email and orphan credential rows in the bundle`

- [ ] P5.4 Write held rows through the engine, and keep undo whole
  - Why: §2 (5), §7.2; `engine.ts:598-610` would otherwise refuse an undo after any triage
  - Files: `src/main/import/core/project.ts`, `src/main/import/core/engine.ts`, `tests/main/import/engine.test.ts`
  - Depends on: P5.3
  - Acceptance: `import_held_rows` joins `EntityTable` and `TABLE_ORDER` after `data_issues`; one intent per held row with `match: ['source_system', 'external_key']`, `policy: 'insert_only'`, `payload_enc` as a `$sealed` token with context `import_held_rows.payload`, `expires_on` = plan date + `HELD_RETENTION_DAYS`, status `held`; the engine seals the payload at commit and the plan, snapshot and fingerprint hold only the hash mark (`engine.ts:123-129`); undo excludes the table from `settleRemovedRecord` (`:631`); a per-table bookkeeping set makes `status`, `payload_enc`, `client_id`, `contact_id`, `resolved_at`, `resolved_by` invisible to the "changed after the import" check; `DERIVED_ROWS` gains `import_held_rows: '1 = 1'`; tests: a commit writes the rows, a discard then an undo succeeds and deletes them, a re-import inserts nothing for a row already held, discarded or attributed.
  - Verify: `npm test -- tests/main/import`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `feat/held-rows-pipeline`
  - Commit: `feat(import): write held rows through the engine and undo them with the batch`

- [ ] P5.5 Import archived open periods as historic deadlines, and say so in the report
  - Why: §6; `project.ts:216-219` drops them today; PRD KL-19
  - Files: `src/main/import/core/project.ts`, `src/main/import/core/report.ts`, `tests/main/import/workbook.test.ts`
  - Depends on: P5.2a, P3.111a
  - Acceptance: an archived, open period produces the ordinary `deadlines` intent with `historic: 1` (origin `imported`, status `open`, `done_at` null); the "Historic periods" exclusion becomes a *Held for later* line ("Imported as history on each client's file, hidden from the worklist", with `later` set); the *Open deadlines already past their due date* insight (`report.ts:108-119`) excludes historic periods; the fixture's archived open rows land in `deadlines` with `historic = 1` and never in the open list; `due_date_differs_from_rule` is still not raised for them.
  - Verify: `npm test -- tests/main/import/workbook.test.ts`, `npm run typecheck`, `npm run lint`
  - Branch: `feat/historic-periods`
  - Commit: `feat(import): import archived open periods as history`

- [ ] P5.6 Accept an omission set on preview and replay it at commit
  - Why: §5; the preview request takes only `{ token }` (`src/shared/contracts/import.ts:293`) and the selection replays only `today` (`service.ts:102`, `:118`)
  - Files: `src/shared/contracts/import.ts`, `src/main/import/service.ts`, `src/main/import/selections.ts`
  - Depends on: P2.53, OD-22
  - Acceptance: `import.preview` takes `{ token, omit?: { clientKeys?: string[]; sheets?: string[] } }` (≤ 500 keys, ≤ 20 sheets, a sheet in `REQUIRED_SHEETS` refused `invalid`); `ImportRunOptions` carries `omit`; `Selection.preview` stores it and `commit` replays it; `ImportReport` gains `leftOut: { clientKeys: string[]; sheets: string[]; cascade: Array<{ table: string; label: string; count: number }> }`; a commit after a preview with a different omission set is refused `conflict` like a changed fingerprint.
  - Verify: `npm test -- tests/main/import/ipc.test.ts`, `npm run typecheck`, `npm run lint`
  - Branch: `feat/import-omission`
  - Commit: `feat(import): accept an omission set on preview and replay it at commit`

- [ ] P5.7 Apply the omission in the adapter and the projector, and bind it into the fingerprint
  - Why: §5; the fingerprint covers ops only (`engine.ts:376-381`)
  - Files: `src/main/import/adapters/master-workbook.ts`, `src/main/import/core/project.ts`, `src/main/import/core/engine.ts`
  - Depends on: P5.6
  - Acceptance: `ExtractOptions` gains `skipSheets`: a skipped sheet is not read, so none of its rows, findings or held rows exist; `ProjectOptions` gains `omitClientKeys`: the client intent and every intent whose client token is in the set are dropped and counted per table into `projection.leftOut.cascade`; `planImport(db, sourceSystem, intents, { omitted })` updates the hash with `stable(omitted)` after the ops, so two previews that differ only in the omission set have different fingerprints.
  - Verify: `npm test -- tests/main/import`, `npm run typecheck`, `npm run lint`
  - Branch: `feat/import-omission`
  - Commit: `feat(import): leave chosen clients and sheets out of a plan, bound into the fingerprint`

- [ ] P5.8 Report what is left out, and record it on the batch and in the audit log
  - Why: §5
  - Files: `src/main/import/core/report.ts`, `src/main/import/core/engine.ts`, `tests/main/import/workbook.test.ts`
  - Depends on: P5.7
  - Acceptance: the report and the Markdown gain *Left out on purpose* ("n clients and k sheets; this also leaves out …" from the cascade; "Run the import again without them to bring them in: only what is missing is added"); `commitImport` writes `omitted` into `import_batches.stats_json` and into the `import.commit` audit entry's `after`; `importStatus` returns each batch's `omitted`; the test commits with one client left out, then re-imports without the omission and sees exactly that client's rows inserted and nothing else changed.
  - Verify: `npm test -- tests/main/import/workbook.test.ts`, `npm run typecheck`, `npm run lint`
  - Branch: `feat/import-omission`
  - Commit: `feat(import): report and record what an import left out on purpose`

- [ ] P5.9 Pin the omission rules in the engine and IPC tests
  - Why: §5; `tests/main/import/engine.test.ts:57-66` pins the fingerprint today
  - Files: `tests/main/import/engine.test.ts`, `tests/main/import/ipc.test.ts`
  - Depends on: P5.8
  - Acceptance: same intents, different `omitted` → different fingerprints; a required sheet in `sheets` is refused `invalid` with field `sheets`; a manager may preview with an omission, only a partner commits it; the done result and the batch list carry it.
  - Verify: `npm test -- tests/main/import`, `npm run typecheck`, `npm run lint`
  - Branch: `feat/import-omission`
  - Commit: `test(import): pin the omission rules`

### 5C. History in the compliance domain

- [ ] P5.10 Hide historic rows from every open list and give the client file its own list
  - Why: §6; every overdue figure goes through `openWhere()` (`src/main/records/compliance/deadlines.ts:218-248`)
  - Files: `src/main/records/compliance/deadlines.ts`, `src/shared/contracts/compliance.ts`, `tests/main/compliance/deadlines.test.ts`
  - Depends on: P5.2a
  - Acceptance: `openWhere()` adds `d.historic = 0`, as does the client file's open query (`:395`); `DeadlineRow` gains `historic: boolean` and `ClientDeadlines` gains `historic: DeadlineRow[]` (the client's rows with `historic = 1`, oldest first); `toRow` gives a historic row `urgency: null`; `countOpenDeadlines` still equals `openDeadlines().length`; tests: a historic row is in none of the open lists, the summary, the notifications scan or Home's counts, and is in the client file's historic list.
  - Verify: `npm test -- tests/main/compliance tests/main/insights`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `feat/historic-periods`
  - Commit: `feat(compliance): hide historic periods from the open lists and list them on the client file`

- [ ] P5.11 Show a historic row as "Historic" with no overdue tone
  - Why: §6; `statusWords` falls back to "Upcoming" and `DueCell` to "Not needed" for anything unknown (`screens/compliance/kit.tsx:41-45`, `:57-68`)
  - Files: `src/renderer/src/screens/compliance/kit.tsx`, `src/renderer/src/screens/compliance/DeadlineTable.tsx`, `tests/renderer/compliance/screens.test.tsx`
  - Depends on: P5.10
  - Acceptance: `statusWords` → "Historic" (neutral tone, dot and word); `DueCell` → "No filing date recorded" and never the danger tone; the table sorts historic rows after open ones; the test renders one.
  - Verify: `npm test -- tests/renderer/compliance`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `feat/historic-periods`
  - Commit: `feat(compliance): show historic periods as history`

- [ ] P5.12 A Historic periods card on the client file
  - Why: §6; the tab has only Open and Done cards (`ClientDeadlinesTab.tsx:92-119`)
  - Files: `src/renderer/src/screens/compliance/ClientDeadlinesTab.tsx` (or its presenter, if §3H has split it), `tests/renderer/compliance/screens.test.tsx`
  - Depends on: P5.11
  - Acceptance: a third `GlassCard` "Historic periods" fed by `d.historic`, same `DeadlineTable` and `DeadlineDialog`, shown only when non-empty, with the sentence "Periods the master workbook listed with no outcome. They are not on the worklist."; a no-longer client shows it too.
  - Verify: `npm test -- tests/renderer/compliance`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `feat/historic-periods`
  - Commit: `feat(compliance): add the historic periods card to the client file`

- [ ] P5.13 `deadlines.setHistoric`: treat a period as live work, or as history
  - Why: §6 "Changing"
  - Files: `src/shared/contracts/compliance.ts`, `src/main/records/compliance/deadlines.ts`, `src/main/ipc/compliance.ts`
  - Depends on: P5.10
  - Acceptance: channel `deadlines.setHistoric: ChannelSpec<{ id: number; historic: boolean }, DeadlineRow>` (write); manager or above with client access; refused `conflict` on a row that is not open; audited `deadlines.setHistoric` with before/after `historic`; clearing the flag brings the row into the open lists at once (overdue if it is).
  - Verify: `npm test -- tests/main/compliance`, `npm run typecheck`, `npm run lint`
  - Branch: `feat/historic-periods`
  - Commit: `feat(compliance): treat a period as live work or as history`

- [ ] P5.13a The two actions in the deadline dialog
  - Why: §6
  - Files: `src/renderer/src/screens/compliance/DeadlineDialog.tsx` (or its presenter and hook after §3H), `tests/renderer/compliance/screens.test.tsx`
  - Depends on: P5.13
  - Acceptance: a historic row's dialog offers **Treat as live work** beside Mark filed and Not needed; an open live row's dialog offers **Treat as history** (managers and partners); both confirm with `useConfirm` and call `deadlines.setHistoric`; `ReadOnlyNote` as the other actions.
  - Verify: `npm test -- tests/renderer/compliance`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `feat/historic-periods`
  - Commit: `feat(compliance): offer treat-as-live and treat-as-history in the deadline dialog`

- [ ] P5.14 Clear the flag when a historic row is filed or not needed
  - Why: §6 ("Historic" means exactly "open, outcome unknown")
  - Files: `src/main/records/compliance/deadlines.ts`, `tests/main/compliance/deadlines.test.ts`
  - Depends on: P5.13
  - Acceptance: `markFiled` and `markNotNeeded` set `historic = 0` in the same UPDATE; `reopen` leaves it 0; a test files a historic row and sees it in the done list with the flag cleared.
  - Verify: `npm test -- tests/main/compliance`, `npm run typecheck`, `npm run lint`
  - Branch: `feat/historic-periods`
  - Commit: `fix(compliance): clear the historic flag when a period is filed or not needed`

- [ ] P5.15 `deadlines.sweep`: file, archive or leave the old open periods in bulk
  - Why: §6.4; 343 open imported periods already past due in the real preview
  - Files: `src/shared/contracts/compliance.ts`, `src/main/records/compliance/sweep.ts` (new), `src/main/ipc/compliance.ts`
  - Depends on: P5.14
  - Acceptance: `deadlines.sweep: ChannelSpec<{ kind: DeadlineKind; olderThanDays: number; action: 'file_on_due_date' | 'historic'; preview?: true }, { matched: number; changed: number }>` (write; partner only); it selects open, non-historic rows of that kind with `origin = 'imported'` and `due_date` more than `olderThanDays` before today for live clients; `preview: true` only counts; `file_on_due_date` marks each filed with `done_on = due_date` and reference null; `historic` sets the flag; one audit entry per row (`deadlines.sweep`) plus one summary with counts; caps at 5,000 rows per call.
  - Verify: `npm test -- tests/main/compliance`, `npm run typecheck`, `npm run lint`
  - Branch: `feat/deadline-sweep`
  - Commit: `feat(compliance): sweep old open imported periods in bulk`

- [ ] P5.15a Sweep tests, and resolve the matching import issues
  - Why: §6.4; the workbook's own "passed with no filing date" issues point at the same rows
  - Files: `src/main/records/compliance/sweep.ts`, `tests/main/compliance/sweep.test.ts` (new)
  - Depends on: P5.15
  - Acceptance: after a sweep, every `data_issues` row with `source = 'import'`, `entity = 'deadline'` and the swept row's workbook id as `entity_id` is resolved through `resolveIssue` (`src/main/access/issues.ts:79`); tests cover the preview count, both actions, the live-client and origin filters, the cap, and the audit entries.
  - Verify: `npm test -- tests/main/compliance/sweep.test.ts tests/main/aml/issues.test.ts`, `npm run typecheck`, `npm run lint`
  - Branch: `feat/deadline-sweep`
  - Commit: `test(compliance): pin the sweep and its issue resolution`

### 5D. Held rows: service and channels

- [ ] P5.16 The held-rows service: summary and masked list
  - Why: §7.3; §4.2 tiles
  - Files: `src/main/import/held.ts` (new), `src/shared/contracts/import.ts`, `src/main/ipc/import.ts`
  - Depends on: P5.4, OD-19, OD-23
  - Acceptance: `import.heldSummary` (read) returns counts by kind and status, the next `expires_on`, and the last passwords preview's waiting counts when a selection holds one; `import.heldList` (read) takes `{ kind, status?, search? }` and returns rows with id, source ref ("Email_Directory row 212 (EM-0457)"), `clientRef`, `matchWords`, status, `expiresOn`, `resolvedAt`, `resolvedBy`, and `masked` computed in main from the sealed payload (`j•••@example.org`; `ab•••` for a user ID) — never the value; both require the role OD-19 records (`requireRole`); search matches the source ref, `clientRef` and the masked domain only.
  - Verify: `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `feat/held-rows-service`
  - Commit: `feat(import): list what the import held back, masked`

- [ ] P5.16a Tests for the summary and list
  - Why: §7.3
  - Files: `tests/main/import/held.test.ts` (new), `tests/main/import/ipc.test.ts`
  - Depends on: P5.16
  - Acceptance: a held email lists masked and never in clear (the test searches the whole JSON reply for the fixture address); the summary's counts and next expiry; the role refusal; staff refused `forbidden`.
  - Verify: `npm test -- tests/main/import`, `npm run typecheck`, `npm run lint`
  - Branch: `feat/held-rows-service`
  - Commit: `test(import): pin the held-rows summary and list`

- [ ] P5.17 `import.revealHeld`: show one held value after a recent password, audited
  - Why: §4.4, §7.3, §7.5; `requireRecentReauth` (`src/main/auth/reauth.ts:71-75`)
  - Files: `src/main/import/held.ts`, `src/shared/contracts/import.ts`, `src/main/ipc/import.ts`
  - Depends on: P5.16
  - Acceptance: channel `{ kind: 'write', allowWhenReadOnly: true }`; the handler runs actor → role → `requireRecentReauth(ctx, 'show a held email address')` (or "a held user ID") → service; without a proof it refuses `forbidden` with field `reauth`; the service decrypts with context `import_held_rows.payload` (a value that will not open → `unavailable`), writes `recordChange` action `import.revealHeld`, entity `import_held_row`, summary "Looked at the held email address from Email_Directory row 212 (EM-0457)", `after: { shown: 'email address' }`, and returns the payload; a row that is not `held` is refused `conflict`.
  - Verify: `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `feat/held-rows-service`
  - Commit: `feat(import): reveal a held value behind a recent password`

- [ ] P5.17a Tests for the reveal
  - Why: §7.5 (the value must never reach the audit log)
  - Files: `tests/main/import/held.test.ts`, `tests/main/import/ipc.test.ts`
  - Depends on: P5.17
  - Acceptance: refused without a proof with the exact `{ code: 'forbidden', field: 'reauth' }` shape; allowed after `auth.reauth`; allowed while read-only; the audit row's `summary`, `before_json` and `after_json` contain neither the address nor the name on record; refused on a discarded row.
  - Verify: `npm test -- tests/main/import`, `npm run typecheck`, `npm run lint`
  - Branch: `feat/held-rows-service`
  - Commit: `test(import): pin the held-value reveal`

- [ ] P5.18 `import.attributeHeld`: attach a held row to a client
  - Why: §7.3
  - Files: `src/main/import/held.ts`, `src/shared/contracts/import.ts`, `src/main/records/clients/index.ts` (exports `saveContact` from `./contacts`)
  - Depends on: P5.17
  - Acceptance: `{ id, clientId, name?: string }`; `assertClientAccess` on the client; an email row creates the client's contact through `saveContact` (role `contact`, position "From the email directory", the address, name from the payload unless given) then sets `client_id`, `contact_id`, status `attributed`, payload NULL, `resolved_at/by`; a login row sets `client_id`, status `attributed`, payload NULL; a contact that already holds the address is reused, not duplicated; audited `import.attributeHeld` with `after: { status: 'attributed', client_id, contact_id }` and a summary naming the source ref; refused `conflict` unless `held`.
  - Verify: `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `feat/held-rows-service`
  - Commit: `feat(import): attach a held row to a client`

- [ ] P5.18a Handler and tests for attribution
  - Why: §7.3
  - Files: `src/main/ipc/import.ts`, `tests/main/import/held.test.ts`
  - Depends on: P5.18
  - Acceptance: the handler is registered (`wiringReport` clean); refused while read-only; the contact exists afterwards with the address and the held row holds no value; a second attribution of the same row is refused; a client the actor may not see → `forbidden`/`not_found` as `assertClientAccess` gives.
  - Verify: `npm test -- tests/main/import tests/contract.test.ts`, `npm run typecheck`, `npm run lint`
  - Branch: `feat/held-rows-service`
  - Commit: `test(import): pin held-row attribution`

- [ ] P5.19 `import.discardHeld`: discard held rows, even while read-only
  - Why: §7.3 (data minimisation must work with a lapsed licence, as `vault.withdrawConsent`, `src/shared/contracts/references.ts:594-595`)
  - Files: `src/main/import/held.ts`, `src/shared/contracts/import.ts`, `src/main/ipc/import.ts`
  - Depends on: P5.18a
  - Acceptance: `{ ids: number[] }` (1–5,000, de-duplicated); each held row becomes `discarded` with payload NULL and `resolved_at/by`; one `import.discardHeld` audit entry per row plus one summary with the count; rows not `held` are skipped and counted; channel `{ kind: 'write', allowWhenReadOnly: true }`.
  - Verify: `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `feat/held-rows-service`
  - Commit: `feat(import): discard held rows`

- [ ] P5.19a Tests for discarding
  - Why: §7.3
  - Files: `tests/main/import/held.test.ts`, `tests/main/import/ipc.test.ts`
  - Depends on: P5.19
  - Acceptance: works while read-only; the value is gone from the row and absent from every audit entry; a re-import of the same workbook does not revive a discarded row (policy `insert_only`); the cap.
  - Verify: `npm test -- tests/main/import`, `npm run typecheck`, `npm run lint`
  - Branch: `feat/held-rows-service`
  - Commit: `test(import): pin held-row discarding`

- [ ] P5.20 Delete held values automatically at the retention date
  - Why: §7.4; OD-20
  - Files: `src/main/import/held.ts`, `src/main/ipc/import.ts`, `src/shared/contracts/import.ts` (`HELD_RETENTION_DAYS`)
  - Depends on: P5.19a, OD-20
  - Acceptance: `HELD_RETENTION_DAYS` (90 unless OD-20 says otherwise) is the one constant the projector and the screen read; `registerImportHandlers` registers an interval job `import.heldExpiry` (first run after 2 minutes, then every 6 hours; unique name) that sets `status = 'expired'`, `payload_enc = NULL`, `resolved_at = now` on every held row with `expires_on` before today and writes one `SYSTEM_ACTOR` audit entry `import.expireHeld` with the count (none when nothing expired).
  - Verify: `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `feat/held-rows-service`
  - Commit: `feat(import): delete held values at the retention date`

- [ ] P5.20a Tests for the expiry job
  - Why: §7.4
  - Files: `tests/main/import/held.test.ts`, `tests/main/app.test.ts`
  - Depends on: P5.20
  - Acceptance: a row past its date is expired and its value gone, a row on its date is kept; the job name is unique and registered; the audit entry carries only the count.
  - Verify: `npm test -- tests/main/import tests/main/app.test.ts tests/contract.test.ts`, `npm run typecheck`, `npm run lint`
  - Branch: `feat/held-rows-service`
  - Commit: `test(import): pin the held-row expiry`

- [ ] P5.21 Mark a held email attributed when a later import matches it
  - Why: §7.2 last bullet
  - Files: `src/main/import/pipeline.ts`, `src/main/import/held.ts`, `tests/main/import/workbook.test.ts`
  - Depends on: P5.20a
  - Acceptance: after `commitImport`, inside the same transaction, every held email whose `EMAIL_ID` is now an `import_links` key for `client_contacts` is set `attributed` with that contact and client, payload NULL, and audited once per row as `import.attributeHeld` with `after.by: 'workbook'`; the fixture's second import with the row matched exercises it.
  - Verify: `npm test -- tests/main/import/workbook.test.ts`, `npm run typecheck`, `npm run lint`
  - Branch: `feat/held-rows-service`
  - Commit: `feat(import): settle held emails a later import matches`

- [ ] P5.22 Let the passwords loader find an orphan login once it is attached
  - Why: §8 (2); `workbookLogins()` maps `clientRef` through `import_links` and `legacy_ref` only (`src/main/import/pipeline.ts:106-119`)
  - Files: `src/main/import/pipeline.ts`, `tests/main/import/workbook.test.ts`
  - Depends on: P5.18a
  - Acceptance: a credentials row whose `CRED_ID` is an attributed held login is mapped to that `client_id`, so its outcome is no longer `unknown_client`; the password is still read from the workbook at load time only; the `unmatched` list leaves it out.
  - Verify: `npm test -- tests/main/import/workbook.test.ts tests/main/references/workbook.test.ts`, `npm run typecheck`, `npm run lint`
  - Branch: `feat/held-rows-service`
  - Commit: `feat(import): match an attached orphan login when loading passwords`

- [ ] P5.23 Classify the new channels and record the read-only ones
  - Why: P1.42/P1.47's access-matrix test; P1.55 pins `allowWhenReadOnly` against `01_PRD.md` §6.3
  - Files: `tests/main/access-matrix.test.ts`; `docs/01_PRD.md` §6.3, §3.2 — the document edits are not code files
  - Depends on: P5.22
  - Acceptance: `import.heldSummary`, `import.heldList`, `import.revealHeld`, `import.discardHeld`, `deadlines.sweep` classified *no client data*; `import.attributeHeld`, `deadlines.setHistoric` *client-scoped* with fixtures; §6.3 lists `import.revealHeld` and `import.discardHeld` as allowed while read-only; §3.2 gains the rows of `07_Onboarding_Corrections.md` §10 marked current.
  - Verify: `npm test -- tests/main/access-matrix.test.ts`, `npm run typecheck`, `npm run lint`
  - Branch: `feat/held-rows-service`
  - Commit: `test(access): classify the import corrections channels`

### 5E. The Import corrections screen

Every rendering file here is a presenter with a hook beside it (the presenter ratchet, P3.3). The route is in `navigation/routes.ts`, a shared file: the task names it and the integrator makes the change.

- [ ] P5.24 The route and the screen shell
  - Why: §4.1, §4.2; the smoke run visits every route (`e2e/smoke.mjs:32-35`)
  - Files: `src/renderer/src/navigation/routes.ts`, `src/renderer/src/screens/import/CorrectionsScreen.tsx` (new, presenter), `src/renderer/src/screens/import/useCorrections.ts` (new, hook)
  - Depends on: P5.16a, OD-19
  - Acceptance: route `importCorrections`, title "Import corrections", description "What the import held back, to attach, file or discard", group null, `minRole` as OD-19, keywords `held`, `workbook`, `corrections`; a `PageHeader` h1, the four tiles from `import.heldSummary` and `issues.summary`, the assurance sentence of §4.2, `Tabs` for emails · history · logins · issues · left out (param `tab`), the empty and error states of §4.2; nothing opens a dialog or asks for a password at load, so the smoke's h1 settles within 8 s.
  - Verify: `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `feat/corrections-screen`
  - Commit: `feat(import): add the Import corrections screen`

- [ ] P5.25 The emails tab: masked rows, Show, Discard
  - Why: §4.2, §4.4
  - Files: `src/renderer/src/screens/import/HeldEmailsTab.tsx` (new), `src/renderer/src/screens/import/useHeldEmails.ts` (new), `tests/renderer/import/corrections.test.tsx` (new)
  - Depends on: P5.24, P5.19a
  - Acceptance: a `GlassTable` (dense, tick boxes) of `import.heldList { kind: 'email' }` with Row, Match words, Client ref, Address (masked), Expires, Status; **Show** on a row calls `import.revealHeld` through `withReauth(…, { action: 'show a held email address' })` and expands the row to the address, name on record and notes with the toast "This look is recorded in the audit log"; **Discard** (ticked rows; `useConfirm`, tone danger) and **Discard all unreviewed**; `WriteButton`s; the test drives a refusal → dialog → retry with the fake bridge and asserts the masked cell never shows the address before Show.
  - Verify: `npm test -- tests/renderer/import`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `feat/corrections-screen`
  - Commit: `feat(import): the held emails tab`

- [ ] P5.26 Attach to a client
  - Why: §4.2; `ClientPicker` (`screens/clients/kit/fields`) is the existing picker
  - Files: `src/renderer/src/screens/import/AttachHeldDialog.tsx` (new), `src/renderer/src/screens/import/useAttachHeld.ts` (new), `tests/renderer/import/corrections.test.tsx`
  - Depends on: P5.25
  - Acceptance: a `GlassModal` with `ClientPicker`, an optional contact name, the sentence "The address becomes a contact on the client's file; it is no longer held here", **Attach** (`WriteButton`) → `import.attributeHeld`; after success the list refreshes and a toast names the client; the same dialog serves an orphan login ("The login is matched to this client the next time the workbook's passwords are previewed").
  - Verify: `npm test -- tests/renderer/import`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `feat/corrections-screen`
  - Commit: `feat(import): attach a held row to a client from the screen`

- [ ] P5.27 The history tab
  - Why: §4.2, §6
  - Files: `src/renderer/src/screens/import/HistoryTab.tsx` (new), `src/renderer/src/screens/import/useHistoryTab.ts` (new), `tests/renderer/import/corrections.test.tsx`
  - Depends on: P5.24, P5.13a
  - Acceptance: historic rows grouped by client (a client search, `clients.list` or the summary channel's client list), each group a `DeadlineTable` whose row opens `DeadlineDialog` (Mark filed, Not needed, Treat as live work); a **Sweep…** button; the tab explains "These were listed in the workbook with no outcome. They are on each client's file as history and not on the worklist."
  - Verify: `npm test -- tests/renderer/import`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `feat/corrections-screen`
  - Commit: `feat(import): the history tab`

- [ ] P5.28 The sweep dialog
  - Why: §6.4
  - Files: `src/renderer/src/screens/import/SweepDialog.tsx` (new), `src/renderer/src/screens/import/useSweep.ts` (new), `tests/renderer/import/corrections.test.tsx`
  - Depends on: P5.27, P5.15a
  - Acceptance: per deadline kind a row with "older than" (days, default 365), the action (`RadioCards`: Mark filed on the due date · Treat as history · Leave open) and the live count from `deadlines.sweep { preview: true }`; **Apply** confirms with the totals ("Mark 97 accounts periods filed on their due date and treat 140 confirmation statements as history?") and calls the channel per kind; the result toast carries the counts.
  - Verify: `npm test -- tests/renderer/import`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `feat/corrections-screen`
  - Commit: `feat(import): the sweep dialog`

- [ ] P5.29 The logins tab: the passwords panel from any workbook, plus orphan rows
  - Why: §8
  - Files: `src/renderer/src/screens/import/LoginsTab.tsx` (new), `src/renderer/src/screens/import/useLoginsTab.ts` (new), `tests/renderer/import/corrections.test.tsx`
  - Depends on: P5.26, P3.94a
  - Acceptance: **Choose the workbook…** (`import.chooseFile`) then `PasswordsPanel` with that token — no preview of the import, no Import button; an unrecognised file shows the same "Workbook not recognised" banner as the flow; a second table lists held logins (`import.heldList { kind: 'login' }`, user ID masked, **Show** behind re-auth, **Attach to a client…**); the vault banners and `VaultUnlock` as in the panel today.
  - Verify: `npm test -- tests/renderer/import`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `feat/corrections-screen`
  - Commit: `feat(import): the logins tab`

- [ ] P5.30 Entry points: the done panel, Settings → Import, and the report
  - Why: §4.3
  - Files: `src/renderer/src/screens/import/ImportFlow.tsx` (or `ImportFlowView.tsx` after P3.94), `src/renderer/src/screens/settings/ImportSection.tsx`, `tests/renderer/import/screens.test.tsx`
  - Depends on: P5.24
  - Acceptance: the done panel gains the assurance sentence and **Open Import corrections** (`navigate('importCorrections')`); Settings → Import shows **Import again** and **Open Import corrections** (test id `import-section-open` stays on the first); the report's *Held for later* lines get a callback-driven **Open Import corrections** link rendered by the host, so `kit.tsx` stays free of `navigate`.
  - Verify: `npm test -- tests/renderer/import`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `feat/corrections-screen`
  - Commit: `feat(import): reach Import corrections from the import, the report and Settings`

- [ ] P5.31 Leave out clients or sheets before importing
  - Why: §5
  - Files: `src/renderer/src/screens/import/LeaveOutPanel.tsx` (new), `src/renderer/src/screens/import/useImportFlow.ts` (P3.94's hook; or `ImportFlow.tsx` if not yet split), `tests/renderer/import/screens.test.tsx`
  - Depends on: P5.9, P5.30
  - Acceptance: under the report, **Leave out…** opens a panel with the optional sheets (tick boxes) and the clients that have a *Needs fixing* issue (search, tick boxes); **Preview again with these left out** re-runs `import.preview` with `omit`; the report then shows *Left out on purpose* with the cascade; the Import button sends the same omission; the test asserts `import.preview` is called with the chosen keys and `import.commit` after it.
  - Verify: `npm test -- tests/renderer/import`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `feat/corrections-screen`
  - Commit: `feat(import): leave chosen clients and sheets out of an import`

- [ ] P5.32 The left-out and issues tabs, and the screenshots
  - Why: §4.2; `tests/renderer/import/screenshots.mjs` documents the import screens
  - Files: `src/renderer/src/screens/import/LeftOutTab.tsx` (new, with its hook inlined as a `useLeftOut` export of `useCorrections.ts`), `src/renderer/src/screens/import/IssuesTab.tsx` (new), `tests/renderer/import/screenshots.mjs`
  - Depends on: P5.31, P5.33a
  - Acceptance: the left-out tab lists each batch's `omitted` (clients, sheets, cascade) with **Import again** → `import`; the issues tab shows counts by kind from `issues.summary` (P5.33) with **Open the register** → `issues { source: 'import', kind }`; the screenshot script visits `#/importCorrections?tab=…` for every tab in Day and Night.
  - Verify: `npm test -- tests/renderer/import`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `feat/corrections-screen`
  - Commit: `feat(import): the left-out and issues tabs`

### 5F. The data-issues workbench

- [ ] P5.33 A kind facet and one label map for issue kinds
  - Why: §9 row 1; `kind` has no label, filter or facet in the register (`src/main/records/aml/issues.ts:211-222`); labels live only in the import report (`report.ts:19-45`)
  - Files: `src/shared/contracts/aml.ts`, `src/main/records/aml/issues.ts`, `src/main/import/core/report.ts`
  - Depends on: P2.53
  - Acceptance: `ISSUE_KIND_LABELS` and `issueKindLabel()` move to the aml contract (pattern kinds `<field>_check`, `firm_*_check`, `workbook_<table>` covered); the report imports them; `IssueListQuery` gains `kind`; `IssueFacets` gains `kinds: Array<{ kind; label; count }>` within scope; `issues.summary` gains `byKind` for open issues; `DataIssue` gains `kindLabel`.
  - Verify: `npm test -- tests/main/aml tests/main/import`, `npm run typecheck`, `npm run lint`
  - Branch: `feat/issues-workbench`
  - Commit: `feat(aml): filter and count data issues by kind`

- [ ] P5.33a The kind select and column
  - Why: §9 row 1
  - Files: `src/renderer/src/screens/data/IssuesScreen.tsx` (or its hook after §3G), `src/renderer/src/screens/aml/IssuesTable.tsx`, `tests/renderer/aml/screens.test.tsx` (or the issues screen's test file)
  - Depends on: P5.33
  - Acceptance: a Kind `Select` fed by the facet (label and count), the `kind` route param, a Kind column (`hideBelow: 'lg'`), and the dialog shows the kind label.
  - Verify: `npm test -- tests/renderer`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `feat/issues-workbench`
  - Commit: `feat(aml): show and filter issues by kind`

- [ ] P5.34 Change the status of every issue that matches the current filters
  - Why: §9 row 2; `issues.setStatus` takes ids only, ≤ 1,000 (`issues.ts:254-256`)
  - Files: `src/shared/contracts/aml.ts`, `src/main/records/aml/issues.ts`, `tests/main/aml/issues.test.ts`
  - Depends on: P5.33
  - Acceptance: `IssueStatusInput` becomes `{ ids: number[] } | { query: IssueListQuery }` plus `status`, `reason?`, `preview?: true`; a query selection runs through the same scope and access checks row by row, caps at 5,000 (`invalid` above it), `preview: true` returns the count only; every change is audited per row inside one transaction plus a summary entry `issues.setStatusBulk` with the query and counts.
  - Verify: `npm test -- tests/main/aml`, `npm run typecheck`, `npm run lint`
  - Branch: `feat/issues-workbench`
  - Commit: `feat(aml): change every issue matching the filters in one step`

- [ ] P5.34a The count-first bulk bar
  - Why: §9 row 2
  - Files: `src/renderer/src/screens/aml/IssuesTable.tsx`, `src/renderer/src/screens/data/IssuesScreen.tsx` (or its hook), `tests/renderer/aml/screens.test.tsx`
  - Depends on: P5.34
  - Acceptance: with nothing ticked, the bulk bar offers **All 110 matching…** which previews the count, confirms ("Waive 110 issues of this kind?" with the reason box for waiving) and sends the query; ticked rows keep today's path.
  - Verify: `npm test -- tests/renderer`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `feat/issues-workbench`
  - Commit: `feat(aml): act on every matching issue from the bulk bar`

- [ ] P5.35 Point an import finding at its record
  - Why: §9 row 3; `entity_id` of an import finding is the workbook's row id (`project.ts:437`), so the target is a tab only (`issues.ts:105-115`)
  - Files: `src/main/records/aml/issues.ts`, `src/shared/contracts/aml.ts`, `tests/main/aml/issues.test.ts`
  - Depends on: P5.33
  - Acceptance: `issueTarget` resolves `source = 'import'` findings through `import_links (source_system, entity_table, external_key)` to the CRM row and adds `recordId` to `target.params` when found; `IssueTarget` documents the param; unresolved findings keep today's tab-only target.
  - Verify: `npm test -- tests/main/aml tests/main/import`, `npm run typecheck`, `npm run lint`
  - Branch: `feat/issues-workbench`
  - Commit: `feat(aml): point an import finding at the record it concerns`

- [ ] P5.35a Open the record on the client-file tabs that can
  - Why: §9 row 3
  - Files: `src/renderer/src/screens/practice/ClientReferencesTab.tsx` (or its presenter), `src/renderer/src/screens/compliance/ClientDeadlinesTab.tsx` (or its presenter), `tests/renderer/clients/screens.test.tsx` (or the two tabs' test files)
  - Depends on: P5.35
  - Acceptance: with `params.recordId`, the references tab scrolls to and highlights the reference row and the deadlines tab opens that deadline's dialog; other tabs ignore the param.
  - Verify: `npm test -- tests/renderer`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `feat/issues-workbench`
  - Commit: `feat(clients): open the record a data issue points at`

- [ ] P5.36 Next issue
  - Why: §9 row 4; the dialog closes after every status change (`screens/aml/IssueDialog.tsx:31`)
  - Files: `src/renderer/src/screens/aml/IssueDialog.tsx` (or its presenter and hook after §3G), `tests/renderer/aml/screens.test.tsx`
  - Depends on: P5.33a
  - Acceptance: after a status change the dialog stays open on the next issue in the list (the previous one's new status is shown in a toast); **Next** and **Previous** buttons; Escape closes as before; the test walks three issues.
  - Verify: `npm test -- tests/renderer`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `feat/issues-workbench`
  - Commit: `feat(aml): work through issues without closing the dialog`

- [ ] P5.37 `data_issues.params_json` (aml migration 0703)
  - Why: §9 row 5; the alternative value exists only in the text
  - Files: `src/main/db/migrations/0700_aml/0703_issue_params.ts` (new, proposed id), `src/main/db/migrations/0700_aml/index.ts`, `src/main/db/schema.generated.ts` (regenerated)
  - Depends on: P5.33
  - Acceptance: `ALTER TABLE data_issues ADD COLUMN params_json TEXT CHECK (params_json IS NULL OR json_valid(params_json))`; migrate and schema tests pass; `05_Schema.md` §6 data_issues entry gains the column (document edit).
  - Verify: `npm test -- tests/main/migrate.test.ts tests/main/schema.test.ts`, `npm run typecheck`, `npm run lint`
  - Branch: `feat/issues-workbench`
  - Commit: `feat(aml): add params_json to data_issues`

- [ ] P5.37a Fill the params for the two choose-a-value kinds, and hide the column
  - Why: §9 row 5
  - Files: `src/main/import/core/project.ts`, `src/shared/contracts/import-dictionary.ts`, `tests/main/import/workbook.test.ts`
  - Depends on: P5.37
  - Acceptance: `conflicting_value` findings carry `{ table, column, kept, other }` and `due_date_differs_from_rule` findings carry `{ workbook: CivilDate, rule: CivilDate }` in `params_json` (the import intent includes the column; the schema-drift guard passes); the dictionary lists `params_json` under `hidden`; a test reads both back.
  - Verify: `npm test -- tests/main/import`, `npm run typecheck`, `npm run lint`
  - Branch: `feat/issues-workbench`
  - Commit: `feat(import): carry both values on a choose-a-value finding`

- [ ] P5.37b `issues.applyValue`: use the other value in one step
  - Why: §9 row 5
  - Files: `src/shared/contracts/aml.ts`, `src/main/records/aml/issues.ts`, `src/main/ipc/aml.ts`
  - Depends on: P5.37a
  - Acceptance: `issues.applyValue: ChannelSpec<{ id: number; choice: 'other' | 'rule' }, DataIssue>` (write); for `conflicting_value` it writes `other` to the named client column through the clients domain's save path (never raw SQL on another domain's table); for `due_date_differs_from_rule` it sets the deadline's `due_date` to the rule's date with a basis sentence through compliance; then resolves the issue; audited through the domain that wrote plus `issues.applyValue`; refused `conflict` when `params_json` is missing.
  - Verify: `npm test -- tests/main/aml`, `npm run typecheck`, `npm run lint`
  - Branch: `feat/issues-workbench`
  - Commit: `feat(aml): apply the other value of a choose-a-value issue`

- [ ] P5.37c The one-click fixer in the dialog, with tests
  - Why: §9 row 5
  - Files: `src/renderer/src/screens/aml/IssueDialog.tsx` (or its presenter and hook), `tests/renderer/aml/screens.test.tsx`, `tests/main/aml/issues.test.ts`
  - Depends on: P5.37b
  - Acceptance: the dialog shows both values and **Use the workbook's value** / **Use the rule's date** (`WriteButton`, `useConfirm`); main tests cover both kinds, the audit entries and the refusal; the renderer test clicks one.
  - Verify: `npm test -- tests/main/aml tests/renderer`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `feat/issues-workbench`
  - Commit: `feat(aml): fix a choose-a-value issue in one click`

### 5G. Documents and passes

- [ ] P5.38 Bring the documents to current
  - Why: `CLAUDE.md` (documents are read before every task); `07_Onboarding_Corrections.md` was written as target
  - Files: `docs/01_PRD.md` (§3.2, §4.11 US-IMP-04 to US-IMP-08 and their acceptance lines from target to current, §6.3, KL-19 retired, GAP-15 closed), `docs/02_AppFlow.md` (§6.4 table, §10 route row, §11.26, §13.6), `docs/03_UI_Spec.md` (the masked-value cell and any new component), `docs/05_Schema.md`, `docs/07_Onboarding_Corrections.md` (status line), `docs/USER-GUIDE.md`, `docs/ADMIN-GUIDE.md`, `docs/legal/PRIVACY-NOTICE.md` §2 (the retention sentence, marked for solicitor review) — documentation only
  - Depends on: P5.32, P5.37c
  - Acceptance: every *target* line that P5 made true reads *current* with its file and line; the guides say where the correction area is, that showing a held value asks for the password again, and how long held addresses are kept; `git diff --name-only` shows only `docs/**`.
  - Verify: `git diff --name-only`
  - Branch: `docs/import-corrections-current`
  - Commit: `docs(import): record the import corrections area as built`

- [ ] P5.39 Record the Phase 5 full check
  - Why: `CLAUDE.md` "Passes"
  - Files: `docs/PASSES.md`
  - Depends on: P5.38
  - Acceptance: a *Full check* row on the merge commit (`npm run build`, `npm run smoke`, `npm run smoke -- --flows` if P4 added it); CI green on it.
  - Verify: `npm run build`, `npm run smoke`
  - Branch: integration branch (record only)
  - Commit: `docs(passes): record the Phase 5 full check`

- [ ] P5.40 Record the Phase 5 installer pass
  - Why: `CLAUDE.md` "Passes"; the screens changed
  - Files: `docs/PASSES.md`
  - Depends on: P5.39
  - Acceptance: an *Installer* row with the SHA-256, and the real-Windows checklist items that touch the import (P4.31's list) re-run on it.
  - Verify: `npm run dist:win:linux`
  - Branch: integration branch (record only)
  - Commit: `docs(passes): record the Phase 5 installer pass`

---

## Parked until Phases 1 and 2 are complete

New capabilities. None may start before P2.53 is ticked (`CLAUDE.md`); each then needs its own entry in 01 PRD and its own tasks here.

| Idea | Source | Note |
|---|---|---|
| Import corrections: held email addresses and orphan logins behind password re-entry, historic periods as history, omission, the logins reachable any time, the issues workbench | Owner request, 28 Oct 2026; `docs/07_Onboarding_Corrections.md` | Specified and planned as **Phase 5** above (P5.1–P5.40); PRD entry US-IMP-04 to US-IMP-08; starts after P2.53 and OD-19 to OD-24 |
| Optional second factor for partners and managers | PRD GAP-06 | New sign-in step and recovery path |
| Opt-in support bundle (logs, crash reports, version, no client data), replacing the earlier build's emailed problem reports | PRD GAP-09; `docs/BUILDING.md:354-355` ("not ported yet") | Uses the crash reports P2.4 and P3.10 start collecting |
| Audit log retention and an archive path that keeps the chain verifiable | GAP-SC-16 | Needs a retention period decided with the practice's regulators in mind |
| Full-text search (FTS5) for the lists | R-05 (offered as an alternative to `LIKE`) | P2.13–P2.19 keep today's word search; FTS5 would change matching |
| Client fee on the client itself, if OD-8 chooses (b) | GAP-07 | Only if the owner wants a fee outside services |
| Mica or Acrylic window material | `03_UI_Spec.md` §10 (minor list); `PALETTES.md` §8.3 | A refinement, not a defect |
| `prefers-contrast: more` styles | `03_UI_Spec.md` §8.2 (target) | |
| A consumer for the diverging chart tokens | `03_UI_Spec.md` §10 (minor list) | |
| macOS release | `electron-builder.yml`; `build.yml` `mac` job (`if: false`) | Needs a Mac release decision and Apple credentials |

## Outside this plan's sequence

Not features, but blocked on something only the owner or an outside party can provide, or too broad for the three-file rule without an explicit exception.

| Item | Source | Blocked on |
|---|---|---|
| Code signing (Authenticode; Developer ID and notarisation), signed checksums, build provenance | GAP-TRD-25; PRD GAP-12 | A signing certificate (`build.yml` header: signing switches on when the secrets exist) |
| A repository-wide formatter (Prettier) | D-11 | A one-off exception to the three-file rule for the reformat commit |
| Container queries on the main panel, tested at 100/125/150% zoom | GAP-UI-05 | A new dev dependency for Tailwind 3.4 and every screen's grid classes; best done after §3H |
| Instant-shape checks on every `*_at` column | GAP-SC-06 | OD-9; if chosen, one task per domain range (P1.41a…) |
| Vendor legal entity, EULA and privacy notice review; refund policy | PRD GAP-01, GAP-10 | Solicitor and owner |
| Level 6 pilot, performance and drills | PRD GAP-13 | A pilot practice |
