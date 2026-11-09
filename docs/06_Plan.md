# 06 — Atomic Implementation Checklist

**Product:** AETERNA CRM · **Document date:** 28 Oct 2026; Phases 6–8 and the build order added 31 Oct 2026 · **Code baseline:** branch `feat/hmrc-vat-section`, from the integration branch at `b932c86`; the app's code is as at `282d89e` · **Last recorded pass:** 109, on `dead09e` (the full check of `feat/hmrc-vat-channels`'s merge; `docs/PASSES.md`) · **App version:** `1.0.0` (`package.json:4`)

> **Picking the build up again:** `docs/HANDOVER.md` says where the build stopped on 3 Nov 2026 and how to run the next batch.

> **How this document relates to the others.** This is the sixth and last of the numbered specification set named in `CLAUDE.md` (01 PRD, 02 AppFlow, 03 UI Spec, 04 TRD, 05 Schema, 06 Plan). It turns the gaps in `docs/GAP_ANALYSIS.md` (R-nn red list, D-nn drift) and the GAP markers in 01–05 (`GAP-nn`, `GAP-AF-nn`, `GAP-UI-nn`, `GAP-TRD-nn`, `GAP-SC-nn`) into ordered tasks. Until their content is folded into the numbered set, **`docs/ARCHITECTURE.md` (the build contract), `docs/BUILDING.md` (per-domain helpers) and `docs/DOMAINS.md` (the 15 domains and ownership) remain the detailed references.** Every task cites the gap it closes; nothing here is a new product feature.

---

## How to use this plan

1. **Read first.** Before any task, read the documents `CLAUDE.md` names for what you are touching (always `01_PRD.md`, this file and `GAP_ANALYSIS.md`; plus 02/03 for screens, 04 for main process, IPC, build and security, 05 for tables and data access).
2. **At most three code files a task.** A task changes **at most three code files**. For this plan a *code file* is any file outside `docs/**` that is not `*.md`: source, tests, fixtures, configuration, `package.json` and `package-lock.json` all count; a file moved with `git mv` and otherwise unchanged counts once, and a regenerated `schema.generated.ts` doesn't count (OD-60). Where a task offers two file sets for the two answers to an owner decision, only the chosen set is changed. If a task turns out to need a fourth file, stop, split it into a new task with a letter suffix (`P2.14a`), add it here, and carry on. The limit is per task, not per prompt (OD-64; under the count per prompt it replaced, pass 46 found that P3.94i and P3.94j had changed six code files in one prompt): a prompt may take several tasks in a row, each committed, gated and ticked before the next starts, and an answer to a question asked during a task belongs to that task. A measurement in the built app (a crop, a computed colour, a position) is made with a script that drives a scratch build from outside the repository, never with a temporary edit to a code file, which would be one more file in the task (pass 46; P3.94v to P3.94x measured so).
3. **Dependencies are strict.** Start a task only when every id in *Depends on* is ticked and every owner decision (`OD-n`, table below) it names is recorded. No task depends on a later phase, with one named exception: P8.107, which only amends `CLAUDE.md` and `.cursorrules` (see Phase 7). **No new application feature may be started until every Phase 1 and Phase 2 task is ticked** (`CLAUDE.md`); feature ideas wait in the parked list at the end. One exception (OD-64): the HMRC integration (Phase 8) and the Companies House watch (6B), with the tasks they depend on, are built now, so P2.53 no longer gates them.
4. **Branches.** Branch from the integration branch `claude/aeterna-crm-build` (where passes 1 to 19 were recorded) unless the owner names another; never commit to `main` or the integration branch directly, except, straight after a merge, the record of its pass and tick, and a record-only task (*Branch*: integration branch (record only)). Tasks that share a *Branch* value are one feature: do them in order on that branch and merge after the last one.
5. **Verify, then commit.** Every task's *Verify* includes `CLAUDE.md`'s gates, whether it lists them or not: `npm run typecheck`, `npm run lint`, the full `npm test` and `npx electron-vite build` (`CLAUDE.md` *Verification gates, exactly*), and `npm run smoke` when a screen changed; tests a *Verify* names are a quicker first run, not a substitute. Code is complete only when they and every other command in *Verify* pass. The pre-commit hook (P1.3) runs only the secret scan, typecheck and lint. Commit with the task's *Commit* line as the subject (semantic commits; add the session's attribution trailers).
6. **Tick immediately.** Straight after the commit, change the task's `[ ]` to `[x]`, append ` — <short sha>` to its title line, and update the progress table below. A task that an owner decision makes unnecessary is ticked with ` — closed by OD-n` and no commit.
7. **Passes.** Every check, review or installer build is a pass and is recorded in `docs/PASSES.md` before moving on. Before a pass, run `git diff --stat <last-pass-commit> HEAD -- . ':!docs/PASSES.md'` with the last commit in that log; if it prints nothing, do not run the pass again — point to the logged result. Run a *Full check* at each branch merge (branches that one task merges together take one, on the last merge), and an *Installer* pass after any task marked "Installer pass" in *Verify*. Until the app is built (OD-64), a task's gates go in its note, not in a pass of its own, and its branch's merge records the one *Full check*.
8. **Ratchets.** Several tasks add a test that holds a count at its current value (row interfaces, rendering files that call the API, duplicated messages, unclassified channels). A later task that lowers the count lowers the baseline in the same commit; nothing may raise it.
9. **Review gate.** Paused until the app is built (OD-64), with the per-task reviews; then one review covers everything since pass 46. Otherwise: after every five ticked tasks, run the clean-slate alignment review in `CLAUDE.md`. Record it as a *Review* pass, and add any deviation as a lettered task before you start the next task.
10. **Rolling tasks.** A few tasks produce a list that is only known when they run (for example P2.3). When such a task runs, add the follow-up rows here with letter suffixes, each within the three-file limit, before starting them.
11. **Order.** Take tasks in the order of the *Build order* section below, not phase by phase. It also lists the owner's actions and the stage steps (releases, re-imports, health checks) between the stages.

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
| 1 | Foundation alignment: gates, CI, dependencies, secrets, schema, migrations, row types, indexes, data-access permissions | 46 of 84 done |
| 2 | Core backend and IPC: error mapping, records services in SQL, N+1 and in-memory work, one risk registry, contract logic into `src/shared/domain`, main-process security | 12 of 55 done |
| 3 | Dumb UI integration: presenter rule, states from 02_AppFlow, renderer rules moved to main or shared, design-system alignment, one chart kit, screen splits | 26 of 221 done |
| 4 | Edge cases and integration: hooks, coverage, untested channels, e2e business flows, accessibility scan, Windows CI and installer, bundle budget, release checklist | 0 of 32 done |
| 5 | Import corrections (after P2.53): held email addresses and orphan logins behind password re-entry, historic periods kept as history, leaving clients or sheets out of an import, the logins reachable any time, the data-issues workbench (`docs/07_Onboarding_Corrections.md`) | 2 of 59 done |
| 6 | Part B (after P2.53): the data folder on this PC or a shared folder (one PC at a time), the Companies House watch list and check notice, the vault at first run (`07_Onboarding_Corrections.md` §15–§20) | 3 of 26 done |
| 7 | Deadline corrections (after P2.53, or earlier for OD-29's and OD-55's set): the workbook's periods, the year in progress and the next year's deadlines, roll-forward after filing, stopping deadlines, deadlines by hand, editable accounting periods, health checks (`07_Onboarding_Corrections.md` §21–§24, §36) | 20 of 104 done |
| 8 | The HMRC integration (after P2.53 and OD-30): sandbox foundation, agent authorisation, VAT (MTD), sync with a shadow run and a pilot group, Income Tax read-only, production readiness, documents (`07_Onboarding_Corrections.md` §25–§35) | 108 of 186 done |
| **All** | | **217 of 767 done** |
| Build order | The owner's actions A1–A9 and the stage steps S2.1–S7.3 (*Build order*) | 0 of 33 done |

---

## Corrections found while writing this plan

These change what some tasks do, so they are stated before the tasks. Each was settled by reading the code.

| Item | What the gap analysis says | What the code shows | Effect on the plan |
|---|---|---|---|
| R-09 (Registers tab spinner) | `RegistersTab.tsx` has no error branch (GAP_ANALYSIS since corrected) | `src/renderer/src/screens/clients/tabs/RegistersTab.tsx:59-72` returns `<ClientProblem … onRetry>` when `client.error ?? registers.error` is set, before the `Loading` at line 73 | **No task.** R-09 is not reproduced at this baseline. |
| R-13 (screens without renderer tests) | `screens/companies-house`, `reports`, `system` | Searching `tests/renderer` for each screen's component name finds no test for `RiskScreen`, `ForecastScreen`, `ReportsScreen`, `SecurityScreen`, `AssistantScreen`, `ClientCompaniesHouseTab`, `CompaniesHouseSection`, `AssistantSection` or `DesignGallery`; they are drawn only by `tests/renderer/slots.test.tsx` | Characterisation tests P3.4–P3.7 come before any split of those screens. |
| GAP-TRD-21 (CI failure at `b054534`) | "probably the certificate serial fixture" (`04_TRD.md` since corrected) | At `8a01ebf`, `tests/main/comms/test-cert.ts:38-39` cleared only the top bit of the first serial byte (`serial[0] &= 0x7f`). When that byte was `0x00` and the next below `0x80`, `int()` (line 17) emitted a non-minimal DER INTEGER, which strict DER parsers refuse | P1.2 fixed the fixture (`85f3998`, pass 21): the first byte is now `0x01`–`0x7f` (`test-cert.ts:41-42`). |
| D-12 (untracked specs) | 01–04 untracked (GAP_ANALYSIS since corrected) | All five specs and the gap analysis are committed in `50457fa` | P1.1 only records the pass and this plan. |
| R-05 (Deadlines list) | `deadlines.ts:355` caps the *done* view at 20,000 rows | The *open* view (`deadlines.ts:337-338`) loads every open deadline with no cap and filters in JS | P2.18 and P2.19 cover both views. |
| R-15 (client fee) | Two sources | No code in `src/main` writes `clients.fee_pence` (only `0001_core.ts:197` defines it; `forecast.ts:192,250` reads it), so the fallback can only ever see `NULL` on databases made by this build | P2.31 is low risk whichever way OD-8 goes. |

---

## Questions for the clean-slate review

Raised by batch 7's build agents (P8.16 to P8.29a) and batch 8's (P8.18f to P8.47) and kept here for the one clean-slate review that covers everything since pass 46 (`CLAUDE.md`, *Review & retrospective gate*). Nothing is built for them before that review answers them; an answer that needs a change is filed then as a lettered task.

- **The *Manage authority* link (P8.16).** Settings → HMRC's **Disconnect** points to `https://www.tax.service.gov.uk/applications-manage-authority`, and to `https://test-www.tax.service.gov.uk/applications-manage-authority` for the sandbox (`src/renderer/src/screens/hmrc/settings/useHmrcSettings.ts:29-30`), as 07 §30.1 asks ("use HMRC's *Manage authority* page", KB §B5). The build agent chose the address; the review checks it is HMRC's real address for withdrawing a software application's authority, in production and in the sandbox, and corrects it or removes the sandbox link if not.
- **The NINO in the renderer (P8.28, P8.29).** The HMRC tab's **De-authorise** and the Request authorisation dialog reveal the client's NINO into the renderer with `clients.reveal` (`src/renderer/src/screens/hmrc/client/useClientHmrc.ts:202`, `useRequestAuthorisation.ts`) and send it to the `hmrcAgent.*` channels. 07 says the NINO is "opened only in main" (§27.3, the *A VRN or NINO* row) and lists what the renderer never receives (§26.6: tokens, the secret, period keys, raw HMRC bodies), and the HMRC module never reads the vault (§26.6, §31 item 4). The review decides whether revealing the NINO to the person and sending it back is allowed by 07, or whether the main process should read the client's sealed NINO itself when the channel names the client, so that it never crosses to the renderer for HMRC's sake.
- **The client's approval method (P8.36).** `vat_returns.client_approval_method` is free text (`1219_vat_returns.ts`), because neither 07 (§30.3, OD-51: "date, method, optional document") nor the plan records a list of methods. The review decides whether it stays free text or becomes a list (for example email, a signed copy, in person, a portal), which would be a new migration with a CHECK and the dialog's choices (P8.45).
- **The refusal code on a VAT return (P8.36).** Migration 1219 added `vat_returns.refusal_code`, held only on a refused row, which P8.36's Acceptance didn't list (07 §27.2 row 1219 names HMRC's receipt fields, not the refusal). P8.41 sets it from HMRC's code, and P8.45a shows the code as a sentence. The review confirms the column against 07 and `05_Schema.md` §6.3.10, or files its removal.
- **The VAT customer-information and financial-details paths (P8.38).** The VAT client's `/information` and `/financial-details/{chargeReference}` paths follow 07's names (`src/main/integrations/hmrc/apis/vat.ts`), not a reading of HMRC's sandbox, so they are unverified until C13.7's endpoint check (P8.97). The review confirms they wait for C13.7, or files a task to check them against HMRC's published OpenAPI file sooner.
- **The sandbox tools card for a manager and on production (P8.18f).** P8.18f's Acceptance said a manager and production see nothing (the test's "not shown"); as built, they see the card with its one-line reason (the hook's not-partner and production states), with no tool and no `hmrcSandbox.*` call (P8.18f's note). The review decides which 07 §30.1 wants, and files the change to either the screen or the Acceptance.
- **Two columns on `hmrc_payment_journeys` (P8.46).** Migration 1220 added `status_checked_at` (for the status poll's index) and `updated_at`, which P8.46's Acceptance didn't list (07 §27.2 row 1220). The review confirms them against 07 and `05_Schema.md` §6.3.11, or files their removal.

---

## Owner decisions needed

A task naming `OD-n` cannot start until the owner's choice is recorded in the document shown. OD-46 to OD-52 were decided by the owner on 31 Oct 2026, OD-57 on 1 Nov 2026, and OD-3 to OD-6, OD-9, OD-16, OD-21, OD-25 to OD-27, OD-29 to OD-45, OD-53, OD-55, OD-58 and OD-61 to OD-66 on 2 Nov 2026 (OD-18 deferred), and OD-59, OD-60 and OD-67 on 3 Nov 2026; a row's *Blocks* lists the tasks whose *Depends on* names it, and "cited in" the tasks that apply it without waiting on it. Each row cites the gap that asks for the decision.

| Id | Decision | Options | Record in | Gap | Blocks |
|---|---|---|---|---|---|
| OD-1 | Version line | (a) this build continues the earlier build's line (`5.0.0`, kept as the branch `archive/earlier-build-5.0.0`) at 5.1.0 or later; (b) 1.0.0 stays as a new product line | `01_PRD.md` §1.3 | R-04 | P1.23, P1.24 |
| OD-2 | What a presenter (`*View.tsx`) may hold | (a) strict: no hooks except visual ones (`useId`, focus, `useReducedMotion`); (b) ephemeral UI state (open/closed, hover, which tab) may stay as `useState` | `03_UI_Spec.md` §7.1 | GAP_ANALYSIS §2.1 | P3.1 onward |
| OD-3 | Forecast, Reports and Security for staff | **Decided (owner, 2 Nov 2026): (a) manager-only: handlers refuse staff** (OD-64 to OD-66 put them to work). (a) manager-only: handlers refuse staff; (b) open to staff with their own-client scope: routes lowered to `staff` | `01_PRD.md` §3.2 | GAP-05, GAP-AF-08 | P1.51, P3.18 |
| OD-4 | Import for managers | **Decided (owner, 2 Nov 2026): (b) partner-only: main refuses managers** (OD-64 to OD-66 put them to work). (a) managers may choose and preview: route `minRole` → `manager`; (b) partner-only: main refuses managers | `01_PRD.md` §3.2 | GAP-08, R-18, D-07 | P1.52 |
| OD-5 | Who owns the licence and the vault | **Decided (owner, 2 Nov 2026): (a) partners and managers (code as is; fix the words)** (OD-64 to OD-66 put them to work). (a) partners and managers (code as is; fix the words); (b) partners only (fix the handlers) | `01_PRD.md` §3.2; `docs/ADMIN-GUIDE.md` | GAP-02 | P1.53 |
| OD-6 | Settings that stay open while read-only | **Decided (owner, 2 Nov 2026): (b) the policy text lists exactly what stays open** (OD-64 to OD-66 put them to work). (a) flag email, Companies House, assistant, billing numbering, practice identifiers and vault set-up `allowWhenReadOnly`; (b) change the policy text to list exactly what stays open | `01_PRD.md` §6.3 | GAP-11 | P1.54, P1.55 |
| OD-7 | Revealing sealed values | Per value (NI number `clients.reveal`, AML ID number `aml.reveal`, authorisation code `references.revealAuthorisationCode`): recent re-authentication yes/no; manager or above yes/no | `01_PRD.md` §3.2; `05_Schema.md` §7 | GAP-SC-13 | P1.56–P1.58 |
| OD-8 | Source of a client's fee | (a) services only (`client_services.fee_pence`), the fallback goes; (b) add a fee to `ClientInput` | `05_Schema.md` §6.1.1 | R-15, GAP-07 | P2.31 |
| OD-9 | Schema value rules | **Decided (owner, 2 Nov 2026): `client_members.capital_pence` may not be negative; instants (`*_at`) get a shape check; orphan `ch_company_state` rows are kept on purpose, as a former client's Companies House history** (OD-64 to OD-66 put them to work). `client_members.capital_pence` may be negative or not; whether instants (`*_at`) get a shape check; whether orphan `ch_company_state` rows are kept on purpose or cleaned up | `05_Schema.md` §3.2, §6.1.6 | GAP-SC-05, -06, -07 | P1.40, P1.41 |
| OD-10 | `recovered-from-claude-chat/` | Keep in the tree, or remove (283 tracked files: removal needs a one-off exception to the three-file rule, which only the owner can grant) | `04_TRD.md` §4.1 | D-13 | P1.18 |
| OD-11 | Database key custody | Wrap `database-key.json` with the OS key store (Electron `safeStorage`: DPAPI on Windows), recovery sheet as fallback; or accept Windows account protection | `04_TRD.md` §9.3 | GAP-SC-11, PRD GAP-14, GAP-TRD-16 | P1.20, P2.46 |
| OD-12 | Audit chain key and anchor | Where the MAC key lives (not derivable from the database file) and where the chain head is anchored outside the file | `05_Schema.md` §9 | GAP-SC-10, GAP-TRD-15 | P2.46, P2.47 |
| OD-13 | Stored documents at rest | Encrypt with a key derived from the database key, or record that OS account protection is enough | `05_Schema.md` §8 | GAP-SC-15 | P2.48, P2.49 |
| OD-14 | Support phone on About | Allow `tel:` in the external-link allow-list, or show the number as copyable text | `02_AppFlow.md` §11.23 | GAP-AF-09 | P3.21 |
| OD-15 | CSP `style-src 'unsafe-inline'` | Remove (needs every inline style moved), or record as an accepted risk | `04_TRD.md` §9.8 | GAP-TRD-11 | P2.45 |
| OD-16 | Outbound proxy | **Decided (owner, 2 Nov 2026): every outbound call follows the OS proxy, Companies House and HMRC included** (OD-64 to OD-66 put them to work). Every outbound call follows the OS proxy, or none does | `04_TRD.md` §10.6 | GAP-TRD-13 | P2.8 |
| OD-17 | Ollama loopback endpoint | Accept an unauthenticated loopback responder in the threat model, or verify it | `04_TRD.md` §10.4 | GAP-TRD-19 | P2.50 |
| OD-18 | GitHub Actions billing | **Deferred (owner, 2 Nov 2026):** checks run locally on each branch for now; P1.5 and P8.96 wait until the owner restores GitHub billing. Restore it (5 of the latest 6 runs failed in 4-5 s, before any step; GAP-TRD-21) | `04_TRD.md` §12.6 | GAP-TRD-21 | P1.5, P8.96 |
| OD-19 | Who opens Import corrections | (a) partners only; (b) managers too (follows OD-4) — recommended (a), (b) if OD-4 chooses (a) | `07_Onboarding_Corrections.md` §11 | GAP-15 | P5.16, P5.24 |
| OD-20 | Retention for held email addresses | A number of days from the import, then automatic deletion; recommended 90, no per-row extension | `07_Onboarding_Corrections.md` §11 | GAP-15 | P5.1, P5.20 |
| OD-21 | Historic periods | **Decided (owner, 2 Nov 2026): (b)** (OD-64 to OD-66 put them to work). (a) import as `not_needed` with a reason; (b) a `historic` flag on `deadlines` — recommended; (c) a separate table | `07_Onboarding_Corrections.md` §11 | GAP-15, KL-19 | P5.2, P7.12, P8.104 |
| OD-22 | Omission unit | Per client and per optional sheet — recommended; or per row | `07_Onboarding_Corrections.md` §11 | GAP-15 | P5.6 |
| OD-23 | Reveal rule for held values | Recent password re-entry yes/no; partner-only yes/no — recommended yes to both, aligned with OD-7 | `07_Onboarding_Corrections.md` §11; `01_PRD.md` §3.2 | GAP-15, GAP-SC-13 | P5.16, P5.17 |
| OD-24 | Workbook passwords | (a) loaded from the workbook whenever it is chosen — recommended; (b) sealed into a holding store at import time | `07_Onboarding_Corrections.md` §11 | GAP-15 | P5.29 |
| OD-25 | Lift the §7 non-goal to "one PC at a time on a shared folder, enforced by a lease" (§15.3), or keep backup-and-restore as the only way between PCs | **Decided (owner, 2 Nov 2026): lift it, one PC at a time, with the copy saying so** (OD-64 to OD-66 put them to work). Recommended: Lift it, one PC at a time, with the copy saying so | `07_Onboarding_Corrections.md` §19 | GAP-16 | P6.1–P6.8, P6.31–P6.33; also cited in P8.106 |
| OD-26 | The key file on a shared folder: (a) never — each PC keeps its own, given once from the recovery sheet; (b) beside the database on the share | **Decided (owner, 2 Nov 2026): (a)** (OD-64 to OD-66 put them to work). Recommended: (a) | `07_Onboarding_Corrections.md` §19 | GAP-16 | P6.1–P6.8, P6.31–P6.33 |
| OD-27 | What the daily check may change on the client record: (a) company status only, the rest through *Update from Companies House*; (b) also name, year end and address | **Decided (owner, 2 Nov 2026): (a)** (OD-64 to OD-66 put them to work). Recommended: (a) | `07_Onboarding_Corrections.md` §19 | GAP-16, GAP-17 | P6.12–P6.16, P6.31, P6.32; also cited in P7.52, P7.52c |
| OD-28 | The government sign-in switch at first run: (a) on, no question; (b) asked in the Vault step, default on; (b′) asked, default off; (c) off | Recommended: (b); (b′) if the HMRC integration goes ahead (OD-34, §31 item 4) | `07_Onboarding_Corrections.md` §19 | GAP-18 | P6.21–P6.23, P6.31, P6.32 |
| OD-29 | The deadline corrections that fix today's behaviour (C6.1–C6.11 without C6.1a and C6.3b; C6.14–C6.14b; C6.17; the read-only health check C6.18, C6.18a, C6.18d; C6.19): (a) run before P2.53 as Phase 3 correction tasks (`P3.n`, "Depends on: P1.1", committed as `fix(...)`, each citing GAP-19; the precedent is P3.111a), with `CLAUDE.md` amended first to name them as the allowed exception, then `.cursorrules` (C14.7); (b) wait for P2.53 like everything else. C6.3b (P11D, partnership, trust and CIS from evidence) creates new recurring deadlines, so it waits for P2.53 unless the owner accepts it as a fix | **Decided (owner, 2 Nov 2026): (a)** (OD-64 to OD-66 put them to work). Recommended: (a): the practice is using the app with this data | `07_Onboarding_Corrections.md` §32 | GAP-19 | P7.1–P7.11, P7.14, P7.14a, P7.14b, P7.17–P7.19, P8.107; also cited in P6.33, P7.1a, P8.106 |
| OD-30 | Lift the PRD §7 non-goal "HMRC filing or MTD submission through HMRC APIs" and the §4.6 sentence; reword §8 | **Decided (owner, 2 Nov 2026): as recommended** (OD-64 to OD-66 put them to work). Recommended: Lift it, for the tiers of OD-31 | `07_Onboarding_Corrections.md` §32 | GAP-20 | P8.1–P8.29, P8.31–P8.48, P8.51–P8.66, P8.71–P8.83, P8.95, P8.95e, P8.96, P8.101; also cited in P7.53 |
| OD-31 | Release scope: R1 = Agent Authorisation, VAT (MTD), Check a UK VAT number, Initiate payment (subject to A4 e), sync and verification; R2 = Income Tax read-only, sandbox now, production after SDST confirms; filing and the rest later | **Decided (owner, 2 Nov 2026): as recommended** (OD-64 to OD-66 put them to work). Recommended: As stated | `07_Onboarding_Corrections.md` §32 | GAP-20 | P8.39, P8.91, P8.101; also cited in P8.47, P8.48, P8.77, P8.97, P8.99 |
| OD-32 | The client secret and the connection method: (a) vendor secret delivered with the licence, sealed, rotated by licence update, `DESKTOP_APP_DIRECT` (C7.1a, after its own design pass); (b) a vendor token and pacing service, `DESKTOP_APP_VIA_SERVER` | **Decided (owner, 2 Nov 2026): as recommended** (OD-64 to OD-66 put them to work). Recommended: (a) for R1 and the pilot; (b) before more than about 10 firms are live, unless HMRC raises the limit (§26.7) | `07_Onboarding_Corrections.md` §32 | GAP-20 | P8.1, P8.1a, P8.102, P8.104 |
| OD-33 | `Gov-Client-Multi-Factor`: (a) omitted with HMRC's written agreement; (b) optional TOTP sign-in first (closes GAP-06; rewords the PRD §7 non-goal) | **Decided (owner, 2 Nov 2026): as recommended** (OD-64 to OD-66 put them to work). Recommended: (b) before production; (a) is fine in the sandbox | `07_Onboarding_Corrections.md` §32 | GAP-21, GAP-06 | P8.95, P8.95e, P8.97, P8.101; also cited in P8.95b, P8.95c, P8.95d |
| OD-34 | Stored sign-ins and HMRC's terms: keep the vault separate from the HMRC module, revisit OD-28 to default **off**, answer the questionnaire as §31 item 4 | **Decided (owner, 2 Nov 2026): as recommended** (OD-64 to OD-66 put them to work). Recommended: Yes | `07_Onboarding_Corrections.md` §32 | GAP-20 | P6.21, P8.93; also cited in P8.19 |
| OD-35 | The VAT registration date: (a) clients migration 0414 `vat_registered_on` (0411–0413 are reserved by Phase 1), with an onboarding gap when the VAT service is on and a field on the client form; (b) inside an integrations table | **Decided (owner, 2 Nov 2026): as recommended** (OD-64 to OD-66 put them to work). Recommended: (a) | `07_Onboarding_Corrections.md` §32 | GAP-20 | P8.23, P8.64b, P8.104; also cited in P8.23b, P8.23c, P8.23d |
| OD-36 | Roles as §30.7 (connect partner; file manager; staff prepare) | **Decided (owner, 2 Nov 2026): as recommended** (OD-64 to OD-66 put them to work). Recommended: As §30.7 | `07_Onboarding_Corrections.md` §32 | GAP-20 | P8.41, P8.42, P8.45, P8.101; also cited in P8.14, P8.62a, P8.63b |
| OD-37 | Licence: a production HMRC connection needs an entered licence (the trial uses the sandbox only); while read-only, only Disconnect and the log export stay open | **Decided (owner, 2 Nov 2026): as recommended** (OD-64 to OD-66 put them to work). Recommended: Yes | `07_Onboarding_Corrections.md` §32 | GAP-20 | P8.101, P8.102; also cited in P8.9, P8.14, P8.14a, P8.16c, P8.63b |
| OD-38 | Reword the payments non-goal for the Initiate payment hand-off | **Decided (owner, 2 Nov 2026): as recommended** (OD-64 to OD-66 put them to work). Recommended: Yes | `07_Onboarding_Corrections.md` §32 | GAP-20 | P8.39, P8.46, P8.47, P8.101 |
| OD-39 | The background sync sends `BATCH_PROCESS_DIRECT` headers; person-started calls send `DESKTOP_APP_DIRECT` (confirm with SDST, A4) | **Decided (owner, 2 Nov 2026): as recommended** (OD-64 to OD-66 put them to work). Recommended: Yes | `07_Onboarding_Corrections.md` §32 | GAP-20 | P8.9a, P8.104 |
| OD-40 | HMRC's authority:<br>• HMRC's due date wins.<br>• HMRC's *received* closes open generated, imported and historic rows (manual rows only on the exact key).<br>• Filed HMRC periods are inserted as filed history for 24 months (OD-50 for periods before the service's start).<br>• Stagger, registration date, Flat Rate Scheme, `mtd_vat`, the VAT service and `mtd_income_tax` change only after a person applies a preview.<br>• HMRC never adds a service by itself. | **Decided (owner, 2 Nov 2026): as recommended** (OD-64 to OD-66 put them to work). Recommended: As stated | `07_Onboarding_Corrections.md` §32 | GAP-20 | P8.62, P8.103; also cited in P8.54, P8.55 |
| OD-41 | At import, open imported rows due more than N days before the import day come in as history (with OD-21 (b)) | **Decided (owner, 2 Nov 2026): as recommended** (OD-64 to OD-66 put them to work). Recommended: N = 90 | `07_Onboarding_Corrections.md` §32 | GAP-20 | P7.13; also cited in P7.13a |
| OD-42 | Shadow mode and the breaker:<br>• Shadow mode for at least 14 days and 10 runs for the clients concerned, every difference (insert, close, supersede, remove, rekey, due-date move) explained, plus a 20-client comparison with the agent services account; the sign-off is recorded and enforced in main (§29.4).<br>• Breaker thresholds as §27.1, for every trigger.<br>• **Partners** accept held changes. | **Decided (owner, 2 Nov 2026): as recommended** (OD-64 to OD-66 put them to work). Recommended: As stated | `07_Onboarding_Corrections.md` §32 | GAP-20 | P8.63, P8.100, P8.102; also cited in P8.55, P8.56, P8.58, P8.63b |
| OD-43 | Production HMRC on a shared data folder only after C1.2 (the lease), re-checked before every refresh and write | **Decided (owner, 2 Nov 2026): as recommended** (OD-64 to OD-66 put them to work). Recommended: Yes | `07_Onboarding_Corrections.md` §32 | GAP-20 | — (cited in P6.2, P8.58) |
| OD-44 | Retention: API log 24 months, sync runs 400 days, raw responses the latest accepted, the latest held and the two before | **Decided (owner, 2 Nov 2026): as recommended** (OD-64 to OD-66 put them to work). Recommended: As stated | `07_Onboarding_Corrections.md` §32 | GAP-20 | P8.102, P8.104; also cited in P8.10, P8.51, P8.51a, P8.53, P8.53a, P8.57, P8.58 |
| OD-45 | Income Tax rows:<br>• One `mtd_update` per quarter combining the client's businesses.<br>• A supporting agent keeps the SA row marked "filed by the client's main agent".<br>• `mtd_income_tax` on but HMRC says not signed up: keep the projection with a plan problem. | **Decided (owner, 2 Nov 2026): as recommended** (OD-64 to OD-66 put them to work). Recommended: As stated | `07_Onboarding_Corrections.md` §32 | GAP-20 | P8.80 |
| OD-46 | The year in progress (DC-8), roll-forward, stopping deadlines, deadlines added by hand, and changed accounting periods | **Decided (owner, 31 Oct 2026): (b), extended**, in five parts; the design is §36 | `07_Onboarding_Corrections.md` §32 | GAP-19 | P8.101 |
| OD-47 | The feed cohort: `hmrc.feedsDeadlines` is `off` (shadow), `pilot` (a partner-kept list of clients) or `all`; moving on needs the recorded sign-off; an environment switch, a different ARN, a parser change or a change to the HMRC rules returns it to `off` | **Decided (owner, 31 Oct 2026): yes**, a small pilot group first, with a recorded sign-off before each step | `07_Onboarding_Corrections.md` §32 | GAP-20 | P8.63a, P8.100; also cited in P7.53, P8.59 |
| OD-48 | When the feed stops for a client or for all: (a) **freeze**: keep every HMRC row, mark open ones *HMRC, stale* and ask a person; (b) return to the rules, which deletes the keys the rules do not make | **Decided (owner, 31 Oct 2026): (a)**, keep its deadlines, never delete them | `07_Onboarding_Corrections.md` §32 | GAP-20 | — (cited in P7.53, P8.54, P8.55, P8.59) |
| OD-49 | Shared VRNs and VAT groups: a VRN feeds at most one live client, chosen by a person; the others are flagged as group members; a client's feed starts only after a person confirms HMRC's business is this client | **Decided (owner, 31 Oct 2026): yes**, VAT group members flagged, never given duplicate returns | `07_Onboarding_Corrections.md` §32 | GAP-20 | — (cited in P7.53, P8.56b, P8.59, P8.62, P8.62a) |
| OD-50 | Service dates: open obligations before the VAT service's start are inserted with a flag; nothing is inserted for periods ending after the service ended; filed history before the start is (a) inserted, labelled "filed before the practice acted (HMRC's record)" and left out of the practice's figures, or (b) left out | **Decided (owner, 31 Oct 2026): (a)**, labelled as before the practice's time and kept out of its figures | `07_Onboarding_Corrections.md` §32 | GAP-20 | — (cited in P7.53, P8.54) |
| OD-51 | The client's approval before filing: a required "client approved on {date} by {method}" with an optional document, stored with the return, because the agent declaration says the client approved it | **Decided (owner, 31 Oct 2026): yes, required** | `07_Onboarding_Corrections.md` §32 | GAP-20 | P8.36, P8.41, P8.45; also cited in P7.53 |
| OD-52 | Part A's sweep before HMRC is live: for VAT and MTD rows of clients with a VAT number, offer only *Treat as history* until Stage 6, so HMRC closes them with the real received date (§27.4 also corrects a sweep's guessed filing date) | **Decided (owner, 31 Oct 2026): yes**, *Treat as history* only | `07_Onboarding_Corrections.md` §32 | GAP-20 | — (cited in P5.15, P5.28) |
| OD-53 | Who may use OD-46's actions: add a deadline (staff for their own clients, managers and partners for all); change a due date by hand, return it to the worked-out date, stop a client's deadlines and change the accounting period (managers and partners); a period over 18 months (partners only) | **Decided (owner, 2 Nov 2026): as §30.7** (OD-64 to OD-66 put them to work). Recommended: As §30.7 | `07_Onboarding_Corrections.md` §32 | GAP-19 | P8.101; also cited in P7.34, P7.35, P7.43, P7.49 |
| OD-54 | Sign-off of the statutory readings the rules will use: CA 2006 s442(3) (a first period over 12 months, including one extended or shortened), s442(4) (a shortened period: 3 months from the notice), s390(3) (the 7-day rule), s391(5) (only the first period as set at incorporation) and s392 (shortening has no minimum; extensions capped at 18 months by s392(5) and once in 5 years by s392(3), both errors with their listed exceptions; no change to a previous period after its filing deadline, s392(4)), s853A (the next confirmation statement runs from the date actually used), FA 1998 Sch 18 para 14(1) (the CT600 date of a split period), CTA 2009 s10(1)(a) (CT periods of at most 12 months) and s10(1)(d) and s12 (a CT period ends when trading stops or winding up begins, never on dissolution) | Recommended: A qualified person at the practice signs them off before C15.7 and C15.26; each basis cites its section, and any date can be changed by hand | `07_Onboarding_Corrections.md` §32 | GAP-19 | P7.27, P7.46; also cited in P6.33, P7.25c, P7.51 |
| OD-55 | Extend OD-29's early set with OD-46's fixes C15.1–C15.7 (except C15.5c and C15.6b) and C15.13 (data lost on a year-end edit, a reopen or a touched row; a period not ended marked filed; wording). DC-20, the missing next deadline after a filing, is not in this set: it comes with C15.8 and C15.9 in Stage 4 | **Decided (owner, 2 Nov 2026): (a)** (OD-64 to OD-66 put them to work). Recommended: (a) yes, as Phase 3 correction tasks under C14.7, because they stop data loss today | `07_Onboarding_Corrections.md` §32 | GAP-19 | P7.21–P7.27, P7.33, P8.107; also cited in P6.33 |
| OD-56 | Annual VAT stays on the client's year end when the accounting period changes; the preview warns | Recommended: Yes | `07_Onboarding_Corrections.md` §32 | GAP-19 | — (cited in P7.46, P8.106) |
| OD-57 | Whether P3.94a and P3.94b count as fixes under the feature freeze (asked by pass 28): both correct what the Import screen already offers, the passwords Settings → Import promises and a commit held to the file its report checked | **Decided (owner, 1 Nov 2026): yes**, both are fixes | this file | GAP-15 | — (cited in P3.94b) |
| OD-58 | Whether the fixes pass 33's screenshots found, and the smoke script's artefacts, count as fixes under the feature freeze | **Decided (owner, 2 Nov 2026): yes** ("fix them") | this file | pass 33 | P3.94e, P3.94f, P3.94g, P3.94h, P3.94i, P3.94j, P3.94n, P3.94o, P3.94p, P3.94q, P3.94w |
| OD-59 | P1.25 edits the released migration 0801, its output unchanged, which `CLAUDE.md` (*Schema changes only through migrations*) forbids without exception | **Decided (owner, 3 Nov 2026): (b).** P1.25 leaves migration 0801 exactly as released and pins its seed with a test against a literal copy; `CLAUDE.md` keeps its rule without exception. (a) `CLAUDE.md`, then `.cursorrules`, names this one exception (as P8.107 does for the freeze); (b) P1.25 leaves 0801 as released and pins its seed with a test against a literal copy — recommended | `CLAUDE.md` (a) or this file (b) | GAP-SC-02 | P1.16f |
| OD-60 | Whether a regenerated `schema.generated.ts` counts towards the three-code-file limit, which decides how Phase 5's migration tasks are re-cut | **Decided (owner, 3 Nov 2026): (b).** A regenerated `schema.generated.ts` doesn't count towards a task's three code files: it is written by a command and never edited by hand (rule 2). (a) it counts; (b) it doesn't, being produced by a command and never edited by hand (`CLAUDE.md`, *Types follow the schema*) — recommended | this file (rule 2) | pass 34 | P1.16f |
| OD-61 | What strength a rule or divider draws at. `03_UI_Spec.md` §2.4 asks only for "an opacity or `.hairline`"; the code draws list dividers at 10 %, 40 % and 60 % of the border colour and table and figure rules at 60 %, beside `.hairline` rules at the token's own 8 to 10 % (pass 39, pass 40) | **Decided (owner, 2 Nov 2026): (a)**, "if it is helpful and doesn't contradict anything": every rule and divider at the hairline (`.hairline`, which P3.94n makes reach a list's dividers, or the token itself through `[color:var(--hairline)]`, P3.94j), a table's header and totals rules included. Checked against that condition, those take the plain hairline, not the strong one the option named, because `docs/design/PALETTES.md` keeps `borderStrong` for inputs and Reduce transparency (`:177`). The tables do not settle it either way: `GlassTable`'s header rule is the hairline, but the tables that draw their own `<table>` rule theirs at `line/60` (P3.37a; this reason corrected by P3.94y, after pass 46). `line` with an opacity stays for fills, box borders and control borders; a 1 px fill drawn as a separator is a rule (P3.37h). (b), keeping today's strengths, was not chosen | `03_UI_Spec.md` §2.4 | GAP-UI-17 | P3.37a, P3.37b, P3.37c, P3.37d, P3.37e, P3.37f, P3.37g, P3.37h |
| OD-62 | Whether the six fixes pass 43's screenshots found count as fixes under the feature freeze: the card header's action, the tab strip's cut-off end, the main scrollbar's corners, the Import tile's caption, *Last changed* and the tick badge | **Decided (owner, 2 Nov 2026): yes** ("fix all of them and go next") | this file | pass 43 | P3.94t, P3.94u, P3.94v, P3.94w, P3.94x (pass 46 applies it to the same defects in Activity's cards and the sidebar) |
| OD-63 | Whether HMRC submissions and AML checks stay one screen with two tabs (`hmrcAml`, `src/renderer/src/navigation/routes.ts:110`, `src/renderer/src/screens/compliance/HmrcAmlScreen.tsx`), and when a split is done | **Decided (owner, 2 Nov 2026): two screens, right after `fix/screens-from-pass-43` merges** ("HMRC & AML should be seperate"): *HMRC* and *AML*, each with its own sidebar entry under Compliance and its own route, an old `hmrcAml` address or remembered route sent to the matching one; taken before P3.94l, while the screen is fresh and before Phase 8 builds on the HMRC tab. The options not taken were two sidebar entries opening the one screen on its tab, and the split just before Phase 8. It moves the two tabs that exist into two screens and adds no capability, so its tasks are refactors the owner asked for under the freeze; the three-file limit cuts it into six tasks on one branch | this file | the owner's request | P3.175, P3.176, P3.177, P3.178, P3.179, P3.180 |
| OD-64 | How fast the plan is built, and whether HMRC and Companies House wait for Phases 1 and 2 | **Decided (owner, 2 Nov 2026), "go ahead with code writing first and try to achieve the finishing line ASAP, we will review after building the app"; "HMRC INTIGRATION with API IS THE MOST CRUITIAL PART":** (1) the three-code-file limit is per task, and a prompt may take several tasks in a row, each committed, gated and ticked; (2) the freeze is lifted for the HMRC integration (Phase 8) and the Companies House watch (6B), with the tasks they depend on, so P2.53 no longer gates them; (3) the per-task reviews and the five-task review gate wait until the app is built, then one clean-slate review covers everything since pass 46; (4) a task's gates go in its note, and a branch's checks are recorded once, as the *Full check* at its merge. `CLAUDE.md` and `.cursorrules` say so | `CLAUDE.md`, this file (rules 3, 7 and 9) | the owner's request | — (cited in the Build order) |
| OD-65 | The order once OD-64 lifts the freeze | **Decided (owner, 2 Nov 2026): the shortest path to HMRC.** Finish `fix/screens-from-pass-43` (P3.94y and the merge) and HMRC and AML's split (P3.175 to P3.180a); then only the tasks HMRC's tasks name, with HMRC's foundation, agent authorisation, VAT and the sync (8A to 8D); then the Companies House watch (6B); then Income Tax read-only and the rest of Phase 8 that needs neither HMRC nor the owner; then the rest of the plan in its order. Not taken: HMRC at once, building prerequisites only when needed; the plan's order unchanged | this file (*The order in full*) | the owner's request | — (the HMRC path in *The order in full*) |
| OD-66 | How often HMRC and Companies House are read ("make sure it works to gather new data and update the database on every run") | **Decided (owner, 2 Nov 2026): at each start and every four hours while the app is open.** At start, whatever was last fetched over an hour ago is fetched; after that, whatever was fetched over four hours ago, with *Refresh now*; each fetch updates the database (Companies House within OD-27, HMRC within OD-40). Not taken: everything at every start; once a day | this file | the owner's request | P6.17a; also cited in P8.58, P8.60 |
| OD-67 | How many sidebar entries a role may have. A test holds every role to the brief's fourteen (`tests/renderer/router.test.ts:23-27`), so that the list fits the default 1360 × 860 window unscrolled; managers and partners have fourteen, and OD-63's split (P3.175) and the Companies House watch (P6.14) add two | **Decided (owner, 3 Nov 2026): "Allow 16, tighten spacing".** Up to sixteen entries; the sidebar's rows are made a little shorter so that sixteen still fit a 1360 × 860 window without the list scrolling; staff have twelve. Not taken: sixteen at today's row size, the list scrolling a little; keeping fourteen by taking Risk and the watch off the sidebar | this file | P3.175, which found the test failing | P3.175a; also cited in P3.175, P6.14 |

## Build order

This is the order to take every task in, with the owner's actions and the checks between stages. It follows `07_Onboarding_Corrections.md` §34 (Stages 0 to 8) and extends it to Phases 1 to 4. Each of the 728 tasks appears once in *The order in full*, after everything its *Depends on* names. A script checks this each time the order changes: in passes 26, 28, 34, 40 and 46 (P1.16b's move of P1.2a, in `e3e62a6`, was first checked in pass 34), and, where a commit outside a pass files or moves tasks, in that commit, whose message gives the rerun (`7932a18`, `3d765b8`, `3e56e46`, `ae5eede`).

1. **Take tasks in the order listed.** A range such as `P7.28a–P7.31` means every task this plan lists from the first to the last, lettered tasks included, in the plan's order. The phase still says what a task is; this section says when it is done.
2. **When the next task waits for a decision,** take the next task in the same stage that doesn't, and come back to it once the decision is recorded. If everything left before a release is waiting, the release may be cut without those tasks, which join the next one, and the next stage starts. **Nothing is merged ahead of a release:** a task listed after a release step stays on its branch until that release is cut (a task that needs it branches from it), so a release ships only what is listed before it. Stage 3 while OD-29 is open is the one exception (rule 6).
3. **Stage 0 runs alongside everything.** Its owner actions and document tasks never wait for code. Code waits for them only where a task or the stage table names them.
4. **Owner actions and stage steps are ticked below like tasks,** with the date. The owner actions are A1–A9, written out in 07 §32; the stage steps have S-ids. A step that checks the practice's data is recorded in `docs/PASSES.md` as a *Data check*: counts and reasons only, never a client's name or anything else that identifies one (07 §23.4). It checks data, not code, so it is taken at its step even when no file has changed, and steps that belong together are one pass. Neither counts towards the review gate's five tasks.
5. **A release** (S2.1, S3.1, S4.1, S4.4, S4.5, S6.1, S7.1):
   - raises the version and adds it to *What's new* (`RELEASING.md` §1);
   - once P1.26 is in, adds the SHA-256 of each migration it ships for the first time to `tests/fixtures/released-migrations.json`, in a `chore(db)` commit (`05_Schema.md` §4.3);
   - passes a full check and an installer pass on that one commit (`npm run build`, `npm run smoke`, `npm run dist:win:linux`), both recorded in `docs/PASSES.md` with the version. Until P4.29 records a Windows-built installer, the installer is the Linux-built test installer (`04_TRD.md` GAP-TRD-22);
   - until P4.31's real-Windows checklist has run, is also checked by hand as `RELEASING.md` §3 says, on a spare Windows PC or virtual machine with made-up data, never the practice's: installed over the release the practice runs, the data is kept, and once P1.22 is in, the pre-upgrade copy is made. The steps below say what else a release must check;
   - is then installed by the owner on every PC as `INSTALLING.md` *Upgrading to a new version* says, starting with Settings → Backups → **Back up now**, onto another drive if possible. The deadline check works every client's deadlines out again a minute after the app starts, and going back to the earlier version needs that backup (`RELEASING.md` §4).
6. **OD-29 and OD-55 change Stage 2.**
   - **OD-29 (a) and OD-55 (a):** Stage 2 runs as listed, before Stage 3.
   - **OD-29 (a) and OD-55 (b):** OD-55's two groups move to the start of Stage 4, in the same order. Stage 2's corrections that change keys (P7.1, P7.2, P7.7) then delete touched open generated rows on the old keys, as the app does today (07 §23.1); the backups taken before S2.1 and S2.3 still hold them.
   - **OD-29 (b):** Stage 2's deadline tasks move to the start of 4B, in the same order, and P8.107 is closed by OD-29. S2.1 to S2.4 are not taken: S4.1 releases those tasks with 4B, and S4.2 is the one re-import, with S2.3's checks and the in-app health check before and after. Its pass must also meet S2.4's conditions. Only the first group (P3.94a to P3.111b, with P1.2a, P3.94c and pass 34's fixes) stays in Stage 2, and it ships with S3.1.
   - **OD-29 still open when coding starts:** start Stage 3, merging as usual, but leave P1.20 until OD-29 is recorded, as if it waited for a decision (rule 2): S2.2 and S2.4 open a copy of the database with the plain key, which P1.20 wraps. The Phase 2 tasks that need all of Phase 1 wait with it. Once OD-29 (a) is recorded, finish the task in hand, do P8.107 and Stage 2, then return to Stage 3. S2.1 then also ships the Stage 3 work already merged, and its pass lists those tasks. Under OD-29 (b), take P1.20 straight away.
7. **Branches this order separates.** Tasks that share a branch are done in order on it (rule 4), and this order keeps them together, with five exceptions it makes on purpose: `docs/hmrc-specs`, `refactor/contract-logic-reexports`, `refactor/presenter-lint`, `feat/hmrc-report` and `fix/passwords-panel-reachable`. For the first four, merge the branch after the earlier group, and start the later group from the integration branch under the same name. `fix/passwords-panel-reachable` (P3.94a, then P1.2a on its own branch, then P3.94b) is instead fast-forwarded to the head of the line of stacked branches before P3.94b (P3.94b; P3.94c, note). The integration branch and "none (owner action)" are not branches it separates.

| Stage | What | Tasks | Starts | Ends (recorded) |
|---|---|---|---|---|
| **0. Now** | Owner actions A1–A8 (**A1 before about 11 Jan 2027**); the decisions, in the order of the table below; the document tasks that need only decisions, and those passes 28 and 34 found, which need nothing | 18 (8 done) | Now | Never a gate; runs alongside everything |
| **1. Diagnose** | A9: the deadline counts on a copy of the database | — | Now | A9's counts, without names |
| **2. Corrections before P2.53** | Four import-report corrections, a fix to two tests tied to one date (P1.2a) and the merge of the stacked branches with a full check (P3.94c); pass 34's fixes (P3.94d to P3.94l, P1.2b, P1.2c), pass 40's (P3.94m to P3.94s), pass 43's (P3.94t to P3.94v) and pass 46's (P3.94w to P3.94y); HMRC and AML as two screens (P3.175 to P3.180, OD-63); P7.6, then OD-55's first fixes; the rest of OD-29's deadline set; OD-55's period fixes; then a release, the re-import and the health checks | 67 (28 done) | P8.107 (the first group, P3.94a to P3.111b, needs nothing) | S2.4 |
| **H. The shortest path to HMRC** | OD-65, under OD-64: the tasks HMRC's tasks name; HMRC's foundation, agent authorisation, VAT and the sync; the Companies House watch with OD-66's schedule; then Income Tax read-only and the rest of Phase 8 that needs neither HMRC nor the owner | 250 (178 done) | After P3.180a | Its last branch's merge |
| **3. Foundation** | Phases 1 and 2, then their own release | 80 (2 done) | After S2.1 (now, while OD-29 is open: rule 6) | S3.1 |
| **4. What the practice sees** | 4B Part A's history and the rest of the workbook corrections, then the second re-import; 4C Phase 3's groundwork and the splits of every screen a later stage changes; 4D OD-46: the year in progress, roll-forward, stops, deadlines by hand, accounting periods; 4E the rest of Part A, then Part B, then the third re-import | 205 (1 done) | P2.53, merged after S3.1 | S4.7 |
| **5. HMRC in the sandbox** | The foundation, agent authorisation, VAT, sync and verification, the data readiness counts, Income Tax read-only, the second factor under OD-33 (b), the weekly regression, the HMRC guide, then the production application and its paperwork; under OD-65 the code is on the HMRC path, and only what waits for HMRC or the owner is left here | 5 | Stage 4 done; OD-30 to OD-45 recorded; P8.101–P8.104 written | S5.4 |
| **6. VAT live** | 6A the rest of Phase 3 and all of Phase 4, ending in the release candidate; 6B the evidence pack, HMRC's approval, the switch to production, shadow mode and the pilot | 140 | Stage 5 done | S6.5 |
| **7. Income Tax live** | HMRC's approval after SDST's answer, the production scope, a release and a reconnect; shadow mode and the pilot | 2 | SDST confirms (A4 a) | S7.3 |
| **8. Later** | 07's C12: Income Tax filing, the Assist APIs, the Self Assessment account, each after its own design pass (parked list) | — | HMRC availability; owner decisions | — |

### The order in full

Only the code spans are the order; the words around them say what each group is.

- **Stage 0.** The plan's adoption (done), the two corrections found by pass 28, of the rules mirror and of the documents (both done), which need nothing, and the document tasks, which need only decisions (the freeze exception is only for OD-29 (a)), with the document tasks pass 34 found (P1.16d needs the owner's wording, and P1.16f waits for OD-59 and OD-60): `P1.1, P8.106, P1.16a, P1.16b, P1.16c, P8.106a, P8.106b, P1.16e, P1.16d, P1.16f, P8.107, P8.101, P8.108, P8.102, P8.103, P8.104, P6.31, P6.32`.
- **Stage 1.** No tasks; the owner's A9.
- **Stage 2.** The import-report corrections (P3.94a, P1.2a, P3.94b, P3.94c, P3.94d, P3.94e, P3.94f, P3.94g, P3.94h, P3.94i, P3.94j, P3.94k, P3.94t, P3.94u, P3.94v, P3.94w, P3.94x and P3.94y are done): first P1.2a, which fixes two tests that pass only on 27 Oct 2026, so that the full test run ("How to use this plan" rule 5) passes for P3.94b and every task after it; then P3.94b on P3.94a's branch, so that the two ship together; then P3.94c, which merges the stacked branches and runs the first full check since pass 18. Then the fixes, each group under the pass that found it: pass 34's, the plan's rules after the merge (P3.94d) and the smoke script and the screens pass 33 looked at, on one branch (P3.94e to P3.94k, OD-58); then pass 43's six, which the owner asked for next, on a branch of their own (P3.94t to P3.94v, OD-62), with pass 46's after them on that branch (P3.94w to P3.94y); then HMRC and AML as two screens, which the owner also asked for next, on a branch of their own (P3.175 to P3.180a, OD-63): `P3.94a, P1.2a, P3.94b–P3.94k, P3.94t–P3.94y, P3.175a, P3.175, P3.176–P3.180a`. Then the shortest path to HMRC (OD-65, the next bullet), and after it the rest of this stage (*Stage 2, continued*): the rest of pass 34's fixes, the import's read (P3.94l) and two tests that depend on their order (P1.2b, P1.2c); then pass 40's, on a branch started once HMRC and AML's has merged (P3.94m's *Branch*): the plan's lists (P3.94m), four screen fixes (P3.94n to P3.94q, OD-58), the smoke run's description and the documents (P3.94r, P3.94s).
- **The shortest path to HMRC (OD-65), taken now.** OD-64 lifts the freeze for the HMRC integration and the Companies House watch, so these come straight after HMRC and AML's split: the tasks HMRC's tasks name (the foundation's schema, row types, value rules and permissions, the IPC errors and proxy, the records services in SQL, the deadline planner HMRC's dates feed, Part A's history flag and the data folder's lease), each as early as it is needed, with HMRC's foundation, agent authorisation, VAT and the sync (8A to 8D); then the Companies House watch, with OD-66's schedule (6B, P6.17a); then Income Tax read-only, the second factor and the HMRC guide (8E to 8G). Stage 0's HMRC documents (P8.101 to P8.104, P8.107) come before the code that names them. What waits for HMRC or the owner stays in Stages 5 to 7 (P8.91 to P8.94, P8.96 to P8.100, P8.1b). The follow-ups batch 7's build agents reported (P1.40c and P1.40d, P8.1e to P8.1g, P8.16d, P8.17b, P8.18f, P8.29b to P8.29e) are the first of the path still to do: the two date-check fixes first, as data-integrity fixes, then the HMRC ones in their places. Batch 8's (P8.1h and P8.1i, which re-cut P8.1f; P8.41a, P8.42b, P8.46b and P8.47a) sit in their places too. One branch is open at a time: when the next task's branch differs, the open one merges with its *Full check* (OD-64), and a branch name met again starts again from the integration branch, as rule 7 allows: `P7.21–P7.23, P7.25, P7.25a, P7.7–P7.7b, P7.18, P7.18a, P1.25, P1.26, P1.28, P1.33–P1.39, P1.40a, P1.40, P1.40b, P1.40c, P1.40d, P1.40e, P1.42–P1.47a, P1.51–P1.55, P2.6–P2.8b, P2.13–P2.19, P5.2, P5.2a, P7.25c, P7.25d, P7.28, P7.20, P7.29, P7.29c, P6.1, P6.2, P6.2a, P8.20, P8.1, P8.1a, P8.1c, P8.1d, P8.2–P8.14b, P8.1e, P8.1h, P8.1i, P8.1f, P8.1g, P8.15–P8.19, P8.21–P8.41a, P8.46–P8.47, P8.47b, P8.47a, P8.48, P8.42–P8.45a, P8.51–P8.59, P8.60a, P8.60, P8.61–P8.62c, P8.64, P8.63–P8.63d, P8.64a–P8.66, P6.11–P6.12a, P6.14–P6.16, P6.13, P6.17, P6.17a, P8.71–P8.83, P8.95–P8.95e, P8.105`.
- **Stage 2, continued.** The import's read, the two tests and pass 40's fixes, as above: `P3.94l, P1.2b, P1.2c, P3.94m–P3.94s, P3.111a, P3.111b`. P7.6, the one correction that changes a decision of the deadline engine, so that the single planner's golden output includes it: `P7.6`. OD-55's first fixes, so that every later change retires a touched deadline instead of deleting it: `P7.23a–P7.24, P7.25b`. The rest of OD-29's deadline set: `P7.1, P7.2, P7.3, P7.4–P7.5, P7.8–P7.11, P7.14–P7.14b, P7.17, P7.18d, P7.19`. OD-55's period fixes: `P7.26, P7.26a, P7.27, P7.33`. Then S2.1 to S2.4.
- **Stage 3.** Phases 1 and 2 (P1.2 and P1.3 are done; P1.1, P1.16a and P1.16b are in Stage 0, P1.2a in Stage 2), with the one Phase 3 ratchet that waits only for Phase 2's contract-logic move: `P1.2, P1.3–P1.16, P1.17–P1.24, P1.27, P1.29–P1.32, P1.41, P1.50, P1.48, P1.49, P1.56–P2.5, P2.9–P2.12, P2.20–P2.40, P3.171, P2.41–P2.53`. Then S3.1.
- **Stage 4.**
  - **4B.** Part A's history, then the rest of the workbook corrections, with P7.13a so that a re-import can turn rows already stored into history: `P5.5, P5.10–P5.15b, P7.1a, P7.3b, P7.12–P7.13a, P7.16, P7.18b, P7.18c`. The sweep offers only *Treat as history* for the VAT and MTD rows of clients with a VAT number, so that HMRC can fill in the real filing dates once it is live (OD-52; P5.15, P5.28). Then S4.1 and S4.2.
  - **4C.** Phase 3's groundwork (sections 3A to 3F, with the chart kit before the design-system components so that their branch closes in one go), then a split of each existing screen that a later stage changes: `P3.1–P3.25, P3.43–P3.48, P3.26–P3.31, P3.49, P3.32–P3.42, P3.50, P3.51, P3.52, P3.60, P3.61, P3.65, P3.72, P3.73, P3.92, P3.94, P3.109, P3.113, P3.116, P3.123, P3.126, P3.129, P3.141, P3.153, P3.155`.
  - **4D.** OD-46, with S4.3 once P7.28 and P7.28a are in: `P7.26b, P7.28a, P7.28b, P7.29a–P7.31, P7.34–P7.44a, P7.32, P7.45–P7.53`. Then S4.4.
  - **4E.** The rest of Part A, then Part B, then P6.33, which records what Part B built: `P5.1, P5.1a, P5.3, P5.4, P5.6–P5.9, P5.16–P5.23, P5.33–P5.37d, P5.24–P5.32, P5.38–P5.40, P6.3–P6.8, P6.21–P6.23, P6.33`. Then S4.5 to S4.7.
- **Stage 5.** S5.1 first. The HMRC foundation with its egress hosts first, agent authorisation, VAT, sync and verification with the data readiness counts, and Income Tax read-only: (none left: taken on the HMRC path, OD-65). The second factor, taken only under OD-33 (b), before the weekly regression, so that the sandbox checks every fraud header: (none left: taken on the HMRC path, OD-65). S5.2, then the weekly regression and the HMRC guide: `P8.96`. The production application and the paperwork that needs no code: `P8.91, P8.92, P8.94, P8.98`. Then S5.3 and S5.4.
- **Stage 6.**
  - **6A.** The rest of Phase 3, then Phase 4, ending in the release candidate: `P3.53–P3.59, P3.62, P3.63, P3.64, P3.66–P3.71, P3.74–P3.81, P3.86, P3.82–P3.85, P3.87–P3.91, P3.93, P3.95–P3.108, P3.110, P3.111, P3.112, P3.114, P3.115, P3.117–P3.122, P3.124, P3.125, P3.127, P3.128, P3.130–P3.140, P3.142–P3.152, P3.154, P3.156–P3.170, P3.172, P3.173, P3.174, P4.1, P4.2, P4.17, P4.3–P4.16, P4.18–P4.25, P4.27, P4.26, P4.28–P4.32`. Then S6.1.
  - **6B.** The evidence pack, which follows 6A's accessibility statement, then HMRC's approval and the pilot: `P8.93, P8.97, P8.100`. S6.2 to S6.4 come between HMRC's approval and the pilot, and S6.5 closes the stage.
- **Stage 7.** `P8.99, P8.1b`, then S7.1 to S7.3.

### Owner actions and stage steps

- [ ] **A1** Make one sandbox API call **before about 11 Jan 2027**, then at least every 6 months until P8.96 runs weekly. HMRC deletes a sandbox application that makes no call for 6 months. The steps are in 07 §32. The secret stays in a password manager, never in the repository, a document or a chat. Note the date here.
- [ ] **A2** Prune the sandbox subscriptions as 07 §32 lists, keep Create Test User, subscribe Hello World, and register for Check a UK VAT number (HMRC takes about 2 weeks).
- [ ] **A3** Register the four fallback redirect addresses (07 §32).
- [ ] **A4** Write to SDST with questions (a) to (j) of 07 §32. The answer to (a) gates Stage 7.
- [ ] **A5** Choose the production application's name: the organisation's, not "Aeterna-CRM", and without "HMRC".
- [ ] **A6** Publish a product-specific privacy policy and terms on bitopi.co.uk, and publish them again once P8.92 has added the HMRC data to `docs/legal/`.
- [ ] **A7** Name the responsible individual and have the registration evidence ready.
- [ ] **A8** Keep the research bundle outside the repository. The fresh secret is S5.1.
- [ ] **A9** Count the deadline problems on a copy of the database, as 07 §23.4 sets out, delete the copy, and send the counts without names. The developer records them as the Stage 1 pass.
- [ ] **S2.1** Release Stage 2 (rule 5).
- [ ] **S2.2** Take the health check before the re-import: A9's counts again, on a fresh copy, deleted afterwards as A9's is. The in-app panel arrives with P7.18b in Stage 4.
- [ ] **S2.3** A partner re-imports the workbook (Settings → Import → *Import again, or load the passwords*), after a backup (Settings → Backups → **Back up now**). Before pressing Import, read the preview's warning "*N rows imported before were deleted here since and will be added again*" (07 §24). If N is not 0, stop and tell the developer: either wait for Part A's omission tools (P5.6–P5.9), or import and delete those rows again at once, and the pass says which. Then press Compliance → Onboarding gaps → **Recheck all clients** (07 §29.2). That button settles the onboarding marks; the deadline rules have already rerun at the import's commit for the clients it touched, and the background check reruns them for every client a minute after the app starts.
- [ ] **S2.4** Take the health check again, as S2.2, and record S2.2 to S2.4 as one Data check, the Stage 2 pass (07 C6 records them together). It passes when:
  - H1–H4, H7 and H8 are at zero, or each remaining case is explained;
  - H5 and H6 are recorded as the baseline Stage 4 must clear;
  - every VAT client with a stagger and the service has an open VAT return stored (07 §29.2's query returns 0), and those due within 90 days show in the 90-day view, or in the Overdue section once overdue. Any client for which this does not hold is explained, for example an annual client who filed early, whose next return lies beyond the 365-day horizon until P7.28.
- [ ] **S3.1** Release Stage 3 on its own (rule 5), once S2.4 is recorded, so that its one-way changes reach the practice before 4B changes any data. Before installing, the owner makes sure the practice's printed recovery sheet is to hand. Its hand check (rule 5) also covers:
  - where OD-11 chose wrapping, that the key file is wrapped and the recovery sheet opens the database under another Windows account (P1.20);
  - where OD-13 chose encryption, that stored documents still open after their conversion (P2.48, P2.49).
- [ ] **S4.1** Release 4B (rule 5).
- [ ] **S4.2** A partner does the second re-import, now that P5.5, P7.13, P7.13a and P7.23 are in, as S2.3 says: a backup first, and the warning about rows that will be added again read before pressing Import. The omission tools (P5.6–P5.9) come only with 4E, so if that number is not 0, stop as S2.3 says. Run the in-app health check (Compliance → Deadlines → Health check) before and after, and record both as one Data check.
- [ ] **S4.3** Rollout check, once P7.28 and P7.28a are in. With the app closed, copy the practice's data folder (`%APPDATA%\AETERNA CRM`) twice onto a spare PC that is offline and has never reached the practice's backup drive or share. The folder holds `database-key.json` and every client's data, and a copy opened where the practice's backup folder can be reached would back up into it and prune the practice's older backups. The same day, open one copy with a test build of the commit before P7.28, then install a build that has P7.28 and P7.28a over it and open the other, each with `AETERNA_DATA_DIR` set to its copy, so that only P7.28 differs. If P1.20 wrapped the key, type the recovery sheet on that PC only. Run the health check in each, compare, and send the counts and the reason for each kind of difference, never a client's name. Then delete both copies, and say so in the Data check.
- [ ] **S4.4** Release 4D (rule 5), then run the health check in the app and record it as a Data check. The year in progress reaches the practice here.
- [ ] **S4.5** Release 4E (rule 5). Its hand check also opens a data folder on a network share (P6.1–P6.8).
- [ ] **S4.6** A partner does the third re-import, as S2.3 says; P5.6–P5.9 can now leave rows out. Held email addresses and orphan logins (P5.3, P5.4) exist only once an import writes them. Run the health check before and after.
- [ ] **S4.7** Record S4.6 and the Stage 4 exit as one Data check. It passes when:
  - the health check and coverage show no client without a latest and a next period, or a stated reason;
  - every live client has its period in progress stored and, after each filing, the next one (H16, H17);
  - the overdue count is real work only.
- [ ] **S5.1** Before P8.20, generate a fresh sandbox secret and delete the old one (07 §32 A8).
- [ ] **S5.2** Before P8.96, the owner stores the sandbox client ID, that secret and the test agent's details as GitHub Actions secrets, never in the repository, a document or a chat.
- [ ] **S5.3** Run the manual acceptance script of 07 §29.10 from a development build of the Stage 5 code (`npm run dev`; its scenario picker exists only there, 07 §26.5). It runs on a spare PC with `AETERNA_DATA_DIR` set to a new, empty folder, never on the practice's PCs or a copy of their data, because step 3 gives a client a test VRN. The sandbox secret is typed from the password manager into Settings → HMRC. Afterwards delete the folder, and record the result as a pass.
- [ ] **S5.4** Record the Stage 5 exit. It passes when:
  - the §29.9 scenario matrix and the fault and idempotency suites pass (P8.65–P8.65b);
  - the fraud headers are VALID in the sandbox (P8.96's first scheduled run), the second factor's header among them under OD-33 (b);
  - S5.3 has passed.
  From here the weekly run keeps the sandbox application alive while it passes. If it has had no green run for five months (GitHub billing stopped it before: OD-18), the owner makes A1's call again.
- [ ] **S6.1** Install the release candidate (P4.32) at the practice (rule 5).
- [ ] **S6.2** After P8.97, under OD-32 (a), the owner issues the practice a licence update carrying the sealed production secret (P8.1a; issued with P8.1c, taken in by P8.1d). This is done on the PC that holds the offline signing key, typing the secret from the Developer Hub straight into the generator; the secret and the key's passphrase never go into the repository, a document or a chat. The practice enters the new licence (OD-37). Under OD-32 (b), the vendor service is given the secret instead.
- [ ] **S6.3** Before the first production sync, take 07 §29.3's data readiness counts from the health check (P8.64b) and record them as a Data check. Every blocking count is fixed, or accepted by the owner in writing, before P8.100 moves the feed off `off`.
- [ ] **S6.4** A partner switches Settings → HMRC to production with password re-entry. The first run that applies HMRC's data is normally held for a partner to review and accept (07 §34).
- [ ] **S6.5** Record the Stage 6 exit. It passes when:
  - the shadow sign-off and the pilot at 5, 25 and all are recorded (P8.100);
  - every fed client has its latest and next VAT period from HMRC.
- [ ] **S7.1** Release P8.1b (rule 5). *What's new* says that reading Income Tax needs one reconnect, with 2-step verification.
- [ ] **S7.2** A partner reconnects Settings → HMRC with 2-step verification, so that the grant includes `read:self-assessment` (07 §25.3).
- [ ] **S7.3** Take the NINO and postcode counts of 07 §29.3 again (P8.64b) and fix or accept them; then run Income Tax shadow mode, the sign-off and the pilot as in 07 §29.11, and record them. This is the Stage 7 exit: Income Tax quarterly updates and the tax return come from HMRC for authorised clients.

### Decisions in the order they're needed

| Needed | Decisions |
|---|---|
| Before more code | OD-18, because CI billing blocks P1.5, Stage 3's third open task (after P1.3a and P1.4), and P2.53 needs every Phase 1 task; OD-29 and OD-55, which settle whether Stage 2 runs now; OD-54, for P7.27 in Stage 2 under OD-55 (a) |
| For Stage 0's documents | OD-25 to OD-28 (P6.31, P6.32); OD-21, OD-30 to OD-33, OD-35 to OD-40, OD-42, OD-44 and OD-53 (P8.101–P8.104, which write them down); OD-59 and OD-60 (P1.16f). The documents wait until these are recorded, and Stage 5 waits for the documents |
| Stage 3 | OD-1, OD-3 to OD-13, OD-15 to OD-17 |
| Stage 4 | OD-21 and OD-41 (4B); OD-52, decided, for the sweep (4B, 4E); OD-2, which opens Phase 3, and OD-14 (4C); OD-61, decided, for P3.37a to P3.37h (4C); OD-56 (4D); OD-19, OD-20, OD-22, OD-23, OD-24, OD-34 and OD-43 (4E) |
| Stage 5 | OD-45, and any of OD-30 to OD-44 not yet recorded for the documents; OD-33 also settles whether P8.95–P8.95e run; OD-47 to OD-51 are decided |

### Why this order

- **Correct data first.** The practice already uses the app, so the deadline corrections that stop wrong or missing deadlines come before the foundation, as 07 §34 says (Stage 2, with OD-29 (a)). Part A's history and the rest of the workbook corrections then open Stage 4.
- **P7.6 first, then OD-55's first fixes.** P7.6 is the one correction in OD-29's set that changes an `applyFacts` decision, so it comes before P7.22 moves those decisions into the single planner, whose golden output then includes it. OD-55's first fixes (the planner, retiring a touched deadline instead of deleting it, the filing guard) come before the rest of OD-29's set, so that its rules change (P7.7's version bump) and its reruns (P7.17) are written against them. Under OD-55 (a) the practice gets both at S2.1. 07 §34 lists OD-29's set first.
- **The foundation is released on its own.** S3.1 brings the Electron upgrade, the key wrapping (P1.20), the document encryption (P2.48, P2.49) and the pre-upgrade copy (P1.22) to the practice before 4B changes any data. A problem then points at one or the other, and every later upgrade makes its copy first.
- **Three re-imports.** S2.3 brings Stage 2's corrections to the workbook's data. S4.2 follows as soon as P5.5, P7.13, P7.13a and P7.23 are in: old open rows stop showing as overdue (P7.13a lets a re-import change rows imported before the `historic` column existed), and the rollout check around P7.28 then measures the year in progress on its own. S4.6 comes after 4E, because held email addresses and orphan logins exist only once an import writes them, and P5.6–P5.9 can then leave rows out. 07 §34 has the second re-import later and no third.
- **S2.4's VAT test is not 07 §34's wording.** 07 asks for every VAT client's next return in the 90-day view, which an annual client, or a quarterly one in the day or two after a due date, cannot meet with correct data. S2.4 uses 07 §29.2's query instead.
- **Groundwork before new screens.** Phase 3's sections 3A to 3F come before the year-in-progress screens, the rest of Part A and Part B (4D, 4E), so those are built on them: the presenter rule, error boundaries and states, the design-system components, the chart kit and the UI stores. Each existing screen that a 4D, 4E or Stage 5 task changes is split first (4C). 4B's history screens (P5.11–P5.13b) and the health check panel (P7.18b) come earlier, because S4.1 and S4.2 need them; the splits P3.73, P3.113, P3.126 and P3.155 then carry their changes, as the splits do for Stage 2's tasks.
- **Documents before code.** The Parts B and C entries in the PRD, app flow, UI spec, TRD and schema need only decisions, so Stage 0 writes them before the code they describe. 07 §34 writes the HMRC ones alongside Stage 5's tasks; here they come first, and Stage 5 waits for them. P8.104's new tables go into `05_Schema.md` as target entries, which P1.32's test skips. `CLAUDE.md`'s freeze covers application features, not documents. P6.33 is the exception: it records what P6.1–P6.11 built, so it closes Phase 6.
- **The sandbox after Stage 4.** The sandbox work (Stage 5) does not need the release candidate, but it needs more than P2.53. It needs P8.101; P7.7a and P7.23 from Stage 2; and P5.2a, P6.2 (the lease), P7.20 (coverage) and P7.29 (roll-forward) from Stage 4, as 07 §33's own C10.6, C10.8, C10.10a and C10.14 do. So it starts once Stage 4 is done, not alongside Stage 4 as 07 §34's entry allows, and still before the rest of Phase 3 and Phase 4 (6A). Its screens are built on 3A to 3F.
- **The release candidate before HMRC production.** Nothing touches live HMRC data until 6A is done: the coverage floors, the channel-test ratchet, the accessibility scan, Windows CI, the installer and the real-Windows checklist. The release candidate is what HMRC approves and what the practice files with.
- **The second factor in Stage 5.** Under OD-33 (b), P8.95–P8.95e come before the weekly regression, so that the sandbox validates the full set of fraud headers and the release candidate carries the second factor. The sign-in screen is split in 4C (P3.116) before P8.95c changes it.
- **The owner's HMRC paperwork runs early.** A5–A7 have no code dependency, and P8.91, P8.92, P8.94 and P8.98 close Stage 5. 6B then waits only for the evidence pack (P8.93, after 6A's accessibility statement) and HMRC's approval (P8.97).
- **No health check screen before Stage 4.** The in-app panel (P7.18b) needs P2.53, so Stage 2's health checks are taken the way A9 is, on a copy of the database. That gap is in 07 §34, which offers C6.18 as a replacement for A9 before the panel exists. Once P1.20 has wrapped the key, a copy opens only with the recovery sheet, so S2.2 to S2.4 come before S3.1, and later counts come from the app.

---

## Phase 1 — Foundation alignment

Gates and CI first (nothing else can be called complete without them), then dependencies, repository hygiene, secrets, schema and migrations, row types, indexes, and data-access permissions (the Row-Level Security equivalent: SQLite has none, so `src/main/access/policy.ts` — `requireRole`, `assertClientAccess`, `clientScopeSql`, `requirePartnerToDelete` — called from handlers behind `src/main/ipc/registry.ts`).

### 1A. Gates and CI

- [x] P1.1 Record the gap analysis as pass 20 and adopt this plan — bb3c522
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
  - Note: *Verify* left out two of `CLAUDE.md`'s gates: `npx electron-vite build`, which rule 5 already required, and the full `npm test`, which it names since P1.16b; pass 21 ran the build but not the full `npm test`. The first full run on this code, pass 27, failed only the two tests tied to 27 Oct 2026 (P1.2a), which fail with or without this change.

- [x] P1.2a Fix the date in the two renderer tests written for 27 Oct 2026 — ad69465
  - Why: found by P3.94a's full test run (pass 27). `tests/renderer/compliance/screens.test.tsx:23` sets `TODAY = '2026-10-27'`, but the Mark filed dialog fills in the real date, and `tests/renderer/insights/screens.test.tsx:197` expects a notification made on 26 Oct to group under *Yesterday*. Both fail on any other day, with or without P3.94a, so the full `npm test` fails for every task until they are fixed
  - Files: `tests/renderer/compliance/screens.test.tsx`, `tests/renderer/insights/screens.test.tsx`
  - Depends on: P1.1
  - Acceptance: each test fixes the date it relies on, faking only `Date` (`vi.useFakeTimers({ toFake: ['Date'] })` and `vi.setSystemTime` at 27 Oct 2026, London time, restored after the test), or works its dates out from today; both pass whatever the real date is; no product code changes; the full `npm test` passes.
  - Verify: `npm test`, `npm run typecheck`, `npm run lint`
  - Branch: `test/date-fixed-renderer-tests`, started from the head of the line of stacked branches, not from the integration branch, which has no plan to tick it in (rule 4; P3.94c, note)
  - Commit: `test(renderer): fix the date in two tests written for 27 Oct 2026`
  - Note: both tests also pass with the process clock shifted to eleven other instants (both clock changes, midnight in London during BST, the year end, a leap day, years either side), and the full `npm test` passes, 1,499 of 1,499 (pass 31). With the test order shuffled, the Mark filed test meets an Undo toast left by an earlier test, because the toast store is never reset between tests; that predates this task and is listed in pass 31 for the next review.

- [ ] P1.2b Empty the toast store after every test
  - Why: pass 31, confirmed by pass 34. The toast store is a module-level store (`src/renderer/src/components/ui/Toast.tsx:36-40`) that nothing empties, so a later test's `<Toaster />` draws an earlier test's toasts: with `--sequence.shuffle`, P1.2a's Mark filed test finds two Undo buttons (seeds 1, 2, 3 and 6), and `tests/renderer/work/screens.test.tsx` and `invoice-editor.test.tsx` fail at seed 1. The suite passes only in its declared order
  - Files: `src/renderer/src/components/ui/Toast.tsx`, `vitest.config.ts`, `tests/helpers/renderer-setup.ts` (new)
  - Depends on: P1.2a
  - Acceptance: a test-only reset beside `toast` empties the store, and a setup file named in `vitest.config.ts` calls it after each test that has a DOM, loading the renderer only when one exists (the node-environment tests under `tests/main` don't load it); `npm test -- tests/renderer --sequence.shuffle --sequence.seed=N` has no toast failure for N = 1 to 6; the full `npm test` in its declared order passes; P3.50, which moves the store, gains a note that the reset moves with it.
  - Verify: the shuffled runs for seeds 1 to 6; the full `npm test`
  - Branch: `test/toast-store-reset`, from the integration branch
  - Commit: `test(renderer): empty the toast store after every test`

- [ ] P1.2c Make the client file test independent of order
  - Why: pass 34: with `--sequence.shuffle --sequence.seed=1` (and 3), `tests/renderer/clients/screens.test.tsx:170` finds the client file's VAT number twice. It is an order dependence that isn't a toast
  - Files: `tests/renderer/clients/screens.test.tsx`
  - Depends on: P1.2b
  - Acceptance: the cause is found and the test no longer depends on the order; `npm test -- tests/renderer/clients --sequence.shuffle --sequence.seed=N` passes for N = 1 to 6; no product code changes (a cause in product code is filed as its own lettered task instead).
  - Verify: the shuffled runs for seeds 1 to 6; the full `npm test`
  - Branch: `test/toast-store-reset`
  - Commit: `test(clients): make the client file test independent of order`

- [x] P1.3 Add a pre-commit hook that runs a secret scan, typecheck and lint — 037f1ed
  - Why: R-01; GAP-TRD-20; `CLAUDE.md` "Verification Gates" and "Secrets and client data"
  - Files: `.githooks/pre-commit` (new), `scripts/secret-scan.mjs` (new), `package.json` (`prepare`: `git config core.hooksPath .githooks`; `precommit`: scan, `npm run typecheck`, `npm run lint`)
  - Depends on: P1.1
  - Acceptance: `scripts/secret-scan.mjs` (default: staged files; `--all`: tracked files) refuses a file named `database-key.json` (`src/main/app/paths.ts:28`), any path under `.aeterna-licensing`, any JSON whose `format` is `aeterna-licence-signing-key` (`tools/licence-generator/vault.ts:14`) or that holds `privateKeyPkcs8` (`tools/licence-generator/commands.ts:313`) except `tools/licence-generator/dev/development-signing-key.json`, any `*.xlsx`/`*.xlsm` (the master workbook), and any file containing the recovery sheet heading from `src/main/security/recovery-sheet.ts:97`; it exits non-zero with the path and the reason. `node scripts/secret-scan.mjs --all` passes on the current tree. A commit with a staged `database-key.json` is refused. No new dependency. A format check (`npm run format:check`) joins the hook in the same commit as the Prettier item (*Outside this plan's sequence*), not before.
  - Verify: `node scripts/secret-scan.mjs --all`, `npm run typecheck`, `npm run lint`
  - Branch: `chore/pre-commit-hook`
  - Commit: `chore(repo): add a pre-commit hook for the secret scan, typecheck and lint`
  - Note: the scan knows a printed sheet by the warning both sheets print (`src/main/security/recovery-sheet.ts:100`, `src/main/references/vault-sheet.ts:78`), not by the heading at `:97`, so it refuses a printed vault sheet too, and it exempts the two templates that draw them (`scripts/secret-scan.mjs:24`, checked at `:49`). It reads text, so a sheet saved as a PDF passes (P1.3a). `prepare` ignores a failed `git config` (`package.json:30`), so outside a git checkout, or with `--ignore-scripts`, the hook is not installed and nothing says so. *Verify* left out `npx electron-vite build`, which rule 5 already required, and the full `npm test`, which it names since P1.16b; pass 22 ran the build but no tests.

- [ ] P1.3a Refuse a saved recovery or vault sheet in the secret scan
  - Why: the alignment review (pass 28). The scan knows a sheet only by the warning it prints (`scripts/secret-scan.mjs:49`), but the app saves both sheets as PDFs (`src/main/backup/recovery.ts:78`, "Recovery sheet"; `src/main/references/vault.ts:490`, "Vault passphrase sheet"), drawn with `printToPDF` (`src/main/backup/platform.ts:114`). A PDF holds its text in compressed streams, so the warning is not in its bytes and a saved sheet can be committed. P1.3's acceptance ("any file containing the recovery sheet heading") is met in its words only; `CLAUDE.md` "Secrets and client data"
  - Files: `scripts/secret-scan.mjs`
  - Depends on: P1.3
  - Acceptance: the scan also refuses any `*.pdf` (none is tracked: `git ls-files '*.pdf'` prints nothing), with the reason "a PDF (the recovery and vault sheets are saved as PDFs)", unless the owner names a folder for PDFs in this task; the warning check stays for HTML or text copies; a recovery sheet saved from a development build (`npm run dev`) and staged is refused; `node scripts/secret-scan.mjs --all` still passes; no new dependency. P4.1 covers the new kind.
  - Verify: `node scripts/secret-scan.mjs --all`; a staged PDF refused by `node scripts/secret-scan.mjs`; `npm run typecheck`, `npm run lint`, `npm test`, `npx electron-vite build`
  - Branch: `fix/secret-scan-sheets`
  - Commit: `chore(repo): refuse saved recovery and vault sheets in the secret scan`
  - Note: confirmed while doing P1.16b: a recovery sheet printed with the app's `printToPDF` options (`src/main/backup/platform.ts:114`) and made-up details holds neither its warning nor its heading, raw or inflated; its words are font glyph codes.

- [ ] P1.4 Run CI on every branch, scan for secrets and build in the checks job
  - Why: R-01; GAP-TRD-21 (`push` runs only on `main` and tags, `.github/workflows/build.yml`); GAP-TRD-20 (the secret scan runs only in the local hook); `CLAUDE.md` "One Feature = One Branch"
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
  - Acceptance: `npm audit` lists no vitest/tinypool advisory; the test count is not lower than before the upgrade (count it just before; 1,499 at pass 29); `scripts/electron-node.mjs` still runs the suite under Electron's Node; config changes only where vitest 5 requires them.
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

- [x] P1.16a Bring `.cursorrules` in line with `CLAUDE.md` — 957c1db
  - Why: the alignment review (pass 28). `.cursorrules` was added in `acd6f22` with no task in this plan, to repeat `CLAUDE.md` (*Other agents*), but it leaves out: the reading row for `ARCHITECTURE.md`, `BUILDING.md` and `DOMAINS.md`; reading the documents before executing or modifying any file (it says "before any code task"); the pass rule and `docs/PASSES.md`; `npm run build` and the three schema tests; "until P1.28 lands, a hand-written `…Row` interface is changed with its migration"; the review gate's *Review* pass and lettered tasks; and the licence signing key section. Its example commit, `fix(comms): keep the test certificate's serial a minimal DER integer`, was made as `test(comms)` (`85f3998`)
  - Files: `.cursorrules`
  - Depends on: P1.1
  - Acceptance: every rule in `CLAUDE.md` has its counterpart in `.cursorrules`, in the same order, and `.cursorrules` says nothing `CLAUDE.md` does not; its example commit is one that exists; `CLAUDE.md` is unchanged.
  - Verify: `git diff --name-only` lists only `.cursorrules`; read side by side with `CLAUDE.md`
  - Branch: `docs/cursorrules-sync`
  - Commit: `docs(rules): bring .cursorrules in line with CLAUDE.md`
  - Note: `.cursorrules` is outside `docs/**` and not `*.md`, so under "How to use this plan" rule 2 it counts as one code file.
  - Note: as a code task it is held to `CLAUDE.md`'s gates although *Verify* lists none. Pass 29 ran them, and the task was ticked with the full `npm test` at 1,497 of 1,499, the two tests tied to 27 Oct 2026 failing (P1.2a), as P3.94a was.

- [x] P1.16b Bring the documents in line with P1.2, P1.3 and P3.94a — e3e62a6, 1af4a40
  - Why: the alignment review (pass 28) found the documents behind the code written since pass 20:
    - `04_TRD.md` §9.15 and §12.6 still say there is no pre-commit hook or secret scan, and §12.6 calls the certificate cause "not confirmed" and "a 1-in-512 flake". P1.2 confirmed it (pass 21: `INVALID_INTEGER`, which Electron's BoringSSL raises, since `npm test` runs under Electron's Node; pass 21 and `85f3998` say OpenSSL), and the chance was 1 in 256 per certificate (1/128 × 1/2; `85f3998` says about 1 run in 256). §13's row "Pre-commit hooks … **target** (absent)" and the register rows GAP-TRD-20 and GAP-TRD-21 are stale too;
    - `GAP_ANALYSIS.md` R-01 says there are no pre-commit hooks;
    - `ARCHITECTURE.md` (*Repository layout*, *Scripts*) has no `.githooks/`, `scripts/secret-scan.mjs`, `precommit` or `prepare`, and `DOMAINS.md` gives neither file an owner (its list of shared files no domain may edit names only `scripts/{electron-node,smoke}.mjs`, line 19);
    - P1.3's acceptance says the scan keys on the recovery sheet's heading at `recovery-sheet.ts:97`. It keys on the warning (`:100`), also refuses the vault sheet (`src/main/references/vault-sheet.ts:78`) and exempts both templates (`scripts/secret-scan.mjs:24`); and `prepare` swallows a failed `git config` (`package.json:30`), so outside a git checkout the hook is silently not installed;
    - "How to use this plan" rule 5 leaves the full `npm test` out of what makes code complete, while `CLAUDE.md` *Verification gates, exactly* includes it. P1.2's and P1.3's *Verify* and passes 21 and 22 did not run it, although `CLAUDE.md` has named it since `8a01ebf` (the *Task check* kind, which names it too, came later, in `866429a`), so the two tests tied to 27 Oct 2026 (P1.2a) went unseen until pass 27;
    - P8.106 names the branch `docs/adopt-parts-b-c`, but `bd9dd29` was committed on `docs/onboarding-correction-area`;
    - P3.94's *Why* gives `ImportFlow.tsx` 194 lines; it has 212 since P3.94a;
    - `02_AppFlow.md` §11.18 does not mention the read-only note at the top of the passwords panel (`ImportFlow.tsx:192`);
    - `01_PRD.md` §4.11 says the import's token lasts 30 minutes; it lasts 30 minutes from its last use (`src/main/import/selections.ts:41-47`; TRD §5.8);
    - `01_PRD.md` US-IMP-07 is still all *Target (Phase 5)*, though since P3.94a the logins can be loaded after an import without importing again; only loading them with no import preview (P5.29) is still target;
    - found while doing it: the headers of `01_PRD.md`, `02_AppFlow.md`, `03_UI_Spec.md`, `04_TRD.md`, `05_Schema.md` and `GAP_ANALYSIS.md` (and its *Baseline and method* source) still tie them to `8a01ebf` and pass 19; rule 4 starts every task from the integration branch, which has no plan to tick it in; TRD §4.1 lists neither `.githooks/` nor `scripts/secret-scan.mjs`, §5.8 says P3.94a made one token serve the report, the passwords and Import (it already served them, Import first), §12.2 counts 127 test files (128 since P1.2), and `typecheck` is cited at `package.json:15` (`:16`); `05_Schema.md` cites `package.json:31` for the SQLite module (`:33` since P1.3); `README.md`'s `npm install` row doesn't say it turns on the hook; the PRD's M-01 gives pass 18's count, its §4.11 line on the panel misses that it hides while Import runs, and GAP-15 still lists P3.94a as required; `07_Onboarding_Corrections.md` counts 3 of 375 tasks ticked; in this plan, the corrections row for GAP-TRD-21 cites the old fixture's lines, P1.4's *Why* lacks GAP-TRD-20, P1.10's floor is pass 18's count, P4.1 doesn't say the test must build the warning at run time, the decisions table calls P1.5 Stage 3's second open task, P1.2a comes after P3.94b although the full `npm test` fails until P1.2a lands, P3.94c starts P1.2a's branch from the integration branch, which has no plan to tick it in, and the entries of P1.2, P1.3, P1.16a and P3.94a don't say which gates they left out; and once P1.2a comes before P3.94b, build-order rule 7 has a fifth branch it separates, and P3.94c's merges and fallback have to follow
  - Files: `docs/04_TRD.md`, `docs/GAP_ANALYSIS.md`, `docs/ARCHITECTURE.md`, `docs/DOMAINS.md`, `docs/01_PRD.md`, `docs/02_AppFlow.md`, `docs/03_UI_Spec.md`, `docs/05_Schema.md`, `docs/07_Onboarding_Corrections.md`, `docs/06_Plan.md`, `README.md` — documentation only
  - Depends on: P1.1
  - Acceptance: each item above matches the code at the commit it is written on; rule 5 names the full `npm test`, and says every task's *Verify* includes `CLAUDE.md`'s gates whether it lists them or not; GAP-TRD-20 is closed for the hook and the local scan (the scan in CI stays with P1.4); ticked entries keep their text and gain a note instead.
  - Verify: `git diff --name-only` shows only `docs/**` and `README.md`
  - Branch: `docs/drift-since-pass-20`
  - Commit: `docs(spec): bring the documents in line with the hook, the certificate fix and the passwords panel`
  - Note: it changes only documents, so the gates of pass 30 show the code as pass 29 left it, 1,497 of 1,499 with the two tests tied to 27 Oct 2026 failing (P1.2a); P1.2a now comes first in Stage 2, so no code task is ticked on them again. Its second commit, `1af4a40`, holds the fixes its review confirmed. What its sweep found outside this task is listed in pass 30, for the next review.

- [ ] P1.16c Correct the headers and citations the merge left behind
  - Why: the alignment review (pass 34). TRD §5.8 cites the saved report's audit as a bare `:143` straight after `master-workbook.ts:756-760`, so it reads as that file's line, not `service.ts:143`. `GAP_ANALYSIS.md`'s header names four of the six code commits since `8a01ebf` (not P1.2a's `ad69465` or P3.94b's `93e9d33`) and says only R-01 follows later code, though §4 item 1 follows P1.3; its line 178 still says the analysis should get a row in `docs/PASSES.md`, which it has (pass 20). `05_Schema.md`'s header proves "no data-access code has changed" only to `bf2609b`; P3.94b changed `import/service.ts` and `selections.ts`, though nothing 05 describes. P1.16b's second commit, `1af4a40`, has its own subject, which its note doesn't say
  - Files: `docs/04_TRD.md`, `docs/GAP_ANALYSIS.md`, `docs/05_Schema.md`, `docs/06_Plan.md` — documentation only
  - Depends on: P1.16b
  - Acceptance: TRD §5.8 cites `service.ts:143`; the gap analysis's header lists the six code commits and says R-01 and §4 item 1 follow later code, and its line 178 points to pass 20; 05's header says P3.94b changed `import/service.ts` and `selections.ts` but nothing it describes, with `git diff --stat 8a01ebf <head> -- src/main/db src/shared/contracts/import-dictionary.ts` printing nothing; P1.16b's note says its second commit has its own subject; ticked entries keep their text.
  - Verify: `git diff --name-only` shows only `docs/**`
  - Branch: `docs/citations-after-merge`, from the integration branch
  - Commit: `docs(spec): correct the headers and citations the merge left behind`

- [ ] P1.16d Name 07 and the vault sheet in `CLAUDE.md`, then in `.cursorrules`
  - Why: pass 30's items, confirmed by pass 34. `CLAUDE.md`'s secrets rule names only "a printed recovery sheet", though the vault sheet prints the vault passphrase (`src/main/references/vault-sheet.ts:1-5`) and the scan refuses both (`scripts/secret-scan.mjs:49`); its reading table and review gate don't name `07_Onboarding_Corrections.md`, which Phases 5–8 follow. `.cursorrules` repeats the gaps
  - Files: `.cursorrules` (one code file under rule 2), `CLAUDE.md`
  - Depends on: P1.16a
  - Acceptance: the owner approves the new wording before the commit; `CLAUDE.md` is changed first: the reading table names 07 for Phases 5–8, the review gate reads 07 with 01–06 and the gap analysis, and the secrets rule names a printed or saved recovery or vault sheet; `.cursorrules` is then copied from it, keeping only its three known differences (pass 29). If P8.107 lands first, this follows its text.
  - Verify: `git diff --name-only` lists only `CLAUDE.md` and `.cursorrules`; `diff CLAUDE.md .cursorrules` shows the three differences
  - Branch: `docs/rules-07-vault-sheet`, from the integration branch
  - Commit: `docs(rules): name 07 and the vault sheet in CLAUDE.md and .cursorrules`

- [x] P1.16e Bring the migration tasks, 05 §4.3 and the pass kinds in line with `CLAUDE.md` — a3dad57
  - Why: pass 30's items, confirmed by pass 34. Since `acd6f22`, `CLAUDE.md` (*Schema changes only through migrations*) makes "no edits to a released migration" a rule and requires every schema change to be described in `05_Schema.md` and the import dictionary in the same task. `05_Schema.md` §4.3 calls rules 3 and 4 a convention (`:172-173`; GAP-SC-08) and has no row for the same-task rule; the Phase 1G migration tasks P1.33–P1.35 and P1.37–P1.40 don't name the `05_Schema.md` section they change. `docs/PASSES.md`'s *Review* kind describes only the four-area code review, not passes 20, 23–26 and 28
  - Files: `docs/05_Schema.md`, `docs/06_Plan.md`, `docs/PASSES.md` — documentation only
  - Depends on: P1.16b
  - Acceptance: §4.3 rules 3 and 4 cite `CLAUDE.md` and stay untested until P1.26's checksum test; a row says every schema change is described in `05_Schema.md`, and a new table or column also in the dictionary, in the same task; GAP-SC-08 agrees; P1.33–P1.35 and P1.37–P1.40 each name the `05_Schema.md` section they update; the *Review* kind also covers the gap analysis, the document reviews in lenses and the clean-slate alignment review.
  - Verify: `git diff --name-only` shows only `docs/**`
  - Branch: `docs/migration-rules-alignment`, from the integration branch
  - Commit: `docs(plan): bring the migration tasks, 05 §4.3 and the pass kinds in line with CLAUDE.md`
  - Note: 05_Schema.md §4.3 rules 3 and 4 cite CLAUDE.md, untested until P1.26's checksum test, and a new rule 11 holds the same-task description rule (GAP-SC-08 agrees); P1.33-P1.35 and P1.37-P1.40 name the 05 sections they update; PASSES.md's Review kind covers the review by area, the gap analysis, the document reviews in lenses and the clean-slate alignment review. Documents only: git diff --name-only lists only docs/**, so the gates did not run.

- [x] P1.16f Re-cut P1.25 and Phase 5's migration and channel tasks to `CLAUDE.md`'s rules — 11256ab
  - Why: pass 30's items, confirmed by pass 34. P1.25 calls its edit of migration 0801 "the one sanctioned edit to a released migration", which `CLAUDE.md` doesn't allow (OD-59). Phase 5 splits migrations from their dictionary entries (P5.1/P5.1a, P5.2/P5.2a, P5.37/P5.37a; only P5.1's new table also fails `tests/main/import/explorer.test.ts`), and declares channels that only P5.23 classifies, so the access-matrix test (P1.42, P1.47) fails from P5.13 and P5.15 in 4B, across S4.1 and S4.2, until P5.23 in 4E; `issues.applyValue` (P5.37b) is classified by none; 07 §33 names P5.22, which declares no channel
  - Files: `docs/06_Plan.md`, `docs/07_Onboarding_Corrections.md` — documentation only
  - Depends on: P1.16e, OD-59, OD-60
  - Acceptance: P1.25 follows OD-59; every Phase 5 task that adds a table, column or channel describes or classifies it in the same task within three code files (following OD-60), so the full `npm test` passes after each task; `issues.applyValue` is classified; 07 §33 names the right tasks; the build order and the progress table follow the re-cut, and the order script finds every task once, after its dependencies.
  - Verify: `git diff --name-only` shows only `docs/**`; the order script
  - Branch: `docs/phase5-recut`, from the integration branch
  - Commit: `docs(plan): re-cut P1.25 and Phase 5's migration and channel tasks to CLAUDE.md's rules`
  - Note: P1.25 now leaves migration 0801 as released and pins its seed with a test against a literal copy (OD-59 (b)); Phase 5 is re-cut so each task passes the full npm test within three code files: P5.1 and P5.37 describe their table or column in the dictionary and 05 in the same task (OD-60), each channel is declared, handled and classified after its service (P5.13a, P5.15b, P5.16a, P5.17a, P5.18a, P5.19a, P5.37c, which classifies issues.applyValue), P5.17b and P5.23 carry the reveal's password rule and the read-only flags, and the dialogs move to P5.13b and P5.37d; P1.47a, filed after P1.47, lets a client-scoped channel's fixture classify it, since a class and a fixture with the contract and handler made four code files. 07's counts and §33's note name the right tasks, and 02's table of re-entered passwords and 05 §6.10.4 follow the re-cut tasks; the order script finds 728 tasks, each once, after its dependencies. Documents only: git diff --name-only lists only docs/**, so the gates did not run. Left for the next review: Phases 6 to 8 keep 07 §33's one-unit migration pairs (P7.45/P7.45a and the HMRC tables), which CLAUDE.md's same-task rule forbids, and their client-scoped channel tasks (P6.12a, P7.35, P8.27, P8.42 and others) name no fixture.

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

- [x] P1.25 Pin migration 0801's template seed with a test against a literal copy — fe98240
  - Why: GAP-SC-02 (`0801_comms.ts` seeds from `DEFAULT_TEMPLATES` in `@shared/contracts/comms`, so editing that constant changes a fresh install's migration); OD-59 (b): 0801 is released, so it stays exactly as it shipped (`CLAUDE.md`, *Schema changes only through migrations*: "no edits to a released migration"), and a test pins what it seeds
  - Files: `tests/main/schema.test.ts`, `tests/fixtures/email-templates-0801.json` (new, the literal copy); `docs/05_Schema.md` §3.4, §4.3 rule 7 and GAP-SC-02 — the document edits are not code files
  - Depends on: P1.1
  - Acceptance: `0801_comms.ts` is unchanged (`git diff --stat <base> HEAD -- src/main/db/migrations` prints nothing); the fixture holds, written out, the key, name, channel, subject and body of every template 0801 seeds at this commit, in seed order; the test migrates a fresh database and compares its `email_templates` rows with the fixture field by field (the count, the order by `id`, and `built_in = 1` on each), so a change to `DEFAULT_TEMPLATES` fails it, with a message saying that the constant feeds the released migration 0801 and that new wording is a new migration, never an edit of 0801; `05_Schema.md` §3.4, §4.3 rule 7 and GAP-SC-02 say 0801 still imports its seed, left as released under OD-59, and that this test pins it.
  - Verify: `npm test -- tests/main/schema.test.ts tests/main/comms`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `test/schema-rules`
  - Commit: `test(db): pin migration 0801's template seed against a literal copy`
  - Note: A schema test migrates a fresh database up to 0801 and compares its email_templates rows field by field, in id order and each built in, with the literal copy in tests/fixtures/email-templates-0801.json (12 templates); 0801_comms.ts is unchanged, and a changed constant fails with the OD-59 message (checked in a scratch copy). Gates on fe98240: typecheck, lint, npm test 1,865 of 1,865 and electron-vite build pass; no screen changed, so no smoke.

- [x] P1.26 Test that the migration rules hold — f81d207
  - Why: GAP-SC-08 (never edit a released migration, a `CLAUDE.md` rule; reference lower-numbered domains only, a convention; neither has a test)
  - Files: `tests/main/migration-rules.test.ts` (new), `tests/fixtures/released-migrations.json` (new)
  - Depends on: P1.25
  - Acceptance: every foreign key in a freshly migrated database points at a table created by the same or an earlier migration; each released migration file's SHA-256 matches the fixture, so editing one fails CI; `05_Schema.md` §4.3 says to add a checksum when a release ships, its rules 3, 4 and 6 name the test in place of "not tested until P1.26", and GAP-SC-08 says what the test covers.
  - Verify: `npm test -- tests/main/migration-rules.test.ts`, `npm run typecheck`, `npm run lint`
  - Branch: `test/schema-rules`
  - Commit: `test(db): enforce the released-migration and lower-domain rules`
  - Note: tests/main/migration-rules.test.ts traces each foreign key to the migration that added it (131 keys, each to a table made by the same or an earlier migration) and checks the 15 migrations 1.0.0 shipped against their SHA-256 in tests/fixtures/released-migrations.json (CRLF read as LF; id still in MIGRATIONS); self-checks show an edit, rename, missing file and forward key are caught. 05_Schema.md §4.3 rules 3, 4 and 6 and GAP-SC-08 name the test and the release step, also added to RELEASING.md §1 and BUILDING.md. Gates on f81d207: typecheck, lint, npm test 1,870 of 1,870 and electron-vite build pass; no screen changed, so no smoke. Still untested (GAP-SC-08): a new migration that drops data and what a released migration imports.

- [ ] P1.27 Test that CHECK lists agree with the TypeScript unions
  - Why: GAP-SC-02 (module-private lists, e.g. `CLIENT_TYPES` in `0001_core.ts:16`, `DEADLINE_KINDS` in `0501_compliance.ts:22`)
  - Files: `tests/main/schema-enums.test.ts` (new)
  - Depends on: P1.25
  - Acceptance: for each `CHECK (c IN (…))` in the migrated schema, the list equals the exported array in `src/shared`; a mismatch found is fixed by a new migration task added here before this one is ticked.
  - Verify: `npm test -- tests/main/schema-enums.test.ts`, `npm run typecheck`, `npm run lint`
  - Branch: `test/schema-rules`
  - Commit: `test(db): check that enum CHECK lists match the shared unions`

### 1F. Generated schema description and row types

- [x] P1.28 Generate the schema description and row types from a migrated database — 5751b02
  - Why: GAP-SC-01 (no generated row types; about 60 hand-written `…Row` interfaces cast with `as`); D-10
  - Files: `src/main/db/schema-describe.ts` (new), `src/main/db/schema.generated.ts` (new, generated), `tests/main/schema-generated.test.ts` (new)
  - Depends on: P1.26
  - Acceptance: `schema.generated.ts` lists every table's columns (name, SQLite type, NOT NULL, default, primary key), foreign keys and indexes, and exports one `<Table>Row` interface per table plus a `Tables` map; output is deterministic; the test migrates a fresh database, regenerates and fails with "run UPDATE_SCHEMA=1 npm test -- tests/main/schema-generated.test.ts" when the checked-in file is stale (that variable makes it rewrite the file).
  - Verify: `npm test -- tests/main/schema-generated.test.ts`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `chore/schema-types`
  - Commit: `chore(db): generate the schema description and row types from the migrations`
  - Note: Added src/main/db/schema-describe.ts, which describes a migrated database (every table's columns with type, NOT NULL, default and primary-key place, its foreign keys and indexes, sorted deterministically) and writes src/main/db/schema.generated.ts with SCHEMA, one <Table>Row interface per table (54 tables) and the Tables map; tests/main/schema-generated.test.ts fails while the file is stale, naming UPDATE_SCHEMA=1 npm test -- tests/main/schema-generated.test.ts, which rewrites it. Gates on 5751b02: typecheck, lint, npm test 1,879 of 1,879 and electron-vite build pass; smoke not run, no screen changed. 05_Schema.md (§2.2, §3.4, §4.3 rule 12, GAP-SC-01) and BUILDING.md describe it; the services still use their hand-written interfaces until P1.30 and P1.31.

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
  - Acceptance: every table and column in `schema.generated.ts` appears in `docs/05_Schema.md` §6 and no other table is described there, except entries headed "(target, …)", such as §6.10.4, which describe what a later migration adds and are skipped until it lands; the import dictionary keeps its own completeness test (`tests/main/import/explorer.test.ts:14`).
  - Verify: `npm test -- tests/docs`, `npm run lint`
  - Branch: `chore/schema-types`
  - Commit: `test(docs): keep the schema reference in step with the migrations`

### 1G. Indexes and value rules

- [x] P1.33 Index `notifications.client_id` (insights migration 1102) — d8b9210
  - Why: R-11; GAP-SC-03 (scanned on every client delete, CASCADE; `src/main/records/clients/clients.ts:617`). `notifications` is a core table (`0001_core.ts:320`) already given indexes by insights' `1101_notification_seen`, so the change goes in insights' range (`05_Schema.md` §4.3 rule 8)
  - Files: `src/main/db/migrations/1100_insights/1102_notification_client.ts` (new, proposed id), `src/main/db/migrations/1100_insights/index.ts`, `tests/main/schema.test.ts`; `docs/05_Schema.md` §4.1 (insights row) and §6.11.5 — the document edit is not a code file
  - Depends on: P1.28
  - Acceptance: `EXPLAIN QUERY PLAN SELECT id FROM notifications WHERE client_id = ?` uses the new index; `schema.generated.ts` regenerated. In the same task (`CLAUDE.md`, *Schema changes only through migrations*; `05_Schema.md` §4.3 rule 11), `05_Schema.md` §4.1's insights row lists the migration and its index, and §6.11.5 lists the index under *Indexes*, names the migration in *Created by* and drops the `client_id` foreign key's "No index" note (GAP-SC-03); it adds no table or column, so the data dictionary is unchanged.
  - Verify: `npm test -- tests/main/schema.test.ts tests/main/migrate.test.ts tests/main/schema-generated.test.ts`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `fix/fk-indexes`
  - Commit: `fix(insights): index notifications by client`
  - Note: Insights migration 1102_notification_client indexes notifications(client_id) WHERE client_id IS NOT NULL, so a client delete's CASCADE finds its notifications by index; schema.test.ts checks the query plan and the delete's foreign-key action, schema.generated.ts is regenerated and 05_Schema.md §4.1, §6.11.5 and GAP-SC-03 describe it. Gates on d8b9210: typecheck, lint, npm test 1,881 of 1,881 and electron-vite build pass; no screen changed, so no smoke.

- [x] P1.34 Index `assistant_conversations.client_id` (integrations migration 1203) — 9e6e8b0
  - Why: R-11; GAP-SC-03 (SET NULL on every client delete; table from `1202_assistant.ts`)
  - Files: `src/main/db/migrations/1200_integrations/1203_conversation_client.ts` (new, proposed id), `src/main/db/migrations/1200_integrations/index.ts`, `tests/main/schema.test.ts`; `docs/05_Schema.md` §4.1 (integrations row) and §6.11.7 — the document edit is not a code file
  - Depends on: P1.33
  - Acceptance: as P1.33 for `assistant_conversations`: the plan uses the new index and `schema.generated.ts` is regenerated. In the same task (`CLAUDE.md`, *Schema changes only through migrations*; `05_Schema.md` §4.3 rule 11), `05_Schema.md` §4.1's integrations row lists the migration and its index, and §6.11.7 lists the index under *Indexes*, names the migration in *Created by* and drops the `client_id` foreign key's "No index" note (GAP-SC-03); no dictionary change.
  - Verify: as P1.33
  - Branch: `fix/fk-indexes`
  - Commit: `fix(integrations): index assistant conversations by client`
  - Note: Integrations migration 1203_conversation_client indexes assistant_conversations(client_id) WHERE client_id IS NOT NULL, so a client delete's SET NULL finds its conversations by index; schema.test.ts checks the query plan, that the delete's foreign-key action seeks the index and never scans the table, and that the conversation stays with its client link cleared; schema.generated.ts is regenerated and 05_Schema.md §4.1, §6.11.7 and GAP-SC-03 describe it. Gates on 9e6e8b0: typecheck, lint, npm test 1,884 of 1,884 and electron-vite build pass; no screen changed, so no smoke.

- [x] P1.35 Index `payroll_schemes.payroll_contact_id` (clients migration 0411) — a8d1e26
  - Why: R-11 (scanned on every contact delete; table from `0410_client_registers.ts`)
  - Files: `src/main/db/migrations/0400_clients/0411_payroll_contact_index.ts` (new, proposed id), `src/main/db/migrations/0400_clients/index.ts`, `tests/main/schema.test.ts`; `docs/05_Schema.md` §4.1 (clients row) and §6.4.1 — the document edit is not a code file
  - Depends on: P1.34
  - Acceptance: as P1.33 for `payroll_schemes` (`payroll_contact_id`): the plan uses the new index and `schema.generated.ts` is regenerated. In the same task (`CLAUDE.md`, *Schema changes only through migrations*; `05_Schema.md` §4.3 rule 11), `05_Schema.md` §4.1's clients row lists the migration and its index, and §6.4.1 lists the index under *Indexes*, names the migration in *Created by* and drops the `payroll_contact_id` foreign key's "No index" note; no dictionary change.
  - Verify: as P1.33
  - Branch: `fix/fk-indexes`
  - Commit: `fix(clients): index PAYE schemes by payroll contact`
  - Note: Clients migration 0411_payroll_contact_index indexes payroll_schemes(payroll_contact_id) WHERE payroll_contact_id IS NOT NULL, so a contact delete's SET NULL finds its PAYE schemes by index; schema.test.ts checks the query plan, that the delete's foreign-key action seeks the index and never scans the table, and that the scheme stays with its payroll contact cleared (the EXPLAIN reading is now a helper shared with P1.34's test); schema.generated.ts is regenerated and 05_Schema.md §4.1, §6.4.1 and GAP-SC-03 describe it. Gates on a8d1e26: typecheck, lint, npm test 1,887 of 1,887 and electron-vite build pass; no screen changed, so no smoke.

- [x] P1.36 Test that every foreign key has a leading index or a recorded reason — 518c7c9
  - Why: GAP-SC-04
  - Files: `tests/main/schema-fk-index.test.ts` (new)
  - Depends on: P1.35
  - Acceptance: lists foreign keys with no index whose first column they are; each must appear in an allow-list with a reason (74 entries once P1.33–P1.35 have landed: the 70 unindexed foreign keys to `users` — 68 `*_by` columns plus `invites.accepted_user_id` and `recovery_sheets.user_id` — "person removal only"; `import_links.first_batch_id`/`last_batch_id`, `credential_secrets.key_version`, `agent_authorisations.code_key_version`: "small table or bulk path", per GAP-SC-03); a new unlisted one fails.
  - Verify: `npm test -- tests/main/schema-fk-index.test.ts`, `npm run lint`
  - Branch: `fix/fk-indexes`
  - Commit: `test(db): require an index or a reason for every foreign key`
  - Note: tests/main/schema-fk-index.test.ts lists every foreign key in a freshly migrated database with no index led by its columns (a partial index counts only when the planner can search it on them) and fails on one missing from its 74-entry allow-list (the 70 keys to users, person removal only; import_links.first_batch_id/last_batch_id, credential_secrets.key_version and agent_authorisations.code_key_version, small table or bulk path) or on an entry since indexed or gone; a fixture schema checks the detector, and 05_Schema.md §6 and GAP-SC-04 describe it. Gates on 518c7c9: typecheck, lint, npm test 1,892 of 1,892 and electron-vite build pass; no screen changed, so no smoke.

- [x] P1.37 Refuse an invalid import plan date on new writes (import migration 1002) — 4c3a2cf
  - Why: GAP-SC-06 (`import_batches.plan_date` is a civil date by comment with no `dateCheck`)
  - Files: `src/main/db/migrations/1000_import/1002_plan_date_check.ts` (new, proposed id), `src/main/db/migrations/1000_import/index.ts`, `tests/main/schema.test.ts`; `docs/05_Schema.md` §3.2, §4.1 (import row) and §6.10.1 — the document edit is not a code file
  - Depends on: P1.36
  - Acceptance: `BEFORE INSERT` and `BEFORE UPDATE OF plan_date` triggers apply the same rule as `dateCheck()` (`src/main/db/sql.ts:7`) and raise on failure; existing rows are untouched (no table rebuild, so no user data is at risk); the migration log line that reports how many existing rows would fail is P1.37a's, because a migration has no logger until `migrate.ts` gives it one, a fourth code file (split, plan rule 2). In the same task (`CLAUDE.md`, *Schema changes only through migrations*; `05_Schema.md` §4.3 rule 11), `05_Schema.md` §4.1's import row lists the migration; §6.10.1's `plan_date` row says new writes are checked, in place of "no date CHECK", and a *Triggers* list names the two triggers; §3.2's *Civil date* row says `import_batches.plan_date` is checked by triggers on new writes only (GAP-SC-06); no dictionary change.
  - Verify: `npm test -- tests/main/schema.test.ts tests/main/import`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `fix/value-rules`
  - Commit: `fix(import): refuse an invalid plan date on new writes`
  - Note: Import migration 1002_plan_date_check adds BEFORE INSERT and BEFORE UPDATE OF plan_date triggers on import_batches that refuse a plan date unless dateCheck()'s condition is true (so a month or day out of range, which a dateCheck() CHECK passes, is refused too; recorded as GAP-SC-17), with no rebuild, so existing rows are untouched and can still be undone; 05_Schema.md §3.2, §4.1, §6.10.1 and the gap register describe it. Gates on 4c3a2cf: typecheck, lint, npm test 1,896 of 1,896, electron-vite build pass (no screen changed, so no smoke). The log line counting existing rows that would fail needs migrate.ts to give a migration its logger, a fourth code file, so it is split into P1.37a.

- [x] P1.37a Give each migration the log `migrate()` was given, and count the plan dates 1002 leaves unchecked — 2807efb
  - Why: GAP-SC-06; split from P1.37, whose acceptance asks for a log line counting the existing rows that would fail. `Migration.up(db)` (`src/main/db/migrate.ts`) has no logger, and the app's own `log()` would echo a line to the console from every test database, so the line needs `migrate()`'s logger, a fourth code file for P1.37 (plan rule 2). P1.38 and P1.39 count their rows the same way.
  - Files: `src/main/db/migrate.ts`, `src/main/db/migrations/1000_import/1002_plan_date_check.ts` (not released, so it may still change, `05_Schema.md` §4.3), `tests/main/schema.test.ts`; `docs/05_Schema.md` §4.2, §4.3 rule 1 and §6.10.1 — the document edit is not a code file
  - Depends on: P1.37
  - Acceptance: `Migration.up` takes the logger `migrate()` was given as a second argument (`up(db, log)`), and `migrate()` passes it; a migration that ignores it is unchanged, so no released migration is edited. `1002_plan_date_check` counts, before it creates its triggers, the existing `import_batches` rows whose `plan_date` fails the triggers' rule, and writes one line naming the migration and that count, as a warning when it is above 0 and as information when it is 0. `tests/main/schema.test.ts` holds that a database with plan dates written before 1002 that fail the rule gets the line with their number, and a fresh one gets 0. `05_Schema.md` §4.2 step 4 and §4.3 rule 1 give the signature `up(db, log)`; §6.10.1 says 1002 logs the count; no dictionary change.
  - Verify: `npm test -- tests/main/schema.test.ts tests/main/migrate.test.ts tests/main/migration-rules.test.ts`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `fix/value-rules`
  - Commit: `fix(import): count the plan dates 1002 leaves unchecked`
  - Note: migrate() passes each migration its logger as up(db, log), and 1002_plan_date_check counts the existing imports whose plan date fails its triggers' rule and logs the number (a warning when above 0); a schema test reads the line for a fresh database (0) and for one with two bad rows written before 1002 (2). Gates on 2807efb: typecheck, lint, npm test 1,897 of 1,897, electron-vite build pass (no screen changed, so no smoke).

- [x] P1.38 Refuse tax years whose second part does not follow the first (clients migration 0412) — 15107f0
  - Why: GAP-SC-06 (tax years check shape only; `2026-99` passes)
  - Files: `src/main/db/migrations/0400_clients/0412_tax_year_rule.ts` (new, proposed id), `src/main/db/migrations/0400_clients/index.ts`, `tests/main/schema.test.ts`; `docs/05_Schema.md` §3.2, §4.1 (clients row), §6.3.2 and §6.4.2 — the document edit is not a code file
  - Depends on: P1.37a (the log line is written with the logger P1.37a gives a migration)
  - Acceptance: triggers on every column built with the local `TAX_YEAR()` helper in `0410_client_registers.ts` refuse a value whose last two digits are not the first year plus one (mod 100); existing rows untouched and counted in the log line. In the same task (`CLAUDE.md`, *Schema changes only through migrations*; `05_Schema.md` §4.3 rule 11), `05_Schema.md` §4.1's clients row lists the migration; §6.4.2 (`payroll_scheme_years.tax_year`) and §6.3.2 (`sa_registrations.first_year_on_file`, `last_year_on_file`) each gain a *Triggers* list and the rule in the column's row; §3.2's *Tax year* row says these columns check the follow-on rule on new writes (GAP-SC-06); no dictionary change.
  - Verify: `npm test -- tests/main/schema.test.ts tests/main/clients`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `fix/value-rules`
  - Commit: `fix(clients): refuse tax years that do not run on`
  - Note: Clients migration 0412_tax_year_rule adds BEFORE INSERT and BEFORE UPDATE OF triggers on payroll_scheme_years.tax_year and sa_registrations.first_year_on_file and last_year_on_file that refuse a new tax year unless it is YYYY-YY with its last two digits the first year plus one (mod 100); nothing is rebuilt, so existing rows are untouched, and 0412 logs how many fail per column (a warning when above 0); 05_Schema.md §3.2, §4.1, §4.3, §6.3.2, §6.4.2 and GAP-SC-06 describe it, schema.generated.ts is unchanged (triggers are not in it). Gates on 15107f0: typecheck, lint, npm test 1,902 of 1,902, electron-vite build pass (no screen changed, so no smoke).

- [x] P1.39 Refuse tax years whose second part does not follow the first (compliance migration 0502) — 04f707f
  - Why: GAP-SC-06
  - Files: `src/main/db/migrations/0500_compliance/0502_tax_year_rule.ts` (new, proposed id), `src/main/db/migrations/0500_compliance/index.ts`, `tests/main/schema.test.ts`; `docs/05_Schema.md` §3.2, §4.1 (compliance row), §6.3.1 and §6.3.3 — the document edit is not a code file
  - Depends on: P1.38
  - Acceptance: as P1.38 for the `TAX_YEAR()` columns in `0501_compliance.ts`. In the same task (`CLAUDE.md`, *Schema changes only through migrations*; `05_Schema.md` §4.3 rule 11), `05_Schema.md` §4.1's compliance row lists the migration; §6.3.1 (`deadlines.tax_year`) and §6.3.3 (`hmrc_submission_log.tax_year`) each gain a *Triggers* list and the rule in the column's row; §3.2's *Tax year* row says every `TAX_YEAR()` column now checks the follow-on rule on new writes (GAP-SC-06); no dictionary change.
  - Verify: `npm test -- tests/main/schema.test.ts tests/main/compliance`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `fix/value-rules`
  - Commit: `fix(compliance): refuse tax years that do not run on`
  - Note: Compliance migration 0502_tax_year_rule adds BEFORE INSERT and BEFORE UPDATE OF tax_year triggers on deadlines and hmrc_submission_log that refuse a new tax year unless it is YYYY-YY with its last two digits the first year plus one (mod 100); nothing is rebuilt, so existing rows are untouched, and 0502 logs how many fail per column (a warning when above 0), so every TAX_YEAR() column now checks the rule on new writes; 05_Schema.md §3.2, §4.1, §4.3, §6.3.1, §6.3.3 and GAP-SC-06 describe it, schema.generated.ts is unchanged (triggers are not in it), no dictionary change. Gates on 04f707f: typecheck, lint, npm test 1,907 of 1,907, electron-vite build pass (no screen changed, so no smoke).

- [x] P1.40 Apply the sign rule for partners' capital (clients migration 0413) — f38c8e7
  - Why: GAP-SC-07 (`client_members.capital_pence` has no sign CHECK)
  - Files: `src/main/db/migrations/0400_clients/0413_capital_sign.ts` (new, proposed id), `src/main/db/migrations/0400_clients/index.ts`, `tests/main/schema.test.ts`; `docs/05_Schema.md` §3.2, §4.1 (clients row) and §6.2.2 — the document edit is not a code file
  - Depends on: OD-9, P1.39, P1.40a (the client file refuses a new capital below zero first, so neither its own writes nor its tests meet the triggers)
  - Acceptance: if OD-9 says non-negative, triggers refuse a negative value on new writes and the log counts existing ones; if negative is allowed, tick "closed by OD-9" with the rule recorded in `05_Schema.md` §6.2.2. In the same task (`CLAUDE.md`, *Schema changes only through migrations*; `05_Schema.md` §4.3 rule 11), `05_Schema.md` §4.1's clients row lists the migration; §6.2.2's `capital_pence` row states the rule in place of "no sign CHECK" and a *Triggers* list names the triggers; §3.2's *Money* row includes it among the sign rules (GAP-SC-07); no dictionary change.
  - Verify: `npm test -- tests/main/schema.test.ts tests/main/clients`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `fix/value-rules`
  - Commit: `fix(clients): refuse negative capital on new writes`
  - Note: OD-9 says non-negative, so clients migration 0413_capital_sign adds BEFORE INSERT and BEFORE UPDATE OF capital_pence triggers on client_members that refuse a capital below zero (zero and blank pass); nothing is rebuilt, so existing rows are untouched, and 0413 logs how many are below zero (a warning when above 0); 05_Schema.md §3.2, §4.1, §4.3, §6.2.2 and GAP-SC-07 describe it, schema.generated.ts is unchanged (triggers are not in it), no dictionary change. The client file's own rule and its tests came first as P1.40a (a fourth code file here), and the member dialog follows as P1.40b. Gates on f38c8e7: typecheck, lint, npm test 1,913 of 1,913, electron-vite build pass (no screen changed, so no smoke).

- [x] P1.40a Refuse a new capital below zero in the client file (OD-9) — d65eda2
  - Why: OD-9, GAP-SC-07; split from P1.40. The client file takes a capital account below zero on purpose today (`penceIf(v, 'capitalPence', 'Their capital account', true)`, `src/main/records/clients/registers.ts`), `tests/main/clients/registers.test.ts` saves one (−£500.25) and `tests/renderer/clients/screenshots.mjs` saves one for its sample partner (−£1,200.00). With P1.40's triggers alone, the full test run would fail and the client file's own write would meet a bare database error with no field to show it on. Changing them is a fourth to sixth code file for P1.40 (plan rule 2), so the client file's rule comes first and P1.40 depends on it. A practice already using the app may hold capitals saved below zero, so the rule refuses only a new or changed amount.
  - Files: `src/main/records/clients/registers.ts`, `tests/main/clients/registers.test.ts`, `tests/renderer/clients/screenshots.mjs`; `docs/05_Schema.md` §6.2.2 — the document edit is not a code file
  - Depends on: OD-9, P1.39
  - Acceptance: `clients.saveMember` refuses a capital below zero with `Their capital account can’t be below zero.` on `capitalPence`, unless it is the amount already on file for that person: a capital saved below zero before OD-9 is kept as it is, so the person's other details can still be saved, and it is not written again (`onlyChanged`), so P1.40's update trigger never sees it. Zero and a blank capital are kept. `tests/main/clients/registers.test.ts` holds each case: a new person below zero refused and nothing written, zero kept, an amount changed to below zero refused, and a person whose capital was saved below zero before the rule (a database migrated to `0412_tax_year_rule`, the row, then the rest) saved with a new note and the capital unchanged, then refused when it is changed to another amount below zero. The screenshot script's second partner has a capital of £1,200.00. `05_Schema.md` §6.2.2's `capital_pence` row says the client file refuses a new capital below zero and keeps one saved before; no dictionary change.
  - Verify: `npm test -- tests/main/clients`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `fix/value-rules`
  - Commit: `fix(clients): refuse a new capital below zero in the client file`
  - Note: clients.saveMember refuses a new or changed capital below zero with a field message on capitalPence, keeps one saved below zero before OD-9 as it is (unwritten until it is changed), and keeps zero and a blank one; registers.test.ts holds each case, including a database with such a row written before 0413, and the clients screenshot script's partner now has a positive capital (its run seeds and finishes). Gates on d65eda2: typecheck, lint, npm test 1,909 of 1,909, electron-vite build pass (no screen changed, so no smoke).

- [x] P1.40b Stop offering a capital below zero in the member dialog (OD-9) — ecd88d3
  - Why: OD-9; split from P1.40. The member dialog's *Capital account* box takes a minus sign (`MoneyInput … allowNegative`) under the hint "Can be below zero" (`src/renderer/src/screens/clients/dialogs/RegisterDialogs.tsx`), which P1.40a's rule and P1.40's triggers now refuse; a fourth code file for P1.40 and for P1.40a (plan rule 2).
  - Files: `src/renderer/src/screens/clients/dialogs/RegisterDialogs.tsx`
  - Depends on: P1.40a
  - Acceptance: the box no longer takes an amount below zero, so typing one shows "The capital account can’t be below zero." under it before anything is sent, and the hint "Can be below zero" goes. A capital saved below zero before OD-9 is shown as it is, with a hint saying a new amount can't be below zero, and is saved unchanged with the person's other details (P1.40a). The dialog stays visual only: the rule is P1.40a's, in the main process.
  - Verify: `npm run typecheck`, `npm run lint`, `npm test -- tests/renderer/clients`, `npx electron-vite build`, `npm run smoke`
  - Branch: `fix/value-rules`
  - Commit: `fix(clients): stop offering a capital below zero`
  - Note: The member dialog's Capital account box takes no minus sign, so an amount below zero shows the box's own error before anything is sent, and the hint "Can be below zero" is gone; a capital saved below zero before OD-9 is shown as it is, with a hint that a new amount can't be below zero, and is saved unchanged (P1.40a). Gates on this tree: typecheck, lint, npm test 1,913 of 1,913, electron-vite build and smoke (50 route visits) pass; the member-dialog screenshot was not taken, as the batch was stopped for the week.

- [x] P1.40c Make `dateCheck()` refuse a month or day out of range — d721553
  - Why: GAP-SC-17 (found in P1.37; reported again after batch 7). `dateCheck()` (`src/main/db/sql.ts:7-9`) builds `CHECK (c IS NULL OR (c GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date(c) = c))`. SQLite's `date()` is NULL for a value of the right shape whose month or day is out of range (`2024-13-01`, `2026-00-10`, `2026-01-32`), so the comparison is NULL, and a CHECK passes a NULL result: the impossible date is stored. (`2026-02-30` is refused today only because `date()` reads it as `2026-03-02`, which differs.) `date(c) IS c` is never NULL, so it refuses all of them. A data-integrity fix, so it is taken near the front of the shortest path to HMRC (OD-65), before more HMRC tables are made with the helper.
  - Files: `src/main/db/sql.ts`, `tests/main/schema.test.ts`, `src/main/db/migrations/1000_import/1002_plan_date_check.ts` (its header comment only; not released, `tests/fixtures/released-migrations.json`, so it may still change, `05_Schema.md` §4.3); `docs/05_Schema.md` §3.2 (*Civil date*) and GAP-SC-17 — the document edit is not a code file
  - Depends on: P1.37
  - Acceptance: `dateCheck()` emits `CHECK (c IS NULL OR (c GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date(c) IS c))`, and its comment says why `IS`. No migration file changes, so the released migrations' checksums (`tests/main/migration-rules.test.ts`) still pass. A database the migrations build from now on gets the stricter check on every civil-date column; the practice's database, migrated by 1.0.0, keeps the CHECK text its tables were made with (P1.40d covers those columns). The two unreleased migrations that use the helper (`0414_vat_registered_on`'s `clients.vat_registered_on`, `1213_hmrc_invitations`'s `hmrc_invitations.expires_on`) give the practice's database the fixed check when they first run there. `1002_plan_date_check`'s triggers, which test the helper's condition `IS NOT 1`, refuse the same values as before; its header comment says a `dateCheck()` CHECK made before this fix lets `2026-13-01` through, in place of saying every one does. `tests/main/schema.test.ts` holds that a CHECK built by the helper on a scratch table, and a civil-date column of a freshly migrated database (`clients.vat_registered_on`), refuse `2024-13-01`, `2026-00-10`, `2026-01-32` and `2026-02-30`, and take `2024-02-29` and NULL. `05_Schema.md` §3.2's *Civil date* row gives the new condition and which databases have it; GAP-SC-17 says the helper is fixed and points at P1.40d for the columns made before; no dictionary change, and `schema.generated.ts` is unchanged (CHECKs are not in it).
  - Verify: `npm test -- tests/main/schema.test.ts tests/main/migrate.test.ts tests/main/migration-rules.test.ts tests/main/schema-generated.test.ts`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `fix/date-check`
  - Commit: `fix(db): refuse a month or day out of range in dateCheck()`
  - Note: dateCheck() now compares date(c) IS c, never NULL, so a CHECK it builds refuses 2024-13-01, 2026-00-10 and 2026-01-32 as well as 2026-02-30; schema.test.ts holds it on a scratch table and on clients.vat_registered_on, and 05_Schema.md §3.2 and GAP-SC-17 say which databases have it. Gates on d721553: typecheck, lint, npm test 2,688 of 2,688, electron-vite build pass; smoke not run (no screen changed).

- [x] P1.40d Decide how the date columns 1.0.0's migrations made are covered, and record it — 6451066
  - Why: GAP-SC-17; follows P1.40c. The practice's database was made by 1.0.0's migrations, which built 50 civil-date columns with the old `dateCheck()`: `0001_core` (6), `0201_licence` (3), `0410_client_registers` (8), `0501_compliance` (6), `0601_work` (6), `0701_aml_checks` (3), `0801_comms` (1), `0901_references` (13) and `1201_companies_house` (4) (``grep -rc "${dateCheck('" src/main/db/migrations``). Their CHECKs stay as made: a released migration is never edited (`CLAUDE.md`; `05_Schema.md` §4.3 rule 3), and SQLite can't change a CHECK without rebuilding the table. What was found when this task was filed: the value rules (P1.37 to P1.40b) don't cover these columns. Only `import_batches.plan_date` has triggers (`1002_plan_date_check`, which refuse a month 13 because they test `IS NOT 1`); P1.38 and P1.39 check tax years and P1.40 capital. The app's own checks do refuse such dates on the write paths read so far: the IPC input helpers `optionalDate` and `requiredDate` (`src/main/ipc/input.ts:88-99`) use `isCivilDate` (`src/shared/domain/dates.ts:53-66`), which refuses a month above 12 and a day of 0 or past the month's end; the import's `isDate` is `isCivilDate` (`src/main/import/core/normalise.ts:188`); the Companies House facts take a due date only when `parseCivilDate` reads it (`src/main/integrations/companies-house/facts.ts:87`); the licence's dates come from the signed key's day numbers (`dateFromDayNumber`, `src/main/licence/format.ts:135`), so they are always real. So no current write is known to store an impossible date; what is open is a writer not yet read, and any new one.
  - Files: none (documents only: `docs/05_Schema.md` §3.2 and GAP-SC-17, and this plan). A writer found that doesn't check is fixed in its own lettered task (P1.40e onward, each within three code files), filed after this one and done before it is ticked.
  - Depends on: P1.40c
  - Acceptance: every place in `src/main` that writes one of the 50 columns (each `INSERT` or `UPDATE` that names it: the records services, the import's projector, the integrations, the licence store, the backups and any repair) is listed in this task's note with the check its value passes first, or filed as a lettered task that adds one. Then the choice, recorded in `05_Schema.md` §3.2's *Civil date* row and GAP-SC-17: **(b)** the app's checks are the cover for the columns made before P1.40c, with the list of writers kept in §3.2, taken when every writer checks; **(a)** triggers like `1002_plan_date_check`'s (one new migration in the owning domain's range, counting and logging the rows that would fail), filed as lettered tasks, only for a column whose writer can't check in the app, such as a value HMRC or Companies House sends that is stored unread. A table rebuild to change its CHECK is not taken (§4.3 rule 4: never put user data at risk). No migration or code changes in this task.
  - Verify: the writers' list against `grep -rn` of each column name in `src/main`; `npm run typecheck`, `npm run lint`, `npm test`, `npx electron-vite build` (nothing changed)
  - Branch: `fix/date-check`
  - Commit: `docs(db): record how dates made before the dateCheck() fix are covered`
  - Note: Every INSERT and UPDATE in src/main that names one of the 50 columns was read: the client record, contacts, services and registers (optionalDate, pastDateIf, requiredDate, all isCivilDate), the import's projector (isoDate, or civilDate/addDays/addMonths), the deadline planner (computed dates; Companies House's due date only when parseCivilDate reads it), mark filed and the HMRC submissions log, tasks and the assistant's create_task, invoices, receipts, WIP, AML checks, communications (screens, WhatsApp, email), identifiers, agent authorisations (HMRC's expiry via realDate), consents, and the licence (dateFromDayNumber); the backups write no rows. The one writer that stored a value unchecked, the Companies House client's date() feeding ch_company_state's four columns and clients.incorporation_date, was filed and fixed as P1.40e (2052da1). Choice (b) recorded in 05_Schema.md §3.2 (the writers' table) and GAP-SC-17: the app's checks cover the columns made before P1.40c; no triggers, no rebuild. Documents only; gates on 2052da1: typecheck, lint, npm test 2,689 of 2,689, electron-vite build pass.

- [x] P1.40e Read only real calendar days from Companies House — 2052da1
  - Why: GAP-SC-17; found in P1.40d. The Companies House client's `date()` (`src/main/integrations/companies-house/client.ts:74`) takes any value that starts `NNNN-NN-NN` and keeps its first ten characters, so a profile's `2026-13-01` would be read as a date. `parseProfile` gives those values to the watch, which stores them unread in `ch_company_state.accounts_next_due`, `last_accounts_made_up_to`, `cs_next_due` and `cs_last_made_up_to` (`watch.ts`, `stateFromProfile` and `saveState`), and to the Update-from-Companies-House preview, which writes `incorporatedOn` to `clients.incorporation_date` (`preview.ts:123`). All five columns were made by 1.0.0's migrations with the old `dateCheck()` CHECK, which passes a month or day out of range, so this is the one writer P1.40d found that doesn't check its value first. Checking in the app is enough (P1.40d's choice (b)); no triggers.
  - Files: `src/main/integrations/companies-house/client.ts`, `tests/main/integrations/client.test.ts`
  - Depends on: P1.40c
  - Acceptance: the client's `date()` keeps the first ten characters only when they are a real calendar day (`isCivilDate`, `src/shared/domain/dates.ts`), else gives null, so a profile, officer or filing date of `2026-13-01`, `2026-00-10`, `2026-01-32` or `2026-02-30` is read as no date, and `2015-03-12` and `2026-03-31T00:00:00` are read as before. `tests/main/integrations/client.test.ts` holds it on a profile whose incorporation, accounts and confirmation statement dates are impossible: `parseProfile` gives null for each and the red flags it computed before are unchanged. No schema, contract or screen change.
  - Verify: `npm test -- tests/main/integrations/client.test.ts tests/main/integrations/watch.test.ts tests/main/integrations/ch-facts.test.ts`, `npm run typecheck`, `npm run lint`, `npm test`, `npx electron-vite build`
  - Branch: `fix/date-check`
  - Commit: `fix(integrations): read only real calendar days from Companies House`
  - Note: The Companies House client's date() keeps a date only when isCivilDate reads it, so an impossible profile date is read as no date and never reaches ch_company_state or clients.incorporation_date; client.test.ts holds it. Gates on 2052da1: typecheck, lint, npm test 2,689 of 2,689, electron-vite build pass; smoke not run (no screen changed).

- [ ] P1.41 Record the remaining schema value decisions
  - Why: GAP-SC-05 (orphan `ch_company_state` rows), GAP-SC-06 (instants have no shape CHECK)
  - Files: `docs/05_Schema.md` §3.2, §6.1.6, §10 (documentation only)
  - Depends on: OD-9
  - Acceptance: both decisions recorded with reasons; if OD-9 chooses to enforce instant shapes, one task per domain range is added here (P1.41a…) before this is ticked.
  - Verify: `git diff --name-only` shows only `docs/**`
  - Branch: `docs/schema-decisions`
  - Commit: `docs(schema): record the instant-shape and Companies House orphan decisions`

### 1H. Data-access permissions (the RLS equivalent)

- [x] P1.42 Classify every channel for client access — dd8f93a
  - Why: GAP-SC-09 (no test walks every channel as partner, manager and staff)
  - Files: `tests/helpers/access.ts` (new), `tests/main/access-matrix.test.ts` (new)
  - Depends on: P1.1
  - Acceptance: the test enumerates `CHANNELS` (all 279 on 3 Nov 2026, `deadlines.health` of P7.18a among them) and fails on any channel not classified as *public*, *no client data* or *client-scoped*; client-scoped channels without a fixture are held in a pending list that may only shrink (ratchet).
  - Verify: `npm test -- tests/main/access-matrix.test.ts`, `npm run typecheck`, `npm run lint`
  - Branch: `test/access-matrix`
  - Commit: `test(access): classify every channel for client access`
  - Note: tests/main/access-matrix.test.ts classifies all 279 channels (21 public, exactly the auth: 'public' ones; 86 no client data; 172 client-scoped) and fails on any left unclassified; the 172 client-scoped channels have no fixture yet, so they are held in a pending list grouped by P1.43 to P1.47, at a baseline of 172 that may only fall. tests/helpers/access.ts defines the classes and proveClientScoping(), which runs each fixture as an unassigned member of staff (refused, or left out), the assigned one, a manager and a partner; the matrix reads those tables from the test files' source, and the check's own tests pass clients.get and clients.list and fail leaky stand-in handlers. Gates on dd8f93a: typecheck, lint, npm test 1,632 of 1,632, electron-vite build pass; smoke not run (no screen changed).

- [x] P1.43 Prove client scoping for the clients channels — 28ffb5b
  - Why: GAP-SC-09
  - Files: `tests/main/access/clients.test.ts` (new), `tests/main/access-matrix.test.ts`
  - Depends on: P1.42
  - Acceptance: for each client-scoped `clients.*` channel, a staff user not assigned to the seeded client gets `forbidden` or `not_found` (single record) or rows without that client (lists); the assigned staff user and a manager succeed; pending list shrinks. A real leak found stops the task and becomes a `fix(access)` task here.
  - Verify: `npm test -- tests/main/access tests/main/access-matrix.test.ts`, `npm run typecheck`, `npm run lint`
  - Branch: `test/access-matrix`
  - Commit: `test(access): prove client scoping for the clients channels`
  - Note: tests/main/access/clients.test.ts proves 36 of the 37 client-scoped clients channels with proveClientScoping() (the list, Go to, the pickers' options, one client, the pasted list, contacts, services and every register; staff refused or left without the client, the assigned member of staff, a manager and a partner served, managers only where the channel says), plus the member's sealed NI number as a second route of clients.reveal; the pending list falls from 172 to 136. clients.quickAdd stays pending: a code clash names the client holding the code to anyone (codes.ts:75), a real leak, filed as P1.43a with its proof as P1.43b. Gates on 28ffb5b: typecheck, lint, npm test 1,669 of 1,669, electron-vite build pass; smoke not run (no screen changed).

- [x] P1.43a Keep another client’s name out of a code clash — 2bab763
  - Why: GAP-SC-09, found by P1.43: Quick add refuses a code already taken with “The code CL0005 is already used by <the client’s name>. Choose another.” whoever asks (`src/main/records/clients/codes.ts:75`, reached from `clients.quickAdd`, which staff may use), so a member of staff who types the codes in turn (they are given in order, CL0001 on) learns the name of every client, assigned to them or not. The company number (`src/main/records/clients/clients.ts:258`) and the workplace pension’s letter code (`src/main/records/clients/registers.ts:602`) already name the other client only to someone who may see it.
  - Files: `src/main/records/clients/codes.ts`, `src/main/records/clients/clients.ts`, `tests/main/access/clients.test.ts`
  - Depends on: P1.43
  - Acceptance: a code clash names the client holding the code only to a manager, a partner or the member of staff it is assigned to; anyone else is told the code is already used by another client, with the same `conflict` code and `code` field, and nothing is added; the partner’s message pinned in `tests/main/clients/clients.test.ts` is unchanged; a test in `tests/main/access/clients.test.ts` pins both wordings, for the outsider, the assigned member of staff and a manager.
  - Verify: `npm test -- tests/main/access tests/main/clients`, `npm run typecheck`, `npm run lint`
  - Branch: `test/access-matrix`
  - Commit: `fix(access): keep another client’s name out of a code clash`
  - Note: chosenCode() in src/main/records/clients/codes.ts now takes the person asking and names the client holding a code only to a manager, a partner or the member of staff it is assigned to; anyone else is told the code is already used by another client, with the same conflict code and code field, and nothing is added; tests/main/access/clients.test.ts pins both wordings for the outsider, the assigned member of staff and a manager, and fails without the fix. Gates on 2bab763: typecheck, lint, npm test 1,670 of 1,670, electron-vite build and smoke (25 routes × Day and Night) pass.

- [x] P1.43b Prove client scoping for Quick add — c87c8a1
  - Why: GAP-SC-09; P1.43 held `clients.quickAdd` in the access matrix’s pending list until P1.43a stops a code clash naming the client (plan rule 2: the fix and the proof together are four code files)
  - Files: `tests/main/access/clients.test.ts`, `tests/main/access-matrix.test.ts`
  - Depends on: P1.43a
  - Acceptance: a `clients.quickAdd` fixture shows a member of staff’s new client is theirs: asked to give it to Sam Staff, the outsider’s goes on their own list, and Sam’s, a manager’s and a partner’s go to Sam; `clients.quickAdd` leaves the pending list and the baseline falls by one, from 136 to 135.
  - Verify: as P1.43
  - Branch: `test/access-matrix`
  - Commit: `test(access): prove client scoping for Quick add`
  - Note: A clients.quickAdd fixture in tests/main/access/clients.test.ts shows a member of staff's new client is theirs: asked to give it to Sam Staff, the outsider's goes on their own list, and Sam's, a manager's and a partner's go to Sam; with P1.43a's code clash test, every client-scoped clients channel is proved, and the pending list falls from 136 to 135. Gates on c87c8a1: typecheck, lint, npm test 1,671 of 1,671, electron-vite build pass; smoke not run (no screen changed).

- [x] P1.44 Prove client scoping for the compliance and AML channels — 935b5c4
  - Why: GAP-SC-09
  - Files: `tests/main/access/compliance-aml.test.ts` (new), `tests/main/access-matrix.test.ts`
  - Depends on: P1.43
  - Acceptance: as P1.43 for `deadlines.*`, `hmrc.*`, `onboarding.*`, `aml.*`, `issues.*` and `audit.*` client-scoped channels (names as in `src/shared/contracts/compliance.ts` and `aml.ts`).
  - Verify: as P1.43
  - Branch: `test/access-matrix`
  - Commit: `test(access): prove client scoping for compliance and AML`
  - Note: tests/main/access/compliance-aml.test.ts proves 31 of the 32 client-scoped compliance and AML channels with proveClientScoping() (deadlines, the HMRC submissions log, onboarding gaps and marks, AML checks with the sealed ID number and the partner-only delete after retention, data issues, and the audit log and its CSV export for managers and partners), plus hmrc.list and issues.list for one client and changing a submission or a check as second routes; the pending list falls from 135 to 104. onboarding.recheck stays pending: a member of staff's recheck tidies every client's marks in their name, so their Activity names clients not assigned to them, a real leak, filed as P1.44a with its proof. Gates on 935b5c4: typecheck, lint, npm test 1,706 of 1,706, electron-vite build pass; smoke not run (no screen changed).

- [x] P1.44a Keep a member of staff’s onboarding recheck to their own clients — 61aaf60
  - Why: GAP-SC-09, found by P1.44: Compliance → Onboarding gaps → **Recheck all clients** (`onboarding.recheck`, which staff may press) tidies the marks of every current client (`src/main/records/compliance/onboarding.ts:432`, `liveRows(db)` without the person’s scope) and records each mark it drops in the name of whoever pressed it, with the client’s name in the summary (`:413`). Activity → Today shows a member of staff the entries they made (`src/main/records/insights/activity.ts:162`), so it names, with its code, a client not assigned to them: “Alder Scoping Ltd’s record now has “AML customer due diligence”, so the mark made by hand was dropped”. A verified AML check or an agent authorisation meets a requirement without a change to the client, so a mark it covers waits for the next recheck. The answer’s `marksSettled` and the entry “Rechecked the onboarding gaps of N current clients” count every client too, and the recheck notes that every client was checked (`:435`, `GapsWorklist.checkedAt`). `onboarding_marks` are changed with client access (`05_Schema.md` §7.3).
  - Files: `src/main/records/compliance/onboarding.ts`, `tests/main/access/compliance-aml.test.ts`, `tests/main/access-matrix.test.ts`
  - Depends on: P1.44
  - Acceptance: a member of staff’s recheck tidies the marks of only the current clients assigned to them, and its answer (`marksSettled` with the totals) and its audit entry count only those; a manager’s or a partner’s tidies every current client’s, as now; the time every client was last checked is noted only by a recheck that covered every client; a test in `tests/main/access/compliance-aml.test.ts` shows that the outsider’s recheck leaves the client’s mark in place and their Activity names no client of Sam Staff’s, while Sam’s and a manager’s drop it; an `onboarding.recheck` fixture (the client’s mark covered by a verified AML check: the outsider’s answer settles none of it) takes it out of the pending list, and the baseline falls by one, from 104 to 103; `tests/main/compliance/onboarding.test.ts` passes unchanged.
  - Verify: `npm test -- tests/main/access tests/main/compliance tests/main/access-matrix.test.ts`, `npm run typecheck`, `npm run lint`
  - Branch: `test/access-matrix`
  - Commit: `fix(access): keep a member of staff’s onboarding recheck to their own clients`
  - Note: recheckGaps() in src/main/records/compliance/onboarding.ts now tidies the marks of only the clients the person may see (staff: their own; a manager or a partner: every client), its answer and audit entry count only those, and only a recheck that covered every client notes when every client was last checked; tests/main/access/compliance-aml.test.ts pins it for the outsider, Sam Staff and a manager, and an onboarding.recheck fixture proves the channel, so the pending list falls from 104 to 103 (both fail without the fix); 05_Schema §7.3 says so for onboarding_marks. Gates on 61aaf60: typecheck, lint, npm test 1,708 of 1,708, electron-vite build and smoke (25 routes × Day and Night) pass.

- [x] P1.45 Prove client scoping for the work and billing channels — 34102bc
  - Why: GAP-SC-09
  - Files: `tests/main/access/work.test.ts` (new), `tests/main/access-matrix.test.ts`
  - Depends on: P1.44
  - Acceptance: as P1.43 for the client-scoped channels in `src/shared/contracts/work.ts`.
  - Verify: as P1.43
  - Branch: `test/access-matrix`
  - Commit: `test(access): prove client scoping for work and billing`
  - Note: tests/main/access/work.test.ts proves all 33 client-scoped work and billing channels with proveClientScoping() (tasks, work in progress, invoices with the PDF and the printout through a stand-in platform, receipts, the billing summary, who owes what and the Work tab; staff refused or left without the client, the assigned member of staff, a manager and a partner served, partners only for deleting work in progress, a receipt or an issued invoice), plus the lists for one client, done tasks, receipts for one invoice, a task about one of the client's deadlines and changing a task, an entry, a draft and a receipt as second routes; no leak found, and the pending list falls from 103 to 70. A done task stays with the person it was given to when its client moves (tasks follow a client only while open), the variant 05_Schema §7.2 documents, so no fixture contrives one. Gates on 34102bc: typecheck, lint, npm test 1,750 of 1,750, electron-vite build pass; smoke not run (no screen changed).

- [x] P1.46 Prove client scoping for the comms and references channels — c10bfc4
  - Why: GAP-SC-09
  - Files: `tests/main/access/comms-references.test.ts` (new), `tests/main/access-matrix.test.ts`
  - Depends on: P1.45
  - Acceptance: as P1.43 for `src/shared/contracts/comms.ts` and `references.ts`, including reveals.
  - Verify: as P1.43
  - Branch: `test/access-matrix`
  - Commit: `test(access): prove client scoping for comms and references`
  - Note: tests/main/access/comms-references.test.ts proves all 36 client-scoped comms and references channels with proveClientScoping() (the conversation and its follow-ups, email and WhatsApp through stand-ins for the mail app and WhatsApp, templates filled from the client's record, documents in a fresh data folder per call, the practice page's waiting authorisations, further references, authorisations and their posted codes, whose reference is this, and the vault's permission records and stored logins for managers and partners only), with reveals proved for a posted code and a stored secret and again for a client's government sign-in shown with the client present, plus second routes (searches, changes, a cleared code, a lookup by a further and a payroll reference, an item the outsider logged while the client was his) and a check that a member of staff turned away opens, copies and records nothing; no comms or references channel leaks, and the pending list falls from 70 to 34. Run against a scratch copy with client access switched off, every fixture a member of staff may use fails except comms.update’s and comms.delete’s, where Sam’s being the author also turns the outsider away; the outsider’s own item fails there, so it covers both. Found in passing: a follow-up reminder stays with the person who logged the item after the client moves, so their bell names a client no longer theirs, filed as P1.46a for P1.47's notifications channels. Gates on c10bfc4: typecheck, lint, npm test 1,796 of 1,796, electron-vite build pass; smoke not run (no screen changed).

- [x] P1.46a Remind the person who looks after the client of a follow-up, not someone it has moved from — 3e0ce4b
  - Why: GAP-SC-09, found by P1.46: the follow-up check (`followUpNotices()`, `src/main/records/comms/communications.ts:439`, every twelve hours) reminds whoever logged the item (`:454`, `recipientId: r.author_id`) while they can sign in, whoever the client is assigned to now, and the bell shows a person what is addressed to them, not by client (`mineSql()`, `src/main/records/insights/notifications.ts:42`; `05_Schema.md` §7.2). So a member of staff who logged a call while they looked after a client is still told “Follow up Alder Scoping Ltd” (“A call with Alder Scoping Ltd on 2 Nov 2026 — follow-up due today.”) once the client has moved to someone else, and the person now looking after it isn’t told. Checked on a made-up practice: Olly Outsider logs a call with a follow-up while the client is his, the client moves to Sam Staff, and the reminder is on Olly’s `notifications.list`. A reminder raised before the move stays on the former assignee’s bell until the follow-up is done. The comms channels refuse him the item itself (P1.46); open tasks and deadlines already follow a reassigned client (`src/main/records/work/listeners.ts:12`, `src/main/records/compliance/listeners.ts`).
  - Files: `src/main/records/comms/communications.ts`, `src/main/access/notify.ts`, `tests/main/access/comms-references.test.ts`
  - Depends on: P1.46
  - Acceptance: a follow-up reminder goes to the item’s author while they can sign in and may still see the client (a manager, a partner, or the member of staff it is assigned to); otherwise to the member of staff the client is assigned to, or to managers when nobody is (as now when the author can’t sign in); a reminder raised earlier to someone who may no longer see the client is marked done when the next check raises it for the right person, and one already on the right person’s bell is left as it is, not raised afresh; a test in `tests/main/access/comms-references.test.ts` shows that once the client has moved to Sam Staff the outsider’s `notifications.list` and `notifications.count` hold no reminder about it while Sam’s hold it, and fails without the fix; `tests/main/comms/communications.test.ts` and `tests/main/insights/notifier.test.ts` pass unchanged.
  - Verify: `npm test -- tests/main/access tests/main/comms tests/main/insights tests/main/access-matrix.test.ts`, `npm run typecheck`, `npm run lint`
  - Branch: `test/access-matrix`
  - Commit: `fix(access): remind the person who looks after the client of a follow-up`
  - Note: The follow-up check now reminds the item's author only while they can sign in and may still see the client, otherwise the person the client is assigned to, otherwise managers; core handOverSubject() marks done (expired) a reminder raised earlier for anyone else, and one already on the right person's bell is left as it is. Gates on 3e0ce4b: typecheck, lint, npm test 1,915 of 1,915 and electron-vite build pass; the Verify run (access, comms, insights, access matrix) 256 of 256; no screen changed, so no smoke.

- [x] P1.47 Prove client scoping for the remaining channels and empty the pending list — b5a8e2f
  - Why: GAP-SC-09
  - Files: `tests/main/access/other.test.ts` (new), `tests/main/access-matrix.test.ts`
  - Depends on: P1.46, P1.43b, P1.44a, P1.46a
  - Acceptance: as P1.43 for insights, analytics, integrations and import; the pending list is empty and the test now fails on any unclassified or unfixtured client-scoped channel.
  - Verify: as P1.43
  - Branch: `test/access-matrix`
  - Commit: `test(access): prove client scoping for every remaining channel`
  - Note: tests/main/access/other.test.ts proves 24 of the 34 channels still pending with proveClientScoping(): the workbook import (managers and partners; partners to import and undo), the data explorer, Activity's day, the calendar, Risk and its CSV, Forecast, the practice report and its PDF, Companies House for a client, and the assistant's conversations and briefings, through stand-ins for the file and save dialogs, the printer, Companies House and Ollama, plus second routes (one client and a parent table in the explorer, a day past, Sam's own Forecast asked for by name, a look-up the assistant makes, the forecast briefing); the pending list falls from 34 to 10. Run against a scratch copy with client access switched off, every fixture a member of staff may use fails except the assistant's conversation ones, whose owner turns the outsider away; with ownership switched off those fail too. Two leaks keep ten channels pending, so the list isn't empty yet: Companies House's search and company page name the client holding a company number to anyone (P1.47b), and a deadline, task, AML review or authorisation notice stays on the bell of the person a client moved from, shown or counted by the six notifications channels, home.summary and activity.health (P1.47c); P1.47d proves them and empties the list, and P1.47a now waits for it. A conversation with the assistant stays its owner's after the client moves, the variant 05_Schema §7.2 documents (P1.48 re-checks a carried-on one). Gates on b5a8e2f: typecheck, lint, npm test 1,944 of 1,944, electron-vite build pass; smoke not run (no screen changed).

- [x] P1.47b Keep another client’s name out of a Companies House look-up — 18a81ef
  - Why: GAP-SC-09, found by P1.47: `companiesHouse.search` and `companiesHouse.company` answer with the client already holding each company number (`clientHolding()`, `src/main/ipc/integrations.ts:72`, used at `:208` and in `readCompany()`) whoever asks, so a member of staff who searches the register or reads a company learns the name and code of a client not assigned to them. Checked on a made-up practice: with Alder Scoping Ltd assigned to Sam Staff and holding 01234567, Olly Outsider’s search for “alpha” and his read of 01234567 both answer `client: { id, code, name: 'Alder Scoping Ltd' }`. `tests/main/integrations/handlers.test.ts:48` pins it, naming an unassigned client to staff. A company number clash (`refuseDuplicateCompanyNumber()`, `src/main/records/clients/clients.ts:250`) and a code clash (P1.43a) name another client only to someone who may see it. No screen reads the field: the client file’s Companies House tab reads `companiesHouse.company` for its own client, and nothing calls the search yet.
  - Files: `src/main/ipc/integrations.ts`, `tests/main/integrations/handlers.test.ts`, `tests/main/access/other.test.ts`
  - Depends on: P1.47
  - Acceptance: a search result’s and a company page’s `client` names the client holding the number only to a manager, a partner or the member of staff it is assigned to; anyone else gets `null`, as for a number no client holds; `tests/main/integrations/handlers.test.ts` expects `null` for staff with the unassigned client and the client for a manager; a test in `tests/main/access/other.test.ts` pins both answers for the outsider, Sam Staff and a manager, and fails without the fix.
  - Verify: `npm test -- tests/main/access tests/main/integrations`, `npm run typecheck`, `npm run lint`
  - Branch: `test/access-matrix`
  - Commit: `fix(access): keep another client’s name out of a Companies House look-up`
  - Note: companiesHouse.search and companiesHouse.company name the client holding a company number only to a manager, a partner or the member of staff it is assigned to (clientScopeSql in clientHolding()), anyone else gets null; the handler test expects null for unassigned staff and the client for a manager, and a test in tests/main/access/other.test.ts pins the outsider, Sam Staff and a manager and fails without the fix. Gates on 18a81ef: typecheck, lint, npm test 2,444 of 2,444 and electron-vite build pass; the Verify run (access, integrations) 491 of 491; no screen changed, so no smoke. The two channels stay pending in the access matrix until P1.47d proves them.

- [x] P1.47c Take a notice about a client off the bell of the person it moved from — 917871b
  - Why: GAP-SC-09, found by P1.47: the bell shows a person what is addressed to them, not by client (`mineSql()`, `src/main/records/insights/notifications.ts:42`; `05_Schema.md` §7.2), and only the follow-up check hands a notice over when a client moves (P1.46a). The deadline and task notices (`refreshNotifications()`, `src/main/services/scheduler.ts:221`, which supersedes only a notice to the same person, `:229`), the AML review notice (`reviewNotices()`, `src/main/records/aml/checks.ts:695`) and the overdue authorisation notice (`authorisationNotices()`, `src/main/references/authorisations.ts:343`) raised to the member of staff who looked after a client stay open on their bell when it is given to someone else, until the deadline is filed or the review recorded. Checked on a made-up practice: with Alder Scoping Ltd assigned to Olly Outsider, a deadline due in 8 days, a task of his due today, an AML review due in 18 days and an expired Corporation Tax authorisation request raise four notices to him; once the client moves to Sam Staff and the checks run again, Sam is told of all four and Olly’s `notifications.list` still holds “Other deadline due in 8 days: Alder Scoping Ltd”, “Task due today: …” (“For Alder Scoping Ltd.”), “AML review due in 18 days: Alder Scoping Ltd” and “Alder Scoping Ltd: Corporation Tax authorisation request overdue”, counted on his bell, Home (`home.summary`) and Activity (`activity.health`). `notifications.reopen` puts any done notice of a person’s back on their bell (`reopenNotification()`, `notifications.ts:176`), so the follow-up reminder P1.46a hands over can be brought back by the person it moved from. Open tasks and deadlines follow a reassigned client (`src/main/records/work/listeners.ts`, `src/main/records/compliance/listeners.ts`); a task given to a member of staff stays theirs, and so do its notices (`05_Schema.md` §7.2).
  - Files: `src/main/records/insights/notifications.ts`, `src/main/ipc/insights.ts`, `tests/main/access/other.test.ts`
  - Depends on: P1.47
  - Acceptance: once a client is given to someone else, every open notice about it on the bell of a member of staff who may no longer see it (a deadline, a task no longer given to them, an AML review, an authorisation) is marked done as replaced (`expired`), as P1.46a does for follow-ups, and the next checks tell the person now looking after it, as now; a task still given to them keeps its notice; `notifications.reopen` refuses `not_found` a notice about a client the person may no longer see, unless it is about a task given to them; a test in `tests/main/access/other.test.ts` shows that once the client has moved from the outsider to Sam Staff the outsider’s `notifications.list`, `notifications.count`, `home.summary` and `activity.health` hold or count no notice about it while Sam’s hold the four, and that the outsider can’t reopen one, and fails without the fix; `tests/main/insights`, `tests/main/comms` and `tests/main/access/comms-references.test.ts` pass unchanged.
  - Verify: `npm test -- tests/main/access tests/main/insights tests/main/comms tests/main/aml tests/main/references`, `npm run typecheck`, `npm run lint`
  - Branch: `test/access-matrix`
  - Commit: `fix(access): take a notice about a client off the bell of the person it moved from`
  - Note: Once a client is given to someone else, the insights domain's client listener (retireMovedNotices()) marks done as replaced every open notice about it on the bell of a member of staff it isn't assigned to, except one about a task still given to them, and notifications.reopen refuses not_found a notice about a client the person may no longer see; tests/main/access/other.test.ts pins the four notices leaving the outsider's list, bell, Home and Activity and reaching Sam Staff, his refused reopen, and a kept task notice, and fails without the fix. Gates on 917871b: typecheck, lint, npm test 2,446 of 2,446 and electron-vite build pass; the Verify run (access, insights, comms, aml, references) 343 of 343; no screen changed, so no smoke. The bell's channels stay pending in the access matrix until P1.47d proves them.

- [x] P1.47d Prove client scoping for Companies House’s look-ups and the bell, and empty the pending list — aed4449
  - Why: GAP-SC-09; P1.47 held `companiesHouse.search` and `companiesHouse.company` in the access matrix’s pending list until P1.47b, and the bell’s channels with Home and Activity, which count it, until P1.47c (plan rule 2: each fix and its proof together are four code files or more)
  - Files: `tests/main/access/other.test.ts`, `tests/main/access-matrix.test.ts`, `tests/helpers/access.ts` (`arrange` is told who calls, so `notifications.reopen`’s fixture can name a done notice on that person’s own bell)
  - Depends on: P1.47b, P1.47c
  - Acceptance: as P1.43 for `companiesHouse.search`, `companiesHouse.company`, `notifications.list`, `notifications.count`, `notifications.refresh`, `notifications.markRead`, `notifications.markDone`, `notifications.reopen`, `home.summary` and `activity.health`, the bell’s with a second route in which the client has moved from the outsider to Sam Staff; the pending list is empty, its baseline 0, and the test now fails on any unclassified or unfixtured client-scoped channel.
  - Verify: as P1.43
  - Branch: `test/access-matrix`
  - Commit: `test(access): prove client scoping for Companies House’s look-ups and the bell`
  - Note: tests/main/access/other.test.ts proves companiesHouse.search, companiesHouse.company, the six notifications channels, home.summary and activity.health with proveClientScoping(), the bell's with a second route in which the client has moved from the outsider to Sam Staff (the deadline notice he had retired, the next checks telling Sam, an unassigned task the managers'); arrange() is told who calls, so notifications.reopen names a done notice on that person's own bell, and the access matrix's pending list is empty, its baseline 0, so an unfixtured client-scoped channel fails. Run with P1.47b's and P1.47c's fixes reverted, the CH look-ups, reopen and the moved route fail. Gates on aed4449: typecheck, lint, npm test 2,457 of 2,457 and electron-vite build pass; the Verify run (access, access matrix) 224 of 224; no screen changed, so no smoke.

- [x] P1.47a Let a client-scoped channel's fixture classify it — eff4c8b
  - Why: P1.16f. A task that declares a client-scoped channel must, in the same commit, classify it in the matrix's `ACCESS` list and prove it with a `proveClientScoping()` fixture, because the matrix fails on a channel it can't classify (`tests/main/access-matrix.test.ts:341-342`) and, once P1.47d has emptied the pending list, on a client-scoped one no fixture proves (`:351-357`). With the contract and the handler that is four code files, one over rule 2; Phase 5's client-scoped channel tasks (P5.13a, P5.18a, P5.37c) stay within three because of this task
  - Files: `tests/main/access-matrix.test.ts`, `tests/helpers/access.ts` (its header comment)
  - Depends on: P1.47 (its pending list only shrinks, so a fixture can classify the channel it proves before the list is emptied)
  - Acceptance: a channel a `proveClientScoping()` table proves is classified *client-scoped* by that table, so a new client-scoped channel needs no `ACCESS` entry; the client-scoped entries P1.42 wrote stay, and an entry that calls a proved channel public or no client data still fails; a channel neither listed nor proved still fails, with a message naming both ways to classify it; public and no-client-data channels are listed in `ACCESS` as before; the matrix's own tests cover a stand-in channel proved but not listed; the headers of both files say a new client-scoped channel is declared, handled and proved in one task (the contract, `src/main/ipc/<domain>.ts` and its domain's file under `tests/main/access/`), and a new public or no-client-data channel is classified in `ACCESS`.
  - Verify: `npm test -- tests/main/access-matrix.test.ts tests/main/access`, `npm run typecheck`, `npm run lint`
  - Branch: `test/access-matrix`
  - Commit: `test(access): let a channel's scoping fixture classify it`
  - Note: tests/main/access-matrix.test.ts classifies a channel a proveClientScoping() table proves as client-scoped with no entry in ACCESS, so a new client-scoped channel is declared, handled and proved in one task; the client-scoped entries P1.42 wrote stay, an entry calling a proved channel public or no client data still fails, and a channel with neither an entry nor a fixture fails with a message naming both ways. The checks run on the app's matrix and on stand-ins (a channel proved but not listed, one neither listed nor proved, a misclassified entry, a proved public channel, a fixture for a retired channel, a client-scoped entry neither proved nor pending); a throwaway copy of the matrix without 'clients.get' passes and without 'clients.nextCode' fails. The headers of the matrix and tests/helpers/access.ts, BUILDING.md, ARCHITECTURE.md and 04_TRD.md say so. Its dependency moved from P1.47d to P1.47: PENDING only shrinks, so this weakens nothing while its ten channels wait for P1.47b to P1.47d. Gates on eff4c8b: typecheck, lint, npm test 1,951 of 1,951 and electron-vite build pass; the Verify run (access matrix, access) 210 of 210; no screen changed, so no smoke.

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

- [x] P1.51 Make Security agree between main and the route — 58c713b
  - Why: GAP-05 (routes `minRole: 'manager'`, `src/renderer/src/navigation/routes.ts:115,116,118`; handlers serve staff a scoped view, `forecast.ts:99`, `practice-report.ts:37`, `security.ts:220`). Forecast and Reports moved to P1.51a (plan rule 2): refusing staff there also changes `tests/main/analytics/practice-report.test.ts:112`, which reads staff's own-scope report through the registry, and the scoping fixtures for `forecast.get`, `reports.practice` and `reports.exportPdf` in `tests/main/access/other.test.ts`, which expect staff served, four code files with this task's two
  - Files: OD-3 (a): `src/main/ipc/analytics.ts` (`requireRole(actor, 'manager')` on `security.overview`, `security.signIns`), `tests/main/analytics/security.test.ts`; OD-3 (b): `src/renderer/src/navigation/routes.ts`, `tests/renderer/router.test.ts`
  - Depends on: OD-3, P1.47
  - Acceptance: one rule in both places for Security; a test pins it (staff refused in main, or staff routed and served their own scope); `01_PRD.md` §3.2 updated.
  - Verify: `npm test -- tests/main/analytics tests/renderer/router.test.ts tests/main/access-matrix.test.ts`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `fix/role-rules`
  - Commit: `fix(analytics): make the Security role rule one rule`
  - Note: security.overview and security.signIns refuse a member of staff in the main process (forbidden: 'Only a manager or a partner can see the Security overview.' / '... the sign-in history.'), as the Security route does (OD-3 (a)); tests/main/analytics/security.test.ts pins both refusals and that managers and partners are served, and both new tests fail without the handler change. Forecast and Reports were split to P1.51a (plan rule 2: with practice-report.test.ts and the scoping fixtures in tests/main/access/other.test.ts they make four code files); 01_PRD.md §2, §3.2 and GAP-05, 05_Schema.md §7.2 and HANDOVER.md say so. The staff branch in securityOverview()/signInHistory() stays as defence in depth, now unreachable through the registry. Gates on 58c713b: typecheck, lint, npm test 1,952 of 1,952, electron-vite build and smoke (50 route visits) pass.

- [x] P1.51a Make Forecast and Reports agree between main and the routes — 9ace709
  - Why: GAP-05, split from P1.51 (plan rule 2): `forecast.get`, `reports.practice` and `reports.exportPdf` serve a member of staff their own clients (`src/main/records/analytics/forecast.ts:99`, `practice-report.ts:37`) while both routes are `minRole: 'manager'` (`src/renderer/src/navigation/routes.ts:118,119`), and OD-3 (a) has the handlers refuse staff. `tests/main/analytics/practice-report.test.ts:112` reads staff's own-scope report through the registry, and the scoping fixtures for the three channels in `tests/main/access/other.test.ts`, with the second Forecast route (Sam's own work asked for by name), expect staff served
  - Files: `src/main/ipc/analytics.ts` (`requireRole(actor, 'manager')` on `forecast.get`, `reports.practice`, `reports.exportPdf`), `tests/main/analytics/practice-report.test.ts`, `tests/main/access/other.test.ts`
  - Depends on: OD-3, P1.51
  - Acceptance: `forecast.get`, `reports.practice` and `reports.exportPdf` refuse a member of staff `forbidden` in a sentence and serve managers and partners as now; `tests/main/analytics/practice-report.test.ts` pins the refusal; the three fixtures and the second Forecast route in `tests/main/access/other.test.ts` carry `minRole: 'manager'`, so the scoping check fails if staff are served (the outsider and Sam Staff refused forbidden, a manager and a partner shown the client); `01_PRD.md` §2, §3.2 and GAP-05 and `05_Schema.md` §7.2 say Forecast, Reports and Security are for managers and partners, refused to staff in main.
  - Verify: `npm test -- tests/main/analytics tests/main/access tests/main/access-matrix.test.ts`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `fix/role-rules`
  - Commit: `fix(analytics): make the Forecast and Reports role rule one rule`
  - Note: forecast.get, reports.practice and reports.exportPdf refuse a member of staff in the main process (forbidden: 'Only a manager or a partner can see the Forecast.' / '... see the practice report.' / '... save the practice report as a PDF.'), as their routes do (OD-3 (a)), so with P1.51 GAP-05 is closed. tests/main/analytics/practice-report.test.ts pins the report's two refusals (and that the refused PDF records nothing), and the three scoping fixtures and the second Forecast route in tests/main/access/other.test.ts carry minRole 'manager' (the outsider and Sam refused forbidden, a manager and a partner shown the client); all five fail without the handler change. 01_PRD.md §2, §3.2, §4.13, GAP-05 and the gap register, 02_AppFlow.md §15.3 and 05_Schema.md §7.2 say so. Left: the assistant's forecast briefing (assistant.briefing with kind 'forecast', src/main/ipc/integrations.ts:293), shown only on the Forecast screen, still serves staff their own clients' forecast; it is not one of OD-3's channels, so it is left for the review after the build. Gates on 9ace709: typecheck, lint, npm test 1,952 of 1,952, electron-vite build and smoke (50 route visits) pass; the Verify run (analytics, access, access matrix) 243 of 243.

- [x] P1.52 Make the Import role rule one rule — 211404c
  - Why: GAP-08; R-18; D-07 (route `partner`, `routes.ts:127`; main lets a manager choose and preview, `src/main/import/service.ts:81,96`)
  - Files: OD-4 (a): `src/renderer/src/navigation/routes.ts`, `tests/renderer/router.test.ts`; OD-4 (b): `src/main/import/service.ts`, `tests/main/import/ipc.test.ts`
  - Depends on: OD-4, P1.51a
  - Acceptance: as P1.51 for Import.
  - Verify: `npm test -- tests/main/import tests/renderer/router.test.ts`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `fix/role-rules`
  - Commit: `fix(import): make the Import role rule one rule`
  - Note: Every import channel but import.status refuses a manager in the main process, as commit and undo did, before any dialog opens (forbidden: 'Only a partner can choose a workbook to import.' / '... preview an import.' / '... save the import report.' / '... load the workbook’s passwords.'), as the Import route and Settings → Import do (OD-4 (b)); import.status gives a manager no imports and can { preview: false, commit: false }, as it gives staff. tests/main/import/ipc.test.ts pins the refusals for a manager and a member of staff (no dialog opened, nothing audited, no report saved) and the four import fixtures in tests/main/access/other.test.ts carry minRole 'partner'; all five fail without the handler change. 01_PRD.md §2, §3.2, GAP-08, KL-18 and the gap register, GAP_ANALYSIS.md R-18 and D-07, 02_AppFlow.md §11.18, 05_Schema.md §1 and §7.2–7.3, the admin guide §1 and OD-19 in 07_Onboarding_Corrections.md say so. The references domain's loader keeps its manager floor (src/main/references/workbook.ts), reached only through Import. Split to P1.52a (plan rule 2): the contract's can.preview comment, the Import flow's empty-state words and the renderer test that feeds the screen a manager-shaped status. Gates on 211404c: typecheck, lint, npm test 1,953 of 1,953, electron-vite build and smoke (50 route visits) pass; the Verify run (import, access, access matrix, router) 276 of 276.

- [x] P1.52a Say Import is for partners in the contract and on the screen — d250349
  - Why: GAP-08, split from P1.52 (plan rule 2): since P1.52 the main process refuses a manager every import channel but `import.status`, which gives them `can: { preview: false, commit: false }`, yet `ImportStatus.can.preview`'s comment still says "managers and partners" (`src/shared/contracts/import.ts:199`), the Import flow's empty state for a person who can't preview still says "Partners and managers can read the workbook and check its report" (`src/renderer/src/screens/import/ImportFlow.tsx:48`), and the renderer test that "keeps a manager from importing" feeds the screen a status that can preview but not commit (`tests/renderer/import/screens.test.tsx:296`), which main no longer sends; four code files with P1.52's three
  - Files: `src/shared/contracts/import.ts`, `src/renderer/src/screens/import/ImportFlow.tsx`, `tests/renderer/import/screens.test.tsx`
  - Depends on: OD-4, P1.52
  - Acceptance: the contract's comment on `can.preview` says choosing a file and seeing the report is for partners (OD-4 (b)); the empty state says only a partner reads the workbook, checks its report and imports it; a renderer test pins those words, and that nothing can be chosen, for a status with `can: { preview: false, commit: false }`; the manager-shaped status leaves the screen tests, the not-the-workbook test keeping its checks on a status a partner gets.
  - Verify: `npm test -- tests/renderer/import`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `fix/role-rules`
  - Commit: `fix(import): say Import is for partners in the contract and on the screen`
  - Note: ImportStatus.can.preview's comment says choosing a file and seeing the report is for partners, the main process refusing everyone else (OD-4 (b)), and the Import flow's empty state for anyone but a partner says 'Only a partner can read the workbook, check its report and import it. Ask one if the practice’s records need bringing in.' instead of naming managers. tests/renderer/import/screens.test.tsx pins those words, no Choose button and no import.chooseFile call for a status with can { preview: false, commit: false } (it fails on the old words); the not-the-workbook test now runs on a partner's status, since main no longer sends one that previews without committing. 02_AppFlow.md §11.18 and 01_PRD.md GAP-08 say so. Gates on d250349: typecheck, lint, npm test 1,954 of 1,954, electron-vite build and smoke (50 route visits) pass; the Verify run (renderer import) 15 of 15.

- [x] P1.53 Make the licence and vault role rule one rule — 017fc7e
  - Why: GAP-02 (`ROLE_DESCRIPTIONS.partner`, `src/shared/contracts/auth.ts:474-475`, and `docs/ADMIN-GUIDE.md` §1, §4 say partner; code lets managers enter keys and use the vault)
  - Files: OD-5 (a): `src/shared/contracts/auth.ts`, `tests/main/licence/handlers.test.ts`, `docs/ADMIN-GUIDE.md`; OD-5 (b): `src/main/ipc/licence.ts`, `src/main/ipc/references.ts`, `tests/main/licence/handlers.test.ts`
  - Depends on: OD-5, P1.52
  - Acceptance: code, `ROLE_DESCRIPTIONS`, the admin guide and `01_PRD.md` §3.2 say the same; a test pins the rule.
  - Verify: `npm test -- tests/main/licence tests/main/references tests/shared/auth`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `fix/role-rules`
  - Commit: `fix(licence): make the licence and vault role rule one rule`
  - Note: ROLE_DESCRIPTIONS now gives a manager 'enters licence keys and uses the vault' and a partner 'setting up the vault' (no longer the vault and the licence as theirs alone), as the main process already rules (OD-5 (a), code as is); the admin guide §1, §4 and §5, 01_PRD.md §3.2, GAP-02, §4.10 and the gap register, and 02_AppFlow.md §1 say the same. tests/main/licence/handlers.test.ts pins the rule: choosing the trial, pasting from the clipboard, checking and entering a key refuse staff and serve a manager and a partner, and the role words agree (the words half fails without the change); tests/main/references/vault.test.ts already pins the vault's split. Gates on 017fc7e: typecheck, lint, npm test 1,955 of 1,955, electron-vite build and smoke (50 route visits) pass; the Verify run (licence, references, shared auth) 164 of 164.

- [x] P1.54 Align the read-only flags with the licence policy (comms, integrations, work) — c9dac69
  - Why: GAP-11 (policy says settings stay open; email, Companies House, assistant and billing numbering settings are refused)
  - Files: OD-6 (a): `src/shared/contracts/comms.ts`, `src/shared/contracts/integrations.ts`, `src/shared/contracts/work.ts` (`allowWhenReadOnly` on the settings channels); OD-6 (b): `src/shared/contracts/licence.ts` (header), `tools/licence-generator/README.md`, `docs/ADMIN-GUIDE.md` §5
  - Depends on: OD-6, P1.53
  - Acceptance: (a) each named settings write succeeds while read-only and every other write in those files is still refused, pinned by the list test in P1.55; (b) the policy text lists exactly what stays open.
  - Verify: `npm test -- tests/main/registry.test.ts tests/main/licence tests/contract.test.ts`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `fix/read-only-policy`
  - Commit: `fix(licence): keep the settings the policy names open while read-only`
  - Note: OD-6 (b): the licence.ts header, the licence generator README and the admin guide section 5 list exactly what stays open while read-only and name the refused settings; gate.ts points to the header, and 01_PRD.md and DOMAINS.md record it (no flag changes). Gates on c9dac69: typecheck, lint, npm test 1,955 of 1,955, electron-vite build pass; no smoke (nothing on screen changed). docs/legal/EULA.md section 2.4 still says settings keep working: a legal draft left for the solicitor's review (GAP-01).

- [x] P1.55 Align the read-only flags with the licence policy (references) and pin the list — 128b93a
  - Why: GAP-11 (practice identifiers and vault set-up)
  - Files: OD-6 (a): `src/shared/contracts/references.ts`, `tests/main/licence/handlers.test.ts`; OD-6 (b): `tests/main/licence/handlers.test.ts` only
  - Depends on: P1.54
  - Acceptance: a test lists every channel with `allowWhenReadOnly` and compares it with the policy list in `01_PRD.md` §6.3.
  - Verify: `npm test -- tests/main/licence tests/main/references`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `fix/read-only-policy`
  - Commit: `fix(references): align read-only flags with the policy and pin the list`
  - Note: OD-6 (b), no flag changes: tests/main/licence/handlers.test.ts pins the 57 channels flagged allowWhenReadOnly by the rows of 01_PRD.md §6.3 and reads that table beside them (each row's named channels and area.* families equal the pinned row, nothing named refused is flagged, every name is a write channel), and through the real gate after the trial only the pinned writes get past; §6.3 now names every row's channels in code and says how the test reads it. Gates on 128b93a: typecheck, lint, npm test 1,959 of 1,959, electron-vite build pass; the Verify run (licence, references) 131 of 131; no smoke (nothing on screen changed).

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

- [x] P2.6 Time out outbound email calls — f214d16
  - Why: GAP-TRD-14 (no timeout on Microsoft token, Graph and Resend calls)
  - Files: `src/main/email/microsoft.ts`, `src/main/email/transports.ts`, `tests/main/comms/email.test.ts`
  - Depends on: Phase 1 complete
  - Acceptance: each `net.fetch` carries a 30 s `AbortSignal` (`04_TRD.md` §14); a timed-out call becomes a plain `unavailable` message.
  - Verify: `npm test -- tests/main/comms`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `fix/egress-timeouts`
  - Commit: `fix(comms): time out Microsoft and Resend calls after 30 seconds`
  - Note: Every Microsoft token, Graph and Resend call now goes through callWithTimeout, which aborts it with an AbortSignal after 30 s (the reply's body included; an accepted Graph send never waits for its body), and a timed-out or unreachable call becomes a plain sentence: unavailable for the sign-in and the test email, not sent for a client's email; 04_TRD.md §10.1 and §10.5 record it and close GAP-TRD-14. Gates on f214d16: typecheck, lint, npm test 1,800 of 1,800 (tests/main/comms 35 of 35), electron-vite build pass; no screen changed, so no smoke.

- [x] P2.7 Keep one register of outbound destinations, with a test — 75a301b
  - Why: GAP-TRD-13 (no single egress register or test)
  - Files: `src/main/app/egress.ts` (new), `tests/main/egress.test.ts` (new)
  - Depends on: P2.6
  - Acceptance: the register lists every destination in `04_TRD.md` §10.1; the test searches `src/main` for `net.fetch`, `https.request`, `fetch(` and host literals and fails on any not in the register.
  - Verify: `npm test -- tests/main/egress.test.ts`, `npm run typecheck`, `npm run lint`
  - Branch: `fix/egress-timeouts`
  - Commit: `test(app): keep one register of outbound destinations`
  - Note: src/main/app/egress.ts lists every destination of 04_TRD.md §10.1 (schemes, hosts, ports, modules; egressFor(url) for clients), and tests/main/egress.test.ts keeps it in step with §10.1 and fails on a network call or a URL or host in src/main or src/shared that it doesn't list for that module, scheme and port; §10.1 gains the browser-link row and the redirect as http://localhost. Gates on 75a301b: typecheck, lint, npm test 1,811 of 1,811 (tests/main/egress.test.ts 11 of 11), electron-vite build pass; no screen changed, so no smoke. The clients don't read the register at run time yet, and the proxy rule is P2.8.

- [x] P2.8 Make proxy handling one rule — 707c646
  - Why: GAP-TRD-13 (Companies House over Node `https` and SMTP ignore the OS proxy; Graph and Resend over `net.fetch` follow it)
  - Files: `src/main/integrations/companies-house/http.ts`, `src/main/integrations/companies-house/client.ts` (its default GET), `tests/main/integrations/client.test.ts`. The rule needed five code files, so SMTP (`src/main/email/transports.ts`, with its test) went to P2.8a and the Companies House stream to P2.8b
  - Depends on: OD-16, P2.7
  - Acceptance: every destination follows the OD-16 rule: Companies House's REST calls here, through Chromium's network stack (`net.fetch`); SMTP in P2.8a; the stream in P2.8b; `04_TRD.md` §10.6 records the rule.
  - Verify: `npm test -- tests/main/integrations tests/main/comms`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `fix/egress-timeouts`
  - Commit: `fix(integrations): apply one proxy rule to every outbound call`
  - Note: Companies House's REST client now makes its GETs with Electron's net.fetch (http.ts netHttpGet, the client's default), so the PC's proxy settings apply as they do for Microsoft 365 and Resend; each call is given up after 15 s with its body, keeps nothing in the HTTP cache and follows no redirect, and 04_TRD.md §10.6 records the OD-16 rule for every destination. Gates on 707c646: typecheck, lint, npm test 1,815 of 1,815 (tests/main/integrations/client.test.ts 11 of 11), electron-vite build pass; no screen changed, so no smoke. SMTP (P2.8a) and the Companies House stream (P2.8b) were split off, since the rule needed five code files.

- [x] P2.8a Send SMTP through the OS proxy — abf6d0f
  - Why: GAP-TRD-13 (nodemailer connects straight to the mail server, round the OS proxy); OD-16; split from P2.8
  - Files: `src/main/email/transports.ts`, `tests/main/comms/email.test.ts`, `tests/main/egress.test.ts`
  - Depends on: OD-16, P2.8
  - Acceptance: before connecting, `sendBySmtp` asks Chromium which proxy the PC's settings give for the mail server (`session.defaultSession.resolveProxy`, the answer `net.fetch` would use) and takes its entries in order: `DIRECT` connects directly; `PROXY` and `HTTPS` open an HTTP `CONNECT` tunnel to the server (15 s), the next entry tried only when a proxy can't be reached; a SOCKS entry is passed over as one that can't be used; a tunnel the proxy refuses, or no entry left, means not sent, with a plain sentence, never a direct connection the settings don't list; STARTTLS and implicit TLS still run end to end with the mail server through the tunnel; the egress test reads a URL handed to `resolveProxy` as a question to Chromium, not a destination; the tests use a local stand-in proxy and mail server, no network; `04_TRD.md` §10.1 and §10.6 say so.
  - Verify: `npm test -- tests/main/comms tests/main/egress.test.ts`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `fix/egress-timeouts`
  - Commit: `fix(comms): send SMTP through the PC's proxy`
  - Note: sendBySmtp now asks Electron's default session for the PC's proxy (resolveProxy) and follows its entries in order: DIRECT direct, PROXY or HTTPS through an HTTP CONNECT tunnel with STARTTLS or TLS end to end, the next entry only when a proxy can't be reached, SOCKS passed over; a refused tunnel, no entry left or unreadable settings mean not sent in plain words, never a direct connection the settings don't list, and the egress test reads a URL handed to resolveProxy as a question, not a destination. Gates on abf6d0f: typecheck, lint, npm test 1,820 of 1,820 (tests/main/comms/email.test.ts 21 of 21, tests/main/egress.test.ts 11 of 11), electron-vite build pass; no screen changed, so no smoke. The tunnel's 15 s limit isn't driven by a test (it would take 15 s of real time).

- [x] P2.8b Read the Companies House stream through Chromium's network stack — b526b8d
  - Why: GAP-TRD-13 (the stream connects with Node `https`, round the OS proxy); OD-16; split from P2.8
  - Files: `src/main/integrations/companies-house/stream.ts`, `tests/main/integrations/stream.test.ts` (new)
  - Depends on: OD-16, P2.8
  - Acceptance: the default `Connect` opens each stream with `net.fetch` (`cache: 'no-store'`, no redirect followed) and reads the body as it arrives, whole lines to `onLine` and the status to `onStatus`; two minutes with no data (`SILENT_MS`) gives it up as now, and `close()` aborts it with no callback after; `stream.ts` imports neither Node's `http` nor `https`; the test plays Electron's `net.fetch` with a body that arrives in pieces, no network; `04_TRD.md` §10.1 and §10.6 say so, and GAP-TRD-13 closes with it once P2.8a is in.
  - Verify: `npm test -- tests/main/integrations`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `fix/egress-timeouts`
  - Commit: `fix(integrations): read the Companies House stream through the PC's proxy`
  - Note: The Companies House stream's default connection (fetchConnect, netConnect) now opens each stream with Electron's net.fetch, so the PC's proxy settings apply, reading the body as it arrives into whole lines, with no HTTP cache, no redirect followed, the two-minute silence limit kept and nothing heard after close(); 04_TRD.md closes GAP-TRD-13, every outbound call now following the one OD-16 rule. Gates on b526b8d: typecheck, lint, npm test 1,826 of 1,826 (tests/main/integrations 77 of 77, the new stream.test.ts 6 of 6), electron-vite build pass; no screen changed, so no smoke.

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

- [x] P2.13 Give the database the work lists' search rule as a SQL function — 75c36c8
  - Why: R-05, D-09 (search is `words()` then "every query word is a substring", `src/main/records/work/common.ts:72-79`, repeated in `deadlines.ts:290-296`)
  - Files: `src/main/db/connection.ts` (register a deterministic function, proposed `aeterna_words(text)`, with `db.function`), `src/main/db/sql.ts` (proposed `wordsMatchSql(expr, query)`), `tests/main/connection.test.ts`
  - Depends on: Phase 1 complete
  - Acceptance: `aeterna_words(x)` equals `words(x)` for a table of cases (accents, punctuation, empty, `NULL`); `wordsMatchSql` builds one `instr(aeterna_words(…), ?) > 0` per query word joined with `AND`, so SQL and JS agree exactly.
  - Verify: `npm test -- tests/main/connection.test.ts`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `refactor/lists-in-sql`
  - Commit: `refactor(db): give SQL the same word search the lists use`
  - Note: Every app connection now has aeterna_words(…), the lists' word search, registered deterministic and direct-only in connection.ts (registerSqlFunctions); sql.ts gains searchWords() and wordsMatchSql(), one instr(aeterna_words(…), ?) > 0 per query word joined with AND; the tests hold it equal to words() and matches(), and 05_Schema §2.1 and 04_TRD record it. Gates on 75c36c8: typecheck, lint, npm test 1,832 of 1,832 and electron-vite build pass (no screen changed, so no smoke). work/common.ts keeps its own words() until P2.14 onwards use wordsMatchSql, since a fourth code file was out of scope.

- [x] P2.14 Search, count and page work-in-progress in SQL — f3bb4d0
  - Why: R-05 (`src/main/records/work/wip.ts:120-121`: `LIMIT 20000` then JS filter and slice)
  - Files: `src/main/records/work/wip.ts`, `tests/main/work/wip.test.ts`, `src/shared/contracts/work.ts` (`WipListQuery` gains `offset`, so page 2 can be asked for)
  - Depends on: P2.13
  - Acceptance: filtering, search, totals (`count(*)` and sums) and `LIMIT`/`OFFSET` in SQL; labels searched in JS today (service label) are produced in SQL (`CASE` or a join); with 20,050 matching rows the total is 20,050 and page 2 is correct; existing tests unchanged; no `LIMIT 20000` in the file.
  - Verify: `npm test -- tests/main/work`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `refactor/lists-in-sql`
  - Commit: `refactor(work): search and page work in progress in SQL`
  - Note: listWip filters, searches (wordsMatchSql over description, client name and code, service label, person and invoice number; the service label a CASE over SERVICE_KINDS), counts (count(*)) and pages (LIMIT ? OFFSET ?) in SQL, with offset added to WipListQuery; tests hold the SQL search equal to the old JavaScript filter and show 20,050 matches totalling 20,050 with page 2 correct. Gates on f3bb4d0: typecheck, lint, npm test 1,834 of 1,834 and electron-vite build pass (no screen changed, so no smoke). A service key from outside SERVICE_KINDS whose first letter capitalises to two letters (such as ß) is searched as the key, not its capitalised label; only a direct call can store one.

- [x] P2.15 Search, count and page tasks in SQL — 37bb7b0
  - Why: R-05 (`tasks.ts:226-227`)
  - Files: `src/main/records/work/tasks.ts`, `tests/main/work/tasks.test.ts`, `src/shared/contracts/work.ts` (`TaskListQuery` gains `offset`, as `WipListQuery` did in P2.14)
  - Depends on: P2.14
  - Acceptance: as P2.14, including the assignee filter (`matchesAssignee`, `tasks.ts:152`) and facets as `GROUP BY` queries.
  - Verify: `npm test -- tests/main/work`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `refactor/lists-in-sql`
  - Commit: `refactor(work): search and page tasks in SQL`
  - Note: listTasks filters (view, client, priority, assignee), searches (wordsMatchSql over title, notes, client name and code and the deadline's name, a CASE over DEADLINE_KINDS), sorts, counts (count(*)) and pages (LIMIT ? OFFSET ?) in SQL, with the chips' counts as GROUP BY queries and offset added to TaskListQuery; openTasks and clientTasks share the SQL open order and assignee filter, so sortOpen and matchesAssignee are gone, and tests hold the SQL list, total and facets equal to the old JavaScript and show 20,050 matches totalling 20,050 with page 2 correct. Gates on 37bb7b0: typecheck, lint, npm test 1,836 of 1,836 and electron-vite build pass (no screen changed, so no smoke). The TaskFacets comment now says what the code always did: the group counts follow the assignee filter.

- [x] P2.16 Search, count and page invoices in SQL — 9699b8b
  - Why: R-05 (`invoices.ts:268-271`)
  - Files: `src/main/records/work/invoices.ts`, `tests/main/work/invoices.test.ts`, `src/shared/contracts/work.ts` (`InvoiceListQuery` gains `offset`, as `TaskListQuery` did in P2.15)
  - Depends on: P2.15
  - Acceptance: as P2.14.
  - Verify: `npm test -- tests/main/work`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `refactor/lists-in-sql`
  - Commit: `refactor(work): search and page invoices in SQL`
  - Note: listInvoices filters (kind, client, dates), searches (wordsMatchSql over the number or 'draft', client name and code, reference and the credited invoice's number), works out each invoice's standing (invoiceStanding() as a CASE, fed receivables.ts's owed figures as JSON through a materialised json_each table in a correlated subquery), counts (one GROUP BY for the chips) and pages (LIMIT ? OFFSET ?) in SQL, with offset added to InvoiceListQuery; tests hold the SQL list, total and counts equal to the old JavaScript and show 20,050 matches totalling 20,050 with page 2 correct. Gates on 9699b8b: typecheck, lint, npm test 1,838 of 1,838 and electron-vite build pass (no screen changed, so no smoke). invoiceOwed still reads every invoice and receipt in the person's scope to work out what is owed, as before; only the list's rows are paged.

- [x] P2.17 Search, count and page receipts in SQL — d8e50ab
  - Why: R-05 (`receipts.ts:101-102`)
  - Files: `src/main/records/work/receipts.ts`, `tests/main/work/invoices.test.ts` (holds the `receipts.list` tests), `src/shared/contracts/work.ts` (`ReceiptListQuery` gains `offset`, as `InvoiceListQuery` did in P2.16)
  - Depends on: P2.16
  - Acceptance: as P2.14.
  - Verify: `npm test -- tests/main/work`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `refactor/lists-in-sql`
  - Commit: `refactor(work): search and page receipts in SQL`
  - Note: listReceipts filters (client, invoice, dates), searches (wordsMatchSql over the client's name and code, the reference, the invoice's number and the notes), counts and adds up (one count(*) and sum() over every match) and pages (LIMIT ? OFFSET ?) in SQL, with offset added to ReceiptListQuery (the third code file, as P2.14 to P2.16 did); tests hold the SQL list, total and totalPence equal to the old JavaScript and show 20,050 matches totalling 20,050 with the right sum and page 2 correct. Gates on d8e50ab: typecheck, lint, npm test 1,840 of 1,840 and electron-vite build pass (no screen changed, so no smoke). The Receipts tab still asks for the first page only; nothing on screen asks for a later page yet.

- [x] P2.18 Search, count and page done deadlines in SQL — ce82b5d
  - Why: R-05 (`deadlines.ts:355`, done view capped at 20,000)
  - Files: `src/main/records/compliance/deadlines.ts`, `tests/main/compliance/deadlines.test.ts`, `src/shared/contracts/compliance.ts` (`DeadlineListQuery` gains `offset`, as `ReceiptListQuery` did in P2.17)
  - Depends on: P2.17
  - Acceptance: as P2.14 for `view: 'done'`, with trading names and kind labels searchable in SQL.
  - Verify: `npm test -- tests/main/compliance`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `refactor/lists-in-sql`
  - Commit: `refactor(compliance): search and page done deadlines in SQL`
  - Note: listDeadlines' done view filters (kind, person), searches (wordsMatchSql over the client's name, trading name and code, the deadline's name and short name as CASEs over DEADLINE_KINDS, its period as deadlinePeriod() words it, made in SQL, and the reference), counts (one GROUP BY by kind and person for the chips and total) and pages (LIMIT ? OFFSET ?) in SQL, with offset added to DeadlineListQuery (the third code file, as P2.14 to P2.17 did); tests hold the SQL rows, total and chips equal to the old JavaScript and show 20,050 matches totalling 20,050 with page 2 correct. Gates on ce82b5d: typecheck, lint, npm test 1,843 of 1,843 and electron-vite build pass (no screen changed, so no smoke). The open view and the due-window counts are still worked out in JavaScript from every open deadline (P2.19); it slices with the new offset meanwhile.

- [x] P2.19 Search, count and page open deadlines in SQL — 64cc65b
  - Why: R-05; correction above (`deadlines.ts:337-338` loads every open deadline)
  - Files: `src/main/records/compliance/deadlines.ts`, `tests/main/compliance/deadlines.test.ts`
  - Depends on: P2.18
  - Acceptance: due-window facets computed with `date()` arithmetic against today in Europe/London (`todayInLondon(now)`, passed as a parameter) in SQL; results identical to the JS version for every existing test; no unbounded load of open rows.
  - Verify: `npm test -- tests/main/compliance tests/shared/compliance`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `refactor/lists-in-sql`
  - Commit: `refactor(compliance): search and page open deadlines in SQL`
  - Note: listDeadlines' open view filters (current clients, scope, kind, person), searches (wordsMatchSql over the same columns as the done view), counts (one GROUP BY by kind and person for the chips and total) and pages (LIMIT ? OFFSET ?, soonest first) in SQL through the done view's pageOf(), and every due window, and the window chips both views show, is a date() condition against todayInLondon(now) passed as a parameter (due_date <= date(today, '+N days')); tests hold the SQL rows, total, due counts and chips equal to the old JavaScript for a table of windows, searches, filters and roles, work the windows out across midnight and the end of BST, show 20,050 matches totalling 20,050 with page 2 correct, and check only a page of rows is read. Gates on 64cc65b: typecheck, lint, npm test 1,846 of 1,846 and electron-vite build pass (no screen changed, so no smoke). openDeadlines() and deadlineSummary() still read every open deadline, by design, for Home, notifications, the forecast and reports.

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

- [ ] P3.34a Give About's, Risk's and Home's focus rings their gap
  - Why: the alignment review (pass 40); GAP-UI-16 (P3.94s records it). These controls drop the outline and draw a flush `ring-2` with no gap, where `03_UI_Spec.md` §7.2 (:850) and §8.1 (:938) give every focusable element a 2 px ring with a 2 px gap, excepting only fields, tick boxes and table rows: About's guide and notice rows (`src/renderer/src/screens/about/AboutScreen.tsx:157`, `:324`), Risk's row toggle and client name (`src/renderer/src/screens/risk/RiskScreen.tsx:49`, `:63`) and Home's priority rows (`src/renderer/src/screens/home/HomeScreen.tsx:134`)
  - Files: `src/renderer/src/screens/about/AboutScreen.tsx`, `src/renderer/src/screens/risk/RiskScreen.tsx`, `src/renderer/src/screens/home/HomeScreen.tsx`
  - Depends on: P3.34
  - Acceptance: each shows the app's focus outline (2 px, 2 px out; `src/renderer/src/styles/index.css:214-217`) or an equal ring with a 2 px gap, whole inside its card or list; no `ring-2` without a gap is left in these files; the renderer tests pass as they are.
  - Verify: `npm test -- tests/renderer`; `npm run smoke`, and enlarged screenshots of each control focused, taken with a script that drives the built app from outside the repository (rule 2)
  - Branch: `fix/a11y-components`
  - Commit: `fix(design): give About's, Risk's and Home's focus rings their gap`

- [ ] P3.34b Give the figures toggle's, Reports' and the import report's focus rings their gap
  - Why: the alignment review (pass 40); GAP-UI-16, as P3.34a: the figures toggle of the chart kit (`src/renderer/src/components/charts/Charts.tsx`, where P3.47 moves it; `screens/forecast/charts/Charts.tsx:208` today), Reports' owed-by-client names (`src/renderer/src/screens/reports/ReportsScreen.tsx:171`) and the import report's section toggles (`src/renderer/src/screens/import/kit.tsx:72`)
  - Files: `src/renderer/src/components/charts/Charts.tsx`, `src/renderer/src/screens/reports/ReportsScreen.tsx`, `src/renderer/src/screens/import/kit.tsx`
  - Depends on: P3.34a, P3.47
  - Acceptance: as P3.34a, for these three files.
  - Verify: `npm test -- tests/renderer`; `npm run smoke`, and enlarged screenshots as P3.34a
  - Branch: `fix/a11y-components`
  - Commit: `fix(design): give the figures toggle's, Reports' and the import report's focus rings their gap`

- [ ] P3.34c Give the audit log's, the data explorer's and the Calendar's focus rings their gap
  - Why: the alignment review (pass 40); GAP-UI-16, as P3.34a: the audit log's row toggles (`src/renderer/src/screens/security/AuditLogTab.tsx:93`, `:121`), the data explorer's links and toggles (`src/renderer/src/screens/data/DataExplorer.tsx:31`, `:156`, `:202`) and the Calendar's day cells (`src/renderer/src/screens/calendar/CalendarScreen.tsx:187`)
  - Files: `src/renderer/src/screens/security/AuditLogTab.tsx`, `src/renderer/src/screens/data/DataExplorer.tsx`, `src/renderer/src/screens/calendar/CalendarScreen.tsx`
  - Depends on: P3.34b
  - Acceptance: as P3.34a, for these three files; after P3.34a to P3.34c, `grep -rn 'focus-visible:ring-2' src/renderer/src --include=*.tsx` finds no ring without a gap.
  - Verify: `npm test -- tests/renderer`; `npm run smoke`, and enlarged screenshots as P3.34a
  - Branch: `fix/a11y-components`
  - Commit: `fix(design): give the audit log's, the data explorer's and the Calendar's focus rings their gap`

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

- [ ] P3.37a Draw the figure tables' rules at the strength OD-61 sets
  - Why: the alignment review (pass 40), from pass 39's list; GAP-UI-17 (P3.94s records it). The chart kit's figures table (`src/renderer/src/components/charts/Charts.tsx`, where P3.47 moves it; `screens/forecast/charts/Charts.tsx:233` today), Forecast's table by person (`src/renderer/src/screens/forecast/ForecastScreen.tsx:180`) and Reports' heading and top-owing rules (`src/renderer/src/screens/reports/ReportsScreen.tsx:23`, `:169`) draw at `border-line/60`, 6 to 7.5 times the hairline token, beside `.hairline` rules elsewhere.
  - Files: `src/renderer/src/components/charts/Charts.tsx`, `src/renderer/src/screens/forecast/ForecastScreen.tsx`, `src/renderer/src/screens/reports/ReportsScreen.tsx`
  - Depends on: P3.37, P3.47, OD-61
  - Acceptance: each rule draws at the hairline, as OD-61 decided, a table's header and totals rules included (`.hairline`, or the token through `[color:var(--hairline)]`), in Day, Night and Reduce transparency; no `line/40` to `line/60` is left in these files.
  - Verify: `npm test -- tests/renderer`; `npm run smoke` and a look at day-forecast.png, night-forecast.png, day-reports.png and night-reports.png
  - Branch: `fix/rule-strengths`, from the integration branch
  - Commit: `fix(design): draw the figure tables' rules at the agreed strength`

- [ ] P3.37b Draw Risk's, the audit log's and the import list's dividers at the strength OD-61 sets
  - Why: the alignment review (pass 40); GAP-UI-17, as P3.37a: Risk's client rows (`src/renderer/src/screens/risk/RiskScreen.tsx:249`, `:258`, `divide-line/60`, beside the `.hairline` rule P3.94h gave a client's reasons), the audit log's changed fields, column header, entries and footer (`src/renderer/src/screens/security/AuditLogTab.tsx:157`, `:308`, `:314`, `:319`; the footer beside `GlassCard`'s `.hairline` footer) and the list of imports (`src/renderer/src/screens/import/kit.tsx:226`)
  - Files: `src/renderer/src/screens/risk/RiskScreen.tsx`, `src/renderer/src/screens/security/AuditLogTab.tsx`, `src/renderer/src/screens/import/kit.tsx`
  - Depends on: P3.37a
  - Acceptance: as P3.37a, for these three files.
  - Verify: `npm test -- tests/renderer`; `npm run smoke` and a look at day-risk.png, night-risk.png and the Security and Import screenshots
  - Branch: `fix/rule-strengths`
  - Commit: `fix(design): draw Risk's, the audit log's and the import list's dividers at the agreed strength`

- [ ] P3.37c Draw Communications' dividers at the strength OD-61 sets
  - Why: the alignment review (pass 40); GAP-UI-17, as P3.37a: the *To follow up* list and the compose dialog's suggestions are divided at `divide-line/40` (`src/renderer/src/screens/comms/CommunicationsScreen.tsx:112`, `src/renderer/src/screens/comms/ComposeDialog.tsx:248`), where the app's other divided lists use `divide-line/10`
  - Files: `src/renderer/src/screens/comms/CommunicationsScreen.tsx`, `src/renderer/src/screens/comms/ComposeDialog.tsx`
  - Depends on: P3.37b
  - Acceptance: as P3.37a, for these two files; after P3.37a to P3.37c, `grep -noE '(border|divide)(-[trblxy])?-line(-strong)?/([4-9][0-9])' src/renderer/src/components/charts/Charts.tsx src/renderer/src/screens/forecast/ForecastScreen.tsx src/renderer/src/screens/reports/ReportsScreen.tsx src/renderer/src/screens/risk/RiskScreen.tsx src/renderer/src/screens/security/AuditLogTab.tsx src/renderer/src/screens/import/kit.tsx src/renderer/src/screens/comms/CommunicationsScreen.tsx src/renderer/src/screens/comms/ComposeDialog.tsx`, over P3.37a to P3.37c's files, prints nothing (the Calendar day cell's `hover:border-line/50`, `src/renderer/src/screens/calendar/CalendarScreen.tsx:188`, is a control border, which OD-61 leaves).
  - Verify: `npm test -- tests/renderer`; `npm run smoke` and a look at day-communications.png and night-communications.png
  - Branch: `fix/rule-strengths`
  - Commit: `fix(design): draw Communications' dividers at the agreed strength`

- [ ] P3.37d Divide the clients' and Companies House lists at the hairline
  - Why: the alignment review (pass 40); OD-61 (decided: every rule and divider at the hairline). These lists divide their items at `divide-line/10`, near the token in Day (10 % against 8 %) and equal to it in Night, but fixed: under Reduce transparency, where every hairline takes the strong border (16 to 20 %), they stay at 10 %, fainter than the lines around them in the mode meant to make edges clearer: the client file's overview and registers (`src/renderer/src/screens/clients/tabs/OverviewTab.tsx:188`, `src/renderer/src/screens/clients/tabs/RegistersTab.tsx:114`, `:381`) and the Companies House kit (`src/renderer/src/screens/companies-house/kit.tsx:58`)
  - Files: `src/renderer/src/screens/clients/tabs/OverviewTab.tsx`, `src/renderer/src/screens/clients/tabs/RegistersTab.tsx`, `src/renderer/src/screens/companies-house/kit.tsx`
  - Depends on: P3.37c, P3.94n, OD-61
  - Acceptance: each divider of these lists draws at `--hairline`: the list takes `.hairline` (which P3.94n makes rule a list's items) or `divide-[color:var(--hairline)]` (P3.94j), in place of `divide-line/10`; in Day the dividers go from 10 % to the token's 8 %, in Night they are unchanged, and under Reduce transparency they rise with every other hairline; the lists are otherwise unchanged.
  - Verify: `npm test -- tests/renderer`; `npm run smoke` and a look at the screenshots of the screens named (the client file's tabs)
  - Branch: `fix/rule-strengths`
  - Commit: `fix(design): divide the clients' and Companies House lists at the hairline`

- [ ] P3.37e Divide the Companies House update, onboarding gaps and setup lists at the hairline
  - Why: the alignment review (pass 40); OD-61 (decided: every rule and divider at the hairline). These lists divide their items at `divide-line/10`, near the token in Day (10 % against 8 %) and equal to it in Night, but fixed: under Reduce transparency, where every hairline takes the strong border (16 to 20 %), they stay at 10 %, fainter than the lines around them in the mode meant to make edges clearer: the Companies House update dialog (`src/renderer/src/screens/companies-house/UpdateFromCompaniesHouseDialog.tsx:84`), the onboarding gaps (`src/renderer/src/screens/compliance/OnboardingGapsScreen.tsx:194`) and the setup's last step (`src/renderer/src/screens/setup/DoneStep.tsx:48`)
  - Files: `src/renderer/src/screens/companies-house/UpdateFromCompaniesHouseDialog.tsx`, `src/renderer/src/screens/compliance/OnboardingGapsScreen.tsx`, `src/renderer/src/screens/setup/DoneStep.tsx`
  - Depends on: P3.37d
  - Acceptance: as P3.37d, for these three files.
  - Verify: `npm test -- tests/renderer`; `npm run smoke` and a look at the screenshots of the screens named (the onboarding gaps; setup-done.png)
  - Branch: `fix/rule-strengths`
  - Commit: `fix(design): divide the Companies House update, onboarding gaps and setup lists at the hairline`

- [ ] P3.37f Divide the Settings lists at the hairline
  - Why: the alignment review (pass 40); OD-61 (decided: every rule and divider at the hairline). These lists divide their items at `divide-line/10`, near the token in Day (10 % against 8 %) and equal to it in Night, but fixed: under Reduce transparency, where every hairline takes the strong border (16 to 20 %), they stay at 10 %, fainter than the lines around them in the mode meant to make edges clearer: Settings → Account, Appearance and People (`src/renderer/src/screens/settings/AccountSection.tsx:184`, `src/renderer/src/screens/settings/AppearanceSection.tsx:72`, `src/renderer/src/screens/settings/PeopleSection.tsx:159`)
  - Files: `src/renderer/src/screens/settings/AccountSection.tsx`, `src/renderer/src/screens/settings/AppearanceSection.tsx`, `src/renderer/src/screens/settings/PeopleSection.tsx`
  - Depends on: P3.37e
  - Acceptance: as P3.37d, for these three files.
  - Verify: `npm test -- tests/renderer`; `npm run smoke` and a look at the screenshots of the screens named (the Settings sections)
  - Branch: `fix/rule-strengths`
  - Commit: `fix(design): divide the Settings lists at the hairline`

- [ ] P3.37g Divide the invoice, work-in-progress and design gallery lists at the hairline
  - Why: the alignment review (pass 40); OD-61 (decided: every rule and divider at the hairline). These lists divide their items at `divide-line/10`, near the token in Day (10 % against 8 %) and equal to it in Night, but fixed: under Reduce transparency, where every hairline takes the strong border (16 to 20 %), they stay at 10 %, fainter than the lines around them in the mode meant to make edges clearer: the invoice dialog (`src/renderer/src/screens/work/InvoiceDialog.tsx:245`, `:266`), work in progress (`src/renderer/src/screens/work/WipScreen.tsx:212`) and the design gallery, which shows the components as the app draws them (`src/renderer/src/screens/system/DesignGallery.tsx:155`, `:200`, `:327`, `:363`, `:484`, `:658`)
  - Files: `src/renderer/src/screens/work/InvoiceDialog.tsx`, `src/renderer/src/screens/work/WipScreen.tsx`, `src/renderer/src/screens/system/DesignGallery.tsx`
  - Depends on: P3.37f
  - Acceptance: as P3.37d, for these three files; after P3.37d to P3.37g, `grep -rn 'divide-line/' src/renderer/src --include=*.tsx` prints nothing.
  - Verify: `npm test -- tests/renderer`; `npm run smoke` and a look at the screenshots of the screens named (work in progress; the design gallery)
  - Branch: `fix/rule-strengths`
  - Commit: `fix(design): divide the invoice, work-in-progress and design gallery lists at the hairline`

- [ ] P3.37h Draw the Assistant's rules and two separators at the hairline
  - Why: the alignment review (pass 40); OD-61 (decided: every rule and divider at the hairline). The Assistant's rules above its form and above another person's conversation (`src/renderer/src/screens/assistant/AssistantScreen.tsx:204`, `:249`) are `border-line/10`, and the thin separators in the title bar and the clients list's bulk bar are 1 px fills at `bg-line/25` and `bg-line/20` (`src/renderer/src/components/layout/TitleBar.tsx:31`, `src/renderer/src/screens/clients/ClientsScreen.tsx:424`), rules drawn as fills rather than the fills OD-61 leaves; none follows Reduce transparency
  - Files: `src/renderer/src/screens/assistant/AssistantScreen.tsx`, `src/renderer/src/components/layout/TitleBar.tsx`, `src/renderer/src/screens/clients/ClientsScreen.tsx`
  - Depends on: P3.37g
  - Acceptance: the two rules take `.hairline`, and the two separators `bg-[color:var(--hairline)]`, so each draws at the token in every mode; after P3.37a to P3.37h the only `line` opacities left in `src/renderer/src` are box and control borders (the deadline dialog's inset box, the clients bulk bar's outline, the recovery sheet's preview, the trial banner, the neutral tone's border on badges, banners and tiles (`src/renderer/src/components/ui/tones.ts:15`), the tab hover underline, `Kbd`, `Avatar`, the Calendar's day cells and the setup wizard's step markers), which OD-61 leaves as they are.
  - Verify: `npm test -- tests/renderer`; `npm run smoke` and a look at day-assistant.png, night-assistant.png and the clients screenshots
  - Branch: `fix/rule-strengths`
  - Commit: `fix(design): draw the Assistant's rules and two separators at the hairline`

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
  - Why: R-06 (`screens/activity/TodayTab.tsx`: 322 lines since P3.94w, 312 at `8a01ebf`; 6 queries, 2 mutations, 5 events, and hand-written invalidation at lines 58-60, D-06)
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
  - Why: R-06 (298 lines since P3.94i; 296 at `8a01ebf`, the count §3H was ordered by; 3 q, 2 m, 0 e, 0 c)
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
  - Why: R-06 (178 lines since P3.94i; 176 at `8a01ebf`, the count §3H was ordered by; 1 q, 0 m, 4 e, 0 c)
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
  - Why: R-06 (294 lines since P3.94v; 292 at `8a01ebf`, the count §3H was ordered by; 4 q, 0 m, 0 e, 0 c)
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
  - Why: R-06 (212 lines since P3.94a; 194 at `8a01ebf`, the count §3H was ordered by, so it stays after P3.93; 0 q, 0 m, 0 e, 4 c). Since P3.94a it also works out how many of the workbook's clients aren't linked yet (`ImportFlow.tsx:113-114`), which moves into the hook with the rest
  - Files: `src/renderer/src/screens/import/ImportFlow.tsx`, `src/renderer/src/screens/import/ImportFlowView.tsx` (new), `src/renderer/src/screens/import/useImportFlow.ts` (new)
  - Depends on: P3.3, P3.49
  - Acceptance: the split acceptance in §3G; presenter-ratchet baseline lowered by one.
  - Verify: `npm test -- tests/renderer`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `refactor/split-import-flow`
  - Commit: `refactor(import): split ImportFlow into a hook and a presenter`

- [x] P3.94a Reach the passwords panel whenever a workbook is chosen after an import — 758d029, bf2609b
  - Why: `07_Onboarding_Corrections.md` §1, §8; GAP-15. `PasswordsPanel` is mounted only in the render after a commit, while the file token lives (`ImportFlow.tsx:173-183`); Settings → Import's button promises "load the passwords" but leads to a flow that needs another Import
  - Files: `src/renderer/src/screens/import/ImportFlow.tsx` (or `ImportFlowView.tsx` and `useImportFlow.ts` if P3.94 has run), `src/renderer/src/screens/import/ImportScreen.tsx`, `tests/renderer/import/screens.test.tsx`
  - Depends on: P1.1
  - Acceptance: `ImportFlow` takes an optional `imported: boolean` (ImportScreen passes `status.data.imported`; the wizard passes nothing); when it is true and a recognised file is chosen, the shell "The workbook's passwords" with `PasswordsPanel` shows under the report before Import is pressed, and still after the done panel; with no import in place the panel shows only after the commit, as today; every existing test id and the fold titles are unchanged; the renderer test covers the three cases.
  - Verify: `npm test -- tests/renderer/import`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `fix/passwords-panel-reachable`
  - Commit: `fix(import): reach the passwords panel whenever a workbook is chosen after an import`
  - Note: *Verify* names only `tests/renderer/import`, while rule 5 now names the full `npm test` (P1.16b). Pass 27 ran it (1,496 of 1,498) and pass 29 was the first full run on `bf2609b`'s code (1,497 of 1,499): the task was ticked with the two tests tied to 27 Oct 2026 failing, which fail with or without this change (P1.2a). Its second commit, `bf2609b`, has its own subject.

- [x] P3.94b Hold the commit to the file whose report was checked — 93e9d33
  - Why: the review of P3.94a (pass 27); a fix under the feature freeze (OD-57). `import.previewPasswords` replaces the selection's file with the file as it is now (`src/main/import/service.ts:150-152`) and leaves the checked report in place, and the commit then compares the file on disk with that newer hash (`:113-117`). Since P3.94a the passwords can be previewed under a live report, so a workbook changed only in its Credentials sheet after the report (no operation changes, so the plan fingerprint still matches) is committed and audited under a hash its report never covered (`src/main/import/core/engine.ts:414`, `:527`), and `saveReport` audits the old report under the new hash (`service.ts:142`)
  - Files: `src/main/import/selections.ts`, `src/main/import/service.ts`, `tests/main/import/ipc.test.ts`
  - Depends on: P3.94a
  - Acceptance: the selection's preview keeps the SHA-256 of the file it was made from; the commit is refused with "The workbook has changed since it was previewed. Preview it again." whenever the file on disk differs from that hash, whatever was previewed in between; a passwords preview leaves the import's preview and its hash alone; `saveReport` audits the report's own hash; test: preview, change a login on the Credentials sheet (a password, which the plan doesn't read), preview the passwords, then the commit is refused and nothing is written.
  - Verify: `npm test -- tests/main/import`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `fix/passwords-panel-reachable`, first fast-forwarded to the head of the line of stacked branches (P3.94c, note), so that it carries P1.2a's fix and the current plan
  - Commit: `fix(import): hold the commit to the file whose report was checked`
  - Note: the new test fails on the old code (the commit went through, and the saved report was audited under the new file's hash). The review (pass 32) also walked a file changed and changed back, two tokens on one path, a second preview and a re-preview that fails; all hold. The commit also recorded OD-57.

- [x] P3.94c Merge the stacked branches into the integration branch and run a full check — 3b8a07a
  - Why: the alignment review (pass 28). Every task since pass 20 was committed on one line of branches, each started from the one before rather than from the integration branch ("How to use this plan" rule 4): `docs/spec-driven-baseline` (`acd6f22`), `test/smtp-cert-serial` (`d4161e9`), `chore/pre-commit-hook` (`42240f1`), `docs/onboarding-correction-area` (`d99c633`), then `fix/passwords-panel-reachable`. None has been merged, so `claude/aeterna-crm-build` is still at `5571469`, before even `8a01ebf`'s `CLAUDE.md`, and no full check has been run at a merge (rule 7; the last full check is pass 18). Stage 2's branch also carries Stage 3's P1.2 and P1.3
  - Files: `docs/PASSES.md`, `docs/06_Plan.md` — documentation only (the merges bring no change of their own)
  - Depends on: P3.94b, P1.2a
  - Note: P1.16a's branch `docs/cursorrules-sync` (`957c1db`) joined the line after pass 28: it starts from `fix/passwords-panel-reachable` at `b006565`, because the integration branch has no `.cursorrules` (added in `acd6f22`) and no entry for P1.16a. It is merged here with the others, and a later branch on the line is merged the same way: P1.16b's `docs/drift-since-pass-20` starts from `docs/cursorrules-sync`, and P1.2a's branch starts from the head of the line too, since the integration branch has no plan to tick it in. P3.94b's branch is fast-forwarded to that head first (P3.94b).
  - Acceptance: the branches are merged into `claude/aeterna-crm-build` with `--no-ff` in the order they sit on the line: the first four above, then the later branches on the line (note), then `fix/passwords-panel-reachable`, which P3.94b moves to the head of the line; nothing force-pushed; one *Full check* on the merged head passes (`npm run build`, `npm run smoke` and a look at the screenshots) and is recorded in `docs/PASSES.md`; the plan's header names the integration branch as the code baseline again. If OD-29 (a) is recorded before this task, P1.2 and P1.3 (a test fixture and a repository hook, no change to the app) ship in S2.1 only if the owner says so in the pass (build order rule 2); otherwise the code changes of P3.94a, P1.2a and P3.94b are cherry-picked onto a new branch from the integration branch and merged alone (P1.2a's branch starts from the line, so it can't be merged by itself).
  - Verify: `git log --oneline -1 claude/aeterna-crm-build` shows the last merge; `npm run build`, `npm run smoke`; `git diff --stat <last-pass-commit> HEAD -- . ':!docs/PASSES.md'` before recording
  - Branch: `claude/aeterna-crm-build` (merges only)
  - Commit: the merge commits, then `docs(passes): record the full check of the merged branches`
  - Note: each of the eight branches descended from the one before, so the merges (`0157def` to `3b8a07a`) had no conflicts and the merged tree equals `b3800c9`; the integration branch moved from `5571469` to `3b8a07a` as a fast-forward push. OD-29 was still open, so nothing was cherry-picked. The look at the screenshots found nothing in code these branches changed; its findings are listed in pass 33 for the next review.
  - Note: `c6ba835`, the record of pass 33, was committed straight on the integration branch, which rule 4 names as an exception only since P3.94d. The eight merges took one *Full check*, on the last, as the *Acceptance* asked: the merge heads `0157def` to `2a2aab6` were not checked, and those before `2a2aab6` fail the full `npm test` on any day but 27 Oct 2026.

- [x] P3.94d Bring the plan's branch, merge and order rules in line with the merge of the stacked branches — d01a13b
  - Why: the alignment review (pass 34). Rule 4 forbids direct commits to the integration branch, yet P3.94c's pass record (`c6ba835`) and eight record-only tasks (P2.53, P3.22, P3.174, P4.29, P4.31, P4.32, P5.39, P5.40) commit there, and P3.94c's *Branch* says "merges only"; rule 4's sentence about the stacked line is spent since P3.94c. Rule 7 asks for a *Full check* at each branch merge; P3.94c merged eight branches and checked the last, as its *Acceptance* said. The *Build order* says a script checks the order each time it changes (passes 26 and 28), but P1.16b's move of P1.2a (`e3e62a6`) was first checked in pass 34. Build-order rule 7 doesn't say that the integration branch and "none (owner action)" are not branches it separates. Rule 6's OD-29 (b) bullet names the first group as "the import-report corrections and P1.2a", without P3.94c
  - Files: `docs/06_Plan.md` — documentation only
  - Depends on: P3.94c
  - Acceptance: rule 4 drops its sentence about the stacked line and names the one kind of commit made on the integration branch directly: after a merge, the record of its pass and tick, and a record-only task (*Branch*: integration branch (record only)); P3.94c gains a note that `c6ba835` was such a record and that its eight merges took one *Full check*, on the last (`0157def` to `2a2aab6` unchecked, and those before `2a2aab6` fail the full `npm test` on any day but 27 Oct 2026); rule 7 says branches merged together by one task take one *Full check*, on the last merge; build-order rule 7 says the integration branch and "none (owner action)" are not branches it separates; the *Build order*'s sentence on its script names passes 26, 28 and 34 and says `e3e62a6`'s change was first checked in pass 34; rule 6's OD-29 (b) bullet names the first group as the order does, P3.94a to P3.111b with P1.2a and P3.94c.
  - Verify: `git diff --name-only` lists only `docs/06_Plan.md`
  - Branch: `docs/review-pass-34`, with pass 34's record, so that the record after its merge follows the corrected rule 4
  - Commit: `docs(plan): bring the branch, merge and order rules in line with the merge of the stacked branches`
  - Note (pass 40): ticked in `61e572c`, the record after its merge, which rule 4's exception allows and rule 6 doesn't name (P3.94m); it had no task check of its own, and its *Verify* holds (`git show --stat d01a13b` lists only `docs/06_Plan.md`).

- [x] P3.94e Take the smoke screenshots of settled screens — 574207e
  - Why: pass 33, from the screenshots: two apparent bugs, Day Home's welcome state and Day Risk's *Low risk* at 0, came from the smoke script, and two more shots mislead (the Settings item keeps its hover style on screens opened by address; the client-file tab shot isn't scrolled). A fix under the freeze (OD-58). It comes first, so that the screen fixes after it are judged on settled screenshots
  - Files: `e2e/smoke.mjs`
  - Depends on: P3.94c, OD-58
  - Acceptance: Home is drawn after the made-up client exists (`e2e/smoke.mjs:105` adds it by a raw IPC call while Home is mounted), so day-home.png shows the figures; each route's screenshot waits until no stat tile is still counting (a tile counts up for up to 750 ms the first time its label is shown, `src/renderer/src/components/ui/StatTile.tsx:90-115`); the pointer is moved off the sidebar before a screen opened by address is captured; the tab shot waits for Overview to be chosen, clicks *Show more tabs*, waits until the strip stops moving and shows *Show earlier tabs*; the file's header comment says so; the route, tab and section counts and `report.json` are unchanged.
  - Verify: `npm run smoke` and a look at day-home.png, day-risk.png, day-about.png and client-file-tabs.png
  - Branch: `fix/screens-from-pass-33`, from the integration branch (P3.94e to P3.94k, merged after P3.94k with one *Full check*)
  - Commit: `test(e2e): take the smoke screenshots of settled screens`

- [x] P3.94f Correct the wording of three screens found by pass 33 — 189cacf
  - Why: pass 33, from the screenshots; a fix under the freeze (OD-58). Home's *Engagement letters missing* tile counts live clients with no engagement letter but is captioned with the open data issues (`src/renderer/src/screens/home/HomeScreen.tsx:232`). The empty conversation list says "Choose a client on the right to start one" (`src/renderer/src/screens/comms/CommunicationsScreen.tsx:85`), but *Start with a client* is below it in the same left-hand panel (`:90`). When Ollama isn't installed, the Assistant's download step says "choose Download the model here" (`src/main/integrations/assistant/ollama.ts:96`, `:105`), a button drawn only when the model is missing (`src/renderer/src/screens/assistant/kit.tsx:137`)
  - Files: `src/renderer/src/screens/home/HomeScreen.tsx`, `src/renderer/src/screens/comms/CommunicationsScreen.tsx`, `src/main/integrations/assistant/ollama.ts`
  - Depends on: P3.94e, OD-58
  - Acceptance: the tile's caption speaks only of engagement letters (its label, figure, tone and link unchanged), and the open data issues are either shown elsewhere on Home or `01_PRD.md` M-14 says Home no longer shows them; the empty list points to the picker below it ("No conversation matches" unchanged); in the not-installed state the download step says the button comes once Ollama is running, or to run `ollama pull`, without telling the person to choose a button they can't see; the no-model and can't-download wordings are unchanged, and `tests/main/integrations/ollama.test.ts` passes as it is.
  - Verify: `npm test -- tests/renderer/insights tests/renderer/comms tests/main/integrations`; `npm run smoke` and a look at day-home.png, night-home.png, day-communications.png and day-assistant.png
  - Branch: `fix/screens-from-pass-33`
  - Commit: `fix(screens): correct the wording of three screens found by pass 33`
  - Note: the open data issues now have their own status line on Home (*Data issues*, under *This PC and the practice*), so `01_PRD.md` M-14 still holds.

- [x] P3.94g Keep a row of stat tiles in line and the tab focus ring whole — 6b90d91, 9aa75d3
  - Why: pass 33, from the screenshots; a fix under the freeze (OD-58). A row of stat tiles drifts out of line when a label or hint wraps: the header row (`src/renderer/src/components/ui/StatTile.tsx:40-41`) is as tall as the label or the icon, and a tile that is a button (`:76-77`) centres its content when the row stretches it (Home's second row, Forecast's headline row). The client-file tab strip clips a tab's keyboard focus ring: the tablist is `.scroll-strip` (`src/renderer/src/components/ui/Tabs.tsx:112`, `overflow-x: auto`), and `:134` sets a 1 px outline offset where `03_UI_Spec.md` §7.2 (:850) and §8.1 (:938) give 2 px
  - Files: `src/renderer/src/components/ui/StatTile.tsx`, `src/renderer/src/components/ui/Tabs.tsx`, `tests/renderer/design/components.test.tsx`
  - Depends on: P3.94f, OD-58
  - Acceptance: in a row of tiles every value sits at the same height whether a label or hint wraps, and a tile that is a button lays out from the top like one that isn't; a focused tab shows its whole ring with a 2 px gap at either end of the strip, in the line and pill variants, and the strip still scrolls, fades its cut-off end and keeps the chosen tab in view; the components test pins both; P3.32, which edits `Tabs.tsx` later, keeps them.
  - Verify: `npm test -- tests/renderer/design`; `npm run smoke` and a look at day-home.png, night-home.png, day-forecast.png and client-file-tabs.png
  - Branch: `fix/screens-from-pass-33`
  - Commit: `fix(design): keep a row of stat tiles in line and the tab focus ring whole`
  - Note: each tile spans three rows of its grid as a CSS subgrid (label, figure, hint), and the line tab strip keeps room for the ring with negative margins, its hairline moved to the wrapper. Its review found one-line hints centred in a row a two-line hint made taller; the second commit, `9aa75d3`, with its own subject, keeps each hint at the top of its row.
  - Note (pass 40): its pill clause is not met: pill tabs keep a 1 px focus gap, as its commit's message says and this note and pass 38 didn't; P3.94o completes it, with `Segmented`.

- [x] P3.94h Draw About's rules and the other opaque hairlines at the border's strength — e6f5862
  - Why: pass 33, from the screenshots; a fix under the freeze (OD-58). About's guide rows and one rule are drawn in the text colour: `border-line` with no opacity draws `--border` at full strength, where `03_UI_Spec.md:136` says to give an opacity or use `.hairline` (`src/renderer/src/screens/about/AboutScreen.tsx:156`, `:237`, `:323`, `:328`; the same at `src/renderer/src/screens/risk/RiskScreen.tsx:81` and `src/renderer/src/screens/practice/LoginDialog.tsx:182`). Risk's collapsed *How the score works* card keeps its header's bottom margin (`src/renderer/src/components/ui/GlassPanel.tsx:98`), so it shows an empty band and its *Show* sits low (`RiskScreen.tsx:274-275`)
  - Files: `src/renderer/src/screens/about/AboutScreen.tsx`, `src/renderer/src/screens/risk/RiskScreen.tsx`, `src/renderer/src/screens/practice/LoginDialog.tsx`
  - Depends on: P3.94g, OD-58
  - Acceptance: each of those borders draws at the token's own strength (`.hairline` or an explicit opacity) and matches the other hairlines in Day and Night; Risk's collapsed card has no empty band and its *Show* lines up with the title, the change made inside `RiskScreen.tsx`.
  - Verify: `npm test -- tests/renderer`; `npm run smoke` and a look at day-about.png, night-about.png and day-risk.png
  - Branch: `fix/screens-from-pass-33`
  - Commit: `fix(design): draw About's rules and the other opaque hairlines at the border's strength`
  - Note: the six borders use `.hairline`. Risk's card centres its header on *Show* in both states, so opening it moves only the body, and drops the header's bottom margin while collapsed. Its review found no defect in the code. It found one screenshot of the evidence taken mid-transition, which was retaken; and Risk's row dividers at `divide-line/60`, darker than the hairlines, which are among the strong line opacities pass 39 lists for the next review.

- [x] P3.94i Open the Assistant at the top, round the table header and line up Security's Check again — 2e4e8a5, 297aa3a
  - Why: pass 33, from the screenshots; a fix under the freeze (OD-58). The Assistant opens scrolled by about 16 px, because it calls `scrollIntoView` on mount even with no messages (`src/renderer/src/screens/assistant/AssistantScreen.tsx:152`), which scrolls every scrolling ancestor. In Night a table's frosted sticky header paints square corners outside its rounded frame (`src/renderer/src/components/ui/GlassTable.tsx:182`, `:186`). Security's *Check again* sits below its attention line (`src/renderer/src/screens/security/OverviewTab.tsx:85`)
  - Files: `src/renderer/src/screens/assistant/AssistantScreen.tsx`, `src/renderer/src/components/ui/GlassTable.tsx`, `src/renderer/src/screens/security/OverviewTab.tsx`
  - Depends on: P3.94h, OD-58
  - Acceptance: opening the Assistant leaves the page at the top, and a new message or *Thinking…* scrolls only the conversation log; a sticky table header's first and last cells follow the frame's rounded corners in Day, Night and Reduce transparency, with nothing painted outside the frame; *Check again* is centred on the first line of the attention sentence, also when it wraps; the existing renderer tests pass.
  - Verify: `npm test -- tests/renderer`; `npm run smoke` and a look at day-assistant.png, night-data.png and day-security.png
  - Branch: `fix/screens-from-pass-33`
  - Commit: `fix(design): open the Assistant at the top, round the table header and line up Security's Check again`
  - Note: the Assistant scrolls only its log; a table scrolls in a box inside its frame that clips with a rounded clip-path (the frosted header cells are drawn on their own layer, which the frame's rounded overflow clip doesn't reach; containment and layer hints on the frame didn't help, and a clip-path on the frame would cut its shadow); Security's row no longer wraps. Its review found *Check again* still dropping under a sentence too long for one line (`flex-wrap`), at the minimum window width even for realistic sentences; the second commit, `297aa3a`, with its own subject, keeps the row on one line.

- [x] P3.94j Give the remaining line-colour uses their opacity — db413b0
  - Why: found by pass 34 beside pass 33's About item; a fix under the freeze (OD-58). `ring-line` and `bg-line` in `src/renderer/src/screens/aml/IssuesTable.tsx:99`, `:101`, `divide-line` in `src/renderer/src/screens/practice/VaultPanel.tsx:80` and `bg-line` in `src/renderer/src/components/notifications/NotificationItem.tsx:28` draw at full strength (`03_UI_Spec.md:136`)
  - Files: `src/renderer/src/screens/aml/IssuesTable.tsx`, `src/renderer/src/screens/practice/VaultPanel.tsx`, `src/renderer/src/components/notifications/NotificationItem.tsx`
  - Depends on: P3.94i, OD-58
  - Acceptance: each draws at the token's own strength; the done notification's bar stays visibly muted against the severity bars; after P3.94h and this task, `grep -rnoE '\b(border|divide|ring|outline|bg)(-[trblxy])?-line(-strong)?([^/a-z-]|$)' src/renderer/src --include=*.tsx` prints nothing.
  - Verify: `npm test -- tests/renderer`; `npm run smoke` and a look at the Data issues, Practice and Activity screenshots
  - Branch: `fix/screens-from-pass-33`
  - Commit: `fix(design): give the remaining line-colour uses their opacity`
  - Note: the bulk bar's ring and divider and the vault list's dividers draw the hairline token itself through Tailwind's arbitrary colour (`ring-`, `bg-`, `divide-[color:var(--hairline)]`), as `.hairline` does for a border; a done notification's bar takes the strong hairline (`--hairline-strong`), since the plain one (1.1 to 1.2:1 against its fill) would all but vanish. Its review found nothing to fix; what it noted is in pass 42.

- [x] P3.94k Say in ImportScreen's header that the passwords can load before Import — 63caf39
  - Why: pass 30, confirmed by pass 34: `src/renderer/src/screens/import/ImportScreen.tsx:2-4` says nothing changes until a partner presses Import, but since P3.94a the workbook's passwords can be loaded into the vault under the report before then (`ImportFlow.tsx:184-199`), and no later task edits the file
  - Files: `src/renderer/src/screens/import/ImportScreen.tsx`
  - Depends on: P3.94c
  - Acceptance: the comment says the report comes first and the records change only when a partner presses Import, and that once an import is in place the passwords of the clients it brought in can be loaded under the report before then; no code changes.
  - Verify: `git diff` shows only the comment
  - Branch: `fix/screens-from-pass-33`
  - Commit: `docs(import): say in ImportScreen's header that the passwords can load before Import`
  - Note: a comment only (`git diff` shows nothing else). Ticked in the record after its branch's merge, as rule 4's exception allows (P3.94m names it in rule 6), its gates being pass 43's full check on the same code, so that one state of the code takes one pass.

- [ ] P3.94l Parse the same bytes the workbook's hash was taken from
  - Why: pass 32 left it, and pass 34 confirmed it by a run. `describeFile` hashes the bytes on disk (`src/main/import/core/xlsx.ts:33-43`); `load` then parses the file again by path (`xlsx.ts:26-30`) and caches the parse under the first read's hash (`src/main/import/adapters/master-workbook.ts:62-67`). A workbook saved between the two reads is reported under a hash its bytes don't have; saved back before Import, it passes the commit's check (`src/main/import/service.ts:114-118`) and the cached parse is imported. TRD §5.8 says a workbook changed after its report is refused. A fix: it completes P3.94b's guarantee, which OD-57 counts as a fix
  - Files: `src/main/import/core/xlsx.ts`, `src/main/import/adapters/master-workbook.ts`, `tests/main/import/workbook.test.ts`
  - Depends on: P3.94b
  - Acceptance: the workbook parsed and cached is always the one whose bytes give the hash it is cached and checked under (read once and hashed and parsed from the same buffer, or re-hashed after the read and dropped on a mismatch, reported as the existing conflict rather than as an unrecognised file); a test that changes the file between the hash and the read never finds the new content under the old hash, and a commit after it is refused with "The workbook has changed since it was previewed. Preview it again."; P3.94b's tests pass unchanged; the cache's comment (`master-workbook.ts:70`) says when it is forgotten.
  - Verify: `npm test -- tests/main/import`
  - Branch: `fix/import-read-once`, from the integration branch
  - Commit: `fix(import): parse the same bytes the workbook's hash was taken from`

- [ ] P3.94m Bring the plan's tick, stage and decision lists in line with how the work has run
  - Why: the alignment review (pass 40). Rule 6 says a task is ticked straight after its commit, but P3.94d, done on pass 34's branch, was ticked in the record after its merge (`61e572c`), as rule 4's exception allows, so the two rules disagree; P3.94d had no task check of its own (its *Verify* holds: `git show --stat d01a13b` lists only `docs/06_Plan.md`). The header's "the app's code is as at `93e9d33`" outlived the code commits of P3.94f, P3.94g and P3.94h, since no rule says a tick keeps it current (pass 40's record corrects it). `docs/PASSES.md:30` says the commits are on the integration branch, but a task check names its task branch's commits, which reach it only when that branch merges: passes 44 and 45 name P3.94t's and P3.94u's commits on `fix/screens-from-pass-43` (as passes 36 to 39 named `fix/screens-from-pass-33`'s, until `46a5d5f`). The stage table's Stage 0 row says the document tasks pass 34 found need nothing, where P1.16d needs the owner's wording and P1.16f waits for OD-59 and OD-60 (the Stage 0 bullet says so). Rule 6's OD-29 (b) bullet and the Stage 2 row's *Starts* cell name the first group as "P3.94a to P3.111b", which build-order rule 1 reads as a range in the plan's order (P3.95 to P3.111 in, P1.2a to P1.2c out). The Stage 2 bullet lists every done task under "The import-report corrections". *Decisions in the order they're needed* leaves out OD-46, OD-57 and OD-58. P1.16c's *Acceptance* fixes "the six code commits" since `8a01ebf`, eleven at `60e3944`. P8.106b's *Why* misses that P3.94l cites OD-57
  - Files: `docs/06_Plan.md`, `docs/PASSES.md` — documentation only
  - Depends on: P3.94k, P3.180, P3.180a, OD-63
  - Acceptance: rule 6 says that a task whose branch merges before its pass is ticked in the record after the merge (rule 4), and that each tick keeps the header's code commit current; `docs/PASSES.md`'s rule says a task check names its task branch's commit, which reaches the integration branch when that branch merges; the Stage 0 row names P1.16d's and P1.16f's waits; the OD-29 (b) bullet and the Stage 2 row name the first group as the order lists it; the Stage 2 bullet names what is done by group; the decisions-in-order table lists OD-46 (4D), OD-57, OD-58, OD-62 and OD-63 (Stage 2) as decided; P1.16c's *Acceptance* asks for the code commits since `8a01ebf` at the commit it is written on; P8.106b's *Why* names OD-57's citation in P3.94l; the order script finds each task once, after its dependencies.
  - Verify: `git diff --name-only` lists only `docs/06_Plan.md` and `docs/PASSES.md`; the order script
  - Branch: `fix/screens-from-pass-40`, from the integration branch once `refactor/hmrc-aml-screens` has merged, after `fix/screens-from-pass-43` (OD-63); P3.94m to P3.94s, merged after P3.94s with one *Full check*
  - Commit: `docs(plan): bring the tick, stage and decision lists in line with how the work has run`

- [ ] P3.94n Draw the dividers of a hairline list at the hairline's strength
  - Why: the alignment review (pass 40); a fix under the freeze (OD-58): the defect P3.94h fixed on About, in lists pass 33's screenshots didn't reach. `.hairline` colours only its own element's border (`src/renderer/src/styles/glass.css:180-182`) and preflight gives every other element `border-color: currentColor`, so each divider of a `hairline divide-y` list draws in the text colour at full strength: Home's recent activity and *This PC and the practice* (`src/renderer/src/screens/home/HomeScreen.tsx:290`, `:359`), Activity's *Today's changes* (`src/renderer/src/screens/activity/TodayTab.tsx:277`) and the Calendar's day list (`src/renderer/src/screens/calendar/CalendarScreen.tsx:237`); measured in the built app at `rgb(18, 15, 26)`, beside the list's own border at `rgba(46, 26, 52, 0.08)` (Day). Both Home lists were so at `8a01ebf`; the status list sits below the fold of the smoke screenshots. P3.94j's grep can't find them, and `03_UI_Spec.md` §2.4 (:136) doesn't say that `.hairline` leaves a list's dividers alone
  - Files: `src/renderer/src/styles/glass.css`; `docs/03_UI_Spec.md` §2.4
  - Depends on: P3.94m, OD-58
  - Acceptance: in a `.hairline` list each divider draws at `--hairline`, and in a `.hairline-strong` list at `--hairline-strong`: the four lists above and any later one, in Day and Night, and under Reduce transparency, print and forced colours as `--hairline` does; a list that names its own `divide-line/NN` keeps it; the lists' markup is unchanged; §2.4 says `.hairline` on a `divide-*` list also rules its items.
  - Verify: `npm test -- tests/renderer`; `npm run smoke`, and a measurement in the built app with a script that drives it from outside the repository (rule 2): in each of the four lists the second item's `border-top-color` equals `--hairline`, in Day and Night
  - Branch: `fix/screens-from-pass-40`
  - Commit: `fix(design): draw the dividers of a hairline list at the hairline's strength`

- [ ] P3.94o Give pill tabs and segments the spec's 2 px focus gap
  - Why: the alignment review (pass 40); a fix under the freeze (OD-58) that completes P3.94g, whose *Acceptance* asked for a whole ring with a 2 px gap "in the line and pill variants": pill tabs keep a 1 px gap (`src/renderer/src/components/ui/Tabs.tsx:161-162`, pinned at `tests/renderer/design/components.test.tsx:94-96`), as its commit's message says and its note and pass 38 don't. The pill strip is a `.scroll-strip` with 3 px of padding (`Tabs.tsx:139`), which holds a 2 px ring only 1 px out. `Segmented` draws the same 1 px gap on the same sunken track (`src/renderer/src/components/ui/Segmented.tsx:80`), as it did at `8a01ebf`. `03_UI_Spec.md` §7.2 (:850) and §8.1 (:938) give every focusable element a 2 px ring with a 2 px gap
  - Files: `src/renderer/src/components/ui/Tabs.tsx`, `src/renderer/src/components/ui/Segmented.tsx`, `tests/renderer/design/components.test.tsx`
  - Depends on: P3.94n, OD-58
  - Acceptance: a focused pill tab and a focused segment show the whole 2 px ring with a 2 px gap, at either end of the strip or track; the room is made inside each component (the track may grow by 1 px a side), and the chosen segment's look and the strip's scrolling, fades and chosen tab in view are unchanged; line tabs are unchanged; the components test pins the 2 px gap for both.
  - Verify: `npm test -- tests/renderer/design`; `npm run smoke`, and enlarged screenshots, taken with a script that drives the built app from outside the repository (rule 2), of the first and last pill tab focused (the client edit dialog) and a focused segment (the sidebar's mode switch, `src/renderer/src/components/layout/ModeSwitch.tsx`), in Day and Night
  - Branch: `fix/screens-from-pass-40`
  - Commit: `fix(design): give pill tabs and segments the spec's 2 px focus gap`

- [ ] P3.94p Give the to-fix count on Home's Data issues line whenever there is one
  - Why: the alignment review (pass 40); a fix under the freeze (OD-58), in the line P3.94f added. Its word follows `issues.needFixing` (open or in-progress errors) and its text `issues.open` (open only) (`src/renderer/src/screens/home/HomeScreen.tsx:370-377`; `src/main/records/aml/issues.ts:236-238`), so with no issue open and an error in progress it says "No open data issues." beside *Needs a look* and hides the count; 02 §11.1 (:607) gives the line the open data issues and how many need fixing. No test pins it. Home's header comment (`:5-6`) leaves the data issues out of the status lines
  - Files: `src/renderer/src/screens/home/HomeScreen.tsx`, `tests/renderer/insights/screens.test.tsx`
  - Depends on: P3.94o, OD-58
  - Acceptance: whenever `needFixing` is above 0 the line says how many need fixing, also when none is open; it says "No open data issues." only when nothing is open or to fix; the counts stay those of the Data issues screen's tiles (*Open*, not yet picked up; *Need fixing*, open or in-progress errors; `src/renderer/src/screens/data/IssuesScreen.tsx:91-96`), and the line's word and button are unchanged; the header comment names the data issues; a renderer test pins the case with none open and some to fix, and the all-clear.
  - Verify: `npm test -- tests/renderer/insights`; `npm run smoke`, and a look at Home's status list in a screenshot scrolled to it, taken with a script that drives the built app from outside the repository (rule 2)
  - Branch: `fix/screens-from-pass-40`
  - Commit: `fix(home): give the to-fix count on the Data issues line whenever there is one`

- [ ] P3.94q Open each screen at the top
  - Why: the alignment review (pass 40), from the screenshots; a fix under the freeze (OD-58), in pass 33's too: night-about.png was scrolled 16 px, the offset the Assistant left (smoke opens it just before About). P3.94i stopped the Assistant scrolling the page, so the smoke screenshots no longer show it, but the cause remains. The main panel is one scrolling box around every screen (`src/renderer/src/components/layout/AppShell.tsx:102`); a route change remounts only the screen (`:113`), and nothing resets the panel's scroll (`grep -rn 'scrollTop\s*=\|scrollTo(' src/renderer/src` finds only the Assistant's own log, `src/renderer/src/screens/assistant/AssistantScreen.tsx:155`), so a screen scrolled down hands its offset to the next one opened, as far as that one scrolls. No document says where a screen opens (`03_UI_Spec.md:793`, the main panel row)
  - Files: `src/renderer/src/components/layout/AppShell.tsx`, `tests/renderer/design/shell.test.tsx` (or a small hook beside the shell with its own test: three code files at most); `docs/03_UI_Spec.md` §6
  - Depends on: P3.94p, P3.94i, OD-58
  - Acceptance: opening another route shows its screen from the top; a change of the same route's params (a tab or a filter in the address) keeps the scroll; a test pins both; 03's main panel row says so; in every route's smoke screenshot the trial banner sits at the same height.
  - Verify: `npm test -- tests/renderer/design`; `npm run smoke`; and, with a script that drives the built app from outside the repository (rule 2), Settings scrolled to its foot and Home then opened from the sidebar, before and after the fix: the main panel's `scrollTop` is 0 on Home after it, and a Settings section chosen while scrolled keeps the scroll
  - Branch: `fix/screens-from-pass-40`
  - Commit: `fix(shell): open each screen at the top`

- [ ] P3.94r Say what the smoke run checks and fails on
  - Why: the alignment review (pass 40). Since P3.94e the smoke run also fails when a figure is still counting 3 s after its screen loads (`e2e/smoke.mjs:124-126`) and when the client file's tab strip has no *Show more tabs* (`:210-212`), and since P3.94x when Settings can't be shown from the top for appearance-sapphire.png (`:234`); its header (`:14`), TRD §12.3 (`docs/04_TRD.md:909-910`), `docs/ARCHITECTURE.md:68` and `docs/BUILDING.md:96-98` name only renderer errors (BUILDING also the 8 s *Loading*), and TRD's flow line leaves out the made-up client, the keyboard tab check, *Show more tabs* and the Appearance change. The comment at `e2e/smoke.mjs:188` says the strip scrolls smoothly to the chosen tab, but `Tabs` keeps the chosen tab in view by setting `scrollLeft` at once (`src/renderer/src/components/ui/Tabs.tsx:69-78`, run when a tab is chosen and on a resize); only its chevrons scroll smoothly
  - Files: `e2e/smoke.mjs` (comments only); `docs/04_TRD.md` §12.3 and its header, `docs/ARCHITECTURE.md`, `docs/BUILDING.md`
  - Depends on: P3.94q
  - Acceptance: the script's header and TRD §12.3 list its steps and every condition it fails on (a renderer error, a screen still loading after 8 s, a figure still counting after 3 s, a failed made-up client, no *Show more tabs*, Settings not shown from the top, a run that stops); ARCHITECTURE and BUILDING say the same in a line; TRD's header says §12.3 follows P3.94e, §12.3's citations are as after this task and the rest of the TRD stays as at `8a01ebf`; the comment at `:188` says what `Tabs` does; `git diff` shows only comments in the script.
  - Verify: `npm run smoke`
  - Branch: `fix/screens-from-pass-40`
  - Commit: `docs(e2e): say what the smoke run checks and fails on`

- [ ] P3.94s Bring the documents in line with the screens branches
  - Why: the alignment review (pass 40). P3.94e and P3.94f moved lines that open entries and 07 cite: P3.18 (`HomeScreen.tsx:367`), P7.33 and 07 §36.3 (`HomeScreen.tsx:480`, now `:489`), P4.18 (`e2e/smoke.mjs:66-126`), P5.24 (`:32-35`), P8.16a and 07 §33 (`:33-34`); P3.82 and P3.107 give Home's and Risk's lengths as 495 and 306 lines (504 and 307 since P3.94f and P3.94h). 07 §3.5 and §4.3 (:69, :99) name Home's data-issues hint, which P3.94f made the *Data issues* status line, and `docs/BUILDING.md:268` calls it Home's issues tile. 02's header (:5) names only §11.18 as following later code, though P3.94f brought §11.1 and the diagram in line with `189cacf`; §11.5's *Empty* row (:656) leaves out the conversation list's own headlines (*No conversations yet*, *No conversation matches*; so since `8a01ebf`); §11.22 (:861) lists a download link to ollama.com that the Assistant doesn't draw (its step names the page in text, `src/main/integrations/assistant/ollama.ts:110`). 03 records neither the focus indicators drawn as a flush `ring-2` with no gap (14 uses in 9 files, against §7.2 :850 and §8.1 :938; P3.34a to P3.34c) nor the spread of rule and divider strengths (19 dividers at 10 %, 13 rules and dividers at 40 to 60 % and two control borders at 30 to 50 %: 16 uses on 15 lines in 10 files at 30 % or more, which pass 39 counted as 16 lines; beside `.hairline` rules at 8 to 10 %; §2.4 :136; OD-61), though the status markers (:13) make code that is inconsistent with itself a GAP-UI; and its StatTile row (:885) doesn't say that a tile spans three rows of its grid as a subgrid, so sits in a grid of tiles alone (P3.94g)
  - Files: `docs/06_Plan.md`, `docs/07_Onboarding_Corrections.md`, `docs/02_AppFlow.md`, `docs/03_UI_Spec.md`, `docs/BUILDING.md` — documentation only
  - Depends on: P3.94r
  - Acceptance: each citation above names the lines it describes at the commit it is written on (P4.18's range and P3.82's and P3.107's lengths also give their `8a01ebf` value, as P3.94 does); 07 and BUILDING name the *Data issues* status line, and 07 §4.3 marks the link to the register as current; 02's header names §11.1 and the diagram as following P3.94f (and P3.94p if it changes what §11.1 says); §11.5 lists the two headlines; §11.22 says the step names the download page in text; 03 gains GAP-UI-16 (the 14 flush rings; P3.34a to P3.34c) and GAP-UI-17 (the strengths by kind and count; OD-61's rule as §2.4's *Target*, with the box and control borders it leaves as they are, and a line saying `.hairline-strong` reaches the built CSS only once a file uses it; P3.37a to P3.37h) with their §10 rows, the StatTile row's grid rule, and a header naming the sections that follow later code (§2.4 after P3.94n, §6 after P3.94q, §7.3's StatTile row after P3.94g); citations in the gap analysis and the TRD that hold at their `8a01ebf` baseline are left as they are; `git diff --name-only` lists only documents.
  - Verify: `git diff --name-only`; each new citation checked with `sed -n` at the branch head
  - Branch: `fix/screens-from-pass-40`, the last task on it; then the merge with one *Full check*
  - Commit: `docs(spec): bring the documents in line with the screens branches`

- [x] P3.94t Line up a card's header action with its title — 05880b8, 9796a5a
  - Why: pass 43, from the screenshots; a fix under the freeze (OD-62). `GlassCard`'s header is `flex items-start` (`src/renderer/src/components/ui/GlassPanel.tsx:98`), so a 32 px small button sits about 4 px below the middle of the title's 24 px line on every card with actions (the client file: *Key dates* at y 525-538, *Change* at 530-541), and on a card with an eyebrow the action lines up with the eyebrow instead. P3.94h lined up Risk's *How the score works* card on its own (`src/renderer/src/screens/risk/RiskScreen.tsx:274-275`)
  - Files: `src/renderer/src/components/ui/GlassPanel.tsx`, `src/renderer/src/screens/risk/RiskScreen.tsx`, `tests/renderer/design/components.test.tsx`
  - Depends on: P3.94k, OD-62
  - Acceptance: a card's actions are centred on the first line of its title, with an eyebrow above or a subtitle below or neither, whatever the actions' height; the subtitle keeps its width beside the actions; Risk's card drops its own alignment and keeps only the header's bottom margin dropped while collapsed; a components test pins the header's structure.
  - Verify: `npm test -- tests/renderer/design`; `npm run smoke`, and the middles of title and action measured on the client file's cards, About's *This copy* and Risk's card with a temporary step, reverted after
  - Branch: `fix/screens-from-pass-43`, from the integration branch (P3.94t to P3.94y, merged after P3.94y with one *Full check*)
  - Commit: `fix(design): line up a card's header action with its title`
  - Note: the eyebrow sits above a row that starts at the title, and the actions' box is as tall as the title's 24 px line and centres them; the row keeps the 4 px a small button overhangs below the line, and a card with small padding keeps it above. Its review found the button, overhanging both ways in the first commit, 4 px from a small card's edge in Compact (its focus ring on the border) and 12 px from the body; the second commit, `9796a5a`, with its own subject, keeps that room inside the header.

- [x] P3.94u Keep a cut-off tab under its arrow and the main scrollbar inside the panel's corners — 58fb7c9, a702eab
  - Why: pass 43, from the screenshots; OD-62. The tab strip's cut-off end fades over 2.5 rem (`src/renderer/src/components/ui/Tabs.tsx:84-88`), but the 28 px arrow button covers most of that (`:150-165`) and is translucent, so the cut label shows through it at nearly full strength (client-file-tabs.png, night-clientFile.png). The main panel's scrollbar runs the scroller's full height (`src/renderer/src/components/layout/AppShell.tsx:101`) inside the panel's 24 px corners, which cut the thumb's top at an angle on every screen that scrolls
  - Files: `src/renderer/src/components/ui/Tabs.tsx`, `src/renderer/src/components/layout/AppShell.tsx`, `tests/renderer/design/components.test.tsx`
  - Depends on: P3.94t, OD-62
  - Acceptance: under each arrow the strip is fully faded and the fade runs on beyond the button, so no letters show through it and the strip still reads as cut off; the chosen tab is kept in view clear of the fade; the main panel's scrollbar track stops short of the panel's corners at the top and bottom, so the thumb is whole at either end; the components test pins the mask.
  - Verify: `npm test -- tests/renderer/design`; `npm run smoke`, a look at client-file-tabs.png and night-clientFile.png, and enlarged crops of the scrollbar's ends
  - Branch: `fix/screens-from-pass-43`
  - Commit: `fix(design): keep a cut-off tab under its arrow and the main scrollbar inside the panel's corners`
  - Note: the strip is clear under each arrow (to 2.25 rem) and fades in beyond it (by 4.5 rem), its mask from `stripMask`; the chosen tab is kept 72 px clear of a cut-off end; the main scroller's track stops 12 px short of each end. Its review found the chosen tab kept clear only when chosen, so a narrower window could leave it off the strip (older than this task, but its *Acceptance* names it); the second commit, `a702eab`, with its own subject, runs the check on a resize too.

- [x] P3.94v Correct the Import tile's caption, keep a name whole in Last changed and make the tick badge solid — 8e2d542, a370f9e
  - Why: pass 43, from the screenshots; OD-62. The Import screen's *Imports made* tile says "The most recent can be undone" under 0 (`src/renderer/src/screens/import/ImportScreen.tsx:41`). The client file's *Last changed* breaks inside the person's name, "by Sam" above "Smoke" (`src/renderer/src/screens/clients/tabs/OverviewTab.tsx:76`). A chosen card's tick badge is translucent black (`src/renderer/src/components/ui/RadioCards.tsx:89-90`), so over the white Day preview in Settings → Appearance it is mid-grey: its tick 2.99:1 on it, the badge 2.84:1 against the preview
  - Files: `src/renderer/src/screens/import/ImportScreen.tsx`, `src/renderer/src/screens/clients/tabs/OverviewTab.tsx`, `src/renderer/src/components/ui/RadioCards.tsx`
  - Depends on: P3.94u, OD-62
  - Acceptance: with no imports the tile's caption says there is nothing to undo yet, and with imports it is unchanged; "by" and the person's name in *Last changed* keep together on a line of their own and wrap only when longer than the column, never past it; the tick badge is a dark disc, nearly solid, with a white tick and ring, the tick at least 4.5:1 on it and the badge, by its fill or its ring, at least 3:1 against any preview under it (a theme's own swatch included), in Day and Night of every palette (amended by its review: a solid accent badge vanished on a theme's own swatch, and a name that couldn't wrap overflowed); the renderer tests pass as they are.
  - Verify: `npm test -- tests/renderer`; `npm run smoke` and a look at day-import.png, day-clientFile.png, day-settings.png and night-settings.png
  - Branch: `fix/screens-from-pass-43`
  - Commit: `fix(screens): correct the Import tile's caption, keep a name whole and make the tick badge solid`
  - Note: the Import tile says "Nothing to undo yet" with no imports; "by" and the name in *Last changed* move to a line of their own together (an inline-block) and wrap only when longer than the column; the tick badge is `bg-black/80` with a white tick and ring. Its review found the first commit's solid accent badge all but gone on a theme's own swatch, made of that accent (Onyx Night 1.12:1, Emerald 1.8 to 2.3:1), and its unbreakable name running past the card at the minimum window; the second commit, `a370f9e`, with its own subject, fixes both, and the *Acceptance* above is amended to match. Measured with a script driving a scratch build from outside the repository, as pass 46 asks.

- [x] P3.94w Line up Activity's card actions and drop a bodiless card's header margin — cc2c55e, f133467
  - Why: the alignment review (pass 46); the defects pass 43 and pass 33 found, elsewhere (OD-62, OD-58). Activity's three *Today* cards build their own headers, `flex flex-wrap items-start` (`src/renderer/src/screens/activity/TodayTab.tsx:120`, `:163`, `:213`), so their actions sit 4.75 to 6.75 px below the middle of the title's line, which P3.94t fixed only in `GlassCard`. A `GlassCard` with a header and nothing under it keeps the header's 16 px bottom margin, and 4 px more with actions since P3.94t (`src/renderer/src/components/ui/GlassPanel.tsx:101`, `:104`), so Import's *Choose the workbook* card shows an empty band under its subtitle until a file is chosen (`src/renderer/src/screens/import/ImportFlow.tsx:111`, `:117-138`); P3.94h fixed this only on Risk's collapsed card
  - Files: `src/renderer/src/components/ui/GlassPanel.tsx`, `src/renderer/src/screens/activity/TodayTab.tsx`, `tests/renderer/design/components.test.tsx`
  - Depends on: P3.94v, OD-58, OD-62
  - Acceptance: Activity's card actions are centred on their title's line as `GlassCard`'s are (by using `GlassCard`, or its header); a `GlassCard` whose body and footer render nothing draws no space under its header, while a body that renders but is hidden (Risk's collapsed card) keeps its own way; the components test pins both.
  - Verify: `npm test -- tests/renderer/design`; `npm run smoke`; the middles of title and action, and the space under a bodiless card's header, measured on Activity's *Today* cards and Import's first card with a scratch script that drives the built app from outside the repository
  - Branch: `fix/screens-from-pass-43`
  - Commit: `fix(design): line up Activity's card actions and drop a bodiless card's header margin`
  - Note: the three *Today* panels' titles take a 24 px line and their actions are lifted onto it (4 px for 32 px buttons, 6 px for the 36 px toolbar); each row wraps only when its text would fall below 16 rem, with a row gap that keeps the wrapped actions 12 px down; *Needs attention* keeps its header's margin only when the list or an error shows; `GlassCard` keeps none under a header with nothing beneath it. Its review found *Needs attention*'s own empty band on a fresh install, and the first commit's one-line rows squeezing their text to 91 px at 150 % zoom; the second commit, `f133467`, with its own subject, fixes both. Measured with a script driving a scratch build from outside the repository.

- [x] P3.94x Keep the sidebar's scrollbar inside its corners, settle two smoke shots and correct the sticky-header comment — 5ee9c14, 21bab34
  - Why: the alignment review (pass 46). The sidebar is the other 24 px glass panel, and its list scrolls in a window shorter than about 860 px, but its scroller (`src/renderer/src/components/layout/Sidebar.tsx:64`) has no track margin, so the thumb runs over the panel's rounded corner, the defect P3.94u fixed on the main panel (OD-62). Pass 43's two smoke-script artefacts are in no task: setup-firm.png is taken straight after a `fill`, with the pointer on *Town or city*, so it shows that field's hover border (`e2e/smoke.mjs:69-71`), and appearance-sapphire.png is scrolled about 270 px, since every Settings section is clicked first and a section is a param of the same route, which keeps its scroll (`:213-225`). `GlassTable`'s `stickyHeader` comment says a scrolling parent can stand in for a `maxHeight` (`src/renderer/src/components/ui/GlassTable.tsx:51`), but the table's own box scrolls (`:191`), so only its `maxHeight` makes the header stick; 21 of the 38 tables keep the default without one
  - Files: `src/renderer/src/components/layout/Sidebar.tsx`, `e2e/smoke.mjs`, `src/renderer/src/components/ui/GlassTable.tsx`
  - Depends on: P3.94w, OD-62
  - Acceptance: the sidebar's scrollbar track stops short of its corners as the main panel's does; setup-firm.png is taken with the pointer off the form, and appearance-sapphire.png from the top of Settings; the route, tab and section counts and `report.json` are unchanged; the `stickyHeader` comment says the header sticks only while the table scrolls in its own box, so with a `maxHeight`, and `git diff` of `GlassTable.tsx` shows only the comment.
  - Verify: `npm run smoke` and a look at setup-firm.png and appearance-sapphire.png; a crop of the sidebar's scrollbar in a 1024 × 680 window, taken with a scratch script that drives the built app from outside the repository
  - Branch: `fix/screens-from-pass-43`
  - Commit: `fix(design): keep the sidebar's scrollbar inside its corners, settle two smoke shots and correct the sticky-header comment`
  - Note: the sidebar's scrollbar track starts 12 px down, below the panel's top corner (its list ends at the footer, clear of the bottom corners); the smoke script moves the pointer off the form before setup-firm.png and scrolls Settings to the top before appearance-sapphire.png, recording a problem if it can't; `GlassTable`'s `stickyHeader` comment says only a `maxHeight` makes the header stick. Its review found no defect in what the app draws; the second commit, `21bab34`, with its own subject, corrects the sidebar comment's reason for a bottom margin (now dropped) and makes the scroll step report a miss.

- [x] P3.94y Bring the plan and 02 in line with P3.94i to P3.94x — f12a797
  - Why: the alignment review (pass 46). Open entries cite lines P3.94i, P3.94t and P3.94u moved: P3.94o cites `Tabs.tsx:113`, `:135-136` and `components.test.tsx:93-95` (now `:139`, `:161-162`, `:94-96`); P3.94q cites `AppShell.tsx:101`, `:112` (now `:102`, `:113`), says a grep for `scrollTop =` and `scrollTo(` prints nothing (it finds the Assistant's own log since P3.94i) and rests on night-about.png scrolled 16 px, which P3.94i made 0, so the look in its *Verify* can't show the defect; P3.94r cites `Tabs.tsx:66-75` (now `:69-78`, run when a tab is chosen and on a resize). P3.77 and P3.81 give 296 and 176 lines, 298 and 178 since P3.94i. P3.94m's *Branch* waits only for `fix/screens-from-pass-33`'s merge (`46a5d5f`), though P3.94o and P3.94q edit files P3.94u changed on `fix/screens-from-pass-43`, and its *Why*'s example, passes 36 to 39, has merged (passes 44 and 45 are the example now); the Stage 2 bullet puts pass 43's fixes under "pass 34's fixes" and calls pass 40's branch the second; the stage row says passes 34, 40 and 43 "found" P3.94d to P3.94v. P3.94s cites 03's GAP-UI definition as "§1 (:12)" (the status markers, `:13`). The Build order's sentence on its script names passes 26, 28 and 34, not pass 40 nor the reruns of `7932a18` and `3d765b8`. OD-61's record says every app table's header rule is already the hairline (`GlassTable.tsx`), but the tables that draw their own `<table>` rule it at `line/60` (P3.37a); P3.37h's list of what is left leaves out the neutral tone's border (`src/renderer/src/components/ui/tones.ts:15`) and calls two separators fills; P3.37c's grep also finds the Calendar day cell's `hover:border-line/50`, a control border in none of its files; P3.37a and P3.34b name `components/charts/Charts.tsx` without depending on P3.47, which moves it there. CLAUDE.md caps the code files modified per user prompt at three, where rule 2 counts what a task changes: P3.94i and P3.94j ran under one prompt (six code files), and P3.94i, P3.94j, P3.94t and P3.94u measured with temporary steps in `e2e/smoke.mjs`, a fourth file, as the *Verify* of P3.34a, P3.94n, P3.94o and P3.94p still prescribes. 02 §11.22's *Empty* row leaves out the chat's line before the assistant is ready (`AssistantScreen.tsx:185`), and §11.20's *Actions* the bar for ticked issues (*Mark in progress*, *Mark resolved*, *Waive…*, *Reopen*, *Clear*; `IssuesTable.tsx:103-115`), both so since `8a01ebf`. OD-63 puts HMRC and AML's split (P3.175 to P3.180) on a branch of its own between this branch's merge and P3.94l, so P3.94m's branch waits for that one. The owner asked on 2 Nov 2026 for lighter reviews: two independent reviews only for a task that changes what a person sees or how data is handled, and none for documents, comments or a refactor its tests cover; `docs/PASSES.md`'s *Task check* row says only what a task check runs (`:25`)
  - Files: `docs/06_Plan.md`, `docs/02_AppFlow.md`, `docs/PASSES.md` — documentation only
  - Depends on: P3.94x
  - Acceptance: each citation above names the lines it describes at the commit it is written on; P3.94q's *Why* and *Verify* follow P3.94i (the defect shown by scrolling one screen and opening another); P3.77 and P3.81 give 298 and 178 lines beside their `8a01ebf` counts; P3.94m depends on P3.180 and starts its branch once `refactor/hmrc-aml-screens` has merged (OD-63), with passes 44 and 45 as its example; the Stage 2 bullet and row name each group by the pass that found it; P3.94s cites the status markers (`:13`); the Build order's sentence names pass 40 and says a filing commit's rerun is in its message; OD-61's record rests the plain hairline for header and totals rules on `PALETTES.md` alone, the owner's words kept; P3.37h's list names the neutral tone's border and calls the separators 1 px fills; P3.37c's grep covers only P3.37a to P3.37c's files; P3.37a and P3.34b depend on P3.47; rule 2 says that the limit is per task and a prompt may take several tasks in a row, each committed, gated and ticked before the next, an answer to a question asked during a task belonging to that task (amended: OD-64, decided after this entry was written, replaced the one task a prompt that pass 46 asked for), and that a measurement in the built app is made with a script outside the repository, never a temporary edit to a code file, and the open *Verify* lines say so; 02 §11.22 and §11.20 give the missing line and bar, marked current as at `8a01ebf`; `docs/PASSES.md`'s *Task check* row says that a task changing what a person sees or how data is handled also takes two independent reviews, of its code and of its screens, and that one of documents, comments or a refactor its tests cover takes none, as the owner asked on 2 Nov 2026; the order script finds each task once, after its dependencies.
  - Verify: `git diff --name-only` lists only documents; each new citation checked with `sed -n` at the branch head; the order script
  - Branch: `fix/screens-from-pass-43`, the last task on it; then the merge with one *Full check*
  - Commit: `docs(plan): bring the plan and 02 in line with P3.94i to P3.94x`
  - Note: Rule 2, the Build order's sentence, the Stage 2 bullet and row, OD-61's record, the open entries pass 46 named, 02 §11.20 and §11.22 and PASSES.md's Task check row brought in line with P3.94i to P3.94x and OD-63; rule 2 follows OD-64 (three code files a task, several tasks a prompt), decided after this entry, not one task a prompt, as its amended Acceptance says. Also corrected beyond pass 46's list: the lines P3.94v to P3.94x moved in P3.37d, P3.60, P3.86, P3.94n and P3.94r (with P3.94x's Settings check in P3.94r's conditions), and those `ae5eede` moved in P3.94r's TRD and P3.180's 07 citations. Documents only (`git diff --name-only` lists docs/02_AppFlow.md, docs/06_Plan.md and docs/PASSES.md), so the gates were not run; each new citation checked with `sed -n` at `f12a797`, and the order script reruns clean (711 tasks).

- [x] P3.175 Give HMRC and AML a screen each — 7179092
  - Why: OD-63 (the owner, 2 Nov 2026: "HMRC & AML should be seperate"). HMRC submissions and AML checks share one screen, `hmrcAml`, as two tabs (`src/renderer/src/navigation/routes.ts:110`; `src/renderer/src/screens/compliance/HmrcAmlScreen.tsx:14-27`), so the sidebar has one entry for two jobs
  - Files: `src/renderer/src/navigation/routes.ts`, `src/renderer/src/screens/compliance/HmrcScreen.tsx` (new), `src/renderer/src/screens/compliance/AmlScreen.tsx` (new)
  - Depends on: P3.175a, P3.94y, OD-63, OD-67
  - Acceptance: Compliance in the sidebar lists Deadlines, HMRC, AML and Risk; `hmrc` shows the submissions log (`HmrcTab`) and `aml` the AML list (`AmlTab`), each under a page header of its own with no tab strip, and neither tab's file changes; each new route has `minRole: 'staff'`, an icon no other sidebar entry has (Security keeps `ShieldCheck`) and the keywords of `hmrcAml` that fit it (submissions; money laundering, due diligence), so Go to… finds each; `hmrcAml` leaves the sidebar but keeps its screen, so the links to it work until P3.176 to P3.179 move and retire them; the router and slots tests pass, the slots test drawing the two new routes (it takes every route).
  - Verify: `npm test -- tests/renderer`; `npm run smoke` (26 routes in each mode until P3.179) and a look at day-hmrc.png, day-aml.png, night-hmrc.png and night-aml.png, the sidebar included
  - Branch: `refactor/hmrc-aml-screens`, from the integration branch once `fix/screens-from-pass-43` has merged (P3.175 to P3.180a, merged after P3.180a with one *Full check*)
  - Commit: `refactor(compliance): give HMRC and AML a screen each`
  - Note: HMRC and AML have a route, a sidebar entry under Compliance (Deadlines, HMRC, AML, Risk) and a screen each: hmrc shows HmrcTab and aml AmlTab under a page header of their own, with no tab strip, and neither tab's file changed; HMRC takes Landmark and AML UserCheck, with the keywords of hmrcAml that fit each, and hmrcAml leaves the sidebar (group null) but keeps its screen until P3.176 to P3.179. Gates on 7179092: typecheck, lint, npm test 1,570 of 1,570 (renderer 291 of 291, the slots test drawing the two new routes), electron-vite build and smoke (26 routes × Day and Night) pass; day-hmrc.png, day-aml.png, night-hmrc.png and night-aml.png looked at, the sidebar's fifteen entries unscrolled.

- [x] P3.175a Make room for sixteen sidebar entries — 59ee3b7
  - Why: OD-67 (the owner, 3 Nov 2026: "Allow 16, tighten spacing"). The sidebar test holds every role to the brief's fourteen entries (`tests/renderer/router.test.ts:23-27`); managers and partners have fourteen, and P3.175 (OD-63) and P6.14 each add one, so P3.175 found the test failing at fifteen. Fourteen keep the list unscrolled in the default 1360 × 860 window, and it already scrolls in a shorter one (P3.94x)
  - Files: `src/renderer/src/components/layout/Sidebar.tsx`, `tests/renderer/router.test.ts`; `docs/02_AppFlow.md`, `docs/03_UI_Spec.md`, `docs/BUILDING.md`
  - Depends on: P3.94y, OD-67
  - Acceptance: the test holds every role to sixteen entries, and its name says so; the sidebar's rows and group headings are made shorter so that sixteen entries and the footer fit a 1360 × 860 window at 100 % without the list scrolling, in each density, with each row still at least 32 px tall, its text and icon sizes unchanged, and the active bar and focus ring whole; the documents that give fourteen (02, `BUILDING.md`) say sixteen, and 03 gives the new row height; the renderer tests pass.
  - Verify: `npm test -- tests/renderer`; `npm run smoke`; the sidebar measured at 1360 × 860 with sixteen entries (a scratch route list, never a change to the repository's) by a script that drives the built app from outside the repository
  - Branch: `refactor/hmrc-aml-screens`, its first task
  - Commit: `fix(layout): make room for sixteen sidebar entries`
  - Note: The router test holds every role to sixteen sidebar entries (OD-67), and the sidebar's spacing is tightened: 32px rows (were 34) still 2px apart, 20px group headings (were 24) set on their rows, 2px between groups (were 6) and 6px at each end of the list (were 8); text and icon sizes, the active bar and the focus ring unchanged. Measured on a scratch build whose route list gives a partner sixteen entries, driven from outside the repository at 1360 × 860, 100 %, in Comfortable and Compact: the list's content is 654px in a 661px scroller (726px before), so it doesn't scroll, rows 32px, the 3 × 20px active bar and the focus rings of the first heading and the last row whole inside the list. nav.ts's comment (a third code file) also says sixteen; 02 §9, BUILDING.md and 03 §6.1 give sixteen and the new sizes. Gates on 59ee3b7: typecheck, lint, npm test 1,568 of 1,568 (renderer 289 of 289), electron-vite build and smoke (24 routes × Day and Night) pass.

- [x] P3.176 Open the new screens from Deadlines, Home and Reports — 0bf9d40
  - Why: OD-63. Deadlines' *HMRC submissions* button, Home's *AML gaps* tile and Reports' *Compliance* card open `hmrcAml` on a tab (`src/renderer/src/screens/compliance/DeadlinesScreen.tsx:78`, `src/renderer/src/screens/home/HomeScreen.tsx:228`, `src/renderer/src/screens/reports/ReportsScreen.tsx:190`); the card's button says *Open HMRC & AML*, and its subtitle and the file's header comment name that screen (`:190`, `:2-4`)
  - Files: `src/renderer/src/screens/compliance/DeadlinesScreen.tsx`, `src/renderer/src/screens/home/HomeScreen.tsx`, `src/renderer/src/screens/reports/ReportsScreen.tsx`
  - Depends on: P3.175, OD-63
  - Acceptance: the button opens `hmrc`, and the tile and the card open `aml`, with no `tab` param; the card's button says *Open AML*, and its subtitle and `ReportsScreen.tsx`'s header comment name the AML screen; nothing else in the three files changes; the renderer tests pass.
  - Verify: `npm test -- tests/renderer`; `npm run smoke`; `git grep -n hmrcAml -- src/renderer/src/screens` lists only `HmrcAmlScreen.tsx` and `about/guides.ts`
  - Branch: `refactor/hmrc-aml-screens`
  - Commit: `refactor(compliance): open the HMRC and AML screens from Deadlines, Home and Reports`
  - Note: Deadlines' HMRC submissions button opens hmrc, and Home's AML gaps tile and Reports' Compliance card open aml, with no tab param; the card's button says Open AML, and its subtitle and ReportsScreen.tsx's header comment name the AML screen; nothing else in the three files changed, and git grep -n hmrcAml -- src/renderer/src/screens lists only HmrcAmlScreen.tsx and about/guides.ts. Gates on 0bf9d40: typecheck, lint, npm test 1,570 of 1,570 (renderer 291 of 291), electron-vite build and smoke (26 routes × Day and Night) pass.

- [x] P3.177 Point the Help guide and Risk's AML gap at the AML screen — 1ee81f9
  - Why: OD-63. The *AML checks and the audit log* guide gives AML's place as "Compliance → HMRC & AML → AML" and opens `hmrcAml` on its tab, and the deadlines guide says submissions are logged "under HMRC & AML" (`src/renderer/src/screens/about/guides.ts:68-69`, `:50`); Risk's practice-wide gap for missing AML checks opens `hmrcAml` with *Open HMRC & AML* (`src/main/records/analytics/risk.ts:69`), which its test pins (`tests/main/analytics/risk.test.ts:139`)
  - Files: `src/renderer/src/screens/about/guides.ts`, `src/main/records/analytics/risk.ts`, `tests/main/analytics/risk.test.ts`
  - Depends on: P3.176, OD-63
  - Acceptance: the guide gives "Compliance → AML · The practice → Security" and its button opens `aml`; the deadlines guide says submissions are logged under HMRC; the gap's target is `{ route: 'aml', label: 'Open AML' }`, with no params, and the test expects it; `git grep -n hmrcAml -- src` lists only `navigation/routes.ts` and `HmrcAmlScreen.tsx`.
  - Verify: `npm test -- tests/main/analytics tests/renderer`
  - Branch: `refactor/hmrc-aml-screens`
  - Commit: `refactor(compliance): point the Help guide and Risk's AML gap at the AML screen`
  - Note: The AML guide gives Compliance → AML · The practice → Security and opens aml, the deadlines guide says submissions are logged under HMRC, and Risk's practice-wide AML gap opens { route: 'aml', label: 'Open AML' } with no params, which its test expects with toEqual; git grep -n hmrcAml -- src lists only navigation/routes.ts and HmrcAmlScreen.tsx. Gates on 1ee81f9: typecheck, lint, npm test 1,570 of 1,570 (analytics and renderer 323 of 323), electron-vite build and smoke (26 routes × Day and Night) pass.

- [x] P3.178 Send the old HMRC & AML addresses to the new screens — bdbbd57
  - Why: OD-63 keeps old links working. The address names its route in the `#hash`, read at start and on each change (`src/renderer/src/stores/router.ts:27-33`, `:45-48`, `:95-98`), and the last route is remembered per person on this PC (`:117-125`); both go through `isRouteId` and fall back to Home, so once P3.179 retires `hmrcAml` a saved `#/hmrcAml?tab=aml` would open Home. The smoke run opens each route with no sidebar entry by its address and waits for that route's screen (`e2e/smoke.mjs:136-146`), so once `#/hmrcAml` opens HMRC it waits for a screen that never comes: found while doing this task, which made the smoke script a fourth code file, so the slots test's labels, first listed here, went to P3.178a (plan rule 2)
  - Files: `src/renderer/src/stores/router.ts`, `tests/renderer/router.test.ts`, `e2e/smoke.mjs`
  - Depends on: P3.177, OD-63
  - Acceptance: an address or remembered route naming `hmrcAml` resolves to `aml` when its `tab` is `aml` and to `hmrc` otherwise, without the `tab` param, before the route list is consulted, so it holds now and once `hmrcAml` is gone; every other address resolves as before; the router test pins it at start, on a change and as a remembered route, for each tab and for none; the smoke run waits, for a route it opens by address, for the screen the router opens for that address, so it passes while `hmrcAml` is still listed, its address checked as HMRC. (The slots test's two labels are P3.178a's.)
  - Verify: `npm test -- tests/renderer`; `npm run smoke`
  - Branch: `refactor/hmrc-aml-screens`
  - Commit: `refactor(navigation): send the old HMRC & AML addresses to the new screens`
  - Note: router.ts sends an address or remembered route naming hmrcAml to aml when its tab is aml and to hmrc otherwise, without the tab, before the route list is consulted; the router test (now under jsdom) pins it at start, on a hashchange and as a remembered route for each tab and none, and that other addresses resolve as before. The smoke run timed out on #/hmrcAml, which now opens HMRC, so it waits for the screen the router opens for an address (e2e/smoke.mjs); that fourth code file moved the slots test's labels to P3.178a. Gates on bdbbd57: typecheck, lint, npm test 1,581 of 1,581, electron-vite build and smoke (52 route visits, #/hmrcAml shot shows HMRC) pass.

- [x] P3.178a Name the HMRC and AML screens in the slots test's labels — 8a22900
  - Why: OD-63. Split from P3.178, whose redirect also needed the smoke script changed, a fourth code file (plan rule 2). The slots test labels the two tab bodies by the old screen ("the HMRC tab of HMRC & AML", "the AML tab of HMRC & AML", `tests/renderer/slots.test.tsx:76-77`), which P3.180's `git grep "HMRC & AML"` would otherwise find
  - Files: `tests/renderer/slots.test.tsx`
  - Depends on: P3.178, OD-63
  - Acceptance: the two labels name the HMRC and AML screens (the submissions log of the HMRC screen, the list of the AML screen), and `git diff` of the file shows only those two labels; the slots test passes.
  - Verify: `npm test -- tests/renderer/slots.test.tsx`
  - Branch: `refactor/hmrc-aml-screens`
  - Commit: `test(compliance): name the HMRC and AML screens in the slots test's labels`
  - Note: The slots test's two labels name the submissions log of the HMRC screen and the list of the AML screen; git diff of the file shows only those two labels. Gates on 8a22900: typecheck, lint, npm test 1,581 of 1,581 and electron-vite build pass; no smoke, as nothing a person sees changed.

- [x] P3.179 Retire the HMRC & AML screen — 28de5cf
  - Why: OD-63. After P3.176 to P3.178 nothing opens `hmrcAml` but its own tab strip (`src/renderer/src/screens/compliance/HmrcAmlScreen.tsx:24`), yet Go to… and the smoke run still list it (they take every route, `e2e/smoke.mjs:39`); `AmlTab.tsx`'s header comment calls it "The AML tab of HMRC & AML" (`:2`)
  - Files: `src/renderer/src/navigation/routes.ts`, `src/renderer/src/screens/compliance/HmrcAmlScreen.tsx` (deleted), `src/renderer/src/screens/compliance/AmlTab.tsx`
  - Depends on: P3.178, P3.178a, OD-63
  - Acceptance: `hmrcAml` is no longer a route id, so Go to… and the smoke run don't list it (25 routes in each mode); `git grep -n hmrcAml -- src tests e2e` lists only the redirect and its test and the two screenshot scripts P3.180 moves; `AmlTab.tsx`'s comment calls it the AML screen's list, and `git diff` of it shows only the comment; a saved `#/hmrcAml?tab=aml` still opens AML, and `#/hmrcAml` HMRC.
  - Verify: `npm test -- tests/renderer`; `npm run smoke` (25 routes in each mode); the two old addresses opened in the built app with a scratch script outside the repository
  - Branch: `refactor/hmrc-aml-screens`
  - Commit: `refactor(compliance): retire the HMRC & AML screen`
  - Note: hmrcAml is no longer a route id and HmrcAmlScreen.tsx is deleted, so Go to… and the smoke run list 25 routes in each mode; git grep -n hmrcAml -- src tests e2e lists only the redirect in router.ts, its test and the two screenshot scripts P3.180 moves, and AmlTab.tsx's header comment now calls it the AML screen's list (git diff shows only the comment). Gates on 28de5cf: typecheck, lint, npm test 1,580 of 1,580 (one fewer, as the slots test draws every route), electron-vite build and smoke (50 route visits, 25 routes × Day and Night) pass; a scratch script outside the repository opened #/hmrcAml?tab=aml as AML, #/hmrcAml and #/hmrcAml?tab=hmrc as HMRC, and a remembered hmrcAml?tab=aml route as AML in the built app. HmrcScreen.tsx and AmlScreen.tsx still say they are the screens HMRC & AML became (OD-63), which P3.180's git grep will find.

- [x] P3.180 Bring the screenshot scripts, comments and documents in line with the two screens — 98c50fe
  - Why: OD-63. The compliance and AML screenshot scripts open `#/hmrcAml?tab=hmrc` and `?tab=aml` (`tests/renderer/compliance/screenshots.mjs:209`, `tests/renderer/aml/screenshots.mjs:172`), which the redirect serves but which name a retired route; the practice report's header comment names HMRC & AML (`src/main/records/analytics/practice-report.ts:7`); 02 describes one screen with two tabs (the sidebar diagram and Deadlines' transition, `docs/02_AppFlow.md:507`, `:545`; the route table, `:575`; the transitions and actions of Home, Deadlines and Reports, `:608`, `:665`, `:731-732`; §11.7, `:670`), as do 07 (`:449`, `:1310`), `DOMAINS.md` (`:192`, `:226`), `BUILDING.md` (`:237`, `:276`), `USER-GUIDE.md` (`:40`, `:77`, `:83`) and P8.40's citation of 07 §30.5 here. Found while doing this task: the two screens' own header comments name HMRC & AML too (`src/renderer/src/screens/compliance/HmrcScreen.tsx:3`, `AmlScreen.tsx:3`; P3.179's note), which would make a fourth and fifth code file, so they went to P3.180a (plan rule 2)
  - Files: `tests/renderer/compliance/screenshots.mjs`, `tests/renderer/aml/screenshots.mjs`, `src/main/records/analytics/practice-report.ts`; `docs/02_AppFlow.md`, `docs/07_Onboarding_Corrections.md`, `docs/DOMAINS.md`, `docs/BUILDING.md`, `docs/USER-GUIDE.md`, `docs/06_Plan.md`
  - Depends on: P3.179, OD-63
  - Acceptance: the scripts open `#/hmrc` and `#/aml`; the comment names the two screens, and `git diff` of it shows only the comment; 02 lists `hmrc` and `aml` in the route table, the diagram and the transitions, gives each a section where §11.7 was, and notes that an `hmrcAml` address is sent to them (`router.ts`); the other documents name the two screens; `git grep -n "HMRC & AML\|hmrcAml"` finds only the redirect, its tests, 02's note, and the history in this plan and `docs/PASSES.md`, and the two screens' header comments, which are P3.180a's.
  - Verify: `git diff --name-only`; `node --check` on both scripts, then each run once against a built app (`npx electron-vite build && xvfb-run -a node <script>`) with its HMRC or AML shot looked at; `npm test -- tests/main/analytics`
  - Branch: `refactor/hmrc-aml-screens`; P3.180a, split from it, is the last task on it, then the merge with one *Full check*
  - Commit: `test(compliance): open the two screens in the screenshot scripts and bring the comments and documents in line`
  - Note: The compliance and AML screenshot scripts open #/hmrc and #/aml, and the AML script's comments call it the AML screen; the compliance script now files the first VAT quarter that has ended, the day after it ended, as the filing guard (DC-19) had refused its fixed date and stopped the run before the HMRC shot. The practice report's header comment names the two screens (git diff shows only the comment); 02 lists hmrc and aml in the diagram, the route table and the transitions, gives them §11.7 and §11.7a, the sidebar counts 12 and 15, and a note that an old hmrcAml address is sent to them (router.ts); 07, DOMAINS.md, BUILDING.md, USER-GUIDE.md and P8.40's citation name the two screens. The two screens' own header comments, a fourth and fifth code file, went to P3.180a; until it lands the acceptance grep also finds them. Gates on 98c50fe: typecheck, lint, npm test 1,580 of 1,580 (analytics 32 of 32) and electron-vite build pass; node --check passes on both scripts, and each ran against the built app, day-hmrc.png, night-hmrc.png, day-aml.png and night-aml.png looked at (the screen opened from the sidebar entry's own route); no smoke, as nothing a person sees in the app changed.

- [x] P3.180a Say what the HMRC and AML screens are in their header comments — 78314e4
  - Why: OD-63. Split from P3.180, whose three code files are the two screenshot scripts and the practice report (plan rule 2). The two screens' header comments call each "One of the two screens HMRC & AML became (OD-63)" (`src/renderer/src/screens/compliance/HmrcScreen.tsx:3`, `src/renderer/src/screens/compliance/AmlScreen.tsx:3`), naming the retired screen by its title, so P3.180's `git grep -n "HMRC & AML\|hmrcAml"` finds them though they are neither the redirect, its tests, 02's note nor the history in this plan and `docs/PASSES.md`
  - Files: `src/renderer/src/screens/compliance/HmrcScreen.tsx`, `src/renderer/src/screens/compliance/AmlScreen.tsx`
  - Depends on: P3.180, OD-63
  - Acceptance: each comment says what its screen shows, that the HMRC and AML screens were one screen with a tab each until OD-63, and who owns it (compliance, aml), without the old title or route id; `git diff` of each file shows only its header comment; `git grep -n "HMRC & AML\|hmrcAml"` finds only the redirect (`src/renderer/src/stores/router.ts`), its tests (`tests/renderer/router.test.ts`), 02's note under the route table, and the history in this plan and `docs/PASSES.md`.
  - Verify: `git diff`; `git grep -n "HMRC & AML\|hmrcAml"`; `npm test -- tests/renderer`
  - Branch: `refactor/hmrc-aml-screens`, the last task on it; then the merge with one *Full check*
  - Commit: `refactor(compliance): say what the HMRC and AML screens are in their header comments`
  - Note: Each of the HMRC and AML screens' header comments says what it shows, that the two were one screen with a tab each until OD-63, and which domain owns it (compliance, aml), without the old title or route id; git diff of each file shows only its header comment, and git grep -n "HMRC & AML\|hmrcAml" finds only the redirect in router.ts, its tests in router.test.ts, 02's note under the route table and the history in this plan and docs/PASSES.md. Gates on 78314e4: typecheck, lint, npm test 1,580 of 1,580 (renderer 301 of 301) and electron-vite build pass; no smoke, as nothing a person sees changed. The branch's merge with one Full check follows.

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
  - Acceptance: in a temporary repository, each refused kind from P1.3 and P1.3a is refused with its reason, and the development key path is allowed; the test builds the sheet warning at run time, as `scripts/secret-scan.mjs:22` does, because the hook refuses any file but the two templates that holds it.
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

The onboarding correction area specified in `docs/07_Onboarding_Corrections.md`: held email addresses and orphan logins behind password re-entry, historic periods kept as history, leaving clients or sheets out of an import on purpose, the workbook's logins reachable at any time, and the data-issues workbench. **No task here may start before P2.53 is ticked** (`CLAUDE.md`), and none before the owner decision it names (OD-19 to OD-24) is recorded in `07_Onboarding_Corrections.md` §11. Read `07_Onboarding_Corrections.md` before any of them; its section numbers are cited as §n. Every task leaves the full `npm test` passing within three code files (`CLAUDE.md`; re-cut by P1.16f). A migration task describes its table or column in the data dictionary (`src/shared/contracts/import-dictionary.ts`) and `05_Schema.md` in the same task, and regenerates `schema.generated.ts` (P1.28), which doesn't count towards the three (OD-60). A channel is declared in the contract, handled and classified in one task: a channel with no client data in the access-matrix list (`tests/main/access-matrix.test.ts`), a client-scoped one by its `proveClientScoping()` fixture in its domain's file under `tests/main/access/` (P1.47a). The service a channel calls therefore comes first, with its own tests; a channel allowed while read-only gets its flag, P1.55's pinned list and `01_PRD.md` §6.3 in a later task of their own (P5.23). Where tests would make a fourth file, a lettered task carries them and is ticked before the next task starts. P5.2 and P5.2a were built before this re-cut, as a pair on `feat/historic-periods`; a new column fails no test until it is described, so the full `npm test` passed after each (their notes).

### 5A. Schema

- [ ] P5.1 Add the `import_held_rows` table (import migration 1003) and describe it
  - Why: §3.2, §7.1; PRD GAP-15; `CLAUDE.md` (*Schema changes only through migrations*: described in `05_Schema.md` and the import data dictionary in the same task), which `tests/main/import/explorer.test.ts:14-19` enforces for a new table
  - Files: `src/main/db/migrations/1000_import/1003_import_held_rows.ts` (new, proposed id), `src/main/db/migrations/1000_import/index.ts`, `src/shared/contracts/import-dictionary.ts`; `src/main/db/schema.generated.ts` (regenerated, not counted: OD-60); `docs/05_Schema.md` §4.1, §6.10.4, §7.3, §8.3 — the document edits are not code files
  - Depends on: P2.53, OD-20
  - Acceptance: the table as §7.1 (STRICT; `kind` CHECK `email`/`login`; `status` CHECK `held`/`attributed`/`discarded`/`expired`; `payload_enc` with `encryptedCheck()`; `expires_on` with `dateCheck()`; the two table CHECKs tying `payload_enc` and `resolved_at` to `held`; UNIQUE `(source_system, external_key)`; `client_id` → `clients` ON DELETE CASCADE; `contact_id` → `client_contacts` ON DELETE SET NULL; `resolved_by`, `created_by`, `updated_by` → `users` SET NULL; indexes on `(status, expires_on)` and `(client_id) WHERE client_id IS NOT NULL`); its dictionary entry: a `TableSpec` under domain `imports`, grain "row the import held back", `browse: 'managers'`, `orderBy: 'expires_on'`, labels for `payload_enc` ("Held value (sealed)"), `external_key`, `client_ref`, `match_words`; `05_Schema.md` gets the §6.10.4 entry in the per-table form, a §7.3 row, the `import_held_rows.payload` context in §8.3 and the import range's new migration in §4.1; `tests/main/migrate.test.ts`, `tests/main/schema.test.ts` and `tests/main/import/explorer.test.ts` pass unchanged, with the 'never' list as it is; the generated types carry the new row.
  - Verify: `npm test -- tests/main/migrate.test.ts tests/main/schema.test.ts tests/main/import/explorer.test.ts`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `feat/held-rows-schema`
  - Commit: `feat(import): add and describe the import_held_rows table`

- [ ] P5.1a Pin the held-rows table's rules and how the explorer shows it
  - Why: §7.1, §7.5; the lettered task carries P5.1's tests
  - Files: `tests/main/schema.test.ts`, `tests/main/import/explorer.test.ts`
  - Depends on: P5.1
  - Acceptance: schema tests: a `kind` or `status` outside its CHECK is refused; a held row without a sealed value, a resolved row with one, a held row with `resolved_at` and a resolved row without it are refused (the two table CHECKs); a second row with the same `(source_system, external_key)` is refused; deleting the client deletes its held rows; explorer tests: a manager browses the table and sees `payload_enc` as "held", never the value; staff can't browse it; the 'never' list is unchanged.
  - Verify: `npm test -- tests/main/schema.test.ts tests/main/import/explorer.test.ts`, `npm run typecheck`, `npm run lint`
  - Branch: `feat/held-rows-schema`
  - Commit: `test(import): pin the import_held_rows table and how the explorer shows it`

- [x] P5.2 Add `deadlines.historic` (compliance migration 0503) — d204ef5
  - Why: §3.3 (b), §6; PRD KL-19
  - Files: `src/main/db/migrations/0500_compliance/0503_deadline_historic.ts` (new, proposed id; 0502 is P1.39's), `src/main/db/migrations/0500_compliance/index.ts`, `src/main/db/schema.generated.ts` (regenerated)
  - Depends on: OD-21 (OD-64 lifts the Phase 2 gate)
  - Acceptance: `ALTER TABLE deadlines ADD COLUMN historic INTEGER NOT NULL DEFAULT 0 CHECK (historic IN (0, 1))` (pattern `0410_client_registers.ts:47`) and `CREATE INDEX deadlines_historic ON deadlines(client_id, period_end) WHERE historic = 1`; existing rows read 0; the three status CHECKs and the UNIQUE key of `0501_compliance.ts:79-82` are untouched; migrate and schema tests pass.
  - Verify: `npm test -- tests/main/migrate.test.ts tests/main/schema.test.ts`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `feat/historic-periods`
  - Commit: `feat(compliance): add the historic flag to deadlines`
  - Note: Added compliance migration 0503_deadline_historic (the historic flag and its partial index) and the column on the hand-written DeadlineDbRow, in place of schema.generated.ts, which P1.28 has not made yet. Gates on d204ef5: typecheck, lint, npm test 1,846 of 1,846 and electron-vite build pass; smoke not run, no screen changed. A scratch check outside the repository confirmed existing rows read 0, the CHECK refuses 2 and NULL, the index serves a client's historic rows and 0501's status CHECKs and UNIQUE key are unchanged. The dictionary entry and 05_Schema.md §6.3.1 are P5.2a.

- [x] P5.2a Describe `deadlines.historic` in the dictionary and the schema document — f71ae2a
  - Why: `05_Schema.md` §4.3 rule 9; §6
  - Files: `src/shared/contracts/import-dictionary.ts`; `docs/05_Schema.md` §6.3.1 — the document edit is not a code file
  - Depends on: P5.2
  - Acceptance: the `deadlines` entry lists `historic` under `bools` with the label "Historic (no known outcome)"; the explorer shows Yes/No; `05_Schema.md` §6.3.1 gains the column, the index and the sentence "A historic row is open with no known outcome; it is hidden from every open list (`openWhere`)".
  - Verify: `npm test -- tests/main/import/explorer.test.ts`, `npm run typecheck`, `npm run lint`
  - Branch: `feat/historic-periods`
  - Commit: `feat(compliance): describe the historic flag`
  - Note: Listed deadlines.historic under bools in the data dictionary with the label "Historic (no known outcome)", so the Data explorer shows it as Yes/No (an explorer test reads a historic and a live row back as 1 and 0), and described the column, its partial index and the openWhere rule in 05_Schema.md §6.3.1, the hiding marked Target until P5.10. Gates on f71ae2a: typecheck, lint, npm test 1,847 of 1,847, electron-vite build and smoke pass.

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
  - Why: §5; the preview request takes only `{ token }` (`src/shared/contracts/import.ts:293`) and the selection replays only `today` (`service.ts:102`, `:119`)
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

- [ ] P5.13 Treat a period as live work, or as history: the service
  - Why: §6 "Changing"
  - Files: `src/main/records/compliance/deadlines.ts`, `tests/main/compliance/deadlines.test.ts`
  - Depends on: P5.10
  - Acceptance: `setHistoric(db, actor, { id, historic }, now)` returns the `DeadlineRow`; manager or above (`requireRole`) with client access (`assertClientAccess`); refused `conflict` on a row that is not open; audited `deadlines.setHistoric` with before/after `historic`; clearing the flag brings the row into the open lists at once (overdue if it is); tests cover each, and staff are refused `forbidden`.
  - Verify: `npm test -- tests/main/compliance`, `npm run typecheck`, `npm run lint`
  - Branch: `feat/historic-periods`
  - Commit: `feat(compliance): treat a period as live work or as history`

- [ ] P5.13a `deadlines.setHistoric`: declare, handle and prove the channel
  - Why: §6; the task that declares a channel classifies it, or the access matrix (P1.42, P1.47) fails (P1.16f)
  - Files: `src/shared/contracts/compliance.ts`, `src/main/ipc/compliance.ts`, `tests/main/access/compliance-aml.test.ts`
  - Depends on: P5.13, P1.47a
  - Acceptance: channel `deadlines.setHistoric: ChannelSpec<{ id: number; historic: boolean }, DeadlineRow>` (write; refused while read-only), handled with P5.13's service; classified *client-scoped* by its `proveClientScoping()` fixture (an open deadline of the client; `minRole: 'manager'`): the outsider is refused and the row unchanged; `tests/contract.test.ts` and the access matrix pass unchanged.
  - Verify: `npm test -- tests/main/access tests/main/access-matrix.test.ts tests/contract.test.ts tests/main/compliance`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `feat/historic-periods`
  - Commit: `feat(compliance): add the deadlines.setHistoric channel`

- [ ] P5.13b The two actions in the deadline dialog
  - Why: §6
  - Files: `src/renderer/src/screens/compliance/DeadlineDialog.tsx` (or its presenter and hook after §3H), `tests/renderer/compliance/screens.test.tsx`
  - Depends on: P5.13a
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

- [ ] P5.15 Sweep the old open periods in bulk: the service
  - Why: §6.4; 343 open imported periods already past due in the real preview; OD-52
  - Files: `src/main/records/compliance/sweep.ts` (new), `src/shared/contracts/compliance.ts` (the request and result types; no channel yet), `tests/main/compliance/sweep.test.ts` (new)
  - Depends on: P5.14
  - Acceptance: `sweepDeadlines(db, actor, { kind, olderThanDays, action, preview? }, now)` returns `{ matched, changed }`, for a partner only; it selects open, non-historic rows of that kind with `origin = 'imported'` and `due_date` more than `olderThanDays` before today for live clients; `preview: true` only counts; `file_on_due_date` marks each filed with `done_on = due_date` and reference null; `historic` sets the flag; one audit entry per row (`deadlines.sweep`) plus one summary with counts; caps at 5,000 rows per call; for `vat_return` and `mtd_update` rows of clients with a VAT number, `file_on_due_date` leaves the row as it is and counts it as left open, so only `historic` applies to them (OD-52: HMRC closes them later with the real received date); tests cover the preview count, both actions, the live-client and origin filters, the cap, the audit entries, OD-52's rule and a manager refused.
  - Verify: `npm test -- tests/main/compliance`, `npm run typecheck`, `npm run lint`
  - Branch: `feat/deadline-sweep`
  - Commit: `feat(compliance): sweep old open imported periods in bulk`

- [ ] P5.15a Resolve the matching import issues after a sweep
  - Why: §6.4; the workbook's own "passed with no filing date" issues point at the same rows
  - Files: `src/main/records/compliance/sweep.ts`, `tests/main/compliance/sweep.test.ts`
  - Depends on: P5.15
  - Acceptance: after a sweep, every `data_issues` row with `source = 'import'`, `entity = 'deadline'` and the swept row's workbook id as `entity_id` is resolved through `resolveIssue` (`src/main/access/issues.ts:79`); a preview resolves nothing; a test sweeps a row with such an issue and finds it resolved.
  - Verify: `npm test -- tests/main/compliance/sweep.test.ts tests/main/aml/issues.test.ts`, `npm run typecheck`, `npm run lint`
  - Branch: `feat/deadline-sweep`
  - Commit: `feat(compliance): resolve the import issues a sweep settles`

- [ ] P5.15b `deadlines.sweep`: declare, handle and classify the channel
  - Why: §6.4; the task that declares a channel classifies it, or the access matrix fails (P1.16f)
  - Files: `src/shared/contracts/compliance.ts`, `src/main/ipc/compliance.ts`, `tests/main/access-matrix.test.ts`
  - Depends on: P5.15a
  - Acceptance: channel `deadlines.sweep: ChannelSpec<{ kind: DeadlineKind; olderThanDays: number; action: 'file_on_due_date' | 'historic'; preview?: true }, { matched: number; changed: number }>` (write; refused while read-only), handled with P5.15's service; classified *no client data* in the access-matrix list, the class P5.23 gave it before P1.16f (partner only; it answers counts across the practice); `tests/contract.test.ts` passes unchanged.
  - Verify: `npm test -- tests/main/access-matrix.test.ts tests/contract.test.ts tests/main/compliance`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `feat/deadline-sweep`
  - Commit: `feat(compliance): add the deadlines.sweep channel`

### 5D. Held rows: service and channels

- [ ] P5.16 The held-rows service: summary and masked list
  - Why: §7.3; §4.2 tiles
  - Files: `src/main/import/held.ts` (new), `src/shared/contracts/import.ts` (the summary, query and row types; no channel yet), `tests/main/import/held.test.ts` (new)
  - Depends on: P5.4, OD-19, OD-23
  - Acceptance: `heldSummary(db, actor)` returns counts by kind and status, the next `expires_on`, and the last passwords preview's waiting counts when a selection holds one; `heldList(db, actor, { kind, status?, search? })` returns rows with id, source ref ("Email_Directory row 212 (EM-0457)"), `clientRef`, `matchWords`, status, `expiresOn`, `resolvedAt`, `resolvedBy`, and `masked` computed in main from the sealed payload (`j•••@example.org`; `ab•••` for a user ID) — never the value; both require the role OD-19 records (`requireRole`); search matches the source ref, `clientRef` and the masked domain only; tests: a held email lists masked and never in clear (the test searches the whole JSON reply for the fixture address); the summary's counts and next expiry; staff refused `forbidden`.
  - Verify: `npm test -- tests/main/import`, `npm run typecheck`, `npm run lint`
  - Branch: `feat/held-rows-service`
  - Commit: `feat(import): list what the import held back, masked`

- [ ] P5.16a `import.heldSummary` and `import.heldList`: declare, handle and classify the channels
  - Why: §7.3; the task that declares a channel classifies it, or the access matrix fails (P1.16f)
  - Files: `src/shared/contracts/import.ts`, `src/main/ipc/import.ts`, `tests/main/access-matrix.test.ts`
  - Depends on: P5.16
  - Acceptance: both channels `{ kind: 'read' }`, handled with P5.16's services; classified *no client data* in the access-matrix list, the class P5.23 gave them before P1.16f (a held row belongs to no client until it is attached); `tests/contract.test.ts` passes unchanged.
  - Verify: `npm test -- tests/main/access-matrix.test.ts tests/contract.test.ts tests/main/import`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `feat/held-rows-service`
  - Commit: `feat(import): add the held-rows summary and list channels`

- [ ] P5.17 Reveal one held value, audited: the service
  - Why: §4.4, §7.3, §7.5 (the value must never reach the audit log)
  - Files: `src/main/import/held.ts`, `src/shared/contracts/import.ts` (the revealed value's type), `tests/main/import/held.test.ts`
  - Depends on: P5.16a, OD-23
  - Acceptance: `revealHeld(db, actor, { id }, now)` requires the role P5.16's services require (a partner, if OD-23 says so); it decrypts with context `import_held_rows.payload` (a value that will not open → `unavailable`), writes `recordChange` action `import.revealHeld`, entity `import_held_row`, summary "Looked at the held email address from Email_Directory row 212 (EM-0457)", `after: { shown: 'email address' }`, and returns the payload; a row that is not `held` is refused `conflict`; tests: the audit row's `summary`, `before_json` and `after_json` contain neither the address nor the name on record; refused on a discarded row; a value that will not open.
  - Verify: `npm test -- tests/main/import`, `npm run typecheck`, `npm run lint`
  - Branch: `feat/held-rows-service`
  - Commit: `feat(import): reveal a held value, audited`

- [ ] P5.17a `import.revealHeld`: declare, handle and classify the channel, behind a recent password
  - Why: §4.4, §7.3; `requireRecentReauth` (`src/main/auth/reauth.ts:71-75`); the task that declares a channel classifies it, or the access matrix fails (P1.16f)
  - Files: `src/shared/contracts/import.ts`, `src/main/ipc/import.ts`, `tests/main/access-matrix.test.ts`
  - Depends on: P5.17
  - Acceptance: channel `{ kind: 'write' }`, refused while read-only until P5.23 allows it; the handler runs actor → role → `requireRecentReauth(ctx, 'show a held email address')` (or "show a held user ID") → P5.17's service, so without a proof it refuses `forbidden` with field `reauth` before anything is decrypted or audited; classified *no client data* in the access-matrix list, the class P5.23 gave it before P1.16f; `tests/contract.test.ts` passes unchanged.
  - Verify: `npm test -- tests/main/access-matrix.test.ts tests/contract.test.ts tests/main/import`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `feat/held-rows-service`
  - Commit: `feat(import): add the held-value reveal channel behind a recent password`

- [ ] P5.17b Pin the reveal's recent-password rule
  - Why: §4.4, §7.5; the lettered task carries P5.17a's handler tests
  - Files: `tests/main/import/ipc.test.ts`
  - Depends on: P5.17a
  - Acceptance: through the channel, the reveal is refused without a proof with exactly `{ code: 'forbidden', field: 'reauth' }` and writes no audit entry; it is allowed after `auth.reauth`; staff are refused `forbidden` before the password is asked for.
  - Verify: `npm test -- tests/main/import`, `npm run typecheck`, `npm run lint`
  - Branch: `feat/held-rows-service`
  - Commit: `test(import): pin the held-value reveal's recent-password rule`

- [ ] P5.18 Attach a held row to a client: the service
  - Why: §7.3
  - Files: `src/main/import/held.ts`, `src/main/records/clients/index.ts` (exports `saveContact` from `./contacts`), `tests/main/import/held.test.ts`
  - Depends on: P5.17b
  - Acceptance: `attributeHeld(db, actor, { id, clientId, name? }, now)`; `assertClientAccess` on the client; an email row creates the client's contact through `saveContact` (role `contact`, position "From the email directory", the address, name from the payload unless given) then sets `client_id`, `contact_id`, status `attributed`, payload NULL, `resolved_at/by`; a login row sets `client_id`, status `attributed`, payload NULL; a contact that already holds the address is reused, not duplicated; audited `import.attributeHeld` with `after: { status: 'attributed', client_id, contact_id }` and a summary naming the source ref; refused `conflict` unless `held`; tests: the contact exists afterwards with the address and the held row holds no value; a second attribution of the same row is refused; a client the actor may not see → `forbidden`/`not_found` as `assertClientAccess` gives.
  - Verify: `npm test -- tests/main/import`, `npm run typecheck`, `npm run lint`
  - Branch: `feat/held-rows-service`
  - Commit: `feat(import): attach a held row to a client`

- [ ] P5.18a `import.attributeHeld`: declare, handle and prove the channel
  - Why: §7.3; the task that declares a channel classifies it, or the access matrix fails (P1.16f)
  - Files: `src/shared/contracts/import.ts`, `src/main/ipc/import.ts`, `tests/main/access/other.test.ts`
  - Depends on: P5.18, P1.47a
  - Acceptance: channel `import.attributeHeld` `{ kind: 'write' }` taking `{ id, clientId, name? }`, refused while read-only, handled with P5.18's service (`wiringReport` clean); classified *client-scoped* by its `proveClientScoping()` fixture (a held row attached to the seeded client: the outsider is refused and the row stays held; the assigned member of staff, a manager and a partner are served as P5.18's rules allow); `tests/contract.test.ts` and the access matrix pass unchanged.
  - Verify: `npm test -- tests/main/access tests/main/access-matrix.test.ts tests/contract.test.ts tests/main/import`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `feat/held-rows-service`
  - Commit: `feat(import): add the held-row attribution channel`

- [ ] P5.19 Discard held rows: the service
  - Why: §7.3
  - Files: `src/main/import/held.ts`, `src/shared/contracts/import.ts` (the result type), `tests/main/import/held.test.ts`
  - Depends on: P5.18a
  - Acceptance: `discardHeld(db, actor, { ids }, now)` takes 1–5,000 ids, de-duplicated; each held row becomes `discarded` with payload NULL and `resolved_at/by`; one `import.discardHeld` audit entry per row plus one summary with the count; rows not `held` are skipped and counted; tests: the value is gone from the row and absent from every audit entry; a re-import of the same workbook does not revive a discarded row (policy `insert_only`); the cap.
  - Verify: `npm test -- tests/main/import`, `npm run typecheck`, `npm run lint`
  - Branch: `feat/held-rows-service`
  - Commit: `feat(import): discard held rows`

- [ ] P5.19a `import.discardHeld`: declare, handle and classify the channel
  - Why: §7.3; the task that declares a channel classifies it, or the access matrix fails (P1.16f)
  - Files: `src/shared/contracts/import.ts`, `src/main/ipc/import.ts`, `tests/main/access-matrix.test.ts`
  - Depends on: P5.19
  - Acceptance: channel `import.discardHeld` `{ kind: 'write' }` taking `{ ids: number[] }`, refused while read-only until P5.23 allows it, handled with P5.19's service; classified *no client data* in the access-matrix list, the class P5.23 gave it before P1.16f; `tests/contract.test.ts` passes unchanged.
  - Verify: `npm test -- tests/main/access-matrix.test.ts tests/contract.test.ts tests/main/import`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `feat/held-rows-service`
  - Commit: `feat(import): add the held-row discard channel`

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

- [ ] P5.23 Let a held value be shown or discarded while read-only
  - Why: §7.3 (data minimisation must work with a lapsed licence, as `vault.withdrawConsent`, `src/shared/contracts/references.ts:594-595`), §10; P1.55 pins the channels allowed while read-only against `01_PRD.md` §6.3, so the flags, the pinned list and §6.3 change in one task. Since P1.16f each Phase 5 channel is classified by the task that declares it
  - Files: `src/shared/contracts/import.ts`, `tests/main/licence/handlers.test.ts`, `tests/main/import/ipc.test.ts`; `docs/01_PRD.md` §6.3, §3.2 — the document edits are not code files
  - Depends on: P5.17b, P5.19a, P1.55
  - Acceptance: `import.revealHeld` and `import.discardHeld` gain `allowWhenReadOnly: true`; P1.55's pinned list names both; `01_PRD.md` §6.3 lists them as allowed while read-only, current, with `import.attributeHeld`, `deadlines.setHistoric` and `deadlines.sweep` refused; §3.2 gains the rows of `07_Onboarding_Corrections.md` §10 marked current; tests: with the licence read-only, a reveal after `auth.reauth` and a discard succeed, and `import.attributeHeld` is refused `read_only`.
  - Verify: `npm test -- tests/main/licence tests/main/import`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `feat/held-rows-service`
  - Commit: `feat(import): let a held value be shown or discarded while read-only`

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
  - Depends on: P5.24, P5.13b
  - Acceptance: historic rows grouped by client (a client search, `clients.list` or the summary channel's client list), each group a `DeadlineTable` whose row opens `DeadlineDialog` (Mark filed, Not needed, Treat as live work); a **Sweep…** button; the tab explains "These were listed in the workbook with no outcome. They are on each client's file as history and not on the worklist."
  - Verify: `npm test -- tests/renderer/import`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `feat/corrections-screen`
  - Commit: `feat(import): the history tab`

- [ ] P5.28 The sweep dialog
  - Why: §6.4; OD-52
  - Files: `src/renderer/src/screens/import/SweepDialog.tsx` (new), `src/renderer/src/screens/import/useSweep.ts` (new), `tests/renderer/import/corrections.test.tsx`
  - Depends on: P5.27, P5.15b
  - Acceptance: per deadline kind a row with "older than" (days, default 365), the action (`RadioCards`: Mark filed on the due date · Treat as history · Leave open; for VAT returns and MTD updates only Treat as history · Leave open, with "HMRC fills in the real filing dates once it is connected", OD-52) and the live count from `deadlines.sweep { preview: true }`; **Apply** confirms with the totals ("Mark 97 accounts periods filed on their due date and treat 140 confirmation statements as history?") and calls the channel per kind; the result toast carries the counts.
  - Verify: `npm test -- tests/renderer/import`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `feat/corrections-screen`
  - Commit: `feat(import): the sweep dialog`

- [ ] P5.29 The logins tab: the passwords panel from any workbook, plus orphan rows
  - Why: §8
  - Files: `src/renderer/src/screens/import/LoginsTab.tsx` (new), `src/renderer/src/screens/import/useLoginsTab.ts` (new), `tests/renderer/import/corrections.test.tsx`
  - Depends on: P5.26, P3.94a, OD-24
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

- [ ] P5.37 Add and describe `data_issues.params_json` (aml migration 0703)
  - Why: §9 row 5; the alternative value exists only in the text; `CLAUDE.md` (*Schema changes only through migrations*: described in `05_Schema.md` and the import data dictionary in the same task)
  - Files: `src/main/db/migrations/0700_aml/0703_issue_params.ts` (new, proposed id), `src/main/db/migrations/0700_aml/index.ts`, `src/shared/contracts/import-dictionary.ts`; `src/main/db/schema.generated.ts` (regenerated, not counted: OD-60); `docs/05_Schema.md` §4.1, §6.5.2 — the document edits are not code files
  - Depends on: P5.33
  - Acceptance: `ALTER TABLE data_issues ADD COLUMN params_json TEXT CHECK (params_json IS NULL OR json_valid(params_json))`; the dictionary lists `params_json` under `hidden`; `05_Schema.md` §6.5.2 gains the column and §4.1 the aml range's new migration; `tests/main/migrate.test.ts`, `tests/main/schema.test.ts` and `tests/main/import/explorer.test.ts` pass unchanged; the generated types carry the column.
  - Verify: `npm test -- tests/main/migrate.test.ts tests/main/schema.test.ts tests/main/import/explorer.test.ts`, `npm run typecheck`, `npm run lint`
  - Branch: `feat/issues-workbench`
  - Commit: `feat(aml): add params_json to data_issues`

- [ ] P5.37a Fill the params for the two choose-a-value kinds
  - Why: §9 row 5
  - Files: `src/main/import/core/project.ts`, `tests/main/import/workbook.test.ts`
  - Depends on: P5.37
  - Acceptance: `conflicting_value` findings carry `{ table, column, kept, other }` and `due_date_differs_from_rule` findings carry `{ workbook: CivilDate, rule: CivilDate }` in `params_json` (the import intent includes the column; the schema-drift guard passes); a test reads both back.
  - Verify: `npm test -- tests/main/import`, `npm run typecheck`, `npm run lint`
  - Branch: `feat/issues-workbench`
  - Commit: `feat(import): carry both values on a choose-a-value finding`

- [ ] P5.37b Use the other value in one step: the service
  - Why: §9 row 5
  - Files: `src/shared/contracts/aml.ts` (the request type; no channel yet), `src/main/records/aml/issues.ts`, `tests/main/aml/issues.test.ts`
  - Depends on: P5.37a
  - Acceptance: `applyValue(db, actor, { id, choice: 'other' | 'rule' }, now)` returns the `DataIssue`; for `conflicting_value` it writes `other` to the named client column through the clients domain's save path (never raw SQL on another domain's table); for `due_date_differs_from_rule` it sets the deadline's `due_date` to the rule's date with a basis sentence through compliance; then resolves the issue; audited through the domain that wrote plus `issues.applyValue`; refused `conflict` when `params_json` is missing; tests cover both kinds, the audit entries and the refusal.
  - Verify: `npm test -- tests/main/aml`, `npm run typecheck`, `npm run lint`
  - Branch: `feat/issues-workbench`
  - Commit: `feat(aml): apply the other value of a choose-a-value issue`

- [ ] P5.37c `issues.applyValue`: declare, handle and prove the channel
  - Why: §9 row 5; no task classified this channel before P1.16f, so the access matrix would have failed on it
  - Files: `src/shared/contracts/aml.ts`, `src/main/ipc/aml.ts`, `tests/main/access/compliance-aml.test.ts`
  - Depends on: P5.37b, P1.47a
  - Acceptance: channel `issues.applyValue: ChannelSpec<{ id: number; choice: 'other' | 'rule' }, DataIssue>` (write; refused while read-only), handled with P5.37b's service; classified *client-scoped* by its `proveClientScoping()` fixture (a choose-a-value finding on the seeded client: the outsider is refused and nothing is written); `tests/contract.test.ts` and the access matrix pass unchanged.
  - Verify: `npm test -- tests/main/access tests/main/access-matrix.test.ts tests/contract.test.ts tests/main/aml`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `feat/issues-workbench`
  - Commit: `feat(aml): add the issues.applyValue channel`

- [ ] P5.37d The one-click fixer in the dialog
  - Why: §9 row 5
  - Files: `src/renderer/src/screens/aml/IssueDialog.tsx` (or its presenter and hook), `tests/renderer/aml/screens.test.tsx`
  - Depends on: P5.37c
  - Acceptance: the dialog shows both values and **Use the workbook's value** / **Use the rule's date** (`WriteButton`, `useConfirm`) calling `issues.applyValue`; the renderer test clicks one (P5.37b tests the service).
  - Verify: `npm test -- tests/renderer`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `feat/issues-workbench`
  - Commit: `feat(aml): fix a choose-a-value issue in one click`

### 5G. Documents and passes

- [ ] P5.38 Bring the documents to current
  - Why: `CLAUDE.md` (documents are read before every task); `07_Onboarding_Corrections.md` was written as target
  - Files: `docs/01_PRD.md` (§3.2, §4.11 US-IMP-04 to US-IMP-08 and their acceptance lines from target to current, §6.3, KL-19 retired, GAP-15 closed), `docs/02_AppFlow.md` (§6.4 table, §10 route row, §11.26, §13.6), `docs/03_UI_Spec.md` (the masked-value cell and any new component), `docs/05_Schema.md`, `docs/07_Onboarding_Corrections.md` (status line), `docs/USER-GUIDE.md`, `docs/ADMIN-GUIDE.md`, `docs/legal/PRIVACY-NOTICE.md` §2 (the retention sentence, marked for solicitor review) — documentation only
  - Depends on: P5.32, P5.37d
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
  - Acceptance: an *Installer* row with the SHA-256, and the import items of the hand check in *Build order* rule 5 run on it (`RELEASING.md` §3: a made-up workbook imported, then the installer run over it and the workbook imported again), because P4.31's checklist comes later, in Stage 6.
  - Verify: `npm run dist:win:linux`
  - Branch: integration branch (record only)
  - Commit: `docs(passes): record the Phase 5 installer pass`

## Phase 6 — Part B: the data folder, Companies House watch, the vault at first run (after P2.53)

> OD-64 and OD-65 (2 Nov 2026): the Companies House watch (6B), with P6.17a, and the data folder's first two tasks (P6.1, P6.2), which HMRC's sync needs, are built now on the HMRC path; P2.53 no longer gates them.

Part B of `docs/07_Onboarding_Corrections.md` (§15–§20): choosing where the data lives, with one PC at a time on a shared folder held by a lease; the Companies House watch list and a notice after each check; the vault switch at first run; and the documents that describe them. **No code task here may start before P2.53 is ticked** (`CLAUDE.md`), and none before the owner decision it names (OD-25 to OD-28) is recorded in `07_Onboarding_Corrections.md` §19. P6.31 and P6.32 need only those decisions, so the build order puts them in Stage 0. P6.33 records what P6.1–P6.11 build, so it closes Phase 6 at the end of 4E. Three state fixes (P6.11, P6.17 and P6.23) may be moved into Phase 3 as lettered tasks if the owner chooses when recording OD-25 to OD-28; until then they wait for P2.53 like the rest. Read 07 §15–§20 before any task; its section numbers are cited as §n. A channel is declared, handled and classified in the access matrix in one task (07 §33); where that and its tests would make four code files, the pair is one unit, built on one branch and ticked together once `npm test` passes.

### 6A. The data folder (C1)

- [x] P6.1 Read the data-location pointer and report whether the data root is local or on a network — 45b7545
  - Why: C1.1; 07 §15.4 (option A, the pointer file), §15.6; the owner's request of 28 Oct 2026 (07 §15.2: choose where the data lives)
  - Files: `src/main/app/paths.ts`, `tests/main/app/paths.test.ts` (new, proposed name)
  - Depends on: OD-25, OD-26 (OD-64 lifts the Phase 2 gate)
  - Acceptance: `resolveDataRoot` reads `<appData>\AETERNA CRM\data-location.json` (`{ version: 1, root: string }`) after the `AETERNA_DATA_DIR` override; an absent pointer gives the default root as today; `dataPathsFor` reports `kind: 'local' | 'network'`, `network` for a UNC path or a mapped network drive; the pointer is never read from or written to the database (`app_meta` untouched) or a backup; tests cover the override winning over the pointer, an absent pointer, a UNC root and a local root.
  - Verify: `npm test -- tests/main/app/paths.test.ts`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `feat/data-folder`
  - Commit: `feat(system): read the data-location pointer and report the root's kind`
  - Note: resolveDataRoot reads the data-location.json pointer after the AETERNA_DATA_DIR override (no pointer gives the default root; an unreadable pointer stops start-up rather than open an empty practice), and dataPathsFor reports kind local or network (UNC path or a drive mapped to a share). Gates on 45b7545: typecheck, lint, npm test 1,976 of 1,976 and electron-vite build pass; smoke not run, no screen changed.

- [x] P6.2 Hold a lease on the data folder and open a network root without WAL — 071be2a
  - Why: C1.2; 07 §15.3 items 1–2, §15.6; also required before production HMRC on a shared folder (07 §31 item 11, OD-43)
  - Files: `src/main/app/lease.ts` (new), `src/main/index.ts`, `tests/main/app/lease.test.ts` (new). The journal mode by root kind needs `src/main/db/connection.ts` and `src/main/startup/database.ts` too, five files in all, so it is split into P6.2a (rule 2); step 2's lease lives in `index.ts`, where step 2 runs.
  - Depends on: P6.1, OD-25, OD-26
  - Acceptance: `data-lease.json` in the root holds `{ version: 1, pc, user, since, heartbeat }`; it is written at open, refreshed every minute while the app is open and removed at exit; a lease with a heartbeat under 3 minutes from another PC is fresh and start-up step 2 refuses to open the folder; a stale lease can be taken over only after a confirmation; on a `network` root `openDatabase` is called with `wal: false` (`journal_mode = DELETE`) and `synchronous = FULL`; a local root keeps WAL; the existing set-aside and orphaned-`-wal` rules are unchanged; tests cover write, refresh, release, fresh versus stale, and the journal mode chosen by root kind.
  - Verify: `npm test -- tests/main/app/lease.test.ts`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `feat/data-folder`
  - Commit: `feat(system): hold a lease on the data folder`
  - Note: the journal-mode half of the Acceptance (`wal: false` and `synchronous = FULL` on a network root, WAL kept on a local one, the set-aside and orphaned-`-wal` rules unchanged, and its test) is P6.2a. Until P6.3's window exists, a stale lease is taken over through a plain native question in `index.ts`, and a fresh one stops start-up with the error window naming the PC, the person and since when.
  - Note: Built src/main/app/lease.ts (data-lease.json written at step 2, refreshed every minute, removed at quit; a fresh lease from another PC stops start-up, a stale or unreadable one is taken over only after a confirmation, this PC's own is taken back) and wired it into index.ts. Gates on 071be2a: typecheck, lint, npm test 1,987 of 1,987, electron-vite build and smoke pass. The journal mode by root kind is split into P6.2a (five code files otherwise).

- [x] P6.2a Open a network root without WAL — a7f8983
  - Why: C1.2; 07 §15.3 item 2, §15.6; split from P6.2 (rule 2), which would otherwise change five code files
  - Files: `src/main/db/connection.ts`, `src/main/startup/database.ts`, `tests/main/startup-database.test.ts`
  - Depends on: P6.2, OD-25, OD-26
  - Acceptance: `openDatabase` takes a journal choice; `openPracticeDatabase` opens a `network` root with `journal_mode = DELETE` and `synchronous = FULL` (a database left in WAL by a local run is switched to DELETE), and a `local` root keeps WAL and `synchronous = NORMAL`; the probe, the set-aside and the orphaned-`-wal` rules are unchanged; tests cover the journal mode and `synchronous` chosen by root kind, and a WAL database reopened on a network root.
  - Verify: `npm test -- tests/main/startup-database.test.ts tests/main/connection.test.ts tests/main/connection-set-aside.test.ts`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `feat/data-folder`
  - Commit: `feat(system): drop WAL on network roots`
  - Note: openDatabase takes a journal choice; openPracticeDatabase opens a network root with journal_mode = DELETE and synchronous = FULL (switching a database left in WAL), a local one keeps WAL and NORMAL; 04_TRD and 05_Schema updated. Gates on a7f8983: typecheck, lint, npm test 1,991 of 1,991, electron-vite build and smoke pass.

- [ ] P6.3 Show the "In use on another PC" window at start-up
  - Why: C1.3; 07 §15.3 item 1, §15.5 (start-up window `#/in-use`)
  - Files: `src/main/startup/in-use-window.ts` (new, proposed name), `src/main/index.ts`, `src/renderer/src/InUse.tsx` (new, proposed name)
  - Depends on: P6.2, OD-25, OD-26
  - Acceptance: when the lease is held by another PC, start-up opens the window at `#/in-use` (like `#/unlock`) showing the PC, the person and since when; **Try again** re-reads the lease; **Take over** appears only when the lease is stale and asks for confirmation; **Quit** exits; a fresh lease never offers Take over.
  - Verify: `npm test`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `feat/data-folder`
  - Commit: `feat(system): show the in-use window when another PC holds the data folder`
  - Note: 07 names no test file for this task. The existing unlock window is rendered from `src/renderer/src/components/recovery/UnlockApp.tsx` through `src/renderer/src/App.tsx`, so routing `#/in-use` may need `App.tsx` as a fourth code file; if so, split it into a lettered task (rule 2).

- [ ] P6.4 Declare the data-folder channels in the system contract
  - Why: C1.4; 07 §15.6 (channels), §20 (declaration, handler and classification land together)
  - Files: `src/shared/contracts/system.ts`, `tests/main/access-matrix.test.ts`, `tests/main/licence/handlers.test.ts`; `docs/01_PRD.md` §6.3 — the document edit is not a code file
  - Depends on: P6.1, P1.42, P1.55, OD-25, OD-26
  - Acceptance: `data.location` (read; path, kind local/network, lease), `data.chooseFolder` (write, partner, `allowWhenReadOnly`), `data.relocate` (write, partner, re-auth) and `data.openFolder` (read) are declared with their flags; every name matches `^[a-z][a-zA-Z0-9]*\.[a-z][a-zA-Z0-9]*$`. One unit with P6.5: built on one branch and ticked together after `npm test` passes. The four channels are classified in the access-matrix list; `data.chooseFolder` carries `allowWhenReadOnly` and is added to P1.55's pinned list and to `01_PRD.md` §6.3; `tests/contract.test.ts` is not edited and passes unchanged once P6.5 is done.
  - Verify: `npm test -- tests/contract.test.ts tests/main/access-matrix.test.ts tests/main/licence/handlers.test.ts` (passes only once P6.5 is done), `npm run typecheck`, `npm run lint`
  - Branch: `feat/data-folder`
  - Commit: `feat(system): declare the data-folder channels`
  - Note: 07 §20 lists `tests/contract.test.ts`; §33 (applied here by C14.6) replaces it with the access-matrix and read-only lists. `system.openDataFolder` already exists (`src/shared/contracts/system.ts:80`): reuse it for **Open the folder** instead of declaring `data.openFolder`, or retire it in this task; decide when the task starts.

- [ ] P6.5 Handle the data-folder channels and move the data folder
  - Why: C1.5; 07 §15.4 (option A: move and relaunch as a restore does), §15.6, §15.7 (audited)
  - Files: `src/main/ipc/system.ts`, `src/main/app/relocate.ts` (new, proposed name), `tests/main/app/relocate.test.ts` (new, proposed name)
  - Depends on: P6.2, P6.4, OD-25, OD-26
  - Acceptance: `data.relocate` moves the `aeterna.db` set, `documents\` and `backups\` (unless backups are elsewhere), writes `data-location.json`, records an audit entry `data.relocate` with from and to and no secrets, and relaunches through the restore relaunch path (`backup.restartToRestore`); with `adopt: true` it points at a folder that already holds a practice instead of moving; it refuses a folder that is not writable or whose lease is fresh; the key file is never copied onto a network root (OD-26 (a)); the Chromium profile, logs and crash reports stay local; tests cover move, adopt, not writable and in use. One unit with P6.4: built on one branch and ticked together after `npm test` passes.
  - Verify: `npm test -- tests/main/app/relocate.test.ts tests/contract.test.ts`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `feat/data-folder`
  - Commit: `feat(system): move the data folder and relaunch`

- [ ] P6.6 Add wizard step 0 "Where the data lives"
  - Why: C1.6; 07 §15.5 (wizard step 0, three cards and the step's states)
  - Files: `src/renderer/src/screens/setup/steps.ts`, `src/renderer/src/screens/setup/DataStep.tsx` (new, proposed name), `src/renderer/src/screens/setup/useDataLocation.ts` (new, proposed name)
  - Depends on: P6.5, OD-25, OD-26
  - Acceptance: the step comes before Firm details, only while `setupNeeded` and only to the first partner-to-be; cards *This PC (recommended)* (**Continue**), *A folder you choose* (**Choose a folder…** → `data.chooseFolder` → "Move the data folder and restart?" → `data.relocate` → relaunch) and *Both* (**Choose the backup folder…** → `backup.chooseFolder`, then **Continue**), with 07 §15.5's copy, including "One PC at a time can use it; the key stays on this PC."; states `Loading` "Reading where the data is…", `LoadProblem` "The data folder couldn't be read", a practice already there ("A practice's data is already here. Open it instead?" → `data.relocate` with `adopt: true`, then the unlock window if the key file is missing), folder not writable, and folder in use ("In use on *PC-NAME* since 09:12. Try again when it has closed the app."); every call sits in `useDataLocation.ts`, the step is visual only.
  - Verify: `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `feat/data-folder`
  - Commit: `feat(setup): add the "Where the data lives" step`
  - Note: step 0 also needs a `'data'` id in `SETUP_STEP_IDS` (`src/shared/contracts/auth.ts:306`) and its state and resume rule in `src/main/auth/setup-state.ts` (`setupProgressStates`, `setupResumeAt`), which 07 §20 does not list. With them this task touches five code files, so the id and its state go in a lettered task before P6.6, raised when it starts (rule 2).

- [ ] P6.6a Test step 0 and visit it in the smoke run
  - Why: C1.6a; 07 §15.5
  - Files: `tests/renderer/auth/data-step.test.tsx` (new, proposed name), `e2e/smoke.mjs`
  - Depends on: P6.6, OD-25, OD-26
  - Acceptance: tests render the three cards and each state of 07 §15.5 (loading, load problem, practice already here, not writable, in use) and check that *A folder you choose* confirms before `data.relocate`; `e2e/smoke.mjs` visits the step.
  - Verify: `npm test -- tests/renderer/auth/data-step.test.tsx`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `feat/data-folder`
  - Commit: `test(setup): cover the "Where the data lives" step`

- [ ] P6.7 Add "The data folder" block to Settings → Backups
  - Why: C1.7; 07 §15.4 (the Settings block from option C as the later path), §15.5
  - Files: `src/renderer/src/screens/settings/BackupsSection.tsx`, `src/renderer/src/screens/settings/DataFolderBlock.tsx` (new, proposed name), `tests/renderer/backup/screens.test.tsx`
  - Depends on: P6.5, OD-25, OD-26
  - Acceptance: partners see the current path, a *This PC* / *Shared folder* badge, **Move the data folder…** (the same dialog and relaunch as step 0) and **Open the folder** (`data.openFolder`); in the read-only state the block is shown with its buttons off; the test covers both badges and the read-only state. The block's calls go through `useDataLocation.ts` (P6.6); `DataFolderBlock.tsx` is visual only.
  - Verify: `npm test -- tests/renderer/backup/screens.test.tsx`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `feat/data-folder`
  - Commit: `feat(backup): show and move the data folder in Settings`

- [ ] P6.8 Document sharing the data folder between PCs, one at a time
  - Why: C1.8; 07 §15.3 (items 3 and 6), §15.7
  - Files: `docs/ADMIN-GUIDE.md` (§10a "Sharing the data folder between PCs, one at a time", the licence note), `docs/legal/PRIVACY-NOTICE.md` (only if OD-26 (b)) — documentation only
  - Depends on: P6.7, OD-25, OD-26
  - Acceptance: §10a says "one PC at a time" in those words, how the second PC is given the key from the recovery sheet through the unlock window, that background jobs run on the PC holding the lease, and that a licence key bound to one machine code binds one PC (an unbound key or one per PC is needed); if OD-26 (b) is chosen, the privacy notice and `ADMIN-GUIDE.md` §8 say that anyone with the share can open the database; `git diff --name-only` shows only `docs/**`.
  - Verify: `git diff --name-only`
  - Branch: `docs/data-folder-guide`
  - Commit: `docs(guide): explain sharing the data folder one PC at a time`

### 6B. Companies House watch (C2)

- [ ] P6.11 Reconcile the check's counts and record what it updated
  - Why: C2.1; 07 §16.1 ("To verify, not assumed": 262 checked beside 196 companies), §16.3 item 3, §16.4; a state fix (07 §20)
  - Files: `src/shared/contracts/integrations.ts`, `src/main/integrations/companies-house/service.ts`, `tests/main/integrations/service.test.ts`
  - Depends on: or a Phase 3 place if the owner moves this state fix there (07 §20) (OD-64 lifts the Phase 2 gate)
  - Acceptance: a test proves `checked` equals the companies due at the run's start (`companiesDue`) and that the status line says both counts when `checked` ≠ `companies` ("262 checked, 196 watched now"); `ChLastRun` gains `clientsUpdated: number` and `notFound: number`, written in the `finally` block that writes `last_run`; older stored values read as 0; the status line names what was updated ("Checked 196 companies at 11:16 on 28 Oct; 181 changes found; 12 client statuses updated; 0 not found.").
  - Verify: `npm test -- tests/main/integrations/service.test.ts`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `fix/ch-check-counts`
  - Commit: `fix(integrations): reconcile the Companies House check counts`

- [ ] P6.12 Query the flagged and not-found companies
  - Why: C2.2; 07 §16.2 (Red flags and Not found tabs), §16.4; GAP-16 (red flags have no list)
  - Files: `src/main/integrations/companies-house/watch.ts`, `src/shared/contracts/integrations.ts`, `tests/main/integrations/watch.test.ts`
  - Depends on: P6.11, OD-27 (OD-64 lifts the Phase 2 gate)
  - Acceptance: `companiesHouse.flagged` (read; `{ limit? }`) returns every watched company with a red flag as last seen — client, company, the flags in words (`profileRedFlags`), since when, the client's status in the app — from `ch_company_state` joined to live clients; `companiesHouse.notFoundList` (read) returns the companies the check could not find with the number as held; both are `kind: 'read'`, manager and above, staff limited to their own clients through `clientScopeSql`; no migration and no "seen" state; tests cover a flagged company, a former client left out and staff scoping. One unit with P6.12a: built on one branch and ticked together after `npm test` passes.
  - Verify: `npm test -- tests/main/integrations/watch.test.ts tests/contract.test.ts` (passes only once P6.12a is done), `npm run typecheck`, `npm run lint`
  - Branch: `feat/ch-watch`
  - Commit: `feat(integrations): list flagged and not-found companies`

- [ ] P6.12a Handle the two watch channels
  - Why: C2.2a; 07 §16.4, §20 (declaration and handler land together)
  - Files: `src/main/ipc/integrations.ts`, `tests/main/integrations/handlers.test.ts`, `tests/main/access-matrix.test.ts`
  - Depends on: P6.12, P1.42, OD-27 (OD-64 lifts the Phase 2 gate)
  - Acceptance: handlers for `companiesHouse.flagged` and `companiesHouse.notFoundList` with their contract flags; handler tests cover a manager, a partner and staff scoped to their own clients. One unit with P6.12: built on one branch and ticked together after `npm test` passes. Both channels are classified in the access-matrix list as client-scoped reads; `tests/contract.test.ts` is not edited and passes unchanged.
  - Verify: `npm test -- tests/main/integrations/handlers.test.ts tests/main/access-matrix.test.ts tests/contract.test.ts`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `feat/ch-watch`
  - Commit: `feat(integrations): handle the Companies House watch channels`
  - Note: 07 §20 lists `tests/contract.test.ts`; §33 (applied by C14.6) puts the access-matrix list in its place.

- [ ] P6.13 Notify managers when a Companies House check finishes
  - Why: C2.3; 07 §16.3 item 1; GAP-17 (no confirmation after a check)
  - Files: `src/main/integrations/companies-house/service.ts`, `src/main/access/notify.ts` (only if a kind registry exists by then), `tests/main/integrations/service.test.ts`
  - Depends on: P6.11, OD-27 (OD-64 lifts the Phase 2 gate)
  - Acceptance: the `finally` block that writes `last_run` sends a notification of kind `companiesHouse.checkFinished` to managers, dedupe key `companiesHouse.checkFinished:<finishedAt>`, severity `info` when nothing changed, `warning` when red flags were found and `danger` when the check stopped; the title gives the counts ("Companies House check done: 196 companies, 3 changes, 1 red flag"), the body says what was updated ("Company statuses brought in line for 2 clients; 1 company not found."), and the route is `companiesHouseWatch`; tests cover each severity and that one run sends one notification.
  - Verify: `npm test -- tests/main/integrations/service.test.ts`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `feat/ch-check-finished`
  - Commit: `feat(integrations): notify when a Companies House check finishes`

- [ ] P6.14 Add the Companies House watch screen with the Red flags tab
  - Why: C2.4; 07 §16.2; GAP-16
  - Files: `src/renderer/src/navigation/routes.ts`, `src/renderer/src/screens/companies-house/WatchScreen.tsx` (new, proposed name), `src/renderer/src/screens/companies-house/useWatch.ts` (new, proposed name)
  - Depends on: P6.12a, OD-27 (OD-64 lifts the Phase 2 gate)
  - Acceptance: route `companiesHouseWatch` ("Companies House", group *clients*, managers and partners; staff see only their own clients' rows); every call is in `useWatch.ts` and the screen is visual only; the header shows the status line, the four tiles, **Check every client company now** (the same mutation) and a *Last check* line; the Red flags tab (default) lists `companiesHouse.flagged` rows with **Open client** (Companies House tab), **Update from Companies House** (the existing dialog) and **Open Risk**; empty "No red flags as last seen", error "The Companies House watch couldn't be read", loading "Reading the Companies House watch…"; under OD-27 (a) the screen shows "n clients differ from the register" with the existing dialog to apply the rest.
  - Verify: `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `feat/ch-watch`
  - Commit: `feat(integrations): add the Companies House watch screen`

- [ ] P6.15 Add the Changes and Not found tabs
  - Why: C2.5; 07 §16.2
  - Files: `src/renderer/src/screens/companies-house/ChangesTab.tsx` (new, proposed name), `src/renderer/src/screens/companies-house/NotFoundTab.tsx` (new, proposed name), `src/renderer/src/screens/companies-house/WatchScreen.tsx`
  - Depends on: P6.14, OD-27 (OD-64 lifts the Phase 2 gate)
  - Acceptance: Changes lists `ch_changes` newest first with red flags first through the existing `companiesHouse.changes`, with filters for period (today, 7, 30, 90, 365 days), red flags only, category and client, and **Open client**; Not found lists `companiesHouse.notFoundList` with **Open client** (Registers tab) and **Search the register**; empty states "No changes in this period" and "Every client company was found".
  - Verify: `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `feat/ch-watch`
  - Commit: `feat(integrations): add the Changes and Not found tabs`

- [ ] P6.15a Test the watch screen and visit every tab in the smoke run
  - Why: C2.5a; 07 §16.2
  - Files: `tests/renderer/integrations/watch.test.tsx` (new, proposed name), `e2e/smoke.mjs`
  - Depends on: P6.15, OD-27 (OD-64 lifts the Phase 2 gate)
  - Acceptance: tests cover each tab's rows, empty, error and loading states and the row actions; the smoke run reaches `main[data-route] h1` on `companiesHouseWatch` and opens every tab.
  - Verify: `npm test -- tests/renderer/integrations/watch.test.tsx`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `feat/ch-watch`
  - Commit: `test(integrations): cover the Companies House watch screen`

- [ ] P6.16 Link to the watch screen from Settings, Today and Go to…
  - Why: C2.6; 07 §16.2 (entry points)
  - Files: `src/renderer/src/screens/settings/CompaniesHouseSection.tsx`, `src/renderer/src/screens/activity/TodayTab.tsx`, `src/renderer/src/navigation/routes.ts`
  - Depends on: P6.14, OD-27 (OD-64 lifts the Phase 2 gate)
  - Acceptance: the *Red flags* and *Not found* tiles in Settings → Companies House become buttons that open the screen, with a **See the red flags** button under the status line; the Activity → Today panel's footer gets **See every change**; Go to… (Ctrl K) lists the screen through its keywords.
  - Verify: `npm test`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `feat/ch-watch`
  - Commit: `feat(integrations): link to the Companies House watch screen`

- [ ] P6.17 Toast when a Companies House check finishes
  - Why: C2.7; 07 §16.3 item 2; GAP-17; a state fix (07 §20: the start already toasts)
  - Files: `src/renderer/src/screens/settings/CompaniesHouseSection.tsx`, `src/renderer/src/screens/activity/TodayTab.tsx`, `tests/renderer/references/screens.test.tsx`
  - Depends on: P6.11 (OD-64 lifts the Phase 2 gate)
  - Acceptance: when `companiesHouse.checkProgressed` goes from running to `null`, Settings → Companies House and Today show `toast.success('The check finished', { description })` with the same counts as the status line; no toast when it was never running.
  - Verify: `npm test -- tests/renderer/references/screens.test.tsx`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `fix/ch-finish-toast`
  - Commit: `fix(integrations): toast when the Companies House check finishes`
  - Note: 07 names no test file. Only the Settings toast is covered by a renderer test; a Today test would be a fourth code file, so the Today toast is checked in the smoke run or split into a lettered task.

- [ ] P6.17a Check every client company at each start and every four hours
  - Why: OD-66 (the owner, 2 Nov 2026: Companies House is read "on every run"). The check looks once an hour but takes only companies not checked in the last 20 hours (`src/main/integrations/companies-house/watch.ts:96-97`, `service.ts:52-53`), so a restart within a day fetches nothing
  - Files: `src/main/integrations/companies-house/watch.ts`, `src/main/integrations/companies-house/service.ts`, `tests/main/integrations/watch.test.ts`
  - Depends on: P6.11, OD-27, OD-66
  - Acceptance: at the first look after start a company is due when its last check is over an hour old, and after that when it is over four hours old; the hourly look, the stream and what a check may change (OD-27: the company status; every profile change saved) are as before; the pacing keeps within Companies House's limit for 2,000 companies; tests: a restart 90 minutes after a check takes the company, one 30 minutes after doesn't, and a look 3 hours after the start look doesn't, 5 hours after does.
  - Verify: `npm test -- tests/main/integrations`
  - Branch: `feat/ch-watch-cadence`
  - Commit: `feat(integrations): check every client company at each start and every four hours`

### 6C. The vault at first run (C3)

- [ ] P6.21 Ask about the government sign-in switch in the Vault step
  - Why: C3.1; 07 §17.2 option (b), §19 OD-28, revisited by 07 §31 item 4 and OD-34; GAP-18 (the two gates at first run)
  - Files: `src/renderer/src/screens/setup/VaultStep.tsx`, `src/renderer/src/screens/setup/useVaultStep.ts` (new, proposed name), its test (07 names no file; proposed `tests/renderer/auth/vault-step.test.tsx` (new, proposed name), beside P6.6a's)
  - Depends on: P2.53, OD-28, OD-34
  - Acceptance: the Vault step gains the same `Toggle` and confirmation copy as Settings → Vault; its default is as OD-28 decides (default off if OD-34 is accepted with the HMRC integration); the choice is saved through `vault.setGovernmentSignIn` when the step continues, and the audit log records the partner's choice as it does today; every call is in `useVaultStep.ts`; the test covers the default, a change and the save on Continue.
  - Verify: `npm test -- tests/renderer/auth/vault-step.test.tsx`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `feat/vault-step-switch`
  - Commit: `feat(setup): ask about stored government sign-ins in the Vault step`

- [ ] P6.22 Pause the vault's idle lock while the wizard is open
  - Why: C3.2; 07 §17.2 companion 2
  - Files: `src/main/references/vault.ts`, `src/main/ipc/auth.ts`, `tests/main/references/vault.test.ts`
  - Depends on: P2.53, OD-28
  - Acceptance: the vault's idle check takes a `paused` flag, set while `setup.status` reports the wizard not finished, so a long import does not end with a locked vault; the lock resumes at `setup.finish`; the inline unlock in the passwords panel stays as the fallback; tests cover no lock after more than `VAULT_IDLE_MINUTES` while paused and the lock after the idle time once resumed.
  - Verify: `npm test -- tests/main/references/vault.test.ts`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `feat/vault-wizard-idle`
  - Commit: `feat(references): keep the vault open while the wizard runs`

- [ ] P6.23 Say in the import step how logins reach the vault
  - Why: C3.3; 07 §17.2 companions 1 and 3; GAP-18; a state fix (07 §20)
  - Files: `src/renderer/src/screens/setup/ImportStep.tsx`, `src/renderer/src/screens/import/PasswordsPanel.tsx`, `tests/renderer/import/screens.test.tsx`
  - Depends on: P3.111a, OD-28, and P2.53 or a Phase 3 place if the owner moves this state fix there (07 §20)
  - Acceptance: `ImportStep.tsx` reads "Passwords are loaded into the vault in the same step, once the practice's switch is on and each client's permission is recorded; they never go into the records."; the passwords panel's first line reads "Logins are loaded into the vault, after this practice's switch is on and each client's permission is on record. Both can be done here."; *Record permission for n clients* stays the one-step path; the tests assert both lines.
  - Verify: `npm test -- tests/renderer/import/screens.test.tsx`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `fix/import-passwords-copy`
  - Commit: `fix(import): explain the two gates for loading logins`

### 6D. Documents (C5)

- [ ] P6.31 Add Part B's stories, the shared-folder row and the gaps to the PRD
  - Why: C5.1; 07 §15–§17, §19 (OD-25)
  - Files: `docs/01_PRD.md` — documentation only
  - Depends on: OD-25, OD-26, OD-27, OD-28
  - Acceptance: US-SYS stories for the data folder and US-INT stories for the watch screen and the check notice; the §7 row for the shared folder reworded per OD-25 ("one PC at a time"); GAP-16 (red flags have no list), GAP-17 (no confirmation after a check) and GAP-18 (the two gates at first run) added; `git diff --name-only` shows only `docs/**`.
  - Verify: `git diff --name-only`
  - Branch: `docs/part-b-documents`
  - Commit: `docs(prd): add the data folder, watch screen and first-run vault stories`

- [ ] P6.32 Add Part B's screens and dialogs to the app flow
  - Why: C5.2; 07 §15.5, §16.2, §17.2
  - Files: `docs/02_AppFlow.md` — documentation only
  - Depends on: OD-25, OD-26, OD-27, OD-28
  - Acceptance: §3 step 2 gains the pointer, the lease and `#/in-use`; §5 gains step 0; §10 and §11 gain `companiesHouseWatch`; §12 gains the Backups block and the Vault step switch; §13 gains the relocate and take-over dialogs; `git diff --name-only` shows only `docs/**`.
  - Verify: `git diff --name-only`
  - Branch: `docs/part-b-documents`
  - Commit: `docs(appflow): add the data folder, watch screen and vault step`

- [ ] P6.33 Record the lease, network roots and check fields in the TRD, schema and guide
  - Why: C5.3; 07 §15.3, §15.6, §16.3–§16.4
  - Files: `docs/04_TRD.md`, `docs/05_Schema.md`, `docs/ADMIN-GUIDE.md`, `docs/PASSES.md` — documentation only
  - Depends on: OD-25, OD-26, P6.8, P6.11
  - Acceptance: `04_TRD.md` gains the lease and the WAL rule (no WAL on a network root); `05_Schema.md` §2.1 covers network roots and §6.11 the `last_run` fields `clientsUpdated` and `notFound`; `ADMIN-GUIDE.md` §10a matches P6.8; `PASSES.md` gets an entry as each Phase 6A–6C task lands; `git diff --name-only` shows only `docs/**`.
  - Verify: `git diff --name-only`
  - Branch: `docs/part-b-records`
  - Commit: `docs(trd): record the data-folder lease and Companies House run fields`

---

## Phase 7 — Deadline corrections: the workbook's periods, the year in progress, roll-forward, stops and deadlines by hand (after P2.53)

Part C's deadline work in `docs/07_Onboarding_Corrections.md`: the workbook corrections C6 (§21–§24, DC-1 to DC-20) and the OD-46 design C15 (§36), decided by the owner on 31 Oct 2026. It stores next year's accounts, Corporation Tax and Self Assessment deadlines now and shows them, puts the next deadline on the list when one is filed while the company stays active, lets a person stop deadlines or add and change one by hand, and lets them change the accounting period. It also adds the read-only health checks.

**Gate.** Every task waits for P2.53 (`CLAUDE.md`), with one exception the owner may choose. If OD-29 (a) is recorded, the corrections that fix today's behaviour may run before P2.53, because they stop data loss in a practice that is already using the app. Those corrections are C6.1–C6.11 without C6.1a and C6.3b, C6.14–C6.14b, C6.17, C6.18, C6.18a, C6.18d and C6.19. If OD-55 (a) is also recorded, C15.1–C15.7 (except C15.5c and C15.6b) and C15.13 join them. Their entries read "P2.53, or OD-29 (a) with P8.107" (or OD-55). P8.107 is the documentation task that names them in `CLAUDE.md` as the allowed exception to the feature freeze. It is the one task in a later phase that an earlier task may depend on: it changes only `CLAUDE.md` and `.cursorrules`, and is done as soon as the owner records OD-29 (a). If the owner prefers, the early set can be renumbered as Phase 3 correction tasks when P8.107 lands.

**Before a task starts.** Each task cites GAP-19, which 07 §21 to §24 describe and P8.101 adds to `01_PRD.md`; a task does not wait for P8.101 to cite it. The statutory readings in §36 (CA 2006 s391–s392, s442, s853A; CTA 2009 s10 and s12) are signed off under OD-54 before P7.27 and P7.46 start.

**Order.** Tasks are listed in id order. Where one depends on a task listed after it (P7.20 on P7.28, P7.32 on P7.41b), do the dependency first, even on a shared branch.

**One-unit pairs.** P7.23/P7.23a, P7.26/P7.26a and P7.28/P7.28a change behaviour that existing tests pin. Each pair is built on one branch and ticked together once `npm test` passes. The deadline engine has one writer, `applyFacts`, which writes through `planDeadlineChanges` (`src/shared/domain/deadline-plan.ts`, created by P7.22). A deadline that a person has touched, or that is overdue, is retired rather than deleted (§36.3).

### 7A. Deadline corrections from the workbook (C6)

- [ ] P7.1 Read the workbook's VAT periods text with one stagger parser
  - Why: C6.1; 07 §24 item 1, §23.2; DC-1, DC-2; GAP-19. The importer matches a pattern list that accepts months only in the stagger's own order and reads `\b1\b`–`\b3\b` inside month lists (`src/main/import/core/project.ts:126-139`)
  - Files: `src/shared/domain/vat-stagger.ts` (new, proposed name), `tests/shared/compliance/vat-stagger.test.ts` (new, proposed name), `src/main/import/core/project.ts`
  - Depends on: P2.53, or OD-29 (a) with P8.107
  - Acceptance: a pure `parseVatStagger(text)` reads every month name or number in any order and maps the set by month mod 3 (0 → stagger 1, 1 → 2, 2 → 3); it accepts "stagger N" and a bare N; it treats "Qn" and a single month as ambiguous (to be settled by the period ends, P7.2); it matches "monthly" and "annual" only when no months are present; the spelling table in the test covers the DC-1 and DC-2 cases ("Jan/Apr/Jul/Oct" → 2, "Feb/May/Aug/Nov" → 3, "Jun/Sep/Dec/Mar" → 1, "3,6,9,12" → 1, "1,4,7,10" → 2, "2,5,8,11" → 3, "Stagger 1 – annual review" → 1, "Monthly" → monthly) and the single-month and "Qn" cases as ambiguous; `project.ts` uses it in place of its pattern list; the existing fixture's "Stagger 1 (Mar/Jun/Sep/Dec)" and "Monthly" still map as before.
  - Verify: `npm test -- tests/shared/compliance/vat-stagger.test.ts tests/main/import/workbook.test.ts`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `fix/vat-stagger`
  - Commit: `fix(import): read the VAT periods text with one stagger parser`

- [ ] P7.1a Add a VAT periods column to the paste import
  - Why: C6.1a; 07 §24 item 1 (an addition, not a fix; outside OD-29's set)
  - Files: `src/shared/contracts/clients.ts` (`IMPORT_FIELDS`, labels, headings), `src/main/records/clients/paste-import.ts`, `tests/main/clients/registers.test.ts`
  - Depends on: P7.1, P2.53
  - Acceptance: `IMPORT_FIELDS` gains a VAT periods field with its label and accepted headings; the paste import reads the column with `parseVatStagger()` and sets the client's stagger; text it cannot read, or an ambiguous value, does not set a stagger; the test pastes a calendar-order spelling and gets the right stagger.
  - Verify: `npm test -- tests/main/clients/registers.test.ts`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `feat/paste-import-vat-periods`
  - Commit: `feat(clients): read a VAT periods column in the paste import`

- [ ] P7.2 Settle the stagger from the workbook's VAT period ends, and raise the stagger findings
  - Why: C6.2; 07 §24 items 1–2, §23.2; DC-1, DC-4; GAP-19. The `PERIOD_END` dates are imported but never used, and a blank or "TBC" first `STAGGER` cell wins (`src/main/import/adapters/master-workbook.ts:476-489`)
  - Files: `src/main/import/adapters/master-workbook.ts`, `src/main/import/core/project.ts`, `tests/main/import/workbook.test.ts`
  - Depends on: P7.1; P2.53, or OD-29 (a) with P8.107
  - Acceptance: after the VAT sheet and the calendar are read, the months of the client's VAT period ends settle the stagger: one residue across at least two periods gives that stagger; consecutive months give monthly; a single period end with the next 12 months later gives annual; precedence is the period-end evidence, then the text (HMRC's obligations rank above both once connected, Phase 8); text the parser cannot read raises a warning finding `vat_stagger_unreadable` on field `STAGGER`; where the text and the period ends disagree the period ends win and a warning finding `vat_stagger_conflict` is raised; both show in the preview and the data-issues register; tests: a blank stagger with period ends 31 Mar and 30 Jun gives stagger 1; an unreadable text with no period ends raises `vat_stagger_unreadable`; a text contradicting the period ends raises `vat_stagger_conflict` and takes the period ends.
  - Verify: `npm test -- tests/main/import/workbook.test.ts`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `fix/vat-stagger`
  - Commit: `fix(import): settle the VAT stagger from the workbook's period ends`

- [ ] P7.3 Switch on the VAT service from the workbook's evidence
  - Why: C6.3; 07 §24 item 3, §23.2, §23.4 H2 and H2b; DC-3; GAP-19. Services come only from `SVC_*` ticks (`master-workbook.ts:220-229`, `src/main/import/adapters/master-workbook.vocab.ts:130-153`)
  - Files: `src/main/import/adapters/master-workbook.ts`, `src/main/import/adapters/master-workbook.vocab.ts`, `tests/main/import/workbook.test.ts`
  - Depends on: P7.2; P2.53, or OD-29 (a) with P8.107
  - Acceptance: the `vat` service is running when the VAT sheet has a VAT number, a period ending in the last 15 months, or an open calendar VAT row, unless `SVC_VAT` is explicitly N, `HISTORIC_MODULES` lists VAT, or the client is no longer a client; a VAT number with VAT in `HISTORIC_MODULES` raises a warning finding instead of switching it on; each derived service is an info finding shown in the preview; an `SVC_*` value the vocabulary does not know becomes an `unknown_value` finding instead of being dropped; `mtd_income_tax` is never derived; tests cover each evidence route, both exceptions, the H2b warning and an unknown `SVC_VAT` value.
  - Verify: `npm test -- tests/main/import/workbook.test.ts`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `fix/import-service-evidence`
  - Commit: `fix(import): switch on the VAT service from the workbook's evidence`

- [ ] P7.3b Derive P11D, partnership, trust and CIS services from the workbook's evidence
  - Why: C6.3b; 07 §24 item 3, §23.2, §23.4 H7; DC-10. These create recurring deadlines the import never made, so this is new capability (OD-29)
  - Files: `src/main/import/adapters/master-workbook.ts`, `src/main/import/adapters/master-workbook.vocab.ts`, `tests/main/import/workbook.test.ts`
  - Depends on: P7.3; P2.53, or OD-29 (a) with P8.107 only if the owner accepts C6.3b as a fix
  - Acceptance: calendar P11D rows give `p11d`; a partnership or LLP with SA or partnership-return rows gives `partnership_return`; a trust likewise gives `trust_return`; a running PAYE scheme with CIS subcontractors gives `cis`; each derived service is an info finding in the preview; tests: the fixture's imported P11D 2025-26 client gains `p11d`, and one case for each of the other three.
  - Verify: `npm test -- tests/main/import/workbook.test.ts`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `feat/import-service-evidence-recurring`
  - Commit: `feat(import): derive P11D, partnership, trust and CIS services from evidence`

- [ ] P7.4 Say when a client has VAT evidence but no VAT service
  - Why: C6.4; 07 §24 item 4, §23.2; DC-3; GAP-19. The "cannot work out" note checks only clients that already have the service (`src/shared/domain/deadlines.ts:743-746`); `src/main/records/compliance/facts.ts:184-197` maps only today's fields
  - Files: `src/shared/domain/deadlines.ts`, `src/main/records/compliance/facts.ts`, `tests/shared/compliance/deadlines.test.ts`
  - Depends on: P2.53, or OD-29 (a) with P8.107
  - Acceptance: `DeadlineFacts` gains `vatNumber` and `hasVatHistory`, filled by `deadlineFacts()`; a client with either and no active `vat` service gets the "cannot work out" note "VAT number or VAT history on file but no VAT service (fix: services)"; a client with the service, or with neither fact, gets no such note; tests for each case.
  - Verify: `npm test -- tests/shared/compliance/deadlines.test.ts tests/main/compliance`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `fix/vat-evidence-note`
  - Commit: `fix(compliance): say when VAT evidence has no VAT service`

- [ ] P7.4a Add the same onboarding gap
  - Why: C6.4a; 07 §24 item 4; DC-3; GAP-19. The onboarding gaps check only clients that already have the service (`src/main/records/compliance/onboarding.ts:46`, `:144-145`)
  - Files: `src/main/records/compliance/onboarding.ts`, `tests/main/compliance/onboarding.test.ts`
  - Depends on: P7.4; P2.53, or OD-29 (a) with P8.107
  - Acceptance: a live client with a VAT number or VAT history and no active `vat` service appears in the onboarding gaps with the same wording as P7.4's note; a client with the service does not; test for both.
  - Verify: `npm test -- tests/main/compliance/onboarding.test.ts`, `npm run typecheck`, `npm run lint`
  - Branch: `fix/vat-evidence-note`
  - Commit: `fix(compliance): list VAT evidence with no VAT service as an onboarding gap`

- [ ] P7.5 Keep calendar CT-payment and re-declaration rows unless the rules make the same key
  - Why: C6.5; 07 §24 item 5, §23.2; DC-11; GAP-19. Open rows are dropped "for the rules" even when the rules cannot make them (`master-workbook.ts:714-718`, `:829`)
  - Files: `src/main/import/adapters/master-workbook.ts`, `src/main/import/core/project.ts`, `tests/main/import/workbook.test.ts`
  - Depends on: P7.3; P2.53, or OD-29 (a) with P8.107
  - Acceptance: an open CT-payment or re-declaration calendar row is dropped only when the rules will produce the same key (the same service active, the year end or duties start date present, the same period end); otherwise it is imported, with a warning finding naming what to add; the import report no longer says the rules will handle a row they cannot make; tests: a CT-payment row for a client with no CT service or year end is imported with the finding; one the rules make is still dropped.
  - Verify: `npm test -- tests/main/import/workbook.test.ts`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `fix/import-calendar-rows`
  - Commit: `fix(import): keep calendar rows the rules cannot make`

- [ ] P7.6 Keep one row per obligation when the rules key it to a register
  - Why: C6.6; 07 §24 item 6, §23.2, §23.4 H8; DC-12; GAP-19. Generated rows carry `payroll:<scheme>` or `pension:<scheme>`, imported rows `''` (`src/main/records/compliance/deadlines.ts:441`, `:460`, `:502`)
  - Files: `src/main/records/compliance/deadlines.ts`, `tests/main/compliance/deadlines.test.ts`
  - Depends on: P2.53, or OD-29 (a) with P8.107
  - Acceptance: before inserting a register-keyed row (`payroll:n`, `pension:n`), `applyFacts` adopts a stored row of the same kind and period end with source `''` when the client has exactly one such scheme, and sets that row's source instead of adding a second row; with two schemes nothing is adopted; tests: one scheme and an imported payroll year end give one row with source `payroll:n`; two schemes leave the imported row as it is; a second run changes nothing.
  - Verify: `npm test -- tests/main/compliance/deadlines.test.ts`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `fix/deadline-one-row`
  - Commit: `fix(compliance): adopt the imported row instead of adding a second one`

- [x] P7.7 Work confirmation statements out from the last made-up-to date — cc9be41
  - Why: C6.7; 07 §24 item 7, §23.2, §36.4; DC-9; GAP-19. Confirmation statements follow the incorporation anniversary (`src/shared/domain/deadlines.ts:509-530`)
  - Files: `src/shared/domain/deadlines.ts`, `tests/shared/compliance/deadlines.test.ts`; and `tests/main/compliance/deadlines.test.ts`, which reads the rules version from `DEADLINE_RULES_VERSION` instead of writing it out, so that P7.7c's bump changes three code files (the bump itself moved to P7.7c: the version is written out in three test files, and the bump with these rules would have changed four, plan rule 2)
  - Depends on: OD-29 (a), P8.107 (OD-64 lifts the Phase 2 gate)
  - Acceptance: `DeadlineFacts` gains `csMadeUpTo`; when it is set the next confirmation statement is made up to one year after it, otherwise the incorporation anniversary is used as today; the order that fills `csMadeUpTo` is §24 item 7 (Companies House's `cs_last_made_up_to` when fresh, then the workbook's `LAST_STATEMENT_DATE`, then incorporation; P7.25c later makes the first step "the later of" it and the latest filed row's period end); accounts gain the cross-check against Companies House's `accounts_next_due`; `DEADLINE_RULES_VERSION` is bumped; tests: a company whose made-up-to date moved gets its statement on the new cycle, not the anniversary.
  - Verify: `npm test -- tests/shared/compliance/deadlines.test.ts tests/main/compliance`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `fix/cs-made-up-to`
  - Commit: `fix(compliance): work confirmation statements out from the last made-up-to date`
  - Note: 07 says the workbook's `LAST_STATEMENT_DATE` "is read but never stored" (DC-9) and that C6.7 needs "no schema change", but no C6.7–C6.7b file stores it or passes it on; how the workbook step of the order is reached is not specified. "When fresh" is not defined either.
  - Note: DeadlineFacts gains csMadeUpTo: each confirmation statement is made up to the end of the review period after the one before (s853A, nextConfirmationDate), from it; without it, the anniversary of incorporation as before. confirmationMadeUpTo() fills it in §24 item 7's order (Companies House while fresh, taken as checked under 30 days ago from §36.7, then the workbook's LAST_STATEMENT_DATE, then none), and the accounts carry a cross-check against Companies House's accounts_next_due in their basis, the rules' date standing (OD-27 (a)); tests/main/compliance/deadlines.test.ts now reads the rules version from the constant. Gates on cc9be41: typecheck, lint, npm test 1,581 of 1,581 and electron-vite build pass; no screen changed, so no smoke. Left: the version bump, split into P7.7c (four code files with it); reaching the workbook's date and Companies House's is P7.7a and P7.7b.

- [x] P7.7c Bump the deadline rules version for the made-up-to cycle — 63632d1
  - Why: C6.7; 07 §24 item 7 ("The rules change bumps `DEADLINE_RULES_VERSION`"); DC-9; GAP-19. P7.7 changed the confirmation statement rule and added the accounts cross-check (`src/shared/domain/deadlines.ts`) without the bump: the version is written out in `tests/shared/compliance/deadlines.test.ts` (which pins it), `tests/shared/compliance/deadline-plan.test.ts` (its golden cases) and `tests/main/compliance/deadlines.test.ts`, so the bump with P7.7's rules would have changed four code files (plan rule 2). P7.7 made the third read it from the constant.
  - Files: `src/shared/domain/deadlines.ts`, `tests/shared/compliance/deadlines.test.ts`, `tests/shared/compliance/deadline-plan.test.ts`
  - Depends on: P7.7; OD-29 (a), P8.107 (OD-64 lifts the Phase 2 gate)
  - Acceptance: `DEADLINE_RULES_VERSION` is `2026.11`; the test that pins it names `2026.11`, and every rule it checks ends `@2026.11`; the golden cases of `deadline-plan.test.ts` carry the new version and are otherwise unchanged; open generated rows worked out under `2026.10` are brought up to it by `regenerateAllDeadlines` as reversioned, with its one line for the practice and no "moved" on the client (`tests/main/compliance/deadlines.test.ts`, unchanged).
  - Verify: `npm test -- tests/shared/compliance tests/main/compliance`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `fix/cs-made-up-to`
  - Commit: `fix(compliance): bump the deadline rules version for the made-up-to cycle`
  - Note: DEADLINE_RULES_VERSION is 2026.11 for P7.7's made-up-to cycle and accounts cross-check; the test that pins it names 2026.11, and deadline-plan.test.ts's golden cases carry it (its 59 uses of 2026.10; the 2026.01 rows unchanged); open generated rows under 2026.10 reversion through regenerateAllDeadlines. Gates on 63632d1: typecheck, lint, npm test 1,581 of 1,581 and electron-vite build pass; no screen changed, so no smoke. The example rule in deadline-plan.ts's comment still reads 2026.10, an illustration only.

- [x] P7.7a Add `registerDeadlineFactSource()` to compliance — c57d7f4
  - Why: C6.7a; 07 §24 items 7–8, §27.1; DC-9; GAP-19. Compliance never reads `ch_company_state` itself; the precedent is `registerOnboardingEvidence` (`src/main/records/compliance/onboarding.ts:181`)
  - Files: `src/main/records/compliance/facts.ts`, `src/main/records/compliance/index.ts`, `tests/main/compliance/facts.test.ts` (new, proposed name)
  - Depends on: P7.7; OD-29 (a), P8.107 (OD-64 lifts the Phase 2 gate)
  - Acceptance: `registerDeadlineFactSource()` is exported from `index.ts` (with a clear function for tests, as `clearOnboardingEvidence`); `loadFacts` reads every registered source in one batch for the clients it loads and merges what they supply into the facts; with no source registered the facts are as today; tests: a registered source's value reaches `deadlineFacts()`; one batch call per source for many clients.
  - Verify: `npm test -- tests/main/compliance`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `fix/cs-made-up-to`
  - Commit: `fix(compliance): let other domains supply deadline facts`
  - Note: registerDeadlineFactSource({ id, supply(db, clientIds, today) }) and clearDeadlineFactSources() are exported from compliance's index.ts; loadFacts reads every registered source once for all the clients it loads, and deadlineFacts() merges what they supply under the client's own record facts (the first source with a value wins; with none registered the facts are as before); tests/main/compliance/facts.test.ts is new, and docs/BUILDING.md names the registry. Gates on c57d7f4: typecheck, lint, npm test 1,587 of 1,587 and electron-vite build pass; no screen changed, so no smoke. Left: deadlines.ts calls loadFacts without its now, so a source is given the clock's day, not the check's; P7.7d (a fourth code file).

- [x] P7.7d Give the deadline fact sources the check's own day — bbc010f
  - Why: C6.7a; 07 §24 item 7 ("when fresh"), §36.7; DC-9; GAP-19. P7.7a gave `loadFacts` the day the facts are for (`now`, defaulting to the clock), passed to each fact source as a London day so that Companies House's dates count only while fresh (P7.7b), but its three files left `src/main/records/compliance/deadlines.ts` calling `loadFacts` without it: `clientDeadlines`, `regenerateDeadlines` and `regenerateAllDeadlines` plan with their own `now` while a source is given the clock's day, so a check run for another day (a test's fixed day, a later sync's run time) could read Companies House's data as fresh or stale against the wrong day
  - Files: `src/main/records/compliance/deadlines.ts`, `tests/main/compliance/facts.test.ts`
  - Depends on: P7.7a; OD-29 (a), P8.107 (OD-64 lifts the Phase 2 gate)
  - Acceptance: `clientDeadlines`, `regenerateDeadlines` and `regenerateAllDeadlines` pass their `now` to `loadFacts`, so every fact source is given the same London day the planner works to; tests: a source registered for a client is given the day of a `now` far from the clock's, through `regenerateDeadlines`, `regenerateAllDeadlines` and the `deadlines.forClient` channel's facts.
  - Verify: `npm test -- tests/main/compliance`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `fix/cs-made-up-to`
  - Commit: `fix(compliance): give the deadline fact sources the check's own day`
  - Note: clientDeadlines, regenerateDeadlines and regenerateAllDeadlines pass their own now to loadFacts, so every fact source is given the London day the planner works to, not the clock's; tests/main/compliance/facts.test.ts shows a source given a day years from the clock's through regenerateDeadlines, regenerateAllDeadlines and the deadlines.forClient channel, and a fresh-only source judged fresh, then stale, on the check's day; docs/BUILDING.md says so. Gates on bbc010f: typecheck, lint, npm test 1,589 of 1,589 and electron-vite build pass; no screen changed, so no smoke. onboarding.ts still calls loadFacts without a now (its gaps don't use supplied facts; outside this task's files).

- [x] P7.7b Supply Companies House facts to the deadline rules — a0ec4df
  - Why: C6.7b; 07 §24 items 7–8, §23.2; DC-9, DC-13; GAP-19. The daily check stores `cs_last_made_up_to` and `cs_next_due` (`src/main/db/migrations/1200_integrations/1201_companies_house.ts:35-37`) but they are not facts
  - Files: `src/main/integrations/companies-house/facts.ts` (new, proposed name), `src/main/ipc/integrations.ts`, `tests/main/integrations/ch-facts.test.ts` (new, proposed name)
  - Depends on: P7.7a, P7.7d; OD-29 (a), P8.107 (OD-64 lifts the Phase 2 gate)
  - Acceptance: a Companies House fact source supplies the made-up-to date, the accounts next due date and the accounting reference date from `ch_company_state`, registered by integrations through `registerDeadlineFactSource()` in `src/main/ipc/integrations.ts`; compliance does not read `ch_company_state`; no schema change; tests: a stored state gives `csMadeUpTo` and the other two values for its client; a client with no state gives nothing.
  - Verify: `npm test -- tests/main/integrations/ch-facts.test.ts tests/main/compliance`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `fix/cs-made-up-to`
  - Commit: `fix(integrations): supply Companies House facts to the deadline rules`
  - Note: A Companies House fact source (src/main/integrations/companies-house/facts.ts, companiesHouseDeadlineFacts and COMPANIES_HOUSE_FACT_SOURCE) gives each checked company's client csMadeUpTo, chAccountsNextDue and chAccountingReferenceDate ({ month, day } from the profile kept) from ch_company_state in two queries, each only while the check is under 30 days old on the rules' London day, nothing for a company the last check didn't find (a check that couldn't reach Companies House keeps what was read), registered by registerIntegrationsHandlers() through registerDeadlineFactSource(); tests/main/integrations/ch-facts.test.ts also shows the confirmation statement moving to the register's cycle and that compliance never reads ch_company_state; docs/BUILDING.md and docs/COMPANIES-HOUSE.md say so. Gates on a0ec4df: typecheck, lint, npm test 1,595 of 1,595 and electron-vite build pass; no screen changed, so no smoke. The accounting reference date is not yet a DeadlineFacts field (it rides on the supplied facts, typed in facts.ts); the rules take it as the year end's fallback in P7.8a.

- [ ] P7.8 Accept a year end written without a year
  - Why: C6.8; 07 §24 item 8, §23.2; DC-13; GAP-19. "31 March" and "31/03" are refused (`src/main/import/core/normalise.ts:49-80`; `master-workbook.ts:239`, `:417-421`)
  - Files: `src/main/import/core/normalise.ts`, `src/main/import/adapters/master-workbook.ts`, `tests/main/import/normalise.test.ts`
  - Depends on: P2.53, or OD-29 (a) with P8.107
  - Acceptance: `YEAR_END` accepts day and month alone ("31 March", "31/03") as a year end; full dates are read as before; tests for both spellings and for an invalid day.
  - Verify: `npm test -- tests/main/import/normalise.test.ts tests/main/import/workbook.test.ts`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `fix/year-end-no-year`
  - Commit: `fix(import): accept a year end without a year`

- [ ] P7.8a Use the Companies House accounting reference date when a company has no year end
  - Why: C6.8a; 07 §24 item 8, §23.2; DC-13; GAP-19. The import adapter sees only `{ today }` (`src/main/import/pipeline.ts:52-58`), so the fallback lives in compliance's facts
  - Files: `src/shared/domain/deadlines.ts`, `src/main/integrations/companies-house/facts.ts`, `tests/shared/compliance/deadlines.test.ts`
  - Depends on: P7.7b, P7.8; P2.53, or OD-29 (a) with P8.107
  - Acceptance: a company client with no year end uses the accounting reference date supplied by the P7.7b source; a recorded year end always wins; the finding names the services it unblocks (§24 item 8); tests: a company with no year end and an accounting reference date gets accounts and CT deadlines; one with neither still gets the "cannot work out" note.
  - Verify: `npm test -- tests/shared/compliance/deadlines.test.ts tests/main/integrations/ch-facts.test.ts`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `fix/year-end-no-year`
  - Commit: `fix(compliance): fall back to the Companies House accounting reference date`

- [ ] P7.9 Snap period ends worked back from a due date to the stagger or the year end
  - Why: C6.9; 07 §24 item 9, §23.2, §27.4; DC-14; GAP-19 (`master-workbook.ts:88`, `:91-112`, `:484-487`, `:719`)
  - Files: `src/main/import/adapters/master-workbook.ts`, `tests/main/import/workbook.test.ts`
  - Depends on: P7.2; P2.53, or OD-29 (a) with P8.107
  - Acceptance: a VAT period end worked back from a due date snaps to the client's stagger (stagger 1, due 10 Nov → 30 Sep, not 31 Oct); an accounts period end snaps to the year end and keeps the month end (due 30 Sep → 31 Dec, not 30 Dec); with no known stagger a finding is raised and nothing is guessed; tests for each case.
  - Verify: `npm test -- tests/main/import/workbook.test.ts`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `fix/period-end-snap`
  - Commit: `fix(import): snap worked-back period ends to the stagger or the year end`

- [ ] P7.10 Pass the firm's name to the import adapter
  - Why: C6.10; 07 §24 item 10, §23.2; DC-15; GAP-19. Only the exact words in `OWN_PRACTICE_WORDS` give "own agent" (`master-workbook.vocab.ts:16`, `:155-162`)
  - Files: `src/main/import/core/canonical.ts`, `src/main/import/pipeline.ts`, `src/main/import/adapters/master-workbook.vocab.ts`
  - Depends on: P2.53, or OD-29 (a) with P8.107
  - Acceptance: `AdapterContext` (`canonical.ts:197`) gains `firmName`, read from Firm details in `pipeline.ts`; the vocabulary matches it by name key; with no firm name the behaviour is as today; the tests come with P7.10a.
  - Verify: `npm test -- tests/main/import`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `fix/own-agent-name`
  - Commit: `fix(import): pass the firm's name to the workbook adapter`

- [ ] P7.10a Read "own agent" from the practice's name, and count a recent SA return as SA evidence
  - Why: C6.10a; 07 §24 item 10, §23.2; DC-15; GAP-19 (`src/shared/domain/deadlines.ts:577-579`)
  - Files: `src/main/import/adapters/master-workbook.ts`, `tests/main/import/workbook.test.ts`
  - Depends on: P7.10; P2.53, or OD-29 (a) with P8.107
  - Acceptance: an agent field matching the firm's name by name key gives the register route "own agent"; another name still gives "other agent"; an `SA_Returns` row in the last two tax years counts as evidence for the SA service; tests for both, and for an SA row older than two tax years.
  - Verify: `npm test -- tests/main/import/workbook.test.ts`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `fix/own-agent-name`
  - Commit: `fix(import): read own agent from the practice's name`

- [ ] P7.11 Count a PAYE scheme with employees as running
  - Why: C6.11; 07 §24 item 3, §23.2; DC-16; GAP-19. A blank RTI status is "unknown", which gives no payroll year end or CIS without `SVC_PAYROLL` (`master-workbook.ts:525`, `:534-546`)
  - Files: `src/main/import/adapters/master-workbook.ts`, `tests/main/import/workbook.test.ts`
  - Depends on: P2.53, or OD-29 (a) with P8.107
  - Acceptance: a scheme with employees in its latest year counts as running whatever its RTI status; a scheme with none and a blank status stays unknown; tests for both.
  - Verify: `npm test -- tests/main/import/workbook.test.ts`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `fix/paye-running`
  - Commit: `fix(import): count a PAYE scheme with employees as running`

- [ ] P7.12 Fill the gap since the workbook's last period as history
  - Why: C6.12; 07 §24 item 11, §23.2, §23.4 H6; DC-5. A generated row is made only when due within today − 31 days (`src/main/records/compliance/deadlines.ts:74-77`, `:493-503`)
  - Files: `src/main/records/compliance/deadlines.ts`, `src/main/import/pipeline.ts`, `tests/main/compliance/deadlines.test.ts`
  - Depends on: P5.2a, OD-21, P2.53
  - Acceptance: at the import commit and from the deadline check, every period of a running service between the last imported period of that kind and today − 31 days is created historic (open, `historic = 1`, basis "Not in the workbook; outcome unknown"); it is visible on the client file and in no open list; a second run creates nothing more; tests: a workbook to 30 Jun 2025 run on 31 Oct 2026 gives the VAT quarters from Sep 2025 to the window as historic rows.
  - Verify: `npm test -- tests/main/compliance/deadlines.test.ts tests/main/import`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `feat/deadline-gap-history`
  - Commit: `feat(compliance): fill the gap since the workbook as history`

- [ ] P7.12a Let Part A's sweep select historic generated rows
  - Why: C6.12a; 07 §24 item 11; DC-5. P5.15's sweep selects only `origin = 'imported'`
  - Files: `src/main/records/compliance/sweep.ts`, `tests/main/compliance/sweep.test.ts`
  - Depends on: P7.12, P5.15a, P2.53
  - Acceptance: the sweep selects historic rows of either origin (imported or generated) as well as P5.15's imported rows; its other rules and caps are unchanged; test: a historic generated row from P7.12 is matched and changed.
  - Verify: `npm test -- tests/main/compliance`, `npm run typecheck`, `npm run lint`
  - Branch: `feat/deadline-gap-history`
  - Commit: `feat(compliance): let the sweep select historic generated rows`
  - Note: 07 names P5.15, which creates `tests/main/compliance/sweep.test.ts` since P1.16f's re-cut; P5.15a, which also changes `sweep.ts`, is named so that both are in first.

- [ ] P7.13 Import old open rows as history
  - Why: C6.13; 07 §24 item 12, §23.2, §23.4 H5; DC-6; extends P5.5
  - Files: `src/main/import/core/project.ts`, `src/main/import/adapters/master-workbook.ts`, `tests/main/import/workbook.test.ts`
  - Depends on: P5.5, OD-41, P2.53
  - Acceptance: an open imported row due more than N days before the import day is imported historic (`historic = 1`), N as OD-41 records it (recommended 90); a row due within N days comes in open as today; tests on both sides of the cut-off.
  - Verify: `npm test -- tests/main/import/workbook.test.ts`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `feat/import-old-rows-history`
  - Commit: `feat(import): import old open rows as history`

- [ ] P7.13a Let a re-import fill a column that the row's last import did not have
  - Why: C6.13; 07 §24 item 12, §6.4 (343 open imported rows past due); the build order's review (pass 26). Rows imported before `historic` existed have link snapshots without it; a stored 0 is not blank (`src/main/import/core/engine.ts:101`), so the workbook's 1 is listed as a conflict (`engine.ts:190-213`), and without this task the second re-import (S4.2) leaves the old open rows open
  - Files: `src/main/import/core/engine.ts`, `tests/main/import/engine.test.ts`, `tests/main/import/workbook.test.ts`
  - Depends on: P7.13
  - Acceptance: when a matched row's link snapshot has no value for a column, the merge takes that column's schema default (`PRAGMA table_info`) as the snapshot's value; a stored value equal to the default then takes the workbook's value, unless the row has changed since its last import (a column in the snapshot no longer equals it, bookkeeping columns aside), in which case the column is listed under *Kept as is* as today; a column that is in the snapshot is merged as today, and one whose default is null keeps today's rule; tests: re-importing the same workbook turns an existing, untouched open imported row due more than N days before the import day (OD-41) into history; a row a person changed since the import keeps `historic = 0` and is listed under *Kept as is*.
  - Verify: `npm test -- tests/main/import`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `feat/import-old-rows-history`
  - Commit: `feat(import): let a re-import fill a column added since the last import`

- [ ] P7.14 Stop adding overdue rows to every window, and open on "Next 90 days"
  - Why: C6.14; 07 §24 item 13, §23.2; DC-7; GAP-19. Every overdue row is added to every window and sorted first (`src/main/records/compliance/deadlines.ts:298-303`, `:322`); the screen opens on "Next 30 days" (`src/renderer/src/screens/compliance/deadlinesState.ts:20`)
  - Files: `src/main/records/compliance/deadlines.ts` (`inWindow`, the default), `src/shared/contracts/compliance.ts`, `src/renderer/src/screens/compliance/deadlinesState.ts`
  - Depends on: P2.53, or OD-29 (a) with P8.107
  - Acceptance: `inWindow` no longer includes overdue rows in the week, month and quarter windows; the Overdue window still lists them; the default window is `quarter` ("Next 90 days") in main and in `deadlinesState`'s start state; historic rows are not handled here (P5.10); the tests come with P7.14a.
  - Verify: `npm test -- tests/main/compliance tests/renderer/compliance`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `fix/deadline-windows`
  - Commit: `fix(compliance): keep overdue rows out of the other windows and open on 90 days`

- [ ] P7.14a Test the deadline windows
  - Why: C6.14a; 07 §24 item 13; DC-7; GAP-19
  - Files: `tests/main/compliance/deadlines.test.ts`
  - Depends on: P7.14; P2.53, or OD-29 (a) with P8.107
  - Acceptance: tests: an overdue row is in the Overdue window and in no other; the due facet counts agree; the default window is the 90-day one; a stagger-2 client's next return due 37 days ahead shows by default.
  - Verify: `npm test -- tests/main/compliance/deadlines.test.ts`, `npm run typecheck`, `npm run lint`
  - Branch: `fix/deadline-windows`
  - Commit: `test(compliance): cover the deadline windows`

- [ ] P7.14b Show overdue deadlines in their own section above the list
  - Why: C6.14b; 07 §24 item 13; DC-7; GAP-19
  - Files: `src/renderer/src/screens/compliance/DeadlinesScreen.tsx`, `tests/renderer/compliance/screens.test.tsx`
  - Depends on: P7.14; P2.53, or OD-29 (a) with P8.107
  - Acceptance: the Deadlines screen shows overdue rows in their own section above the list; the Overdue chip stays; `NEXT_WINDOW` and the subtitle follow the new default; the renderer test asserts the section and the default window.
  - Verify: `npm test -- tests/renderer/compliance/screens.test.tsx`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `fix/deadline-windows`
  - Commit: `fix(compliance): show overdue deadlines above the list`
  - Note: if P3.113 lands first, `NEXT_WINDOW` and the list move to `DeadlinesScreenView.tsx` or `useDeadlinesScreen.ts` (07 C15.10b names "the file that holds `NEXT_WINDOW` after P3.113"); the file list then changes.

- [ ] P7.16 Keep Home's priority slots for the next 7 days
  - Why: C6.16; 07 §24 item 13, §23.2; DC-7. Home's priorities (top 12, due within 7 days, overdue first) fill with history (`src/main/records/insights/home.ts:23-24`, `:75-114`)
  - Files: `src/main/records/insights/home.ts`, `tests/main/insights/home.test.ts`
  - Depends on: P5.10, P2.53
  - Acceptance: Home's priorities exclude historic rows and keep slots for deadlines due in the next 7 days however many rows are overdue; test: with more overdue rows than slots, a row due within 7 days still appears.
  - Verify: `npm test -- tests/main/insights/home.test.ts`, `npm run typecheck`, `npm run lint`
  - Branch: `feat/home-next-week`
  - Commit: `feat(insights): keep Home's priority slots for the next 7 days`

- [ ] P7.17 Rerun the rules when a company's status changes or a commit writes child rows
  - Why: C6.17; 07 §24 item 14, §23.3; GAP-19. `companyStatus` is not in `DEADLINE_FIELDS` (`src/main/records/compliance/listeners.ts:18`) and "touched" covers only client rows (`src/main/import/core/engine.ts:447-512`)
  - Files: `src/main/records/compliance/listeners.ts`, `src/main/import/core/engine.ts`, `tests/main/import/engine.test.ts`
  - Depends on: P2.53, or OD-29 (a) with P8.107
  - Acceptance: `DEADLINE_FIELDS` gains `companyStatus`; every client whose child rows (services, registers) a commit wrote joins the touched set, so the rules run for it in the same transaction; test: a re-import that changes only a client's services lists that client as touched.
  - Verify: `npm test -- tests/main/import/engine.test.ts tests/main/compliance`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `fix/deadline-rerun`
  - Commit: `fix(compliance): rerun the rules on a status change and on child rows`

- [x] P7.18 Add `deadlineHealth()`, the read-only deadline counts — 2b2d1bd
  - Why: C6.18; 07 §23.4, §24 item 15, §29.2–§29.3; DC-1 to DC-12; GAP-19
  - Files: `src/main/records/compliance/health.ts` (new, proposed name), `tests/main/compliance/health.test.ts` (new, proposed name)
  - Depends on: OD-29 (a), P8.107 (OD-64 lifts the Phase 2 gate)
  - Acceptance: `deadlineHealth()` runs H1–H8 (with H2b) of §23.4 and the further checks named there (year end missing, confirmation statement off the Companies House cycle, SA-registered people with no route, PAYE schemes that give nothing, CT evidence with no CT service, period ends worked back from a due date after the 7th) over live clients as §23.4 defines them; it returns counts only (H1 also the stagger texts), never a name; it writes nothing; dates use London time; tests: a seeded database gives the expected count for each check, and the database is unchanged afterwards.
  - Verify: `npm test -- tests/main/compliance/health.test.ts`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `fix/deadline-health`
  - Commit: `fix(compliance): add the read-only deadline health counts`
  - Note: §23.4 says twenty further checks "are specified with C6.18", but 07 lists only six examples; the rest must be specified before this task starts.
  - Note: deadlineHealth() in src/main/records/compliance/health.ts runs H1–H8 with H2b and the six further checks the Acceptance names (ids and definitions recorded in 07 §23.4) over live clients on London's day, counts only, refusing any statement that is not read-only; the result type lives in health.ts until P7.18a declares the channel. Gates on 2b2d1bd: typecheck, lint, npm test 1,624 of 1,624, electron-vite build pass; smoke not run (no screen changed). The other further checks of §23.4's twenty come with their own tasks (H9–H18 under OD-46, P8.64b's readiness counts).

- [x] P7.18a Add the channel `deadlines.health` — e13b3b3
  - Why: C6.18a; 07 §24 item 15, §33 "Channels"; GAP-19
  - Files: `src/shared/contracts/compliance.ts`, `src/main/ipc/compliance.ts`, `tests/main/access-matrix.test.ts`
  - Depends on: P7.18; OD-29 (a), P8.107 (OD-64 lifts the Phase 2 gate)
  - Acceptance: `deadlines.health` is declared in the compliance contract, handled in `src/main/ipc/compliance.ts` with `deadlineHealth()`, read-only, for managers; once P1.42 has landed it is classified in the access-matrix list; `tests/contract.test.ts` passes unchanged.
  - Verify: `npm test -- tests/contract.test.ts tests/main/access-matrix.test.ts tests/main/compliance`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `fix/deadline-health`
  - Commit: `fix(compliance): add the deadlines.health channel`
  - Note: `tests/main/access-matrix.test.ts` does not exist until P1.42; under OD-29 (a) this task may run first, and then only two code files change and P1.42 must classify the channel.
  - Note: deadlines.health (read) is declared in the compliance contract and handled in src/main/ipc/compliance.ts with deadlineHealth(), for managers and partners only (requireRole); the health check's result types moved from health.ts into the contract, which health.ts re-exports, so health.ts is the third code file in place of tests/main/access-matrix.test.ts, which does not exist until P1.42 (P1.42 must classify the channel; its count is now 279). Gates on e13b3b3: typecheck, lint, npm test 1,624 of 1,624, electron-vite build pass; smoke not run (no screen changed). A scratch run through the real registry, outside the repository, showed managers and partners get deadlineHealth()'s counts, staff refused (forbidden), signed out refused (unauthenticated), an answer while read-only and no audit entry; no committed test covers the handler yet, because CLAUDE.md's early set names no further Phase 7 task for one.

- [ ] P7.18b Add the Health check panel to Deadlines
  - Why: C6.18b; 07 §24 item 15, §29.8
  - Files: `src/renderer/src/screens/compliance/health/useDeadlineHealth.ts` (new, proposed name), `src/renderer/src/screens/compliance/health/DeadlineHealthView.tsx` (new, proposed name), `src/renderer/src/screens/compliance/DeadlinesScreen.tsx`
  - Depends on: P7.18a, P2.53
  - Acceptance: Compliance → Deadlines → *Health check* (managers) shows each count with a link to the filtered list; `useDeadlineHealth` calls `deadlines.health` and `DeadlineHealthView` only renders what it is given; staff do not see the entry.
  - Verify: `npm test -- tests/renderer/compliance`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `feat/deadline-health-panel`
  - Commit: `feat(compliance): add the deadline health check panel`

- [ ] P7.18c Test the Health check panel
  - Why: C6.18c; 07 §24 item 15
  - Files: `tests/renderer/compliance/health.test.tsx` (new, proposed name)
  - Depends on: P7.18b, P2.53
  - Acceptance: tests: the panel renders each count and its link; a manager sees the entry and a staff member does not.
  - Verify: `npm test -- tests/renderer/compliance/health.test.tsx`, `npm run typecheck`, `npm run lint`
  - Branch: `feat/deadline-health-panel`
  - Commit: `test(compliance): cover the deadline health check panel`

- [ ] P7.18d Record when the background deadline check last finished
  - Why: C6.18d; 07 §24 item 15, §29.2; GAP-19. `applyFacts` writes an audit entry only when something changed and the job logs only on change (`deadlines.ts:526`; `src/main/ipc/compliance.ts:72-75`)
  - Files: `src/main/ipc/compliance.ts`, `src/main/records/compliance/health.ts`, `tests/main/compliance/health.test.ts`
  - Depends on: P7.18; P2.53, or OD-29 (a) with P8.107
  - Acceptance: each six-hourly check writes the settings value `compliance.deadlineCheck.lastRunAt` when it finishes; `deadlineHealth()` returns it and fails the check when it is more than 7 hours old while the app has been open; tests for a fresh and a stale value.
  - Verify: `npm test -- tests/main/compliance/health.test.ts`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `fix/deadline-health`
  - Commit: `fix(compliance): record when the deadline check last finished`

- [ ] P7.19 Add a stale-workbook fixture and test the import at a later today
  - Why: C6.19; 07 §23.2, §24 (*Healing the existing records*), §34 Stage 2; DC-1 to DC-5; GAP-19
  - Files: `tests/fixtures/workbook.ts`, `tests/main/import/workbook.test.ts`
  - Depends on: P7.1, P7.2, P7.3, P7.4, P7.5; P2.53, or OD-29 (a) with P8.107
  - Acceptance: the fixture gains a workbook last kept up well before the import day, with made-up clients only; the workbook test imports it at a later today and asserts that the corrections of P7.1–P7.5 give each VAT client a stagger and the service and that the rules make its current and next periods.
  - Verify: `npm test -- tests/main/import/workbook.test.ts`, `npm run typecheck`, `npm run lint`
  - Branch: `test/stale-workbook`
  - Commit: `test(import): import a stale workbook at a later today`

- [x] P7.20 Add `deadlineCoverage()` to the health check — 2e80859
  - Why: C6.20; 07 §29.7, §36.9; DC-8
  - Files: `src/main/records/compliance/health.ts`, `src/shared/contracts/compliance.ts`, `tests/main/compliance/health.test.ts`
  - Depends on: P7.18a, P7.28 (OD-64 lifts the Phase 2 gate)
  - Acceptance: `deadlineCoverage(db, now)` (read-only) runs over every live client and every kind its services and registers produce; *latest* is the most recent period ending on or before today, any status, history excluded; *next* is the first open stored period ending after today; each is labelled HMRC, rule, import or manual; a missing one carries the reason from the plan problems; the result is part of `deadlines.health`'s result; tests: a client with both, one with a stated reason, and none with neither and no reason.
  - Verify: `npm test -- tests/main/compliance/health.test.ts`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `feat/deadline-coverage`
  - Commit: `feat(compliance): report each client's latest and next deadline`
  - Note: deadlineCoverage(db, now) in src/main/records/compliance/health.ts gives every live client's latest and next period of each kind its services and registers give (the rules' kinds from two years back to 42 months ahead, and the kinds a plan problem blocks), history and retired rows left out, each labelled HMRC (an HMRC rule such as vat.hmrc@…), rule, import or manual, with the plan problem's reason when one is missing; deadlines.health carries its counts as coverage (by kind, where each came from or none, clients with neither and no reason, the reasons), not the per-client lines, because the health check never names a client and the access matrix classifies it as no client data. Gates on 2e80859: typecheck, lint, npm test 1,864 of 1,864, electron-vite build pass; smoke not run (no screen changed). Left: the HMRC state as a reason, and the projected next beyond HMRC's horizon, come with P8.64; P8.64 also needs to export deadlineCoverage from the compliance index.

### 7B. OD-46: fixes first, then the year in progress and roll-forward (C15.1–C15.13)

- [x] P7.21 Add `opensOn` to every deadline occurrence, and say "In N months" up to 23 months — a028481
  - Why: C15.1; 07 §36.1, §36.2; OD-46, OD-55 (a fix in OD-55's early set)
  - Files: `src/shared/domain/deadlines.ts`, `tests/shared/compliance/deadlines.test.ts`
  - Depends on: OD-55 (a), P8.107 (OD-64 lifts the Phase 2 gate)
  - Acceptance: every `DeadlineOccurrence` carries `opensOn`, computed and never stored, as §36.2: accounts, CT600 and CT payment open at the start of the period of account (incorporation for a first period; every CT period of a period of account uses the start of the period of account); a confirmation statement the day after the previous made-up-to date; SA100, SA800, SA900, P11D and payroll year end on 6 April; a pension re-declaration on its anniversary; VAT, CIS and MTD on their period start; `dueInWords` (`src/shared/domain/deadlines.ts:822-831`) reads "In N months" up to 23 months instead of "In 2 years" from 18 months; no stored field changes and `DEADLINE_RULES_VERSION` stays `2026.10`; tests cover `opensOn` for each kind and the new wording.
  - Verify: `npm test -- tests/shared/compliance/deadlines.test.ts`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `fix/deadline-opens-on`
  - Commit: `fix(compliance): add opensOn to deadline occurrences and count months up to 23`
  - Note: Every DeadlineOccurrence now carries opensOn, worked out and never stored, for each kind as 07 §36.2 (with a new taxYearStart()), and dueInWords reads "In N months" up to 23 months; no stored field or rules version changes. Gates on a028481: typecheck, lint, npm test 1,513 of 1,513, electron-vite build and smoke pass.

- [x] P7.22 Plan deadline changes in a pure `planDeadlineChanges()`, and have `applyFacts` execute the plan — 22ef34f
  - Why: C15.2; 07 §36.8 (the planner C15.2 creates and C10.5 extends); prepares DC-17 and DC-18; OD-55
  - Files: `src/shared/domain/deadline-plan.ts` (new, proposed name), `tests/shared/compliance/deadline-plan.test.ts` (new, proposed name), `src/main/records/compliance/deadlines.ts`
  - Depends on: P7.21, OD-55 (a), P8.107 (OD-64 lifts the Phase 2 gate)
  - Acceptance: a pure `planDeadlineChanges()` in `deadline-plan.ts` reproduces today's `applyFacts` decisions exactly (`src/main/records/compliance/deadlines.ts:447`); `applyFacts` only executes the plan it returns; a parity test compares the planner's output with golden output taken before the change; no behaviour changes, and the existing `tests/main/compliance` tests pass unchanged.
  - Verify: `npm test -- tests/shared/compliance/deadline-plan.test.ts tests/main/compliance`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `refactor/deadline-plan`
  - Commit: `refactor(compliance): plan deadline changes in a pure planDeadlineChanges()`
  - Note: A pure planDeadlineChanges() in src/shared/domain/deadline-plan.ts now makes every decision applyFacts made (range, remove, update, close by register, insert window, counts, audit), and applyFacts only carries out its steps; a parity test checks the plan against golden output captured from the real regenerateDeadlines before the change in 17 cases, and the whole database effect (rows, notifications, audit) compared before and after was identical. Gates on 22ef34f: typecheck, lint, npm test 1,532 of 1,532 (tests/main/compliance unchanged), electron-vite build pass; no screen changed, so no smoke.

- [x] P7.23 Retire touched deadlines instead of deleting them, and move period rows in place — 0b9276f, 762e487
  - Why: C15.3; 07 §36.1 (DC-17, DC-18), §36.5 (retire and revive), §36.7 (*Existing rows*), §36.9 (the rules-version round trip); OD-55
  - Files: `src/shared/domain/deadline-plan.ts`, `tests/shared/compliance/deadline-plan.test.ts`, `src/main/records/compliance/deadlines.ts`
  - Depends on: P7.22, OD-55 (a), P8.107 (OD-64 lifts the Phase 2 gate)
  - Acceptance: an open generated row whose key the rules no longer give is retired, not deleted, when it is touched — it has a note, a hand assignment, an HMRC submission link, or is overdue: status `not_needed`, rule `retired:{old rule}`; an untouched one is deleted as today; a retired row on a key the rules give again is revived as an update of the same row (same id), never an insert, so the 31-day lookback never blocks it; open generated accounts, CT600, CT payment and confirmation statement rows move in place (same kind and source, one to one by the largest overlap, never onto a key already used) and keep their id, assignee, note, task link and HMRC link; filed and not-needed rows are never changed; a change of rule alone is counted as `reversioned` in one practice-wide line, with no per-client "moved"; planner tests cover each case. One unit with P7.23a: built on one branch and ticked together after `npm test` passes.
  - Verify: `npm test -- tests/shared/compliance/deadline-plan.test.ts tests/main/compliance` (passes only once P7.23a is done), `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `fix/deadline-retire`
  - Commit: `fix(compliance): retire touched deadlines and move period rows in place`
  - Note: planDeadlineChanges() now retires a touched open generated row the rules stop giving (a note, a hand assignment, a linked HMRC submission, or overdue: not needed, rule retired:{old rule}, with the reason) and deletes an untouched one; brings a retired row back on the same id when its key returns, whatever its due date; moves open accounts, CT600, CT payment and confirmation statement rows in place, one to one by the largest overlap onto keys nothing is stored on; and counts a rule-only change as reversioned in one practice-wide deadlines.reversion line. Retired rows follow the client to a new person. Built as one unit with P7.23a (762e487). Gates on 762e487: typecheck, lint, npm test 1,543 of 1,543, electron-vite build and smoke pass. A task link counting as touched is P7.23b; reopening a retired row is P7.24.

- [x] P7.23a Rewrite the main deadline tests for retiring and moving rows — 762e487
  - Why: C15.3a; 07 §33 (one-unit pair C15.3/C15.3a), §36.1 (DC-17, DC-18; the current test asserts the deletion)
  - Files: `tests/main/compliance/deadlines.test.ts`
  - Depends on: P7.23
  - Acceptance: `tests/main/compliance/deadlines.test.ts:42-55` is rewritten: after the year-end edit the CT rows move to 2026-06-30 and keep their ids, and the audit says moved, not removed; a noted, a hand-assigned and an overdue row each survive the removal of its service and return with the same id when the service comes back; a rules-version-only change writes no "moved". One unit with P7.23: built on one branch and ticked together after `npm test` passes.
  - Verify: `npm test`, `npm run typecheck`, `npm run lint`
  - Branch: `fix/deadline-retire`
  - Commit: `test(compliance): assert that touched deadlines are retired and period rows move in place`
  - Note: tests/main/compliance/deadlines.test.ts: the year-end edit moves the CT rows to 2026-06-30 on the same ids and the audit says 'added 1, moved 2'; an overdue, a noted, a hand-assigned and an HMRC-linked VAT row are retired when the service goes and come back on the same rows; a retired row follows the client to its new person; a rules-version-only change writes one practice-wide line, no 'moved', and leaves the filed row alone. Ticked with P7.23. Gates on 762e487: typecheck, lint, npm test 1,543 of 1,543, electron-vite build and smoke pass.

- [ ] P7.23b Count rows another domain links to as touched, through `registerDeadlineLinkSource()`
  - Why: C15.3b; 07 §36.1 (DC-18: `tasks.deadline_id` is `ON DELETE SET NULL`, `0601_work.ts:48`), §36.5 (a task link makes a row touched); OD-55
  - Files: `src/main/records/compliance/index.ts`, `src/main/records/compliance/deadlines.ts`, `src/main/ipc/work.ts`
  - Depends on: P7.23, and P2.53, or OD-55 (a) with P8.107
  - Acceptance: compliance exports `registerDeadlineLinkSource()`; the planner treats a row linked by any registered source as touched; work registers `tasks.deadline_id` from `src/main/ipc/work.ts`, so a task-linked row is retired, never deleted, and its task keeps its link; the existing tests pass unchanged.
  - Verify: `npm test -- tests/main/compliance tests/main/work`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `fix/deadline-retire`
  - Commit: `fix(compliance): count task-linked deadlines as touched`

- [ ] P7.23c Test that a task-linked deadline is retired, never deleted
  - Why: C15.3c; 07 §36.1 (DC-18), §36.5
  - Files: `tests/main/compliance/deadlines.test.ts`, `tests/main/work/tasks.test.ts`
  - Depends on: P7.23b
  - Acceptance: a deadline with a linked task whose key the rules stop giving is retired (status `not_needed`, rule `retired:{old rule}`), keeps its id, and the task's `deadline_id` still points at it; when the key returns the row is revived with the same id.
  - Verify: `npm test -- tests/main/compliance/deadlines.test.ts tests/main/work/tasks.test.ts`, `npm run typecheck`, `npm run lint`
  - Branch: `fix/deadline-retire`
  - Commit: `test(compliance): retire a task-linked deadline instead of deleting it`

- [ ] P7.24 Reopen a deadline the rules no longer give as a manual row
  - Why: C15.4; 07 §36.4 (*Reopen*), §36.1 (DC-18); OD-55
  - Files: `src/main/records/compliance/deadlines.ts`, `tests/main/compliance/deadlines.test.ts`
  - Depends on: P7.22, and P2.53, or OD-55 (a) with P8.107
  - Acceptance: reopening a row whose key the rules no longer give reopens it as origin `manual` with the basis "Reopened by {name}; the rules no longer give this period", and the next check leaves it in place; reopening a row the rules still give is unchanged and keeps its successor; tests cover both.
  - Verify: `npm test -- tests/main/compliance/deadlines.test.ts`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `fix/deadline-retire`
  - Commit: `fix(compliance): reopen a deadline the rules no longer give as a manual row`

- [x] P7.25 Refuse to file a period that has not ended — 7fb0cdb
  - Why: C15.5; 07 §36.4 (*Filing guard*), §36.1 (DC-19: `markFiled`, `deadlines.ts:665`; `hmrc.ts:328-357`); OD-55
  - Files: `src/shared/domain/deadlines.ts`, `src/main/records/compliance/deadlines.ts`, `src/main/records/compliance/hmrc.ts`
  - Depends on: P7.21, OD-55 (a), P8.107 (OD-64 lifts the Phase 2 gate)
  - Acceptance: a pure `filingOpensOn()` in the shared rules; `markFiled` and the submission log's link to a deadline refuse a filing on or before the period end for accounts, CT600, VAT returns, SA100, SA800, SA900 and P11D with "This period ends on {date}; it can't be filed yet"; CT payment, payroll year end, confirmation statement, CIS, MTD updates, re-declarations and *other* may still be filed early.
  - Verify: `npm test -- tests/shared/compliance tests/main/compliance`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `fix/filing-guard`
  - Commit: `fix(compliance): refuse to file a period that has not ended`
  - Note: Built the shared filingOpensOn() and earlyFiling() and the guard in markFiled and the submission log's deadline link (a running period refused outright; an ended one refused for a filing dated on or before its last day); 02_AppFlow §11.7 and §13.2 describe the refusals. Gates on 7fb0cdb: typecheck, lint, npm test 1,543 of 1,543 and electron-vite build pass; smoke not run, as no screen changed. Its tests are P7.25a.

- [x] P7.25a Test the filing guard — e43dd18
  - Why: C15.5a; 07 §36.4 (*Filing guard*), DC-19
  - Files: `tests/shared/compliance/deadlines.test.ts`, `tests/main/compliance/deadlines.test.ts`, `tests/main/compliance/hmrc.test.ts`
  - Depends on: P7.25
  - Acceptance: `filingOpensOn()` is tested for every kind in both lists; `deadlines.markFiled` on a VAT quarter or accounts period not yet ended is refused with the exact message; a CT payment and a confirmation statement may be filed early; linking a submission to a running period is refused; the case at `tests/main/compliance/hmrc.test.ts:36` still picks the period that has ended.
  - Verify: `npm test -- tests/shared/compliance/deadlines.test.ts tests/main/compliance/deadlines.test.ts tests/main/compliance/hmrc.test.ts`, `npm run typecheck`, `npm run lint`
  - Branch: `fix/filing-guard`
  - Commit: `test(compliance): cover the filing guard`
  - Note: Tests for the filing guard: filingOpensOn() and earlyFiling() for every kind in both lists of 07 §36.4 (which together hold every kind once), markFiled refusing a running VAT quarter and accounts year with the exact message and an ended quarter dated too early, a CT payment and a confirmation statement marked done early, and hmrc.save refusing to link a running period or an ended one dated too early, new or linked later; hmrc.test.ts:36 is shown to pick the year that has ended. Each new main-process test fails with the guard taken out. Gates on e43dd18: typecheck, lint, npm test 1,568 of 1,568 and electron-vite build pass; smoke not run, as no screen changed.

- [ ] P7.25b Show periods still running as disabled options in the submission dialog
  - Why: C15.5b; 07 §36.4 (*Filing guard*), DC-19
  - Files: `src/renderer/src/screens/compliance/SubmissionDialog.tsx` (or its presenter), `tests/renderer/compliance/submission-dialog.test.tsx` (new, proposed name)
  - Depends on: P7.25a, and P2.53, or OD-55 (a) with P8.107
  - Acceptance: the dialog lists a deadline whose period has not ended as a disabled option reading "Period ends {date}", decided with the shared `filingOpensOn()` rather than a copy of the rule; periods that have ended stay selectable; the renderer test covers both.
  - Note: "or its presenter" means `SubmissionDialogView.tsx` once P3.101 splits the dialog; 07 does not make P3.101 a dependency. Before P3.101 the decision must still come from the shared helper, not new logic in the component (`CLAUDE.md`, state separation).
  - Verify: `npm test -- tests/renderer/compliance/submission-dialog.test.tsx`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `fix/filing-guard`
  - Commit: `fix(compliance): show running periods as disabled in the submission dialog`

- [x] P7.25c Record the made-up-to date when a confirmation statement is filed — 3a9cdf5
  - Why: C15.5c; 07 §36.4 (*Confirmation statements filed early*); OD-54 (CA 2006 s853A); OD-46 part 3
  - Files: `src/shared/contracts/compliance.ts`, `src/main/records/compliance/deadlines.ts`, `tests/main/compliance/deadlines.test.ts`
  - Depends on: P7.25, P7.7b (OD-64 lifts the Phase 2 gate)
  - Acceptance: `MarkFiledInput` gains `madeUpTo`, defaulting to the earlier of the row's period end and the filing date, and refused unless it is after the previous made-up-to date and not after the filing date; in the same transaction, before the rules rerun, the filed row's period end moves to it, and a collision with a key already used is refused; the submission log's save takes it too; the open successor on the old anniversary moves in place, never duplicated; C6.7's order becomes the later of Companies House's `cs_last_made_up_to` (when fresh) and the latest filed row's period end, then the workbook's `LAST_STATEMENT_DATE`, then incorporation; test: anniversary 15 Mar, filed and made up on 1 Nov 2026 with no Companies House data, gives a successor made up to 1 Nov 2027 and due 15 Nov 2027.
  - Note: the task text names the submission-log save (`src/main/records/compliance/hmrc.ts`) and C6.7's order (in `src/shared/domain/deadlines.ts` and `src/main/records/compliance/facts.ts`, P7.7/P7.7a), but neither file is in 07's list, and adding them would pass three code files; split a lettered task when it runs. 07 does not list C6.7–C6.7b; P7.7b is named because this task changes the order P7.7 introduced and reads the fact P7.7b supplies.
  - Verify: `npm test -- tests/main/compliance/deadlines.test.ts`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `feat/cs-made-up-to`
  - Commit: `feat(compliance): record the made-up-to date when filing a confirmation statement`
  - Note: deadlines.markFiled takes madeUpTo for a confirmation statement: left out, the earlier of its period end and the filing date; refused under madeUpTo when after the filing date, on or before the latest filed statement ending before it, on a key another of the client's deadlines has, or given for another kind; in the same transaction the filed row's period end becomes it (its due date and basis stay those it was filed against), the audit summary and the result's note say so, and 02_AppFlow §13.2 records the channel's side. Gates on 3a9cdf5: typecheck, lint, npm test 1,848 of 1,848 and electron-vite build pass; no screen changed, so no smoke. Left: C6.7's 'later of' order (shared confirmationMadeUpTo and facts.ts) is split into P7.25d, a fourth and fifth code file, without which a rerun of the rules after a statement filed early would give the old anniversary again; the submission log's save needs no change, because the HMRC log can't file a confirmation statement (a Companies House filing: its kind has no HMRC submission, and the log refuses the link, as the test shows); the rules are rerun at once only by P7.29's afterDeadlineClosed, until then by the next check; s853A's bound that the made-up-to date is not after the review period's end is not enforced, as 07 §36.4 lists only the two checks (OD-54's sign-off).

- [x] P7.25d Take the made-up-to date from the latest filed confirmation statement too — 272a672
  - Why: C15.5c; 07 §24 item 7, §36.4 (*Confirmation statements filed early*); OD-54 (CA 2006 s853A); OD-46 part 3. P7.25c records the made-up-to date as the filed row's period end (`src/main/records/compliance/deadlines.ts`), but C6.7's order, which fills `csMadeUpTo`, still reads only Companies House (`confirmationMadeUpTo()` in `src/shared/domain/deadlines.ts`; `deadlineFacts()` in `src/main/records/compliance/facts.ts`), so after a statement filed early the rules give the old anniversary again and put a second statement for the same year on the list; the two files would have taken P7.25c to five code files (plan rule 2)
  - Files: `src/shared/domain/deadlines.ts`, `src/main/records/compliance/facts.ts`, `tests/main/compliance/facts.test.ts`
  - Depends on: P7.25c, P7.7b (OD-64 lifts the Phase 2 gate)
  - Acceptance: `confirmationMadeUpTo()` takes the latest filed confirmation statement's period end (`filed`) and gives the later of it and Companies House's `cs_last_made_up_to` (while fresh), then the workbook's `LAST_STATEMENT_DATE`, then none (the anniversaries of incorporation); `loadFacts` reads each client's latest filed confirmation statement period end on or before the day in one query for every client it loads, and `deadlineFacts()` gives the rules that order's date as `csMadeUpTo`, while Companies House's own date stays in `supplied` for the health check; with no filed statement and no source the facts are as today; tests: anniversary 15 Mar, filed and made up on 1 Nov 2026 with no Companies House data, gives a successor made up to 1 Nov 2027 and due 15 Nov 2027, and no statement on 15 Mar; an open successor already on the old anniversary moves in place onto it, keeping its id, never duplicated; Companies House's date is taken when it is the later, the filed one when it is.
  - Verify: `npm test -- tests/main/compliance tests/shared/compliance tests/main/integrations/ch-facts.test.ts`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `feat/cs-made-up-to`
  - Commit: `feat(compliance): take the made-up-to date from the latest filed confirmation statement`
  - Note: confirmationMadeUpTo() takes the latest filed confirmation statement's period end (filed) and gives the later of it and Companies House's date while fresh, then the workbook's, then none; loadFacts reads each client's latest filed statement on or before the day in one query, and deadlineFacts() gives the rules that date as csMadeUpTo while supplied keeps Companies House's own for the health check; tests/main/compliance/facts.test.ts covers the order, the facts, the acceptance example (anniversary 15 Mar, made up to 1 Nov 2026: no statement on 15 Mar 2027, the next made up to 1 Nov 2027 and due 15 Nov 2027) and an open successor on the old anniversary moved in place on its own row; docs/BUILDING.md says so. Gates on 272a672: typecheck, lint, npm test 1,852 of 1,852 and electron-vite build pass; no screen changed, so no smoke. Left: the successor is stored only once due within the year ahead (from 15 Nov 2026 in the example) until P7.28's rule (c) and P7.29's rerun at filing; health.ts's cs_off_cycle still measures open statements against Companies House's cycle alone, so a filing Companies House hasn't seen yet can count there until its next daily check.

- [ ] P7.26 Work out periods of account from anchors, not the year end alone
  - Why: C15.6; 07 §36.7 (*The generator*), §36.1 (DC-17: `src/shared/domain/deadlines.ts:349-356`, `:430`, `:479`); OD-55
  - Files: `src/shared/domain/accounting-periods.ts` (new, proposed name), `src/shared/domain/deadlines.ts`, `src/main/records/compliance/facts.ts`
  - Depends on: P7.23, P7.9, and P2.53, or OD-55 (a) with P8.107
  - Acceptance: a pure generator in `accounting-periods.ts` replaces the year-end stepping for accounts and CT; its inputs are the recorded periods, the anchors (the period ends of ended accounts rows that are filed, or generated and not retired; imported rows anchor only after C6.9), the year end and incorporation; fixed periods are kept exactly, before the earliest it steps back 12 months at a time, after the latest the period runs to the next year-end anniversary, and a derived period never overlaps a fixed one; `facts.ts` loads `accountsOnFile`; a bare year-end edit never invents an overdue phantom period and never deletes a real ended CT row: the new end gives a transitional period taken as shortened with `period_change_assumed`, a plan note only (no fix action yet); `DEADLINE_RULES_VERSION` is bumped. One unit with P7.26a: built on one branch and ticked together after `npm test` passes.
  - Verify: `npm test -- tests/shared/compliance tests/main/compliance` (passes only once P7.26a is done), `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `fix/accounting-periods`
  - Commit: `fix(compliance): work out periods of account from filed and generated anchors`

- [ ] P7.26a Test the period generator, and the transitional period after a year-end edit
  - Why: C15.6a; 07 §33 (one-unit pair C15.6/C15.6a), §36.7, §36.1 (DC-17)
  - Files: `tests/shared/compliance/accounting-periods.test.ts` (new, proposed name), `tests/shared/compliance/deadlines.test.ts`, `tests/main/compliance/deadlines.test.ts`
  - Depends on: P7.26
  - Acceptance: a metamorphic check: with no change of year end or period, the output matches version 2026.10 field by field except the rule's version suffix, and the planner gives only `reversioned` changes; the year-end case at `tests/main/compliance/deadlines.test.ts:42-55` keeps the ended period's CT rows with the same ids and adds the transitional rows. One unit with P7.26: built on one branch and ticked together after `npm test` passes.
  - Verify: `npm test`, `npm run typecheck`, `npm run lint`
  - Branch: `fix/accounting-periods`
  - Commit: `test(compliance): cover the period generator and the transitional period`

- [ ] P7.26b Add health check H14 for assumed-shortened periods
  - Why: C15.6b; 07 §36.9 (H14), §36.7 (`period_change_assumed` counted in the health check until C15.30)
  - Files: `src/main/records/compliance/health.ts`, `tests/main/compliance/health.test.ts`
  - Depends on: P7.26, P7.18, P2.53
  - Acceptance: `deadlineHealth()` reports H14, the count of periods carrying `period_change_assumed`; the test makes one by a bare year-end edit and sees the count rise from 0 to 1.
  - Verify: `npm test -- tests/main/compliance/health.test.ts`, `npm run typecheck`, `npm run lint`
  - Branch: `feat/deadline-health-periods`
  - Commit: `feat(compliance): count assumed-shortened periods in the health check`

- [ ] P7.27 Give first accounts over 12 months their s442(3) date
  - Why: C15.7; 07 §36.1 (statutory readings), §36.7 (*Due dates*, accounts (1)); OD-54 (CA 2006 s442(3)); OD-55
  - Files: `src/shared/domain/deadlines.ts`, `tests/shared/compliance/deadlines.test.ts`
  - Depends on: P7.26, OD-54, and P2.53, or OD-55 (a) with P8.107
  - Acceptance: a company's first period longer than 12 months is due on the later of 9 months from the first anniversary of incorporation and 3 months after the period end; it differs from today only for an incorporation on 28 February, which the test covers; the wrong comment at `tests/shared/compliance/deadlines.test.ts:47` is corrected; `DEADLINE_RULES_VERSION` is bumped.
  - Verify: `npm test -- tests/shared/compliance/deadlines.test.ts`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `fix/accounting-periods`
  - Commit: `fix(compliance): give first accounts over 12 months their s442(3) date`

- [x] P7.28 Store the year in progress: insert rules (a), (b) and (c), and the longer range — cadc01c, 5717c02
  - Why: C15.8; 07 §36.2 (R1); DC-8, DC-20; OD-46 parts 1 and 2
  - Files: `src/shared/domain/deadline-plan.ts`, `tests/shared/compliance/deadline-plan.test.ts`, `src/main/records/compliance/deadlines.ts`
  - Depends on: P7.23 (P2.19 recommended) (OD-64 lifts the Phase 2 gate)
  - Acceptance: an occurrence is inserted only when its key (`kind|period_end|source`) is not stored in any origin or status, `withinService` passes, the client gets deadlines, `opensOn` is on or before `ceased_on` when that is set, and the due date is on or after today − 31 days (except under (c) after a close), and at least one of: (a) it is due within 365 days; (b) its period has started; (c) it is the first occurrence of its chain (kind and source) after the latest closed row of that chain, where retired rows do not count; VAT, CIS and MTD keep (a) only; when (c) runs after a person or HMRC has just closed a row, the lookback does not apply, the successor is inserted live, and a stored historic successor has `historic` cleared; the range asked of the rules runs from the earlier of today − 2 years and the oldest open generated period end, to the later of today + 42 months and the latest open generated period end; each insert names its reason (`due_within_year`, `period_started`, `next_after_closed`) in the client's audit entry; an insert writes only the row (no task, reminder or notification), assigned to the client's person; a second run with the same facts writes nothing; the header comment at `src/main/records/compliance/deadlines.ts:6-14` is rewritten. One unit with P7.28a: built on one branch and ticked together after `npm test` passes.
  - Verify: `npm test -- tests/shared/compliance/deadline-plan.test.ts tests/main/compliance tests/main/import/workbook.test.ts` (passes only once P7.28a is done), `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `feat/year-in-progress`
  - Commit: `feat(compliance): store the year in progress with insert rules (a), (b) and (c)`
  - Note: planDeadlineChanges() adds a deadline the rules give on a key stored nowhere when it is due no more than 31 days ago, opens on or before ceasedOn when set, and (a) is due within 365 days, (b) its period has started or (c) it is the first of its chain after the latest closed row (retired rows not counting), VAT, CIS and MTD under (a) only; each insert names due_within_year, period_started or next_after_closed in the audit entry and writes only the row, with the client's person; regenerateDeadlines(db, clientId, ctx, closed) runs (c) without the lookback for the successor of the row just closed, and a 'reinstate' step clears a historic successor's flag with the line 'brought 1 back to the worklist: the previous period was filed on {date}'; the range runs from the earlier of today − 2 years, the oldest open or retired generated period end and the just-closed row's, to the later of today + 42 months and the latest open or retired generated period end; the header of deadlines.ts is rewritten; docs/BUILDING.md and 05_Schema.md say so. Built as one unit with P7.28a (5717c02); cadc01c alone fails the main fixtures P7.28a updates. Gates on 5717c02: typecheck, lint, npm test 1,861 of 1,861, electron-vite build and smoke pass. Left: clients.ceased_on does not exist until P7.38, so main passes no ceasedOn yet; markFiled, markNotNeeded and the HMRC save pass closed once P7.29's afterDeadlineClosed() calls it.

- [x] P7.28a Update the fixtures for the year in progress — 5717c02
  - Why: C15.8a; 07 §33 (one-unit pair C15.8/C15.8a), §36.2 (*Checked on the real rules*)
  - Files: `tests/main/compliance/deadlines.test.ts`, `tests/main/import/workbook.test.ts`, `tests/main/compliance/facts.test.ts` (added when P7.28 was built: P7.25d's test of a confirmation statement filed early waited for rule (c), as its comment said)
  - Depends on: P2.53, P7.28
  - Acceptance: the ALDER fixture on 27 Oct 2026 goes from 8 rows to 11 (accounts due 31 Dec 2027, CT payment 1 Jan 2028, CT600 31 Mar 2028) at `tests/main/compliance/deadlines.test.ts:25-34`, `:87-94` and `:130`; the accounts facet count at `:192` goes from 3 to 4; the workbook `ct_payment` count at `tests/main/import/workbook.test.ts:174` follows; the late-filer case: accounts to 31 Mar 2024 filed on 31 Oct 2026 put the accounts to 31 Mar 2025 (due 31 Dec 2025) on the list at once, live and overdue; the confirmation statement filed early (anniversary 15 Mar, made up to 1 Nov 2026) has its successor, made up to 1 Nov 2027 and due 15 Nov 2027, at once (`tests/main/compliance/facts.test.ts`). One unit with P7.28: built on one branch and ticked together after `npm test` passes.
  - Verify: `npm test`, `npm run typecheck`, `npm run lint`
  - Branch: `feat/year-in-progress`
  - Commit: `test(compliance): update the fixtures for the year in progress`
  - Note: tests/main/compliance/deadlines.test.ts: Alder on 27 Oct 2026 has 11 rows, the year in progress named period_started in the audit and no task or notice written; the open counts, followAssignment lines, the version line (10 rows) and the accounts chip (4) follow; the year-end edit moves the year in progress onto the year to 30 Jun 2027 on the same ids ('added 1, moved 5'); a re-declaration made puts the next one, due 28 Feb 2030, on the list; the late filer's accounts to 31 Mar 2025 go on at once, live, overdue and with the client's person, when the rules run straight after the filing, and not in a run of their own. tests/main/import/workbook.test.ts: Alder's generated CT payments are 2. tests/main/compliance/facts.test.ts: the confirmation statement filed early has its successor (1 Nov 2027, due 15 Nov 2027) at once. Ticked with P7.28. Gates on 5717c02: typecheck, lint, npm test 1,861 of 1,861, electron-vite build and smoke pass.

- [ ] P7.28b Pin that notices, Home, the forecast and VAT rows do not change
  - Why: C15.8b; 07 §36.3, §36.9 (*Pinned unchanged*); OD-46 (reminders do not start early)
  - Files: `tests/main/insights/scheduler.test.ts`, `tests/main/insights/home.test.ts`, `tests/main/analytics/forecast.test.ts`
  - Depends on: P2.53, P7.28
  - Acceptance: a year-in-progress row raises no notice at 30 or 90 days; Home's figures and priorities and the forecast (3, 6 and 12 months) are unchanged; quarterly, monthly and annual VAT row sets are unchanged.
  - Verify: `npm test -- tests/main/insights/scheduler.test.ts tests/main/insights/home.test.ts tests/main/analytics/forecast.test.ts`, `npm run typecheck`, `npm run lint`
  - Branch: `feat/year-in-progress`
  - Commit: `test(compliance): pin notices, Home, the forecast and VAT rows`

- [x] P7.29 Put the next deadline on the list when one is closed (`afterDeadlineClosed()`) — 4f3612e
  - Why: C15.9; 07 §36.4 (R3); DC-20; OD-46 part 3
  - Files: `src/main/records/compliance/deadlines.ts`, `src/main/records/compliance/hmrc.ts`, `tests/main/compliance/deadlines.test.ts`
  - Depends on: P7.28, P7.25a, P7.25c, P7.25d (OD-64 lifts the Phase 2 gate)
  - Acceptance: `afterDeadlineClosed(db, clientId, ctx)` reruns the client's rules inside the same transaction as `markFiled`, `markNotNeeded` and the submission log's save when it closes a deadline, so rule (c) puts the successor on the list whatever its due date; a historic successor is brought back with the audit line "brought back to the worklist: the previous period was filed on {date}"; `closeByRegister` counts as closed; the result says exactly one of "Next: {kind} for {period}, due {date}, is on the list", "Next: {kind} for {period} was due on {date}; it is now on the list as overdue", "Next: {kind} for {period} is waiting for a partner to accept held changes", or "No next {kind}: {the service ended on d / deadlines stopped from d / it does not recur}", and never "is on the list" for a row not written; roll-forward needs the four conditions of "if the company remains active", and is not stopped by Dormant, prospect or onboarding status, a recorded trading stop for accounts and confirmation statements, or Companies House's insolvency or strike-off proposal statuses; tests cover a filing, a not-needed and the late-filer case.
  - Verify: `npm test -- tests/main/compliance/deadlines.test.ts`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `feat/deadline-roll-forward`
  - Commit: `feat(compliance): put the next deadline on the list when one is closed`
  - Note: afterDeadlineClosed(db, clientId, ctx) (deadlines.ts) reruns the client's rules with the row just closed inside markFiled's and markNotNeeded's transaction, so rule (c) puts the successor on the list whatever its due date (a historic one back on the worklist, with the audit line), and the note says 'Next: {kind} for {period}, due {date}, is on the list.', '… was due on {date}; it is now on the list as overdue.' or 'No next {kind}: the service ended on {date} / it does not recur.'; nothing is said for a no-longer client, or when a later row of the chain is already closed or historic; Dormant, prospect, onboarding and Companies House's liquidation, administration, receivership, voluntary-arrangement and proposal-to-strike-off statuses roll forward; a register's close counts as closed through the plan's closing set (the pension test); tests cover a filing, a not needed, the late filer, a historic successor, the statuses and the no-next reasons. Gates on 4f3612e: typecheck, lint, npm test 1,965 of 1,965 and electron-vite build pass; no screen changed, so no smoke. Left: the submission log's save is split into P7.29c (hmrc.ts and hmrc.test.ts, a fourth code file); 'deadlines stopped from {date}' waits for the stop (§36.5, P7.38's ceased_on and the trading stop), and the held-changes note for HMRC's breaker (§27.1, P8.63), as neither exists yet.

- [x] P7.29c Run `afterDeadlineClosed()` when the submission log's save closes a deadline — 1102bf4
  - Why: C15.9; 07 §36.4 (R3); split from P7.29, whose fourth code file this is: the save's result note, which `tests/main/compliance/hmrc.test.ts` asserts, gains the next-deadline sentence
  - Files: `src/main/records/compliance/hmrc.ts`, `tests/main/compliance/hmrc.test.ts`
  - Depends on: P7.29 (OD-64 lifts the Phase 2 gate)
  - Acceptance: `saveSubmission()` that links an open deadline marks it filed and calls `afterDeadlineClosed(db, clientId, { actor, now, closed })` in the same transaction, after the filing's audit entry; the result's note is the filing's sentence followed by the next-deadline sentence ("Next: … is on the list.", "… on the list as overdue." or "No next …: …."), and never "is on the list" for a row not written; a save that links nothing, or changes a submission already linked, does not rerun the rules; the test for a submission filing an open deadline asserts the whole note, and a late filer's CT600 filed through the log puts the next one on the list, overdue.
  - Verify: `npm test -- tests/main/compliance/hmrc.test.ts tests/main/compliance/deadlines.test.ts`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `feat/deadline-roll-forward`
  - Commit: `feat(compliance): roll the next deadline forward from the submission log`
  - Note: saveSubmission() linking an open deadline marks it filed and calls afterDeadlineClosed() in the same transaction, after the filing's audit entry; the note is the filing's sentence followed by the next-deadline one; a save linking nothing, or changing a linked submission, reruns nothing; hmrc.test.ts asserts the whole note and a late filer's CT600 filed through the log putting the year to 31 Mar 2025 on the list, overdue, under next_after_closed. Gates on 1102bf4: typecheck, lint, npm test 1,966 of 1,966 and electron-vite build pass; no screen changed, so no smoke.

- [ ] P7.29a Test roll-forward from the submission log
  - Why: C15.9a; 07 §36.4
  - Files: `tests/main/compliance/hmrc.test.ts`
  - Depends on: P2.53, P7.29
  - Acceptance: a submission-log save that closes a deadline stores the successor live in the same transaction and returns the matching result note; a confirmation statement filed early with its made-up-to date gives a successor made up one year later and due 14 days after, and the open successor on the old anniversary moves in place.
  - Verify: `npm test -- tests/main/compliance/hmrc.test.ts`, `npm run typecheck`, `npm run lint`
  - Branch: `feat/deadline-roll-forward`
  - Commit: `test(compliance): cover roll-forward from the submission log`

- [ ] P7.29b Add health checks H16, H17 and H18
  - Why: C15.9b; 07 §36.9 (H16–H18)
  - Files: `src/main/records/compliance/health.ts`, `tests/main/compliance/health.test.ts`
  - Depends on: P2.53, P7.29, P7.20
  - Acceptance: H16: every live annual chain (accounts, CT, SA, confirmation statement, P11D, payroll year end) has the row for its period under way; H17: every chain whose latest row is closed has its successor stored live, or a stated reason; H18: filed confirmation statements whose filing date is more than 14 days before their period end; each has a passing and a failing test case.
  - Verify: `npm test -- tests/main/compliance/health.test.ts`, `npm run typecheck`, `npm run lint`
  - Branch: `feat/deadline-roll-forward`
  - Commit: `feat(compliance): add health checks H16 to H18`

- [ ] P7.30 Mark periods in progress, and group the client file's deadlines
  - Why: C15.10; 07 §36.3 (R2)
  - Files: `src/shared/contracts/compliance.ts`, `src/main/records/compliance/deadlines.ts`, `src/renderer/src/screens/compliance/deadlinesState.ts`
  - Depends on: P2.53, P7.28, P7.14
  - Acceptance: each deadline row in the results carries `periodInProgress` (its period has not ended); the client-deadlines result splits open rows into *Due within 12 months* and *Later: periods under way*, each with a count; `deadlinesState` gains the label for the badge **Period in progress**; overdue stays only `daysLeft < 0` from the row's own due date.
  - Verify: `npm test -- tests/main/compliance tests/renderer/compliance`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `feat/deadline-later-window`
  - Commit: `feat(compliance): mark periods in progress and group the client file's deadlines`

- [ ] P7.30b Add the due window Later
  - Why: C15.10b; 07 §36.3 (*The worklist*)
  - Files: `src/shared/contracts/compliance.ts`, `src/main/records/compliance/deadlines.ts`, the file that holds `NEXT_WINDOW` after P3.113 (today `src/renderer/src/screens/compliance/DeadlinesScreen.tsx:29`)
  - Depends on: P2.53, P7.30, P7.14b, P3.113
  - Acceptance: `later` (due more than 90 days ahead) joins `DUE_WINDOWS`, `DUE_WINDOW_DAYS` and the labels, with its own `inWindow` case and facet count; `NEXT_WINDOW` gains its `later` entry; the windows read Overdue, Next 7 days, Next 30 days, Next 90 days (the default, C6.14), Later, All open; the list limit stays 500 (2,000 at most).
  - Verify: `npm test -- tests/main/compliance tests/renderer/compliance`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `feat/deadline-later-window`
  - Commit: `feat(compliance): add the Later due window`

- [ ] P7.30a Test periods in progress, the groups and the Later window in main
  - Why: C15.10a; 07 §36.3
  - Files: `tests/main/compliance/deadlines.test.ts`
  - Depends on: P2.53, P7.30b
  - Acceptance: a year-in-progress row has `periodInProgress` true and lands in *Later: periods under way* with the right counts; the `later` window and its facet count hold only rows due more than 90 days ahead; overdue, today and the 7-, 30- and 90-day counts are unchanged by year-in-progress rows.
  - Verify: `npm test -- tests/main/compliance/deadlines.test.ts`, `npm run typecheck`, `npm run lint`
  - Branch: `feat/deadline-later-window`
  - Commit: `test(compliance): cover periods in progress and the Later window`

- [ ] P7.31 Show the Later chip, the footer and the badges on the Deadlines screen
  - Why: C15.11; 07 §36.3 (*The worklist*)
  - Files: `src/renderer/src/screens/compliance/kit.tsx`, the Deadlines presenter from P3.113 (`src/renderer/src/screens/compliance/DeadlinesScreenView.tsx`), `tests/renderer/compliance/screens.test.tsx`
  - Depends on: P2.53, P7.30a, P3.113
  - Acceptance: the chips read Overdue, Next 7 days, Next 30 days, Next 90 days, Later, All open; a footer under every window says "N more due later. Show"; a row whose period has not ended carries the badge **Period in progress**; the presenter stays visual-only; the renderer test covers the chip, the footer and the badge.
  - Verify: `npm test -- tests/renderer/compliance/screens.test.tsx`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `feat/deadline-later-window`
  - Commit: `feat(compliance): show the Later chip, footer and badges on the Deadlines screen`

- [ ] P7.32 Show the two groups, the hidden-open note and the stop banners on the client file
  - Why: C15.12; 07 §36.3 (*The client file*), §36.5 (*Visibility while winding down*)
  - Files: the ClientDeadlinesTab presenter from P3.126 (`src/renderer/src/screens/compliance/ClientDeadlinesTabView.tsx`), its hook (`src/renderer/src/screens/compliance/useClientDeadlinesTab.ts`), `tests/renderer/compliance/screens.test.tsx`
  - Depends on: P2.53, P7.30a, P7.41b, P3.126
  - Acceptance: the open card splits into *Due within 12 months* and *Later: periods under way*, each with a count; "Deadlines stopped from {date}" shows when a stop is set; "Add the date it stopped (Stop deadlines…)" shows for a winding-down client without `ceased_on`; "{n} open deadlines are hidden because {client} is a former client" shows for a former client; the hook reads the result and the presenter only renders; the renderer test covers each state.
  - Verify: `npm test -- tests/renderer/compliance/screens.test.tsx`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `feat/client-deadline-groups`
  - Commit: `feat(compliance): show the deadline groups and stop banners on the client file`

- [ ] P7.33 Correct the Home chart caption
  - Why: C15.13; 07 §36.3 (*Home*: the current wording is already inexact, because rows due in months 13–24 are left out); OD-55
  - Files: `src/renderer/src/screens/home/HomeScreen.tsx` (or its presenter), its renderer test (`tests/renderer/insights/screens.test.tsx`)
  - Depends on: P2.53, or OD-55 (a) with P8.107
  - Acceptance: the chart caption (`HomeScreen.tsx:480`) reads "Open deadlines due in the next 12 months, by month"; Home's figures are unchanged; the renderer test asserts the caption.
  - Note: "or its presenter" means `src/renderer/src/screens/home/HomeScreenView.tsx` once P3.82 splits Home; 07 does not make P3.82 a dependency.
  - Verify: `npm test -- tests/renderer/insights/screens.test.tsx`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `fix/home-chart-caption`
  - Commit: `fix(insights): say the Home chart covers the next 12 months`

### 7C. OD-46: deadlines by hand, stopping deadlines, accounting periods (C15.14–C15.33)

- [ ] P7.34 Add the manual deadline service: add, edit, override, undo the override and remove
  - Why: C15.14; 07 §36.6; OD-46 part 4 (add a deadline or change a due date by hand); roles OD-53 (§30.7)
  - Files: `src/main/records/compliance/manual.ts` (new, proposed name), `src/shared/domain/deadlines.ts`, `tests/main/compliance/manual.test.ts` (new, proposed name)
  - Depends on: P2.53, P7.23, P7.24
  - Acceptance: no migration (origin `manual`, `title` and `source` already exist, `0501_compliance.ts:61-67`, `:79`); every write is client-scoped and audited with before and after values. **Add**: kind, title (required for *other*, at most 120 characters), period end or tax year, period start, due date, why, assignee; anyone with access to the client may add, choosing another person as assignee needs a manager; the exact key (`kind|period_end|source`) already stored in any status is refused with "There is already a {kind} for {period} ({status}). Open it instead."; a near duplicate (same kind, period end within 10 days) needs a confirmation, through pure `nearDuplicate()` in `src/shared/domain/deadlines.ts`; due date at most 5 years ahead, a past date allowed with an overdue warning; if the rules give the exact key, the add is stored as origin `generated` with the rule's basis when it has the rule's due date, as an override when a manager gives another date with a reason, and is refused for anyone else with "The rules give this {kind} for {period}, due {date}. A manager can change its date with a reason."; otherwise origin `manual`, rule `manual`, basis "Added by {name} on {date}: {why}", and an *other* row gets source `manual:{n}`. **Edit**: on a manual row, title, due date, period (only onto a free key) and why; on an open generated or imported row, only the due date, by a manager, with a reason: the row becomes origin `manual` with rule `manual:override:{origin}:{old rule}`, its basis states the worked-out date, the audit keeps the before values, and its id, assignee, note, task link and notice stay. **Undo the override** (managers): a generated override returns to origin `generated` when the rules still give its key (otherwise refused); an imported override returns to origin `imported`, rule `workbook`, with its date and basis from the audit's before values. **Remove**: only an open manual row with rule `manual` and no HMRC link, by its creator or a manager; filed or not-needed rows are refused with "Reopen or mark not needed". Tests cover each path, the refusals and an override then two rechecks keeping the date.
  - Verify: `npm test -- tests/main/compliance/manual.test.ts tests/shared/compliance/deadlines.test.ts`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `feat/manual-deadlines`
  - Commit: `feat(compliance): add, override and remove deadlines by hand`

- [ ] P7.35 Declare, handle and classify the manual deadline channels
  - Why: C15.15; 07 §36.6, §33 (channels rule); OD-53
  - Files: `src/shared/contracts/compliance.ts`, `src/main/ipc/compliance.ts`, `tests/main/access-matrix.test.ts`
  - Depends on: P2.53, P7.34, P1.42
  - Acceptance: `deadlines.add`, `deadlines.edit`, `deadlines.revertToRules` and `deadlines.remove` are declared in the compliance contract, handled through P7.34's service, and classified in the access-matrix list as client-scoped writes; all are refused while read-only (no `allowWhenReadOnly`); roles follow §30.7 (add: staff for their own clients, managers and partners for all; edit of a generated or imported row and revert to rules: managers and partners); the header comment at `src/main/ipc/compliance.ts:12-13` is updated to list them; `tests/contract.test.ts` passes unchanged.
  - Verify: `npm test -- tests/main/access-matrix.test.ts tests/contract.test.ts`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `feat/manual-deadlines`
  - Commit: `feat(compliance): add the manual deadline channels`

- [ ] P7.35a Test the manual deadline handlers
  - Why: C15.15a; 07 §36.6, §33 (handler tests are the lettered task)
  - Files: `tests/main/compliance/manual-handlers.test.ts` (new, proposed name)
  - Depends on: P2.53, P7.35
  - Acceptance: each of the four channels succeeds for an allowed role and is refused for a disallowed one (staff on another person's client; staff choosing another assignee; staff overriding a due date; staff reverting); each write is refused while read-only; an add on a key the rules give is refused for staff with the §36.6 message.
  - Verify: `npm test -- tests/main/compliance/manual-handlers.test.ts`, `npm run typecheck`, `npm run lint`
  - Branch: `feat/manual-deadlines`
  - Commit: `test(compliance): cover the manual deadline handlers`

- [ ] P7.36 Build the deadline editor: hook, presenter and container wiring
  - Why: C15.16; 07 §36.6; OD-46 part 4
  - Files: `src/renderer/src/screens/compliance/manual/useDeadlineEditor.ts` (new, proposed name), `src/renderer/src/screens/compliance/manual/DeadlineEditorView.tsx` (new, proposed name), `src/renderer/src/screens/compliance/ClientDeadlinesTab.tsx` (the container from P3.126)
  - Depends on: P2.53, P7.35a, P3.126
  - Acceptance: the hook holds the state and calls `deadlines.add` and `deadlines.edit`; the presenter is visual only (`CLAUDE.md` state separation); the client file's Deadlines tab opens the editor to add a deadline, with the fields of §36.6 and the near-duplicate confirmation; refusal messages from main are shown as given.
  - Verify: `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `feat/manual-deadlines`
  - Commit: `feat(compliance): add the deadline editor to the client file`

- [ ] P7.36a Add the deadline dialog's manual actions and Made up to, with renderer tests
  - Why: C15.16a; 07 §36.6, §36.4 (confirmation statements filed early)
  - Files: `src/renderer/src/screens/compliance/DeadlineDialogView.tsx` (the presenter from P3.73), `src/renderer/src/screens/compliance/useDeadlineDialog.ts` (the hook from P3.73), `tests/renderer/compliance/deadline-editor.test.tsx` (new, proposed name)
  - Depends on: P2.53, P7.36, P7.25c, P3.73
  - Acceptance: the deadline dialog offers *Edit*, *Change the due date* (managers, reason required), *Undo the override* (managers) and *Remove* (the creator or a manager, manual rows only), shown by role and row state; marking a confirmation statement filed asks for *Made up to* (default: the earlier of the row's period end and the filing date); tests cover the editor of P7.36 and these actions. Every call is in `useDeadlineDialog.ts`; the presenter is visual only.
  - Verify: `npm test -- tests/renderer/compliance/deadline-editor.test.tsx`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `feat/manual-deadlines`
  - Commit: `feat(compliance): add the manual actions to the deadline dialog`
  - Note: 07 lists only the presenter and the test; the hook is added so the calls stay out of the presenter (`CLAUDE.md`).

- [ ] P7.37 Add the plan notes for manual rows and health checks H12 and H13
  - Why: C15.17; 07 §36.6, §36.9
  - Files: `src/main/records/compliance/deadlines.ts`, `src/main/records/compliance/health.ts`, `tests/main/compliance/health.test.ts`
  - Depends on: P2.53, P7.34, P7.18
  - Acceptance: the plan carries `manual_off_rules` (a manual statutory row whose key the rules no longer give) and `override_stale` (an open manual statutory row whose key the rules give with a different due date, overrides included); the rules never insert beside, update or remove a manual row; `deadlineHealth()` gains H12 (manual rows off the rules) and H13 (manual statutory rows whose due date differs from the rules, overrides included), with tests.
  - Verify: `npm test -- tests/main/compliance/health.test.ts tests/main/compliance/deadlines.test.ts`, `npm run typecheck`, `npm run lint`
  - Note: the planner lives in `src/shared/domain/deadline-plan.ts` after P7.22; 07 lists `deadlines.ts` here, so the notes may need that file instead, which would be a fourth file.
  - Branch: `feat/manual-deadlines`
  - Commit: `feat(compliance): note manual rows off the rules in the plan and the health check`

- [ ] P7.38 Add `ceased_on` and `trading_ceased_on` to clients (clients migration 0415)
  - Why: C15.18; 07 §36.5 (two dates, not one); OD-46 part 4
  - Files: `src/main/db/migrations/0400_clients/0415_client_stop_dates.ts` (new, proposed name), `src/main/db/migrations/0400_clients/index.ts`, `src/main/db/schema.generated.ts` (regenerated)
  - Depends on: P2.53, P1.28
  - Acceptance: a new migration `{ id: '0415_client_stop_dates', up(db) }` adds the nullable date columns `ceased_on` ("the day the business ceased to exist: struck off or dissolved, or for an unincorporated business its final cessation, with no further returns expected") and `trading_ceased_on` ("the day trading stopped; the company is still on the register"); both are separate from `relationship_ended_on` and `company_status`; no released migration is edited; `schema.generated.ts` is regenerated, never edited by hand. One unit with P7.38a: built on one branch and ticked together after `npm test` passes.
  - Verify: `npm run typecheck`, `npm run lint`, `npx electron-vite build`; `npm test` runs once P7.38a is done
  - Branch: `feat/stop-deadlines`
  - Commit: `feat(clients): add the stop dates to clients`

- [ ] P7.38a Describe the stop dates in the import dictionary and the schema document
  - Why: C15.18a; 07 §36.5; `CLAUDE.md` (schema changes only through migrations)
  - Files: `src/shared/contracts/import-dictionary.ts`; `docs/05_Schema.md` — the document edit is not a code file
  - Depends on: P2.53, P7.38
  - Acceptance: the `clients` entry describes `ceased_on` and `trading_ceased_on` with the §36.5 meanings; `05_Schema.md` gains both columns; `tests/main/migrate.test.ts`, `tests/main/schema.test.ts` and `tests/main/import/explorer.test.ts` pass. One unit with P7.38: built on one branch and ticked together after `npm test` passes.
  - Verify: `npm test -- tests/main/migrate.test.ts tests/main/schema.test.ts tests/main/import/explorer.test.ts`, then `npm test`, `npm run typecheck`, `npm run lint`
  - Branch: `feat/stop-deadlines`
  - Commit: `feat(clients): describe the stop dates`

- [ ] P7.39 Add `setStopDates()` and keep the stop dates out of `clients.update`
  - Why: C15.19; 07 §36.5
  - Files: `src/shared/contracts/clients.ts`, `src/main/records/clients/clients.ts`, `src/main/records/clients/index.ts`
  - Depends on: P2.53, P7.38a
  - Acceptance: an internal `setStopDates()` (validated, audited, announced) is exported for compliance alongside `setClientStatus`; `ceased_on` is not before incorporation and at most 366 days ahead; `clients.update` refuses both dates with "Use *Stop deadlines…* on the client file to set or clear this date"; `Client` carries both dates read-only.
  - Verify: `npm test -- tests/main/clients`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `feat/stop-deadlines`
  - Commit: `feat(clients): set the stop dates only through setStopDates`

- [ ] P7.39a Test the stop-date guard and `setStopDates`
  - Why: C15.19a; 07 §36.5
  - Files: `tests/main/clients/clients.test.ts`
  - Depends on: P2.53, P7.39
  - Acceptance: `clients.update` with either stop date is refused for every role; `setStopDates` writes an audit entry and announces the change; its validation refuses a `ceased_on` before incorporation or more than 366 days ahead.
  - Verify: `npm test -- tests/main/clients/clients.test.ts`, `npm run typecheck`, `npm run lint`
  - Branch: `feat/stop-deadlines`
  - Commit: `test(clients): cover the stop-date guard`

- [ ] P7.40 Teach the rules `stopsOn` and `tradingStoppedOn`
  - Why: C15.20; 07 §36.5 (what the rules do)
  - Files: `src/shared/domain/deadlines.ts`, `src/main/records/compliance/facts.ts`, `tests/shared/compliance/deadlines.test.ts`
  - Depends on: P2.53, P7.39, P7.21
  - Acceptance: both dates join `CLIENT_FACT_COLUMNS` and reach the rules as `stopsOn` and `tradingStoppedOn`; nothing whose period opens (`opensOn`) after `stopsOn` is made, for any kind; the cycle containing `stopsOn` is kept with the basis note "the business stopped on {date}: check whether this final one is needed"; `tradingStoppedOn` offers to stop VAT, PAYE (the payroll year end and P11D of that tax year kept), CIS and MTD, and never stops accounts, confirmation statements or SA (accounts and confirmation statements carry the basis note "Trading stopped on {date}; dormant accounts and confirmation statements are still due until the company is dissolved"); tests cover each kind.
  - Verify: `npm test -- tests/shared/compliance/deadlines.test.ts`, `npm run typecheck`, `npm run lint`
  - Branch: `feat/stop-deadlines`
  - Commit: `feat(compliance): stop deadlines from the stop dates in the rules`

- [ ] P7.41 Keep winding-down clients on the deadline lists
  - Why: C15.21; 07 §36.5 (visibility while winding down)
  - Files: `src/main/records/compliance/deadlines.ts`, `src/main/records/compliance/listeners.ts`, `tests/main/compliance/deadlines.test.ts`
  - Depends on: P2.53, P7.40
  - Acceptance: `deadlineClientsSql()` and its TypeScript twin `isDeadlineClient()` replace `liveClientsSql` in `openWhere`, `regenerateAllDeadlines`, `applyFacts` and `clientDeadlines`: live, or winding down (Ceased or Dissolved, or dissolved at Companies House, whether or not `ceased_on` is set); only a former client stays hidden; a winding-down client's open rows stay on every list and count; without `ceased_on`, no new occurrence opening after today is made; both stop dates join `DEADLINE_FIELDS`, so a change regenerates; tests cover a Ceased client's final returns staying listed and a former client's rows hidden.
  - Verify: `npm test -- tests/main/compliance/deadlines.test.ts`, `npm run typecheck`, `npm run lint`
  - Branch: `feat/stop-deadlines`
  - Commit: `feat(compliance): keep winding-down clients on the deadline lists`

- [ ] P7.41a Add health checks H9 (with H9a and H9b), H10 and H11
  - Why: C15.21a; 07 §36.9
  - Files: `src/main/records/compliance/health.ts`, `src/shared/contracts/compliance.ts`, `tests/main/compliance/health.test.ts`
  - Depends on: P2.53, P7.41, P7.18a
  - Acceptance: H9 open generated rows (rule not `*.hmrc@*`) whose period opens after `ceased_on` (must be 0); H9a open HMRC rows flagged `hmrc_after_stop` (for review); H9b open imported or manual rows after `ceased_on` kept in the stop preview or added later (for review); H10 winding-down clients without `ceased_on` (target 0); H11 former clients with hidden open rows; the health result type carries them; tests seed each case.
  - Verify: `npm test -- tests/main/compliance/health.test.ts`, `npm run typecheck`, `npm run lint`
  - Branch: `feat/stop-deadlines`
  - Commit: `feat(compliance): check stopped and winding-down clients in the health check`

- [ ] P7.41b Return the stop dates and hidden open rows in the client-deadlines result
  - Why: C15.21b; 07 §36.3 (client file), §36.5
  - Files: `src/shared/contracts/compliance.ts`, `src/main/records/compliance/deadlines.ts`, `tests/main/compliance/deadlines.test.ts`
  - Depends on: P2.53, P7.41
  - Acceptance: the client-deadlines result gains `stoppedOn`, `tradingStoppedOn` and `hiddenOpen` (the count of a former client's hidden open rows, for "{n} open deadlines are hidden because {client} is a former client"); tests cover a stopped client and a former client.
  - Verify: `npm test -- tests/main/compliance/deadlines.test.ts`, `npm run typecheck`, `npm run lint`
  - Branch: `feat/stop-deadlines`
  - Commit: `feat(compliance): return stop dates and hidden rows for the client file`

- [ ] P7.41c Cover winding-down clients in the risk report's deadline reasons
  - Why: C15.21c; 07 §36.5 (`analytics/risk.ts:247`)
  - Files: `src/main/records/analytics/risk.ts`, `tests/main/analytics/risk.test.ts`
  - Depends on: P2.53, P7.41
  - Acceptance: the risk report's deadline reasons use `deadlineClientsSql()`, so a winding-down client's open rows count until closed; a former client's do not; tested.
  - Verify: `npm test -- tests/main/analytics/risk.test.ts`, `npm run typecheck`, `npm run lint`
  - Branch: `feat/stop-deadlines`
  - Commit: `feat(analytics): include winding-down clients in deadline risk`

- [ ] P7.41d Cover winding-down clients in client communications' deadline merge fields
  - Why: C15.21d; 07 §36.5 (`comms/templates.ts`)
  - Files: `src/main/records/comms/templates.ts`, `tests/main/comms/templates.test.ts`
  - Depends on: P2.53, P7.41
  - Acceptance: the deadline merge fields and suggestions include a winding-down client's open rows; the AML and engagement-letter guard is unchanged; tested.
  - Verify: `npm test -- tests/main/comms/templates.test.ts`, `npm run typecheck`, `npm run lint`
  - Branch: `feat/stop-deadlines`
  - Commit: `feat(comms): include winding-down clients in deadline merge fields`

- [ ] P7.42 Add the stop service: preview, stop and undo
  - Why: C15.22; 07 §36.5 (the action, round trips), §36.9
  - Files: `src/main/records/compliance/stop.ts` (new, proposed name), `tests/main/compliance/stop.test.ts` (new, proposed name)
  - Depends on: P2.53, P7.41
  - Acceptance: `previewStop` takes the recorded fact (ceased, trading stopped, or both) and shows the effect, with a breaker count field that is 0 until Part C's circuit breaker exists (§36.8, C10); `stop` in one transaction sets the dates through `setStopDates()`, marks the chosen imported and manual rows not needed (kept rows audited with "Kept after the stop on {date} by {name}"), optionally sets the status to Ceased or Dissolved (only when the date is today or earlier) and records the status before the stop in the audit entry; rows opening after `stopsOn` are deleted when untouched and retired when touched (note, hand assignment, task link, HMRC submission, or overdue: status `not_needed`, rule `retired:{old rule}`, reason "No longer applies: deadlines stopped from {date}"); `undoStop` clears the dates, restores the status through `setClientStatus` (refused with "{client} is now {status}; change the status first or keep the stop" if it has changed since) and regenerates (retired rows return on the same key and id, deleted untouched rows are made again, rows the stop marked not needed are offered for reopening). Round-trip tests check the same (kind, period end, status) set, the same ids for touched and overdue rows, the client's status and the same rows on the lists and Home; and a back-dated stop then undo with an untouched VAT row more than 31 days overdue.
  - Verify: `npm test -- tests/main/compliance/stop.test.ts`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Note: §36.5 has `stop` record the final CT period; that needs `accounting_periods` (P7.45) and is P7.51's work, so this task leaves it out.
  - Branch: `feat/stop-deadlines`
  - Commit: `feat(compliance): stop a client's deadlines from a date, and undo it`

- [ ] P7.43 Declare, handle and classify the stop channels
  - Why: C15.23; 07 §36.5, §33 (channels rule); OD-53
  - Files: `src/shared/contracts/compliance.ts`, `src/main/ipc/compliance.ts`, `tests/main/access-matrix.test.ts`
  - Depends on: P2.53, P7.42, P1.42
  - Acceptance: `deadlines.previewStop`, `deadlines.stop` and `deadlines.undoStop` are declared, handled through P7.42's service and classified; managers and partners only, staff refused; the writes are refused while read-only; `tests/contract.test.ts` passes unchanged.
  - Verify: `npm test -- tests/main/access-matrix.test.ts tests/contract.test.ts`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `feat/stop-deadlines`
  - Commit: `feat(compliance): add the stop channels`

- [ ] P7.43a Test the stop handlers
  - Why: C15.23a; 07 §33 (handler tests are the lettered task)
  - Files: `tests/main/compliance/stop-handlers.test.ts` (new, proposed name)
  - Depends on: P2.53, P7.43
  - Acceptance: each channel works for a manager and a partner and is refused for staff; `deadlines.stop` and `deadlines.undoStop` are refused while read-only.
  - Verify: `npm test -- tests/main/compliance/stop-handlers.test.ts`, `npm run typecheck`, `npm run lint`
  - Branch: `feat/stop-deadlines`
  - Commit: `test(compliance): cover the stop handlers`

- [ ] P7.44 Build the Stop deadlines dialog: hook, presenter and wiring
  - Why: C15.24; 07 §36.5 (the action)
  - Files: `src/renderer/src/screens/compliance/stop/useStopDeadlines.ts` (new, proposed name), `src/renderer/src/screens/compliance/stop/StopDeadlinesView.tsx` (new, proposed name), `src/renderer/src/screens/compliance/ClientDeadlinesTab.tsx` (the container from P3.126)
  - Depends on: P2.53, P7.43a, P3.126
  - Acceptance: *Stop deadlines…* on the client file (managers and above) asks which fact is recorded (the business ceased; trading stopped; or both, with two dates side by side), shows the preview, lets a person keep or mark not needed each listed imported and manual row, offers the status change only when the date is today or earlier, and offers *Undo*; the presenter is visual only.
  - Verify: `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `feat/stop-deadlines`
  - Commit: `feat(compliance): add the Stop deadlines dialog`

- [ ] P7.44a Test the Stop deadlines dialog
  - Why: C15.24a; 07 §36.5
  - Files: `tests/renderer/compliance/stop.test.tsx` (new, proposed name)
  - Depends on: P2.53, P7.44
  - Acceptance: renderer tests cover the three choices, the preview, the status offer (hidden for a future date) and undo, including the refusal message when the status has changed since.
  - Verify: `npm test -- tests/renderer/compliance/stop.test.tsx`, `npm run typecheck`, `npm run lint`
  - Branch: `feat/stop-deadlines`
  - Commit: `test(compliance): cover the Stop deadlines dialog`

- [ ] P7.45 Add the `accounting_periods` table (compliance migration 0504)
  - Why: C15.25; 07 §36.7 (the model); OD-46 part 5
  - Files: `src/main/db/migrations/0500_compliance/0504_accounting_periods.ts` (new, proposed name), `src/main/db/migrations/0500_compliance/index.ts`, `src/main/db/schema.generated.ts` (regenerated)
  - Depends on: P2.53, P1.28
  - Acceptance: a new migration `{ id: '0504_accounting_periods', up(db) }` (0503 is P5.2's) creates `accounting_periods` with: client, scope (`accounts` or `ct`), starts on, ends on, change (`shortened`, `extended`, `one_off`, `first`, `final`, `correction`), the accounting reference date for the 7-day rule (s390(3)), the AA01 notice date, a required reason, evidence, origin (`person`, `companies_house`, `stop`), a limit exception (`over_18_months`, `align_group`, `administration`, `secretary_of_state`) with its reason, timestamps and who; `schema.generated.ts` is regenerated. One unit with P7.45a: built on one branch and ticked together after `npm test` passes.
  - Verify: `npm run typecheck`, `npm run lint`, `npx electron-vite build`; `npm test` runs once P7.45a is done
  - Branch: `feat/accounting-periods`
  - Commit: `feat(compliance): add the accounting_periods table`

- [ ] P7.45a Describe `accounting_periods` in the import dictionary and the schema document
  - Why: C15.25a; 07 §36.7; `CLAUDE.md` (schema changes only through migrations)
  - Files: `src/shared/contracts/import-dictionary.ts`; `docs/05_Schema.md` — the document edit is not a code file
  - Depends on: P2.53, P7.45
  - Acceptance: a dictionary entry for `accounting_periods` with labels for its columns; `05_Schema.md` gains the table; `tests/main/migrate.test.ts`, `tests/main/schema.test.ts` and `tests/main/import/explorer.test.ts` pass. One unit with P7.45: built on one branch and ticked together after `npm test` passes.
  - Verify: `npm test -- tests/main/migrate.test.ts tests/main/schema.test.ts tests/main/import/explorer.test.ts`, then `npm test`, `npm run typecheck`, `npm run lint`
  - Branch: `feat/accounting-periods`
  - Commit: `feat(compliance): describe the accounting_periods table`

- [ ] P7.46 Work out accounts and CT due dates from recorded periods, and validate a period
  - Why: C15.26; 07 §36.7 (due dates, validation); OD-54
  - Files: `src/shared/domain/accounting-periods.ts`, `src/shared/domain/deadlines.ts`, `tests/shared/compliance/accounting-periods.test.ts`
  - Depends on: P2.53, P7.26, P7.27, P7.45a, OD-54
  - Acceptance: the generator keeps recorded periods exactly; accounts due dates in the §36.7 order (s442(3) for a first period over 12 months, s442(2) otherwise, s390(3) reference date within 7 days, s442(4) for a shortened period, the base date for an extended one); each period of account over 12 months splits into CT periods of 12 months from its start, the last taking the remainder (s10(1)(a)); CT600 per para 14(1); CT payment 9 months and 1 day after each CT period; CT-scope periods replace the derived ones; pure `checkAccountingPeriod()` returns the §36.7 errors (end not after start; overlap within a scope; a filed accounts or CT600 or paid CT payment touched, "Reopen it first" naming the row; over 18 months without a partner's exception; an extension within 5 years without an exception and evidence; a notice for a previous period after its filing deadline; a shortened or extended change without the AA01 date; a reference date more than 7 days away), the s392 errors only for a person's `shortened` or `extended` change, and the warnings (a first period of 6 months or less recorded as `first`; an annual VAT client, OD-56; a difference from Companies House); `DEADLINE_RULES_VERSION` is bumped; each basis cites its section.
  - Verify: `npm test -- tests/shared/compliance/accounting-periods.test.ts`, `npm run typecheck`, `npm run lint`
  - Branch: `feat/accounting-periods`
  - Commit: `feat(compliance): work out deadlines from recorded accounting periods`

- [ ] P7.46a Test the due dates of recorded periods
  - Why: C15.26a; 07 §36.7 (examples)
  - Files: `tests/shared/compliance/deadlines.test.ts`
  - Depends on: P2.53, P7.46
  - Acceptance: the §36.7 examples hold (extended 1 Apr 2026 – 30 Jun 2027: accounts 31 Mar 2028, both CT600s 30 Jun 2028, payments 1 Jan 2028 and 1 Apr 2028; extended first period incorporated 1 Jan 2026 to 30 Jun 2027: accounts 1 Oct 2027; first period shortened to 31 Mar 2027 by notice on 1 Sep 2027: 1 Dec 2027; shortened 1 Apr – 31 Dec 2026 with notice on 15 Oct 2026: 30 Sep 2027); the 30-month administration-extended period gives the three CT periods, CT600s, payments and accounts date of §36.7.
  - Verify: `npm test -- tests/shared/compliance/deadlines.test.ts`, `npm run typecheck`, `npm run lint`
  - Branch: `feat/accounting-periods`
  - Commit: `test(compliance): cover due dates for recorded accounting periods`

- [ ] P7.47 Read `accounting_periods` in `loadFacts`
  - Why: C15.27; 07 §36.7
  - Files: `src/main/records/compliance/facts.ts`, `tests/main/compliance/facts.test.ts`
  - Depends on: P2.53, P7.46, P7.7a
  - Acceptance: `loadFacts` reads every client's recorded periods in one batch query (no query per client) and passes them to the generator; tested with several clients.
  - Verify: `npm test -- tests/main/compliance/facts.test.ts`, `npm run typecheck`, `npm run lint`
  - Branch: `feat/accounting-periods`
  - Commit: `feat(compliance): load recorded accounting periods with the facts`
  - Note: `tests/main/compliance/facts.test.ts` is created by P7.7a, which 07 does not name.

- [ ] P7.48 Add the period service: list, preview, save and remove
  - Why: C15.28; 07 §36.7 (existing rows)
  - Files: `src/main/records/compliance/periods.ts` (new, proposed name), `tests/main/compliance/periods.test.ts` (new, proposed name)
  - Depends on: P2.53, P7.47, P7.39
  - Acceptance: list returns each period with its source (*Recorded*, *From a filing*, *Worked out*, *Assumed shortened*); preview runs the planner without writing, with a breaker count field that is 0 until Part C's circuit breaker exists (§36.8, C10), and shows rows moved, added, retired and removed; save validates with `checkAccountingPeriod()` and in one transaction moves open generated accounts, CT600, CT payment and confirmation statement rows in place (one to one by largest overlap, never onto a used key; id, assignee, note, task link and HMRC link kept), deletes untouched rows of periods that are gone and retires touched or overdue ones, leaves filed and not-needed rows unchanged, and gives imported and manual rows a plan note; a change of accounting reference date writes the transitional period and the new year end through the clients domain's update in the same transaction; remove reverses a recorded period and revives retired rows. Tests include a year end changed and back.
  - Verify: `npm test -- tests/main/compliance/periods.test.ts`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `feat/accounting-periods`
  - Commit: `feat(compliance): change the accounting period and move its deadlines`

- [ ] P7.49 Declare, handle and classify the accounting-period channels
  - Why: C15.29; 07 §36.7, §33 (channels rule); OD-53
  - Files: `src/shared/contracts/compliance.ts`, `src/main/ipc/compliance.ts`, `tests/main/access-matrix.test.ts`
  - Depends on: P2.53, P7.48, P1.42
  - Acceptance: `accountingPeriods.list`, `accountingPeriods.preview`, `accountingPeriods.save` and `accountingPeriods.remove` are declared, handled through P7.48's service and classified; changing a period is for managers and partners, and a period over 18 months or a second extension within 5 years for partners only, with the exception (§30.7); the writes are refused while read-only; `tests/contract.test.ts` passes unchanged.
  - Verify: `npm test -- tests/main/access-matrix.test.ts tests/contract.test.ts`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `feat/accounting-periods`
  - Commit: `feat(compliance): add the accounting-period channels`

- [ ] P7.49a Test the accounting-period handlers
  - Why: C15.29a; 07 §33 (handler tests are the lettered task)
  - Files: `tests/main/compliance/periods-handlers.test.ts` (new, proposed name)
  - Depends on: P2.53, P7.49
  - Acceptance: list and preview work for the roles allowed; save and remove are refused for staff; a period over 18 months is refused for a manager and accepted for a partner with the exception; writes are refused while read-only.
  - Verify: `npm test -- tests/main/compliance/periods-handlers.test.ts`, `npm run typecheck`, `npm run lint`
  - Branch: `feat/accounting-periods`
  - Commit: `test(compliance): cover the accounting-period handlers`

- [ ] P7.50 Build the Accounting periods card and the Change dialog
  - Why: C15.30; 07 §36.7 (the screens), `period_change_assumed`
  - Files: `src/renderer/src/screens/compliance/periods/useAccountingPeriods.ts` (new, proposed name), `src/renderer/src/screens/compliance/periods/AccountingPeriodsView.tsx` (new, proposed name), `src/renderer/src/screens/compliance/periods/ChangePeriodView.tsx` (new, proposed name)
  - Depends on: P2.53, P7.49a
  - Acceptance: the card lists each period with its source; *Change the accounting period…* (managers) offers three modes (this period only; change the year end from now on; the year end was recorded wrongly), requires the AA01 date for a shortened or extended change, offers the 7-day option, shows the validation and the VAT warning, and previews the rows moved, added, retired and removed; an assumed-shortened period offers *Confirm as shortened* and *It was extended*, each opening the Change dialog prefilled; the presenters are visual only.
  - Verify: `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `feat/accounting-periods`
  - Commit: `feat(compliance): add the Accounting periods card and Change dialog`

- [ ] P7.50a Wire the periods card, the year-end hint and the Stop offer, with renderer tests
  - Why: C15.30a; 07 §36.7 (the screens), §36.5 (choosing Ceased or Dissolved offers *Stop deadlines…*)
  - Files: `src/renderer/src/screens/compliance/ClientDeadlinesTab.tsx` (the container from P3.126), `src/renderer/src/screens/clients/ClientEditDialogView.tsx` (after P3.72), `tests/renderer/compliance/periods.test.tsx` (new, proposed name)
  - Depends on: P2.53, P7.50, P7.44, P3.126, P3.72
  - Acceptance: the card sits on the client file's Deadlines tab; the client edit dialog's year end carries a hint pointing to the card; choosing Ceased or Dissolved offers *Stop deadlines…*; renderer tests cover the card, the three modes and the offer.
  - Verify: `npm test -- tests/renderer/compliance/periods.test.tsx`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `feat/accounting-periods`
  - Commit: `feat(compliance): show accounting periods on the client file`

- [ ] P7.51 Propose the final CT period when a stop records a trading stop
  - Why: C15.31; 07 §36.5 (the final CT period); OD-54
  - Files: `src/main/records/compliance/stop.ts`, `tests/main/compliance/stop.test.ts`
  - Depends on: P2.53, P7.42, P7.48
  - Acceptance: when `trading_ceased_on` is given, the stop proposes by default a CT-scope period from the start of the running CT period to the trading stop (change `final`, origin `stop`), never ending on a strike-off or dissolution date; a person may decline it with a reason; when declined, or when a trading stop exists without one, the plan problem `ct_period_ends_on_stop` shows; the open CT rows move onto it in place; undo removes it unless a filed row depends on it. Tests cover the §36.5 examples (year end 31 Mar, trading stopped 31 Dec 2026: payment 1 Oct 2027, CT600 31 Mar 2028; trading stopped 30 Jun 2026, dissolved 31 Dec 2026, year end 31 Dec: period 1 Jan – 30 Jun 2026, payment 1 Apr 2027, CT600 31 Dec 2027).
  - Verify: `npm test -- tests/main/compliance/stop.test.ts`, `npm run typecheck`, `npm run lint`
  - Branch: `feat/stop-final-ct-period`
  - Commit: `feat(compliance): propose the final CT period on a trading stop`

- [ ] P7.52 Add the pure Companies House cross-check
  - Why: C15.32; 07 §36.7 (Companies House cross-check); OD-27 (a)
  - Files: `src/shared/domain/accounting-periods.ts`, `tests/shared/compliance/accounting-periods.test.ts`
  - Depends on: P2.53, P7.46, P7.7a
  - Acceptance: a pure function compares the periods and accounts due dates with Companies House's facts and returns `ch_period_differs` and `ch_due_differs`, only when the data is under 30 days old; nothing is applied automatically; tested.
  - Verify: `npm test -- tests/shared/compliance/accounting-periods.test.ts`, `npm run typecheck`, `npm run lint`
  - Branch: `feat/ch-period-check`
  - Commit: `feat(compliance): compare accounting periods with Companies House`

- [ ] P7.52a Extend the Companies House fact source with made-up-to, the last period and the cessation date
  - Why: C15.32a; 07 §36.7, §36.5 (`date_of_cessation`, `companies-house/client.ts:150`)
  - Files: `src/main/integrations/companies-house/facts.ts`, `src/main/integrations/companies-house/client.ts`, `tests/main/integrations/ch-facts.test.ts`
  - Depends on: P2.53, P7.7b
  - Acceptance: the P7.7b fact source also supplies the next made-up-to date, the last accounting period and `date_of_cessation`; tested with a recorded response.
  - Verify: `npm test -- tests/main/integrations/ch-facts.test.ts`, `npm run typecheck`, `npm run lint`
  - Branch: `feat/ch-period-check`
  - Commit: `feat(integrations): supply periods and cessation from Companies House`

- [ ] P7.52b Show the cross-check in the period list and preview
  - Why: C15.32b; 07 §36.7
  - Files: `src/main/records/compliance/periods.ts`, `tests/main/compliance/periods.test.ts`
  - Depends on: P2.53, P7.48, P7.52, P7.52a, P7.35
  - Acceptance: list and preview carry `ch_period_differs` with *Record Companies House's period* (prefilled, origin `companies_house`) and `ch_due_differs` with *Use Companies House's date* (an override); neither is applied automatically; tested.
  - Verify: `npm test -- tests/main/compliance/periods.test.ts`, `npm run typecheck`, `npm run lint`
  - Branch: `feat/ch-period-check`
  - Commit: `feat(compliance): offer Companies House's period and date`

- [ ] P7.52c Suggest Companies House's cessation date in the stop preview
  - Why: C15.32c; 07 §36.5; OD-27 (a)
  - Files: `src/main/records/compliance/stop.ts`, `tests/main/compliance/stop.test.ts`
  - Depends on: P2.53, P7.42, P7.52a
  - Acceptance: for a company or LLP, `previewStop` returns Companies House's cessation date as the suggested `ceased_on`; it is never applied by itself; tested.
  - Verify: `npm test -- tests/main/compliance/stop.test.ts`, `npm run typecheck`, `npm run lint`
  - Branch: `feat/ch-period-check`
  - Commit: `feat(compliance): suggest Companies House's cessation date for a stop`

- [ ] P7.52d Show the Companies House notes on the periods card and the suggested stop date
  - Why: C15.32d; 07 §36.7 (the card), §36.5
  - Files: `src/renderer/src/screens/compliance/periods/AccountingPeriodsView.tsx`, `src/renderer/src/screens/compliance/stop/StopDeadlinesView.tsx`, `tests/renderer/compliance/periods.test.tsx`
  - Depends on: P2.53, P7.50a, P7.44, P7.52b, P7.52c
  - Acceptance: the card shows the Companies House notes with their two buttons; the stop dialog prefills the suggested date for a person to confirm; renderer tests cover both.
  - Verify: `npm test -- tests/renderer/compliance/periods.test.tsx`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `feat/ch-period-check`
  - Commit: `feat(compliance): show Companies House notes on periods and stops`

- [ ] P7.52e Add health check H15
  - Why: C15.32e; 07 §36.9
  - Files: `src/main/records/compliance/health.ts`, `tests/main/compliance/health.test.ts`
  - Depends on: P2.53, P7.52b, P7.18
  - Acceptance: `deadlineHealth()` gains H15, periods or due dates differing from Companies House; tested.
  - Verify: `npm test -- tests/main/compliance/health.test.ts`, `npm run typecheck`, `npm run lint`
  - Branch: `feat/ch-period-check`
  - Commit: `feat(compliance): count Companies House differences in the health check`

- [ ] P7.53 Prove that a re-import never merges into a manual row
  - Why: C15.33; 07 §36.6 (the engine matches by natural key whatever the origin, `engine.ts:352-355`)
  - Files: `tests/main/import/workbook.test.ts`, `src/main/import/core/project.ts`
  - Depends on: P2.53, P7.34
  - Acceptance: a test adds a manual row on a key the workbook also gives, re-imports, and asserts the manual row is unchanged (origin, rule, due date, basis); a guard in `project.ts` is added only if the test fails.
  - Verify: `npm test -- tests/main/import/workbook.test.ts`, `npm run typecheck`, `npm run lint`
  - Note: the matching is in `src/main/import/core/engine.ts`, which 07 does not list; if the guard cannot live in `project.ts`, that file would be needed.
  - Branch: `fix/reimport-manual-rows`
  - Commit: `test(import): prove a re-import never merges into a manual deadline` (or `fix(import): never merge a re-import into a manual deadline` if the guard is added)

---

## Phase 8 — Part C: the HMRC integration (after P2.53 and OD-30)

> OD-64 and OD-65 (2 Nov 2026): built now, ahead of Phases 1 and 2, on the HMRC path in *The order in full*; P2.53 no longer gates it, and OD-30 to OD-45 are decided. What waits for HMRC or the owner (P8.91 to P8.94, P8.96 to P8.100, P8.1b) stays in Stages 5 to 7.

Part C of `docs/07_Onboarding_Corrections.md` (§25–§35) covers:
- the HMRC foundation, in the sandbox first: OAuth, the sealed token store, fraud-prevention headers, one retry policy (§26.3) and the API log;
- agent authorisation;
- VAT (MTD) with Check a UK VAT number;
- synchronisation, reconciliation and verification: the shadow run, the two-phase circuit breaker and the frozen feed;
- MTD Income Tax, read-only;
- production readiness;
- the documents.

**Gate.** No code task may start before P2.53 is ticked (`CLAUDE.md`), and none before OD-30 (lift the PRD non-goal) is recorded in `07_Onboarding_Corrections.md` §32. P8.101 brings `01_PRD.md` in line first, and every code task here depends on it. The document tasks need only their decisions and the tasks they name, so the build order puts P8.101–P8.104, P8.107 and P8.108 in Stage 0.

**Rules that apply to every task.**
- **HMRC deadline data.** It reaches deadlines only through the shadow run, then a small pilot group, then everyone (`hmrc.feedsDeadlines` off → pilot → all). A partner records a sign-off before each step (OD-47).
- **When the feed stops.** HMRC's deadlines are kept, never deleted (OD-48).
- **VAT numbers.** One VAT number feeds one client; VAT group members are flagged, not given duplicate returns (OD-49).
- **Earlier returns.** Returns HMRC shows from before the practice took the client on are labelled "before your time" and kept out of its figures (OD-50).
- **Filing.** A VAT return is filed only after the client's approval has been recorded (OD-51).
- **Old VAT history.** Before HMRC is connected, it is tidied with *Treat as history* only, so HMRC can fill in the real filing dates (OD-52).

**Order.** P8.101 is listed first because every other task depends on it. Where a task depends on one listed after it (P8.1 on P8.20, P8.42 on P8.47 and P8.48, P8.60 on P8.60a, P8.63b on P8.64, P8.93 and P8.98 on P8.105), do the dependency first, even on a shared branch.

**Migrations.** They are 1210–1229 in the integrations range, numbered in build order. Each migration has its own data-dictionary task, which also adds the `05_Schema.md` entry; the two are one unit. HMRC data is deleted with the client (ON DELETE CASCADE), except filed-return receipts (§26.6).

**Channels.** A channel is declared, handled and classified in the access matrix in one task; `tests/contract.test.ts` is never edited (07 §33).

**Owner actions.** Tasks marked *owner action* (HMRC approvals, the production pilot) are done by the owner and recorded in `docs/PASSES.md`. They are not code.

### First: the PRD (C14.1, from 8G)

- [x] P8.101 Bring `01_PRD.md` in line with Part C — d2d6309
  - Why: C14.1; 07 §31 items 1, 2, 5 and 14, §30.7; OD-30, OD-31, OD-33, OD-36, OD-37, OD-38, OD-46, OD-53; opens GAP-19, GAP-20, GAP-21
  - Files: `docs/01_PRD.md` — documentation only
  - Depends on: OD-30, OD-31, OD-36, OD-37, OD-38, OD-46, OD-53; OD-33 for the "second factor" row
  - Acceptance: §7 and §4.6 lifted per OD-30 (HMRC filing and MTD through HMRC APIs no longer a non-goal; "the app makes no HMRC API call" removed) and OD-38 (the app may start HMRC's own payment journey and read its status, never takes card or bank details or moves money); if OD-33 (b), the §7 row reads "Single sign-on and passkeys"; §8 reads "works offline; HMRC and Companies House are optional connections"; §6.3 lists Disconnect and the API log export as open while read-only; §4.6's horizon per OD-46 (every period that has started, everything due within a year, and the next period after each one closed) with stories for adding a deadline, stopping deadlines and changing the accounting period (§36); §4.5 `ceased_on`; §3.2 rows for OD-53 and §30.7; US-HMRC stories under §4.14; gaps GAP-19 (no current-period deadlines from the workbook: DC-1 to DC-8), GAP-20 (no HMRC data), GAP-21 (no second factor for HMRC, linking GAP-06); KL rows for the rate limit and the market window.
  - Verify: `git diff --name-only` lists only `docs/01_PRD.md`
  - Branch: `docs/hmrc-prd`
  - Commit: `docs(prd): lift the HMRC non-goal and add Part C's stories and gaps`
  - Note: Brought 01_PRD.md in line with Part C: the HMRC non-goal lifted (OD-30, OD-31) and the payments and second-factor rows reworded (OD-38, OD-33 (b)); the OD-46 horizon with US-CMP-06 to US-CMP-09; the stop dates; target roles for HMRC and the deadline actions (OD-36, OD-53); US-HMRC-01 to US-HMRC-10; Disconnect and the API log export open while read-only (OD-37); §8 reworded; GAP-19 to GAP-21; KL-35 and KL-36. Documents only (git diff --name-only lists only docs/01_PRD.md), so the gates were not run; the pre-commit secret scan passed.

### 8A. HMRC foundation in the sandbox (C7)

- [x] P8.1 Add the HMRC configuration and its settings group — f3e69c3
  - Why: C7.1; 07 §25.3, §26.1, §26.5, §26.6; GAP-20
  - Files: `src/main/integrations/hmrc/config.ts` (new, proposed name), `src/main/integrations/hmrc/settings.ts` (new, proposed name), `tests/main/integrations/hmrc/settings.test.ts` (new, proposed name)
  - Depends on: OD-30, P8.101, OD-32, P8.20 (OD-64 lifts the Phase 2 gate)
  - Acceptance: `config.ts` holds the two environments (`sandbox`, `production`) as separate profiles with their base URLs, one pinned version per API (sent as `Accept: application/vnd.hmrc.<version>+json`), the registered redirect URI `http://localhost:8095/hmrc-callback` (fallbacks 8096–8099 only if registered, A3) and the scopes asked for up front: `read:vat`, `write:vat`, the five Agent Authorisation scopes and `hello`, plus `read:self-assessment` only if the production application is already subscribed; `settings.ts` is the HMRC settings group, with sealed values (the client secret) in `*_enc` keys sealed with `field-crypto`, in the pattern of `src/main/integrations/companies-house/settings.ts:23-24`; no read returns a sealed value; the test covers both environments, the scope list and the sealed keys.
  - Verify: `npm test -- tests/main/integrations/hmrc/settings.test.ts`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `feat/hmrc-config`
  - Commit: `feat(integrations): add the HMRC configuration and settings group`
  - Note: config.ts holds the sandbox and production profiles, pinned API versions, the 8095 redirect (fallbacks unused until A3) and the up-front scopes (R1 plus read:self-assessment in the sandbox only, until the production application is subscribed); settings.ts is the 'hmrc' group with each environment's client secret sealed in *_enc keys, never returned by a read. Gates on f3e69c3: typecheck, lint, npm test 2,003 of 2,003, electron-vite build pass; smoke not run (no screen changed).

- [x] P8.1a Deliver the sealed production client secret with the licence — bef4656
  - Why: C7.1a; 07 §31 item 6, OD-32 (a)
  - Files: `tools/licence-generator/issue.ts`, `src/main/licence/format.ts`, `tests/main/licence/format.test.ts` (as the design pass settles)
  - Depends on: OD-30, P8.101, P8.1, OD-32 (a) (OD-64 lifts the Phase 2 gate)
  - Acceptance: a short design pass is recorded first (the licence format version, the generator, rotation); then the licence carries the production client secret sealed, a licence update rotates it, and the risk of a secret shipped to every firm is recorded; `tests/main/licence/format.test.ts` passes.
  - Note: the file list is provisional until the design pass, which has no task of its own.
  - Verify: `npm test -- tests/main/licence/format.test.ts`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `feat/hmrc-licence-secret`
  - Commit: `feat(licence): carry the sealed HMRC client secret in the licence`
  - Note: The design pass (04_TRD.md §9.13) keeps the key format at version 2 and adds a companion HMRC block in format.ts: the production client secret sealed (AES-256-GCM, key from the licence key by HKDF), bound to the licence's signing key and serial, signed under its own domain, rotated by generation (hmrcSecretChange), with issueHmrcSecret in issue.ts and the risk recorded. Gates on bef4656: typecheck, lint, npm test 2,010 of 2,010, electron-vite build pass; smoke not run (no screen changed). The generator command and the app's intake of the block are filed as P8.1c and P8.1d.

- [x] P8.1c Issue the HMRC block from the vendor's licence tool — af5aafc
  - Why: C7.1a; OD-32 (a); P8.1a's design pass (`04_TRD.md` §9.13, *The HMRC block*) settled the block's format and issuer but left the command that the owner runs at S6.2
  - Files: `tools/licence-generator/commands.ts`, `tests/main/licence/generator.test.ts`, `tools/licence-generator/README.md` (documentation)
  - Depends on: P8.1a
  - Acceptance: `npm run licence -- hmrc-secret --serial N --generation G` finds licence N in the register, asks for the production client secret without echoing it (or reads it from an environment variable for scripted use), signs a block with the licence's own signing key (`issueHmrcSecret`) and prints it under the key with a short message for the firm; it never writes the secret to the register, a file or the output; a generation lower than one already issued for that firm, or a withdrawn licence, is refused; `--dev` signs with the development key; `verify` recognises a block and says which licence and generation it carries without showing the secret; the test runs the round with a made-up secret.
  - Verify: `npm test -- tests/main/licence/generator.test.ts`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `feat/hmrc-licence-secret`
  - Commit: `feat(licence): issue the HMRC block from the licence tool`
  - Note: Built the hmrc-secret command in the vendor's licence tool: it finds the licence in the register, asks twice for the secret without echoing it (or reads HMRC_PRODUCTION_SECRET), signs the block with the licence's own key (issueHmrcSecret), self-checks it, prints it under the key with a message for the firm, and records only the licence and generation in the register (a new hmrc-secret line in register.ts, the third code file, so a lower generation or a withdrawn licence is refused); verify names a block's licence and generation without the secret; --dev signs with the development key. Gates on af5aafc: typecheck, lint, npm test 2,460 of 2,460, electron-vite build pass; smoke not run (no screen changed).

- [x] P8.1d Take the HMRC block in with the licence and store its secret — 49b6e3b
  - Why: C7.1a; OD-32 (a); P8.1a's design pass (`04_TRD.md` §9.13): the app opens the block against the current licence key and seals the secret into the HMRC settings
  - Files: `src/main/integrations/hmrc/settings.ts`, `tests/main/integrations/hmrc/settings.test.ts`
  - Depends on: P8.1a, P8.1
  - Acceptance: a partner's `enterLicenceSecret` opens a block with `openHmrcBlock` against the current licence key and the trusted signing keys (the development key only in an unpackaged build), and by `hmrcSecretChange` replaces the sealed production secret and its generation (a new `production_secret_generation` key), leaves it for the same generation, or refuses a stale or foreign block with a plain sentence; the change is audited with the secret as a fingerprint only; no read returns the secret or the block; a partner's typed production secret (P8.1) is still accepted in a development build only; the test covers replace, same, stale, another licence's block and a forged one. The screen's box for the block goes with Settings → HMRC's screen task.
  - Verify: `npm test -- tests/main/integrations/hmrc/settings.test.ts`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `feat/hmrc-licence-secret`
  - Commit: `feat(integrations): store the HMRC secret delivered with the licence`
  - Note: Built enterLicenceSecret in the HMRC settings: it opens a partner's HMRC block against the current licence key and the trusted signing keys (development key only from source) and replaces, leaves or refuses (stale, another licence's, forged) the sealed production secret by generation (new production_secret_generation key), audited as a fingerprint; a typed production secret is now taken in a development build only, so the HMRC handlers' test (third code file) saves its made-up credentials as one. Gates on 49b6e3b: typecheck, lint, npm test 2,467 of 2,467, electron-vite build pass; smoke not run (no screen changed). The handler passing the licence key from the licence service (which has no accessor for the key yet) and the block's box go with Settings → HMRC's screen task.

- [x] P8.1e Give main's HMRC settings the licence key that applies now — 0491dd8
  - Why: C7.1a; OD-32 (a); P8.1a's design pass (`04_TRD.md` §9.13); a follow-up from P8.1d (batch 7). `enterLicenceSecret` (`src/main/integrations/hmrc/settings.ts:272`) opens the HMRC block against `LicenceContext.licenceKey`, the licence key that applies now, but the licence service gives out only that key's SHA-256 (`activeKeyHash`, `src/main/licence/service.ts:470`; `currentLicenceHash`, `src/main/licence/gate.ts:34`), and both say the key never leaves the service. Nothing can call `enterLicenceSecret` with a real key until it does.
  - Files: `src/main/licence/service.ts`, `src/main/licence/gate.ts`, `tests/main/licence/service.test.ts`; `docs/04_TRD.md` §9.13 — the document edit is not a code file
  - Depends on: P8.1d
  - Acceptance: `LicenceService` gains `activeKeyText(now)` (proposed name): the key `activeKey()` chooses, in the form `openHmrcBlock` binds a block to (`src/main/licence/format.ts:478`, and the form the vendor's tool issues it against, P8.1c), or null on the trial before any key is entered; `gate.ts` gains `currentLicenceKey()` (proposed name) for main's HMRC settings only, whose comment says it is never sent to the renderer, logged or audited. The two comments that say the key never leaves the service name the one place that takes it. `tests/main/licence/service.test.ts` holds that the text is the key `activeKeyHash` hashes, that it follows the key that applies now as keys are added (the newest covering today; on the trial, the next to start), and that it is null before any key is entered. `04_TRD.md` §9.13 names the accessor and its one caller.
  - Verify: `npm test -- tests/main/licence`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `feat/hmrc-licence-secret`
  - Commit: `feat(licence): give main's HMRC settings the licence key that applies now`
  - Note: LicenceService.activeKeyText() gives the canonical key activeKey() chooses (null on the trial before any key), and gate.ts's currentLicenceKey() passes it to main's HMRC settings only; tests hold it is the hashed key, opens a vendor-issued HMRC block and follows the key that applies; 04_TRD §9.13 names it. Gates on 0491dd8: typecheck, lint, npm test 2,693 of 2,693 and electron-vite build pass; no screen changed, so no smoke.

- [x] P8.1h Derive the `hmrcConnection.*` lists in the HMRC handler tests from the contract — 2f4aef5
  - Why: C7.1a; 07 §30.7 (OD-36); a follow-up from P8.1f's build (batch 8), which was stopped as blocked: `tests/main/integrations/hmrc/handlers.test.ts` keeps hand-written `VIEWS` and `CHANGES` lists (`:198-199`), and its first test (`:201-203`) holds that together they are every `hmrcConnection.*` channel, so declaring `hmrcConnection.enterLicenceSecret` fails it unless this file changes too. With the contract, the handler, the access matrix and `tests/main/integrations/hmrc/boundary.test.ts`, that made five code files for P8.1f. The contract already says which is which: every `hmrcConnection.*` channel of kind `read` is a view managers may use, and every one of kind `write` is a partner's change with the password entered again (07 §30.7).
  - Files: `tests/main/integrations/hmrc/handlers.test.ts`
  - Depends on: P8.14a
  - Acceptance: `VIEWS` is the `hmrcConnection.*` channels whose kind in `hmrcChannels` is `read`, and `CHANGES` those whose kind is `write`; neither is written out by hand. The first test holds that both are non-empty and that today's five views (`settings`, `status`, `testConnection`, `testHeaders`, `diagnostics`) and three changes (`saveSettings`, `connect`, `disconnect`) fall where they do now, so a kind changed by mistake still fails. The staff and manager tests are unchanged in what they hold. The partner test holds that, once the password is entered again, every change gets past both checks (its answer is neither `forbidden` nor `forbidden:reauth`), and that each change `inputFor` has an input for is `served`; so a new `hmrcConnection.*` write passes this file before its own tests (P8.1g for the block channel) give it an input. The read-only tests already derive their lists from the contract and are unchanged. No source file changes; the file's test count doesn't fall.
  - Verify: `npm test -- tests/main/integrations/hmrc/handlers.test.ts`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `feat/hmrc-licence-secret`
  - Commit: `test(integrations): derive the HMRC connection channel lists from the contract`
  - Note: VIEWS and CHANGES in the HMRC handler tests now come from each hmrcConnection channel's kind in hmrcChannels, with today's five views and three changes pinned; inputFor is a table, and the partner test lets a new write past both checks before it has an input. Gates on 2f4aef5: typecheck, lint, npm test 2,809 of 2,809 (handlers.test.ts 51 of 51, unchanged count) and electron-vite build pass; no screen changed, so no smoke.

- [x] P8.1i Give the HMRC handlers a test licence key and signing keys, and ready the boundary run for the block channel — 311e258
  - Why: C7.1a, C7.19; 07 §26.6 (no channel result carries the secret), OD-32 (a); a follow-up from P8.1f's build (batch 8). `tests/main/integrations/hmrc/boundary.test.ts` calls every HMRC channel as a partner and requires each to answer (`:462-489`), with a hand-written `ORDER` (`:397-419`, checked against the contract at `:461-463`) and a working input per channel (`inputFor`, `:421-452`). Declaring `hmrcConnection.enterLicenceSecret` needs a real answer there, which needs a licence key the handler can open a block against and a block signed with a key it trusts; the draft (batch 8's scratch patch `P8.1f-draft.patch`) let tests pass both through two new handler options. Done before P8.1f, so that P8.1f's commit, which must also classify the channel in `tests/main/access-matrix.test.ts` (a no-client-data channel is classified in `ACCESS` in the task that declares it, the matrix's header), stays within three code files and green.
  - Files: `src/main/ipc/hmrc.ts` (the two wiring options only), `tests/main/integrations/hmrc/boundary.test.ts`
  - Depends on: P8.1e, P8.14a
  - Acceptance: `HmrcHandlerWiring` gains `licenceKey?: () => string | null` (the licence key that applies now; `currentLicenceKey` from `src/main/licence/gate.ts` when left out, P8.1e) and `trustedKeys?: Readonly<Record<number, string>>` (the signing keys an HMRC block is checked against; `public-keys.ts`'s when left out, as `LicenceContext.trustedKeys`, `src/main/integrations/hmrc/settings.ts:225-232`), each with a comment saying it is for tests and is read by the block channel (P8.1f); no handler reads them yet, and `configureHmrcHandlers({})` clears them. In `boundary.test.ts`: `practice()` makes a test licence key with the licence helpers' vendor and an HMRC block for it signed with the development key, as `tests/main/integrations/hmrc/settings.test.ts` does (P8.1d), and passes both through the options; the block's secret and the block's text join the planted values, so the scan looks for them in every result, error and event and in the exported log, and the planted-values test still shows each found where it belongs. `ORDER` is derived from `hmrcChannels`, in the contract's order, with the three writes that change the sandbox's connection (`hmrcConnection.saveSettings`, `connect`, `disconnect`) last; `inputFor` becomes a table keyed by channel name, and a channel with no entry is called with none. The table already holds `hmrcConnection.enterLicenceSecret`'s `{ block }`, with a comment that P8.1f declares the channel and P8.1g checks every entry names one. The run still requires every channel to answer (`refused` empty) and no planted value to leak. Nothing else in `src` changes.
  - Verify: `npm test -- tests/main/integrations/hmrc/boundary.test.ts tests/main/integrations/hmrc/handlers.test.ts`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `feat/hmrc-licence-secret`
  - Commit: `test(integrations): ready the HMRC boundary run for the HMRC block channel`
  - Note: HmrcHandlerWiring gains the test-only licenceKey and trustedKeys options (read by P8.1f's block channel; no handler reads them yet), and the boundary run passes a test licence key and an HMRC block through them, plants the block's secret and text, derives ORDER from hmrcChannels with saveSettings, connect and disconnect last, and keys its inputs by channel name with enterLicenceSecret's { block } already in. The block is signed with the licence helpers' stand-in key, not the development key: a block must carry its licence key's signing-key id, so a development-signed block would need a development-signed licence key and would not exercise the trustedKeys option. Gates on 311e258: typecheck, lint, npm test 2,809 of 2,809 (boundary.test.ts 17 of 17) and electron-vite build pass; no screen changed, so no smoke.

- [x] P8.1f Add the `hmrcConnection.enterLicenceSecret` channel with its handler and access classification — 66c42aa
  - Why: C7.1a; OD-32 (a); 07 §30.7 (OD-36: a partner, with the password again, changes the HMRC settings); a follow-up from P8.1d (batch 7): no IPC channel calls `enterLicenceSecret`, so an installed copy has no way to take in the HMRC secret delivered with the licence. Re-cut after batch 8, whose build agent found the full `npm test` couldn't pass in three code files: the two HMRC tests with hand-written channel lists are readied first (P8.1h, P8.1i), so this task's commit changes only the contract, the handler and the access matrix and is green. The draft is batch 8's scratch patch `P8.1f-draft.patch` (contract, handler and access-matrix entry as built then).
  - Files: `src/shared/contracts/hmrc.ts`, `src/main/ipc/hmrc.ts`, `tests/main/access-matrix.test.ts`
  - Depends on: P8.1h, P8.1i, P8.1e, P8.14a, P1.42
  - Acceptance: `hmrcConnection.enterLicenceSecret` takes `{ block: string }` and returns the outcome (`replaced` or `same`), the block's generation and the HMRC settings as `hmrcConnection.settings` reads them; `kind: 'write'`, not open while read-only. The handler refuses anyone below partner, then asks for the password entered in the last few minutes (`requireRecentReauth(ctx, 'change the HMRC settings')`, as `hmrcConnection.saveSettings` does, `src/main/ipc/hmrc.ts:741-743`), then calls `enterLicenceSecret` with the licence key from the `licenceKey` option (`currentLicenceKey()` by default, P8.1e), the `trustedKeys` option and whether the build is packaged (P8.1i's options); a new secret (`replaced`) forgets the application token made with the old one, as a saved secret does; its plain-sentence refusals reach the screen on the `block` field. The reply never holds the secret or the block, and neither does the audit entry (a fingerprint only, P8.1d) or the app log. Declared, handled and classified (`no client data`, in `ACCESS`) in this task. Without a change to them: `tests/contract.test.ts`; `tests/main/integrations/hmrc/handlers.test.ts`, whose lists come from the contract (P8.1h), so the new channel is refused to staff and managers and asks a partner for the password; `tests/main/integrations/hmrc/boundary.test.ts`, whose run now calls the channel with P8.1i's block and gets `replaced`, with no planted value in the reply; and `tests/main/licence/handlers.test.ts`, which refuses it while read-only as an unflagged write. The full `npm test` passes on this task's commit.
  - Verify: `npm test -- tests/contract.test.ts tests/main/access-matrix.test.ts tests/main/integrations/hmrc tests/main/licence/handlers.test.ts`, then the full `npm test`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `feat/hmrc-licence-secret`
  - Commit: `feat(integrations): add the channel that takes in the HMRC block`
  - Note: The hmrcConnection.enterLicenceSecret channel is declared (write, { block } in; outcome, generation and settings out), handled (partners, recent password, the licence key and trusted keys from the wiring options, the application token forgotten on a new secret) and classified as no client data. Gates on 66c42aa: typecheck, lint, npm test 2,809 of 2,809 (boundary run gets an answer from the channel) and electron-vite build pass; no screen changed, so no smoke.

- [x] P8.1g Test the HMRC block channel — 3112d21
  - Why: C7.1a; 07 §30.7 (OD-36); a follow-up from P8.1d (batch 7)
  - Files: `tests/main/integrations/hmrc/handlers.test.ts`, `tests/main/integrations/hmrc/boundary.test.ts` (one check only)
  - Depends on: P8.1f
  - Acceptance: the handler tests show a member of staff and a manager refused; a partner without a recent password refused before the block is read; a partner's block taken in (`replaced`), then the same block again (`same`); a stale block, another licence's block and a forged one each refused with its sentence on `block`; a refusal on the trial before any licence key is entered; and no reply, audit row or captured log line holding the secret or the block's text. They pass the licence key and the signing keys through P8.1i's options, and `inputFor` gains the channel's input, so the partner test finds it `served`. `boundary.test.ts` gains the check P8.1i left for this task: every entry of the run's input table names a channel in `hmrcChannels`.
  - Verify: `npm test -- tests/main/integrations/hmrc/handlers.test.ts tests/main/integrations/hmrc/boundary.test.ts`, `npm run typecheck`, `npm run lint`
  - Branch: `feat/hmrc-licence-secret`
  - Commit: `test(integrations): cover the HMRC block channel`
  - Note: The HMRC handler tests cover the block channel: staff and managers refused, the password asked for before the block is read, a block replaced then the same, stale, other-licence and forged blocks refused on block, the trial refused (through the licenceKey option and from the licence service), and no reply, audit entry, event or log line holding the secret or the block; the boundary run checks every input-table entry names a channel in hmrcChannels. Gates on 3112d21: typecheck, lint, npm test 2,816 of 2,816 (handlers.test.ts 58, boundary.test.ts 17) and electron-vite build pass; no screen changed, so no smoke.

- [ ] P8.1b Ask for `read:self-assessment` in production, and tell a connection made without it to reconnect
  - Why: C7.1; 07 §25.3 (the scopes row: adding R2's scope later forces a new grant with 2-step verification, and the release says so); OD-31; the build order's review (pass 26)
  - Files: `src/main/integrations/hmrc/config.ts`, `src/main/integrations/hmrc/connections.ts`, `tests/main/integrations/hmrc/settings.test.ts`
  - Depends on: P2.53, OD-30, P8.101, P8.1, P8.6, P8.99
  - Acceptance: the production profile asks for `read:self-assessment` with R1's scopes, now that the production application is subscribed to the Income Tax APIs (P8.99); a production connection whose granted scopes (`hmrc_connections`, P8.5) lack a scope the profile asks for keeps working for VAT, shows "Reconnect to HMRC to read Income Tax" and makes no Income Tax call until a partner reconnects; the sandbox profile is unchanged; tests cover both profiles and a connection granted before the change.
  - Verify: `npm test -- tests/main/integrations/hmrc`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `feat/hmrc-income-tax-scope`
  - Commit: `feat(integrations): ask for the Income Tax scope in production`

- [x] P8.2 Add `HmrcPlatform` — 28b4c21
  - Why: C7.2; 07 §26.2 item 2, §26.4, §25.3 (TLS, no call from the renderer)
  - Files: `src/main/integrations/hmrc/platform.ts` (new, proposed name), `tests/main/integrations/hmrc/platform.test.ts` (new, proposed name)
  - Depends on: OD-30, P8.101, P2.8 (OD-64 lifts the Phase 2 gate)
  - Acceptance: `HmrcPlatform` gives the OD-16 transport of P2.8; `openBrowser` opens the system browser only at HMRC's two authorise URLs and a checked payment redirect, and refuses anything else; it reads the displays and window size (Electron `screen` and the main window), the OS facts (`os.networkInterfaces()`, the system offset, the OS user, maker and model through `reg.exe` on Windows and `sysctl hw.model` on macOS, no new dependency); the device id is a UUID made once per device and kept outside the data folder at `%ProgramData%\Bitopi\AETERNA CRM\device-id`, falling back to the per-user `HKCU\Software\Bitopi\AETERNA CRM` value the licence store uses (`src/main/licence/store.ts:201`) with the fallback logged, and an outside file elsewhere (`:232-236`); it is never the database's `install_id`; the test covers the allow-list and the device-id fallback.
  - Verify: `npm test -- tests/main/integrations/hmrc/platform.test.ts`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `feat/hmrc-platform`
  - Commit: `feat(integrations): add the HMRC platform layer`
  - Note: HmrcPlatform (src/main/integrations/hmrc/platform.ts) gives the OD-16 transport (net.fetch to HMRC's two API hosts only, no cache, no redirect), a browser allow-list of HMRC's two authorise URLs and its /pay/ page, the display, window, network, offset, OS-user and maker/model facts (reg.exe, sysctl hw.model), and a per-device UUID in %ProgramData% with the logged HKCU fallback; 04_TRD.md §9.11 and §10.6 updated. Gates on 28b4c21: typecheck, lint, npm test 2,029 of 2,029 (platform.test.ts 19 of 19), electron-vite build pass; no screen changed, so no smoke.

- [x] P8.3 Add PKCE and the loopback listener — e2495bd
  - Why: C7.3; 07 §25.3 (OAuth rules), §26.2 items 2–3
  - Files: `src/main/integrations/hmrc/oauth/pkce.ts` (new, proposed name), `src/main/integrations/hmrc/oauth/loopback.ts` (new, proposed name), `tests/main/integrations/hmrc/oauth.test.ts` (new, proposed name)
  - Depends on: OD-30, P8.101 (OD-64 lifts the Phase 2 gate)
  - Acceptance: PKCE S256 verifier and challenge and a random `state`; a one-shot listener on `127.0.0.1` and `::1`, port 8095, path `/hmrc-callback`, waiting 10 minutes; fallback ports 8096–8099 tried in order only if registered (A3); a busy port gives "Port 8095 is in use by another program"; a wrong `state` is refused; `error=access_denied` gives the friendly page and "HMRC sign-in was cancelled"; the friendly page says "You can close this window and return to AETERNA CRM."; the structure follows `src/main/email/microsoft.ts:63-81`, `:148-229`.
  - Verify: `npm test -- tests/main/integrations/hmrc/oauth.test.ts`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `feat/hmrc-oauth`
  - Commit: `feat(integrations): add PKCE and the HMRC loopback listener`
  - Note: PKCE S256 and state (oauth/pkce.ts) and the one-shot HMRC loopback listener (oauth/loopback.ts: 127.0.0.1 and ::1, port 8095, /hmrc-callback, 10 minutes, registered fallbacks in order, busy-port, wrong-state and access_denied handling); 04_TRD.md's egress row updated. Gates on e2495bd: typecheck, lint, npm test 2,047 of 2,047 (oauth.test.ts 18 of 18), electron-vite build pass; no screen changed, so no smoke.

- [x] P8.4 Build the authorise URL, exchange the code and get client-credentials tokens — ad58afb
  - Why: C7.4; 07 §25.3, §26.2 items 2, 3 and 5
  - Files: `src/main/integrations/hmrc/oauth/authorize.ts` (new, proposed name), `src/main/integrations/hmrc/oauth/client-credentials.ts` (new, proposed name), `tests/main/integrations/hmrc/oauth.test.ts`
  - Depends on: OD-30, P8.101, P8.3 (OD-64 lifts the Phase 2 gate)
  - Acceptance: the authorise URL carries the PKCE challenge, `state`, the scopes of §25.3 and the registered redirect URI, and never the client secret; the code is exchanged at once with the verifier and the secret; the client-credentials token for application-restricted calls is kept in memory for its 4 hours, with no refresh token; tests use a fake token endpoint.
  - Verify: `npm test -- tests/main/integrations/hmrc/oauth.test.ts`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `feat/hmrc-oauth`
  - Commit: `feat(integrations): add the HMRC authorise URL and token exchange`
  - Note: authorize.ts builds the authorise URL (PKCE S256 challenge, state, the profile's scopes, the registered redirect URI, never the secret), exchanges the code at once with the verifier and secret, and runs the sign-in through the loopback and system browser; postToTokenEndpoint() is shared with P8.6's refresh; client-credentials.ts holds the application token in memory for its 4 hours with no refresh token, one request for concurrent callers. Gates on ad58afb: typecheck, lint, npm test 2,064 of 2,064 and electron-vite build pass; no screen changed, so no smoke.

- [x] P8.5 Add the `hmrc_connections` table (integrations migration 1210) — 6c32d94
  - Why: C7.5; 07 §27.2 row 1210, §26.2 item 4, §26.5
  - Files: `src/main/db/migrations/1200_integrations/1210_hmrc_connections.ts` (new, proposed name), `src/main/db/migrations/1200_integrations/index.ts`, `src/main/db/schema.generated.ts` (regenerated)
  - Depends on: OD-30, P8.101, P1.28 (OD-64 lifts the Phase 2 gate)
  - Acceptance: a STRICT table with `environment` CHECK (`sandbox`, `production`), the ARN, the granted scopes, `refresh_token_enc` (sealed, with `encryptedCheck()`; context `hmrc_connections.refresh_token`), granted at, grant expires at (+18 months), last refreshed, status CHECK `connected` / `needs_reconnect` / `disconnected`, who connected, and the refresh lease (owner, started); one row per account, several accounts allowed; no access-token column; `tests/main/migrate.test.ts` and `tests/main/schema.test.ts` pass; `schema.generated.ts` is regenerated. One unit with P8.5a: built on one branch and ticked together after `npm test` passes.
  - Verify: `npm test -- tests/main/migrate.test.ts tests/main/schema.test.ts`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `feat/hmrc-connections`
  - Commit: `feat(integrations): add the hmrc_connections table`
  - Note: Migration 1210 adds the STRICT hmrc_connections table (environment, ARN, scopes, sealed refresh token, 18-month grant, status, who connected, refresh lease; one row per account per environment, no access-token column), with an index on connected_by for the fk-index test; schema.generated.ts regenerated. Built as one unit with P8.5a: gates on a123287: typecheck, lint, npm test 2,064 of 2,064, electron-vite build pass; smoke not run (no screen changed).

- [x] P8.5a Describe `hmrc_connections` in the data dictionary and the schema document — a123287
  - Why: C7.5a; 07 §27.2; `05_Schema.md` §4.3 rule 9 (`tests/main/import/explorer.test.ts:14-19`)
  - Files: `src/shared/contracts/import-dictionary.ts`; `docs/05_Schema.md` — the document edit is not a code file
  - Depends on: P8.5
  - Acceptance: a `TableSpec` for `hmrc_connections` in which the sealed refresh token is never shown; `05_Schema.md` describes the table in the per-table form; `tests/main/import/explorer.test.ts`, `tests/main/migrate.test.ts` and `tests/main/schema.test.ts` pass. One unit with P8.5: built on one branch and ticked together after `npm test` passes.
  - Verify: `npm test`, `npm run typecheck`, `npm run lint`
  - Branch: `feat/hmrc-connections`
  - Commit: `feat(integrations): describe hmrc_connections in the data dictionary`
  - Note: The dictionary describes hmrc_connections under The practice (managers, refresh token hidden); 05_Schema.md gains section 6.9.7, the 1200 range row, the access-matrix row and the counts. Gates on a123287: typecheck, lint, npm test 2,064 of 2,064, electron-vite build pass.

- [x] P8.6 Add connections and the token refresh — e490e57
  - Why: C7.6; 07 §25.3 (single-use refresh token, 18-month grant), §26.2 items 4 and 6, §26.3 (400 `invalid_grant`), §28 (refresh race, crash after rotation, grant expiry)
  - Files: `src/main/integrations/hmrc/connections.ts` (new, proposed name), `src/main/integrations/hmrc/oauth/refresh.ts` (new, proposed name), `tests/main/integrations/hmrc/refresh.test.ts` (new, proposed name)
  - Depends on: OD-30, P8.101, P8.5a (OD-64 lifts the Phase 2 gate)
  - Acceptance: one async lock per connection, every caller sharing one refresh promise; refresh 5 minutes before expiry; the new refresh token is sealed and written synchronously before the new access token is used; the access token is kept in memory only; "Refresh operation is already in progress" waits 2 s and reads the row again; `invalid_grant` sets `needs_reconnect`; tests: 20 concurrent calls with an expired token make exactly one token request and the stored token is the last issued; a save that throws after rotation leaves *needs reconnect* at the next start with no error dialog; an injected clock at +17 and +18 months.
  - Verify: `npm test -- tests/main/integrations/hmrc/refresh.test.ts`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `feat/hmrc-connections`
  - Commit: `feat(integrations): add HMRC connections and the locked token refresh`
  - Note: Built hmrc/connections.ts (the sealed refresh token, the 18-month grant, the status and the refresh lease in hmrc_connections) and hmrc/oauth/refresh.ts (one shared refresh promise per connection, refresh 5 minutes early, the rotated token written before the access token is used, access token in memory only, 2 s wait on 'already in progress', needs_reconnect on invalid_grant, an ended grant or a failed save), with 16 tests in refresh.test.ts. Gates on e490e57: typecheck, lint, npm test 2,080 of 2,080 and electron-vite build pass; no screen changed, so no smoke. The 60/30/7-day grant warnings and the hmrc.reconnect notification are left to the notification tasks (grantDaysLeft is ready for them).

- [x] P8.7 Add the waiting limiter, `HmrcError` and the error-code mapper — e64472b
  - Why: C7.7; 07 §25.3 (3 requests per second; error format), §26.3, §26.7
  - Files: `src/main/integrations/hmrc/http/limiter.ts` (new, proposed name), `src/main/integrations/hmrc/http/errors.ts` (new, proposed name), `src/shared/domain/hmrc/errors.ts` (new)
  - Depends on: OD-30, P8.101 (OD-64 lifts the Phase 2 gate)
  - Acceptance: the limiter makes callers wait for a token, pacing about 1 request per second sustained with bursts of at most 3 for a person's own action; `HmrcError` carries HMRC's `{code, message, errors[]}`; `src/shared/domain/hmrc/errors.ts` maps every documented code to a plain sentence and an action. Tests are P8.7a.
  - Verify: `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `feat/hmrc-http`
  - Commit: `feat(integrations): add the HMRC limiter and error mapper`
  - Note: Built the waiting limiter (1 a second sustained, bursts of 3 for a person's own action, never more than 3 in a second, a person's call ahead of queued background calls, pauseFor after a 429), HmrcError with HMRC's {code, message, errors[]}, status and correlation id, and the shared mapper from every documented code to a sentence and an action, with a fallback by status. Gates on e64472b: typecheck, lint, npm test 2,080 of 2,080 and electron-vite build pass; no screen changed, so no smoke. Tests are P8.7a.

- [x] P8.7a Test the limiter and the error mapper — 83ee6f6
  - Why: C7.7a; 07 §28 (429 throttling), §29.9 (fault injection)
  - Files: `tests/main/integrations/hmrc/limiter.test.ts` (new, proposed name), `tests/shared/integrations/hmrc/errors.test.ts` (new, proposed name)
  - Depends on: P8.7
  - Acceptance: with a fake clock, never more than 3 calls in a second; each documented code gives its sentence and action.
  - Verify: `npm test -- tests/main/integrations/hmrc/limiter.test.ts tests/shared/integrations/hmrc/errors.test.ts`, `npm run typecheck`, `npm run lint`
  - Branch: `feat/hmrc-http`
  - Commit: `test(integrations): cover the HMRC limiter and error mapper`
  - Note: Added the limiter tests on a fake clock (bursts, one a second sustained, never more than 3 calls in any second for a seeded mix, priority, the 429 pause, cancelling) and the mapper tests (every documented code gives its sentence and action, the status fallback, HmrcError parsing from fixtures). Gates on 83ee6f6: typecheck, lint, npm test 2,338 of 2,338 and electron-vite build pass; no screen changed, so no smoke.

- [x] P8.8 Encode and collect the fraud-prevention headers — 05dc01f
  - Why: C7.8; 07 §26.4 (the collectors and KB §C5 encoding), §28 (a fraud header cannot be collected)
  - Files: `src/main/integrations/hmrc/fph/encode.ts` (new, proposed name), `src/main/integrations/hmrc/fph/collect.ts` (new, proposed name), `tests/main/integrations/hmrc/fph.test.ts` (new, proposed name)
  - Depends on: OD-30, P8.101, P8.2 (OD-64 lifts the Phase 2 gate)
  - Acceptance: encoding is US-ASCII with values percent-encoded and separators not, IPv6 values and MACs percent-encoded and commas not, timestamps `yyyy-MM-ddThh:mm:ss.sssZ`; each collector of §26.4 (from `HmrcPlatform`, read immediately before each request for local IPs and MACs) returns a value or a reason and never a faked value; `Gov-Client-Multi-Factor` collects nothing today; `Gov-Vendor-Product-Name` comes from `PRODUCT_NAME` (`src/shared/product.ts`); `Gov-Vendor-Version` is `aeterna-crm=<app version from the build>`, never the Electron or Node version; tests cover the encoding and a collector that throws.
  - Verify: `npm test -- tests/main/integrations/hmrc/fph.test.ts`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `feat/hmrc-fph`
  - Commit: `feat(integrations): encode and collect the HMRC fraud-prevention headers`
  - Note: Built fph/encode.ts (KB §C5 percent-encoding, timestamps, UTC offset, US-ASCII check) and fph/collect.ts (one collector per §26.4 header, value or reason, interfaces read once per collection; Multi-Factor collects nothing today). Gates on 05dc01f: typecheck, lint, npm test 2,353 of 2,353 and electron-vite build pass; no screen changed, so no smoke. Loopback interfaces and the all-zero MAC are left out until the Test API or SDST confirms which adapters belong.

- [x] P8.9 Expose the licence key's hash — e42d0fe
  - Why: C7.9; 07 §26.4 (`Gov-Vendor-License-IDs`), OD-37
  - Files: `src/main/licence/service.ts`, `src/main/licence/gate.ts`, `tests/main/licence/service.test.ts`
  - Depends on: OD-30, P8.101 (OD-64 lifts the Phase 2 gate)
  - Acceptance: `activeKeyHash()` in the licence service returns the SHA-256 hex of the canonical licence key, and nothing on the trial (no key); the gate exposes it as `currentLicenceHash()`; the key itself is never returned; `tests/main/licence/service.test.ts` covers both.
  - Verify: `npm test -- tests/main/licence/service.test.ts`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `feat/hmrc-fph`
  - Commit: `feat(licence): expose the active licence key's hash`
  - Note: activeKeyHash() in the licence service returns the SHA-256 hex of the canonical key that applies now (the key the licence names, as the engine picks the firm), null on the trial before any key; the gate exposes it as currentLicenceHash(). Gates on e42d0fe: typecheck, lint, npm test 2,358 of 2,358 and electron-vite build pass; no screen changed, so no smoke.

- [x] P8.9a Build the header sets by connection method — 6755ecd
  - Why: C7.9a; 07 §26.4, OD-39
  - Files: `src/main/integrations/hmrc/fph/headers.ts` (new, proposed name), `tests/main/integrations/hmrc/fph.test.ts`
  - Depends on: OD-30, P8.101, P8.8, P8.9, OD-39 (OD-64 lifts the Phase 2 gate)
  - Acceptance: `DESKTOP_APP_DIRECT` (anything a person starts) sends the 14 headers of KB §C3; `BATCH_PROCESS_DIRECT` (the background sync) sends the batch set of 11 (no Multi-Factor, Screens or Window-Size); `Gov-Vendor-License-IDs` is `aeterna-crm=<currentLicenceHash()>`, percent-encoded; `Gov-Client-User-IDs` is `os=<OS user>&aeterna-crm=<CRM user id>`; in production a header may be left out or sent empty only when it is on HMRC's agreed list, otherwise the set reports the call blocked; in the sandbox it is left out; every omission is reported; tests cover both methods, an agreed omission in production, and a collector that throws in the sandbox and in production.
  - Verify: `npm test -- tests/main/integrations/hmrc/fph.test.ts`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `feat/hmrc-fph`
  - Commit: `feat(integrations): build the HMRC header sets by connection method`
  - Note: Built fph/headers.ts: the 14 KB §C3 headers for DESKTOP_APP_DIRECT and the batch 11 for BATCH_PROCESS_DIRECT, every omission reported; the sandbox leaves a missing header out, production lets only an omission on HMRC's agreed list through (left out or sent empty; the list, HMRC_AGREED_OMISSIONS, is empty until HMRC agrees in writing) and otherwise reports the call blocked. Gates on 6755ecd: typecheck, lint, npm test 2,368 of 2,368 and electron-vite build pass; no screen changed, so no smoke.

- [x] P8.10 Add the `hmrc_api_log` table (integrations migration 1211) — cae8522
  - Why: C7.10; 07 §27.2 row 1211, §26.3 (what the API log keeps), OD-44
  - Files: `src/main/db/migrations/1200_integrations/1211_hmrc_api_log.ts` (new, proposed name), `src/main/db/migrations/1200_integrations/index.ts`, `src/main/db/schema.generated.ts` (regenerated)
  - Depends on: OD-30, P8.101, P8.5a (OD-64 lifts the Phase 2 gate)
  - Acceptance: a STRICT table with `environment` CHECK (`sandbox`, `production`) and one row per HTTP attempt: time, run, connection, user (null for batch), client, API and version, method, path template, status, error code, correlation id, duration, attempt, connection method, omitted headers, `Deprecation` / `Sunset`, test scenario; no column for a token, body, period key, VRN or NINO; `tests/main/migrate.test.ts` and `tests/main/schema.test.ts` pass; `schema.generated.ts` is regenerated. One unit with P8.10a: built on one branch and ticked together after `npm test` passes.
  - Verify: `npm test -- tests/main/migrate.test.ts tests/main/schema.test.ts`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `feat/hmrc-client`
  - Commit: `feat(integrations): add the hmrc_api_log table`
  - Note: Migration 1211 adds the STRICT hmrc_api_log table: one row per HTTP attempt (environment, time, run, connection, person null for batch, client, API and version, method, path template refusing six digits in a row, status, error code, correlation id, duration, attempt, connection method, omitted headers, Deprecation and Sunset, sandbox-only test scenario), no column for a token, body, period key, VRN or NINO; run_id has no foreign key until hmrc_sync_runs (1221); schema.generated.ts regenerated. Built as one unit with P8.10a: gates on 11c1a63: typecheck, lint, npm test 2,368 of 2,368, electron-vite build pass; smoke not run (no screen changed).

- [x] P8.10a Describe `hmrc_api_log` in the data dictionary and the schema document — 11c1a63
  - Why: C7.10a; 07 §27.2 (dictionary: managers; kept 24 months); `05_Schema.md` §4.3 rule 9
  - Files: `src/shared/contracts/import-dictionary.ts`; `docs/05_Schema.md` — the document edit is not a code file
  - Depends on: P8.10
  - Acceptance: a `TableSpec` for `hmrc_api_log` browsable by managers; `05_Schema.md` describes the table in the per-table form with its 24-month retention; `tests/main/import/explorer.test.ts`, `tests/main/migrate.test.ts` and `tests/main/schema.test.ts` pass. One unit with P8.10: built on one branch and ticked together after `npm test` passes.
  - Verify: `npm test`, `npm run typecheck`, `npm run lint`
  - Branch: `feat/hmrc-client`
  - Commit: `feat(integrations): describe hmrc_api_log in the data dictionary`
  - Note: The dictionary describes hmrc_api_log under The practice, browsed by managers, linked to the client; 05_Schema.md gains section 6.9.8 with the 24-month retention, the range and access-matrix rows and the updated counts. Ticked with P8.10, the migration pair: gates on 11c1a63: typecheck, lint, npm test 2,368 of 2,368, electron-vite build pass.

- [x] P8.11 Add `HmrcClient` and the API log writer — 552c8f7
  - Why: C7.11; 07 §26.3 (the pipeline and the one retry policy), §28
  - Files: `src/main/integrations/hmrc/http/client.ts` (new, proposed name), `src/main/integrations/hmrc/api-log.ts` (new, proposed name), `tests/main/integrations/hmrc/client.test.ts` (new, proposed name)
  - Depends on: OD-30, P8.101, P8.6, P8.7a, P8.9a, P8.10a, P2.8 (OD-64 lifts the Phase 2 gate)
  - Acceptance: every call runs limiter → token → fraud headers for the call's connection method → `Accept` for the API → 30 s `AbortSignal` timeout → the OD-16 transport → map the result, with the §26.3 table as the one retry policy: 2xx parsed with `Deprecation`, `Sunset` and `Link` captured; 401 refreshes once and retries once, then probes with `/hello/user` and treats a successful probe as a client routing problem; 400 `invalid_grant` gives `needs_reconnect`; 403 and 404 as the table; 429 full-jitter back-off (base 2 s, cap 120 s, up to 5 tries); 500/502/504 and network errors on reads retried twice; 503 stops the run; a POST is never retried; every attempt writes an `hmrc_api_log` row that never holds a token, body, VRN or NINO; tests with a fake HTTP layer and an injected clock (two 500s then 200 succeeds; 401 with a successful and a failed probe; 429; 503).
  - Verify: `npm test -- tests/main/integrations/hmrc/client.test.ts`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `feat/hmrc-client`
  - Commit: `feat(integrations): add the HMRC client pipeline and API log`
  - Note: HmrcClient runs limiter, token, fraud headers by connection method, Accept, 30 s timeout and the OD-16 transport, with the §26.3 table as the one retry policy (401 refresh then /hello/user probe, 429 full jitter up to 5 tries, two retries of 5xx and network errors on reads, 503 stops the run, POST never retried, 404 NOT_FOUND as nothing held); api-log.ts writes one hmrc_api_log row per attempt with the path template only, and prunes after 24 months. Gates on 552c8f7: typecheck, lint, npm test 2,394 of 2,394, electron-vite build pass; smoke not run (no screen changed).

- [x] P8.11a Notify partners of a deprecated HMRC API version — a476452
  - Why: C7.11a; 07 §30.6 (`hmrc.deprecation`), §28 (an HMRC API version is deprecated)
  - Files: `src/main/integrations/hmrc/notices.ts` (new), `src/main/integrations/hmrc/http/client.ts`, `tests/main/integrations/hmrc/notices.test.ts` (new)
  - Depends on: OD-30, P8.101, P8.11 (OD-64 lifts the Phase 2 gate)
  - Acceptance: a captured `Deprecation` or `Sunset` header raises `hmrc.deprecation` to partners once per API version; a fixture with the headers gives one notification and a second call gives none.
  - Verify: `npm test -- tests/main/integrations/hmrc/notices.test.ts tests/main/integrations/hmrc/client.test.ts`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `feat/hmrc-client`
  - Commit: `feat(integrations): notify partners of deprecated HMRC API versions`
  - Note: notices.ts raises hmrc.deprecation for partners once per API version (never again, even after it is dealt with) from the Deprecation or Sunset header HmrcClient captures on a 2xx or nothing-held 404; a failing notice never fails the call. Gates on a476452: typecheck, lint, npm test 2,404 of 2,404 and electron-vite build pass (no screen changed, so no smoke).

- [x] P8.12 Add the Hello World client — c57c9b3
  - Why: C7.12; 07 §26.2 item 5, §26.4 (Diagnostics), §30.1 (Diagnostics)
  - Files: `src/main/integrations/hmrc/apis/hello.ts` (new), `src/main/integrations/hmrc/http/client.ts` (an endpoint's own `access`, since Hello World's three endpoints are authorised three ways), `tests/main/integrations/hmrc/apis.test.ts` (new). Split: the Test Fraud Prevention Headers client became P8.12a, because `client.ts` was a fourth file (plan rule 2).
  - Depends on: OD-30, P8.101, P8.11 (OD-64 lifts the Phase 2 gate)
  - Acceptance: Hello World `/hello/world` (open), `/hello/application` (client-credentials token) and `/hello/user` (user token, scope `hello`); *Test connection* runs the three in order and reports each on its own; version pinned; tests replay fixtures.
  - Verify: `npm test -- tests/main/integrations/hmrc/apis.test.ts`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `feat/hmrc-client`
  - Commit: `feat(integrations): add the HMRC Hello World client`
  - Note: Hello World's /hello/world (open), /hello/application (client-credentials) and /hello/user (user token) with Test connection running the three in order; HmrcCall takes an endpoint's own access. Gates on c57c9b3: typecheck, lint, npm test 2,417 of 2,417 and electron-vite build pass (no screen changed, so no smoke). The Test Fraud Prevention Headers client is split into P8.12a.

- [x] P8.12a Add the Test Fraud Prevention Headers client — f01689f
  - Why: C7.12; 07 §26.4 (Diagnostics), §30.1 (Diagnostics); split from P8.12 (plan rule 2)
  - Files: `src/main/integrations/hmrc/apis/test-fph.ts` (new, proposed name), `tests/main/integrations/hmrc/apis.test.ts`
  - Depends on: OD-30, P8.101, P8.11, P8.12 (OD-64 lifts the Phase 2 gate)
  - Acceptance: the Test Fraud Prevention Headers client calls `/validate` and `validation-feedback` for `vat-mtd` and each Income Tax API, with the client-credentials token, in the sandbox only (refused before anything is sent in production); each header's result is returned; version pinned; tests replay fixtures.
  - Verify: `npm test -- tests/main/integrations/hmrc/apis.test.ts`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `feat/hmrc-client`
  - Commit: `feat(integrations): add the HMRC fraud-header test client`
  - Note: Test Fraud Prevention Headers client: /validate and validation-feedback for vat-mtd and each Income Tax API, sandbox only, with each header's result. Gates on f01689f: typecheck, lint, npm test 2,427 of 2,427 and electron-vite build pass (no screen changed, so no smoke). The Income Tax API names in the feedback path are unverified until the sandbox answers.

- [x] P8.13 Add an empty `hmrcChannels` table to the integrations contract — ccf9344
  - Why: C7.13; 07 §26.1 (Contract)
  - Files: `src/shared/contracts/hmrc.ts` (new), `src/shared/contracts/integrations.ts`
  - Depends on: OD-30, P8.101 (OD-64 lifts the Phase 2 gate)
  - Acceptance: `HmrcContract` and `hmrcChannels … satisfies ChannelTable`, empty, spread into the integrations contract; `src/shared/ipc/contract.ts` and the preload are untouched; compliance's `hmrc.list`, `hmrc.get`, `hmrc.save` and `hmrc.delete` stay where they are; `tests/contract.test.ts` passes unchanged.
  - Verify: `npm test -- tests/contract.test.ts`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `feat/hmrc-contract`
  - Commit: `feat(integrations): add the HMRC channel table scaffold`
  - Note: Adds src/shared/contracts/hmrc.ts with an empty HmrcContract and hmrcChannels (satisfies ChannelTable), spread into the integrations contract; contract.ts, the preload and compliance's hmrc.* channels are untouched. Gates on ccf9344: typecheck, lint, npm test 2,427 of 2,427 (tests/contract.test.ts unchanged and passing) and electron-vite build pass; smoke not run, nothing a person sees changed.

- [x] P8.13a Add an empty `registerHmrcHandlers()` — 9b77841
  - Why: C7.13a; 07 §26.1 (Main process)
  - Files: `src/main/ipc/hmrc.ts` (new), `src/main/ipc/integrations.ts`
  - Depends on: OD-30, P8.101, P8.13 (OD-64 lifts the Phase 2 gate)
  - Acceptance: `registerHmrcHandlers()` is called from `registerIntegrationsHandlers()`; `src/main/ipc/register-all.ts` is untouched; `tests/contract.test.ts` passes unchanged.
  - Verify: `npm test -- tests/contract.test.ts`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `feat/hmrc-contract`
  - Commit: `feat(integrations): add the HMRC handler registration scaffold`
  - Note: Adds src/main/ipc/hmrc.ts with an empty registerHmrcHandlers(), called from registerIntegrationsHandlers(); register-all.ts untouched. Gates on 9b77841: typecheck, lint, npm test 2,427 of 2,427 (tests/contract.test.ts unchanged and passing) and electron-vite build pass; no screen changed, so no smoke.

- [x] P8.14 Add the `hmrcConnection.*` channels with their handlers and access classification — ff5b73e
  - Why: C7.14; 07 §26.1, §26.2, §30.1, §30.7, OD-36, OD-37; §33 (channels)
  - Files: `src/shared/contracts/hmrc.ts`, `src/main/ipc/hmrc.ts`, `tests/main/access-matrix.test.ts`
  - Depends on: OD-30, P8.101, P8.12, P8.12a, P8.13a, P1.42 (OD-64 lifts the Phase 2 gate)
  - Acceptance: `hmrcConnection.settings`, `hmrcConnection.saveSettings`, `hmrcConnection.status`, `hmrcConnection.connect`, `hmrcConnection.disconnect`, `hmrcConnection.testConnection`, `hmrcConnection.testHeaders` and `hmrcConnection.diagnostics` are declared, handled and classified in this task; inputs are checked with `src/main/ipc/input.ts`; role checks in main as §30.7: viewing Settings → HMRC is managers and partners, connect, reconnect, disconnect and the secret are partners with `requireRecentReauth` (`src/main/auth/reauth.ts:68-75`); no result carries a token, the secret (only its last four characters, in development builds) or a raw HMRC body; `tests/contract.test.ts` passes unchanged and the access-matrix test classifies every new channel. `hmrcConnection.connect` against production is refused while the licence is the trial (no entered licence; OD-37), and the sandbox stays open; changing the environment through `hmrcConnection.saveSettings` is partners only with `requireRecentReauth` (§26.5, §30.1).
  - Verify: `npm test -- tests/contract.test.ts tests/main/access-matrix.test.ts`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `feat/hmrc-contract`
  - Commit: `feat(integrations): add the HMRC connection channels`
  - Note: Built the eight hmrcConnection.* channels in contracts/hmrc.ts and ipc/hmrc.ts (managers and partners view; partners with requireRecentReauth save settings, connect and disconnect; a production connect on the trial is refused; connect takes the ARN, seals the refresh token and is audited; no token, secret or raw HMRC body in any result), all classified no client data in the access matrix. Gates on ff5b73e: typecheck, lint, npm test 2,427 of 2,427 and electron-vite build pass; no screen changed, so no smoke. The handler tests and Disconnect's allowWhenReadOnly flag are P8.14a's; the Developer Hub and Manage authority links are left to the screen (P8.16), since a URL in main or shared must be in the egress register.

- [x] P8.14a Test the connection handlers and keep Disconnect open while read-only — 921135f
  - Why: C7.14a; 07 §30.7 (read-only), OD-37; §33 (channels)
  - Files: `tests/main/integrations/hmrc/handlers.test.ts` (new), `src/shared/contracts/hmrc.ts` (the flag), `tests/main/licence/handlers.test.ts`; `docs/01_PRD.md` §6.3 — the document edit is not a code file
  - Depends on: P8.14, P1.55
  - Acceptance: handler tests cover the role and re-auth checks of §30.7 for every `hmrcConnection.*` channel; `hmrcConnection.disconnect` is flagged `allowWhenReadOnly`, added to P1.55's pinned list in `tests/main/licence/handlers.test.ts` and listed in `01_PRD.md` §6.3; every other HMRC write is refused while read-only. Tests: a production connect on the trial is refused, and a manager's environment change is refused.
  - Verify: `npm test -- tests/main/integrations/hmrc/handlers.test.ts tests/main/licence/handlers.test.ts tests/contract.test.ts`, `npm run typecheck`, `npm run lint`
  - Branch: `feat/hmrc-contract`
  - Commit: `feat(integrations): keep HMRC disconnect open while read-only, with handler tests`
  - Note: Flagged hmrcConnection.disconnect allowWhenReadOnly, pinned it in P1.55's list and a new 01_PRD.md §6.3 row (with ADMIN-GUIDE §5 and the licence README), and added handler tests for every hmrcConnection.* channel's role and re-auth checks, the trial's production refusal, a manager's environment change refused and Disconnect alone open while read-only. Gates on 921135f: typecheck, lint, npm test 2,440 of 2,440 and electron-vite build pass; no screen changed, so no smoke. The licence.ts header's read-only list is split to P8.14b (a fourth code file).

- [x] P8.14b Name HMRC Disconnect in the `licence.ts` header's read-only list — 9dba40b
  - Why: C7.14a; `01_PRD.md` §6.3 (*Pinned (P1.55)*: a flag added changes the table, the pinned list and the `licence.ts` header in the same task), OD-6 (b), OD-37. Split from P8.14a, whose three code files are the handler tests, the flag and the pinned list.
  - Files: `src/shared/contracts/licence.ts` (the header comment only)
  - Depends on: P8.14a
  - Acceptance: the header's list of what stays open while read-only names disconnecting from HMRC (`hmrcConnection.disconnect`), and its refused settings name HMRC's connect, settings and environment, as `01_PRD.md` §6.3, `tools/licence-generator/README.md` and `docs/ADMIN-GUIDE.md` §5 say after P8.14a; no code changes.
  - Verify: `npm test -- tests/main/licence/handlers.test.ts`, `npm run typecheck`, `npm run lint`
  - Branch: `feat/hmrc-contract`
  - Commit: `docs(licence): name HMRC Disconnect in the read-only list`
  - Note: Named disconnecting from HMRC in the licence.ts header's read-only list, and HMRC's connect, settings and environment among the refused settings, matching 01_PRD.md §6.3; comment only. Gates on 9dba40b: typecheck, lint, npm test 2,440 of 2,440 and electron-vite build pass; no screen changed, so no smoke.

- [x] P8.15 Add the HMRC events — 37c4070
  - Why: C7.15; 07 §26.1 (Events)
  - Files: `src/shared/ipc/events.ts`, its test
  - Depends on: OD-30, P8.101, P8.13 (OD-64 lifts the Phase 2 gate)
  - Acceptance: `hmrcConnection.changed`, `hmrcSync.progressed` and `hmrcData.changed` in the integrations block of `src/shared/ipc/events.ts` (integrator file); `tests/contract.test.ts` passes unchanged.
  - Note: 07 says "its test", but no test file for `events.ts` exists; event names are checked by `tests/contract.test.ts:65`, which §33 says is never edited. The test file has to be named before this task starts.
  - Verify: `npm test -- tests/contract.test.ts`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `feat/hmrc-contract`
  - Commit: `feat(integrations): add the HMRC events`
  - Note: Added hmrcConnection.changed, hmrcSync.progressed and hmrcData.changed to the integrations block of events.ts, with their payloads checked by the new tests/shared/integrations/hmrc/events.test.ts (the test file the note asked to be named); tests/contract.test.ts unchanged. Gates on 37c4070: typecheck, lint, npm test 2,443 of 2,443 and electron-vite build pass; no screen changed, so no smoke.

- [x] P8.16 Build Settings → HMRC: hook, presenter and container — fe526f0
  - Why: C7.16; 07 §30.1, §25.4 (connect screen text), §26.1 (Renderer), §26.5
  - Files: `src/renderer/src/screens/hmrc/settings/useHmrcSettings.ts` (new), `src/renderer/src/screens/hmrc/settings/HmrcSettingsView.tsx` (new), `src/renderer/src/screens/settings/HmrcSection.tsx` (new)
  - Depends on: OD-30, P8.101, P8.14 (OD-64 lifts the Phase 2 gate)
  - Acceptance: the hook calls the `hmrcConnection.*` channels; the view is visual only; the container is thin (`CLAUDE.md` *State Separation*); the header shows the environment badge (**Sandbox** amber, **Production** green) and the connected agent services account; the connection card shows *Connected*, *Needs reconnecting* or *Not connected*, the agent reference number, scopes granted, "Authority ends on {date}", who connected and when, one card per connection; **Connect to HMRC** / **Reconnect** carry the §25.4 connect-screen notice above the button; **Disconnect** says "To withdraw the authority at HMRC as well, use HMRC's *Manage authority* page", with the link; credentials read-only in packaged builds and **Replace…** in development builds; loading "Reading the HMRC connection…", empty "Not connected to HMRC", error `LoadProblem` "The HMRC settings couldn't be read" with Try again.
  - Verify: `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `feat/hmrc-settings-screen`
  - Commit: `feat(integrations): add the Settings → HMRC section`
  - Note: Built Settings → HMRC as useHmrcSettings (the hmrcConnection.* channels, connect/reconnect/disconnect, credentials and environment switch with withReauth), the visual-only HmrcSettingsView (environment badge, account, one card per connection, the §25.4 notice above Connect to HMRC and Reconnect, the Manage authority link under Disconnect, credentials read-only when packaged and Replace… in development, loading/empty/error states) and the thin HmrcSection. Gates on fe526f0: typecheck, lint, npm test 2,467 of 2,467, electron-vite build and smoke pass; the section is listed in Settings, and so visited by smoke, in P8.16a.

- [x] P8.16a List the HMRC section in Settings, with its test — ab0dc18
  - Why: C7.16a; 07 §30.1; §33 (smoke)
  - Files: `src/renderer/src/screens/settings/sections.ts`, `tests/renderer/integrations/hmrc/settings.test.tsx` (new)
  - Depends on: P8.16
  - Acceptance: section `hmrc` in `SETTINGS_SECTIONS` (integrator file), visible to managers and partners; the test covers the loading, empty, error and connected states; `npm run smoke` visits the section by itself (`e2e/smoke.mjs:33-34`), so `e2e/smoke.mjs` is not edited.
  - Verify: `npm test -- tests/renderer/integrations/hmrc/settings.test.tsx`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `feat/hmrc-settings-screen`
  - Commit: `feat(integrations): list the HMRC section in Settings`
  - Note: Listed section hmrc (HmrcSection) in SETTINGS_SECTIONS after Companies House, managers and partners only, with a renderer test of its listing, loading, empty, error and connected states and of connecting a typed ARN. Gates on ab0dc18: typecheck, lint, npm test 2,474 of 2,474, electron-vite build and smoke (13 settings sections) pass.

- [x] P8.16b Add the `hmrcApiLog.*` channels with their handlers and access classification — b5fea24
  - Why: C7.16b; 07 §26.3 (the API log), §30.1 (API log), §30.7
  - Files: `src/shared/contracts/hmrc.ts`, `src/main/ipc/hmrc.ts`, `tests/main/access-matrix.test.ts`
  - Depends on: OD-30, P8.101, P8.14a, P1.42 (OD-64 lifts the Phase 2 gate)
  - Acceptance: `hmrcApiLog.list` (filterable by date, API, status, error code and client) and `hmrcApiLog.export`, declared, handled and classified in this task; managers and partners only; `tests/contract.test.ts` passes unchanged and the access-matrix test classifies both. `hmrcApiLog.list` is `kind: 'read'` and `hmrcApiLog.export` is `kind: 'write'` (as `audit.exportCsv`, `src/shared/contracts/aml.ts:895`), so P8.16c's `allowWhenReadOnly` flag passes `tests/contract.test.ts:58-60`.
  - Verify: `npm test -- tests/contract.test.ts tests/main/access-matrix.test.ts`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `feat/hmrc-settings-screen`
  - Commit: `feat(integrations): add the HMRC API log channels`
  - Note: Added hmrcApiLog.list (a page newest first, filtered by environment, London dates, API, status or no answer, error code and client, with the filters' choices) and hmrcApiLog.export (matching entries as CSV via the save dialog, recorded in the audit log), managers and partners only; both are client-scoped, proved by proveClientScoping() fixtures at the end of tests/main/access-matrix.test.ts (the task's third file) rather than under tests/main/access/. Gates on b5fea24: typecheck, lint, npm test 2,476 of 2,476 and electron-vite build pass; no screen changed, so no smoke. The allowWhenReadOnly flag and handler tests are P8.16c's.

- [x] P8.16c Test the API log handlers and keep the export open while read-only — de7851d
  - Why: C7.16c; 07 §30.7 (read-only), OD-37
  - Files: `tests/main/integrations/hmrc/handlers.test.ts`, `src/shared/contracts/hmrc.ts` (the flag), `tests/main/licence/handlers.test.ts`; `docs/01_PRD.md` §6.3 — the document edit is not a code file
  - Depends on: P8.16b, P1.55
  - Acceptance: handler tests cover the role checks for both channels; `hmrcApiLog.export` is flagged `allowWhenReadOnly`, added to P1.55's pinned list and listed in `01_PRD.md` §6.3.
  - Verify: `npm test -- tests/main/integrations/hmrc/handlers.test.ts tests/main/licence/handlers.test.ts tests/contract.test.ts`, `npm run typecheck`, `npm run lint`
  - Branch: `feat/hmrc-settings-screen`
  - Commit: `feat(integrations): keep the HMRC API log export open while read-only, with handler tests`
  - Note: Flagged hmrcApiLog.export allowWhenReadOnly, pinned it in P1.55's list and 01_PRD.md §6.3's exports row (with ADMIN-GUIDE §5 and the licence README), and added handler tests for both hmrcApiLog channels' role checks, paging, filters, a cancelled save and the export served while read-only. Gates on de7851d: typecheck, lint, npm test 2,486 of 2,486 and electron-vite build pass; no screen changed, so no smoke. The licence.ts header's read-only list is split to P8.16ca (a fourth code file).

- [x] P8.16ca Name the HMRC API log export in the `licence.ts` header's read-only list — e1866f4
  - Why: C7.16c; `01_PRD.md` §6.3 (*Pinned (P1.55)*: a flag added changes the table, the pinned list and the `licence.ts` header in the same task), OD-6 (b), OD-37. Split from P8.16c, whose three code files are the handler tests, the flag and the pinned list (as P8.14b was from P8.14a).
  - Files: `src/shared/contracts/licence.ts` (the header comment only)
  - Depends on: P8.16c
  - Acceptance: the header's exports and prints in the list of what stays open while read-only name the HMRC API log (`hmrcApiLog.export`), as `01_PRD.md` §6.3, `tools/licence-generator/README.md` and `docs/ADMIN-GUIDE.md` §5 say after P8.16c; no code changes.
  - Verify: `npm test -- tests/main/licence/handlers.test.ts`, `npm run typecheck`, `npm run lint`
  - Branch: `feat/hmrc-settings-screen`
  - Commit: `docs(licence): name the HMRC API log export in the read-only list`
  - Note: Named the HMRC API log CSV (hmrcApiLog.export) in the licence.ts header's exports and prints kept open while read-only, matching 01_PRD.md §6.3; comment only. Gates on e1866f4: typecheck, lint, npm test 2,486 of 2,486 and electron-vite build pass; no screen changed, so no smoke.

- [x] P8.16d Add the box for the HMRC block on Settings → HMRC — 2c5b78e
  - Why: C7.16; 07 §30.1 (*Credentials*: packaged builds, "Supplied with your licence"), OD-32 (a); a follow-up from P8.1d (batch 7), whose acceptance leaves the box for the block to Settings → HMRC's screen task, which P8.16 built without it.
  - Files: `src/renderer/src/screens/hmrc/settings/useHmrcSettings.ts`, `src/renderer/src/screens/hmrc/settings/HmrcSettingsView.tsx`, `tests/renderer/integrations/hmrc/settings.test.tsx`
  - Depends on: P8.16, P8.1g
  - Acceptance: on the credentials card a partner sees **Enter the HMRC block…**: a box to paste the block that came with the licence key, and **Save**, sent through `hmrcConnection.enterLicenceSecret` with `withReauth`; the result says the secret was taken in with its generation, or that this block is already in use, and a refusal shows its sentence under the box. Managers see the read-only line only. The box is emptied after a save, and the block is held only in the box's own state until then. The hook holds the call and the state; the view stays visual only (`CLAUDE.md` *State Separation*). The test covers a partner's save, the same block again, a refusal shown on the box, and a manager seeing no box.
  - Verify: `npm test -- tests/renderer/integrations/hmrc/settings.test.tsx`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `feat/hmrc-settings-screen`
  - Commit: `feat(integrations): take the HMRC block in on Settings → HMRC`
  - Note: Settings → HMRC's credentials card gives a partner Enter the HMRC block…: a box whose block is sent through hmrcConnection.enterLicenceSecret with withReauth, a toast naming the generation or saying the block is already in use, a refusal's sentence under the box, and the box emptied after a save; managers see the read-only line only. Gates on 2c5b78e: typecheck, lint, npm test 2,820 of 2,820 (settings.test.tsx 10 of 10), electron-vite build and smoke pass.

- [x] P8.17 Build the Diagnostics and API log views: hook and presenters — 2599651
  - Why: C7.17; 07 §30.1 (Diagnostics, API log), §26.4 (Diagnostics)
  - Files: `src/renderer/src/screens/hmrc/settings/useHmrcDiagnostics.ts` (new), `src/renderer/src/screens/hmrc/settings/DiagnosticsView.tsx` (new), `src/renderer/src/screens/hmrc/settings/ApiLogView.tsx` (new)
  - Depends on: OD-30, P8.101, P8.16a, P8.16c (OD-64 lifts the Phase 2 gate)
  - Acceptance: **Test connection** (the three Hello World calls) in both environments; **Check the fraud-prevention headers** shows the local collector check (each header collected, or its agreed omission) in both environments, HMRC's Test API result in the sandbox only, and in production the link to the Developer Hub's *Fraud prevention* page; deprecation notices with their dates; requests and 429s today; the API log list with its filters and export; presenters are visual only.
  - Note: neither `HmrcSettingsView.tsx` nor `HmrcSection.tsx` is in this task's list, so 07 names no task that places these views in the section.
  - Verify: `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `feat/hmrc-settings-screen`
  - Commit: `feat(integrations): add the HMRC diagnostics and API log views`
  - Note: Built useHmrcDiagnostics() and useHmrcApiLog() with the visual-only DiagnosticsView (Test connection, the fraud-prevention header check with HMRC's Test API in the sandbox and the Developer Hub link in production, deprecation notices, calls and 429s today) and ApiLogView (filters by days, API, status, error code and client; paging; CSV export). Gates on 2599651: typecheck, lint, npm test 2,486 of 2,486, electron-vite build and smoke pass. The views are not yet placed in the HMRC section (no task names it); their tests are P8.17a.

- [x] P8.17a Test the Diagnostics and API log views — cbba222
  - Why: C7.17a; 07 §30.1
  - Files: `tests/renderer/integrations/hmrc/diagnostics.test.tsx` (new)
  - Depends on: P8.17
  - Acceptance: the tests cover the sandbox and production forms of the header check, the deprecation dates, and the API log filters and export.
  - Verify: `npm test -- tests/renderer/integrations/hmrc/diagnostics.test.tsx`, `npm run typecheck`, `npm run lint`
  - Branch: `feat/hmrc-settings-screen`
  - Commit: `test(integrations): cover the HMRC diagnostics and API log views`
  - Note: Added 21 renderer tests that draw DiagnosticsView and ApiLogView from their hooks over a fake bridge: today's figures, Test connection, the header check in its sandbox (Test API verdict and feedback) and production (Developer Hub link) forms, the deprecation dates in each form, and the API log's filters, states, paging and CSV export. Gates on cbba222: typecheck, lint, npm test 2,507 of 2,507 and electron-vite build pass; smoke not run, as only a test changed.

- [x] P8.17b Place the Diagnostics and API log views in Settings → HMRC — aedd191
  - Why: C7.17; 07 §30.1 (*Diagnostics*, *API log*; section `hmrc`, managers and partners); a follow-up from P8.17 and P8.17a (batch 7): `DiagnosticsView` and `ApiLogView`, with `useHmrcDiagnostics()` and `useHmrcApiLog()` (`src/renderer/src/screens/hmrc/settings/`), are built and tested but drawn nowhere, because neither `HmrcSettingsView.tsx` nor `HmrcSection.tsx` was in P8.17's files.
  - Files: `src/renderer/src/screens/settings/HmrcSection.tsx`, `tests/renderer/integrations/hmrc/diagnostics.test.tsx`, `tests/renderer/integrations/hmrc/settings.test.tsx` (the smoke shot is P8.17ba; see Split)
  - Depends on: P8.17a, P8.16a
  - Acceptance: the thin `HmrcSection` draws `DiagnosticsView` from `useHmrcDiagnostics()` and `ApiLogView` from `useHmrcApiLog()` after `HmrcSettingsView`, in 07 §30.1's order, for managers and partners (the section's `minRole: 'manager'`, `src/renderer/src/screens/settings/sections.ts`); the container keeps no state of its own. The renderer test draws the section for a manager and for a partner and finds both views. `npm run smoke`, which visits every settings section (`e2e/smoke.mjs` step 4), reaches Settings → HMRC with both views drawn and no console error; the screenshot that shows them is P8.17ba.
  - Split: drawing the two views under the connection makes three alerts where `tests/renderer/integrations/hmrc/settings.test.tsx` found one when nothing answers their channels, so its retry test now picks the settings' own alert, and that file is this task's third; the smoke script's settings visit takes no screenshot of any section, so the shot of Settings → HMRC that shows both views is P8.17ba.
  - Verify: `npm test -- tests/renderer/integrations/hmrc`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `feat/hmrc-settings-screen`
  - Commit: `feat(integrations): place the HMRC diagnostics and API log in Settings`
  - Note: The Settings → HMRC container draws DiagnosticsView and ApiLogView from their hooks after HmrcSettingsView, in §30.1's order, keeping no state; tested for a manager and a partner, and the settings retry test now picks the settings' own alert. Gates on aedd191: typecheck, lint, npm test 2,695 of 2,695, electron-vite build and smoke pass. The smoke screenshot of the two views is split into P8.17ba.

- [x] P8.17ba Show the HMRC diagnostics and API log in the smoke screenshots — 6fe7ae5
  - Why: C7.17; 07 §30.1; split from P8.17b: `e2e/smoke.mjs` step 4 visits every settings section but screenshots none, so nothing shows that Settings → HMRC draws Diagnostics and the API log in the built app.
  - Files: `e2e/smoke.mjs`
  - Depends on: P8.17b
  - Acceptance: after its visit of every settings section, `npm run smoke` opens Settings → HMRC, waits for `hmrc-diagnostics` and `hmrc-api-log` and for the section to settle, and saves a screenshot with each in view (scrolling the main panel to them when they are below the fold, for example `settings-hmrc-diagnostics.png` and `settings-hmrc-api-log.png` in `test-results/smoke/`); a view that never appears is a smoke problem, not a skipped shot.
  - Verify: `npm run smoke`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `feat/hmrc-settings-screen`
  - Commit: `test(integrations): show the HMRC diagnostics and API log in the smoke screenshots`
  - Note: The smoke run opens Settings → HMRC after its section visit, waits for Diagnostics and the API log, scrolls each into view and saves settings-hmrc-diagnostics.png and settings-hmrc-api-log.png. Gates on 6fe7ae5: typecheck, lint, npm test 2,695 of 2,695, electron-vite build and smoke pass.

- [x] P8.18 Add the sandbox tool clients — 75f4476
  - Why: C7.18; 07 §26.2 item 5, §26.5
  - Files: `src/main/integrations/hmrc/apis/test-user.ts` (new, proposed name), `tests/main/integrations/hmrc/sandbox-apis.test.ts` (new, proposed name)
  - Depends on: OD-30, P8.101, P8.11 (OD-64 lifts the Phase 2 gate)
  - Acceptance: a Create Test User client (client-credentials token), sandbox only; version pinned; tests replay fixtures.
  - Split: HMRC's Agent Authorisation Test Support 1.0 accepts an invitation with `PUT /agent-authorisation-test-support/invitations/{invitationId}` and rejects it with `DELETE` on the same path (HMRC's OpenAPI file, read 8 Nov 2026), while `HmrcClient` and the transport send only GET and POST (`http/client.ts`, `platform.ts`). Widening them would be a fourth and fifth code file, so the PUT and DELETE support is P8.18d and the Agent Authorisation Test Support client is P8.18e.
  - Verify: `npm test -- tests/main/integrations/hmrc/sandbox-apis.test.ts`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `feat/hmrc-sandbox-tools`
  - Commit: `feat(integrations): add the HMRC sandbox tool clients`
  - Note: Create Test User 1.0 client (agents, organisations, individuals, services list; sandbox only, application token, version pinned) with fixture tests; the Agent Authorisation Test Support client needs PUT and DELETE in HmrcClient, so it is split into P8.18d and P8.18e. Gates on 75f4476: typecheck, lint, npm test 2,523 of 2,523 and electron-vite build pass; smoke not run (no screen changed).

- [x] P8.18d Send PUT and DELETE through `HmrcClient` — 4169f88
  - Why: C7.18; 07 §26.2 item 5, §26.3 (the one pipeline and its retry policy); split from P8.18
  - Files: `src/main/integrations/hmrc/http/client.ts`, `src/main/integrations/hmrc/platform.ts`, `tests/main/integrations/hmrc/client.test.ts`
  - Depends on: OD-30, P8.101, P8.11 (OD-64 lifts the Phase 2 gate)
  - Acceptance: an `HmrcCall` and the transport's request may be `PUT` or `DELETE` as well as GET and POST (the `hmrc_api_log.method` check already allows them, migration 1211); every method but GET is a write under §26.3: no refresh-and-retry after a 401, no retry after a 429, a 5xx or a network error (`outcome-unknown`), as POST is today; a PUT with no body is sent with an empty body so HMRC gets `Content-Length: 0`; the tests replay fixtures.
  - Verify: `npm test -- tests/main/integrations/hmrc/client.test.ts`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `feat/hmrc-sandbox-tools`
  - Commit: `feat(integrations): send PUT and DELETE through the HMRC client`
  - Note: HmrcCall and the transport take PUT and DELETE; every method but GET is a write that is never retried, and a PUT with no body goes with an empty one. Gates on 4169f88: typecheck, lint, npm test 2,530 of 2,530 and electron-vite build pass; smoke not run (no screen changed).

- [x] P8.18e Add the Agent Authorisation Test Support client — ce63108
  - Why: C7.18; 07 §26.2 item 5 (open, no token), §26.5, §29.10 step 2 (accept through Agent Authorisation Test Support); split from P8.18
  - Files: `src/main/integrations/hmrc/apis/agent-test-support.ts` (new, proposed name), `tests/main/integrations/hmrc/sandbox-apis.test.ts`
  - Depends on: P8.18, P8.18d
  - Acceptance: accept (`PUT`) and reject (`DELETE`) an authorisation request by its id, open (no token), sandbox only, version 1.0 pinned; HMRC's 204 is success (including "already accepted" or "already rejected"), and its 404, 409 and 403 are told apart for the person; the tests replay fixtures.
  - Verify: `npm test -- tests/main/integrations/hmrc/sandbox-apis.test.ts`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `feat/hmrc-sandbox-tools`
  - Commit: `feat(integrations): add the HMRC Agent Authorisation Test Support client`
  - Note: Agent Authorisation Test Support 1.0 client: accept (PUT) and reject (DELETE) by id, open, sandbox only; 404, 409 and 403 returned as their own results, a configuration 403 thrown. Gates on ce63108: typecheck, lint, npm test 2,539 of 2,539 and electron-vite build pass; smoke not run (no screen changed).

- [x] P8.18a Add the `hmrcSandbox.*` channels with their handlers and access classification — 7c73703
  - Why: C7.18a; 07 §26.5 (test tools in development builds only, against the sandbox), §30.7 (Sandbox tools)
  - Files: `src/shared/contracts/hmrc.ts`, `src/main/ipc/hmrc.ts`, `tests/main/access-matrix.test.ts`
  - Depends on: OD-30, P8.101, P8.18, P8.18e, P8.14a, P1.42 (OD-64 lifts the Phase 2 gate)
  - Acceptance: the `hmrcSandbox.*` channels exist only in development builds and only against the sandbox, in the `dev.firstUser` pattern (`src/main/ipc/auth.ts:58-59`); partners only, as §30.7; declared, handled and classified in this task; `tests/contract.test.ts` passes unchanged.
  - Verify: `npm test -- tests/contract.test.ts tests/main/access-matrix.test.ts`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `feat/hmrc-sandbox-tools`
  - Commit: `feat(integrations): add the HMRC sandbox channels`
  - Note: Channels hmrcSandbox.services, createTestUser, answerInvitation, scenario and setScenario: not found in a packaged build (the dev.firstUser pattern), then partners only, then the sandbox only; the VAT scenario is held in memory for sandboxVatScenario(); classified as no client data. Gates on 7c73703: typecheck, lint, npm test 2,539 of 2,539 and electron-vite build pass; smoke not run (no screen changed).

- [x] P8.18b Test the sandbox handlers — b31e3ca
  - Why: C7.18b; 07 §26.5
  - Files: `tests/main/integrations/hmrc/handlers.test.ts`
  - Depends on: P8.18a
  - Acceptance: the tests show the `hmrcSandbox.*` channels refused in a packaged build and against production, and the role check of §30.7.
  - Verify: `npm test -- tests/main/integrations/hmrc/handlers.test.ts`, `npm run typecheck`, `npm run lint`
  - Branch: `feat/hmrc-sandbox-tools`
  - Commit: `test(integrations): cover the HMRC sandbox handlers`
  - Note: Handler tests for the five hmrcSandbox channels: not found in a packaged build before the role check, partner-only in a development build, refused against production, served against a faked sandbox, the test user's sign-in kept out of the logs, input refused before sending, and the VAT scenario held only on the sandbox. The tests showed createTestUser and answerInvitation tripping the unaudited-write check, so contracts/hmrc.ts flags them audited: false (their only row is the hmrc_api_log call). Gates on b31e3ca: typecheck, lint, npm test 2,551 of 2,551, electron-vite build pass; no screen changed, so no smoke.

- [x] P8.18c Build the sandbox tools and the scenario picker — 4e3d917
  - Why: C7.18c; 07 §26.5
  - Files: `src/renderer/src/screens/hmrc/sandbox/useSandboxTools.ts` (new), `src/renderer/src/screens/hmrc/sandbox/SandboxToolsView.tsx` (new), `tests/renderer/integrations/hmrc/sandbox.test.tsx` (new)
  - Depends on: P8.18b
  - Acceptance: a hook that calls the `hmrcSandbox.*` channels and a visual-only view with the scenario picker; shown only in development builds; the test covers the development-only rule.
  - Note: 07 lists no container or mount point for these tools.
  - Verify: `npm test -- tests/renderer/integrations/hmrc/sandbox.test.tsx`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `feat/hmrc-sandbox-tools`
  - Commit: `feat(integrations): add the HMRC sandbox tools`
  - Note: Added useSandboxTools() (the hmrcSandbox scenario picker, Create Test User and answering an authorisation request; hidden and calling nothing in a packaged build, a partner's only, sandbox only) and the visual-only SandboxToolsView, with tests of the development-only rule and each tool. Gates on 4e3d917: typecheck, lint, npm test 2,563 of 2,563, electron-vite build and smoke pass. The view has no mount point yet, as 07 names none.

- [x] P8.18f Place the sandbox tools in Settings → HMRC — c782153
  - Why: C7.18c; 07 §26.5 (test tools in development builds only, against the sandbox), §30.1 (*Sandbox tools*, the place named when this task was filed), §30.7 (partners); a follow-up from P8.18c (batch 7): `SandboxToolsView` and `useSandboxTools()` (`src/renderer/src/screens/hmrc/sandbox/`) are built and tested but drawn nowhere, because 07 named no place for them.
  - Files: `src/renderer/src/screens/settings/HmrcSection.tsx`, `tests/renderer/integrations/hmrc/sandbox.test.tsx`, `e2e/smoke.mjs` (added when built, so the smoke run shows it reaches the tools)
  - Depends on: P8.18c, P8.17b
  - Acceptance: `HmrcSection` draws `SandboxToolsView` from `useSandboxTools()` last, after the API log, as 07 §30.1's *Sandbox tools* row says. The hook already draws nothing and calls nothing in a copy installed from the installer, for anyone below partner, and against production, so the section adds no check of its own. The test draws the section in a copy run from source for a partner against the sandbox (tools shown), for a manager (not shown), against production (not shown) and in an installed copy (not shown, and no `hmrcSandbox.*` call made). `npm run smoke`, which runs from source, reaches them in Settings → HMRC when its user is a partner on the sandbox.
  - Verify: `npm test -- tests/renderer/integrations/hmrc`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `feat/hmrc-settings-screen`
  - Commit: `feat(integrations): place the HMRC sandbox tools in Settings`
  - Note: HmrcSection draws SandboxToolsView from useSandboxTools() last, after the API log; whether the copy runs from source is the settings' development flag (main's isPackaged, the same answer that opens the hmrcSandbox channels), so the built copy smoke runs shows the tools and an installed one draws and calls nothing; the partner and sandbox rules stay the hook's. A manager and production still see the card's one-line reason (the hook's not-partner and production states), with no tool and no hmrcSandbox call. Tested for a partner on the sandbox, a manager, production and an installed copy; smoke waits for the tools and saves settings-hmrc-sandbox-tools.png. Gates on c782153: typecheck, lint, npm test 2,699 of 2,699, electron-vite build and smoke pass.

- [x] P8.19 Add the HMRC boundary tests — 75a64f4
  - Why: C7.19; 07 §26.1, §26.6, §31 item 4, OD-34
  - Files: `tests/main/integrations/hmrc/boundary.test.ts` (new)
  - Depends on: OD-30, P8.101, P8.14 (OD-64 lifts the Phase 2 gate)
  - Acceptance: the test fails if any file under `src/main/integrations/hmrc/**` imports the vault; if any channel result carries a token, the secret or a period key; or if the renderer holds an HMRC host.
  - Verify: `npm test -- tests/main/integrations/hmrc/boundary.test.ts`, `npm run typecheck`, `npm run lint`
  - Branch: `test/hmrc-boundary`
  - Commit: `test(integrations): add the HMRC boundary tests`
  - Note: Added tests/main/integrations/hmrc/boundary.test.ts: the HMRC module imports nothing of the vault (directly or through a re-exporting barrel), no channel result type or called result, error, event or exported log carries a planted token, client secret or period key, and the window's code names no HMRC API host or OAuth endpoint, only the three pages a link opens. Gates on 75a64f4: typecheck, lint, npm test 2,574 of 2,574 and electron-vite build pass; smoke not run (no screen changed).

- [x] P8.20 Add HMRC's hosts to the egress register — 79af0be
  - Why: C7.20; 07 §25.3 (calls only from the main process); `04_TRD.md` §10.1
  - Files: `src/main/app/egress.ts` (created by P2.7; integrator file); `docs/04_TRD.md` §10.1 — the document edit is not a code file
  - Depends on: OD-30, P8.101, P2.7 (OD-64 lifts the Phase 2 gate)
  - Acceptance: HMRC's four hosts are in the register and in `04_TRD.md` §10.1; `tests/main/egress.test.ts` passes.
  - Note: P8.1 depends on this task, because P2.7's egress test fails on HMRC's base URLs in `config.ts` until the hosts are registered. Each entry also names the modules that will call the host or name it (`config.ts` and the client modules P8.1 onwards write; the test allows a module not written yet), with a row of §10.1 whose Destination cell is the entry's `destination`; the redirect `http://localhost:8095/hmrc-callback` (8095–8099) is an inbound loopback entry of its own, since the Microsoft sign-in's lists only `email/microsoft.ts`.
  - Verify: `npm test -- tests/main/egress.test.ts`, `npm run typecheck`, `npm run lint`
  - Branch: `feat/hmrc-egress`
  - Commit: `feat(integrations): add HMRC's hosts to the egress register`
  - Note: Registered HMRC's sandbox and production API hosts, the two authorise pages and the sign-in's loopback redirect (8095-8099) in egress.ts and 04_TRD.md §10.1, with egressFor tests. Gates on 79af0be: typecheck, lint, npm test 1,991 of 1,991 and electron-vite build pass; smoke not run (no screen changed).

### 8B. Agent authorisation (C8)

- [x] P8.21 Add the `hmrc_relationships` table (integrations migration 1212) — 73cc01a
  - Why: C8.1; 07 §27.2 (1212), §25.1, §26.2 item 6, §27.1 (identity, pilot list); GAP-20
  - Files: `src/main/db/migrations/1200_integrations/1212_hmrc_relationships.ts` (new, proposed name), `src/main/db/migrations/1200_integrations/index.ts`, `src/main/db/schema.generated.ts` (regenerated)
  - Depends on: OD-30, P8.101, P8.10a (OD-64 lifts the Phase 2 gate)
  - Acceptance: a STRICT table with `environment` CHECK (`sandbox`, `production`); one row per client, service (`MTD-VAT`, `MTD-IT`) and connection, UNIQUE on (client, service, `connection_id`); `connection_id` → `hmrc_connections` ON DELETE SET NULL; the identifier fingerprint (a keyed HMAC, never a plain hash and never the VRN or NINO), agent type, state CHECK (`unknown`, `ok`, `not_authorised`, `not_enrolled`, `insolvent`, `not_found`, `invalid_identifier`, `missing_identifier`, `no_obligations`, `shared_identifier`), since, last attempt, last good, next check after, failures in a row, last error code, the identity confirmation (who, when), and `feeds_deadlines` (0 or 1); any reference to `deadlines` is ON DELETE SET NULL only; `tests/main/migrate.test.ts` and `tests/main/schema.test.ts` pass; the generated types carry the new row. One unit with P8.21a: built on one branch and ticked together after `npm test` passes. `client_id` → `clients` ON DELETE CASCADE (§26.6: HMRC data is deleted with the client), indexed, `client_id` NOT NULL.
  - Verify: `npm test -- tests/main/migrate.test.ts tests/main/schema.test.ts`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `feat/hmrc-agent-schema`
  - Commit: `feat(integrations): add the hmrc_relationships table`
  - Note: Migration 1212 adds the STRICT hmrc_relationships table: one row per client, service (MTD-VAT, MTD-IT) and connection, unique on the three, per environment, with the keyed-HMAC identifier fingerprint (64 hex digits, never the VRN or NINO), agent type, state, since, last attempt, last good, next check after, failures in a row, last error code, identity confirmation and feeds_deadlines (only once the identity is confirmed); client CASCADE, connection and confirmer SET NULL, no reference to deadlines; schema.generated.ts regenerated. Built as one unit with P8.21a: gates on df0970a: typecheck, lint, npm test 2,574 of 2,574, electron-vite build pass; smoke not run (no screen changed).

- [x] P8.21a Describe `hmrc_relationships` in the data dictionary — df0970a
  - Why: C8.1a; 07 §27.2 (the migration pair), §33 "Migration pairs are one unit"; `05_Schema.md` §4.3 rule 9 (`tests/main/import/explorer.test.ts:14-19`)
  - Files: `src/shared/contracts/import-dictionary.ts`; `docs/05_Schema.md` §6 — the document edit is not a code file
  - Depends on: P8.21
  - Acceptance: a `TableSpec` for `hmrc_relationships` under the integrations domain; the identifier fingerprint is never shown as a value; `tests/main/import/explorer.test.ts` passes. One unit with P8.21: built on one branch and ticked together after `npm test` passes. `05_Schema.md` describes the table in the per-table form; `tests/main/import/explorer.test.ts`, `tests/main/migrate.test.ts` and `tests/main/schema.test.ts` pass.
  - Verify: `npm test`, `npm run typecheck`, `npm run lint`
  - Branch: `feat/hmrc-agent-schema`
  - Commit: `feat(integrations): describe hmrc_relationships in the data dictionary`
  - Note: The dictionary describes hmrc_relationships under References and access, browsed by managers, linked to the client, the fingerprint hidden; 05_Schema.md gains section 6.8.7, the range, access-matrix and hidden-column rows and the updated counts. Ticked with P8.21, the migration pair: gates on df0970a: typecheck, lint, npm test 2,574 of 2,574, electron-vite build pass.

- [x] P8.22 Add the `hmrc_invitations` table (integrations migration 1213) — 5e14d58
  - Why: C8.2; 07 §27.2 (1213), §25.1 (HMRC lists only 30 days), §30.4; GAP-20
  - Files: `src/main/db/migrations/1200_integrations/1213_hmrc_invitations.ts` (new, proposed name), `src/main/db/migrations/1200_integrations/index.ts`, `src/main/db/schema.generated.ts` (regenerated)
  - Depends on: OD-30, P8.101, P8.21a (OD-64 lifts the Phase 2 gate)
  - Acceptance: a STRICT table with `environment` CHECK (`sandbox`, `production`) holding HMRC's request id, client, service, agent type, connection, status, the client's link, expires on, created and updated; the CRM keeps every request (no retention by HMRC's 30-day list); `tests/main/migrate.test.ts` and `tests/main/schema.test.ts` pass; the generated types carry the new row. One unit with P8.22a: built on one branch and ticked together after `npm test` passes. `client_id` → `clients` ON DELETE CASCADE (§26.6: HMRC data is deleted with the client), indexed.
  - Verify: `npm test -- tests/main/migrate.test.ts tests/main/schema.test.ts`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `feat/hmrc-agent-schema`
  - Commit: `feat(integrations): add the hmrc_invitations table`
  - Note: Migration 1213 adds the STRICT hmrc_invitations table: one row per HMRC authorisation request per environment (HMRC's id unique per environment), client CASCADE, service, agent type (supporting for MTD-IT only), connection SET NULL, HMRC's status, the client's https link, expires on (civil date), created and updated; every request is kept, HMRC's 30-day list notwithstanding; schema.generated.ts regenerated. Built as one unit with P8.22a: gates on c205bc7: typecheck, lint, npm test 2,574 of 2,574, electron-vite build pass; smoke not run (no screen changed).

- [x] P8.22a Describe `hmrc_invitations` in the data dictionary — c205bc7
  - Why: C8.2a; 07 §27.2 (the migration pair), §33; `tests/main/import/explorer.test.ts:14-19`
  - Files: `src/shared/contracts/import-dictionary.ts`; `docs/05_Schema.md` §6 — the document edit is not a code file
  - Depends on: P8.22
  - Acceptance: a `TableSpec` for `hmrc_invitations` under the integrations domain; `tests/main/import/explorer.test.ts` passes. One unit with P8.22: built on one branch and ticked together after `npm test` passes. `05_Schema.md` describes the table in the per-table form; `tests/main/import/explorer.test.ts`, `tests/main/migrate.test.ts` and `tests/main/schema.test.ts` pass.
  - Verify: `npm test`, `npm run typecheck`, `npm run lint`
  - Branch: `feat/hmrc-agent-schema`
  - Commit: `feat(integrations): describe hmrc_invitations in the data dictionary`
  - Note: The dictionary describes hmrc_invitations under References and access, browsed by managers, linked to the client; 05_Schema.md gains section 6.8.8, the range and access-matrix rows and the updated counts. Ticked with P8.22, the migration pair: gates on c205bc7: typecheck, lint, npm test 2,574 of 2,574, electron-vite build pass.

- [x] P8.23 Add `clients.vat_registered_on` (clients migration 0414) — de473a9
  - Why: C8.3; 07 §27.2 (outside the range), §30.4 (the VAT known fact), §31 item 9; OD-35 (a)
  - Files: `src/main/db/migrations/0400_clients/0414_vat_registered_on.ts` (new, proposed name), `src/main/db/migrations/0400_clients/index.ts`, `src/main/db/schema.generated.ts` (regenerated)
  - Depends on: OD-30, P8.101, OD-35, P1.40 (OD-64 lifts the Phase 2 gate)
  - Acceptance: only if OD-35 is answered (a) (otherwise ticked "closed by OD-35" with P8.23a to P8.23d); `clients` gains a nullable civil-date column `vat_registered_on` with `dateCheck()`; existing rows read null; 0411–0413 stay Phase 1's; `tests/main/migrate.test.ts` and `tests/main/schema.test.ts` pass; the generated types carry the column. One unit with P8.23a: built on one branch and ticked together after `npm test` passes.
  - Verify: `npm test -- tests/main/migrate.test.ts tests/main/schema.test.ts`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `feat/vat-registration-date`
  - Commit: `feat(clients): add the VAT registration date to clients`
  - Note: Clients migration 0414_vat_registered_on adds the nullable civil date vat_registered_on with dateCheck(); existing rows read null, the generated types carry it, and schema.test.ts proves both. Gates on de473a9: typecheck, lint, npm test 2,576 of 2,576 and electron-vite build pass (no screen changed, so no smoke). Found in passing: dateCheck() lets an impossible month such as 2024-13-01 through, because date() returns NULL for it; not fixed here.

- [x] P8.23a Describe `clients.vat_registered_on` in the data dictionary — a6da55a
  - Why: C8.3a; 07 §33 (migration pairs); `tests/main/import/explorer.test.ts:14-19`
  - Files: `src/shared/contracts/import-dictionary.ts`; `docs/05_Schema.md` §6 — the document edit is not a code file
  - Depends on: P8.23
  - Acceptance: the `clients` entry lists `vat_registered_on` as a date labelled "VAT registration date"; `tests/main/import/explorer.test.ts` passes. One unit with P8.23: built on one branch and ticked together after `npm test` passes. `05_Schema.md` describes the `vat_registered_on` column in the per-table form; `tests/main/import/explorer.test.ts`, `tests/main/migrate.test.ts` and `tests/main/schema.test.ts` pass.
  - Verify: `npm test`, `npm run typecheck`, `npm run lint`
  - Branch: `feat/vat-registration-date`
  - Commit: `feat(clients): describe the VAT registration date in the data dictionary`
  - Note: The clients entry in the data dictionary labels vat_registered_on "VAT registration date" (a date by its _on suffix, proved in explorer.test.ts), and 05_Schema.md describes the column and 0414 in the clients range. Ticked with P8.23, the migration pair: gates on a6da55a: typecheck, lint, npm test 2,576 of 2,576 and electron-vite build pass (no screen changed, so no smoke).

- [x] P8.23b Raise the onboarding gap "VAT registration date" when the VAT service is on — d2fa947
  - Why: C8.3b; 07 §32 OD-35 (a) (an onboarding gap when the VAT service is on)
  - Files: `src/main/records/compliance/facts.ts`, `src/main/records/compliance/onboarding.ts`, `tests/main/compliance/onboarding.test.ts`
  - Depends on: OD-30, P8.101, P8.23a (OD-64 lifts the Phase 2 gate)
  - Acceptance: `CLIENT_FACT_COLUMNS` reads `vat_registered_on`; a client with an active VAT service and no VAT registration date shows the onboarding gap "VAT registration date"; a client with the date, or without the VAT service, does not; tests in `onboarding.test.ts` prove both.
  - Verify: `npm test -- tests/main/compliance/onboarding.test.ts`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `feat/vat-registration-date`
  - Commit: `feat(compliance): show a missing VAT registration date as an onboarding gap`
  - Note: CLIENT_FACT_COLUMNS reads vat_registered_on and a client with the VAT service on and no VAT registration date shows the onboarding gap "VAT registration date"; onboarding.test.ts proves both ways (the column is set directly until P8.23c carries it on the contract). Gates on d2fa947: typecheck, lint, npm test 2,577 of 2,577 and electron-vite build pass; no screen changed, so no smoke.

- [x] P8.23c Carry the VAT registration date on the client record — 8ec2137
  - Why: C8.3c; 07 §32 OD-35 (a), §30.4 (the date is read from the record)
  - Files: `src/shared/contracts/clients.ts`, `src/main/records/clients/rows.ts`, `tests/renderer/clients/kit.tsx` (split at build time: the renderer kit builds a whole `Client`, so a required field on the contract needs the fixture in the same commit for typecheck to pass; create and update moved to P8.23e)
  - Depends on: OD-30, P8.101, P8.23a (OD-64 lifts the Phase 2 gate)
  - Acceptance: the client contract carries `vatRegisteredOn` (a civil date or null) for `vat_registered_on` on `Client`, and as an optional field on `ClientInput`; `ClientRow` has the column and `toClient()` reads it; the renderer kit's `client()` fixture sets it to null; typecheck passes.
  - Verify: `npm test -- tests/main/clients`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `feat/vat-registration-date`
  - Commit: `feat(clients): carry the VAT registration date on the client record`
  - Note: The client contract carries vatRegisteredOn on Client and ClientInput, ClientRow has vat_registered_on and toClient() reads it, and the renderer kit's fixture sets it to null; create and update were split into P8.23e because the fixture made a fourth file. Gates on 8ec2137: typecheck, lint, npm test 2,577 of 2,577 and electron-vite build pass; no screen changed, so no smoke.

- [x] P8.23e Accept the VAT registration date when a client is added or changed — 6805ffc
  - Why: C8.3c; 07 §32 OD-35 (a), §30.4 (the date is read from the record); split from P8.23c, which needed a fourth file
  - Files: `src/main/records/clients/clients.ts`
  - Depends on: P8.23c
  - Acceptance: create and update read `vatRegisteredOn` and write `vat_registered_on`, accepting a civil date or null and refusing anything else with the existing civil-date validation (`dateIf()`, not `pastDateIf()`: HMRC can give a registration date that is still to come); the audit summary names it "VAT registration date"; typecheck passes.
  - Verify: `npm test -- tests/main/clients`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `feat/vat-registration-date`
  - Commit: `feat(clients): accept the VAT registration date when a client is saved`
  - Note: Create and update read vatRegisteredOn through dateIf() (a civil date or null; a date still to come is allowed) and write vat_registered_on, and the audit summary names it VAT registration date; a scratch run through the registry stored, refused 2026-02-30 and cleared it (P8.23d adds the committed tests). Gates on 6805ffc: typecheck, lint, npm test 2,577 of 2,577 and electron-vite build pass; no screen changed, so no smoke.

- [x] P8.23d Add the VAT registration date field to the client form, with tests — 78975ce
  - Why: C8.3d; 07 §32 OD-35 (a) (a field on the client form)
  - Files: `src/renderer/src/screens/clients/ClientEditDialog.tsx`, `tests/renderer/clients/screens.test.tsx`, `tests/main/clients/clients.test.ts`
  - Depends on: P8.23c, P8.23e
  - Acceptance: the client form shows a "VAT registration date" field; saving sends it; the renderer test enters and clears it; `clients.test.ts` proves a valid date is stored, an invalid one refused and null accepted.
  - Verify: `npm test -- tests/renderer/clients/screens.test.tsx tests/main/clients/clients.test.ts`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `feat/vat-registration-date`
  - Commit: `feat(clients): add the VAT registration date to the client form`
  - Note: The client form's References tab shows a VAT registration date field (no upper limit, as HMRC can give a date still to come) and saving sends it, null when cleared; screens.test.tsx enters and clears it, and clients.test.ts proves a valid date stored, 2026-02-30 and a non-date refused, and null accepted. Gates on 78975ce: typecheck, lint, npm test 2,579 of 2,579, electron-vite build and smoke pass.

- [x] P8.24 Write the Agent Authorisation 2.0 client against fixtures — 43983cb
  - Why: C8.4; 07 §25.1 (Agent Authorisation 2.0, R1)
  - Files: `src/main/integrations/hmrc/apis/agent-authorisation.ts` (new), `tests/main/integrations/hmrc/agent-authorisation.test.ts` (new)
  - Depends on: OD-30, P8.101, P8.11 (OD-64 lifts the Phase 2 gate)
  - Acceptance: a hand-written client pinned to version 2.0 in the `Accept` header (`application/vnd.hmrc.2.0+json`), never 1.0; create a request, list, get, cancel, check a relationship, de-authorise; every call goes through `HmrcClient` and sends fraud headers although HMRC does not require them; the relationship check takes `agentType=main` or `supporting` and reads a response with no body; HMRC's named refusals (wrong VRN, VAT registration date, NINO or postcode) come back as typed errors; tests replay fixtures with no network.
  - Verify: `npm test -- tests/main/integrations/hmrc/agent-authorisation.test.ts`, `npm run typecheck`, `npm run lint`
  - Branch: `feat/hmrc-agent-authorisation`
  - Commit: `feat(integrations): add the HMRC Agent Authorisation client`
  - Note: A hand-written Agent Authorisation 2.0 client (create, list, get, cancel, check a relationship with agentType main or supporting, de-authorise) through HmrcClient with the fraud headers, HMRC's named refusals as AgentAuthorisationError (a duplicate carries the waiting request's id); HmrcClient now passes HMRC's Location header on a result and a refusal (the third code file). Gates on 43983cb: typecheck, lint, npm test 2,613 of 2,613 and electron-vite build pass; smoke not run, as no screen changed.

- [x] P8.25 Request, track, cancel, check and de-authorise per connection, keeping the CRM's own history — 9f66265
  - Why: C8.5; 07 §25.1, §26.2 item 6, §26.3 (401 and 403 rows), §27.1 (identity), §30.4
  - Files: `src/main/integrations/hmrc/relationships.ts` (new), `tests/main/integrations/hmrc/relationships.test.ts` (new)
  - Depends on: OD-30, P8.101, P8.22a, P8.24 (OD-64 lifts the Phase 2 gate)
  - Acceptance: a request is made under a chosen connection and stored in `hmrc_invitations` with the client's link and an expiry 21 days on; the CRM's history outlives HMRC's 30-day list; list, get and cancel update the stored row; the check finds the agent type by trying `agentType=main`, then `supporting`, and writes `hmrc_relationships` (state, agent type, last attempt, last good, failures in a row, last error code, `connection_id`, identifier fingerprint as a keyed HMAC); a 403 `CLIENT_OR_AGENT_NOT_AUTHORISED` or `FORBIDDEN` makes the client `not_authorised` only when no connection is authorised; `DUPLICATE_AUTHORISATION_REQUEST` recovers the existing request; de-authorise ends the relationship; a VRN or NINO is used only in the request path and never written to a log or a row; tests prove each case with fixtures.
  - Verify: `npm test -- tests/main/integrations/hmrc/relationships.test.ts`, `npm run typecheck`, `npm run lint`
  - Branch: `feat/hmrc-agent-authorisation`
  - Commit: `feat(integrations): request and track HMRC agent authorisations`
  - Note: relationships.ts requests authorisation per connection into hmrc_invitations (link, HMRC's expiry or 21 days on; DUPLICATE_AUTHORISATION_REQUEST recovers the waiting request), updates rows from list, get and cancel without deleting them (a pending request past its expiry HMRC no longer lists becomes expired), checks every connection (main, then supporting) into hmrc_relationships with a keyed-HMAC identifier fingerprint (a 403 CLIENT_OR_AGENT_NOT_AUTHORISED or FORBIDDEN is not_authorised only when no connection is authorised), and de-authorises; field-crypto gains fingerprint() (the third code file). Gates on 9f66265: typecheck, lint, npm test 2,637 of 2,637 and electron-vite build pass; no screen changed, so no smoke.

- [x] P8.26 Add `applyHmrcRelationship()` to references — 3850068
  - Why: C8.6; 07 §26.1 ("References stay the owner of authorisation records"), §27.2 (1212: changes are passed to references)
  - Files: `src/main/references/authorisations.ts`, `src/main/references/index.ts`, `tests/main/references/authorisations.test.ts`
  - Depends on: OD-30, P8.101, P8.25 (OD-64 lifts the Phase 2 gate)
  - Acceptance: an exported `applyHmrcRelationship()` maps HMRC's request and relationship states onto `agent_authorisations` with method `asa_request`, using the table's existing status values (no schema change); exported from `src/main/references/index.ts` so integrations calls references only through it; a test covers each HMRC state's mapping.
  - Verify: `npm test -- tests/main/references/authorisations.test.ts`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `feat/hmrc-agent-authorisation`
  - Commit: `feat(references): record HMRC authorisation states on agent authorisations`
  - Note: references gains applyHmrcRelationship(), mapping HMRC's request statuses (pending and partialauth requested, accepted active, expired expired, rejected and cancelled not requested, deauthorised removed) and relationship states (ok active; not_authorised removes only an active record; the rest change nothing) onto agent_authorisations with method asa_request and no schema change, audited (system actor for batch) and returning what changed for P8.26a; exported with hmrcAuthorisationStatus() from references/index.ts. Gates on 3850068: typecheck, lint, npm test 2,641 of 2,641 and electron-vite build pass; no screen changed, so no smoke.

- [x] P8.26a Notify `hmrc.authorisationChanged` from the relationship mapping and the request poll — 5df3dae
  - Why: C8.6a; 07 §30.6 (`hmrc.authorisationChanged`: the client's assignee; a request accepted, rejected or expired; authorisation lost)
  - Files: `src/main/integrations/hmrc/notices.ts` (created by P8.11a), `src/main/integrations/hmrc/relationships.ts`, `tests/main/integrations/hmrc/notices.test.ts`
  - Depends on: OD-30, P8.101, P8.26, P8.11a (OD-64 lifts the Phase 2 gate)
  - Acceptance: when a request is accepted, rejected or expires, or authorisation is lost, the client's assignee gets one `hmrc.authorisationChanged` notification; the notification holds no VRN, NINO or token; tests prove each trigger and that an unchanged state notifies nobody.
  - Verify: `npm test -- tests/main/integrations/hmrc/notices.test.ts`, `npm run typecheck`, `npm run lint`
  - Branch: `feat/hmrc-agent-authorisation`
  - Commit: `feat(integrations): tell the assignee when an HMRC authorisation changes`
  - Note: relationships.ts passes every request status change and relationship check to references' applyHmrcRelationship(), and notices.ts raises hmrc.authorisationChanged for the client's assignee (managers when unassigned) when a request is accepted, rejected or expires, or a check finds an active authorisation lost; unchanged states and the practice's own cancel and de-authorise notify nobody, and the words hold no VRN, NINO or token. The notification opens the client's References tab until the HMRC tab lands (P8.28). Gates on 5df3dae: typecheck, lint, npm test 2,651 of 2,651 and electron-vite build pass; no screen changed, so no smoke.

- [x] P8.27 Declare, handle and classify the `hmrcAgent.*` channels — 60a2abf
  - Why: C8.7; 07 §26.1 (contract), §30.7 (who may do what), §33 "Channels"
  - Files: `src/shared/contracts/hmrc.ts`, `src/main/ipc/hmrc.ts`, `tests/main/access-matrix.test.ts` (created by P1.42)
  - Depends on: OD-30, P8.101, P8.26 (OD-64 lifts the Phase 2 gate)
  - Acceptance: channels in the `hmrcAgent.*` area for the operations of P8.25, names with one dot (`tests/contract.test.ts:51`); inputs checked with `src/main/ipc/input.ts`; request, cancel and check for staff on own clients, managers and partners on all; de-authorise for partners only, after re-entering the password (`requireRecentReauth`); every write refused while the licence is read-only; each channel classified in the access matrix; `tests/contract.test.ts` passes unchanged.
  - Verify: `npm test -- tests/contract.test.ts tests/main/access-matrix.test.ts`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `feat/hmrc-agent-authorisation`
  - Commit: `feat(integrations): add the HMRC agent authorisation channels`
  - Note: Six hmrcAgent channels over relationships.ts: authorisation (read, from the record), request, refresh, cancel and check (staff own clients, managers and partners all; assertClientAccess) and deauthorise (partner, requireRecentReauth); inputs through ipc/input.ts and HMRC's normalisers, HMRC's refusals as their sentence on the field concerned, each write audited without the identifier and refused while read-only. The third code file is tests/main/integrations/hmrc/boundary.test.ts, not access-matrix.test.ts: the boundary test calls every HMRC channel and had to gain these six, so their proveClientScoping() fixtures sit there and the matrix classifies them from it. Gates on 60a2abf: typecheck, lint, npm test 2,657 of 2,657 (contract.test.ts unchanged) and electron-vite build pass; no screen changed, so no smoke.

- [x] P8.27a Test the `hmrcAgent.*` handlers — 625ee63
  - Why: C8.7a; 07 §30.7, §33 "Channels"
  - Files: `tests/main/integrations/hmrc/handlers.test.ts`
  - Depends on: P8.27
  - Acceptance: tests prove the §30.7 rows for the channels (staff own clients only; de-authorise partner with re-auth; refused while read-only), and that no result carries a token, the secret, a VRN or a NINO.
  - Verify: `npm test -- tests/main/integrations/hmrc/handlers.test.ts`, `npm run typecheck`, `npm run lint`
  - Branch: `feat/hmrc-agent-authorisation`
  - Commit: `test(integrations): cover the HMRC agent authorisation handlers`
  - Note: handlers.test.ts gains the hmrcAgent channels through the real registry against a fake HMRC: staff served on their own clients and refused others and unassigned ones before anything is sent, managers and partners on all, de-authorise a partner's with the password entered again (and again once the proof runs out), every write refused while read-only with nothing sent or audited and the authorisation still shown, and no result, event or audit entry carrying a token, the secret, a VRN, a NINO (as typed or normalised) or an identifier fingerprint, for VAT and Income Tax. Gates on 625ee63: typecheck, lint, npm test 2,673 of 2,673 and electron-vite build pass; no screen changed, so no smoke.

- [x] P8.28 Add the client file's HMRC tab with the authorisation section — 94181bf
  - Why: C8.8; 07 §30.2 (Header, Authorisation, States), §26.1 (renderer layers)
  - Files: `src/renderer/src/screens/hmrc/ClientHmrcTab.tsx` (new), `src/renderer/src/screens/hmrc/client/useClientHmrc.ts` (new), `src/renderer/src/screens/hmrc/client/AuthorisationView.tsx` (new)
  - Depends on: OD-30, P8.101, P8.27a (OD-64 lifts the Phase 2 gate)
  - Acceptance: the container is thin and the presenter visual-only; the authorisation section shows one row per service (VAT; Income Tax main or supporting) with HMRC's status, the connection it is under and "checked {time}", and **Request authorisation…**, **Cancel request** and **De-authorise** (partner, re-auth); *Not connected* says how to connect (managers see a button to Settings) and *Not authorised* offers **Request authorisation**.
  - Note: the container needs a data hook, so `useClientHmrc.ts` (planned for P8.29) is written here and the tab's registration in `clientFileTabs.ts` moved to P8.28a, keeping each task to three code files; the screen's tests wait for P8.29a.
  - Verify: `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `feat/hmrc-client-tab`
  - Commit: `feat(integrations): add the HMRC tab to the client file`
  - Note: ClientHmrcTab.tsx joins useClientHmrc.ts (the authorisation record, one row per service, refresh, cancel, partner de-authorise with re-auth reading the VRN or revealing the NINO just before the call) and the visual-only AuthorisationView.tsx (header, rows with status, connection and checked time; Not connected with a Settings button for managers; Not authorised with Request authorisation). The hook was brought forward from P8.29 and the registration moved to P8.28a; Request authorisation… sets requestTarget for P8.29's dialog. Gates on 94181bf: typecheck, lint, npm test 2,673 of 2,673 and electron-vite build pass; the tab is registered in P8.28a, so smoke runs there.

- [x] P8.28a Register the HMRC tab in the client file — 70427ad
  - Why: C8.8; 07 §30.2; split from P8.28, whose container needed `useClientHmrc.ts` written with it (plan rule 2)
  - Files: `src/renderer/src/screens/clients/clientFileTabs.ts`
  - Depends on: P8.28
  - Acceptance: `clientFile { tab: 'hmrc' }` is registered in `CLIENT_FILE_TABS` (title *HMRC*, staff and up), loading `screens/hmrc/ClientHmrcTab.tsx`; `npm run smoke` visits it with the other tabs (`e2e/smoke.mjs` not edited).
  - Verify: `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `feat/hmrc-client-tab`
  - Commit: `feat(integrations): register the HMRC tab in the client file`
  - Note: clientFile { tab: 'hmrc' } is registered in CLIENT_FILE_TABS (HMRC, staff and up) over ClientHmrcTab.tsx. Gates on 70427ad: typecheck, lint, npm test 2,674 of 2,674, electron-vite build and smoke (12 client-file tabs, HMRC among them) pass.

- [x] P8.29 Add the Request authorisation dialog and its hooks — 933b8db
  - Why: C8.9; 07 §30.4
  - Files: `src/renderer/src/screens/hmrc/client/RequestAuthorisationDialog.tsx` (new), `src/renderer/src/screens/hmrc/client/useRequestAuthorisation.ts` (new), `src/renderer/src/screens/hmrc/ClientHmrcTab.tsx` (mounts the dialog on `useClientHmrc()`'s `requestTarget`; `useClientHmrc.ts` itself came with P8.28)
  - Depends on: OD-30, P8.101, P8.28a (OD-64 lifts the Phase 2 gate)
  - Acceptance: the dialog's steps as §30.4: choose the service (VAT, or Income Tax main or supporting) and the connection when there are several; known facts (VAT: the VRN and VAT registration date from the record, editable; Income Tax: the NINO and the postcode as HMRC holds it, with a confirm step); the result shows the client's link, **Copy**, **Email it to the client** and "Expires on {date}"; refusals (`ALREADY_AUTHORISED`, `DUPLICATE_AUTHORISATION_REQUEST` with the request recovered, `CLIENT_REGISTRATION_NOT_FOUND`, `VAT_REG_DATE_DOES_NOT_MATCH` and the rest) each show as a sentence; the hooks hold all fetching and state, the dialog is visual-only.
  - Verify: `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `feat/hmrc-client-tab`
  - Commit: `feat(integrations): add the Request authorisation dialog`
  - Note: RequestAuthorisationDialog.tsx (visual only) and useRequestAuthorisation.ts (steps, known facts, sending through hmrcAgent.request, refusals as their sentence on the fact they concern, the recovered request, Copy and the expiry) mount in ClientHmrcTab.tsx on requestTarget. Email it to the client opens the person's mail app with a prepared message and the link, as InviteDialog does; a saved comms template would need a comms-domain migration outside this task's files, and the data issue a mismatch raises is main's. Gates on 933b8db: typecheck, lint, npm test 2,674 of 2,674, electron-vite build and smoke (12 client-file tabs) pass; the dialog's own tests are P8.29a.

- [x] P8.29a Test the HMRC tab and the Request authorisation dialog — 238cc28
  - Why: C8.9a; 07 §30.2, §30.4, §33 "Smoke"
  - Files: `tests/renderer/integrations/hmrc/client.test.tsx` (new)
  - Depends on: P8.29
  - Acceptance: tests render the tab's states (not connected, not authorised, authorised) and walk the dialog to the link and to a refusal sentence; `npm run smoke` visits the tab by itself (`e2e/smoke.mjs` not edited).
  - Verify: `npm test -- tests/renderer/integrations/hmrc/client.test.tsx`, `npm run typecheck`, `npm run lint`, `npm run smoke`
  - Branch: `feat/hmrc-client-tab`
  - Commit: `test(integrations): cover the HMRC tab and the authorisation dialog`
  - Note: tests/renderer/integrations/hmrc/client.test.tsx renders the HMRC tab's loading, not connected (Settings button for managers, none for staff), not authorised and authorised/waiting states, and walks the Request authorisation dialog to the client's link (Copy, Email it, expiry), a recovered request, a refusal sentence on its fact, and the Income Tax postcode confirm. Gates on 238cc28: typecheck, lint, npm test 2,685 of 2,685, electron-vite build and smoke (12 client-file tabs, HMRC among them; e2e/smoke.mjs not edited) pass.

- [x] P8.29b Add the HMRC authorisation template's wording and its two merge fields — 71c9980
  - Why: C8.9; 07 §30.4 (the result: the client's link, **Copy**, **Email it to the client**); a follow-up from P8.29 (batch 7): *Email it to the client* opens the person's mail app with a message written in the hook (`src/renderer/src/screens/hmrc/client/useRequestAuthorisation.ts`, a `mailto:` link as `InviteDialog` makes) instead of a saved template the practice can change, because a template needs a comms-domain migration. The templates' merge (`templates.merge`, `mergeTemplate`, `src/main/records/comms/templates.ts:286`) fills only the firm's, the person's and the client's fields, and has none for the link or its expiry.
  - Files: `src/shared/contracts/comms.ts`, `src/main/records/comms/templates.ts`, `tests/main/comms/templates.test.ts`
  - Depends on: P8.29a
  - Acceptance: the contract gains the built-in email template `hmrc_authorisation_request` (proposed key), "HMRC authorisation request", whose subject and body (`{greeting}`, the firm's sign-off) give `{hmrc_authorisation_link}`, what authorising the practice lets it do, and `{hmrc_authorisation_expires_on}`. It is kept apart from `DEFAULT_TEMPLATES`, which `0801_comms` imports and `tests/main/schema.test.ts` pins (*migration 0801's template seed*; `05_Schema.md` §4.3 rule 7), so 0801's seed doesn't change. `MERGE_FIELDS` gains the two fields (group `hmrc`, proposed); `MergeInput` gains `values`, taken for these two keys only and refused for any other; `mergeTemplate` fills them; `templates.reset` on the new key puts this wording back. The test covers the merge with both values, a value for another key refused, and the reset.
  - Verify: `npm test -- tests/main/comms tests/contract.test.ts`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `feat/hmrc-client-tab`
  - Commit: `feat(comms): add the HMRC authorisation template's wording and merge fields`
  - Note: The contract gains the built-in hmrc_authorisation_request template (kept apart from DEFAULT_TEMPLATES, so 0801's seed is unchanged; BUILT_IN_TEMPLATES feeds defaultTemplate and templates.reset), the {hmrc_authorisation_link} and {hmrc_authorisation_expires_on} merge fields (group hmrc), and MergeInput.values, taken for those two keys only and refused for any other. Gates on 71c9980: typecheck, lint, npm test 2,700 of 2,700, electron-vite build and smoke pass. The template reaches a database with P8.29c's migration.

- [x] P8.29c Seed the HMRC authorisation template (comms migration 0802) — 26f5519
  - Why: C8.9; 07 §30.4; a follow-up from P8.29 (batch 7); the template P8.29b words exists in a database only once a migration seeds it (`CLAUDE.md`, *Schema changes only through migrations*).
  - Files: `src/main/db/migrations/0800_comms/0802_hmrc_authorisation_template.ts` (new, proposed id), `src/main/db/migrations/0800_comms/index.ts`, `tests/main/comms/templates.test.ts`; `docs/05_Schema.md` §4.1 (comms row) and the `email_templates` section — the document edit is not a code file. Split (plan rule 2): the seed makes two expectations in `tests/main/comms/templates.test.ts` stale (a fresh database's templates were 0801's alone, and the first reset of the new key restored a missing row), so that file changes here, and the `tests/main/schema.test.ts` pins move to P8.29f.
  - Depends on: P8.29b
  - Acceptance: `0802_hmrc_authorisation_template` inserts the built-in template with its key, name, channel, subject and body written out in the migration, not imported (§4.3 rule 7), and leaves a database that already has a template with that key as it is (`ON CONFLICT(key) DO NOTHING`). `tests/main/comms/templates.test.ts` expects a fresh practice's templates to be `BUILT_IN_TEMPLATES`, every one built in, finds the seeded row with P8.29b's wording, and still covers `templates.reset` restoring the row once it is deleted. `05_Schema.md` §4.1's comms row lists the migration and the `email_templates` section names the seeded row; no dictionary change (no new table or column) and `schema.generated.ts` is unchanged.
  - Verify: `npm test -- tests/main/schema.test.ts tests/main/migrate.test.ts tests/main/migration-rules.test.ts tests/main/comms`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `feat/hmrc-client-tab`
  - Commit: `feat(comms): seed the HMRC authorisation template`
  - Note: Migration 0802_hmrc_authorisation_template seeds the built-in hmrc_authorisation_request template with its wording written out in the migration, leaving a database that already has the key as it is; the templates test now expects every built-in template on a fresh practice and still covers reset restoring a deleted row. Gates on 26f5519: typecheck, lint, npm test 2,700 of 2,700, electron-vite build and smoke pass. The schema test's pin of the seed needed a fourth code file, so it is split off as P8.29f.

- [x] P8.29f Pin migration 0802's template seed in the schema test — a06eaf3
  - Why: split from P8.29c (plan rule 2: its seed needed `tests/main/comms/templates.test.ts` changed as well); `05_Schema.md` §4.3 rule 7 and *migration 0801's template seed* (`tests/main/schema.test.ts`): a built-in template's seed is pinned against a literal copy so a fresh install's wording can't change unnoticed.
  - Files: `tests/main/schema.test.ts`; `docs/05_Schema.md` §4.3 rule 7 and the `email_templates` section — the document edit is not a code file
  - Depends on: P8.29c
  - Acceptance: a *migration 0802's template seed* block in `tests/main/schema.test.ts` migrates a fresh database up to 0801 (no HMRC template), then up to 0802, and pins the seeded row field by field against a literal copy written in the test (`built_in = 1`, one row more than 0801 leaves); holds that a fresh database's row equals `HMRC_AUTHORISATION_TEMPLATE` (P8.29b's wording, which `templates.reset` puts back); and holds that a template the practice already has under the key is left as it is. `05_Schema.md` §4.3 rule 7 and the `email_templates` section name the test.
  - Verify: `npm test -- tests/main/schema.test.ts tests/main/migrate.test.ts tests/main/migration-rules.test.ts`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `feat/hmrc-client-tab`
  - Commit: `test(db): pin migration 0802's template seed`
  - Note: The schema test pins migration 0802's seed against a literal copy (built in, one row more than 0801 leaves), holds it equal to HMRC_AUTHORISATION_TEMPLATE on a fresh database, and holds that an existing row under the key is left alone. Gates on a06eaf3: typecheck, lint, npm test 2,703 of 2,703 and electron-vite build pass; smoke not needed (no screen changed).

- [x] P8.29d Email the client's link from the saved template — b866c8d
  - Why: C8.9; 07 §30.4; a follow-up from P8.29 (batch 7)
  - Files: `src/renderer/src/screens/hmrc/client/useRequestAuthorisation.ts`, `tests/renderer/integrations/hmrc/client.test.tsx`
  - Depends on: P8.29c
  - Acceptance: **Email it to the client** fills the `hmrc_authorisation_request` template through `templates.merge` with the client, the link and the expiry date, and opens the person's mail app with the merged subject and body addressed to the client's email, in place of the message the hook wrote; the hook's own wording goes. A merge that fails shows its sentence and opens nothing. The dialog stays visual only. The test walks the dialog to the link and checks the mail app is opened with the merged text, and with a template the practice has changed.
  - Verify: `npm test -- tests/renderer/integrations/hmrc/client.test.tsx`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `feat/hmrc-client-tab`
  - Commit: `feat(integrations): email the HMRC authorisation link from the saved template`
  - Note: Email it to the client fills the saved hmrc_authorisation_request template through templates.merge with the client, the link and its expiry, and opens the mail app with the merged text addressed to the client; a failed merge shows its sentence as a toast and opens nothing, and the hook's own wording is gone. Gates on b866c8d: typecheck, lint, npm test 2,706 of 2,706, electron-vite build and smoke pass.

- [x] P8.29e Raise a data issue when HMRC refuses an authorisation request on the client's known facts — 81d4ea1
  - Why: C8.9; 07 §30.4 (*Refused*: "a mismatch raises a data issue on the record"), §27.4 (HMRC's flags are data issues raised and resolved with the dedupe prefix `hmrc:<clientId>:`, `raiseIssue` and `resolveIssue`, `src/main/access/issues.ts:41`, `:79`), §29.9 (*No leaks*: no VRN or NINO in a data issue with the prefix `hmrc:`), §26.5 (sandbox data is never shown as real); a follow-up from P8.29 (batch 7), whose note leaves the data issue to the main process. Today a refusal such as `VAT_REG_DATE_DOES_NOT_MATCH` or `POSTCODE_DOES_NOT_MATCH` is shown as a sentence in the dialog (`fromAgentAuthorisation`, `src/main/ipc/hmrc.ts`) and nothing is recorded on the client.
  - Files: `src/main/integrations/hmrc/relationships.ts`, `tests/main/integrations/hmrc/relationships.test.ts`
  - Depends on: P8.29a
  - Acceptance: when `requestAuthorisation` (`relationships.ts:347`) is refused because a known fact doesn't match what HMRC holds (`VAT_REG_DATE_DOES_NOT_MATCH`, `POSTCODE_DOES_NOT_MATCH`), it raises one data issue on the client (`source: 'hmrc'`, a kind per fact, dedupe key `hmrc:<clientId>:known-facts:<service>`, the field it concerns) whose title and detail say which fact HMRC doesn't recognise and what to check, without the VRN, NINO, postcode or date; the refusal still reaches the dialog as its sentence. A later request for that service that HMRC accepts resolves the issue. A refusal that isn't a known-facts mismatch raises none, and in the sandbox nothing is raised (the refusal is shown only), so sandbox data never appears as the client's own (§26.5). The test covers each mismatch raising its issue, the issue updated rather than repeated on a second refusal, resolved on success, no issue for another refusal or in the sandbox, and no identifier in its text.
  - Verify: `npm test -- tests/main/integrations/hmrc/relationships.test.ts tests/main/integrations/hmrc/boundary.test.ts`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `feat/hmrc-client-tab`
  - Commit: `feat(integrations): raise a data issue when HMRC refuses a client's known facts`
  - Note: requestAuthorisation raises one data issue per service on the client (source hmrc, key hmrc:<clientId>:known-facts:<service>, field vat_registered_on or postcode) when HMRC refuses VAT_REG_DATE_DOES_NOT_MATCH or POSTCODE_DOES_NOT_MATCH, updates it on a repeat, resolves it on an accepted request, raises none for other refusals or in the sandbox, and never puts an identifier in its text. Gates on 81d4ea1: typecheck, lint, npm test 2,712 of 2,712 and electron-vite build pass; no screen changed, so no smoke.

### 8C. VAT (MTD) (C9)

- [x] P8.31 Add the `vat_obligations` table (integrations migration 1214) — 964e909
  - Why: C9.1; 07 §27.2 row 1214, §27.3 (`periodKey`, `0000`, `9999`), §25.1 VAT (MTD) row, §25.3 (period keys never shown); GAP-20
  - Files: `src/main/db/migrations/1200_integrations/1214_vat_obligations.ts` (new, proposed name), `src/main/db/migrations/1200_integrations/index.ts`, `src/main/db/schema.generated.ts` (regenerated)
  - Depends on: OD-30, P8.101, P8.22a (OD-64 lifts the Phase 2 gate)
  - Acceptance: a STRICT table with `environment` CHECK (`sandbox`, `production`) holding start, end, due, open or fulfilled, received on, `period_key` (hidden), first seen, last seen and gone since; rows are never deleted; `0000` rows can be stored; any reference to `deadlines` is `ON DELETE SET NULL` (07 §27.2); `tests/main/migrate.test.ts` and `tests/main/schema.test.ts` pass; `schema.generated.ts` is regenerated. One unit with P8.31a: built on one branch and ticked together after `npm test` passes. `client_id` → `clients` ON DELETE CASCADE (§26.6: HMRC data is deleted with the client), indexed.
  - Verify: `npm test -- tests/main/migrate.test.ts tests/main/schema.test.ts`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `feat/hmrc-vat-schema`
  - Commit: `feat(integrations): add the vat_obligations table`
  - Note: Migration 1214 adds the STRICT vat_obligations table: one row per VAT obligation HMRC returns per client and environment (start, end, due, open or fulfilled, received on, the hidden 4-character period key with 0000 and 9999 storable, first seen, last seen, gone since); client CASCADE, indexed; never references deadlines; rows never deleted but with the client; schema.generated.ts regenerated. Built as one unit with P8.31a: gates on c321d1b: typecheck, lint, npm test 2,712 of 2,712, electron-vite build pass; smoke not run (no screen changed).

- [x] P8.31a Describe `vat_obligations` in the data dictionary and the schema document — c321d1b
  - Why: C9.1a; 07 §27.2; §25.3 (period keys hidden in the data explorer); `05_Schema.md` §4.3 rule 9 (`tests/main/import/explorer.test.ts:14-19`)
  - Files: `src/shared/contracts/import-dictionary.ts`; `docs/05_Schema.md` — the document edit is not a code file
  - Depends on: P8.31
  - Acceptance: a `TableSpec` for `vat_obligations` in which `period_key` is hidden and never shown by the explorer; `05_Schema.md` describes the table in the per-table form, including that rows are never deleted and that the period key is never in a DTO, basis, audit entry, notification or log; `tests/main/import/explorer.test.ts`, `tests/main/migrate.test.ts` and `tests/main/schema.test.ts` pass. One unit with P8.31: built on one branch and ticked together after `npm test` passes.
  - Verify: `npm test`, `npm run typecheck`, `npm run lint`
  - Branch: `feat/hmrc-vat-schema`
  - Commit: `feat(integrations): describe vat_obligations in the data dictionary`
  - Note: The dictionary describes vat_obligations under Tax and compliance, browsed by managers, linked to the client, period_key hidden, gone_since treated as an instant; 05_Schema.md gains section 6.3.5, the range, hidden-column and access-matrix rows and the updated counts. Ticked with P8.31, the migration pair: gates on c321d1b: typecheck, lint, npm test 2,712 of 2,712, electron-vite build pass.

- [x] P8.32 Add the `vat_liabilities` table (integrations migration 1215) — 4a603e1
  - Why: C9.2; 07 §27.2 row 1215, §27.3 (liabilities never change a deadline's status); GAP-20
  - Files: `src/main/db/migrations/1200_integrations/1215_vat_liabilities.ts` (new, proposed name), `src/main/db/migrations/1200_integrations/index.ts`, `src/main/db/schema.generated.ts` (regenerated)
  - Depends on: OD-30, P8.101, P8.31a (OD-64 lifts the Phase 2 gate)
  - Acceptance: a STRICT table with `environment` CHECK (`sandbox`, `production`) holding period from and to, charge type, original and outstanding amounts in pence, due and the seen dates; no column links it to a deadline's status; `tests/main/migrate.test.ts` and `tests/main/schema.test.ts` pass; `schema.generated.ts` is regenerated. One unit with P8.32a: built on one branch and ticked together after `npm test` passes. `client_id` → `clients` ON DELETE CASCADE (§26.6: HMRC data is deleted with the client), indexed.
  - Verify: `npm test -- tests/main/migrate.test.ts tests/main/schema.test.ts`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `feat/hmrc-vat-schema`
  - Commit: `feat(integrations): add the vat_liabilities table`
  - Note: Migration 1215 adds the STRICT vat_liabilities table (environment CHECK, HMRC's tax period from and to, charge type, original and outstanding pence, due date, first and last seen; client_id CASCADE, indexed; no unique key, as HMRC gives liabilities no id; never references deadlines), schema.generated.ts regenerated; built as one unit with P8.32a. Gates on d28115f: typecheck, lint, npm test 2,712 of 2,712, electron-vite build pass.

- [x] P8.32a Describe `vat_liabilities` in the data dictionary and the schema document — d28115f
  - Why: C9.2a; 07 §27.2; `05_Schema.md` §4.3 rule 9
  - Files: `src/shared/contracts/import-dictionary.ts`; `docs/05_Schema.md` — the document edit is not a code file
  - Depends on: P8.32
  - Acceptance: a `TableSpec` for `vat_liabilities`; `05_Schema.md` describes the table in the per-table form and says it never changes a deadline and feeds the KB §E6 prompts, risk reasons and the *payment outstanding* badge; `tests/main/import/explorer.test.ts`, `tests/main/migrate.test.ts` and `tests/main/schema.test.ts` pass. One unit with P8.32: built on one branch and ticked together after `npm test` passes.
  - Verify: `npm test`, `npm run typecheck`, `npm run lint`
  - Branch: `feat/hmrc-vat-schema`
  - Commit: `feat(integrations): describe vat_liabilities in the data dictionary`
  - Note: TableSpec for vat_liabilities (Tax and compliance, managers, ordered by period end) and the 05_Schema.md section 6.3.6 with the range, cascade, access-matrix rows and counts; ticked with P8.32. Gates on d28115f: typecheck, lint, npm test 2,712 of 2,712, electron-vite build pass.

- [x] P8.33 Add the `vat_payments` table (integrations migration 1216) — a61e72b
  - Why: C9.3; 07 §27.2 row 1216; GAP-20
  - Files: `src/main/db/migrations/1200_integrations/1216_vat_payments.ts` (new, proposed name), `src/main/db/migrations/1200_integrations/index.ts`, `src/main/db/schema.generated.ts` (regenerated)
  - Depends on: OD-30, P8.101, P8.32a (OD-64 lifts the Phase 2 gate)
  - Acceptance: a STRICT table with `environment` CHECK (`sandbox`, `production`) holding the amount in pence and the received-on date; no link to `vat_liabilities` (HMRC does not link payments to liabilities); `tests/main/migrate.test.ts` and `tests/main/schema.test.ts` pass; `schema.generated.ts` is regenerated. One unit with P8.33a: built on one branch and ticked together after `npm test` passes. `client_id` → `clients` ON DELETE CASCADE (§26.6: HMRC data is deleted with the client), indexed.
  - Verify: `npm test -- tests/main/migrate.test.ts tests/main/schema.test.ts`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `feat/hmrc-vat-schema`
  - Commit: `feat(integrations): add the vat_payments table`
  - Note: Migration 1216 adds the STRICT vat_payments table (environment CHECK, amount in whole pence, HMRC's received date nullable, first and last seen; client_id CASCADE, indexed with environment and received_on; no link to vat_liabilities, as HMRC links none; no unique key; never references deadlines), schema.generated.ts regenerated; built as one unit with P8.33a. Gates on c76a7a0: typecheck, lint, npm test 2,712 of 2,712, electron-vite build pass; smoke not run (no screen changed).

- [x] P8.33a Describe `vat_payments` in the data dictionary and the schema document — c76a7a0
  - Why: C9.3a; 07 §27.2; `05_Schema.md` §4.3 rule 9
  - Files: `src/shared/contracts/import-dictionary.ts`; `docs/05_Schema.md` — the document edit is not a code file
  - Depends on: P8.33
  - Acceptance: a `TableSpec` for `vat_payments`; `05_Schema.md` describes the table in the per-table form and says HMRC does not link payments to liabilities; `tests/main/import/explorer.test.ts`, `tests/main/migrate.test.ts` and `tests/main/schema.test.ts` pass. One unit with P8.33: built on one branch and ticked together after `npm test` passes.
  - Verify: `npm test`, `npm run typecheck`, `npm run lint`
  - Branch: `feat/hmrc-vat-schema`
  - Commit: `feat(integrations): describe vat_payments in the data dictionary`
  - Note: TableSpec for vat_payments (Tax and compliance, managers, ordered by date received) and the 05_Schema.md section 6.3.7, which says HMRC does not link payments to liabilities, with the range, cascade, access-matrix rows and counts; ticked with P8.33. Gates on c76a7a0: typecheck, lint, npm test 2,712 of 2,712, electron-vite build pass.

- [x] P8.34 Add the `vat_penalties` table (integrations migration 1217) — 743b771
  - Why: C9.4; 07 §27.2 row 1217, §30.2 (penalty points and late-payment penalties); GAP-20
  - Files: `src/main/db/migrations/1200_integrations/1217_vat_penalties.ts` (new, proposed name), `src/main/db/migrations/1200_integrations/index.ts`, `src/main/db/schema.generated.ts` (regenerated)
  - Depends on: OD-30, P8.101, P8.33a (OD-64 lifts the Phase 2 gate)
  - Acceptance: a STRICT table with `environment` CHECK (`sandbox`, `production`) holding active and inactive points, the threshold, charges, late-payment penalties posted and estimated, and the details; `tests/main/migrate.test.ts` and `tests/main/schema.test.ts` pass; `schema.generated.ts` is regenerated. One unit with P8.34a: built on one branch and ticked together after `npm test` passes. `client_id` → `clients` ON DELETE CASCADE (§26.6: HMRC data is deleted with the client), indexed.
  - Verify: `npm test -- tests/main/migrate.test.ts tests/main/schema.test.ts`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `feat/hmrc-vat-schema`
  - Commit: `feat(integrations): add the vat_penalties table`
  - Note: Migration 1217 adds the STRICT vat_penalties table: one row per client and environment, replaced by each sync (active and inactive points, threshold, late-submission charges, late-payment penalties posted and estimated in whole pence, HMRC's details as JSON, never a period key, first and last seen); client CASCADE, unique on client and environment, a partial index for points at stake; never references deadlines; schema.generated.ts regenerated. Built as one unit with P8.34a: gates on 86c87d4: typecheck, lint, npm test 2,712 of 2,712, electron-vite build pass; smoke not run (no screen changed).

- [x] P8.34a Describe `vat_penalties` in the data dictionary and the schema document — 86c87d4
  - Why: C9.4a; 07 §27.2; `05_Schema.md` §4.3 rule 9
  - Files: `src/shared/contracts/import-dictionary.ts`; `docs/05_Schema.md` — the document edit is not a code file
  - Depends on: P8.34
  - Acceptance: a `TableSpec` for `vat_penalties`; `05_Schema.md` describes the table in the per-table form and says it feeds points at stake on open VAT rows and the risk reasons; `tests/main/import/explorer.test.ts`, `tests/main/migrate.test.ts` and `tests/main/schema.test.ts` pass. One unit with P8.34: built on one branch and ticked together after `npm test` passes.
  - Verify: `npm test`, `npm run typecheck`, `npm run lint`
  - Branch: `feat/hmrc-vat-schema`
  - Commit: `feat(integrations): describe vat_penalties in the data dictionary`
  - Note: TableSpec for vat_penalties (Tax and compliance, managers, ordered by last seen) and the 05_Schema.md section 6.3.8, which says it feeds the points at stake on open VAT rows and the risk reasons, with the range, cascade, access-matrix rows and counts (foreign-key total corrected to 144); ticked with P8.34. Gates on 86c87d4: typecheck, lint, npm test 2,712 of 2,712, electron-vite build pass.

- [x] P8.35 Add the `vat_customer_info` table (integrations migration 1218) — 9e0b899
  - Why: C9.5; 07 §27.2 row 1218, §27.3 (`/information` rows); GAP-20
  - Files: `src/main/db/migrations/1200_integrations/1218_vat_customer_info.ts` (new, proposed name), `src/main/db/migrations/1200_integrations/index.ts`, `src/main/db/schema.generated.ts` (regenerated)
  - Depends on: OD-30, P8.101, P8.34a (OD-64 lifts the Phase 2 gate)
  - Acceptance: a STRICT table with `environment` CHECK (`sandbox`, `production`) holding the effective registration date, the Flat Rate Scheme category and start, and the business name HMRC returns; no column of `clients` is written by this migration; `tests/main/migrate.test.ts` and `tests/main/schema.test.ts` pass; `schema.generated.ts` is regenerated. One unit with P8.35a: built on one branch and ticked together after `npm test` passes. `client_id` → `clients` ON DELETE CASCADE (§26.6: HMRC data is deleted with the client), indexed.
  - Verify: `npm test -- tests/main/migrate.test.ts tests/main/schema.test.ts`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `feat/hmrc-vat-schema`
  - Commit: `feat(integrations): add the vat_customer_info table`
  - Note: Migration 1218 adds the STRICT vat_customer_info table (environment CHECK; effective registration date, Flat Rate Scheme category and start, HMRC's business name; client_id CASCADE served by the unique key on client and environment; never writes clients or references deadlines); schema.generated.ts regenerated. Built as one unit with P8.35a. Gates on a169286: typecheck, lint, npm test 2,712 of 2,712, electron-vite build pass; no screen changed, so no smoke.

- [x] P8.35a Describe `vat_customer_info` in the data dictionary and the schema document — a169286
  - Why: C9.5a; 07 §27.2, §27.3; `05_Schema.md` §4.3 rule 9
  - Files: `src/shared/contracts/import-dictionary.ts`; `docs/05_Schema.md` — the document edit is not a code file
  - Depends on: P8.35
  - Acceptance: a `TableSpec` for `vat_customer_info`; `05_Schema.md` describes the table in the per-table form and says its values reach the client record only as previewed suggestions applied by a person, and the business name only as the identity confirmation, never written to the record; `tests/main/import/explorer.test.ts`, `tests/main/migrate.test.ts` and `tests/main/schema.test.ts` pass. One unit with P8.35: built on one branch and ticked together after `npm test` passes.
  - Verify: `npm test`, `npm run typecheck`, `npm run lint`
  - Branch: `feat/hmrc-vat-schema`
  - Commit: `feat(integrations): describe vat_customer_info in the data dictionary`
  - Note: The dictionary describes vat_customer_info (managers, Tax and compliance); 05_Schema.md gains 6.3.9, which says its values reach the client record only as previewed suggestions a person applies and the business name only as the identity confirmation, plus the updated counts. Built as one unit with P8.35. Gates on a169286: typecheck, lint, npm test 2,712 of 2,712, electron-vite build pass.

- [x] P8.36 Add the `vat_returns` table, with `state` and the client's approval (integrations migration 1219) — 3d4d9b3
  - Why: C9.6; 07 §27.2 row 1219, §28 (a submission's outcome is unknown), §30.3 (client's approval), OD-51; GAP-20
  - Files: `src/main/db/migrations/1200_integrations/1219_vat_returns.ts` (new, proposed name), `src/main/db/migrations/1200_integrations/index.ts`, `src/main/db/schema.generated.ts` (regenerated)
  - Depends on: OD-30, P8.101, P8.35a, OD-51 (OD-64 lifts the Phase 2 gate)
  - Acceptance: a STRICT table with `environment` CHECK (`sandbox`, `production`) holding the `vat_obligations` row, the 9 boxes in pence, the payload SHA-256, the declaration text version, who confirmed and when, the client's approval (date, method, optional document; OD-51), `state` CHECK (`sending`, `accepted`, `refused`, `unknown`), processing date, form bundle number, payment indicator and charge reference; the client reference has no CASCADE, so a client with a return cannot be deleted (as `hmrc_submission_log`, `0501_compliance.ts:89-91`); any reference to `deadlines` is `ON DELETE SET NULL`; `tests/main/migrate.test.ts` and `tests/main/schema.test.ts` pass; `schema.generated.ts` is regenerated. One unit with P8.36a: built on one branch and ticked together after `npm test` passes.
  - Verify: `npm test -- tests/main/migrate.test.ts tests/main/schema.test.ts`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `feat/hmrc-vat-schema`
  - Commit: `feat(integrations): add the vat_returns table`
  - Note: Migration 1219 adds the STRICT vat_returns table: the obligation row, the nine boxes in whole pence (box 3 = 1 + 2, box 5 = |3 - 4|, boxes 6-9 whole pounds), payload SHA-256, declaration version, who confirmed and when, the client's approval (date, method, optional document; OD-51), state (sending, accepted, refused, unknown; default sending), HMRC's receipt (processed_at, form bundle number, payment indicator, charge reference) only on an accepted row, refusal code only on a refused one, one accepted return per obligation; client and obligation with no CASCADE, deadline and approval document ON DELETE SET NULL, every key indexed; schema.generated.ts regenerated. Built as one unit with P8.36a. Gates on 4a12313: typecheck, lint, npm test 2,712 of 2,712, electron-vite build pass; no screen changed, so no smoke.

- [x] P8.36a Describe `vat_returns` in the data dictionary and the schema document — 4a12313
  - Why: C9.6a; 07 §27.2, §28; `05_Schema.md` §4.3 rule 9
  - Files: `src/shared/contracts/import-dictionary.ts`; `docs/05_Schema.md` — the document edit is not a code file
  - Depends on: P8.36
  - Acceptance: a `TableSpec` for `vat_returns`; `05_Schema.md` describes the table in the per-table form: the row is written with `state = 'sending'` before the POST, a client with a receipt cannot be deleted, and the receipt is also saved as a document on the client file; `tests/main/import/explorer.test.ts`, `tests/main/migrate.test.ts` and `tests/main/schema.test.ts` pass. One unit with P8.36: built on one branch and ticked together after `npm test` passes.
  - Verify: `npm test`, `npm run typecheck`, `npm run lint`
  - Branch: `feat/hmrc-vat-schema`
  - Commit: `feat(integrations): describe vat_returns in the data dictionary`
  - Note: TableSpec for vat_returns (Tax and compliance, managers, ordered by confirmed at, payload hash hidden, boxes labelled) and the 05_Schema.md section 6.3.10, which says the row is written sending before the POST, a client with a receipt cannot be deleted and the receipt is also saved as a document on the client file, with the range, relationship, ON DELETE and access-matrix rows and counts (64 tables, 150 keys); ticked with P8.36. Gates on 4a12313: typecheck, lint, npm test 2,712 of 2,712, electron-vite build pass.

- [x] P8.37 Add the pure VAT rules: the 9-digit VRN and box arithmetic in pence — 0997a73
  - Why: C9.7; 07 §26.1 (pure rules), §27.3 (a VRN or NINO), §30.3 (Enter); GAP-20
  - Files: `src/shared/domain/hmrc/identifiers.ts` (new, proposed name), `src/shared/domain/hmrc/vat-return.ts` (new), `tests/shared/integrations/hmrc/vat.test.ts` (new)
  - Depends on: OD-30, P8.101 (OD-64 lifts the Phase 2 gate)
  - Acceptance: the VRN for VAT (MTD) paths strips `GB` and gives 9 digits; XI, 12-digit and GD/HA forms are not sent and give `invalid_identifier`; box checks in whole pence: box 3 = box 1 + box 2, box 5 = |box 3 − box 4|, the ranges, and whole pounds for boxes 6–9; unit-tested without a network.
  - Verify: `npm test -- tests/shared/integrations/hmrc/vat.test.ts`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `feat/hmrc-vat-client`
  - Commit: `feat(integrations): add the VRN and VAT box rules`
  - Note: 07 marks only `vat-return.ts` as new, but `src/shared/domain/hmrc/identifiers.ts` does not exist and no earlier task creates it.
  - Note: Added src/shared/domain/hmrc/identifiers.ts (vrnForMtd: GB stripped to 9 digits; XI, 12-digit and GD/HA forms give invalid_identifier, blank gives missing_identifier; check digits reported, not enforced, since sandbox VRNs need not pass them) and vat-return.ts (box 3 = 1 + 2, box 5 = |3 - 4|, HMRC's ranges, whole pounds for 6-9, problems carry HMRC's codes, and vatReturnAmounts for the submit body), tested in tests/shared/integrations/hmrc/vat.test.ts. Gates on 0997a73: typecheck, lint, npm test 2,734 of 2,734 and electron-vite build pass; no screen changed, so no smoke.

- [x] P8.38 Add the VAT (MTD) API client — ee440f4
  - Why: C9.8; 07 §25.1 VAT (MTD) 1.0 row, §25.3 (`Accept` pinned, period keys), §27.3 (`periodKey`), §28 (clock skew: `DATE_TO_INVALID`), the endpoint list of C13.7 (P8.97); GAP-20
  - Files: `src/main/integrations/hmrc/apis/vat.ts` (new, proposed name), `tests/main/integrations/hmrc/vat.test.ts` (new, proposed name)
  - Depends on: OD-30, P8.101, P8.11 (OD-64 lifts the Phase 2 gate)
  - Acceptance: one hand-written client on `HmrcClient` with `Accept: application/vnd.hmrc.1.0+json` for the 8 endpoints (obligations, submit return, view return, liabilities, payments, penalties, financial details, information), mapping both error-name sets; obligation ranges at most 366 days; liabilities and payments at most 365 days, `from` no earlier than 2017-12-01 and `to` no later than today in London, retried with yesterday on `DATE_TO_INVALID`; the period key's `#` is percent-encoded as `%23`; tests against fixtures.
  - Verify: `npm test -- tests/main/integrations/hmrc/vat.test.ts`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `feat/hmrc-vat-client`
  - Commit: `feat(integrations): add the VAT (MTD) API client`
  - Note: Added src/main/integrations/hmrc/apis/vat.ts: the VAT (MTD) 1.0 client on HmrcClient for the 8 endpoints, both error-name sets mapped to one meaning (VatApiError), the 366/365-day and 2017-12-01/today-in-London limits with one retry with yesterday on DATE_TO_INVALID, and the period key's # sent as %23; 34 fixture tests. Gates on ee440f4: typecheck, lint, npm test 2,768 of 2,768 and electron-vite build pass (no screen changed, so no smoke). The customer-information and financial-details paths follow 07's names (/information, /financial-details/{chargeReference}) and are checked in the sandbox at C13.7.

- [x] P8.39 Add the Check a UK VAT number and Initiate payment clients — 2f8e155
  - Why: C9.9; 07 §25.1 (Check a UK VAT number 2.0 and Initiate payment 1.0 rows, both application-restricted), §26.2 item 5, OD-31 (Initiate payment subject to A4 e), OD-38
  - Files: `src/main/integrations/hmrc/apis/vat-check.ts` (new, proposed name), `src/main/integrations/hmrc/apis/payments.ts` (new, proposed name), `tests/main/integrations/hmrc/apis.test.ts`
  - Depends on: OD-30, P8.101, P8.11, OD-31, OD-38 (OD-64 lifts the Phase 2 gate)
  - Acceptance: both use the client-credentials token (§26.2 item 5); Check a UK VAT number 2.0 accepts 9- or 12-digit numbers, returns the name and postcode, optionally the `consultationNumber` with the practice's own VAT number as requester, and reads a 404 `NOT_FOUND` as "HMRC has no registration for that number" with no cause stated; Initiate payment 1.0 takes the 9-digit VRN as the VAT reference and returns the journey and HMRC's statuses `InProgress`, `Completed`, `Failed`; no card or bank data is sent or kept; tests against fixtures.
  - Verify: `npm test -- tests/main/integrations/hmrc/apis.test.ts`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `feat/hmrc-vat-client`
  - Commit: `feat(integrations): add the VAT number check and payment clients`
  - Note: Added src/main/integrations/hmrc/apis/vat-check.ts (Check a UK VAT number 2.0: plain and verified lookups on the client-credentials token, 9- or 12-digit numbers, name and postcode, consultationNumber with the practice's VAT number as requester, 404 NOT_FOUND read as 'HMRC has no registration for that number.' with no cause) and src/main/integrations/hmrc/apis/payments.ts (Initiate payment 1.0 at /payments/make-payment/pay and /status: the 9-digit VRN as VAT reference or the 10-digit UTR, amount in pence, InProgress/Completed/Failed, no card or bank data sent or kept); 17 fixture tests. Gates on 2f8e155: typecheck, lint, npm test 2,785 of 2,785 and electron-vite build pass (no screen changed, so no smoke). HMRC's example payment page is https://tax.gov.uk/payments/start/..., which platform.ts's mayOpenInBrowser (HMRC's authorise hosts, /pay/ only) would refuse; the Pay now flow (C9.17) must check the sandbox's real redirectURL and widen the allow-list if needed.

- [x] P8.40 Add `recordApiSubmission()` in compliance — 24c518e
  - Why: C9.10; 07 §26.1 (compliance stays the only writer of deadlines), §30.3 (Receipt), §30.5 (Compliance → HMRC)
  - Files: `src/main/records/compliance/hmrc.ts`, `src/main/records/compliance/index.ts`, `tests/main/compliance/hmrc.test.ts`
  - Depends on: OD-30, P8.101 (OD-64 lifts the Phase 2 gate)
  - Acceptance: `recordApiSubmission()`, exported from the compliance index, marks the deadline filed and logs the return in `hmrc_submission_log` with the form bundle number as `reference`; compliance imports nothing from integrations; tests show the deadline filed and one submission-log row with that reference.
  - Verify: `npm test -- tests/main/compliance/hmrc.test.ts`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `feat/hmrc-vat-submit`
  - Commit: `feat(compliance): record a return filed through the HMRC API`
  - Note: recordApiSubmission() in compliance logs an API-filed return in hmrc_submission_log with the form bundle number as its reference and marks the matched open deadline filed through saveSubmission (filing guard, audit, next deadline); a deadline already closed by hand is left and the return logged unlinked. Gates on 24c518e: typecheck, lint, npm test 2,789 of 2,789 and electron-vite build pass; no screen changed, so no smoke.

- [x] P8.41 Add the VAT return submit flow — 40fb7e5
  - Why: C9.11; 07 §28 (a submission's outcome is unknown; a backup is restored), §30.3, §25.4 (VAT return, agent), §30.7 (file: manager or partner with re-auth; override: partner with re-auth), OD-51, OD-36; GAP-20
  - Files: `src/main/integrations/hmrc/vat-return.ts` (new, proposed name), `tests/main/integrations/hmrc/vat-return.test.ts` (new, proposed name)
  - Depends on: OD-30, P8.101, P8.36a, P8.38, P8.40, OD-51, OD-36 (OD-64 lifts the Phase 2 gate)
  - Acceptance: the flow runs the checks (period ended, the box rules, no `sending` or `unknown` row for the obligation), requires the client's approval (date, method, optional document), records the declaration text version and sends `finalised: true` only after confirmation, requires password re-entry, then commits a `vat_returns` row with `state = 'sending'`, the payload hash, who confirmed and when before the POST; a 201 sets `accepted` with processing date, form bundle number, payment indicator and charge reference, calls `recordApiSubmission()` and saves the receipt as a document on the client file; a refusal sets `refused` with HMRC's code; a timeout or 5xx sets `unknown`; a `sending` row found at start-up becomes `unknown`; nothing is re-posted automatically; the block lifts when obligations show the period fulfilled, or still open after the filing grace, or when a partner overrides with password re-entry (audited); `DUPLICATE_SUBMISSION` is read as already filed, with the form bundle number and charge reference marked "not returned by HMRC"; tests: a fake POST that times out after HMRC accepted gives no second POST and a refused resubmission, and the next read shows fulfilled; a crash between the 201 and the local write leaves `unknown`.
  - Verify: `npm test -- tests/main/integrations/hmrc/vat-return.test.ts`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `feat/hmrc-vat-submit`
  - Commit: `feat(integrations): add the VAT return submit flow`
  - Note: 07 §25.4 holds the declaration texts as constants in `src/shared/contracts/hmrc.ts`, but no task up to this one lists that file for them, and this task's two files do not include it.
  - Note: Built src/main/integrations/hmrc/vat-return.ts: the checks, the block on a sending or unknown return (filing grace with injectable bank holidays, partner override audited), the sending row before the POST, the receipt logged through recordApiSubmission() and kept on the client file through a new comms storeGeneratedDocument(), refusals, unknown outcomes, DUPLICATE_SUBMISSION, the start-up sweep markSendingReturnsUnknown() and checkUnsettledReturns(). Gates on 40fb7e5: typecheck, lint, npm test 2,797 of 2,797 and electron-vite build pass (no screen changed, so no smoke). Left: the declaration text and version live in vat-return.ts until P8.42's channels carry them; the start-up sweep is wired when the handlers are; the England and Wales bank-holiday list is not yet in the app, so the grace counts weekends only unless a caller passes one.

- [x] P8.41a Count England and Wales bank holidays in the filing grace — d239fca
  - Why: C9.11; 07 §27.4 (*The filing grace*: "the end of the second working day after the local filing date (England and Wales bank holidays counted)", used in §27.5, §28 and §29.5); a follow-up from P8.41 (batch 8): `src/main/integrations/hmrc/vat-return.ts` takes the bank holidays as an injectable `isBankHoliday` (`:98-99`, `filingGraceEnds` `:261`, `submissionBlock` `:280`) that is none when left out, and the app has no bank-holiday list (`grep -rni "bank.holiday"` over `src`, `tests` and `docs` on 9 Nov 2026 finds only that parameter, its test and 07's rule; no task in this plan makes one). So the block on a `sending` or `unknown` return lifts a working day early after a bank holiday. P8.60's after-filing checks and staleness alarms count the same working days, so the list is shared, not HMRC's own. GAP-20.
  - Files: `src/shared/domain/bank-holidays.ts` (new, proposed name), `src/main/integrations/hmrc/vat-return.ts`, `tests/main/integrations/hmrc/bank-holidays.test.ts` (new, proposed name); `docs/RELEASING.md` (§1, the release step) and `docs/04_TRD.md` (where the HMRC module's inputs are described) — the document edits are not code files
  - Depends on: P8.41
  - Acceptance: **The data.** The England and Wales list from GOV.UK's bank holidays file (`https://www.gov.uk/bank-holidays.json`, division `england-and-wales`, Open Government Licence), copied into `bank-holidays.ts` as a sorted list of civil dates, with substitute days as GOV.UK gives them; the header names the file, the division and the date it was read. Scotland and Northern Ireland are left out (07 counts England and Wales). It exports `isEnglandWalesBankHoliday(date)` and `BANK_HOLIDAYS_LISTED_UNTIL` (the last 31 December the list covers in full). **Kept current.** By hand, at each release: `docs/RELEASING.md` §1 gains the step "refresh the bank-holiday list from GOV.UK's file; it must reach 31 December of the year after the release", and the test's year moves with it. The app never fetches the file: no new host, and `tests/main/egress.test.ts` is unchanged. **Offline and past the list.** The list is in the app, so nothing needs the network; for a date after `BANK_HOLIDAYS_LISTED_UNTIL` no day is a bank holiday (weekends only, as today), which the module's comment says, and a refused duplicate is still read as filed (`DUPLICATE_SUBMISSION`, P8.41), so a grace that ends a day early never sends a return twice. **Wired.** `filingGraceEnds`, `submissionBlock` and `VatReturnDeps.isBankHoliday` default to `isEnglandWalesBankHoliday` in place of none; a caller may still pass its own (the existing tests do). **Tests.** The list is sorted, unique, civil dates, every one a weekday, covers 2026 and 2027 in full (checked against GOV.UK's file when built, e.g. Mon 31 Aug 2026, Fri 25 Dec 2026, Mon 28 Dec 2026 for Boxing Day, Fri 26 Mar and Mon 29 Mar 2027); with the default list, a return filed on Fri 28 Aug 2026 has its grace end on Wed 2 Sep 2026, one filed on Thu 24 Dec 2026 on Wed 30 Dec 2026, and one filed on an ordinary Friday on the Tuesday; a date after the list counts weekends only.
  - Verify: `npm test -- tests/main/integrations/hmrc/bank-holidays.test.ts tests/main/integrations/hmrc/vat-return.test.ts tests/main/egress.test.ts`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `feat/bank-holidays`
  - Commit: `feat(integrations): count England and Wales bank holidays in the filing grace`
  - Note: Added src/shared/domain/bank-holidays.ts (GOV.UK's england-and-wales list, 2019 to 2028, read 9 Nov 2026; isEnglandWalesBankHoliday, BANK_HOLIDAYS_LISTED_UNTIL 2028-12-31) and made it the default for filingGraceEnds, submissionBlock and VatReturnDeps.isBankHoliday; RELEASING.md §1 gains the refresh step and 04_TRD §10.1 notes the list is not a destination. Gates on d239fca: typecheck, lint, npm test 2,827 of 2,827 (egress.test.ts unchanged), electron-vite build pass; no screen changed, so no smoke.

- [x] P8.42 Declare, handle and classify the `hmrcVat.*` and `hmrcPay.*` channels — 78c66c0
  - Why: C9.12; 07 §26.1 (channel areas), §33 (Channels), §30.7, OD-36; GAP-20
  - Files: `src/shared/contracts/hmrc.ts`, `src/main/ipc/hmrc.ts`, `tests/main/integrations/hmrc/boundary.test.ts` (the channels' `proveClientScoping()` fixtures and their inputs to the boundary run)
  - Depends on: OD-30, P8.101, P8.41, P8.41a, P8.47, P8.47a, P8.48, P1.42, P8.1i, OD-36 (OD-64 lifts the Phase 2 gate)
  - Acceptance: every `hmrcVat.*` and `hmrcPay.*` channel is declared in `hmrcChannels`, handled in `registerHmrcHandlers()` with inputs checked by `src/main/ipc/input.ts`, and classified in the access matrix; roles enforced in main as §30.7 (staff see, prepare and pay for their own clients; filing is manager or partner with re-auth; overriding a *sending* or *unknown* block is partner only with re-auth); no result carries a token or a period key; `tests/contract.test.ts` passes unchanged. Every one of these channels names a client, so each is client-scoped and classified by its `proveClientScoping()` fixture, which goes in `boundary.test.ts` §4 with the `hmrcAgent.*` ones, as P8.27 did for those (its note: the boundary run had to gain them, so their fixtures went there and `access-matrix.test.ts` was not changed), not in `ACCESS`; `tests/main/access-matrix.test.ts` is unchanged. The same file's boundary run calls each channel with a working input (P8.1i's table), so every channel answers and none leaks a planted value. A channel that named no client would need an `ACCESS` entry, a fourth code file, so none is declared here. **The declaration (P8.41's note).** The channel the return dialog opens with carries the agent declaration and its version, `VAT_AGENT_DECLARATION` and `VAT_AGENT_DECLARATION_VERSION`, read from `src/main/integrations/hmrc/vat-return.ts`, the one copy, which P8.41 left there until these channels carry it to the dialog; the file channel passes on the version the dialog showed, which `submitVatReturn` checks. **The start-up sweep (P8.41's note).** `markSendingReturnsUnknown()` is called by nothing until the handlers are wired; its call at start-up needs `src/main/index.ts`, a fourth file here, so it is P8.42b, on this branch.
  - Verify: `npm test -- tests/main/integrations/hmrc/boundary.test.ts tests/main/access-matrix.test.ts tests/contract.test.ts`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `feat/hmrc-vat-channels`
  - Commit: `feat(integrations): add the HMRC VAT and payment channels`
  - Note: Eight channels over vat-return.ts, vat-check-run.ts and payments-flow.ts: hmrcVat.client and returnForm (from the record; the dialog gets VAT_AGENT_DECLARATION and its version), submit (manager or partner with re-auth; override partner with re-auth), checkReturn (manager or partner), checkNumber, and hmrcPay.journeys, start and check (staff for their own clients); every write audited, no token, period key or payment page address returned; HmrcHandlerWiring gains test-only openBrowser and documentsRoot. The boundary run calls each with a working input and their proveClientScoping() fixtures sit in boundary.test.ts §4, so access-matrix.test.ts and contract.test.ts are unchanged. Gates on 78c66c0: typecheck, lint, npm test 2,852 of 2,852 and electron-vite build pass; no screen changed, so no smoke. The start-up sweep is P8.42b, the handler tests P8.42a.

- [x] P8.42a Test the `hmrcVat.*` and `hmrcPay.*` handlers — 43ccfba
  - Why: C9.12a; 07 §33 (handler tests are the lettered task), §30.7
  - Files: `tests/main/integrations/hmrc/handlers.test.ts`
  - Depends on: P8.42
  - Acceptance: tests show the §30.7 role checks for each channel (staff limited to their own clients; filing refused without re-auth; override refused for a manager), invalid inputs refused, and no result containing a token or a period key.
  - Verify: `npm test -- tests/main/integrations/hmrc/handlers.test.ts`, `npm run typecheck`, `npm run lint`
  - Branch: `feat/hmrc-vat-channels`
  - Commit: `test(integrations): cover the HMRC VAT and payment handlers`
  - Note: Added the hmrcVat and hmrcPay section to tests/main/integrations/hmrc/handlers.test.ts (the one code file): role checks per channel for staff on own and others' clients, managers and partners, filing refused without re-auth and after it expires, override refused for a manager and asked of a partner with re-auth, fifteen malformed inputs refused on their field with nothing sent, every write refused while read-only, and no token, secret, period key or payment page address in any result, event or audit entry. Gates on 43ccfba: typecheck, lint, npm test 2,870 of 2,870 and electron-vite build pass; no screen changed, so no smoke.

- [x] P8.42b Run the VAT returns' start-up sweep — 8b5e826
  - Why: C9.11, C9.12; 07 §28 (a submission's outcome is unknown; a backup is restored: a `sending` row found at start-up becomes `unknown`); a follow-up from P8.41 (batch 8), whose note says the start-up sweep `markSendingReturnsUnknown()` (`src/main/integrations/hmrc/vat-return.ts:291`) "is wired when the handlers are": nothing calls it yet, so a return left `sending` by a crash or a restore stays `sending`. Split from P8.42, which already has three code files.
  - Files: `src/main/index.ts`, `src/main/integrations/hmrc/vat-return.ts` (its header comment only), `tests/main/integrations/hmrc/vat-return.test.ts`
  - Depends on: P8.42
  - Acceptance: start-up step 3 (*Database*), after the migrations and `closeAbandonedSessions`, calls `markSendingReturnsUnknown(db)` and, when it turned any row, writes one line to the start-up log with the count (no client, period or amount); a restore staged by the last run is swapped in before step 3, so a restored database is swept too. Nothing is re-posted and no HMRC call is made at start-up. `vat-return.ts`'s header says the declaration now reaches the dialog through the `hmrcVat.*` channels (P8.42) and that the sweep runs at start-up, in place of "until P8.42". `vat-return.test.ts` gains a test that reads `src/main/index.ts` with TypeScript's parser (as `tests/main/integrations/hmrc/boundary.test.ts` reads code) and finds the call in step 3's body after the migrations, so it can't be dropped unnoticed; the sweep's own tests are unchanged.
  - Verify: `npm test -- tests/main/integrations/hmrc/vat-return.test.ts`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `feat/hmrc-vat-channels`
  - Commit: `fix(integrations): turn a VAT return left sending into unknown at start-up`
  - Note: Start-up step 3 calls markSendingReturnsUnknown after the migrations and closeAbandonedSessions (the staged restore is swapped in first), logging only the count; vat-return.ts's header updated, and a parser test keeps the call in step 3. Gates on 8b5e826: typecheck, lint, npm test 2,871 of 2,871, electron-vite build and smoke pass.

- [x] P8.43 Add the VAT section: obligations, liabilities and payments — 6a7dfee
  - Why: C9.13; 07 §30.2 (VAT); `CLAUDE.md` *State Separation*; GAP-20
  - Files: `src/renderer/src/screens/hmrc/vat/useClientVat.ts` (new, proposed name), `src/renderer/src/screens/hmrc/vat/ObligationsView.tsx` (new, proposed name), `src/renderer/src/screens/hmrc/vat/LiabilitiesPaymentsView.tsx` (new)
  - Depends on: OD-30, P8.101, P8.42a (OD-64 lifts the Phase 2 gate)
  - Acceptance: the hook does all fetching; the presenters are visual only; the obligations timeline shows open and filed periods with start, end and due, *Received by HMRC {date}*, *Late* and *Projected* beyond HMRC, and never a period key; liabilities and payments are listed with **Pay now** labelled "Open HMRC's payment page (you will be paying)".
  - Verify: `npm test`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `feat/hmrc-vat-section`
  - Commit: `feat(integrations): add the VAT obligations, liabilities and payments views`
  - Note: 07 gives this task no test file, and no C9 task edits `src/renderer/src/screens/hmrc/ClientHmrcTab.tsx` (P8.28) to place the VAT section in the tab.
  - Note: Built useClientVat (all fetching: hmrcVat.client, hmrcPay.journeys, deadlines.forClient for Projected periods beyond HMRC's horizon; Pay now with hmrcPay.start and status checks on main's poll schedule) and the visual-only ObligationsView and LiabilitiesPaymentsView; no period key is shown. Gates on 6a7dfee: typecheck, lint, npm test 2,871 of 2,871, electron-vite build and smoke pass. Not yet placed in ClientHmrcTab.tsx (no C9 task edits it, per the task's note), and no renderer test was asked for.

- [x] P8.44 Add penalties and HMRC's prompts — 181a9d6
  - Why: C9.14; 07 §30.2 (penalty points and late-payment penalties with HMRC's prompts, KB §E6), §26.1 (pure rules); GAP-20
  - Files: `src/shared/domain/hmrc/hints.ts` (new), `src/renderer/src/screens/hmrc/vat/PenaltiesView.tsx` (new), `tests/shared/integrations/hmrc/hints.test.ts` (new)
  - Depends on: OD-30, P8.101, P8.43 (OD-64 lifts the Phase 2 gate)
  - Acceptance: pure hints for the KB §E6 prompts (a return due with points at stake; a payment 3, 15 and 30 days late); the presenter shows penalty points in the form "2 of 4 points; a £200 penalty at 4" and late-payment penalties with the prompts, and is visual only; the hints are unit-tested without a network.
  - Verify: `npm test -- tests/shared/integrations/hmrc/hints.test.ts`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `feat/hmrc-vat-section`
  - Commit: `feat(integrations): add VAT penalties and HMRC's prompts`
  - Note: Built the pure KB §E6 rules in hints.ts (points line "2 of 4 points; a £200 penalty at 4", penalties summary, a return due with points at stake, a payment 3, 15 and 30 days late, each with a stable dedupe key for P8.44a) and the visual-only PenaltiesView, which takes the worked-out summary and prompts as props. Gates on 181a9d6: typecheck, lint, npm test 2,890 of 2,890, electron-vite build and smoke pass. Not yet wired: useClientVat does not pass the penalties through, and the VAT section is not yet placed in ClientHmrcTab.tsx (as for P8.43); no rate is quoted, as HMRC sets and has changed the rates.

- [x] P8.44a Notify the client's assignee with `hmrc.vatPrompt` — 282d89e
  - Why: C9.14a; 07 §30.6 (`hmrc.vatPrompt`)
  - Files: `src/main/integrations/hmrc/notices.ts`, `tests/main/integrations/hmrc/notices.test.ts`
  - Depends on: OD-30, P8.101, P8.44, P8.26a (OD-64 lifts the Phase 2 gate)
  - Acceptance: `hmrc.vatPrompt` goes to the client's assignee for the KB §E6 cases (a return due with points at stake; a payment 3, 15 and 30 days late), deduped per obligation; a test shows a second run for the same obligation and case sends nothing.
  - Verify: `npm test -- tests/main/integrations/hmrc/notices.test.ts`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `feat/hmrc-vat-section`
  - Commit: `feat(integrations): notify the assignee of HMRC's VAT prompts`
  - Note: notices.ts adds notifyVatPrompts(): hmrc.vatPrompt to the client's assignee (managers when unassigned) for a return due with points at stake and a payment 3, 15 and 30 days late, from the record, once per obligation or liability and case (a second run, or one after the notice is dealt with, sends nothing); a later payment step expires the earlier open notice and a subject no longer prompted is marked dealt with. Gates on 282d89e: typecheck, lint, npm test 2,900 of 2,900 and electron-vite build pass; no screen changed, so no smoke. Nothing calls it yet: the sync service (P8.58) is to run it for each client after storing HMRC's answers.

- [ ] P8.45 Add the VAT return dialog: hook, form, approval and declaration
  - Why: C9.15; 07 §30.3, §25.4 (VAT return, agent), §30.7, OD-51, OD-36; GAP-20
  - Files: `src/renderer/src/screens/hmrc/vat/useVatReturn.ts` (new, proposed name), `src/renderer/src/screens/hmrc/vat/VatReturnDialog.tsx` (new, proposed name), `src/renderer/src/screens/hmrc/vat/VatReturnView.tsx` (new)
  - Depends on: OD-30, P8.101, P8.42a, P8.42b, OD-51, OD-36 (OD-64 lifts the Phase 2 gate)
  - Acceptance: the states of §30.3: choose the period (open obligations whose end has passed, by dates; a period with a `sending` or `unknown` return cannot be chosen, with "A return for this period may already be with HMRC; we're checking"); enter boxes 1–9 with the live checks, a draft saved locally and never sent; review; the client's approval (date, method, optional document) required before the declaration; the agent declaration verbatim with a tick, **Submit** enabled only when ticked; password re-entry; "Sending the return to HMRC…", not cancellable once sent; the amending explanation (VAT Notice 700/45); the hook holds all calls and state, and the presenter is visual only.
  - Verify: `npm test`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `feat/hmrc-vat-return-dialog`
  - Commit: `feat(integrations): add the VAT return dialog`

- [ ] P8.45a Add the receipt view, the dialog's tests and smoke
  - Why: C9.15a; 07 §30.3 (Receipt, Refused, Outcome unknown), §33 (Smoke)
  - Files: `src/renderer/src/screens/hmrc/vat/ReceiptView.tsx` (new), `tests/renderer/integrations/hmrc/vat.test.tsx` (new), `e2e/smoke.mjs`
  - Depends on: OD-30, P8.101, P8.45 (OD-64 lifts the Phase 2 gate)
  - Acceptance: the receipt shows processing date, form bundle number, how to pay (Direct Debit or bank), the charge reference and **Pay now**; a refusal shows HMRC's code as a sentence with what to do (`VAT_TOTAL_VALUE`, `DUPLICATE_SUBMISSION`, `NOT_FINALISED`, `RULE_INSOLVENT_TRADER`); an unknown outcome shows "We didn't hear back from HMRC. We're checking whether the return arrived."; renderer tests cover each state of §30.3, the disabled **Submit** until the tick, and the approval required before the declaration; `e2e/smoke.mjs` reaches the dialog (a dialog is not visited by itself, unlike a section or tab).
  - Verify: `npm test -- tests/renderer/integrations/hmrc/vat.test.tsx`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `feat/hmrc-vat-return-dialog`
  - Commit: `feat(integrations): add the VAT return receipt view and tests`

- [x] P8.46 Add the `hmrc_payment_journeys` table (integrations migration 1220) — 4ac7485
  - Why: C9.16; 07 §27.2 row 1220, §25.1 (Initiate payment), OD-38
  - Files: `src/main/db/migrations/1200_integrations/1220_hmrc_payment_journeys.ts` (new, proposed name), `src/main/db/migrations/1200_integrations/index.ts`, `src/main/db/schema.generated.ts` (regenerated)
  - Depends on: OD-30, P8.101, P8.36a, OD-38 (OD-64 lifts the Phase 2 gate)
  - Acceptance: a STRICT table with `environment` CHECK (`sandbox`, `production`) holding regime, reference kind, amount, journey id, status CHECK (`InProgress`, `Completed`, `Failed`), started by and at; no column for card or bank data; `tests/main/migrate.test.ts` and `tests/main/schema.test.ts` pass; `schema.generated.ts` is regenerated. One unit with P8.46a: built on one branch and ticked together after `npm test` passes. `client_id` → `clients` ON DELETE CASCADE (§26.6: HMRC data is deleted with the client), indexed.
  - Verify: `npm test -- tests/main/migrate.test.ts tests/main/schema.test.ts`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `feat/hmrc-payments`
  - Commit: `feat(integrations): add the hmrc_payment_journeys table`
  - Note: Migration 1220 adds the STRICT hmrc_payment_journeys table: environment, regime (Vat, SelfAssessment), reference kind (vrn with Vat, utr with SelfAssessment; the reference itself is not stored), amount in whole pence (0 or more), HMRC's journey id (lower-case UUID, unique per environment), status (InProgress, Completed, Failed; default InProgress), started by and at, status last checked, updated_at; no card, bank or page-address column; client_id ON DELETE CASCADE and indexed, started_by NO ACTION and indexed, a partial index for the status poll; schema.generated.ts regenerated. Built as one unit with P8.46a. Gates on f92b396: typecheck, lint, npm test 2,797 of 2,797, electron-vite build pass; no screen changed, so no smoke.

- [x] P8.46a Describe `hmrc_payment_journeys` in the data dictionary and the schema document — f92b396
  - Why: C9.16a; 07 §27.2; `05_Schema.md` §4.3 rule 9
  - Files: `src/shared/contracts/import-dictionary.ts`; `docs/05_Schema.md` — the document edit is not a code file
  - Depends on: P8.46
  - Acceptance: a `TableSpec` for `hmrc_payment_journeys`; `05_Schema.md` describes the table in the per-table form and says no card or bank data is ever held; `tests/main/import/explorer.test.ts`, `tests/main/migrate.test.ts` and `tests/main/schema.test.ts` pass. One unit with P8.46: built on one branch and ticked together after `npm test` passes.
  - Verify: `npm test`, `npm run typecheck`, `npm run lint`
  - Branch: `feat/hmrc-payments`
  - Commit: `feat(integrations): describe hmrc_payment_journeys in the data dictionary`
  - Note: The dictionary describes hmrc_payment_journeys under Tax and compliance (managers, client-linked, ordered by started_at, columns labelled, no card or bank details ever held); 05_Schema.md gains section 6.3.11 and the range, relationship, ON DELETE and access-matrix rows and the updated counts. Built as one unit with P8.46. Gates on f92b396: typecheck, lint, npm test 2,797 of 2,797, electron-vite build pass; no screen changed, so no smoke.

- [x] P8.46b Name VAT returns and HMRC payments in the check that refuses removing a person — 94b1a4e
  - Why: C9.6, C9.16; a follow-up from P8.36 and P8.46 (batch 8). A partner can't remove a person with records under them: `removalAnswer()` (`src/main/auth/people.ts:270-278`) lists them from `personLinks()` (`src/main/auth/person-links.ts`), to which each domain adds a check from its `registerXxxHandlers()`, and `removePerson()` turns a foreign-key refusal into a plain answer as a last line of defence (`people.ts:286-296`). `vat_returns.confirmed_by` (migration 1219, P8.36) and `hmrc_payment_journeys.started_by` (migration 1220, P8.46) are `REFERENCES users(id)` with no ON DELETE action, so the database refuses the removal, but no check is registered for either (`registerHmrcHandlers()` registers none), so the answer before the removal doesn't name them and **Remove** is offered for someone who can't be removed. They are the only two keys to `users` in the integrations range with no ON DELETE action.
  - Files: `src/main/ipc/hmrc.ts`, `tests/main/integrations/hmrc/person-links.test.ts` (new, proposed name)
  - Depends on: P8.36, P8.46, P8.14a
  - Acceptance: `registerHmrcHandlers()` registers two person-link checks, as `registerCommsHandlers()` does (`src/main/ipc/comms.ts:44-59`): `hmrc.vatReturns`, the `vat_returns` rows the person confirmed in either environment ("1 VAT return they confirmed", "3 VAT returns they confirmed"), and `hmrc.paymentJourneys`, the `hmrc_payment_journeys` rows they started ("1 HMRC payment they started", "2 HMRC payments they started"). The test, with the HMRC handlers registered and rows written in the tables' own shapes: a person who confirmed a VAT return gets `canRemove: false` from `people.removalCheck`, with the VAT returns named in the reason; `people.remove` is refused with that reason (`conflict`) and the person, the row and the audit log are unchanged; the same for a payment started; and a person with neither (and nothing else under them) can be removed. No migration changes (a released key keeps its action; the check is the cover, as for every other domain).
  - Verify: `npm test -- tests/main/integrations/hmrc/person-links.test.ts tests/main/auth`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `fix/hmrc-person-links`
  - Commit: `fix(integrations): name VAT returns and HMRC payments in the removal check`
  - Note: Registered the hmrc.vatReturns and hmrc.paymentJourneys person-link checks in registerHmrcHandlers(), so the removal check names the VAT returns a person confirmed (either environment) and the HMRC payments they started, and the refused removal changes nothing; no migration. Gates on 94b1a4e: typecheck, lint, npm test 2,830 of 2,830, electron-vite build pass (no screen changed, so no smoke).

- [x] P8.47 Add Pay now: start the journey, open HMRC's page, poll the status — 0b66e28
  - Why: C9.17; 07 §25.1 (Initiate payment), §26.2 item 2 (`HmrcPlatform.openBrowser` and the checked payment redirect), §30.2, OD-38, OD-31 (subject to A4 e)
  - Files: `src/main/integrations/hmrc/payments-flow.ts` (new, proposed name), `tests/main/integrations/hmrc/payments-flow.test.ts` (new, proposed name)
  - Depends on: OD-30, P8.101, P8.46a, P8.39, OD-38 (OD-64 lifts the Phase 2 gate)
  - Acceptance: Pay now starts an Initiate payment journey, records an `hmrc_payment_journeys` row, opens HMRC's own payment page in the system browser through the checked payment redirect, and records HMRC's status (`InProgress`, `Completed`, `Failed`) by polling until HMRC's ledger catches up; no money, card or bank data is handled; *Send the payment link to the client* is not offered (it waits for SDST, A4 e); tests with a fake client show the row and status changes and that only HMRC's checked payment URL is opened.
  - Verify: `npm test -- tests/main/integrations/hmrc/payments-flow.test.ts`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `feat/hmrc-payments`
  - Commit: `feat(integrations): add the HMRC Pay now hand-off`
  - Note: Built payments-flow.ts: Pay now starts HMRC's Initiate payment journey, opens only HMRC's checked /pay/ page, records the hmrc_payment_journeys row (audited) and polls HMRC's status until Completed or Failed; no card, bank data, page address or reference kept, and no send-link-to-client (A4 e). Gates on 0b66e28: typecheck, lint, npm test 2,809 of 2,809, electron-vite build pass (no screen changed, so no smoke). The hmrcPay.* channels and the HMRC tab button are P8.42's.

- [x] P8.47a Confirm HMRC's payment page addresses and set Pay now's allow-list to them — bf78152
  - Why: C9.9, C9.17; 07 §25.1 (Initiate payment 1.0), §26.2 item 2 (`HmrcPlatform.openBrowser` and the checked payment redirect), OD-38; a follow-up from P8.39 and P8.47 (batch 8). P8.39's note says HMRC's example payment page is on `https://tax.gov.uk/payments/start/...`, while `mayOpenInBrowser` (`src/main/integrations/hmrc/platform.ts:111-130`) opens only HMRC's two authorise hosts and, on them, only paths under `/pay/`. P8.47's flow opens nothing it refuses and writes no journey row then, so if HMRC's real `nextUrl` is on another host or path, **Pay now** does nothing for anyone.
  - Files: `src/main/integrations/hmrc/platform.ts`, `tests/main/integrations/hmrc/platform.test.ts`, `tests/main/integrations/hmrc/payments-flow.test.ts` (only if its made-up `nextUrl` changes); `docs/07_Onboarding_Corrections.md` §26.2 item 2 and `docs/04_TRD.md` where the browser allow-list is described — the document edits are not code files
  - Depends on: P8.47, P8.47b (listed after it, so done first)
  - Acceptance: the hosts and path prefixes of the page Initiate payment 1.0's `nextUrl` points to are confirmed from HMRC's published documentation for the API (the Developer Hub's API page and its OpenAPI file, for the sandbox and for production), and recorded in this task's note with the page and the date they were read; `mayOpenInBrowser` allows exactly those, per environment where HMRC gives one per environment, and the authorise URLs as now. It never widens beyond HMRC's own hosts: no wildcard and no suffix match (`*.gov.uk`, any `gov.uk` host), only the exact hosts the documentation names; HTTPS only, no credentials, port or fragment, a path prefix with something after it and no `..` or encoded separators, and `isAllowedExternalUrl` still asked too. If the documentation can't be read, or names no page, nothing changes and the task is blocked with that said. Tests: each confirmed host and prefix opens; the same path on a look-alike host (`tax.gov.uk.example.com`, `evil-tax.gov.uk`, `www.gov.uk`), another path on a confirmed host, `http:` and a URL with a port are refused; P8.47's flow test opens the confirmed page and still refuses any other.
  - Verify: `npm test -- tests/main/integrations/hmrc/platform.test.ts tests/main/integrations/hmrc/payments-flow.test.ts tests/main/integrations/hmrc/boundary.test.ts`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `fix/hmrc-pay-page`
  - Commit: `fix(integrations): open HMRC's real payment page from Pay now`
  - Note: Confirmed from HMRC's Initiate payment 1.0 documentation (Developer Hub page https://developer.service.hmrc.gov.uk/api-documentation/docs/api/service/third-party-payments-external-api/1.0 and its OpenAPI file …/1.0/oas/file, version 1.0.3, last updated 7 October 2026; read 9 November 2026): the redirectURL page is https://tax.gov.uk/payments/start/<id>, one page named for both sandbox and production (servers test-api and api.service.hmrc.gov.uk). mayOpenInBrowser now allows the two authorise URLs as before plus exactly host tax.gov.uk under /payments/start/ (PAYMENT_PAGE), no suffix match, HTTPS only, no credentials, fragment or written port (even :443), no dot segments, encoded separators or dots, isAllowedExternalUrl still asked; the undocumented /pay/ path on the authorise hosts is gone. Gates on bf78152: typecheck, lint, npm test 2,832 of 2,832 and electron-vite build pass (no screen changed, so no smoke). Left: payments-flow.ts's header comment still says HMRC's own `/pay/` page (a fourth code file; for the next task that touches it).

- [x] P8.47b Register HMRC's payment page in the egress register — 7fda62a
  - Why: split from P8.47a (four code files). 04_TRD §10.1: a destination is added to the register and its table before the code that opens it, and `tests/main/egress.test.ts` fails on a host written into a module no destination lists it for. P8.47a writes HMRC's payment page host, `tax.gov.uk` (HMRC's Initiate payment 1.0 OpenAPI file, version 1.0.3, the example `redirectURL` `https://tax.gov.uk/payments/start/...`; read 9 November 2026), into `src/main/integrations/hmrc/platform.ts`, which the `gov.uk` links row doesn't name; C9.17, OD-38.
  - Files: `src/main/app/egress.ts`, `tests/main/egress.test.ts`; `docs/04_TRD.md` §10.1 (a row) — the document edit is not a code file
  - Depends on: P8.20, P8.47
  - Acceptance: one destination, `https://tax.gov.uk/payments/start/` (sandbox and production), handed to the OS, scheme `https`, host `tax.gov.uk` exactly (no subdomains), port 443, module `integrations/hmrc/platform.ts`; §10.1 has the same row; `egressFor` finds it for a journey's page and prefers it to the `gov.uk` links row, and finds none for `http:` or another port there; every egress test passes. Done before P8.47a on its branch, so each commit passes the gates.
  - Verify: `npm test -- tests/main/egress.test.ts`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `fix/hmrc-pay-page`
  - Commit: `fix(integrations): register HMRC's payment page as a destination`
  - Note: Registered https://tax.gov.uk/payments/start/ (sandbox and production) in src/main/app/egress.ts as an OS destination of integrations/hmrc/platform.ts only, host tax.gov.uk exactly, port 443, with its 04_TRD §10.1 row; egressFor prefers it to the gov.uk links row and finds none for http: or port 8443. Gates on 7fda62a: typecheck, lint, npm test 2,830 of 2,830 and electron-vite build pass (no screen changed, so no smoke).

- [x] P8.48 Check the VAT number at onboarding — 5539bd1
  - Why: C9.18; 07 §25.1 (Check a UK VAT number: a person's action; periodic checks wait for A4 g), §27.1 (identity confirmation); OD-31
  - Files: `src/main/integrations/hmrc/vat-check-run.ts` (new, proposed name), `tests/main/integrations/hmrc/vat-check-run.test.ts` (new, proposed name)
  - Depends on: OD-30, P8.101, P8.39 (OD-64 lifts the Phase 2 gate)
  - Acceptance: the check runs on a person's action at onboarding; the name and postcode HMRC returns are compared with the record and Companies House, and a mismatch raises a data issue; a 404 says HMRC has no registration for that number without stating a cause; no periodic check runs unless SDST allows it (A4 g); tests cover a match, a mismatch giving a data issue, and a 404.
  - Verify: `npm test -- tests/main/integrations/hmrc/vat-check-run.test.ts`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `feat/hmrc-vat-check`
  - Commit: `feat(integrations): check a client's VAT number at onboarding`
  - Note: Added src/main/integrations/hmrc/vat-check-run.ts: checkClientVatNumber() runs Check a UK VAT number on a person's action (optionally with the practice's VAT number for a consultationNumber), compares HMRC's name and postcode with the record (name, trading name, postcode) and Companies House (company name, registered office postcode), raises an 'onboarding' data issue on a mismatch or on a 404 (NOT_REGISTERED_SENTENCE, no cause), resolves it on a match, audits each check and writes nothing HMRC returned into the record; a periodic trigger is refused while PERIODIC_VAT_CHECKS_ALLOWED is false (A4 g); 12 fixture tests. Gates on 5539bd1: typecheck, lint, npm test 2,844 of 2,844 and electron-vite build pass (no screen changed, so no smoke). No channel or button yet: the hmrcVat.* channel (C9.12) and the onboarding screen wire it in.

### 8D. Synchronisation, reconciliation and verification (C10)

- [ ] P8.51 Add the `hmrc_sync_runs` table (integrations migration 1221)
  - Why: C10.1; 07 §27.2 (1221), §27.5, §28 (the app quits mid-run); OD-44; GAP-20
  - Files: `src/main/db/migrations/1200_integrations/1221_hmrc_sync_runs.ts` (new, proposed name), `src/main/db/migrations/1200_integrations/index.ts`, `src/main/db/schema.generated.ts` (regenerated)
  - Depends on: OD-30, P8.101, P8.46a (OD-64 lifts the Phase 2 gate)
  - Acceptance: a STRICT table with `environment` CHECK (`sandbox`, `production`) holding the run ledger: trigger CHECK (`startup`, `daily`, `manual_all`, `manual_client`, `after_filing`, `reconnect`, `backfill`, or the non-sync trigger of a held plan), PC name, started, heartbeat, finished, outcome CHECK (`running`, `completed`, `stopped`, `interrupted`, `held`, `shadow`), why it stopped (including *read-only*), clients due and done, calls, throttled, server errors, the counts added, closed, moved, reversioned, superseded, removed, flagged and held, and the rules, parser and app versions; any reference to `deadlines` is `ON DELETE SET NULL` only, and no compliance table references it; `tests/main/migrate.test.ts` and `tests/main/schema.test.ts` pass; the generated types carry the row. One unit with P8.51a: built on one branch and ticked together after `npm test` passes.
  - Verify: `npm test -- tests/main/migrate.test.ts tests/main/schema.test.ts`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `feat/hmrc-sync-schema`
  - Commit: `feat(integrations): add the hmrc_sync_runs table`

- [ ] P8.51a Describe `hmrc_sync_runs` in the data dictionary and the schema document
  - Why: C10.1a; 07 §27.2, §33 (migration pairs); `05_Schema.md` §4.3 rule 9 (`tests/main/import/explorer.test.ts:14-19`)
  - Files: `src/shared/contracts/import-dictionary.ts`; `docs/05_Schema.md` — the document edit is not a code file
  - Depends on: P8.51
  - Acceptance: a `TableSpec` for `hmrc_sync_runs` under the integrations domain, grain "sync run"; `05_Schema.md` describes the table in the per-table form, with its 400-day retention (OD-44); `tests/main/import/explorer.test.ts`, `tests/main/migrate.test.ts` and `tests/main/schema.test.ts` pass. One unit with P8.51: built on one branch and ticked together after `npm test` passes.
  - Note: 07 does not set this table's browse level (it does for `hmrc_api_log` and `hmrc_snapshots`); the task records the choice in `05_Schema.md`.
  - Verify: `npm test`, `npm run typecheck`, `npm run lint`
  - Branch: `feat/hmrc-sync-schema`
  - Commit: `feat(integrations): describe hmrc_sync_runs in the data dictionary`

- [ ] P8.52 Add the `hmrc_sync_client_results` table (integrations migration 1222)
  - Why: C10.2; 07 §27.2 (1222), §29.4, §29.5; GAP-20
  - Files: `src/main/db/migrations/1200_integrations/1222_hmrc_sync_client_results.ts` (new, proposed name), `src/main/db/migrations/1200_integrations/index.ts`, `src/main/db/schema.generated.ts` (regenerated)
  - Depends on: OD-30, P8.101, P8.51a (OD-64 lifts the Phase 2 gate)
  - Acceptance: a STRICT table with `environment` CHECK (`sandbox`, `production`) holding, per run, client and service: outcome, error code, calls, obligations seen, the counts, and a diff (kind, period end, change, due and status before and after); no period-key column; any reference to `deadlines` is `ON DELETE SET NULL` only; migrate and schema tests pass; the generated types carry the row. One unit with P8.52a: built on one branch and ticked together after `npm test` passes. `client_id` → `clients` ON DELETE CASCADE (§26.6: HMRC data is deleted with the client), indexed.
  - Verify: `npm test -- tests/main/migrate.test.ts tests/main/schema.test.ts`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `feat/hmrc-sync-schema`
  - Commit: `feat(integrations): add the hmrc_sync_client_results table`

- [ ] P8.52a Describe `hmrc_sync_client_results` in the data dictionary and the schema document
  - Why: C10.2a; 07 §27.2, §33 (migration pairs); `05_Schema.md` §4.3 rule 9
  - Files: `src/shared/contracts/import-dictionary.ts`; `docs/05_Schema.md` — the document edit is not a code file
  - Depends on: P8.52
  - Acceptance: a `TableSpec` for `hmrc_sync_client_results`, grain "client result of a sync run"; `05_Schema.md` describes the table in the per-table form and says it never holds period keys; explorer, migrate and schema tests pass. One unit with P8.52: built on one branch and ticked together after `npm test` passes.
  - Verify: `npm test`, `npm run typecheck`, `npm run lint`
  - Branch: `feat/hmrc-sync-schema`
  - Commit: `feat(integrations): describe hmrc_sync_client_results in the data dictionary`

- [ ] P8.53 Add the `hmrc_snapshots` table (integrations migration 1223)
  - Why: C10.3; 07 §27.1 (phase 1), §27.2 (1223), §28 (partial or malformed data, rules or parser version changes); OD-44; GAP-20
  - Files: `src/main/db/migrations/1200_integrations/1223_hmrc_snapshots.ts` (new, proposed name), `src/main/db/migrations/1200_integrations/index.ts`, `src/main/db/schema.generated.ts` (regenerated)
  - Depends on: OD-30, P8.101, P8.52a (OD-64 lifts the Phase 2 gate)
  - Acceptance: a STRICT table with `environment` CHECK (`sandbox`, `production`) holding the raw response per client, endpoint and window, its content hash, parser version and state CHECK (`pending`, `accepted`, `held`, `rejected`, `superseded`); any reference to `deadlines` is `ON DELETE SET NULL` only; migrate and schema tests pass; the generated types carry the row. One unit with P8.53a: built on one branch and ticked together after `npm test` passes. `client_id` → `clients` ON DELETE CASCADE (§26.6: HMRC data is deleted with the client), indexed.
  - Verify: `npm test -- tests/main/migrate.test.ts tests/main/schema.test.ts`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `feat/hmrc-sync-schema`
  - Commit: `feat(integrations): add the hmrc_snapshots table`

- [ ] P8.53a Describe `hmrc_snapshots` in the data dictionary and the schema document
  - Why: C10.3a; 07 §27.2 ("Dictionary: never (holds period keys)"), §33 (migration pairs); `05_Schema.md` §4.3 rule 9
  - Files: `src/shared/contracts/import-dictionary.ts`; `docs/05_Schema.md` — the document edit is not a code file
  - Depends on: P8.53
  - Acceptance: a `TableSpec` for `hmrc_snapshots` with `browse: 'never'`, so the explorer never shows a body or a period key; `05_Schema.md` describes the table in the per-table form with its retention (the latest accepted, the latest held and the two before; OD-44); explorer, migrate and schema tests pass. One unit with P8.53: built on one branch and ticked together after `npm test` passes.
  - Verify: `npm test`, `npm run typecheck`, `npm run lint`
  - Branch: `feat/hmrc-sync-schema`
  - Commit: `feat(integrations): describe hmrc_snapshots in the data dictionary`

- [ ] P8.54 Give the deadline rules HMRC's facts and the projection beyond HMRC's horizon
  - Why: C10.4; 07 §27.1 (what the engine is given; confirmed and projected periods; when the feed stops; no new origin value), §27.3, §27.4 (service dates, `9999`, `0000`); OD-40, OD-48, OD-50; DC-1, DC-4; GAP-20
  - Files: `src/shared/domain/deadlines.ts`, `tests/shared/compliance/deadlines.test.ts`
  - Depends on: OD-30, P8.101, P7.7a (OD-64 lifts the Phase 2 gate)
  - Acceptance: `DeadlineFacts.hmrc` is pure, with no timestamps and no period keys: per service a feed with state `ok`, `stale`, `stopped`, `not_authorised`, `insolvent`, `not_found`, `not_enrolled` or `no_obligations`, the window fetched in full (`complete`; null means never remove anything) and the obligations (start, end, due, open or fulfilled, received); `deadlineOccurrences()` gives HMRC-confirmed periods up to HMRC's latest period end (rule `vat.hmrc@<version>`, HMRC's due date, basis built only from HMRC's fields, e.g. "VAT return for 1 Jul 2026 to 30 Sep 2026: due 7 Nov 2026 (HMRC's record)", with "; the usual 1 month and 7 days gives …" when it differs) and projects with the rules beyond it, at the stagger or at the stagger inferred from HMRC's periods when the record is blank or contradicts them; irregular periods give no projection; a `9999` obligation ends the projection; a `0000` obligation is never a deadline; with feed state `stopped` the rules project only beyond the last HMRC period end; HMRC rows pass `withinService` like rule rows; no new `origin` value; `DEADLINE_RULES_VERSION` is bumped once; the tests cover each of these, and a repeat with the same facts gives the same occurrences.
  - Verify: `npm test -- tests/shared/compliance/deadlines.test.ts`, `npm run typecheck`, `npm run lint`
  - Branch: `feat/hmrc-deadline-facts`
  - Commit: `feat(compliance): add HMRC facts and the projection beyond HMRC's horizon`

- [ ] P8.55 Plan HMRC's periods in `planDeadlineChanges()`: slots, the window fetched in full, frozen rows and the breaker counts
  - Why: C10.5; 07 §27.1 (slots, the window fetched in full, the circuit breaker, when the feed stops), §27.4, §36.8; OD-40, OD-42, OD-48; DC-5, DC-6, DC-12
  - Files: `src/shared/domain/deadline-plan.ts`, `tests/shared/compliance/deadline-plan.test.ts`
  - Depends on: OD-30, P8.101, P8.54, P7.23 (OD-64 lifts the Phase 2 gate)
  - Acceptance: a slot is the same client and kind with the nearest period end within ±10 days, exact key first, matched one to one; for Self Assessment the slot is the tax year; manual rows match only on the exact key; a `0000` obligation is never matched; a local row is removed or flagged for lack of an obligation only when its whole period lies inside the window fetched in full (start on or after `from`, or for a row with no start an end at least one period length after `from`; end on or before `to`); with a `stopped` feed no insert, update, close or removal of HMRC-sourced rows is planned, and a row whose rule is `*.hmrc@*` is never removed except on HMRC's complete-window evidence; the plan gives the §27.4 outcomes (insert, adopt, rekey, close as not needed, close as filed, flag) and counts destructive steps (close, supersede, remove, rekey, a due date moved later by more than 7 days); a client is marked held over 2 destructive steps in the synced kinds, or when every open row of a synced kind would be removed or superseded; a rule-only change is counted `reversioned`; the tests cover each rule.
  - Verify: `npm test -- tests/shared/compliance/deadline-plan.test.ts`, `npm run typecheck`, `npm run lint`
  - Branch: `feat/hmrc-deadline-facts`
  - Commit: `feat(compliance): plan HMRC periods, frozen feeds and the breaker counts`

- [ ] P8.56 Hold breaker-counted steps in `applyFacts` for every trigger, and read the HMRC fact source
  - Why: C10.6; 07 §27.1 (the rule, the circuit breaker), §27.4 (flags), §36.8; OD-42; GAP-20
  - Files: `src/main/records/compliance/deadlines.ts`, `src/main/records/compliance/facts.ts`, `src/main/records/compliance/index.ts`
  - Depends on: OD-30, P8.101, P8.55, P7.7a, P5.2a (OD-64 lifts the Phase 2 gate)
  - Acceptance: `applyFacts` stays the only automatic writer of `deadlines`; `loadFacts` reads the HMRC source with every other source in one batch (no N+1); the per-client breaker test runs for every trigger (the six-hourly check, a client edit, the feed setting, an environment switch, a parser upgrade, a rules bump) for steps that touch HMRC-sourced rows or the synced kinds of a connected client; a held plan holds only the counted steps, and every other step, every insert included, applies in the same transaction; a held step stays held without being planned again until a partner accepts or rejects it; a stop, an undo or an accounting-period change a person has previewed is never split; clients not connected never pass through the breaker; flags are raised and resolved with the prefix `hmrc:<clientId>:` through `raiseIssue` / `resolveIssuesNotIn` (`src/main/access/issues.ts:41`, `:91`), and kept as they are while the feed is frozen.
  - Note: 07 says a plan held by a non-sync trigger "is recorded in the ledger with its trigger", but the ledger (`hmrc_sync_runs`) is an integrations table and compliance never imports integrations; the path for that write is not specified.
  - Verify: `npm test -- tests/main/compliance`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `feat/hmrc-deadline-facts`
  - Commit: `feat(compliance): hold breaker-counted steps and read the HMRC fact source`

- [ ] P8.56a Test `applyFacts` against every reconciliation rule
  - Why: C10.6a; 07 §27.4 (every row), §28 (a mass change, the feed stops)
  - Files: `tests/main/compliance/deadlines.test.ts`, `tests/main/compliance/hmrc-facts.test.ts` (new, proposed name)
  - Depends on: OD-30, P8.101, P8.56 (OD-64 lifts the Phase 2 gate)
  - Acceptance: one test per row of the §27.4 table through a registered fake HMRC fact source, each asserting the outcome, the flag code and the row's status, rule, `historic` and `done_on`; plus: 30 of 40 clients with an empty obligations list hold every client and the six-hourly check run afterwards changes nothing; a due date moved 30 days later on every client is held; a frozen feed keeps every open HMRC row, including an overdue one outside the 31-day lookback; a second run on the same facts writes nothing.
  - Verify: `npm test -- tests/main/compliance/deadlines.test.ts tests/main/compliance/hmrc-facts.test.ts`, `npm run typecheck`, `npm run lint`
  - Branch: `feat/hmrc-deadline-facts`
  - Commit: `test(compliance): cover every HMRC reconciliation rule in applyFacts`

- [ ] P8.56b Recheck deadlines at once when the VAT number or NINO changes
  - Why: C10.6b; 07 §27.1 (identity: `vatNumber` and `nino` join `DEADLINE_FIELDS`, `listeners.ts:18`), §28 (a client's VRN or NINO is corrected); OD-49
  - Files: `src/main/records/compliance/listeners.ts`, its test (`tests/main/compliance/listeners.test.ts`, new, proposed name)
  - Depends on: OD-30, P8.101, P8.56 (OD-64 lifts the Phase 2 gate)
  - Acceptance: `DEADLINE_FIELDS` gains `vatNumber` and `nino`, so a change to either regenerates that client's deadlines straight away instead of at the next six-hourly check; the test changes each field and asserts one regeneration, and a change to an unrelated field none.
  - Note: 07 names the test only as "its test"; no listeners test exists today.
  - Verify: `npm test -- tests/main/compliance/listeners.test.ts`, `npm run typecheck`, `npm run lint`
  - Branch: `feat/hmrc-deadline-facts`
  - Commit: `feat(compliance): recheck deadlines when the VAT number or NINO changes`

- [ ] P8.57 Add the sync store: snapshots, parsers and normalised rows
  - Why: C10.7; 07 §27.1 (phase 1, phase 2), §27.2 (1214, 1223), §27.3, §28 (partial or malformed data, rules or parser version changes); OD-44
  - Files: `src/main/integrations/hmrc/sync/store.ts` (new, proposed name), `tests/main/integrations/hmrc/store.test.ts` (new, proposed name)
  - Depends on: OD-30, P8.101, P8.53a, P8.36a, OD-66 (OD-64 lifts the Phase 2 gate)
  - Acceptance: a response is stored as a `pending` snapshot with its content hash and parser version, and an unchanged response writes nothing; accepting moves snapshots to `accepted` and upserts the normalised rows (`vat_obligations` and the other tables) with first seen and last seen; rows are never deleted: one HMRC no longer lists after a complete, accepted fetch gets `gone_since`; the period key goes only to `vat_obligations.period_key`; a `0000` obligation is stored; a hand-written parser per endpoint rejects a malformed response (one obligation missing `due`) and keeps the previous accepted snapshot; obligations use only a complete pair (open plus the fulfilled window) from one run, and a missing half means no removals; a liabilities failure never blocks obligations; after a parser upgrade stored bodies are parsed again without calling HMRC; `pending` snapshots left by an unfinished run are discarded at the next start; snapshots kept are the latest accepted, the latest held and the two before; the tests cover each case.
  - Verify: `npm test -- tests/main/integrations/hmrc/store.test.ts`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `feat/hmrc-sync`
  - Commit: `feat(integrations): add the HMRC sync store`

- [ ] P8.58 Add the sync service and its run ledger
  - Why: C10.8; 07 §27.1 (the two phases, the circuit breaker), §27.5, §28 (network loss, the app quits, clock skew, two PCs, database busy, licence read-only, a mass change), §29.1; OD-42, OD-43, OD-44
  - Files: `src/main/integrations/hmrc/sync/service.ts` (new, proposed name), `src/main/integrations/hmrc/sync/ledger.ts` (new, proposed name), `tests/main/integrations/hmrc/sync.test.ts` (new, proposed name)
  - Depends on: OD-30, P8.101, P8.57, P8.52a, P6.2 (OD-64 lifts the Phase 2 gate)
  - Acceptance: a client is due when its last good sync is over four hours old, or over an hour old at the first look after start (OD-66) or a trigger makes it due; order: an HMRC-kind row due within 14 days or past due at HMRC, then those waiting after filing, then never synced, then the oldest last good sync; a look stops at 600 calls or 60 minutes and the rest stays due, at most 8 calls per client per day except the first connection's history; background pacing is one request every 1.1 s through the shared bucket, which keeps one token for a person's action; phase 1 makes every due client's calls and stores its snapshots `pending` in one short transaction, then the breaker totals the look (held over 100 destructive steps or over 20% of the open rows of the synced kinds); phase 2, per client not held, one short transaction accepts its snapshots, upserts the normalised rows, calls `regenerateDeadlines(db, clientId, { actor: HMRC_ACTOR, now })` and writes the client's result row; nothing is held across an `await`; the ledger row is written at the start, its heartbeat every 30 s, finished in `finally`, and a stale heartbeat is marked `interrupted` at the next start; on a shared folder `data-lease.json` is re-read before every token refresh and every phase 2 transaction, and a mismatch or `powerMonitor` *resume* drops the in-memory token and stops the look as `interrupted`; nothing starts while read-only, without the lease, while the connection needs reconnecting, or when the §29.1 health gate fails ("The database check failed: …", partners told); read-only during a look lets the call in flight finish, saves a rotated token, writes the API-log row and stops as *stopped (read-only)*; `SQLITE_BUSY` puts the client off; a clock over 5 minutes from HMRC's `Date` warns and over 24 hours refuses; tests: fetch throws at client 7 of 20 (1–6 applied, 7–20 due, the next look resumes at 7), a stop in each phase, two instances on one file, a lease taken over mid-run, read-only before and during a look.
  - Note: `HMRC_ACTOR` is introduced by P8.59 (C10.9, "the fact source and the HMRC actor"), which this task does not depend on. Phase 2 also calls `notifyVatPrompts(db, environment, clientId, now)` (notices.ts, P8.44a) for each client it applies, so `hmrc.vatPrompt` follows HMRC's answers.
  - Verify: `npm test -- tests/main/integrations/hmrc/sync.test.ts`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `feat/hmrc-sync`
  - Commit: `feat(integrations): add the two-phase HMRC sync service and run ledger`

- [ ] P8.59 Register the HMRC fact source and the HMRC actor
  - Why: C10.9; 07 §27.1 (what the engine is given, identity, when the feed stops), §26.1 (compliance stays the only writer), §28 (sandbox and production mixed up, a VRN or NINO corrected, one VRN on two live clients); OD-47, OD-48, OD-49
  - Files: `src/main/integrations/hmrc/index.ts`, `src/main/integrations/hmrc/sync/facts.ts` (new, proposed name), `tests/main/integrations/hmrc/facts.test.ts` (new, proposed name)
  - Depends on: OD-30, P8.101, P8.56a, P8.57 (OD-64 lifts the Phase 2 gate)
  - Acceptance: the fact source is registered with `registerDeadlineFactSource()` and returns accepted rows of the active environment only, and only for clients whose `identifier_fp` matches their current VRN or NINO and whose VRN is not shared; sandbox rows never feed a packaged build; it follows `hmrc.feedsDeadlines` (`off` gives no feed, `pilot` only clients with `hmrc_relationships.feeds_deadlines = 1`, `all` every authorised client); a client's feed starts only after a person has confirmed the identity once; a VRN on two or more live clients raises `vat_number_shared` and feeds none until a person names the filing client, the others flagged "VAT group member (files under {client})"; a stopped feed returns the last accepted obligations with state `stopped`; a changed fingerprint stops the old feed and flags rows HMRC inserted under it `hmrc_identifier_changed`; `HMRC_ACTOR` is exported from `index.ts`; tests: sandbox rows with production active give empty facts; two clients sharing a VRN get no deadlines until one is chosen; a changed VAT number deletes nothing and starts no feed until confirmed.
  - Verify: `npm test -- tests/main/integrations/hmrc/facts.test.ts`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `feat/hmrc-sync`
  - Commit: `feat(integrations): register the HMRC deadline fact source`

- [ ] P8.60 Schedule the sync: one hourly look, after-filing checks, the start-up catch-up and staleness alarms
  - Why: C10.10; 07 §27.4 (the filing grace), §27.5, §26.7, §28 (HMRC is slow to show a filing), §29.8 (staleness alarms)
  - Files: `src/main/ipc/hmrc.ts`, `src/main/integrations/hmrc/sync/schedule.ts` (new, proposed name), `tests/main/integrations/hmrc/schedule.test.ts` (new, proposed name)
  - Depends on: OD-30, P8.101, P8.58, P8.60a, P8.41a, OD-66 (OD-64 lifts the Phase 2 gate)
  - Acceptance: the job `integrations.hmrcSync` is registered from `registerHmrcHandlers()` (`src/main/jobs.ts`; runs never overlap); it looks once an hour and takes the due clients; the first look after start waits 2 minutes plus 0–10 minutes from a stable hash of the device id (OD-66); *Refresh from HMRC* runs at most once every 5 minutes per client; through the filed listener a filed VAT row is checked again at 07:30 on the next working day and an Income Tax row 65 minutes later, then daily until HMRC shows it received; after the filing grace (VAT: end of the second working day after the local filing date, England and Wales bank holidays counted, from P8.41a's list; Income Tax: end of the next working day) `hmrc_still_open` is raised and checks continue daily for 5 more working days; at start, a last completed run over an hour old or interrupted makes the first look take everything due (OD-66); the first connection's history is four 366-day fulfilled windows per VAT client, lowest priority, at most 50 clients a day; staleness is measured in working days over time the app was open (§29.8 thresholds); tests: filed Friday 18:30 before an ordinary weekend raises nothing through Tuesday and an issue on Wednesday; before a bank-holiday Monday nothing through Wednesday and an issue on Thursday; a weekend with the PCs off raises no alarm.
  - Verify: `npm test -- tests/main/integrations/hmrc/schedule.test.ts`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `feat/hmrc-sync-schedule`
  - Commit: `feat(integrations): schedule the HMRC sync and its after-filing checks`

- [ ] P8.60a Tell listeners when a deadline is closed
  - Why: C10.10a; 07 §26.1 (compliance tells integrations through a second registry), §27.5 (after filing), §36.4
  - Files: `src/main/records/compliance/deadlines.ts`, `src/main/records/compliance/index.ts`, `tests/main/compliance/deadlines.test.ts`
  - Depends on: OD-30, P8.101, P8.40, P7.29 (OD-64 lifts the Phase 2 gate)
  - Acceptance: `registerDeadlineFiledListener()` is exported from compliance's `index.ts` and called from `afterDeadlineClosed()` whenever a row is closed, including through `recordApiSubmission()`; compliance never imports integrations; tests: marking a row filed, marking it not needed and a closing API submission each call a registered listener once with the closed row; no listener registered changes nothing.
  - Verify: `npm test -- tests/main/compliance/deadlines.test.ts`, `npm run typecheck`, `npm run lint`
  - Branch: `feat/hmrc-sync-schedule`
  - Commit: `feat(compliance): tell registered listeners when a deadline is closed`

- [ ] P8.61 Send the sync notifications and show the finish toast
  - Why: C10.11; 07 §30.6, §29.8, §27.4 (`hmrc.stillOpen`), §28 (crash after rotation, the 18-month grant expires)
  - Files: `src/main/integrations/hmrc/notices.ts`, `src/renderer/src/screens/hmrc/settings/useHmrcSettings.ts`, `tests/main/integrations/hmrc/notices.test.ts`
  - Depends on: OD-30, P8.101, P8.60, P8.26a (OD-64 lifts the Phase 2 gate)
  - Acceptance: `hmrc.reconnect` to partners and managers when the connection needs reconnecting and when the grant ends in 60, 30 or 7 days; `hmrc.syncFinished` to managers for each finished run, deduped on its finish time, info when nothing changed, warning with flags, danger when the run stopped or held changes; `hmrc.changesHeld` to partners when the breaker holds a run's or a client's changes; `hmrc.stale` to managers at the §29.8 thresholds; `hmrc.stillOpen` to the client's assignee when a row filed here is still open after the grace or is brought back from history; each alarm completes itself after the next good run; the settings hook shows a toast when progress ends; the tests cover each kind, its recipients and its dedupe.
  - Note: 07 lists no renderer test for the toast added to `useHmrcSettings.ts`.
  - Verify: `npm test -- tests/main/integrations/hmrc/notices.test.ts`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `feat/hmrc-sync-notices`
  - Commit: `feat(integrations): send the HMRC sync notifications`

- [ ] P8.62 Preview record updates from HMRC, and the identity confirmation
  - Why: C10.12; 07 §27.3, §27.1 (identity); OD-40, OD-49; DC-1, DC-4
  - Files: `src/main/integrations/hmrc/preview.ts` (new, proposed name), `tests/main/integrations/hmrc/preview.test.ts` (new, proposed name)
  - Depends on: OD-30, P8.101, P8.59, OD-40 (OD-64 lifts the Phase 2 gate)
  - Acceptance: from HMRC's periods, two or more ~3-month periods sharing one end-month residue suggest stagger 1, 2 or 3, ~1-month periods monthly, one ~12-month period annual (the VAT year end derived on the fly, never stored), irregular periods nothing; a blank stagger is offered to fill; a disagreement gives the plan problem `vat_stagger_conflict` with **Set VAT periods to stagger n**; the effective registration date suggests `clients.vat_registered_on` (if 0414) and a mismatch is a warning; the Flat Rate Scheme suggests `vat_scheme = 'flat_rate'` only when the scheme is blank or standard, otherwise it is flagged, with the first-year 1% discount reminder; obligations suggest `clients.mtd_vat = 1`, and with the VAT service off the plan problem offers **Add the VAT service**; the Income Tax status suggests the `mtd_income_tax` service on or off; nothing is written automatically: each change is previewed, applied by a person and audited; the identity confirmation shows the business name HMRC returns, never writes it to the record, and is previewed and audited; the tests cover each suggestion and that no preview writes.
  - Note: the `mtd_income_tax` suggestion reads `itsa_status` (migration 1224, P8.71), which this task does not depend on.
  - Verify: `npm test -- tests/main/integrations/hmrc/preview.test.ts`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `feat/hmrc-previews`
  - Commit: `feat(integrations): preview record updates from HMRC`

- [ ] P8.62a Declare and handle the preview, identity and shared-VRN channels
  - Why: C10.12a; 07 §33 (channels), §30.7; OD-36, OD-49
  - Files: `src/shared/contracts/hmrc.ts`, `src/main/ipc/hmrc.ts`, `tests/main/access-matrix.test.ts`
  - Depends on: OD-30, P8.101, P8.62 (OD-64 lifts the Phase 2 gate)
  - Acceptance: channels for the previews, the identity confirmation and the shared-VRN choice are declared in `hmrcChannels`, handled in `registerHmrcHandlers()` and classified in the access matrix; confirming an identity and choosing the filing client for a shared VRN are open to managers and partners only, enforced in main; inputs are checked with `src/main/ipc/input.ts`; none is open while read-only; `tests/contract.test.ts` passes unchanged and `tests/main/access-matrix.test.ts` passes.
  - Note: 07 does not name these channels; the task fixes the names in the `hmrc…` areas of §26.1 and records them.
  - Verify: `npm test -- tests/contract.test.ts tests/main/access-matrix.test.ts`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `feat/hmrc-previews`
  - Commit: `feat(integrations): add the HMRC preview and identity channels`

- [ ] P8.62b Test the preview, identity and shared-VRN handlers
  - Why: C10.12b; 07 §33 (the handler tests are the lettered task), §30.7
  - Files: `tests/main/integrations/hmrc/handlers.test.ts`
  - Depends on: OD-30, P8.101, P8.62a (OD-64 lifts the Phase 2 gate)
  - Acceptance: each new handler is tested for its roles (staff refused the identity confirmation and the shared-VRN choice), its input checks, its refusal while read-only, and that applying a preview writes and audits only the previewed change.
  - Verify: `npm test -- tests/main/integrations/hmrc/handlers.test.ts`, `npm run typecheck`, `npm run lint`
  - Branch: `feat/hmrc-previews`
  - Commit: `test(integrations): cover the HMRC preview and identity handlers`

- [ ] P8.62c Show HMRC's suggestions and the identity confirmation on the client file
  - Why: C10.12c; 07 §27.3, §27.1 (identity), §30.2; `CLAUDE.md` *State Separation*
  - Files: `src/renderer/src/screens/hmrc/client/SuggestionsView.tsx` (new, proposed name), `src/renderer/src/screens/hmrc/client/IdentityView.tsx` (new, proposed name), `tests/renderer/integrations/hmrc/suggestions.test.tsx` (new, proposed name)
  - Depends on: OD-30, P8.101, P8.62b (OD-64 lifts the Phase 2 gate)
  - Acceptance: visual-only presenters (no data fetching or state beyond props): the suggestions list each previewed change with its apply action, and the identity view shows the business name HMRC returns with the confirm action; the renderer test renders both from props.
  - Note: 07 lists no hook or container change to load and mount these presenters.
  - Verify: `npm test -- tests/renderer/integrations/hmrc/suggestions.test.tsx`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `feat/hmrc-previews`
  - Commit: `feat(integrations): show HMRC suggestions and the identity confirmation`

- [ ] P8.63 Add shadow mode, the sign-off and held changes
  - Why: C10.13; 07 §29.4, §27.1 (the circuit breaker), §29.11; OD-42
  - Files: `src/main/integrations/hmrc/sync/shadow.ts` (new, proposed name), `tests/main/integrations/hmrc/shadow.test.ts` (new, proposed name)
  - Depends on: OD-30, P8.101, P8.58, OD-42 (OD-64 lifts the Phase 2 gate)
  - Acceptance: with `hmrc.feedsDeadlines` at `off` every sync runs the planner with and without the HMRC facts and stores the difference (outcome `shadow`); every planned insert, close, supersede, remove, rekey and due-date move counts as a difference; a partner marks each difference *explained*; the sign-off is allowed, enforced in main, only when the shadow ledger shows at least 14 days and 10 runs for the clients concerned with every difference explained, and is recorded in the audit (who, when, the run ids); held changes are accepted or rejected by a partner with password re-entry, and managers see them read-only; tests: a sign-off before 14 days or 10 runs, or with one unexplained difference, is refused; an accepted held change applies and a rejected one does not.
  - Verify: `npm test -- tests/main/integrations/hmrc/shadow.test.ts`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `feat/hmrc-shadow`
  - Commit: `feat(integrations): add HMRC shadow mode, sign-off and held changes`

- [ ] P8.63a Add the feed setting and the pilot list
  - Why: C10.13a; 07 §27.1 (what the engine is given), §28 (sandbox and production mixed up, rules or parser version changes), §29.4, §29.11; OD-47
  - Files: `src/main/integrations/hmrc/settings.ts`, `src/main/integrations/hmrc/sync/facts.ts`, `tests/main/integrations/hmrc/feed-setting.test.ts` (new, proposed name)
  - Depends on: OD-30, P8.101, P8.59, P8.63, OD-47 (OD-64 lifts the Phase 2 gate)
  - Acceptance: `hmrc.feedsDeadlines` is `off`, `pilot` or `all`; the pilot list is `hmrc_relationships.feeds_deadlines`; moving from `off` to `pilot` or `all`, or adding clients to the pilot, needs a recorded sign-off; an environment switch, a different ARN, a parser change or a change to the HMRC rules returns the setting to `off`; the switch and the environment switch report the count of rows that would be frozen before they change; tests: each reset returns `off`; a move without a sign-off is refused; a bump in the rules leaves the setting `off`.
  - Verify: `npm test -- tests/main/integrations/hmrc/feed-setting.test.ts`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `feat/hmrc-shadow`
  - Commit: `feat(integrations): add the HMRC feed setting and pilot list`

- [ ] P8.63b Declare and handle the `hmrcSync.*` channels
  - Why: C10.13b; 07 §33 (channels), §30.1, §30.7, §29.4; OD-36, OD-37, OD-42
  - Files: `src/shared/contracts/hmrc.ts`, `src/main/ipc/hmrc.ts`, `tests/main/access-matrix.test.ts`
  - Depends on: OD-30, P8.101, P8.63a, P8.64 (OD-64 lifts the Phase 2 gate)
  - Acceptance: `hmrcSync.status`, `hmrcSync.syncNow`, `hmrcSync.refreshClient`, `hmrcSync.shadowDiff`, `hmrcSync.markExplained`, `hmrcSync.signOff`, `hmrcSync.setFeed`, `hmrcSync.setPilot`, `hmrcSync.held`, `hmrcSync.acceptHeld`, `hmrcSync.rejectHeld`, `hmrcSync.report` and `hmrcSync.coverage` are declared, handled and classified; roles enforced in main as §30.7: refreshing one client is open to staff for their own clients, syncing every client to managers and partners, marking a difference explained, the feed setting, the pilot list, the sign-off and accepting or rejecting held changes to partners with password re-entry, held changes read-only for managers; every write is refused while read-only; `tests/contract.test.ts` passes unchanged and `tests/main/access-matrix.test.ts` passes.
  - Verify: `npm test -- tests/contract.test.ts tests/main/access-matrix.test.ts`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `feat/hmrc-shadow`
  - Commit: `feat(integrations): add the HMRC sync channels`

- [ ] P8.63c Test the `hmrcSync.*` handlers
  - Why: C10.13c; 07 §33, §30.7
  - Files: `tests/main/integrations/hmrc/handlers.test.ts`
  - Depends on: OD-30, P8.101, P8.63b (OD-64 lifts the Phase 2 gate)
  - Acceptance: each `hmrcSync.*` handler is tested for its roles and re-auth (a manager refused `markExplained`, `signOff`, `setFeed`, `setPilot`, `acceptHeld` and `rejectHeld`; staff refused `refreshClient` for another person's client and `syncNow`), its input checks and its refusal while read-only; `refreshClient` returns the diff and refuses a second call within 5 minutes.
  - Verify: `npm test -- tests/main/integrations/hmrc/handlers.test.ts`, `npm run typecheck`, `npm run lint`
  - Branch: `feat/hmrc-shadow`
  - Commit: `test(integrations): cover the HMRC sync handlers`

- [ ] P8.63d Show shadow differences, the pilot and held changes in Settings → HMRC
  - Why: C10.13d; 07 §30.1 (Sync), §29.4; `CLAUDE.md` *State Separation*
  - Files: `src/renderer/src/screens/hmrc/settings/useHmrcShadow.ts` (new, proposed name), `src/renderer/src/screens/hmrc/settings/ShadowView.tsx` (new, proposed name), `tests/renderer/integrations/hmrc/shadow.test.tsx` (new, proposed name)
  - Depends on: OD-30, P8.101, P8.63c (OD-64 lifts the Phase 2 gate)
  - Acceptance: the hook reads and writes through the `hmrcSync.*` channels; the presenter, visual-only, shows **What HMRC would change** client by client with *explained* per difference, **HMRC may update deadlines** (`off`, `pilot` with **Pilot clients**, `all`) enabled only after the sign-off, and **Held changes** with accept and reject for partners and read-only for managers; the renderer test covers the partner and manager views.
  - Note: 07 does not list the container change that mounts `ShadowView` in Settings → HMRC.
  - Verify: `npm test -- tests/renderer/integrations/hmrc/shadow.test.tsx`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `feat/hmrc-shadow`
  - Commit: `feat(integrations): show HMRC shadow differences and held changes`

- [ ] P8.64 Add the reconciliation report and coverage
  - Why: C10.14; 07 §29.5, §29.7, §29.8 (the status line); DC-5, DC-6; GAP-20
  - Files: `src/main/integrations/hmrc/sync/report.ts` (new, proposed name), `tests/main/integrations/hmrc/report.test.ts` (new, proposed name)
  - Depends on: OD-30, P8.101, P8.58, P7.20 (OD-64 lifts the Phase 2 gate)
  - Acceptance: per run, the counts (added, closed as received, moved, reversioned, superseded, removed, flagged, held) and the per-client diffs; the invariant over every fed client: every accepted, current production VAT obligation ending on or after the history start has exactly one `vat_return` deadline in its slot whose status agrees (open with open and not historic; fulfilled with filed and a filed date), except a local filed row inside the filing grace, an open data issue or a plan problem explaining it, and an HMRC-open obligation whose slot row is historic is a violation; the pass: 0 violations, run totals equal to the sum of the client rows, clients done plus still due equal to clients due; coverage from `deadlineCoverage(db, now)` with each latest and next labelled HMRC, rule, import or manual, or a stated reason, and for every fed VAT client latest and next HMRC-confirmed or the next "projected beyond HMRC's latest period"; the status line in the form "Synced 312 of 318 clients at 07:42; 14 added, 9 closed as received, 2 moved, 3 need a look"; the tests cover a passing run, each violation and a client with no stated reason.
  - Verify: `npm test -- tests/main/integrations/hmrc/report.test.ts`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `feat/hmrc-report`
  - Commit: `feat(integrations): add the HMRC reconciliation report and coverage`

- [ ] P8.64a Show the report and the coverage tile in Settings → HMRC
  - Why: C10.14a; 07 §30.1 (Sync, Coverage), §29.7, §29.8; `CLAUDE.md` *State Separation*
  - Files: `src/renderer/src/screens/hmrc/settings/useHmrcReport.ts` (new, proposed name), `src/renderer/src/screens/hmrc/settings/ReportView.tsx` (new, proposed name), `tests/renderer/integrations/hmrc/report.test.tsx` (new, proposed name)
  - Depends on: OD-30, P8.101, P8.63c (OD-64 lifts the Phase 2 gate)
  - Acceptance: the hook reads `hmrcSync.report` and `hmrcSync.coverage`; the presenter, visual-only, shows the status line, the run counts and the coverage tile with a link to the clients missing a latest or next period; every HMRC-sourced value carries "as at {time}"; the renderer test covers a run with flags and a client without coverage.
  - Note: 07 does not list the container change that mounts `ReportView` in Settings → HMRC.
  - Verify: `npm test -- tests/renderer/integrations/hmrc/report.test.tsx`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `feat/hmrc-report`
  - Commit: `feat(integrations): show the HMRC report and coverage tile`

- [ ] P8.64b Add 07 §29.3's data readiness counts to the health check
  - Why: 07 §29.3 (a recorded pass before `hmrc.feedsDeadlines` leaves `off`); the build order's review (pass 26): no task counted them, and once P1.20 has wrapped the key a copy of the database opens only through the unlock window, so the counts must come from the app
  - Files: `src/main/records/compliance/health.ts`, `tests/main/compliance/health.test.ts`, `src/shared/contracts/compliance.ts`
  - Depends on: OD-30, P8.101, P7.18a; P8.23 if OD-35 (a) (OD-64 lifts the Phase 2 gate)
  - Acceptance: `deadlineHealth()` also returns, over live clients and as counts only: the VAT service with no valid VRN (`checkVatNumber`, `src/shared/domain/references.ts`), VRNs on more than one live client, `mtd_income_tax` with no NINO, VAT clients with no `vat_registered_on` (if OD-35 (a)), and `mtd_income_tax` with no postcode; the health check panel lists them as *Before HMRC feeds deadlines*; it writes nothing; tests: a seeded database gives each count, and the database is unchanged afterwards.
  - Verify: `npm test -- tests/main/compliance/health.test.ts tests/contract.test.ts`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `feat/hmrc-readiness`
  - Commit: `feat(compliance): count the HMRC data readiness checks`
  - Note: if the panel (P7.18b) names each count rather than listing what the channel returns, its view is a fourth file; split it into a lettered task.

- [ ] P8.65 Replay recorded sandbox fixtures through the sync: the scenario matrix
  - Why: C10.15; 07 §29.9 (scenario matrix and synthetic cases)
  - Files: `tests/fixtures/hmrc/*.json` (new, proposed names), `tests/main/integrations/hmrc/matrix.test.ts` (new, proposed name)
  - Depends on: OD-30, P8.101, P8.59 (OD-64 lifts the Phase 2 gate)
  - Acceptance: fixtures recorded once from the sandbox for each VAT obligations scenario and replayed into a migrated test database with the clock inside the sandbox's 2017–2019 data, half the cases giving the record the opposite cadence, every count taken from the recorded fixture; the expected outcomes of the §29.9 table (default, `QUARTERLY_NONE_MET`, `QUARTERLY_ONE_MET` … `FOUR_MET`, `QUARTERLY_OBS_nn_OPEN`, `MONTHLY_*_MET` with `vat_stagger_conflict`, `MONTHLY_OBS_nn_OPEN`, `*_OBS_*_FULFILLED`, `MULTIPLE_OPEN_*`, `OBS_SPANS_MULTIPLE_YEARS`, `INSOLVENT_TRADER`, `NOT_FOUND`); the synthetic cases (401 with a successful and a failed probe; 403 under one connection and 200 under another; 429; 503; `9999`; `0000`; a fulfilled obligation straddling `from`; 30 of 40 empty lists held; a historic gap row with HMRC open; a manual row in a slot with a different end; a VRN on two clients; the feed switched off after a sync); every scenario runs twice and the second run is *unchanged*. No real client data or research-bundle identifiers in the fixtures.
  - Note: the fixtures are many files, over the three-code-file limit; recording them needs sandbox access that no dependency provides; the matrix runs through the sync service (P8.58), the breaker and the feed setting (P8.63a), which this task does not depend on.
  - Verify: `npm test -- tests/main/integrations/hmrc/matrix.test.ts`, `npm run typecheck`, `npm run lint`
  - Branch: `test/hmrc-sync-verification`
  - Commit: `test(integrations): replay the HMRC sandbox scenario matrix`

- [ ] P8.65a Inject every failure of §28
  - Why: C10.15a; 07 §28 (every row), §29.9 (fault injection)
  - Files: `tests/main/integrations/hmrc/faults.test.ts` (new, proposed name)
  - Depends on: OD-30, P8.101, P8.65 (OD-64 lifts the Phase 2 gate)
  - Acceptance: each row of the §28 table has its test, as written in its *Test* column, with a fake HTTP layer and an injected clock; deadlines are unchanged wherever the row says so; the file runs in CI with no network.
  - Note: several §28 rows exercise code from tasks not among the dependencies (the VAT submission, P8.41; the loopback, P8.3; the OD-46 rows of P7.x beyond P7.23 and P7.29; held changes, P8.63), and the refresh race is also tested in P8.6.
  - Verify: `npm test -- tests/main/integrations/hmrc/faults.test.ts`, `npm run typecheck`, `npm run lint`
  - Branch: `test/hmrc-sync-verification`
  - Commit: `test(integrations): inject every HMRC sync failure`

- [ ] P8.65b Prove a second run changes nothing, check the invariant and scan for leaks
  - Why: C10.15b; 07 §29.6, §29.5 (the invariant), §29.9 (no leaks)
  - Files: `tests/main/integrations/hmrc/verify.test.ts` (new, proposed name)
  - Depends on: OD-30, P8.101, P8.65 (OD-64 lifts the Phase 2 gate)
  - Acceptance: a second sync on identical responses, then *Recheck all clients*, leaves every client *unchanged* (same content hash), 0 deadline writes, 0 new regenerate audit rows and the same checksum, the SHA-256 of `id|kind|period_end|period_start|source|due_date|status|historic|basis|rule|done_on|not_needed_reason|assignee_id` in id order; the invariant query finds 0 violations; a scan of every row HMRC code wrote (audit entries by `HMRC_ACTOR` or with an `hmrc*` action, the API log, `hmrc.*` notifications, data issues with the prefix `hmrc:`) and the app log finds no VRN or NINO, and a scan of the whole database export and every log finds no token, secret or known sandbox period key.
  - Note: the invariant comes from P8.64 and the notifications from P8.61, neither of which this task depends on.
  - Verify: `npm test -- tests/main/integrations/hmrc/verify.test.ts`, `npm run typecheck`, `npm run lint`
  - Branch: `test/hmrc-sync-verification`
  - Commit: `test(integrations): prove HMRC sync idempotency and scan for leaks`

- [ ] P8.66 Add risk reasons from HMRC
  - Why: C10.16; 07 §27.2 (1215, 1217: risk reasons), §30.5 (Risk)
  - Files: `src/main/integrations/hmrc/risk.ts` (new, proposed name), `src/main/app/cross-domain.ts`, `tests/main/integrations/hmrc/risk.test.ts` (new, proposed name)
  - Depends on: OD-30, P8.101, P8.43 (OD-64 lifts the Phase 2 gate)
  - Acceptance: the Risk screen gains HMRC reasons for penalty points at or near the threshold, late-payment penalties accruing, overdue liabilities and authorisation lost, registered with the analytics registry the Risk screen reads (`registerRiskReasonSource()` from `src/main/records/analytics/index.ts`, read at `src/main/records/analytics/risk.ts:290`), from `src/main/app/cross-domain.ts` like the Companies House and authorisations sources (`:106-107`); each reason has points, a label and where to deal with it; the test covers each reason and a client with none.
  - Verify: `npm test -- tests/main/integrations/hmrc/risk.test.ts`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `feat/hmrc-risk`
  - Commit: `feat(integrations): add risk reasons from HMRC`
  - Note: 07 lists `src/main/ipc/hmrc.ts`; the Risk screen reads the analytics registry, which `cross-domain.ts` fills, not the integrations one.

### 8E. MTD Income Tax, read-only (C11)

- [ ] P8.71 Add the `itsa_status` table (integrations migration 1224)
  - Why: C11.1; 07 §27.2 (1224), §25.1 (Self Assessment Individual Details 2.0, R2), §27.3 (Income Tax status per year)
  - Files: `src/main/db/migrations/1200_integrations/1224_itsa_status.ts` (new, proposed name), `src/main/db/migrations/1200_integrations/index.ts`, `src/main/db/schema.generated.ts` (regenerated)
  - Depends on: OD-30, P8.101, P8.53a (OD-64 lifts the Phase 2 gate)
  - Acceptance: a STRICT table with `environment` CHECK (`sandbox`, `production`) holding the status per client and tax year (MTD Mandated, MTD Voluntary, Annual, MTD Exempt, Digitally Exempt, Dormant, No Status), HMRC's reason, submitted on and qualifying income; next year's row only when HMRC has set it; any reference to `deadlines` is ON DELETE SET NULL only; migrate and schema tests pass; the generated types carry the row. One unit with P8.71a: built on one branch and ticked together after `npm test` passes. `client_id` → `clients` ON DELETE CASCADE (§26.6: HMRC data is deleted with the client), indexed.
  - Verify: `npm test -- tests/main/migrate.test.ts tests/main/schema.test.ts`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `feat/hmrc-itsa-schema`
  - Commit: `feat(integrations): add the itsa_status table`

- [ ] P8.71a Describe `itsa_status` in the data dictionary
  - Why: C11.1a; 07 §27.2 (the migration pair), §33; `tests/main/import/explorer.test.ts:14-19`
  - Files: `src/shared/contracts/import-dictionary.ts`; `docs/05_Schema.md` §6 — the document edit is not a code file
  - Depends on: P8.71
  - Acceptance: a `TableSpec` for `itsa_status` under the integrations domain; `tests/main/import/explorer.test.ts` passes. One unit with P8.71: built on one branch and ticked together after `npm test` passes. `05_Schema.md` describes the table in the per-table form; `tests/main/import/explorer.test.ts`, `tests/main/migrate.test.ts` and `tests/main/schema.test.ts` pass.
  - Verify: `npm test`, `npm run typecheck`, `npm run lint`
  - Branch: `feat/hmrc-itsa-schema`
  - Commit: `feat(integrations): describe itsa_status in the data dictionary`

- [ ] P8.72 Add the `itsa_businesses` table (integrations migration 1225)
  - Why: C11.2; 07 §27.2 (1225), §25.1 (Business Details 2.0 reads)
  - Files: `src/main/db/migrations/1200_integrations/1225_itsa_businesses.ts` (new, proposed name), `src/main/db/migrations/1200_integrations/index.ts`, `src/main/db/schema.generated.ts` (regenerated)
  - Depends on: OD-30, P8.101, P8.71a (OD-64 lifts the Phase 2 gate)
  - Acceptance: a STRICT table with `environment` CHECK (`sandbox`, `production`) holding `businessId`, type, trading name, start and end, quarterly period type and latency per client; migrate and schema tests pass; the generated types carry the row. One unit with P8.72a: built on one branch and ticked together after `npm test` passes. `client_id` → `clients` ON DELETE CASCADE (§26.6: HMRC data is deleted with the client), indexed.
  - Verify: `npm test -- tests/main/migrate.test.ts tests/main/schema.test.ts`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `feat/hmrc-itsa-schema`
  - Commit: `feat(integrations): add the itsa_businesses table`

- [ ] P8.72a Describe `itsa_businesses` in the data dictionary
  - Why: C11.2a; 07 §27.2, §33; `tests/main/import/explorer.test.ts:14-19`
  - Files: `src/shared/contracts/import-dictionary.ts`; `docs/05_Schema.md` §6 — the document edit is not a code file
  - Depends on: P8.72
  - Acceptance: a `TableSpec` for `itsa_businesses` under the integrations domain; `tests/main/import/explorer.test.ts` passes. One unit with P8.72: built on one branch and ticked together after `npm test` passes. `05_Schema.md` describes the table in the per-table form; `tests/main/import/explorer.test.ts`, `tests/main/migrate.test.ts` and `tests/main/schema.test.ts` pass.
  - Verify: `npm test`, `npm run typecheck`, `npm run lint`
  - Branch: `feat/hmrc-itsa-schema`
  - Commit: `feat(integrations): describe itsa_businesses in the data dictionary`

- [ ] P8.73 Add the `itsa_obligations` table (integrations migration 1226)
  - Why: C11.3; 07 §27.2 (1226), §25.1 (Obligations 3.0), §25.2 (MTD Income Tax quarterly updates and tax return)
  - Files: `src/main/db/migrations/1200_integrations/1226_itsa_obligations.ts` (new, proposed name), `src/main/db/migrations/1200_integrations/index.ts`, `src/main/db/schema.generated.ts` (regenerated)
  - Depends on: OD-30, P8.101, P8.72a (OD-64 lifts the Phase 2 gate)
  - Acceptance: a STRICT table with `environment` CHECK (`sandbox`, `production`) holding quarterly (per business) and tax return obligations: tax year, start, end, due, open or fulfilled, received; migrate and schema tests pass; the generated types carry the row. One unit with P8.73a: built on one branch and ticked together after `npm test` passes. `client_id` → `clients` ON DELETE CASCADE (§26.6: HMRC data is deleted with the client), indexed.
  - Verify: `npm test -- tests/main/migrate.test.ts tests/main/schema.test.ts`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `feat/hmrc-itsa-schema`
  - Commit: `feat(integrations): add the itsa_obligations table`

- [ ] P8.73a Describe `itsa_obligations` in the data dictionary
  - Why: C11.3a; 07 §27.2, §33; `tests/main/import/explorer.test.ts:14-19`
  - Files: `src/shared/contracts/import-dictionary.ts`; `docs/05_Schema.md` §6 — the document edit is not a code file
  - Depends on: P8.73
  - Acceptance: a `TableSpec` for `itsa_obligations` under the integrations domain; `tests/main/import/explorer.test.ts` passes. One unit with P8.73: built on one branch and ticked together after `npm test` passes. `05_Schema.md` describes the table in the per-table form; `tests/main/import/explorer.test.ts`, `tests/main/migrate.test.ts` and `tests/main/schema.test.ts` pass.
  - Verify: `npm test`, `npm run typecheck`, `npm run lint`
  - Branch: `feat/hmrc-itsa-schema`
  - Commit: `feat(integrations): describe itsa_obligations in the data dictionary`

- [ ] P8.74 Add the `itsa_calculations` table (integrations migration 1227)
  - Why: C11.4; 07 §27.2 (1227), §25.1 (Individual Calculations 8.0, main agent only)
  - Files: `src/main/db/migrations/1200_integrations/1227_itsa_calculations.ts` (new, proposed name), `src/main/db/migrations/1200_integrations/index.ts`, `src/main/db/schema.generated.ts` (regenerated)
  - Depends on: OD-30, P8.101, P8.73a (OD-64 lifts the Phase 2 gate)
  - Acceptance: a STRICT table with `environment` CHECK (`sandbox`, `production`) holding calculation id, type, tax year, triggered by and the retrieved summary; written for main agents only; migrate and schema tests pass; the generated types carry the row. One unit with P8.74a: built on one branch and ticked together after `npm test` passes. `client_id` → `clients` ON DELETE CASCADE (§26.6: HMRC data is deleted with the client), indexed.
  - Verify: `npm test -- tests/main/migrate.test.ts tests/main/schema.test.ts`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `feat/hmrc-itsa-schema`
  - Commit: `feat(integrations): add the itsa_calculations table`

- [ ] P8.74a Describe `itsa_calculations` in the data dictionary
  - Why: C11.4a; 07 §27.2, §33; `tests/main/import/explorer.test.ts:14-19`
  - Files: `src/shared/contracts/import-dictionary.ts`; `docs/05_Schema.md` §6 — the document edit is not a code file
  - Depends on: P8.74
  - Acceptance: a `TableSpec` for `itsa_calculations` under the integrations domain; `tests/main/import/explorer.test.ts` passes. One unit with P8.74: built on one branch and ticked together after `npm test` passes. `05_Schema.md` describes the table in the per-table form; `tests/main/import/explorer.test.ts`, `tests/main/migrate.test.ts` and `tests/main/schema.test.ts` pass.
  - Verify: `npm test`, `npm run typecheck`, `npm run lint`
  - Branch: `feat/hmrc-itsa-schema`
  - Commit: `feat(integrations): describe itsa_calculations in the data dictionary`

- [ ] P8.75 Add the `sa_account_snapshots` table (integrations migration 1228)
  - Why: C11.5; 07 §27.2 (1228), §25.1 (Self Assessment Accounts 4.0 reads, main agent only)
  - Files: `src/main/db/migrations/1200_integrations/1228_sa_account_snapshots.ts` (new, proposed name), `src/main/db/migrations/1200_integrations/index.ts`, `src/main/db/schema.generated.ts` (regenerated)
  - Depends on: OD-30, P8.101, P8.74a (OD-64 lifts the Phase 2 gate)
  - Acceptance: a STRICT table with `environment` CHECK (`sandbox`, `production`) holding the balance and transactions, payments and allocations (summary plus details); written for main agents only; migrate and schema tests pass; the generated types carry the row. One unit with P8.75a: built on one branch and ticked together after `npm test` passes. `client_id` → `clients` ON DELETE CASCADE (§26.6: HMRC data is deleted with the client), indexed.
  - Verify: `npm test -- tests/main/migrate.test.ts tests/main/schema.test.ts`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `feat/hmrc-itsa-schema`
  - Commit: `feat(integrations): add the sa_account_snapshots table`

- [ ] P8.75a Describe `sa_account_snapshots` in the data dictionary
  - Why: C11.5a; 07 §27.2, §33; `tests/main/import/explorer.test.ts:14-19`
  - Files: `src/shared/contracts/import-dictionary.ts`; `docs/05_Schema.md` §6 — the document edit is not a code file
  - Depends on: P8.75
  - Acceptance: a `TableSpec` for `sa_account_snapshots` under the integrations domain; `tests/main/import/explorer.test.ts` passes. One unit with P8.75: built on one branch and ticked together after `npm test` passes. `05_Schema.md` describes the table in the per-table form; `tests/main/import/explorer.test.ts`, `tests/main/migrate.test.ts` and `tests/main/schema.test.ts` pass.
  - Verify: `npm test`, `npm run typecheck`, `npm run lint`
  - Branch: `feat/hmrc-itsa-schema`
  - Commit: `feat(integrations): describe sa_account_snapshots in the data dictionary`

- [ ] P8.76 Add the `sa_penalties` table (integrations migration 1229)
  - Why: C11.6; 07 §27.2 (1229), §25.1 (Self Assessment Accounts: Income Tax penalties)
  - Files: `src/main/db/migrations/1200_integrations/1229_sa_penalties.ts` (new, proposed name), `src/main/db/migrations/1200_integrations/index.ts`, `src/main/db/schema.generated.ts` (regenerated)
  - Depends on: OD-30, P8.101, P8.75a (OD-64 lifts the Phase 2 gate)
  - Acceptance: a STRICT table with `environment` CHECK (`sandbox`, `production`) holding Income Tax penalty points and late-payment penalties; written for main agents only; migrate and schema tests pass; the generated types carry the row. One unit with P8.76a: built on one branch and ticked together after `npm test` passes. `client_id` → `clients` ON DELETE CASCADE (§26.6: HMRC data is deleted with the client), indexed.
  - Verify: `npm test -- tests/main/migrate.test.ts tests/main/schema.test.ts`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `feat/hmrc-itsa-schema`
  - Commit: `feat(integrations): add the sa_penalties table`

- [ ] P8.76a Describe `sa_penalties` in the data dictionary
  - Why: C11.6a; 07 §27.2, §33; `tests/main/import/explorer.test.ts:14-19`
  - Files: `src/shared/contracts/import-dictionary.ts`; `docs/05_Schema.md` §6 — the document edit is not a code file
  - Depends on: P8.76
  - Acceptance: a `TableSpec` for `sa_penalties` under the integrations domain; `tests/main/import/explorer.test.ts` passes. One unit with P8.76: built on one branch and ticked together after `npm test` passes. `05_Schema.md` describes the table in the per-table form; `tests/main/import/explorer.test.ts`, `tests/main/migrate.test.ts` and `tests/main/schema.test.ts` pass.
  - Verify: `npm test`, `npm run typecheck`, `npm run lint`
  - Branch: `feat/hmrc-itsa-schema`
  - Commit: `feat(integrations): describe sa_penalties in the data dictionary`

- [ ] P8.77 Write the Individual Details and Business Details clients
  - Why: C11.7; 07 §25.1 (Self Assessment Individual Details 2.0, Business Details 2.0 reads; R2)
  - Files: `src/main/integrations/hmrc/apis/itsa/individual-details.ts` (new), `src/main/integrations/hmrc/apis/itsa/business-details.ts` (new), `tests/main/integrations/hmrc/itsa-details.test.ts` (new, proposed name)
  - Depends on: OD-30, P8.101, P8.11 (OD-64 lifts the Phase 2 gate)
  - Acceptance: hand-written clients through `HmrcClient`, versions pinned (Individual Details 2.0, Business Details 2.0, reads only); Individual Details reads this year and, with `futureYears=true`, next year when HMRC has set it; `CLIENT_NOT_MTD_ENROLLED` comes back as a typed result; Business Details returns each business's `businessId`, trading name, start and end, quarterly reporting type, latency and cash or accruals; the NINO is used only in the request path; tests replay fixtures with no network; R2 is used in production only after SDST confirms access (§25.1, OD-31).
  - Verify: `npm test -- tests/main/integrations/hmrc/itsa-details.test.ts`, `npm run typecheck`, `npm run lint`
  - Branch: `feat/hmrc-itsa-apis`
  - Commit: `feat(integrations): add the HMRC Income Tax status and business clients`

- [ ] P8.78 Write the Obligations and Calculations clients
  - Why: C11.8; 07 §25.1 (Obligations 3.0, Individual Calculations 8.0, R2)
  - Files: `src/main/integrations/hmrc/apis/itsa/obligations.ts` (new), `src/main/integrations/hmrc/apis/itsa/calculations.ts` (new), `tests/main/integrations/hmrc/itsa-obligations.test.ts` (new, proposed name)
  - Depends on: OD-30, P8.101, P8.11 (OD-64 lifts the Phase 2 gate)
  - Acceptance: Obligations pinned to 3.0 returns the year's quarterly updates per business and the tax return obligation with HMRC's due and received dates, ranges at most 366 days, and 404 `NO_OBLIGATIONS_FOUND` as a typed result; Calculations pinned to 8.0 (read and in-year), never 9.0; tests replay fixtures with no network.
  - Verify: `npm test -- tests/main/integrations/hmrc/itsa-obligations.test.ts`, `npm run typecheck`, `npm run lint`
  - Branch: `feat/hmrc-itsa-apis`
  - Commit: `feat(integrations): add the HMRC Income Tax obligations and calculations clients`

- [ ] P8.79 Write the SA Accounts and BISS clients
  - Why: C11.9; 07 §25.1 (Self Assessment Accounts 4.0 reads, Business Income Source Summary 3.0; R2)
  - Files: `src/main/integrations/hmrc/apis/itsa/sa-accounts.ts` (new), `src/main/integrations/hmrc/apis/itsa/biss.ts` (new), `tests/main/integrations/hmrc/itsa-accounts.test.ts` (new, proposed name)
  - Depends on: OD-30, P8.101, P8.11 (OD-64 lifts the Phase 2 gate)
  - Acceptance: SA Accounts pinned to 4.0 (reads) returns the balance (overdue, payable now, pending with due dates), payments and allocations, charge history, Income Tax penalties and coding-out status; BISS pinned to 3.0 returns year-to-date profit or loss per business; tests replay fixtures with no network.
  - Verify: `npm test -- tests/main/integrations/hmrc/itsa-accounts.test.ts`, `npm run typecheck`, `npm run lint`
  - Branch: `feat/hmrc-itsa-apis`
  - Commit: `feat(integrations): add the HMRC Self Assessment account and BISS clients`

- [ ] P8.80 Plan `mtd_update` per quarter slot and the MTD tax return from HMRC
  - Why: C11.10; 07 §27.3 (Income Tax quarterly obligations, tax return obligation), §27.4 (Income Tax rows); OD-45
  - Files: `src/shared/domain/deadlines.ts`, `src/shared/domain/deadline-plan.ts`, `tests/shared/compliance/deadlines.test.ts`
  - Depends on: OD-30, P8.101, P8.55, OD-45 (OD-64 lifts the Phase 2 gate)
  - Acceptance: one `mtd_update` row per quarter slot combining the client's businesses: start = the earliest start, end = the latest end, due = the earliest open due; the slot is fulfilled only when every business in it is, with `done_on` = the latest received date; basis "MTD quarterly update for 6 Apr 2026 to 5 Jul 2026 (2026-27): due 7 Aug 2026 (HMRC's record, 2 businesses, 1 received)"; `mtdUpdateDue()` is never given a calendar-quarter end; projections stay on the standard quarters; the tax return obligation gives `self_assessment` with period end 5 April keyed by tax year, rule `sa.hmrc`, same key as `sa.31jan`, only for years with status MTD Mandated or MTD Voluntary; a supporting agent's SA row says "filed by the client's main agent"; `mtd_income_tax` on but not signed up keeps the projection with a plan problem; every business reporting annually suppresses projections; pure, tested without a network.
  - Verify: `npm test -- tests/shared/compliance`, `npm run typecheck`, `npm run lint`
  - Branch: `feat/hmrc-itsa-sync`
  - Commit: `feat(compliance): plan Income Tax quarterly updates and the tax return from HMRC`

- [ ] P8.81 Sync Income Tax, gated by agent type
  - Why: C11.11; 07 §27.1, §27.3 (agent type, Income Tax status), §27.4 (Income Tax rows; filing grace), §27.5 (Income Tax calls)
  - Files: `src/main/integrations/hmrc/sync/store.ts`, `src/main/integrations/hmrc/sync/service.ts`, `tests/main/integrations/hmrc/itsa-sync.test.ts` (new)
  - Depends on: OD-30, P8.101, P8.76a, P8.80 (OD-64 lifts the Phase 2 gate)
  - Acceptance: the sync stores Income Tax status, businesses, obligations, calculations, SA account and penalties in the tables of P8.71–P8.76; a supporting agent's obligations and status are fed and Calculations and SA Accounts are never called; `CLIENT_NOT_MTD_ENROLLED` gives state `not_enrolled`; 404 `NO_OBLIGATIONS_FOUND` gives feed `no_obligations` for the year; schedule as §27.5 (status weekly and daily from 6 to 30 April; businesses weekly; this year's quarterly obligations daily; the tax return obligation weekly and daily through January); the filing grace for Income Tax is the end of the next working day; a second run changes nothing; tests run with fixtures and no network.
  - Verify: `npm test -- tests/main/integrations/hmrc/itsa-sync.test.ts`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `feat/hmrc-itsa-sync`
  - Commit: `feat(integrations): sync MTD Income Tax from HMRC`

- [ ] P8.82 Declare, handle and classify the `hmrcItsa.*` channels
  - Why: C11.12; 07 §26.1 (contract), §30.7, §33 "Channels"
  - Files: `src/shared/contracts/hmrc.ts`, `src/main/ipc/hmrc.ts`, `tests/main/access-matrix.test.ts` (created by P1.42)
  - Depends on: OD-30, P8.101, P8.81 (OD-64 lifts the Phase 2 gate)
  - Acceptance: read channels in the `hmrcItsa.*` area for the Income Tax section, names with one dot; inputs checked with `src/main/ipc/input.ts`; staff see their own clients' HMRC data, managers and partners all (§30.7); each channel classified in the access matrix; no result carries a NINO or token; `tests/contract.test.ts` passes unchanged.
  - Verify: `npm test -- tests/contract.test.ts tests/main/access-matrix.test.ts`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `feat/hmrc-itsa-screen`
  - Commit: `feat(integrations): add the HMRC Income Tax channels`

- [ ] P8.82a Test the `hmrcItsa.*` handlers
  - Why: C11.12a; 07 §30.7, §33 "Channels"
  - Files: `tests/main/integrations/hmrc/handlers.test.ts`
  - Depends on: P8.82
  - Acceptance: tests prove staff are refused another person's client and that main-agent-only data (estimate, account) is absent for a supporting agent.
  - Verify: `npm test -- tests/main/integrations/hmrc/handlers.test.ts`, `npm run typecheck`, `npm run lint`
  - Branch: `feat/hmrc-itsa-screen`
  - Commit: `test(integrations): cover the HMRC Income Tax handlers`

- [ ] P8.83 Show the Income Tax section on the HMRC tab
  - Why: C11.13; 07 §30.2 (Income Tax, R2)
  - Files: `src/renderer/src/screens/hmrc/itsa/useIncomeTax.ts` (new), `src/renderer/src/screens/hmrc/itsa/IncomeTaxView.tsx` (new), `tests/renderer/integrations/hmrc/itsa.test.tsx` (new)
  - Depends on: OD-30, P8.101, P8.82a (OD-64 lifts the Phase 2 gate)
  - Acceptance: the section shows the status for this year and, when HMRC has set it, next year; the businesses; the quarterly updates and tax return obligation; the in-year estimate with the disclaimer (main agent); the account balance, payments on account and penalties (main agent); a *Supporting agent* chip where it applies; "Reporting annually until {date}", never the word *latent*; the hook holds the fetching and the view is visual-only; tests render a main and a supporting agent.
  - Note: no task in 07 mounts `IncomeTaxView` in `ClientHmrcTab.tsx` (P8.28); a fourth file would be needed here, so a lettered task should carry it.
  - Verify: `npm test -- tests/renderer/integrations/hmrc/itsa.test.tsx`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `feat/hmrc-itsa-screen`
  - Commit: `feat(integrations): show MTD Income Tax on the client's HMRC tab`

### 8F. Production readiness (C13)

- [ ] P8.91 Set up the production application, named after the organisation and subscribed only to the APIs in use
  - Why: C13.1; 07 §25.3 ("One production application per vendor, named after the organisation"), §32 A2 and A5, §34 Stage 6; OD-31
  - Files: none (owner action)
  - Depends on: A2, A5, OD-31
  - Acceptance: one production application exists on the Developer Hub, named after the organisation (not "Aeterna-CRM", and without "HMRC", A5); it is subscribed only to the APIs release 1 uses (OD-31: Agent Authorisation, VAT (MTD), Check a UK VAT number, Initiate payment subject to A4 (e), Hello World), with none of the sandbox-only subscriptions A2 removes; no client ID, secret or other identifier is written into the repository, a document or a chat.
  - Verify: a dated line in the owner-actions record of this plan saying the production application was created and which APIs it is subscribed to, with no identifiers or credentials
  - Branch: none (owner action)
  - Commit: none (owner action)
  - Note: 07 §34 puts C13.1 in Stage 6, whose entry is "HMRC production credentials", but the credentials need this application (and C13.7's approval) first.

- [ ] P8.92 Publish the privacy policy and terms, name the responsible individual, and update the legal drafts for HMRC data
  - Why: C13.2; 07 §25.3 ("a privacy policy and terms URLs"), §32 A6 and A7, §34 Stage 6
  - Files: none (owner action) for the publication, the responsible individual and the registration evidence; `docs/legal/PRIVACY-NOTICE.md`, `docs/legal/EULA.md` — documentation only
  - Depends on: A6, A7, P8.101
  - Acceptance: a product-specific privacy policy and terms are published on bitopi.co.uk (A6); the responsible individual is named and the registration evidence is ready (A7, KB §B18); the `docs/legal/` drafts say what HMRC data the product holds, and that it is sealed at rest, never sent to the renderer, exported with the client's record and deleted with the client except filed-return receipts (§26.6).
  - Verify: `git diff --name-only` lists only files under `docs/legal/`; a dated line in the owner-actions record naming the published URLs and that the responsible individual is named (no personal details)
  - Branch: `docs/hmrc-production-readiness`
  - Commit: `docs(legal): describe HMRC data in the privacy notice and terms`

- [ ] P8.93 Write the terms-of-use evidence pack in `docs/HMRC.md`
  - Why: C13.3; 07 §25.3 (error handling to the specification, encryption at rest, role-based access, export and delete, "You should not store customers' HMRC sign-in details"), §26.6, §31 item 4; OD-34
  - Files: `docs/HMRC.md` — documentation only
  - Depends on: P8.105, OD-34
  - Acceptance: the pack in `docs/HMRC.md` covers error handling to the specification (one mapper from every documented code to a plain sentence and an action), encryption (tokens and the client secret sealed in `*_enc` columns or settings keys inside SQLCipher), roles (§30.7, enforced in main), export and delete (§26.6), the accessibility statement, and the honest sign-in answer of §31 item 4: sign-ins are held only where a client has given written permission, kept separately and never used by the software, and the HMRC module never reads the vault (boundary test P8.19).
  - Verify: `git diff --name-only` lists only `docs/HMRC.md`
  - Branch: `docs/hmrc-evidence-pack`
  - Commit: `docs(hmrc): add the terms-of-use evidence pack`

- [ ] P8.94 Write the incident process into the release and admin guides
  - Why: C13.4; 07 §25.3 ("72-hour breach reporting to HMRC and the ICO"), §26.6
  - Files: `docs/RELEASING.md`, `docs/ADMIN-GUIDE.md` — documentation only
  - Depends on: none
  - Acceptance: both documents describe the security incident process: an HMRC ticket within 72 hours and a report to the ICO within 72 hours.
  - Verify: `git diff --name-only` lists only `docs/RELEASING.md` and `docs/ADMIN-GUIDE.md`
  - Branch: `docs/hmrc-production-readiness`
  - Commit: `docs(hmrc): add the security incident process`

- [ ] P8.95 Add the optional second-factor (TOTP) migration (auth migration, 0100 range)
  - Why: C13.5; 07 §26.4 (`Gov-Client-Multi-Factor`), §31 item 5; OD-33 (b); closes PRD GAP-06
  - Files: `src/main/db/migrations/0100_auth/0102_totp.ts` (new, proposed name and id), `src/main/db/migrations/0100_auth/index.ts`, `src/main/db/schema.generated.ts` (regenerated)
  - Depends on: OD-30, P8.101, OD-33 (b), P1.28 (OD-64 lifts the Phase 2 gate)
  - Acceptance: a new auth migration in the 0100 range, listed in `authMigrations` after `0101_people`, holds what the optional TOTP sign-in needs; 07 names no columns, so the task fixes them and records them in `05_Schema.md` (P8.95a); `tests/main/migrate.test.ts` and `tests/main/schema.test.ts` pass; the generated types carry the change. One unit with P8.95a: built on one branch and ticked together after `npm test` passes.
  - Verify: `npm test -- tests/main/migrate.test.ts tests/main/schema.test.ts`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `feat/totp-sign-in`
  - Commit: `feat(auth): add the optional second-factor migration`
  - Note: closed by OD-33 if the owner chooses (a), together with P8.95a–P8.95e.

- [ ] P8.95a Describe the second-factor migration in the data dictionary and the schema document
  - Why: C13.5a; 07 §33 (migration pairs are one unit); `05_Schema.md` §4.3 rule 9
  - Files: `src/shared/contracts/import-dictionary.ts`; `docs/05_Schema.md` — the document edit is not a code file
  - Depends on: P8.95
  - Acceptance: the dictionary describes every column the migration adds, so `tests/main/import/explorer.test.ts` passes; any secret column is never shown in the explorer; `05_Schema.md` gains the entry. One unit with P8.95: built on one branch and ticked together after `npm test` passes.
  - Verify: `npm test -- tests/main/import/explorer.test.ts tests/main/migrate.test.ts tests/main/schema.test.ts`, `npm run typecheck`, `npm run lint`
  - Branch: `feat/totp-sign-in`
  - Commit: `feat(auth): describe the second-factor columns in the data dictionary`

- [ ] P8.95b Add the second-factor service and its channels
  - Why: C13.5b; 07 §26.4, §31 item 5; OD-33 (b); PRD GAP-06
  - Files: `src/main/auth/totp.ts` (new, proposed name), `src/shared/contracts/auth.ts`, `src/main/ipc/auth.ts`
  - Depends on: P8.95a
  - Acceptance: a person can turn on an optional TOTP second factor and, once it is on, signs in with it; `tests/contract.test.ts` passes unchanged; the new channels are classified in the access matrix.
  - Verify: `npm test -- tests/contract.test.ts tests/main/access-matrix.test.ts`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `feat/totp-sign-in`
  - Commit: `feat(auth): add the optional second-factor service and channels`
  - Note: 07 §33 says a channel is declared, handled and classified in one task (contract, handler and `tests/main/access-matrix.test.ts`); with the service file that is four code files. Split the classification into its own lettered task, or move the service into P8.95, when the task starts. The Multi-Factor collector (`src/main/integrations/hmrc/fph/collect.ts`) reading the second factor is P8.95e; 07 names no task for it.

- [ ] P8.95c Add the second-factor setup and sign-in screens
  - Why: C13.5c; 07 §31 item 5; OD-33 (b)
  - Files: `src/renderer/src/screens/auth/SignInScreen.tsx`, `src/renderer/src/screens/security/useTotpSetup.ts` (new, proposed name), `src/renderer/src/screens/security/TotpSetupView.tsx` (new, proposed name)
  - Depends on: P8.95b
  - Acceptance: the sign-in screen asks for the code when the person's second factor is on; a setup screen lets a person turn it on; the screens hold no data fetching or business logic (the hook calls the channels).
  - Verify: `npm run typecheck`, `npm run lint`, `npx electron-vite build`, `npm run smoke`
  - Branch: `feat/totp-sign-in`
  - Commit: `feat(auth): add the second-factor setup and sign-in screens`
  - Note: 07 names no files for C13.5a–C13.5d; these names are proposed.

- [ ] P8.95d Test the second-factor service, channels and screens
  - Why: C13.5d; 07 §31 item 5; OD-33 (b)
  - Files: `tests/main/auth/totp.test.ts` (new, proposed name), `tests/renderer/auth/totp.test.tsx` (new, proposed name)
  - Depends on: P8.95c
  - Acceptance: tests prove a person with the second factor off signs in as today, a person with it on cannot sign in without a valid code, and the screens show the code step only when it is on.
  - Verify: `npm test -- tests/main/auth tests/renderer/auth`, `npm run typecheck`, `npm run lint`
  - Branch: `feat/totp-sign-in`
  - Commit: `test(auth): cover the optional second factor`

- [ ] P8.95e Send `Gov-Client-Multi-Factor` when the person signed in with the second factor
  - Why: C13.5; 07 §26.4 (`Gov-Client-Multi-Factor`), §31 item 5; OD-33 (b); P8.95b's note (07 names no task for the collector)
  - Files: `src/main/integrations/hmrc/fph/collect.ts`, `src/main/auth/totp.ts`, `tests/main/integrations/hmrc/fph.test.ts`
  - Depends on: OD-30, P8.101, P8.8, P8.95b, OD-33 (b) (OD-64 lifts the Phase 2 gate)
  - Acceptance: `totp.ts` records when the person's code was last verified in this session; for a call a person starts, the Multi-Factor collector returns the KB §C3 value from it (type `TOTP`, that time encoded as KB §C5, and a hashed reference for the factor), never the secret or a code; with the factor off it returns no value and the reason, and P8.9a's omission rule applies; the batch set never sends it; tests cover a session with the factor on, one with it off, and that no secret or code appears in a header.
  - Verify: `npm test -- tests/main/integrations/hmrc/fph.test.ts tests/main/auth`, `npm run typecheck`, `npm run lint`, `npx electron-vite build`
  - Branch: `feat/totp-sign-in`
  - Commit: `feat(integrations): send the second factor in the fraud-prevention headers`
  - Note: closed by OD-33 if the owner chooses (a), with P8.95–P8.95d.

- [ ] P8.96 Run the weekly sandbox regression and fraud-header validation as a scheduled CI job
  - Why: C13.6; 07 §25.3 (sandbox application deleted after 6 months with no call, test users after 90 days), §29.9 (the weekly live sandbox regression), §31 item 15; OD-18, GAP-TRD-21
  - Files: `.github/workflows/hmrc-sandbox.yml` (new, proposed name)
  - Depends on: P2.53, OD-30, P8.101, OD-18, P8.12, P8.12a, P8.18, P8.38
  - Acceptance: a scheduled weekly CI job that never touches production connects to the sandbox as a test agent with an organisation test user, reads obligations, information and liabilities, validates the fraud headers (`/validate` and `validation-feedback` for `vat-mtd`) and expects `VALID_HEADERS` or only the agreed omissions; the sandbox secret is a CI secret, never in the repository; the job keeps the sandbox application and its test users alive.
  - Verify: `gh run list --workflow <the new workflow> --limit 5` shows a scheduled run `completed success`; recorded as a pass in `docs/PASSES.md`
  - Branch: `ci/hmrc-sandbox-regression`
  - Commit: `ci(hmrc): run the weekly sandbox regression and fraud-header check`
  - Note: 07 names no files for C13.6; a runner script beyond the workflow file may be needed, and the sandbox CI secret is an owner action.

- [ ] P8.97 Get HMRC's approval for VAT (MTD)
  - Why: C13.7; 07 §25.3, §34 Stage 6; OD-31, OD-33
  - Files: none (owner action)
  - Depends on: P8.91, P8.92, P8.93, P8.94, P8.38, P8.41, P8.45a, P8.65, P8.65a, P8.65b; P8.95d and P8.95e if OD-33 (b)
  - Acceptance: in the sandbox, obligations, submit and every optional endpoint used (view return, liabilities, payments, penalties, financial details, information) are tested with fraud headers; SDST is emailed within 2 weeks of finishing; the 2 questionnaires are completed (the sign-in answer as §31 item 4); HMRC checks the headers and the testing and answers within 10 working days; the terms of use are accepted; optionally, a live submission with its VRN for the Software Choices listing.
  - Verify: a dated line in the owner-actions record for each step (testing finished, SDST emailed, questionnaires sent, HMRC's answer, terms accepted), with no identifiers or credentials
  - Branch: none (owner action)
  - Commit: none (owner action)

- [ ] P8.98 Document the monthly fraud-prevention status check
  - Why: C13.8; 07 §26.4, §30 (Settings → HMRC diagnostics link to the Developer Hub's *Fraud prevention* page)
  - Files: `docs/HMRC.md` — documentation only
  - Depends on: P8.105
  - Acceptance: `docs/HMRC.md` names who watches the production application's Developer Hub page each month and what is done when a header shows *Missing* or *Invalid*.
  - Verify: `git diff --name-only` lists only `docs/HMRC.md`
  - Branch: `docs/hmrc-production-readiness`
  - Commit: `docs(hmrc): describe the monthly fraud-prevention status check`
  - Note: 07 says only "Docs" for C13.8; `docs/HMRC.md` is the proposed home.

- [ ] P8.99 Get HMRC's approval for Income Tax, after SDST's answer
  - Why: C13.9; 07 §25.3 (the Income Tax market window), §31 item 8, §34 Stage 7; OD-31
  - Files: none (owner action)
  - Depends on: A4 (a), P8.83, P8.97
  - Acceptance: SDST has answered A4 (a) and allows production access; the production application is subscribed to the Income Tax APIs that R2 reads (OD-31); HMRC's approval for the read-only Income Tax product is received; production Income Tax stays closed until then, and P8.1b then adds the scope.
  - Verify: a dated line in the owner-actions record for SDST's answer and HMRC's approval, with no identifiers or credentials
  - Branch: none (owner action)
  - Commit: none (owner action)

- [ ] P8.100 Run the production pilot and record it
  - Why: C13.10; 07 §29.4, §29.11, §34 Stage 6; OD-42, OD-47
  - Files: none (owner action) for the pilot; `docs/PASSES.md` — documentation only
  - Depends on: P8.97, P8.63a, P8.63d, OD-42, OD-47
  - Acceptance: shadow mode runs in production for every client first (at least 14 days and 10 runs, every difference explained, a 20-client comparison with the agent services account, the sign-off recorded and enforced in main); then `pilot` on 5 clients, then on 25, then `all`; at each step open and received periods and due dates match the agent services account 100%, or every difference is explained, before the next step; each step is a recorded sign-off.
  - Verify: `docs/PASSES.md` has the shadow sign-off and one entry for each step (5, 25, all) with its match result
  - Branch: `docs/hmrc-production-pilot`
  - Commit: `docs(passes): record the HMRC production pilot`

### 8G. Documents (C14)

- [ ] P8.102 Add the HMRC and deadline screens and flows to `02_AppFlow.md`
  - Why: C14.2; 07 §30, §36; written in Stage 0 of the build order, before the tasks it describes (07 §34 writes it alongside them in Stage 5)
  - Files: `docs/02_AppFlow.md` — documentation only
  - Depends on: P8.101, OD-32, OD-37, OD-42, OD-44
  - Acceptance: Settings → HMRC, the client file's HMRC tab, the two dialogs, the health check; the add, edit, stop and accounting-period dialogs; the *Later* window; §3.4 the job.
  - Verify: `git diff --name-only` lists only `docs/02_AppFlow.md`
  - Branch: `docs/hmrc-specs`
  - Commit: `docs(appflow): add the HMRC and deadline screens and flows`

- [ ] P8.103 Add the HMRC and deadline states to `03_UI_Spec.md`
  - Why: C14.3; 07 §30, §36.3; written in Stage 0 of the build order (07 §34 has it in Stage 5)
  - Files: `docs/03_UI_Spec.md` — documentation only
  - Depends on: P8.101, OD-40
  - Acceptance: the HMRC chip and *HMRC, stale*, *Projected* (HMRC only), *Period in progress*, *Later*, *Added by hand*, *Changed by hand*, *Deadlines stopped from*, *Assumed shortened*, due words up to 23 months, the environment badge, and the approval and declaration steps.
  - Verify: `git diff --name-only` lists only `docs/03_UI_Spec.md`
  - Branch: `docs/hmrc-specs`
  - Commit: `docs(ui): add the HMRC and deadline states`

- [ ] P8.104 Describe the HMRC transport in `04_TRD.md` and the new tables in `05_Schema.md`
  - Why: C14.4; 07 §25.3, §26, §27.2; OD-35, OD-46; written in Stage 0 of the build order (07 §34 has it in Stage 5)
  - Files: `docs/04_TRD.md`, `docs/05_Schema.md` — documentation only
  - Depends on: P8.101, OD-21, OD-32, OD-35, OD-39, OD-44
  - Acceptance: `04_TRD.md` §10 covers egress, OAuth and the loopback, the token lock, fraud headers, the limiter and retry policy, and the API log; `05_Schema.md` covers every table of §27.2, clients 0414 (if OD-35 (a)) and 0415, compliance 0503 (if OD-21 (b)) and 0504, and the rule markers (`manual`, `manual:override:`, `retired:`), each new table or column as a target entry in the form of §6.10.4 ("(target, Phase n)", not in the code yet), which the migration's own task replaces with the full entry.
  - Verify: `git diff --name-only` lists only `docs/04_TRD.md` and `docs/05_Schema.md`
  - Branch: `docs/hmrc-specs`
  - Commit: `docs(trd): describe the HMRC transport and the new tables`

- [ ] P8.105 Write `docs/HMRC.md` and point the guides to it
  - Why: C14.5; 07 §32 (owner actions A1–A9), C13.3
  - Files: `docs/HMRC.md` (new), `docs/ADMIN-GUIDE.md`, `docs/USER-GUIDE.md` — documentation only
  - Depends on: P8.101
  - Acceptance: `docs/HMRC.md` is the admin and user guide for the HMRC connection, lists the owner actions (without credentials or the research bundle's identifiers), and has a place for the evidence pack of P8.93; `ADMIN-GUIDE.md` and `USER-GUIDE.md` point to it.
  - Verify: `git diff --name-only` lists only these three documents
  - Branch: `docs/hmrc-specs`
  - Commit: `docs(hmrc): add the HMRC guide`

- [x] P8.106 Adopt Parts B and C in `06_Plan.md` — bd9dd29
  - Why: C14.6; 07 §32, §33, §34 Stages 0 and 3
  - Files: `docs/06_Plan.md`, `docs/PASSES.md` — documentation only
  - Depends on: none
  - Acceptance: Parts B and C are phases with full task entries (Phase 6: C1–C5; Phase 7: C6 and C15; Phase 8: C7–C11, C13, C14); owner decisions OD-25 to OD-56 are in the decisions table; OD-29's set is adopted first (Stage 0) and the rest before Stage 3's exit; `PASSES.md` entries are added as tasks land.
  - Verify: `git diff --name-only` lists only `docs/06_Plan.md` and `docs/PASSES.md`
  - Branch: `docs/adopt-parts-b-c`
  - Commit: `docs(plan): adopt Parts B and C as Phases 6 to 8`
  - Note: `bd9dd29` was committed on `docs/onboarding-correction-area`, the branch then in use, not on `docs/adopt-parts-b-c`, which was never made, and its subject adds ", with decisions OD-25 to OD-56" to the *Commit* line. P3.94c merges that branch with the rest of the line.

- [ ] P8.106a Say in 07 that Parts B and C are adopted
  - Why: the alignment review (pass 34). P8.106 (`bd9dd29`) adopted Parts B and C as Phases 6–8, but 07 still says otherwise: its status line (Part B "not yet in `06_Plan.md`", Part C "likewise not yet in `06_Plan.md`"), Part B's status ("not yet planned … no task has a plan number"), §32's opening ("To be copied into `06_Plan.md` with Part C's tasks (C14.6)") and §34, which schedules C14.6 in Stages 0 and 3. §12 lists P3.94a, P3.111a and P3.111b without P3.94b
  - Files: `docs/07_Onboarding_Corrections.md` — documentation only
  - Depends on: P8.106
  - Acceptance: 07 says Parts B and C are Phases 6–8 of `06_Plan.md` (P8.106, `bd9dd29`) in each of those places, and that C14.6 is done; §12 names P3.94b as P3.94a's follow-up (done, `93e9d33`).
  - Verify: `git diff --name-only` shows only `docs/**`; `grep -n 'not yet in `06_Plan.md`\|not yet planned\|To be copied into' docs/07_Onboarding_Corrections.md` prints nothing
  - Branch: `docs/onboarding-status-after-adoption`, from the integration branch
  - Commit: `docs(onboarding): say Parts B and C are adopted`

- [ ] P8.106b Make the decisions' Blocks and cited-in lists follow their rule
  - Why: the alignment review (pass 34). The text above the decisions table (`bd9dd29`) defines *Blocks* as the tasks whose *Depends on* names the decision and "cited in" as those that apply it without waiting. A script finds rows that don't follow it: P1.24 (OD-1), P3.18 (OD-3), P1.55 (OD-6), P1.57 and P1.58 (OD-7), P2.46 (OD-11), P2.47 (OD-12), P2.49 (OD-13) and P5.17 (OD-23) wait only through another task; OD-29's, OD-30's and OD-55's ranges take in lettered tasks that don't name them and leave out some that do; "cited in" leaves out P3.94c (OD-29), P8.2 and P8.11 (OD-16), P8.1b (OD-31) and eleven tasks that cite OD-46
  - Files: `docs/06_Plan.md` — documentation only
  - Depends on: P8.106
  - Acceptance: the text above the table says how a range is read, whether tasks that wait only through another are listed, and how "P3.1 onward" (OD-2) is read; every row follows it; a script over the table and every entry's *Depends on* and text finds no difference, and its output is recorded in the pass.
  - Verify: `git diff --name-only` shows only `docs/06_Plan.md`
  - Branch: `docs/decision-blocks`, from the integration branch
  - Commit: `docs(plan): make the decisions' Blocks and cited-in lists follow their rule`

- [x] P8.107 Name OD-29's corrections as the allowed exception to the feature freeze — 6abfa32
  - Why: C14.7; 07 §31 item 3, §34 Stages 0 and 2; OD-29, OD-55
  - Files: `CLAUDE.md`, `.cursorrules`
  - Depends on: OD-29 (a); OD-55 for the C15 set
  - Acceptance: `CLAUDE.md` is changed first, then `.cursorrules` copied from it; both name OD-29's corrections (P7 ids of C6.1–C6.11 without C6.1a and C6.3b, C6.14–C6.14b, C6.17, C6.18, C6.18a, C6.18d and C6.19) as the allowed exception to the feature freeze, and, if OD-55, C15.1–C15.7 (except C15.5c and C15.6b) and C15.13; closed by OD-29 if the owner chooses (b).
  - Verify: `git diff --name-only` lists only `CLAUDE.md` and `.cursorrules`
  - Branch: `docs/freeze-exception`
  - Commit: `docs(rules): name OD-29's corrections as the allowed exception to the freeze`
  - Note: `.cursorrules` is outside `docs/**` and not `*.md`, so under "How to use this plan" rule 2 it counts as one code file.
  - Note: CLAUDE.md, then .cursorrules, name the deadline corrections of OD-29 (a) and OD-55 (a) by task id as the second exception to the freeze, beside OD-64's. Applied in the main session: a build agent may not change the rules file. Documents and rules only; no gate needed.

- [ ] P8.108 Record the new HMRC and compliance paths in `DOMAINS.md`
  - Why: C14.8; 07 §26 (the integrations domain owns `src/main/integrations/hmrc/**`), §36
  - Files: `docs/DOMAINS.md` — documentation only
  - Depends on: none
  - Acceptance: integrations also owns `src/shared/contracts/hmrc.ts`, `src/main/ipc/hmrc.ts`, `src/shared/domain/hmrc/**`, `src/renderer/src/screens/hmrc/**`, `src/renderer/src/screens/settings/HmrcSection.tsx` and `tests/*/integrations/hmrc/`; compliance also owns `deadline-plan.ts`, `accounting-periods.ts`, `manual.ts`, `stop.ts`, `periods.ts` and `accounting_periods`; clients owns `ceased_on`.
  - Verify: `git diff --name-only` lists only `docs/DOMAINS.md`
  - Branch: `docs/hmrc-specs`
  - Commit: `docs(domains): record the HMRC and compliance paths`

---

## Parked until Phases 1 and 2 are complete

New capabilities. None may start before P2.53 is ticked (`CLAUDE.md`); each then needs its own entry in 01 PRD and its own tasks here.

| Idea | Source | Note |
|---|---|---|
| Import corrections: held email addresses and orphan logins behind password re-entry, historic periods as history, omission, the logins reachable any time, the issues workbench | Owner request, 28 Oct 2026; `docs/07_Onboarding_Corrections.md` | Specified and planned as **Phase 5** above (P5.1–P5.40); PRD entry US-IMP-04 to US-IMP-08; starts after P2.53 and OD-19 to OD-24 |
| Part B: the data folder, Companies House watch, the vault at first run | Owner request, 28 Oct 2026; `07_Onboarding_Corrections.md` Part B | Specified and planned as **Phase 6** (P6.1–P6.33); starts after P2.53 and OD-25 to OD-28 |
| Current and next-period deadlines; the HMRC integration | Owner request and research, 30–31 Oct 2026; `07_Onboarding_Corrections.md` Part C | Specified and planned as **Phase 7** (P7.1–P7.53) and **Phase 8** (P8.1–P8.108); Phase 7 after P2.53 (or earlier for OD-29's set), Phase 8 after P2.53 and OD-30 |
| HMRC later: Income Tax filing to HMRC's standards, Self Assessment Assist and VAT Assist, the Self Assessment account, legacy pre-population | `07_Onboarding_Corrections.md` C12; build order Stage 8 | Each needs its own design pass, HMRC availability and owner decisions |
| Optional second factor for partners and managers | PRD GAP-06; GAP-21 | Planned as P8.95–P8.95e if OD-33 (b); otherwise still parked |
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
