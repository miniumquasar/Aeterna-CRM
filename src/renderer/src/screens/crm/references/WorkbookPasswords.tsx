import { useState } from 'react'
import { GlassButton } from '@aether/primitives/GlassButton'
import type { ConsentMethod, VaultStatus, WorkbookPasswordOutcome, WorkbookPasswordPreview, WorkbookPasswordResult } from '@shared/types'
import { CONSENT_METHODS, LOGIN_FLAG_LABELS } from '@shared/references'
import { call, Field, inputClass, Notice, smallButton, todayLocal } from './ui'
import { confirmAction } from '@renderer/components/ui/Confirm'

const OUTCOME_LABELS: Record<WorkbookPasswordOutcome, string> = {
  load: 'Ready to load',
  stored: 'Already in the vault',
  needs_permission: 'Waiting for the client’s permission',
  switch_off: 'HMRC sign-in storage is switched off',
  unknown_client: 'Client not found in the app',
  duplicate: 'Repeated row — the first one is used'
}

const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`

/**
 * Loads the passwords the import left on the master workbook's Credentials
 * sheet into each client's stored logins. The workbook itself is never changed.
 */
export function WorkbookPasswords({ status, onOpenClient }: { status: VaultStatus; onOpenClient: (clientRef: string) => void }): JSX.Element {
  const [file, setFile] = useState<{ token: string; fileName: string } | null>(null)
  const [preview, setPreview] = useState<WorkbookPasswordPreview | null>(null)
  const [result, setResult] = useState<WorkbookPasswordResult | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState<'choose' | 'preview' | 'consent' | 'load' | null>(null)
  const [givenOn, setGivenOn] = useState(todayLocal())
  const [method, setMethod] = useState<ConsentMethod>('signed_agreement')
  const [evidence, setEvidence] = useState('')
  const [scope, setScope] = useState('HMRC online services (Government Gateway)')
  const [confirmed, setConfirmed] = useState(false)

  const runPreview = async (token: string): Promise<void> => {
    setBusy('preview')
    setPreview(await call(window.api.vault.previewWorkbookPasswords(token), setError))
    setBusy(null)
  }

  const choose = async (): Promise<void> => {
    setError(null)
    setResult(null)
    setBusy('choose')
    const chosen = await call(window.api.import.chooseFile(), setError)
    setBusy(null)
    if (!chosen) return
    setFile({ token: chosen.token, fileName: chosen.fileName })
    await runPreview(chosen.token)
  }

  const recordAll = async (): Promise<void> => {
    if (!file || !preview) return
    setError(null)
    setBusy('consent')
    const refs = preview.clientsNeedingPermission.map((c) => c.clientRef)
    const done = await call(
      window.api.vault.recordConsents(refs, {
        givenOn,
        method,
        evidence,
        scope,
        notes: `Recorded for ${refs.length} clients at once, when loading the master workbook passwords.`
      }),
      setError
    )
    setBusy(null)
    if (done) {
      setConfirmed(false)
      await runPreview(file.token)
    }
  }

  const load = async (): Promise<void> => {
    if (!file || !preview) return
    if (!(await confirmAction({ title: `Load ${plural(preview.counts.load, 'login')} into the vault?`, confirm: 'Load them' }))) return
    setError(null)
    setBusy('load')
    const done = await call(window.api.vault.importWorkbookPasswords(file.token, preview.fingerprint), setError)
    setBusy(null)
    if (done) {
      setResult(done)
      await runPreview(file.token)
    }
  }

  const counts = preview?.counts
  const waiting = preview?.clientsNeedingPermission ?? []

  return (
    <div className="space-y-4">
      <p className="max-w-prose text-sm text-white/60">
        The master workbook’s Credentials sheet still holds the passwords the import left behind. Loading them encrypts each one into the client’s
        stored logins. The workbook itself is not changed.
      </p>
      <div className="flex flex-wrap items-center gap-3">
        <GlassButton size="sm" loading={busy === 'choose'} onClick={() => void choose()}>
          {file ? 'Choose another file' : 'Choose the master workbook'}
        </GlassButton>
        {file && (
          <>
            <span className="text-xs text-white/50">{file.fileName}</span>
            <button type="button" className={smallButton} disabled={busy !== null} onClick={() => void runPreview(file.token)}>
              {busy === 'preview' ? 'Checking…' : 'Check again'}
            </button>
          </>
        )}
      </div>
      {error && <Notice tone="error">{error}</Notice>}

      {result && (
        <Notice>
          Loaded {plural(result.loaded, 'login')}, {result.withPassword} with a password. The workbook still holds the passwords in plain text: once you
          have opened a few here to check them, delete the PASSWORD column, or the file.
        </Notice>
      )}

      {preview && counts && (
        <div className="space-y-4">
          <dl className="grid gap-x-6 gap-y-2 sm:grid-cols-2 lg:grid-cols-4">
            <div>
              <dt className="text-xs text-white/50">Logins on the sheet</dt>
              <dd className="text-lg font-light text-white/90">
                {preview.rowsRead}
                <span className="ml-1 text-xs text-white/60">({preview.passwordRows} with a password)</span>
              </dd>
            </div>
            <div>
              <dt className="text-xs text-white/50">Ready to load</dt>
              <dd className="text-lg font-light text-white/90">{counts.load}</dd>
            </div>
            <div>
              <dt className="text-xs text-white/50">Waiting for permission</dt>
              <dd className="text-lg font-light text-white/90">
                {counts.needs_permission}
                {waiting.length > 0 && <span className="ml-1 text-xs text-white/60">({plural(waiting.length, 'client')})</span>}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-white/50">Already in the vault</dt>
              <dd className="text-lg font-light text-white/90">{counts.stored}</dd>
            </div>
          </dl>
          {(counts.unknown_client > 0 || counts.duplicate > 0) && (
            <p className="text-xs text-white/50">
              {counts.unknown_client > 0 && `${plural(counts.unknown_client, 'row')} for clients not in the app. `}
              {counts.duplicate > 0 && `${plural(counts.duplicate, 'repeated row')}, skipped.`}
            </p>
          )}
          {(preview.flagged.no_user_id > 0 || preview.flagged.no_password > 0) && (
            <div className="rounded-xl border border-white/10 px-3 py-2 text-sm text-white/65">
              <p>Flagged for follow-up — they still load, and the flag stays on the login in the vault:</p>
              {preview.flagged.no_user_id > 0 && <p className="mt-1">{plural(preview.flagged.no_user_id, 'password')} with no user ID beside it</p>}
              {preview.flagged.no_password > 0 && <p className="mt-1">{plural(preview.flagged.no_password, 'user ID')} with no password</p>}
            </div>
          )}
          {counts.switch_off > 0 && (
            <Notice tone="warn">
              {plural(counts.switch_off, 'login')} {counts.switch_off === 1 ? 'is an HMRC sign-in' : 'are HMRC sign-ins'}, and storing those is switched
              off. A partner can switch it on above; then choose “Check again”.
            </Notice>
          )}

          {waiting.length > 0 &&
            (status.isPartner ? (
              <div className="space-y-3 rounded-2xl border border-white/10 p-4">
                <p className="max-w-prose text-sm text-white/70">
                  {plural(waiting.length, 'client')} need their permission recorded before their sign-ins can be stored. If they have all signed the
                  same authority, record it for all of them at once; each client gets their own record, and you can withdraw it per client later.
                </p>
                <div className="grid gap-3 md:grid-cols-2">
                  <Field label="Given on">
                    <input type="date" className={inputClass} value={givenOn} max={todayLocal()} onChange={(e) => setGivenOn(e.target.value)} />
                  </Field>
                  <Field label="How">
                    <select className={inputClass} value={method} onChange={(e) => setMethod(e.target.value as ConsentMethod)}>
                      {(Object.keys(CONSENT_METHODS) as ConsentMethod[]).map((m) => (
                        <option key={m} value={m}>
                          {CONSENT_METHODS[m]}
                        </option>
                      ))}
                    </select>
                  </Field>
                  <Field label="Where the signed authorities are filed">
                    <input className={inputClass} value={evidence} onChange={(e) => setEvidence(e.target.value)} />
                  </Field>
                  <Field label="What they cover">
                    <input className={inputClass} value={scope} onChange={(e) => setScope(e.target.value)} />
                  </Field>
                </div>
                <label className="flex items-start gap-2 text-sm text-white/75">
                  <input type="checkbox" className="mt-1" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} />
                  Each of these {plural(waiting.length, 'client')} has signed an authority for the practice to hold their sign-in details.
                </label>
                <GlassButton variant="primary" size="sm" loading={busy === 'consent'} disabled={!confirmed || !givenOn} onClick={() => void recordAll()}>
                  Record permission for {plural(waiting.length, 'client')}
                </GlassButton>
              </div>
            ) : (
              <Notice>
                {plural(waiting.length, 'client')} need their permission recorded first. A partner can record it for all of them here, or anyone who
                manages the client can record it under References.
              </Notice>
            ))}

          {counts.load > 0 &&
            (status.unlocked || !preview.rows.some((r) => r.outcome === 'load' && !r.flags.includes('no_password')) ? (
              <GlassButton variant="primary" size="sm" loading={busy === 'load'} onClick={() => void load()}>
                Load {plural(counts.load, 'login')}
              </GlassButton>
            ) : (
              <Notice tone="warn">Unlock the vault above to load them.</Notice>
            ))}

          <details className="text-sm">
            <summary className="cursor-pointer text-xs text-white/55">All {plural(preview.rows.length, 'row')}</summary>
            <div className="mt-2 max-h-96 overflow-auto">
              <table className="w-full text-left">
                <thead className="sticky top-0 bg-black/60 text-xs text-white/60 backdrop-blur">
                  <tr>
                    <th className="py-1.5 pr-3 font-normal">Row</th>
                    <th className="py-1.5 pr-3 font-normal">Client</th>
                    <th className="py-1.5 pr-3 font-normal">System</th>
                    <th className="py-1.5 pr-3 font-normal">User ID</th>
                    <th className="py-1.5 font-normal">What happens</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/5">
                  {preview.rows.map((r) => (
                    <tr key={r.credId}>
                      <td className="py-1.5 pr-3 font-mono text-xs text-white/60">{r.credId}</td>
                      <td className="py-1.5 pr-3 text-white/80">
                        {r.clientRef ? (
                          <button type="button" className="text-left hover:underline" onClick={() => onOpenClient(r.clientRef as string)}>
                            {r.clientName}
                          </button>
                        ) : (
                          <span className="text-white/60">Not found</span>
                        )}
                      </td>
                      <td className="py-1.5 pr-3 text-white/65">{r.platform}</td>
                      <td className="py-1.5 pr-3 font-mono text-xs text-white/65">{r.loginId ?? '—'}</td>
                      <td className="py-1.5 text-xs text-white/65">
                        {OUTCOME_LABELS[r.outcome]}
                        {r.flags.map((f) => (
                          <span key={f} className="ml-2 rounded-full border border-white/15 px-1.5 py-px text-[11px] text-white/60">
                            {LOGIN_FLAG_LABELS[f]}
                          </span>
                        ))}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>
        </div>
      )}
    </div>
  )
}
