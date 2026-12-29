# AETERNA CRM — architecture and conventions

This is the contract every part of the app is built against. Read it before writing code,
and follow it exactly; where it is silent, follow the code that already exists.

AETERNA CRM is an offline Electron desktop app for UK accounting practices: clients,
Companies House and HMRC compliance, deadlines, AML, work and billing, communications,
references and a credential vault, with a per-firm yearly licence. Everything stays on the
PC. The specification is `docs/01_PRD.md` to `docs/06_Plan.md` (product, app flow, UI, technical
requirements, schema and the build plan); where this file disagrees with them, they win.
`docs/DOMAINS.md` says which domain owns which files.

Logic from the earlier build survives in `recovered-from-claude-chat/project/` and
`recovered-from-claude-chat/early-bundles/` (see that folder's `MANIFEST.md` for how far each
file can be trusted). Port from it freely — it was tested against the practice's real data —
but adapt it to the schema and contracts here; never import from that folder.

## Product facts

| Fact | Value |
| --- | --- |
| Product name | AETERNA CRM (`productName`), data folder `AETERNA CRM` |
| App ID | `uk.co.bitopi.aeternacrm` (also the Windows AppUserModelID) |
| Vendor | Bitopi, support `info@bitopi.co.uk`, `07555 221010` |
| Platforms | Windows 10/11 x64 now (NSIS, unsigned); macOS configured, not built |
| Language | UK English throughout: licence, colour, organisation, dates `20 Oct 2026` |

These live in `src/shared/product.ts`; never repeat them elsewhere.

## Stack

Electron 41 · electron-vite 5 · Vite 7 · React 18.3 · TypeScript 5 (strict) · Tailwind CSS 3.4 ·
framer-motion 11 · zustand 5 · @tanstack/react-query 5 · lucide-react · recharts 2 ·
better-sqlite3-multiple-ciphers 12 · exceljs 4 · nodemailer · vitest 3 · Playwright ·
electron-builder 26 · ESLint 9 with typescript-eslint.

No other runtime dependency without a clear need. Never add a cloud service.

## Repository layout

```
package.json · electron.vite.config.ts · electron-builder.yml · tsconfig*.json
electron.vite.desk.config.ts · licence-desk.yml   the Licence Desk's own build and packaging
tailwind.config.ts · postcss.config.js · eslint.config.mjs · vitest.config.ts
build/                      icons, installer.nsh, entitlements.mac.plist
scripts/                    electron-node.mjs (tests under Electron's Node), smoke.mjs, secret-scan.mjs (the pre-commit scan), release helpers
tools/licence-generator/    the vendor key tool (never shipped in the app)
tools/licence-desk/         the vendor key tool's window, a separate small Electron app (04_TRD.md §12.9)
docs/                       ARCHITECTURE.md, DOMAINS.md, user and admin guides
src/shared/                 code both processes use: contracts, pure domain logic, theme data
src/main/                   Electron main process: database, services, IPC handlers
src/preload/                the bridge (`window.aeterna`)
src/renderer/               the React app
tests/                      vitest: tests/main, tests/shared, tests/renderer
e2e/                        Playwright against the built Electron app; desk.mjs drives the Licence Desk
```

Path aliases (tsconfig, electron-vite and vitest all agree): `@shared/*` → `src/shared/*`,
`@main/*` → `src/main/*`, `@renderer/*` → `src/renderer/src/*`. Main and preload never import
from the renderer; the renderer never imports from `@main`.

## Scripts

| Script | Does |
| --- | --- |
| `npm run dev` | electron-vite dev |
| `npm run typecheck` | `tsc --noEmit` for `tsconfig.node.json` (main, preload, shared, tools, tests and the config files), `tsconfig.web.json` (renderer, shared, and `tests/renderer`, which need the DOM) and `tsconfig.scripts.json` (`scripts/**/*.mjs` and `e2e/**/*.mjs`, checked from their JSDoc; P4.16, P4.16e) |
| `npm run lint` | ESLint, 0 errors required |
| `npm test` | vitest, run under Electron's own Node so the one native SQLite build serves tests and app (`scripts/electron-node.mjs`) |
| `npm run build` | typecheck, lint, test, then `electron-vite build` |
| `npm run smoke` | Playwright launches `out/` under xvfb, sets up and signs in, visits every route, tab and section and the steps `e2e/smoke.mjs`'s header lists; fails on a renderer error, a screen still loading after 8 s, a figure still counting after 3 s, a failed made-up client, no *Show more tabs*, Settings not shown from the top, or a run that stops (TRD §12.3) |
| `npm run smoke -- --flows` | the smoke test, then each flow in `e2e/flows/*.mjs` as its own run of the app on a new data folder: one piece of work driven through the real screens (`runFlow()`, `e2e/launch.mjs`); pictures and reports in `test-results/flows/` (TRD §12.3) |
| `npm run dist:win` | build, then electron-builder NSIS x64 |
| `npm run licence -- <cmd>` | vendor key tool |
| `npm run desk:start` | builds the Licence Desk into `dist/desk/` and runs it from there (`desk:build` only builds) |
| `npm run desk:smoke` | drives the built Licence Desk from its window on a new, empty licensing folder (`e2e/desk.mjs`); `desk:smoke:packed` packs it for this system first and drives that |
| `npm run desk:win` · `npm run desk:mac` | the Licence Desk as one portable `.exe` (Windows x64; builds on Linux too) · as a disk image (Apple silicon; on a Mac only, and a session only with the owner's yes), in `release/desk/` |

`postinstall` runs `electron-builder install-app-deps` so the native module matches Electron, and `prepare` points git's `core.hooksPath` at `.githooks/`, whose `pre-commit` runs `npm run precommit`: the secret scan (`scripts/secret-scan.mjs`), typecheck and lint; then the tests related to the staged source files (`npm run precommit:tests`, `vitest related`; P4.2), and a failing one refuses the commit. Outside a git checkout `prepare` does nothing, and says nothing.

## The IPC contract

One typed contract, one bridge, one registry. No `ipcRenderer` anywhere but the preload, no
ad-hoc channel strings.

### Result and errors — `src/shared/ipc/result.ts`

```ts
export type ErrorCode =
  | 'unauthenticated' | 'forbidden' | 'read_only' | 'not_found' | 'invalid'
  | 'conflict' | 'locked' | 'unavailable' | 'internal'
export interface ApiError { code: ErrorCode; message: string; field?: string }
export type Result<T> = { ok: true; data: T } | { ok: false; error: ApiError }
```

`message` is a plain sentence a person can act on ("A client with this company number
already exists: Alder Ltd (CL0042)."). Never a stack trace, never SQL.

### Contracts — `src/shared/contracts/<domain>.ts`

Each domain declares its channels in its own file:

```ts
import type { ChannelSpec } from '../ipc/spec'

export interface ClientsContract {
  'clients.list': ChannelSpec<ClientListQuery, ClientListItem[]>
  'clients.update': ChannelSpec<{ id: number; values: ClientInput }, Client>
}

export const clientsChannels = {
  'clients.list': { kind: 'read' },
  'clients.update': { kind: 'write' },
} as const satisfies ChannelTable<ClientsContract>
```

- Channel names are `<domain>.<verb>` in camelCase: `clients.list`, `deadlines.markFiled`.
- `kind` is `'read'` or `'write'`. A write changes stored data.
- Optional flags: `auth: 'public'` (callable signed out: sign-in, setup, licence status,
  appearance, ping); `allowWhenReadOnly: true` (a write still allowed after the licence
  lapses: licence entry, backups, appearance, sign-out, exports); `audited: false` (a write whose
  changes deliberately stay out of the audit log: sessions and sign-in history, this PC's
  preferences).
- `src/shared/ipc/contract.ts` composes every domain into `ApiContract` and `CHANNELS`; the
  scaffold pre-wires all domains, so a domain only edits its own file.

### Events — `src/shared/ipc/events.ts`

Main → renderer pushes (`notifications.changed`, `licence.changed`, `session.ended`,
`appearance.osChanged`, …) are declared in one `ApiEvents` interface, each with its payload.

### The bridge — `src/preload/index.ts`

Exposes exactly this, via `contextBridge`, as `window.aeterna`:

```ts
invoke<C extends Channel>(channel: C, req: Req<C>): Promise<Result<Res<C>>>
on<E extends EventName>(event: E, listener: (payload: ApiEvents[E]) => void): () => void
addDropped(req: AddDroppedRequest, files: readonly File[]): Promise<Result<Res<'files.addDropped'>>>
info: { platform: NodeJS.Platform; versions: { app: string; electron: string } }
```

It refuses any channel or event not in `CHANNELS` / `EVENTS`, and any channel in `BRIDGE_ONLY`:
the paths of dropped files are read and sent by `addDropped` alone. Nothing else is exposed.

### The registry — `src/main/ipc/registry.ts`

```ts
handle('clients.update', (req, ctx) => updateClient(ctx.db, ctx.actor, req.id, req.values))
```

The registry does, for every call, in this order: check the channel exists; resolve the
session bound to the calling window (the renderer never holds a token); refuse with
`unauthenticated` unless the channel is `public`; refuse writes with `read_only` when the
licence gate says so, unless `allowWhenReadOnly`; run the handler; turn a thrown
`UserFacingError(code, message, field?)` into its `Result`, and anything else into
`internal` with the detail logged (never sent). Handlers are plain functions of
`(req, ctx)`; `ctx` gives `db`, `actor` (signed-in user, or `null` on public channels),
`requireActor()`, `now()` and `emit(event, payload)`.

Each domain exports `registerXxxHandlers()` from `src/main/ipc/<domain>.ts`;
`src/main/ipc/register-all.ts` calls them all, pre-wired.

### Renderer access — `src/renderer/src/lib/api.ts`

- `invoke(channel, req)` → `Result`.
- `useApiQuery(channel, req, options?)` and `useApiMutation(channel, options?)` wrap
  @tanstack/react-query. Query keys are `[channel, req]`. A mutation invalidates the queries
  it names (`invalidates: ['clients.list', 'dashboard.summary']`).
- Screens never touch `window.aeterna` directly.
- `App.tsx` sends the person back to sign-in when any query or save is refused as
  `unauthenticated`, and re-reads every query on `licence.changed` (read-only began or ended).
- Opened at `#/unlock` (by the backup domain's start-up hook, before the database is open), the
  page is `components/recovery/UnlockApp.tsx` instead of the app.
- Where `window.aeterna` is absent (the browser demo), `lib/api.ts` uses the demo backend in
  `src/renderer/src/demo/`. The app code is the same either way.

## Main process

### Start-up — `src/main/index.ts` and `src/main/startup/`

Nine steps, in this order, each logged to `logs/startup.log` in the data folder; a failed step
shows a plain-language error window with the log path and does not continue:

1. Single-instance lock and the Windows app ID.
2. Data folder (`app.getPath('appData')/AETERNA CRM`, or `AETERNA_DATA_DIR` for tests and
   smoke runs), moving data left by earlier builds.
3. Database: a restore staged by the last run swapped in, the key (or, when the key file is
   missing, damaged or wrong, the key from the recovery sheet), open, integrity check,
   migrations (`src/main/startup/database.ts`, with the backup domain's hooks in
   `src/main/backup/startup.ts`). It ends by building the closing controller
   (`buildAutoClose()`, `src/main/startup/auto-close.ts`): from then on `setDb` holds the database
   gate's handle (`src/main/db/gate.ts`), one object for the life of the app, open or closed. With a
   `keep-open` file in the data folder there is no controller and the raw connection stays.
4. One-time conversion of values encrypted under the old scheme (if any).
5. Licence (`startLicence()`, which may be async).
6. Every handler group (`registerAllHandlers()`); `installIpc` is given the controller's gate,
   which `dispatch` asks before each call.
7. Wiring report: any channel in `CHANNELS` without a handler is logged (and fails tests).
8. Main window.
9. Background jobs: deadline and notification checks, Companies House checks, scheduled
   backups, licence reminders. A domain registers its jobs with `registerJob()` (`src/main/jobs.ts`)
   from its own `registerXxxHandlers()`; step 9 asks the controller to start them (every job while
   nobody is on record; otherwise the theme listener alone until the first sign-in), and they never
   run in tests.

**The data closes after the last sign-out** (07 §53, `04_TRD.md` §9.18). The controller
(`src/main/app/auto-close.ts`) closes the practice's data three seconds after the last session ends,
once a person is on record and nothing holds the database (`heldWhile` in `db/gate.ts`: every
`dispatch` call, job run, HMRC look, Companies House check and model download holds it). It takes a
copy of the signed-out answers for the sign-in screen, stops the jobs but the theme listener,
checkpoints, closes and forgets the keys held in memory. A sign-in opens it again; the backup check
opens it for a due automatic backup. Anything that reads or writes across an `await` outside those
holds must take a hold of its own. At quit, `will-quit` tells the controller first.

The window: `contextIsolation: true`, `sandbox: true`, `nodeIntegration: false`, `webSecurity`
on, a strict CSP in `index.html`, navigation and new windows blocked, external links opened
only for the allow-list in `src/main/app/external-links.ts` (`https:` hosts `gov.uk`, `ollama.com`,
`bitopi.co.uk` and `login.microsoftonline.com`, each with its subdomains, so Companies House's
`*.gov.uk` sites are covered; `https://wa.me/`; and `mailto:`). Only the exact app page (`index.html` with any `#route`) counts as the app, for
navigation and for IPC. Every other webContents (a print window, the start-up error window) refuses
pop-ups and navigation. A page that crashes is reloaded, at most three times a minute.
`backgroundColor` matches the saved theme so there is no white flash. No developer tools or Reload
menu in packaged builds.

Title bar: the window has no native title bar (`titleBarStyle: 'hidden'`). The renderer draws its
own (`components/layout/TitleBar.tsx`) as the drag region. On Windows and Linux the system's own
minimise, maximise and close buttons are kept through `titleBarOverlay` over the top-right corner,
recoloured with the theme (`applyWindowTheme()`), so snap layouts and keyboard behaviour stay the
system's; the page leaves room for them with `env(titlebar-area-*)`. macOS keeps its traffic lights
(`hiddenInset`). No IPC is needed for window controls.

### Database — `src/main/db/`

- `better-sqlite3-multiple-ciphers`, opened with `cipher = 'sqlcipher'`, `legacy = 4`, the
  per-install key from `database-key.json` beside the database (32 random bytes, hex). Then
  `journal_mode = WAL`, `foreign_keys = ON`, `busy_timeout = 5000`, `synchronous = NORMAL`.
- A database that cannot be opened (wrong key, missing key file, corrupt file) is **never**
  renamed, emptied or replaced: start-up stops with an explanation (`DatabaseOpenError.reason`
  says which). Only a file that opens but fails `quick_check` (a damage report, or SQLITE_CORRUPT /
  SQLITE_NOTADB from the check) is set aside, with its `-wal` and `-shm`, all or none; a check that
  can't run because the file is busy or locked stops start-up with nothing changed. A `-wal` file
  without its database is never joined to a new one, and never gets a new key. A key file is
  written only where none exists (`createDatabaseKey()`, `writeDatabaseKey()`).
- `getDb()` returns the gate's handle (the raw connection with `keep-open`); services take `db` as
  a parameter so tests can pass an in-memory one, itself reached through a gate's handle
  (`tests/helpers/db.ts`). Never keep a statement or transaction between calls: the connection
  behind the handle is replaced at each opening.
- Migrations are the only schema source: each exports `{ id: 'NNNN_name', up(db, log) }` (`log`
  is `migrate()`'s logger, which most ignore; with `foreignKeys: 'off'` for a table rebuild, which
  then has every key checked before it commits).
  Core's is `src/main/db/migrations/0001_core.ts`; each domain keeps its own in
  `src/main/db/migrations/<range>_<domain>/` (e.g. `0400_clients/0401_registers.ts`), listed in that
  folder's `index.ts`, and `migrations/index.ts` composes the folders. They are applied in id order,
  each inside a transaction, and recorded in `schema_migrations`; a database migrated by a newer
  version is refused, unchanged. A migration never drops user data.
- Number ranges, one per domain (see `docs/DOMAINS.md`): `0001` core, `0100` auth, `0200`
  licence, `0300` backup and system, `0400` clients, `0500` compliance, `0600` work and
  billing, `0700` AML and issues, `0800` communications and documents, `0900` references and
  vault, `1000` import, `1100` insights, `1150` analytics, `1200` integrations: Companies House, the assistant and HMRC. A domain's tables may
  reference core tables and lower-numbered domains only.
- Money is whole pence, `INTEGER`, columns named `*_pence`. Dates are `TEXT`: civil dates
  `YYYY-MM-DD`, instants ISO 8601 UTC. Booleans are `INTEGER` 0/1. Rows carry
  `created_at`, except the tables `docs/05_Schema.md` §3.2 lists (they keep their own time column),
  and `updated_at` where rows change.
- Sensitive values (NINO, Companies House auth code, ID document numbers) are encrypted with
  `src/main/security/field-crypto.ts` (AES-256-GCM, key derived from the database key with
  HKDF), stored as `v1:<base64>`, in columns named `*_enc`.

### Tables — `docs/05_Schema.md` §6

The tables, their columns, keys and indexes are described in `docs/05_Schema.md` §6, which
`tests/docs/schema-doc.test.ts` keeps in step with the generated `src/main/db/schema.generated.ts`;
read it before writing SQL. `clients.id` is the key every client-linked table references
(`client_id INTEGER NOT NULL REFERENCES clients(id)`); `clients.code` (`CL0001`) is the
human-facing code, changeable but never empty.

### Access, audit and issues — `src/main/access/`

- `policy.ts`: `requireRole(actor, 'manager')` (partner ≥ manager ≥ staff),
  `assertClientAccess(db, actor, clientId)`, and `clientScopeSql(actor, alias)` for list
  queries. Staff see and change only clients assigned to them (and those clients' records);
  managers and partners see everything; only partners delete records the practice must keep
  (invoices, receipts, HMRC submissions, AML records, documents, WIP).
- `audit.ts`: `recordChange(db, actor, { action, entity, entityId, clientId?, before?, after? })`
  — call it in the same transaction as every write. Rows are hash-chained (`prev_hash`,
  `hash` = SHA-256 of the previous hash and the canonical row), and the newest entry is kept in
  `app_meta` (`audit_head`), so edits, removals (the newest ones included) and additions made
  outside the app show up in Security. The registry notices a write channel that changed rows
  without an audit entry (logged in the app; a failure in `createTestIpc`); the few writes that
  deliberately aren't audited say `audited: false` in their flags (sign-in, sign-out, appearance).
- `issues.ts`: `raiseIssue(db, {...dedupeKey})` and `resolveIssue(db, dedupeKey)` for the data
  issue register (references that fail their check, import findings, migration repairs).
- `notify.ts`: `notify(db, {...})` adds to the notification table with a `subjectKey`, so a
  notification is marked done automatically once its subject is dealt with.

### Errors

Throw `new UserFacingError('invalid', 'Enter a company number of 8 characters.', 'company_number')`
for anything a person can fix. Let programming errors throw; the registry logs them.

## Shared domain logic — `src/shared/domain/`

Pure functions, used by main (truth) and renderer (instant feedback), fully unit-tested:
`money.ts` (pence parse and format), `dates.ts` (civil dates in UK time, no UTC slips),
`references.ts` (UTR, NINO, VAT, company number with every prefix, PAYE, Accounts Office,
CIS, EORI…: format and check-digit checks returning a note, never refusing), `client-status.ts`
(current versus "no longer clients": Former client, Ceased, Dissolved, or dissolved at
Companies House), `deadlines.ts` (statutory due-date rules), `vat-stagger.ts` (a VAT periods
text read as a stagger: months in any order, "stagger N" or a bare N; an ambiguous or unreadable
text is named as such, never guessed), `clients.ts` (client types,
services and fees, register choices, tax years and year ends, field checks; its types passed on by
`contracts/clients.ts`), `aml.ts` (AML check kinds, risk levels and review dates, outcomes,
retention, a client's AML standing, data issue statuses and sources, the audit log's words;
its types passed on by `contracts/aml.ts`), `auth.ts` (how a refused sign-in is named, the firm's
fields and reference checks, setup steps, password and username rules, idle and lockout
choices, second-factor and invitation codes, role descriptions; its types passed on by
`contracts/auth.ts`), `comms.ts` (communication channels, directions and statuses, follow-up
states, limits, merge fields and filling them, template keys and the built-in templates, the
WhatsApp number rule, email methods, conversation filters, document categories; its types passed on by
`contracts/comms.ts`, which also writes out `DEFAULT_TEMPLATES`, the list the released migration 0801
seeds from by that path, and `comms.ts` hands it on), `work.ts` (task statuses, priorities and groups and when a task is due,
list limits, work-in-progress kinds and views, reading and writing time, invoice kinds,
statuses, VAT rates, standings and filters, receipt methods, billing limits, invoice numbers
and the prefix rule; its types passed on by `contracts/work.ts`), `companies-house.ts` (the Companies
House streams and the kinds of change the watch notices, company numbers, red-flag statuses, the
words for company types, officer roles, PSC kinds and natures of control, the fields an update
from the register can change; its types passed on by `contracts/integrations.ts`), `recovery.ts` (the daily
backup's time and its half-hour choices, the recovery sheet's codec: its alphabet, groups and
check characters, reading a typed key back and naming the group with a slip, fingerprints;
its types passed on by `contracts/backup.ts`), `licence-keys.ts` (a licence key's alphabet and lengths,
reading typed key text, its groups of 8, the shape of a key box and the sentence for one that
can't hold a whole key, a key found in pasted text, day counts and whose licence this is, file
names that carry the licence holder's name; its types passed on by `contracts/licence.ts`).

## Renderer

### Structure

```
src/renderer/src/main.tsx · App.tsx
lib/            api.ts, format.ts, hooks
theme/          ThemeProvider, palettes applied as CSS variables, useTheme()
components/ui/  the glass design system (below)
components/layout/  AppShell, Sidebar, TitleBar, CommandPalette (Ctrl+K), NotificationBell slot
navigation/     routes.ts (every route, pre-wired), nav.ts (sidebar groups), router store
screens/<area>/ one folder per area
stores/         app-wide zustand stores (session, router); a screen's own store sits beside it
demo/           browser demo backend (no Electron)
styles/         index.css (tokens), glass.css
```

Routing is an in-app store: `navigate('clientFile', { clientId: 42 })`, back and forward,
last route remembered per user. Every route is declared once in `navigation/routes.ts` with id,
title, group, icon, minimum role and a lazily loaded screen.

Each screen is split into a presenter (`*View.tsx`, JSX only, visual hooks only: OD-2 strict),
a screen hook (`use<Screen>.ts`, which owns queries, mutations, form and UI state and the screen's
own store) and a container (the default export, which picks the loading, problem, empty or view
state). A screen's store sits beside its hook (`screens/<area>/…State.ts`) and is never imported by
a presenter. `WriteButton` and `ReadOnlyNote` are small containers and stay connected. The full
rules are in `docs/03_UI_Spec.md` §7.1.

### The design system — `components/ui/`

Screens use these and nothing else for surfaces and controls, so the theme reaches everything:

`GlassPanel` / `GlassCard` (surfaces, with `tone`, `padding`, `interactive`), `GlassButton`
(`variant: primary | secondary | ghost | danger`, `size`, `icon`, `loading`), `GlassBadge`
(`tone: neutral | accent | success | warning | danger | info`), `GlassModal` / `Dialog`
(focus trap, Escape, labelled, nested-safe), `GlassTable` (sortable columns, row click, sticky
header, keyboard row navigation, empty state), `Field`, `TextInput`, `TextArea`, `Select`,
`DateInput`, `MoneyInput`, `Checkbox`, `Toggle`, `Segmented`, `Tabs`, `SearchInput`,
`PageHeader` (title, subtitle, actions), `StatTile`, `EmptyState`, `Loading`, `LoadProblem`
(message + Try again), `Tooltip`, `Avatar`, `ProgressRing`, `Kbd`, `RadioCards` (choice cards),
`Amount` (money: tabular, small £, negatives in brackets), `Reference` (slashed zero) and
`Skeleton`. `theme/` adds `ThemeScope` (a subtree in another palette), `useReducedMotion()` and
`useFullEffects()`.

Asking before going ahead and short messages are app-wide stores, not part of `components/ui`'s
index: `useConfirm()` and `confirmAction()` come from `stores/confirm` (never `window.confirm`),
and `toast` (success, info, warning, error) from `stores/toast`. `components/layout/ConfirmHost`
and `Toaster`, mounted once in `App`, read them and draw them with `ConfirmDialog` and
`ToastStack` from `components/ui` (OD-121 (a)).

Every interactive element has a visible focus ring and an accessible name. Respect
`prefers-reduced-motion` and the app's own "Reduce motion" setting.

### Theme

Three modes — Day, Night and Auto (follows Windows) — and colour themes, Burgundy & Slate by
default. A theme is pure data in `src/shared/theme/palettes.ts` (main uses it for the window
background); the renderer writes it to CSS variables on `<html data-mode data-palette>`, and
Tailwind colours read those variables (`rgb(var(--accent) / <alpha-value>)`), so no component
hard-codes a colour. Each palette defines, for day and night: backdrop gradient, glass surface
and border, text levels, accent and accent-2, semantic colours, focus ring, and a validated
categorical chart palette. Settings → Appearance changes mode, colour theme, effects level
(Full / Balanced / Lite — Lite lowers the blur to 10px and turns off grain for modest PCs; blur is off
only under Reduce transparency), reduce motion and reduce
transparency; the choice is saved for the user on this PC.

### Copy and UX rules

- Sentence case, plain words, UK spelling. Buttons say what they do ("Mark filed").
- Every screen that loads data shows `Loading`, `EmptyState` (with the next step) or
  `LoadProblem` (with Try again) — never a blank panel or an endless spinner.
- Destructive actions confirm with `useConfirm()`, naming what goes.
- Forms validate as you type with the shared checks; references that fail a check are saved
  with a warning and flagged, never refused.
- Numbers: money `£1,250.00`, counts with thousands separators, dates `20 Oct 2026`.
- Keyboard: everything reachable by Tab, Escape closes, Enter submits, Ctrl+K opens Go to….

## Testing

- `tests/main/**`: services against `createTestDb()` (`tests/helpers/db.ts`: in-memory,
  every migration applied, a partner, a manager and a staff user seeded) with
  `actorFor('partner' | 'manager' | 'staff')`.
- `tests/shared/**`: pure logic, table-driven.
- `tests/renderer/**`: pure renderer logic; component tests with jsdom and Testing Library
  where behaviour matters (dialogs, forms). A DOM test starts with `// @vitest-environment jsdom`.
- `tests/helpers/ipc.ts`: `createTestIpc(db)` calls channels through the real registry (session,
  public, read-only checks and error handling), with `signInAs(role)`.
- `tests/contract.test.ts`: every channel in `CHANNELS` has a handler, every handler a
  channel, flags are valid. That every write audits is checked on each call through
  `createTestIpc` (above), so a domain's own handler tests catch a missing `recordChange()`.
- `tests/main/access-matrix.test.ts`: every channel classified for client access (public, no
  client data, client-scoped), a public or no-client-data one by its entry in `ACCESS`, a
  client-scoped one by the `proveClientScoping()` fixture that proves it (`tests/helpers/access.ts`,
  `tests/main/access/`); the pending list of client-scoped channels no fixture proves is empty
  since P1.47d (baseline 0), so a client-scoped channel without a fixture fails.
- `tests/renderer/slots.test.tsx`: every route's screen, settings section, client-file tab and
  setup step loads and draws.
- `e2e/`: Playwright `_electron` smoke over every route in Day and Night, then every client-file
  tab and settings section.

Every new service gets tests in the same change. Tests never use real client data.

## Git

Commit small, working steps with clear messages. Never commit `node_modules`, `out/`,
`release/`, a database, `database-key.json`, a licence signing key or a workbook. The one
exception is the development signing key in `tools/licence-generator/dev/`, committed on purpose:
only unpackaged builds trust it, and an installed app never does.
