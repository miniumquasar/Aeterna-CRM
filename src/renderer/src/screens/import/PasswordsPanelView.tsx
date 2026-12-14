/**
 * The workbook's passwords under the import, drawn: a first line naming the
 * two gates (the practice's switch and each client's permission, 07 §17.2),
 * Preview, then the count of each outcome, the Credentials sheet row by row
 * (never a password), the vault's state, permission in one step for the
 * clients waiting on it, and Load. Visual only (CLAUDE.md, State Separation;
 * 03_UI_Spec §7.1): everything it shows and does comes from
 * usePasswordsPanel(). Owned by the import domain.
 */
import { KeyRound, LockKeyhole, ShieldCheck, Upload } from 'lucide-react'
import type { ImportPasswordsPreview } from '@shared/contracts/import'
import { WORKBOOK_OUTCOME_LABELS, type WorkbookLoginOutcome, type WorkbookLoginPreviewRow } from '@shared/contracts/references'
import { CONSENT_METHODS, CONSENT_METHOD_LABELS, LOGIN_FLAG_LABELS } from '@shared/domain/reference-types'
import { todayInLondon } from '@shared/domain/dates'
import { Banner } from '@renderer/components/system/Banner'
import { WriteButton } from '@renderer/components/licence/WriteButton'
import { DateInput, Field, GlassBadge, GlassButton, GlassTable, Select, TextInput, type Column } from '@renderer/components/ui'
import { plural } from '@renderer/lib/format'
import { QuietEmpty } from '@renderer/screens/clients/kit/ui'
import { VaultUnlock } from '@renderer/screens/practice/kit'
import { n } from './kit'
import type { PasswordsPanelState, PasswordsPermission } from './usePasswordsPanel'

const OUTCOME_TONE: Record<WorkbookLoginOutcome, 'success' | 'neutral' | 'warning' | 'danger' | 'info'> = {
  load: 'success',
  stored: 'neutral',
  needs_permission: 'warning',
  switch_off: 'danger',
  unknown_client: 'danger',
  duplicate: 'info'
}

/** The outcomes as the count tiles name them, short. */
const OUTCOME_SHORT: Record<WorkbookLoginOutcome, string> = {
  load: 'To load',
  stored: 'Already stored',
  needs_permission: 'Need permission',
  switch_off: 'Switch is off',
  unknown_client: 'No client matched',
  duplicate: 'Repeated rows'
}

const columns: Array<Column<WorkbookLoginPreviewRow>> = [
  { id: 'cred', header: 'Row', width: '7rem', cell: (r) => <span className="ref-figures">{r.credId}</span>, sortValue: (r) => r.credId },
  { id: 'client', header: 'Client', cell: (r) => (r.client ? `${r.client.name} (${r.client.code})` : <span className="text-fg-muted">{r.clientRef ?? 'No client'}</span>), sortValue: (r) => r.client?.name ?? '' },
  { id: 'platform', header: 'System', width: '13rem', cell: (r) => r.platform, sortValue: (r) => r.platform },
  { id: 'login', header: 'User ID', width: '11rem', hideBelow: 'lg', cell: (r) => (r.loginId ? <span className="ref-figures truncate">{r.loginId}</span> : <span className="text-fg-subtle">—</span>) },
  { id: 'flags', header: 'Flags', width: '10rem', hideBelow: 'lg', cell: (r) => (r.flags.length ? r.flags.map((f) => LOGIN_FLAG_LABELS[f]).join(', ') : <span className="text-fg-subtle">—</span>) },
  { id: 'outcome', header: 'Outcome', width: '14rem', cell: (r) => <GlassBadge tone={OUTCOME_TONE[r.outcome]} dot size="sm">{WORKBOOK_OUTCOME_LABELS[r.outcome]}</GlassBadge>, sortValue: (r) => r.outcome }
]

export type PasswordsPanelViewProps = PasswordsPanelState & { compact?: boolean }

export function PasswordsPanelView({ preview, busy, error, loaded, read, load, openVault, permission, compact = false }: PasswordsPanelViewProps): JSX.Element {
  if (!preview) {
    return (
      <div className="flex flex-col gap-3">
        <p className="text-[13px] leading-5 text-fg-muted">Logins are loaded into the vault, after this practice’s switch is on and each client’s permission is on record. Both can be done here.</p>
        {error && <Banner tone="danger" icon={KeyRound} label="Passwords problem" title={error} />}
        <div>
          <GlassButton icon={KeyRound} loading={busy === 'preview'} onClick={read} data-testid="passwords-preview">
            Preview the passwords
          </GlassButton>
        </div>
      </div>
    )
  }

  const p = preview.preview
  const v = preview.vault
  const rows = p.rows
  return (
    <div className="flex flex-col gap-4" data-testid="passwords-panel">
      <div className={compact ? 'grid grid-cols-2 gap-2' : 'grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6'}>
        {(Object.keys(WORKBOOK_OUTCOME_LABELS) as WorkbookLoginOutcome[]).map((o) => (
          <div key={o} className="hairline rounded-xl border px-3 py-2">
            <p className="text-[11px] font-semibold uppercase tracking-[0.08em] text-fg-muted" title={WORKBOOK_OUTCOME_LABELS[o]}>
              {OUTCOME_SHORT[o]}
            </p>
            <p className={`tabular mt-0.5 text-lg font-semibold ${p.counts[o] ? 'text-fg' : 'text-fg-subtle'}`}>{n(p.counts[o])}</p>
          </div>
        ))}
      </div>
      <p className="text-[13px] leading-5 text-fg-muted">
        {n(p.rowsRead)} rows read, {n(p.passwordRows)} with a password.
        {p.flagged.no_password > 0 && ` ${plural(p.flagged.no_password, 'login')} without a password (flagged, not refused).`}
        {p.flagged.no_user_id > 0 && ` ${plural(p.flagged.no_user_id, 'password')} without a user ID.`}
        {preview.unmatchedClientIds.length > 0 && ` Rows for ${preview.unmatchedClientIds.join(', ')} match no client here.`}
      </p>

      {!v.setUp && <Banner tone="warning" icon={LockKeyhole} label="Vault not set up" title="The vault hasn’t been set up yet" body="A partner sets it up once, with a passphrase, in Settings → Vault. The passwords can be loaded afterwards from Settings → Import." actions={<GlassButton size="sm" onClick={openVault}>Open Settings → Vault</GlassButton>} />}
      {v.setUp && !p.switchOn && p.counts.switch_off > 0 && (
        <Banner tone="info" icon={ShieldCheck} label="Government sign-ins switched off" title="Storing HMRC and GOV.UK sign-ins is switched off for this practice" body="A partner can switch it on in Settings → Vault; those rows are left out until then." actions={<GlassButton size="sm" onClick={openVault}>Open Settings → Vault</GlassButton>} />
      )}
      {v.setUp && !v.unlocked && p.counts.load > 0 && p.passwordRows > 0 && (
        <div className="hairline rounded-xl border p-4">
          <p className="mb-2 text-sm font-medium text-fg">Unlock the vault to load the passwords</p>
          <VaultUnlock status={v} compact onUnlocked={read} />
        </div>
      )}
      {p.clientsNeedingPermission.length > 0 && <Permission preview={preview} permission={permission} />}

      {rows.length ? <GlassTable caption="The Credentials sheet, row by row" columns={columns} rows={rows} rowKey={(r) => r.index} initialSort={null} stickyHeader={false} dense maxHeight={compact ? '18rem' : '28rem'} /> : <QuietEmpty icon={KeyRound} title="The Credentials sheet holds no logins" body="Nothing to load." />}

      {error && <Banner tone="danger" icon={KeyRound} label="Passwords problem" title={error} />}
      {loaded && (
        <p className="text-[13px] leading-5 text-success" role="status">
          Loaded {plural(loaded.loaded, 'login')} ({n(loaded.withPassword)} with a password) into the vault.
        </p>
      )}
      <div className="flex flex-wrap items-center gap-3">
        <WriteButton variant="primary" icon={Upload} loading={busy === 'load'} disabled={busy !== null || p.counts.load === 0 || (p.passwordRows > 0 && !v.unlocked)} onClick={load} data-testid="passwords-load">
          {p.counts.load ? `Load ${plural(p.counts.load, 'login')}` : 'Nothing to load'}
        </WriteButton>
        <GlassButton variant="ghost" loading={busy === 'preview'} onClick={read}>
          Preview again
        </GlassButton>
      </div>
    </div>
  )
}

/** Permission in one step for the clients whose government sign-ins wait on it (a partner). */
function Permission({ preview, permission: f }: { preview: ImportPasswordsPreview; permission: PasswordsPermission }): JSX.Element {
  const waiting = preview.preview.clientsNeedingPermission
  return (
    <form
      className="hairline rounded-xl border p-4"
      data-testid="passwords-permission"
      onSubmit={(e) => {
        e.preventDefault()
        f.submit()
      }}
    >
      <p className="text-sm font-medium text-fg">
        {plural(waiting.length, 'client')} waiting for permission: {waiting.map((c) => `${c.name} (${plural(c.logins, 'login')})`).join(', ')}
      </p>
      <p className="mt-0.5 text-[13px] leading-5 text-fg-muted">A client’s HMRC and GOV.UK sign-ins are held only with their written permission on record. Record it here in one step for all of them, with how it was given.</p>
      <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-3">
        <Field label="Given on" required>
          <DateInput value={f.givenOn} onChange={f.setGivenOn} max={todayInLondon()} />
        </Field>
        <Field label="How">
          <Select value={f.method} onChange={f.setMethod} options={CONSENT_METHODS.map((m) => ({ value: m, label: CONSENT_METHOD_LABELS[m] }))} />
        </Field>
        <Field label="Where the evidence is" optional>
          <TextInput value={f.evidence} onChange={(e) => f.setEvidence(e.target.value)} placeholder="Permissions folder, 2026" maxLength={300} />
        </Field>
      </div>
      {f.problem && (
        <p role="alert" className="mt-3 text-[13px] text-danger">
          {f.problem}
        </p>
      )}
      <div className="mt-3">
        <WriteButton type="submit" icon={ShieldCheck} loading={f.recording} data-testid="passwords-record-permission">
          Record permission for {plural(waiting.length, 'client')}
        </WriteButton>
      </div>
    </form>
  )
}
