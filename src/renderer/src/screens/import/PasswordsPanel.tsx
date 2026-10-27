/**
 * Loading the workbook's Credentials sheet into the vault: a preview with
 * one outcome per row and never a password, permission recorded in one step
 * for the clients waiting on it, then Load, which stores exactly what was
 * previewed through the references domain. Owned by the import domain.
 */
import { useState } from 'react'
import { KeyRound, LockKeyhole, ShieldCheck, Upload } from 'lucide-react'
import type { ImportPasswordsPreview } from '@shared/contracts/import'
import { WORKBOOK_OUTCOME_LABELS, type WorkbookLoginOutcome, type WorkbookLoginPreviewRow } from '@shared/contracts/references'
import { CONSENT_METHODS, CONSENT_METHOD_LABELS, LOGIN_FLAG_LABELS, type ConsentMethod } from '@shared/domain/reference-types'
import { todayInLondon } from '@shared/domain/dates'
import { Banner } from '@renderer/components/system/Banner'
import { WriteButton } from '@renderer/components/licence/WriteButton'
import { DateInput, Field, GlassBadge, GlassButton, GlassTable, Select, TextInput, toast, useConfirm, type Column } from '@renderer/components/ui'
import { call, errorMessage, useApiMutation } from '@renderer/lib/api'
import { plural } from '@renderer/lib/format'
import { navigate } from '@renderer/stores/router'
import { QuietEmpty } from '@renderer/screens/clients/kit/ui'
import { VAULT_QUERIES, VaultUnlock } from '@renderer/screens/practice/kit'
import { n } from './kit'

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

export function PasswordsPanel({ token, compact = false }: { token: string; compact?: boolean }): JSX.Element {
  const [preview, setPreview] = useState<ImportPasswordsPreview | null>(null)
  const [busy, setBusy] = useState<'preview' | 'load' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loaded, setLoaded] = useState<{ loaded: number; withPassword: number } | null>(null)
  const confirm = useConfirm()

  const read = async (): Promise<void> => {
    setError(null)
    setBusy('preview')
    try {
      setPreview(await call('import.previewPasswords', { token }))
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(null)
    }
  }

  const load = async (): Promise<void> => {
    if (!preview) return
    const toLoad = preview.preview.counts.load
    const yes = await confirm({ title: `Load ${plural(toLoad, 'login')} into the vault?`, body: 'Each is stored through the vault like one added by hand, sealed under the passphrase, and recorded in the audit log. Passwords are never shown.', confirmLabel: 'Load them' })
    if (!yes) return
    setError(null)
    setBusy('load')
    try {
      const r = await call('import.loadPasswords', { token, fingerprint: preview.preview.fingerprint })
      setLoaded(r)
      toast.success('The passwords were loaded into the vault', { description: `${plural(r.loaded, 'login')}, ${n(r.withPassword)} with a password.` })
      setPreview(await call('import.previewPasswords', { token }))
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(null)
    }
  }

  if (!preview) {
    return (
      <div className="flex flex-col gap-3">
        <p className="text-[13px] leading-5 text-fg-muted">The Credentials sheet is read again and each row given an outcome: stored, already there, waiting for the client’s permission, or not matched. Nothing is stored until Load.</p>
        {error && <Banner tone="danger" icon={KeyRound} label="Passwords problem" title={error} />}
        <div>
          <GlassButton icon={KeyRound} loading={busy === 'preview'} onClick={() => void read()} data-testid="passwords-preview">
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

      {!v.setUp && <Banner tone="warning" icon={LockKeyhole} label="Vault not set up" title="The vault hasn’t been set up yet" body="A partner sets it up once, with a passphrase, in Settings → Vault. The passwords can be loaded afterwards from Settings → Import." actions={<GlassButton size="sm" onClick={() => navigate('settings', { section: 'vault' })}>Open Settings → Vault</GlassButton>} />}
      {v.setUp && !p.switchOn && p.counts.switch_off > 0 && (
        <Banner tone="info" icon={ShieldCheck} label="Government sign-ins switched off" title="Storing HMRC and GOV.UK sign-ins is switched off for this practice" body="A partner can switch it on in Settings → Vault; those rows are left out until then." actions={<GlassButton size="sm" onClick={() => navigate('settings', { section: 'vault' })}>Open Settings → Vault</GlassButton>} />
      )}
      {v.setUp && !v.unlocked && p.counts.load > 0 && p.passwordRows > 0 && (
        <div className="hairline rounded-xl border p-4">
          <p className="mb-2 text-sm font-medium text-fg">Unlock the vault to load the passwords</p>
          <VaultUnlock status={v} compact onUnlocked={() => void read()} />
        </div>
      )}
      {p.clientsNeedingPermission.length > 0 && <Permission preview={preview} onRecorded={() => void read()} />}

      {rows.length ? <GlassTable caption="The Credentials sheet, row by row" columns={columns} rows={rows} rowKey={(r) => r.index} initialSort={null} stickyHeader={false} dense maxHeight={compact ? '18rem' : '28rem'} /> : <QuietEmpty icon={KeyRound} title="The Credentials sheet holds no logins" body="Nothing to load." />}

      {error && <Banner tone="danger" icon={KeyRound} label="Passwords problem" title={error} />}
      {loaded && (
        <p className="text-[13px] leading-5 text-success" role="status">
          Loaded {plural(loaded.loaded, 'login')} ({n(loaded.withPassword)} with a password) into the vault.
        </p>
      )}
      <div className="flex flex-wrap items-center gap-3">
        <WriteButton variant="primary" icon={Upload} loading={busy === 'load'} disabled={busy !== null || p.counts.load === 0 || (p.passwordRows > 0 && !v.unlocked)} onClick={() => void load()} data-testid="passwords-load">
          {p.counts.load ? `Load ${plural(p.counts.load, 'login')}` : 'Nothing to load'}
        </WriteButton>
        <GlassButton variant="ghost" loading={busy === 'preview'} onClick={() => void read()}>
          Preview again
        </GlassButton>
      </div>
    </div>
  )
}

/** Permission in one step for the clients whose government sign-ins wait on it (a partner). */
function Permission({ preview, onRecorded }: { preview: ImportPasswordsPreview; onRecorded: () => void }): JSX.Element {
  const waiting = preview.preview.clientsNeedingPermission
  const [givenOn, setGivenOn] = useState<string | null>(todayInLondon())
  const [method, setMethod] = useState<ConsentMethod>('signed_agreement')
  const [evidence, setEvidence] = useState('')
  const [problem, setProblem] = useState<string | null>(null)
  const record = useApiMutation('vault.recordConsents', {
    invalidates: VAULT_QUERIES,
    onSuccess: (r) => {
      toast.success(`Permission recorded for ${plural(r.recorded, 'client')}`, { description: r.alreadyOnRecord ? `${plural(r.alreadyOnRecord, 'client')} already had it on record.` : undefined })
      onRecorded()
    },
    onError: (err) => setProblem(err.message)
  })
  return (
    <form
      className="hairline rounded-xl border p-4"
      data-testid="passwords-permission"
      onSubmit={(e) => {
        e.preventDefault()
        if (!givenOn) {
          setProblem('Enter the date the permission was given.')
          return
        }
        setProblem(null)
        record.mutate({ clientIds: waiting.map((c) => c.id), givenOn, method, evidence: evidence || null, scope: 'Government sign-ins from the master workbook' })
      }}
    >
      <p className="text-sm font-medium text-fg">
        {plural(waiting.length, 'client')} waiting for permission: {waiting.map((c) => `${c.name} (${plural(c.logins, 'login')})`).join(', ')}
      </p>
      <p className="mt-0.5 text-[13px] leading-5 text-fg-muted">A client’s HMRC and GOV.UK sign-ins are held only with their written permission on record. Record it here in one step for all of them, with how it was given.</p>
      <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-3">
        <Field label="Given on" required>
          <DateInput value={givenOn} onChange={setGivenOn} max={todayInLondon()} />
        </Field>
        <Field label="How">
          <Select value={method} onChange={setMethod} options={CONSENT_METHODS.map((m) => ({ value: m, label: CONSENT_METHOD_LABELS[m] }))} />
        </Field>
        <Field label="Where the evidence is" optional>
          <TextInput value={evidence} onChange={(e) => setEvidence(e.target.value)} placeholder="Permissions folder, 2026" maxLength={300} />
        </Field>
      </div>
      {problem && (
        <p role="alert" className="mt-3 text-[13px] text-danger">
          {problem}
        </p>
      )}
      <div className="mt-3">
        <WriteButton type="submit" icon={ShieldCheck} loading={record.isPending} data-testid="passwords-record-permission">
          Record permission for {plural(waiting.length, 'client')}
        </WriteButton>
      </div>
    </form>
  )
}
