# Licence keys: how they work, and the vendor runbook

AETERNA CRM is sold as one licence per firm, on any number of the firm's PCs,
for £175 a year. Keys are checked on the PC, with no internet connection. This
tool makes them. It is for Bitopi only and never ships inside the app.

## What the firm sees

| When | What happens |
| --- | --- |
| First start on a PC | A 60-day free trial with every feature. |
| A key is entered | The key names the firm and the days it covers. The same key goes on every PC in the firm. |
| 30 days before the end | A banner, and a desktop notification once a day. |
| The licence ends | 3 days' grace: everything works, with a banner. |
| After the grace | Read-only. Everything stays viewable, and only these keep working: signing in and out, invitations, password changes and setup; people and the firm's details; backups, restores, putting the client folders back and the recovery sheet; the check of the client folders (hourly, after a change, and Scan now); licence entry and the trial; appearance, notifications and their settings; the exports and prints (audit CSV, risk CSV, practice report, an invoice's print and PDF, the import report, the HMRC API log); showing a sealed number or code (an NI number, a Companies House authentication code, an ID document number, an agent authorisation code) or a stored login, opening the vault, changing its passphrase and withdrawing a client's permission; showing one email address or user ID the import held back, and discarding what it held back; disconnecting from HMRC. Everything else is refused, the other settings with it, HMRC's included (connecting, its settings and environment, every change sent to HMRC): email, Companies House, the assistant, invoice numbering and billing defaults, the practice's identifiers, setting up the vault, its government sign-in switch, storing logins and printing its passphrase sheet, and attaching what the import held back to a client, treating a deadline as history or as live work and sweeping old open periods. |
| A renewal key is entered | Full use again at once. |

The licensed firm's name shows in the title bar, on the Licence screen, and on
reports and exports, so a key used by another firm shows the wrong name.

## Keys

- A key is about 170 characters, grouped in 8s. Case, dashes, spaces and line
  breaks don't matter; O and 0, and I, L and 1, count as the same.
- Each key carries the firm's name, the first day it covers, its term (usually
  12 months), its serial number and its issue date. An optional machine code
  locks it to one PC.
- Every field is signed with Bitopi's Ed25519 key, so changing one character
  breaks the key. The app holds only the public key.
- **A renewal starts on the later of the day after the current licence ends and
  the day it is issued.** Paying early never loses time; paying after a lapse
  still gives a full year. `--starts` chooses another day.
- Each key says which days it covers, so the same key gives the same answer on
  every PC. A new PC needs only the current key.

## Setting up — once

On the computer licences will be issued from (one that stays offline is best):

1. `npm run licence -- init`, and choose a passphrase of at least 12
   characters. This creates `~/.aeterna-licensing/signing-key-0.json` (or under
   `LICENCE_HOME`), the signing key sealed with that passphrase. The register of
   keys issued lives in the same folder.
2. **Back up now.** Copy the whole folder to two offline places, such as two USB
   drives kept in different buildings. Keep the passphrase separately: in a
   password manager, and on paper in a safe. Without the key file *and* the
   passphrase you can't issue keys the app accepts; with both, anyone can.
3. `npm run licence -- trust-file --write`. This writes the public key into
   `src/main/licence/public-keys.ts`. Commit it, then build and release from it.
   Until this is done an installed copy can't check keys, and every
   installation stays on its trial.
4. Check the release: issue a key to a test firm, enter it on a test PC, then
   withdraw it with `revoke --serial 1 --reason "test"`.

## Runbook

Every command is `npm run licence -- <command>`. Add `--reference INV-1234` to
tie a key to an invoice. `help` lists every option.

| Task | Command | Then |
| --- | --- | --- |
| New firm | `issue --firm "Firm Name Ltd"` | Email the printed message: it says what to do and holds the key. |
| Renewal | `renew --serial 12` (any of the firm's licences; `list --firm "Firm"` finds them) | Email the message. |
| Firm changes its name, or the practice is sold | `replace --serial 12 --firm "New Name Ltd"` | Email the message. Same dates, no extra time; the old key is withdrawn at the next release. |
| New or extra PC | Nothing to issue | The firm enters the same key. If they lost it: `show --serial 12`. |
| Refund | `revoke --serial 12 --reason "refund"` | It stops working once the firm installs the next release. |
| Key leaked or misused | `revoke --serial 12 --reason "leaked"`, then `issue --new-account --firm … --starts …` with the firm's dates | Release promptly. |
| A PC's clock ran far ahead and has been corrected | `clock-reset --serial 12 --machine ABCDE-FGHJK-MNPQ` (the code is on the firm's Licence screen) | Send the printed key. It works on that PC only. |
| HMRC production secret (S6.2), or a renewal for a firm that has one | `hmrc-secret --serial 12 --generation 1` | Type the secret from the Developer Hub when asked (it isn't shown), or set `HMRC_PRODUCTION_SECRET`. Email the printed message: it holds the licence key and the HMRC block. See *The HMRC block* below. |
| Check a key or an HMRC block | `verify <KEY>` or `verify <BLOCK>` | Shows the firm, the dates, and whether it was withdrawn; for a block, the licence and generation it carries, never the secret. |
| See everything issued | `list` (or `list --firm "Firm"`) | The register's integrity is checked on every read. |

**Before every release**, run `trust-file --write`, then build. That ships the
current list of withdrawn keys.

## The Licence Desk

The same tool in a window: *AETERNA Licence Desk*, a separate small app for
Bitopi only. On Windows it is one file that runs without installing
(`AETERNA Licence Desk 1.0.0.exe`); on a Mac with Apple silicon it is an app in
a disk image. It needs no Node.js and no copy of this repository. It is never
put on a download page, never sent to a firm and never part of AETERNA CRM's
installer.

It reads and writes **the same folder and the same register** as the commands
(`~/.aeterna-licensing`, or `LICENCE_HOME`; **Change folder…** picks another,
such as the folder on a USB drive), and it runs the same code, so what a
command refuses the Desk refuses, in the same words. Work done in one shows in
the other. A key isn't tied to Windows or to the Mac: one Desk, on either,
issues keys for both versions of the app.

| Page | Does what this command does |
| --- | --- |
| Licences | `list`, newest first, with a box to find a firm, a number or a reference. Each licence has **Renew**, **Send again** and **Withdraw**. |
| New licence | `issue` |
| Renew | `renew` |
| Change of name | `replace --firm` |
| Withdraw | `revoke` |
| Send a key again | `show` |
| Clock reset | `clock-reset` |
| HMRC block | `hmrc-secret` |
| Check a key | `verify` |
| Signing key | `init` |
| Trust file | `trust-file`, saved where you choose |

- **The passphrase** is typed for each action that signs, used for that one
  action and kept nowhere. So is the HMRC client secret, for an HMRC block.
- **A licence number** is typed as the list shows it: `12` or `000012`. When a
  second signing key has issued the same number, the list shows `1/000012`
  (signing key 1), and that is typed too.
- **The message for the firm** has **Copy message** and **Copy key** under it.
- **The trust file.** Where a result says `npm run licence -- trust-file
  --write`, the Desk's *Trust file* page does that job: save `public-keys.ts`
  over `src/main/licence/public-keys.ts` in the app's source, commit it, and
  build the release from it.
- **Left to the commands:** test keys (`--dev`; the development key lives in
  this repository, which the Desk doesn't have) and a chosen issue date
  (`--issued`).

**The first time on a new computer:** copy the licensing folder there from a
backup (or point the Desk at it with **Change folder…**). With no signing key
in the folder the Desk opens on *Signing key*, which is right only for a
first-ever setup: a new key on a second computer would be a second key, and
the app trusts only the keys in its trust file.

**Building it** (`docs/04_TRD.md` §12.9):

| Command | Makes | Where |
| --- | --- | --- |
| `npm run desk:win` | `release/desk/AETERNA Licence Desk 1.0.0.exe`, for Windows x64, with `SHA256SUMS.txt` | on Windows, or on Linux (no Wine needed) |
| `npm run desk:mac` | `release/desk/AETERNA Licence Desk 1.0.0 arm64.dmg`, signed ad hoc | on a Mac with Apple silicon only |
| `npm run desk:start` | nothing: builds the Desk and runs it from source | anywhere |
| `npm run desk:smoke` | nothing: drives the built Desk from its window on a new, empty folder (`npm run desk:smoke:packed` drives the packed one) | anywhere; under xvfb where there is no display |

Neither file is signed with a certificate, so Windows shows SmartScreen's
*More info → Run anyway* the first time, and a Mac asks once for System
Settings → Privacy & Security → *Open Anyway*. The Desk's own version (1.0.0)
is in `licence-desk.yml`, apart from the app's.

## The HMRC block

The production HMRC client secret reaches each firm in an *HMRC block*
(OD-32 (a); `docs/04_TRD.md` §9.13): sealed to one licence key, signed with
that licence's signing key, and opened by the app only with that key.

- **Generation.** Use 1 for the first secret. Raise it by one each time the
  secret is changed at the Developer Hub, and give every firm a block of the
  new generation. A renewal re-sends the current generation bound to the new
  key. The tool refuses a generation lower than one already issued to the
  firm, and a withdrawn licence; the app refuses an older block too.
- **The secret is never kept.** The register records only the licence and
  the generation. Each block is made from the secret typed then, so keep the
  secret where the Developer Hub keeps it, not in this folder.
- **If it leaks,** rotate it at the Developer Hub and issue every firm the
  next generation.

## The register

`register.jsonl` holds one line per key issued or withdrawn, and per HMRC
block issued (without its secret). Each line's hash
covers the line before it, so a line edited, removed or moved is caught the
next time the tool reads the register, and the tool then refuses to issue
anything until the register is restored from a backup.

## Keeping the signing key safe

- **Rotating** (a new key is wanted, or the old one may have leaked):
  1. `init --key-id 1`, then `trust-file --write` and release. The app now
     trusts both keys.
  2. Give every firm a replacement under the new key: `replace --serial N --key-id 1`.
     **Refused today (found 29 Dec 2026, P4.34a in `docs/06_Plan.md`):** the
     tool reads `--key-id` here as the key the licence was *issued* under, finds
     no licence N under the new key and stops with "There is no licence N in the
     register". Until P4.34a is built, a firm is moved to the new key with
     `revoke` and `issue --new-account --firm … --starts …` with the firm's
     dates. The Desk's *Change of name* page offers no signing key for the same
     reason.
  3. Only then remove the old key's file from the folder and release again.
     Keys signed with a removed id stop working, including ones already entered.
- **Lost passphrase or key file:** you can't issue keys the current app accepts.
  Set up a new key id (above) and issue every firm a replacement. Keys already
  entered keep working until their end dates.
- **Lost register:** keys already issued keep working, but the next serial
  numbers aren't known. Start a new key id, so serials can't repeat.

## Test keys

`--dev` signs with the development key in `dev/` (see `dev/README.md`): only
copies run from source accept those keys, never an installed app.
