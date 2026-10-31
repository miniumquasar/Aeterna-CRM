# Passes

A record of every pass run on this build: what was checked, on which commit, and what it found.

## The rule

- Run one pass per state of the code. Record it here before moving on.
- Run another pass only when a file has changed since the last one recorded. Edits to this file alone don't count.
- To see whether anything has changed since the last pass, run this with that pass's commit. If it prints nothing, there is nothing to check again.

```
git diff --stat <last-pass-commit> HEAD -- . ':!docs/PASSES.md'
```

- A fix found by a pass is checked once, on the files it changed. That check is a new pass and gets its own row.

## Kinds of pass

| Kind | What it runs |
|---|---|
| Full check | `npm run typecheck`, `npm run lint`, `npm test`, `npx electron-vite build`, `npm run smoke`, and a look at the smoke screenshots |
| Review | Four reviewers by area (access and privacy; records, money and dates; data integrity and start-up; screens), then a second reviewer per area who tries to refute each finding |
| Fix check | An independent reviewer reads one fix branch's diff and runs its tests |
| Installer | `npm run dist:win:linux`: builds the Windows x64 installer and checks the database module, the architecture and the security switches |
| Data check | A step of the build order on the practice's data (`06_Plan.md` *Build order* rule 4): a health check, a re-import, a rollout check or the data readiness counts. Counts and reasons only, never a client's name. It checks data rather than code, so its state is the data at that step: it is taken at its step even when no file has changed, and steps that belong together are one pass |

## Log

Commits are on `claude/aeterna-crm-build`. Earlier rounds (foundation, design, auth, licence, clients) were checked before this log was kept; the last of them stood at `f4e8691` with 876 tests passing, build and smoke green.

| # | Commit | Kind | Scope | Result | Found and fixed in the same pass |
|---|---|---|---|---|---|
| 1 | `cbbf85b` | Full check | Backup merged | 939 tests pass; build and smoke pass | A backup test named a fixed migration; it now reads the latest. The unlock page follows the OS colour scheme. |
| 2 | `a2629d5` | Full check | Compliance merged | 1,021 tests pass; build and smoke pass | Nothing |
| 3 | `2dfd210` | Full check | Work merged | 1,070 tests pass; build and smoke pass | Nothing |
| 4 | `5dfcb45` | Full check | AML merged | 1,110 tests pass; build and smoke pass | The AML branch had committed a `node_modules` symlink. It is untracked, the ignore rule fixed, and dependencies reinstalled. Tall dialogs now scroll from the top. |
| 5 | `7c6f412` | Full check | Comms merged | 1,154 tests pass; build and smoke pass | Nothing |
| 6 | `6478377` | Full check | References merged | 1,195 tests pass; build and smoke pass | The wizard test expects the vault step to read "skipped" |
| 7 | `6d2c136` | Full check | Release merged | 1,250 tests pass; build and smoke pass | Two unused imports after moving the spell-check call into start-up |
| 8 | `ad83b0d` | Full check | Integrations merged | 1,310 tests pass; build and smoke pass | Nothing |
| 9 | `e610fdb` | Full check | Analytics merged, with the bridge to Companies House, authorisations and the vault | 1,355 tests pass; build and smoke pass | The vault set-up test needed its confirmation box |
| 10 | `b054534` | Full check | Insights merged, with the Companies House panel on Activity → Today | 1,412 tests pass; build and smoke pass | Nothing |
| 11 | `ce879d8` | Full check | Import merged | 1,465 tests pass; build and smoke pass | Five newer tables described in the data dictionary; the list of private tables updated |
| 12 | `b054534` (import excluded) | Review | Everything merged except import | 14 defects confirmed, 1 rejected as deliberate | Fixed in passes 13 to 16 |
| 13 | base `ce879d8` | Fix check | Five fix branches, one per group | Vault and assistant, backups, clients and forecast: pass. Billing records and billing screens: sent back. | Billing records: a delete still double-credited, and older numbers weren't protected. Billing screens: a retry could issue the wrong kind. |
| 14 | `7f91a11` | Full check | Three passed fix branches merged | 1,476 tests pass; build and smoke pass; no lint warnings | A hook-dependency warning on the Companies House panel |
| 15 | second round on the two billing branches | Fix check | Billing records and billing screens | Both pass | Two non-blocking notes: a stale comment, and a number message that said "used" for a number set aside |
| 16 | `62dc673` | Full check | Both billing branches merged, with the two notes dealt with | 1,491 tests pass; build and smoke pass; no lint warnings | Nothing |
| 17 | `62dc673` | Installer | Final source | Windows x64 installer, 89.4 MB, unsigned. SHA-256 `ef91e660dff93bcfd0b58d18531e3af33a7d3261f146b8860d4552e72a8e1980`. | Nothing |
| 18 | `17f12eb` | Full check | The vendor's signing key (id 0) trusted by installed copies, after `npm run licence -- init` | 1,491 tests pass; build and smoke pass; no lint warnings | The trusted-keys test pinned an empty list; it now checks the file is exactly what the tool writes and never trusts the development key |
| 19 | `17f12eb` | Installer | Same source | Windows x64 installer, 89.4 MB, unsigned; the packaged app carries public key id 0. SHA-256 `4b53af94bdf2480516b7932d98d0ea13973d2fd1b3156d5417a61ea956c4b9e3`. | Nothing |
| 20 | `8a01ebf` (code as at pass 19; only `CLAUDE.md` changed) | Review | Gap analysis of the whole codebase against production standards and the new `CLAUDE.md` rules, with the six spec documents reverse-engineered from the code and fact-checked against it (97 corrections) | 12 green, 18 red (1 not reproduced), 16 drift items; 317 tasks planned. See `docs/GAP_ANALYSIS.md` and `docs/06_Plan.md` | Nothing: no code changed. The findings are scheduled in `docs/06_Plan.md` |
| 21 | `85f3998` | Task check | P1.2: the SMTP test certificate's serial (`tests/main/comms/test-cert.ts`) and its new 2,000-certificate test | Typecheck, lint and `electron-vite build` pass; `tests/main/comms` 31 of 31 pass, three runs in a row. The new test fails on the old fixture with OpenSSL `INVALID_INTEGER`, the error behind the flaky CI runs | The test's serial pattern assumed upper-case hex; Node prints lower case, so it now ignores case |
| 22 | `037f1ed` | Task check | P1.3: `scripts/secret-scan.mjs`, `.githooks/pre-commit`, `package.json` (`precommit`, `prepare`) | Typecheck, lint and `electron-vite build` pass; `node scripts/secret-scan.mjs --all` passes on 1,032 tracked files. Six staged test files (database key, `.aeterna-licensing` file, `.XLSX`, sealed key, private key, recovery sheet) are each refused with the reason, an ordinary JSON passes, and a commit with a staged `database-key.json` is refused | The hook refused the scanner itself on its first commit (its source held the sheet warning); the phrase is now joined at run time |
| 23 | `abca5db` (code as at pass 22; only documents changed since) | Review | Adversarial review of Part C of `docs/07_Onboarding_Corrections.md` (the HMRC integration and the current-period deadline corrections) in four lenses: HMRC facts against the owner's research bundle, code facts against the repository, failproofing, and internal consistency | 127 findings, many shared between lenses (6 blockers, 61 major, 60 minor); the main code claims re-checked by hand | All applied in the same pass. The clients migration is now 0414, because P1.40 owns 0413. The integration's channels are `hmrcConnection.*` and `hmrcApiLog.*`, because compliance owns `hmrc.*`. The circuit breaker is two-phase and sees every trigger. Turning HMRC off freezes its rows instead of deleting them, and an HMRC-open obligation clears `historic`. There is now one retry policy and one filing grace, and a per-client pilot setting. The database-count steps are rewritten (a copy of the file, SQLCipher 4 settings, the key from `database-key.json`). The six-hourly liveness check no longer relies on the audit log. The Overdue section and the 90-day default join OD-29's early set. The task map is re-cut so every task keeps the gates green (152 tasks become 190), and OD-46 to OD-52 are added. Part B's OD-28, C3.1, C4 and counts now agree with Part C. Raised for the next Review pass: the P5.1/P5.1a and P5.22/P5.23 splits leave the suite red between the paired tasks |
| 24 | `4c85504` (code as at pass 22; only documents changed since) | Review | Design and adversarial review of OD-46 as the owner decided it (the year in progress stored, roll-forward on filing, stopping deadlines, deadlines by hand, accounting periods): five read-only researchers, three independent designs and a judge, then four review lenses (code facts, UK filing rules, failproofing, fit) with a sceptic verifying each finding | 51 findings, 40 confirmed and 11 rejected | All 40 applied in the same pass. Stopping trading is now separate from being struck off (`trading_ceased_on`), so accounts and confirmation statements continue. The final CT period ends on the trading stop, never on dissolution. The ordered s442 accounts rule; CT periods of at most 12 months; the s392(3) and (4) limits are errors; s391(5) is a warning only. A confirmation statement's made-up-to date is captured at filing (s853A). The successor after a filing ignores the 31-day lookback, and overdue rows count as touched. Annual VAT keeps today's rule; a winding-down client stays visible without a date; the stop dates are set only through *Stop deadlines…*, and undo restores the status. A held plan holds only the counted steps. The health checks H9–H18 now have tasks, and the tasks are re-cut to keep the gates green (C15 has 66 tasks, 254 in all) |
| 25 | `bd9dd29` (code as at pass 22; only documents changed since) | Review | P8.106 (C14.6): Parts B and C of `07_Onboarding_Corrections.md` adopted into `06_Plan.md` as Phases 6–8 (278 tasks), with owner decisions OD-25 to OD-56. Nine writers drafted the entries from 07 and the code; two checkers read every entry against 07 §33's rules and the code | 27 findings, all applied before the commit. Mechanical checks pass: 278 new entries, one per id in the C-to-P map, every entry has all seven fields, every dependency names a task in the plan, 56 decision rows of six columns | Main fixes: `tests/contract.test.ts` dropped from file lists and replaced with the access-matrix and read-only lists (§33). Missing dependencies added: P5.15a, P7.7a, P7.7b, P8.20, and P8.12, P8.18 and P8.38 for the CI job. The one-unit pairs are stated on both tasks. HMRC tables delete with the client. Risk reasons go through the analytics registry the Risk screen reads. Production connect is refused on the trial licence (OD-37). P8.101 is moved to the front of Phase 8, and the few dependencies on later-listed tasks are named |

Last pass: **25, on `bd9dd29`** (the adoption of Parts B and C into `06_Plan.md`; code as at pass 22; the last full check is 18, on `17f12eb`).
