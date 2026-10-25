import { useCallback, useEffect, useState } from 'react'
import { GlassButton } from '@aether/primitives/GlassButton'
import type { SecretField, VaultEntry, VaultStatus } from '@shared/types'
import {
  GOVERNMENT_SIGN_IN_NEEDS_PERMISSION,
  GOVERNMENT_SIGN_IN_NOTICE,
  GOVERNMENT_SIGN_IN_SWITCH_OFF,
  isGovernmentSignIn,
  LOGIN_FLAG_LABELS,
  loginFlags,
  SECRET_FIELDS
} from '@shared/references'
import { call, dangerButton, Field, formatDate, inputClass, Notice, SecretReveal, smallButton } from './ui'
import { confirmAction } from '@renderer/components/ui/Confirm'

const timeOf = (isoTime: string): string => new Date(isoTime).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })

/**
 * The one chance to print the vault passphrase sheet, straight after the vault
 * is set up: the passphrase is only in this screen's memory until "Done".
 */
export function PassphraseSheetOffer({ passphrase, onDone, doneLabel = 'Done' }: { passphrase: string; onDone: () => void; doneLabel?: string }): JSX.Element {
  const [busy, setBusy] = useState(false)
  const [printed, setPrinted] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const print = async (): Promise<void> => {
    setError(null)
    setBusy(true)
    const r = await call(window.api.setup.printVaultSheet(passphrase), setError)
    setBusy(false)
    if (r) setPrinted(true)
  }
  return (
    <div className="space-y-3 rounded-2xl border border-divine/25 bg-divine/[0.05] p-4" data-testid="vault-sheet-offer">
      <p className="max-w-prose text-sm text-white/80">
        <strong className="font-medium text-divine">One chance to print it.</strong> The app forgets the passphrase as soon as you press {doneLabel}. Print the
        passphrase sheet now, seal it in an envelope and keep it in the safe, apart from the recovery sheet — or write it down, or keep it in the
        partners’ password manager.
      </p>
      {error && <Notice tone="error">{error}</Notice>}
      <div className="flex flex-wrap gap-2">
        <GlassButton variant="secondary" size="sm" loading={busy} disabled={printed} onClick={() => void print()} data-testid="vault-sheet-print">
          {printed ? 'Sent to the printer' : 'Print the passphrase sheet…'}
        </GlassButton>
        <GlassButton
          variant="ghost"
          size="sm"
          data-testid="vault-sheet-done"
          onClick={() =>
            void (async () => {
              if (!printed && !(await confirmAction({ title: 'Carry on without printing?', body: 'Make sure the passphrase is written down somewhere safe first: it is never stored, so it can’t be shown again.', confirm: 'Carry on', cancel: 'Go back', tone: 'danger' }))) return
              onDone()
            })()
          }
        >
          {doneLabel}
        </GlassButton>
      </div>
    </div>
  )
}

/** Set up, unlock or lock the vault. */
export function VaultBar({ status, onStatus }: { status: VaultStatus; onStatus: (status: VaultStatus) => void }): JSX.Element {
  const [passphrase, setPassphrase] = useState('')
  const [confirm, setConfirm] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  /** Kept only until the print offer is closed. */
  const [justSetUp, setJustSetUp] = useState<string | null>(null)

  const submit = async (kind: 'setUp' | 'unlock'): Promise<void> => {
    setError(null)
    if (kind === 'setUp' && passphrase !== confirm) {
      setError('The two passphrases don’t match.')
      return
    }
    setBusy(true)
    const next = await call(kind === 'setUp' ? window.api.vault.setUp(passphrase) : window.api.vault.unlock(passphrase), setError)
    setBusy(false)
    if (next) {
      if (kind === 'setUp' && status.isPartner) setJustSetUp(passphrase)
      setPassphrase('')
      setConfirm('')
      onStatus(next)
    }
  }

  if (justSetUp) return <PassphraseSheetOffer passphrase={justSetUp} onDone={() => setJustSetUp(null)} />

  if (!status.setUp) {
    if (!status.canSetUp) return <Notice>The vault hasn’t been set up yet. A partner sets it up once, with a passphrase.</Notice>
    return (
      <div className="space-y-3 rounded-2xl border border-white/10 p-4">
        <p className="max-w-prose text-sm text-white/70">
          Choose a passphrase of at least 12 characters. It isn’t stored anywhere — not in the app, not in any backup — so if it’s lost, the secrets in
          the vault can’t be opened, even after a restore. Write it down and seal it in an envelope kept in the safe, apart from the recovery sheet (or
          keep it in the partners’ password manager), and make sure at least two partners can find it.
        </p>
        <div className="grid gap-3 md:grid-cols-2">
          <Field label="Vault passphrase">
            <input type="password" autoComplete="new-password" className={inputClass} value={passphrase} onChange={(e) => setPassphrase(e.target.value)} />
          </Field>
          <Field label="Type it again" error={error}>
            <input type="password" autoComplete="new-password" className={inputClass} value={confirm} onChange={(e) => setConfirm(e.target.value)} />
          </Field>
        </div>
        <GlassButton variant="primary" size="sm" loading={busy} disabled={passphrase.length < 12} onClick={() => void submit('setUp')}>
          Set up the vault
        </GlassButton>
      </div>
    )
  }

  if (!status.unlocked) {
    if (!status.canManage) return <Notice>The vault is locked. A partner or manager can unlock it.</Notice>
    return (
      <form
        className="flex flex-wrap items-end gap-3 rounded-2xl border border-white/10 p-4"
        onSubmit={(e) => {
          e.preventDefault()
          void submit('unlock')
        }}
      >
        <div className="min-w-[16rem] flex-1">
          <Field label="Vault passphrase" error={error}>
            <input type="password" autoComplete="current-password" className={inputClass} value={passphrase} onChange={(e) => setPassphrase(e.target.value)} />
          </Field>
        </div>
        <GlassButton type="submit" variant="primary" size="sm" loading={busy} disabled={!passphrase}>
          Unlock
        </GlassButton>
      </form>
    )
  }

  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-aether/20 bg-aether/[0.04] px-4 py-3">
      <p className="text-sm text-white/75">Unlocked. It locks itself at {status.locksAt ? timeOf(status.locksAt) : 'once idle'} if not used.</p>
      <button type="button" className={smallButton} onClick={() => void window.api.vault.lock().then(onStatus)}>
        Lock now
      </button>
    </div>
  )
}

/** The practice-wide decision on HMRC and GOV.UK sign-in details. */
export function GovernmentSignInSwitch({ status, onStatus }: { status: VaultStatus; onStatus: (status: VaultStatus) => void }): JSX.Element {
  const [error, setError] = useState<string | null>(null)
  const g = status.governmentSignIn
  const toggle = async (): Promise<void> => {
    const turningOn = !g.allowed
    const ok = turningOn
      ? await confirmAction({ title: 'Allow HMRC and GOV.UK sign-in details to be stored for this practice?', body: 'Client sign-ins will still need the client’s permission on record.', confirm: 'Allow them' })
      : await confirmAction({ title: 'Stop storing new HMRC and GOV.UK sign-in details?', body: 'Anything already stored stays until it is removed or a client withdraws permission.', confirm: 'Stop storing them' })
    if (!ok) return
    const next = await call(window.api.vault.setGovernmentSignIn(turningOn), setError)
    if (next) onStatus(next)
  }
  return (
    <div className="space-y-2 rounded-2xl border border-white/10 p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-white/85">
          HMRC and GOV.UK sign-in details {g.allowed ? <span className="text-amber-200/90">can be stored</span> : <span className="text-white/55">are not stored</span>}
        </p>
        {status.isPartner && (
          <button type="button" className={smallButton} onClick={() => void toggle()}>
            {g.allowed ? 'Switch off' : 'Switch on'}
          </button>
        )}
      </div>
      {g.changedAt && (
        <p className="text-xs text-white/60">
          {g.allowed ? 'Switched on' : 'Switched off'} by {g.changedBy ?? 'a partner'} on {formatDate(g.changedAt)}.
        </p>
      )}
      <p className="max-w-prose text-xs leading-relaxed text-white/50">{GOVERNMENT_SIGN_IN_NOTICE}</p>
      {!status.isPartner && <p className="text-xs text-white/60">Only a partner can change this.</p>}
      {error && <Notice tone="error">{error}</Notice>}
    </div>
  )
}

type SecretDraft = { field: SecretField; label: string; value: string }
type Draft = { id?: number; platform: string; loginId: string; url: string; notes: string; secrets: SecretDraft[] }

const blankSecret = (): SecretDraft => ({ field: 'password', label: '', value: '' })

interface VaultPanelProps {
  owner: 'client' | 'practice'
  clientRef?: string
  /** The client's permission is on record (client logins only). */
  consentOnRecord?: boolean
  /** Change to make the panel reload (e.g. after permission is withdrawn). */
  refreshKey?: number
  onStatus?: (status: VaultStatus) => void
  /** Called after a login or secret is added, changed or removed. */
  onChanged?: () => void
}

/** Stored logins for one client, or for the practice. */
export function VaultPanel({ owner, clientRef, consentOnRecord = false, refreshKey = 0, onStatus, onChanged }: VaultPanelProps): JSX.Element {
  const [status, setStatus] = useState<VaultStatus | null>(null)
  const [entries, setEntries] = useState<VaultEntry[]>([])
  const [error, setError] = useState<string | null>(null)
  const [draft, setDraft] = useState<Draft | null>(null)
  const [saving, setSaving] = useState(false)
  const [present, setPresent] = useState<Record<number, boolean>>({})

  const applyStatus = useCallback(
    (next: VaultStatus) => {
      setStatus(next)
      onStatus?.(next)
    },
    [onStatus]
  )

  const load = useCallback(async () => {
    applyStatus(await window.api.vault.getStatus())
    if (owner === 'client' && !clientRef) return
    const list = await call(window.api.vault.list(owner === 'practice' ? { practice: true } : { clientRef }), setError)
    if (list) setEntries(list)
  }, [owner, clientRef, applyStatus])

  useEffect(() => {
    void load()
  }, [load, refreshKey])

  if (!status) return <p className="text-sm text-white/60">Loading…</p>

  const draftIsGovernment = draft !== null && (isGovernmentSignIn(draft.platform) || isGovernmentSignIn(draft.url))
  const draftHasSecrets = draft !== null && draft.secrets.some((s) => s.value.length > 0)
  const governmentBlock =
    draftIsGovernment && (draft?.id === undefined || draftHasSecrets)
      ? !status.governmentSignIn.allowed
        ? GOVERNMENT_SIGN_IN_SWITCH_OFF
        : owner === 'client' && !consentOnRecord
          ? GOVERNMENT_SIGN_IN_NEEDS_PERMISSION
          : null
      : null
  const needsUnlock = draftHasSecrets && !status.unlocked

  const save = async (): Promise<void> => {
    if (!draft) return
    setError(null)
    setSaving(true)
    const saved = await call(
      window.api.vault.save({
        id: draft.id,
        owner,
        clientRef: owner === 'client' ? clientRef : null,
        platform: draft.platform,
        loginId: draft.loginId,
        url: draft.url,
        notes: draft.notes,
        secrets: draft.secrets.filter((s) => s.value.length > 0).map((s) => ({ field: s.field, label: s.label.trim(), value: s.value }))
      }),
      setError
    )
    setSaving(false)
    if (saved) {
      setDraft(null)
      await load()
      onChanged?.()
    }
  }

  const removeEntry = async (entry: VaultEntry): Promise<void> => {
    if (!(await confirmAction({ title: `Remove the ${entry.platform} login?`, body: 'Everything stored with it goes too.', confirm: 'Remove login', tone: 'danger' }))) return
    await call(window.api.vault.remove(entry.id), setError)
    await load()
    onChanged?.()
  }

  const removeSecret = async (secretId: number, name: string): Promise<void> => {
    if (!(await confirmAction({ title: `Remove the stored ${name.toLowerCase()}?`, confirm: 'Remove it', tone: 'danger' }))) return
    await call(window.api.vault.removeSecret(secretId), setError)
    await load()
    onChanged?.()
  }

  const setSecret = (index: number, patch: Partial<SecretDraft>): void =>
    setDraft((d) => (d ? { ...d, secrets: d.secrets.map((s, i) => (i === index ? { ...s, ...patch } : s)) } : d))

  return (
    <div className="space-y-4">
      <VaultBar status={status} onStatus={applyStatus} />
      {error && <Notice tone="error">{error}</Notice>}

      {entries.length === 0 ? (
        <p className="text-sm text-white/60">No logins stored yet.</p>
      ) : (
        <ul className="space-y-3">
          {entries.map((entry) => {
            const government = entry.kind === 'government_sign_in'
            return (
              <li key={entry.id} className="rounded-2xl border border-white/10 bg-black/10 p-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-white/90">
                      {entry.platform}
                      {government && <span className="ml-2 rounded-full border border-amber-300/30 px-2 py-0.5 text-[11px] font-normal text-amber-200/90">Government sign-in</span>}
                      {loginFlags(entry).map((f) => (
                        <span key={f} className="ml-2 rounded-full border border-white/15 px-2 py-0.5 text-[11px] font-normal text-white/60">
                          {LOGIN_FLAG_LABELS[f]}
                        </span>
                      ))}
                    </p>
                    {entry.loginId && (
                      <p className="mt-0.5 text-sm text-white/70">
                        Login <span className="select-all font-mono">{entry.loginId}</span>
                      </p>
                    )}
                    {entry.url && <p className="break-all text-xs text-white/60">{entry.url}</p>}
                    {entry.notes && <p className="mt-1 whitespace-pre-wrap text-xs text-white/55">{entry.notes}</p>}
                  </div>
                  {status.canManage && (
                    <div className="flex gap-2">
                      <button
                        type="button"
                        className={smallButton}
                        onClick={() => setDraft({ id: entry.id, platform: entry.platform, loginId: entry.loginId ?? '', url: entry.url ?? '', notes: entry.notes ?? '', secrets: [] })}
                      >
                        Edit
                      </button>
                      <button type="button" className={dangerButton} onClick={() => void removeEntry(entry)}>
                        Remove login
                      </button>
                    </div>
                  )}
                </div>

                {government && owner === 'client' && status.canManage && entry.secrets.length > 0 && (
                  <label className="mt-3 flex items-center gap-2 text-xs text-white/70">
                    <input
                      type="checkbox"
                      checked={present[entry.id] === true}
                      onChange={(e) => setPresent((p) => ({ ...p, [entry.id]: e.target.checked }))}
                    />
                    The client is here with me (recorded with each reveal)
                  </label>
                )}

                {entry.secrets.length > 0 && (
                  <ul className="mt-3 space-y-2">
                    {entry.secrets.map((secret) => {
                      const name = secret.label || SECRET_FIELDS[secret.field]
                      return (
                        <li key={secret.id} className="flex flex-wrap items-center gap-3">
                          <span className="w-40 shrink-0 text-xs text-white/60">{name}</span>
                          {status.canManage && status.unlocked ? (
                            <SecretReveal
                              load={async () => {
                                const r = await call(window.api.vault.reveal(secret.id, { clientPresent: present[entry.id] === true }), setError)
                                return r ? r.secret : null
                              }}
                              onShown={() => void load()}
                            />
                          ) : (
                            <span className="text-xs text-white/60">{status.canManage ? 'Unlock the vault to show' : 'Partners and managers only'}</span>
                          )}
                          <span className="text-[11px] text-white/60">
                            {secret.revealCount
                              ? `Shown ${secret.revealCount} time${secret.revealCount === 1 ? '' : 's'}, last by ${secret.lastRevealedBy ?? 'someone'}`
                              : 'Not shown yet'}
                          </span>
                          {status.canManage && (
                            <button type="button" className={dangerButton} onClick={() => void removeSecret(secret.id, name)}>
                              Remove
                            </button>
                          )}
                        </li>
                      )
                    })}
                  </ul>
                )}
              </li>
            )
          })}
        </ul>
      )}

      {status.canManage &&
        (draft ? (
          <div className="space-y-3 rounded-2xl border border-aether/20 bg-black/20 p-4">
            <div className="grid gap-3 md:grid-cols-2">
              <Field label="Platform" hint="For example NEST, Xero, HMRC Government Gateway">
                <input className={inputClass} value={draft.platform} onChange={(e) => setDraft({ ...draft, platform: e.target.value })} />
              </Field>
              <Field label="Login ID or email">
                <input className={inputClass} value={draft.loginId} onChange={(e) => setDraft({ ...draft, loginId: e.target.value })} />
              </Field>
              <Field label="Sign-in page" hint="The https:// address">
                <input className={inputClass} value={draft.url} onChange={(e) => setDraft({ ...draft, url: e.target.value })} />
              </Field>
              <Field label="Notes">
                <input className={inputClass} value={draft.notes} onChange={(e) => setDraft({ ...draft, notes: e.target.value })} />
              </Field>
            </div>

            <div className="space-y-2">
              <p className="text-xs text-white/55">{draft.id ? 'Secrets to add or replace. Anything already stored and not listed here is kept.' : 'Secrets'}</p>
              {draft.secrets.map((s, i) => (
                <div key={i} className="grid items-start gap-2 md:grid-cols-[11rem_9rem_1fr_auto]">
                  <select className={inputClass} value={s.field} onChange={(e) => setSecret(i, { field: e.target.value as SecretField })} aria-label="Kind of secret">
                    {(Object.keys(SECRET_FIELDS) as SecretField[]).map((f) => (
                      <option key={f} value={f}>
                        {SECRET_FIELDS[f]}
                      </option>
                    ))}
                  </select>
                  <input className={inputClass} placeholder="Label (optional)" value={s.label} onChange={(e) => setSecret(i, { label: e.target.value })} aria-label="Label" />
                  {s.field === 'backup_codes' ? (
                    <textarea rows={2} className={`${inputClass} font-mono`} value={s.value} onChange={(e) => setSecret(i, { value: e.target.value })} aria-label="Value" autoComplete="off" />
                  ) : (
                    <input type="password" autoComplete="new-password" className={inputClass} value={s.value} onChange={(e) => setSecret(i, { value: e.target.value })} aria-label="Value" />
                  )}
                  <button type="button" className={smallButton} onClick={() => setDraft({ ...draft, secrets: draft.secrets.filter((_, j) => j !== i) })}>
                    Remove
                  </button>
                </div>
              ))}
              <button type="button" className={smallButton} onClick={() => setDraft({ ...draft, secrets: [...draft.secrets, blankSecret()] })}>
                Add a secret
              </button>
            </div>

            {governmentBlock && <Notice tone="warn">{governmentBlock}</Notice>}
            {draftIsGovernment && !governmentBlock && owner === 'client' && (
              <Notice>This is a government sign-in. Each time a secret is shown, the log records whether the client was with you.</Notice>
            )}
            {needsUnlock && <Notice tone="warn">Unlock the vault to store secrets.</Notice>}

            <div className="flex gap-2">
              <GlassButton variant="primary" size="sm" loading={saving} disabled={!draft.platform.trim() || governmentBlock !== null || needsUnlock} onClick={() => void save()}>
                Save login
              </GlassButton>
              <GlassButton variant="ghost" size="sm" onClick={() => setDraft(null)}>
                Cancel
              </GlassButton>
            </div>
          </div>
        ) : (
          <button type="button" className={smallButton} onClick={() => setDraft({ platform: '', loginId: '', url: '', notes: '', secrets: [blankSecret()] })}>
            Add a login
          </button>
        ))}
    </div>
  )
}
