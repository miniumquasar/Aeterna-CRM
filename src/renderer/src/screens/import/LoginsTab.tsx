/**
 * Import corrections, the Logins tab (07 §4.2, §8; OD-24 (a)): the
 * workbook's passwords and login IDs, loaded into the vault from the file
 * whenever a partner chooses, and the logins the import held back for want
 * of a client.
 *
 *  - **Choose the workbook…** opens the file dialog; a recognised workbook
 *    gets the existing PasswordsPanel with its token (Preview the
 *    passwords, the outcome of each Credentials row, the vault banners and
 *    VaultUnlock, permission in one step, Load), and nothing else: no
 *    preview of the import and no Import button. A file that isn't the
 *    workbook gets the Import screen's own "Workbook not recognised" banner
 *    and no panel.
 *  - **Logins held with no client**: one row a Credentials row whose
 *    CLIENT_ID names no client here (Row, Client ref, User ID masked,
 *    Expires, Status). **Show** expands a held row to the user ID, the
 *    system, when it was last checked and the workbook's notes, after the
 *    password when main asks for it; **Attach to a client…** opens
 *    AttachHeldDialog for it, after which the next passwords preview
 *    matches the login to that client. The user ID is never drawn until
 *    Show answers, and never copied.
 *
 * Show stays open while read-only (P5.23; 07 §10), so it is a plain button;
 * attaching is refused then, so its button is a WriteButton. Visual only:
 * every call and all state are in useLoginsTab.ts, usePasswordsPanel.ts and
 * useAttachHeld.ts. Owned by the import domain.
 */
import { CircleCheck, Eye, EyeOff, FileSpreadsheet, KeyRound, Link2 } from 'lucide-react'
import type { HeldLoginValue, HeldRow, HeldRowStatus } from '@shared/contracts/import'
import { Banner } from '@renderer/components/system/Banner'
import { ReadOnlyNote } from '@renderer/components/licence/ReadOnlyNote'
import { WriteButton } from '@renderer/components/licence/WriteButton'
import { EmptyState, Fact, GlassBadge, GlassButton, GlassCard, GlassTable, Loading, LoadProblem, Reference, type BadgeTone, type Column } from '@renderer/components/ui'
import { formatDate } from '@renderer/lib/format'
import { AttachHeldDialog } from './AttachHeldDialog'
import { PasswordsPanel } from './PasswordsPanel'
import { sizeWords } from './kit'
import { useLoginsTab, type HeldLoginsReady, type HeldLoginsState, type LoginsWorkbook } from './useLoginsTab'

/** A held row's state, in words and a tone; the words say what the tone means. */
const STATUS: Record<HeldRowStatus, { label: string; tone: BadgeTone }> = {
  held: { label: 'Held', tone: 'warning' },
  attributed: { label: 'Attached', tone: 'success' },
  discarded: { label: 'Discarded', tone: 'neutral' },
  expired: { label: 'Deleted on its date', tone: 'neutral' }
}

const muted = (text: string): JSX.Element => <span className="text-fg-subtle">{text}</span>

export default function LoginsTab(): JSX.Element {
  const l = useLoginsTab()
  return (
    <div className="flex flex-col gap-[var(--gap-section)]">
      <Workbook w={l.workbook} />
      <HeldLogins h={l.held} />
    </div>
  )
}

/** The workbook chosen for its passwords: the chooser, the banner for a file that isn't the workbook, and the passwords panel. */
function Workbook({ w }: { w: LoginsWorkbook }): JSX.Element {
  const file = w.file
  return (
    <GlassCard
      title={file ? file.fileName : 'Choose the workbook'}
      subtitle={file ? `${sizeWords(file.size)}${file.adapter ? ` · read as ${file.adapter.label}` : ''}` : 'The master client workbook (.xlsx). Only its Credentials sheet is read here; nothing is imported.'}
      actions={
        <GlassButton variant={file ? 'secondary' : 'primary'} icon={FileSpreadsheet} loading={w.choosing} onClick={w.choose} data-testid="logins-choose">
          {file ? 'Choose another file…' : 'Choose the workbook…'}
        </GlassButton>
      }
      data-testid="logins-workbook"
    >
      {!file && !w.error && (
        <p className="max-w-3xl text-[13px] leading-5 text-fg-muted">
          Passwords and login IDs stay in the workbook and are loaded into the vault from it whenever you choose, after each client’s permission is on record. The workbook stays where it is; the app only reads it.
        </p>
      )}
      {file && !file.adapter && (
        <Banner
          tone="warning"
          icon={FileSpreadsheet}
          label="Workbook not recognised"
          title="This file isn’t laid out like the master workbook, so it can’t be imported"
          body={`It needs the Clients, Contacts, Deadline_Calendar and Self_Assessment sheets keyed by CLIENT_ID. ${file.sheets.length ? `This file has: ${file.sheets.slice(0, 8).join(', ')}${file.sheets.length > 8 ? '…' : ''}.` : 'No sheets could be read from it.'} Choose the workbook itself, not a copy saved in another format.`}
        />
      )}
      {w.error && <Banner tone="danger" icon={FileSpreadsheet} label="Workbook problem" title={w.error} className={file ? 'mt-3' : undefined} />}
      {file?.adapter && (
        <>
          <ReadOnlyNote what="load the passwords or record permission" className="mb-3" />
          {/* A new file starts the panel afresh, so it never shows another file's rows. */}
          <PasswordsPanel key={file.token} token={file.token} />
        </>
      )}
    </GlassCard>
  )
}

/** The logins the import held back because their CLIENT_ID names no client here. */
function HeldLogins({ h }: { h: HeldLoginsState }): JSX.Element {
  return (
    <GlassCard
      title="Logins held with no client"
      subtitle="Credentials rows whose CLIENT_ID names no client here. Attached to a client, a login is matched to it the next time the workbook’s passwords are previewed."
      data-testid="logins-held"
    >
      <HeldLoginsBody h={h} />
    </GlassCard>
  )
}

function HeldLoginsBody({ h }: { h: HeldLoginsState }): JSX.Element {
  if (h.state === 'loading') return <Loading label="Reading the logins the import held back…" />
  if (h.state === 'error') return <LoadProblem size="sm" title="The held logins couldn’t be read" error={h.error} onRetry={h.retry} retrying={h.retrying} />
  if (h.rows.length === 0) return <EmptyState size="sm" icon={KeyRound} tone="success" title="No logins are held" body="The import held back no login for want of a client." />
  return (
    <div className="flex flex-col gap-3">
      {h.held === 0 && (
        <EmptyState size="sm" icon={CircleCheck} tone="success" title="No logins are held" body="Every one the import held back has been attached, discarded or deleted on its date; the rows below say which." />
      )}
      <GlassTable caption="Logins the import held back" columns={columnsOf(h)} rows={h.rows} rowKey={(r) => r.id} rowLabel={(r) => r.sourceRef} dense />
      {h.attaching && <AttachHeldDialog row={h.attaching} onClose={h.closeAttach} />}
    </div>
  )
}

/** Attach to a client…, for a row still held. */
function AttachButton({ row, h }: { row: HeldRow; h: HeldLoginsReady }): JSX.Element {
  return (
    <WriteButton size="sm" variant="ghost" icon={Link2} onClick={() => h.attach(row.id)} aria-label={`Attach to a client: the login from ${row.sourceRef}`} data-print="hide">
      Attach to a client…
    </WriteButton>
  )
}

/** A shown row: the user ID, the system, when it was last checked and the workbook's notes, Hide, and Attach to a client…. */
function ShownLogin({ row, value, onHide, attach }: { row: HeldRow; value: HeldLoginValue; onHide: () => void; attach: JSX.Element }): JSX.Element {
  return (
    <div className="flex min-w-0 max-w-[24rem] flex-col gap-1.5 py-1.5">
      <dl className="grid gap-1.5">
        <Fact label="User ID">{value.loginId ? <span className="ref-figures break-all">{value.loginId}</span> : muted('None in the workbook')}</Fact>
        <Fact label="System">{value.platform ?? muted('None given')}</Fact>
        <Fact label="Last checked">{value.lastVerified ? formatDate(value.lastVerified) : muted('Not given')}</Fact>
        <Fact label="Notes">{value.notes ?? muted('None')}</Fact>
      </dl>
      <span className="flex flex-wrap items-center gap-1.5">
        <GlassButton size="sm" variant="ghost" icon={EyeOff} onClick={onHide} aria-label={`Hide the user ID from ${row.sourceRef}`}>
          Hide
        </GlassButton>
        {attach}
      </span>
    </div>
  )
}

/** The User ID cell: the masked form, Show and Attach to a client… while held, the value once shown, nothing once gone. */
function LoginCell({ row, h }: { row: HeldRow; h: HeldLoginsReady }): JSX.Element {
  const value = h.shown.get(row.id)
  return (
    <div className="min-w-0" data-testid={`held-login-${row.id}`}>
      {row.status !== 'held' ? (
        muted('No longer held')
      ) : value ? (
        <ShownLogin row={row} value={value} onHide={() => h.hide(row.id)} attach={<AttachButton row={row} h={h} />} />
      ) : (
        <span className="flex min-w-0 flex-wrap items-center gap-1.5">
          {row.masked ? <Reference className="truncate">{row.masked}</Reference> : muted('No user ID can be shown')}
          <GlassButton
            size="sm"
            variant="ghost"
            icon={Eye}
            loading={h.showing === row.id}
            disabled={h.showing !== null && h.showing !== row.id}
            onClick={() => h.show(row.id)}
            aria-label={`Show the user ID from ${row.sourceRef}`}
            data-print="hide"
          >
            Show
          </GlassButton>
          {/* A login needs only its client to be attached, so it is offered whether or not its user ID can be shown. */}
          <AttachButton row={row} h={h} />
        </span>
      )}
    </div>
  )
}

function columnsOf(h: HeldLoginsReady): Column<HeldRow>[] {
  return [
    { id: 'row', header: 'Row', width: '15rem', sortValue: (r) => r.sourceRef, cell: (r) => <Reference className="block truncate text-[13px]">{r.sourceRef}</Reference> },
    { id: 'clientRef', header: 'Client ref', width: '7.5rem', sortValue: (r) => r.clientRef, cell: (r) => (r.clientRef ? <Reference>{r.clientRef}</Reference> : muted('—')) },
    { id: 'login', header: 'User ID', cell: (r) => <LoginCell row={r} h={h} /> },
    { id: 'expires', header: 'Expires', width: '7.5rem', hideBelow: 'md', sortValue: (r) => (r.status === 'held' ? r.expiresOn : null), cell: (r) => (r.status === 'held' ? <span className="tabular text-fg-muted">{formatDate(r.expiresOn)}</span> : muted('—')) },
    { id: 'status', header: 'Status', width: '9rem', sortValue: (r) => r.status, cell: (r) => <GlassBadge size="sm" dot tone={STATUS[r.status].tone}>{STATUS[r.status].label}</GlassBadge> }
  ]
}
