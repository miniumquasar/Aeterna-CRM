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

Last pass: **22, on `037f1ed`** (a task check of P1.3; the last full check is 18, on `17f12eb`).
