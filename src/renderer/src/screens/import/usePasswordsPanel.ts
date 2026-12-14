/**
 * The workbook's passwords under the import: state and actions for
 * PasswordsPanelView.tsx, which draws what this returns (03_UI_Spec §7.1,
 * OD-2 strict). Owned by the import domain.
 *
 * The channels:
 *  - `import.previewPasswords`: the Credentials sheet read again, one outcome
 *    a row and never a password; read on Preview, after the vault is
 *    unlocked, after permission is recorded and after a load;
 *  - `import.loadPasswords`: stores exactly what was previewed (by its
 *    fingerprint), after asking first, with its own toast;
 *  - `vault.recordConsents`: permission in one step for the clients whose
 *    government sign-ins wait on it, invalidating through VAULT_QUERIES.
 *
 *   const p = usePasswordsPanel(token)
 *   <PasswordsPanelView {...p} compact={compact} />
 */
import { useState } from 'react'
import type { ImportPasswordsPreview } from '@shared/contracts/import'
import type { ConsentMethod } from '@shared/domain/reference-types'
import { todayInLondon } from '@shared/domain/dates'
import { useConfirm } from '@renderer/stores/confirm'
import { toast } from '@renderer/stores/toast'
import { call, errorMessage, useApiMutation } from '@renderer/lib/api'
import { plural } from '@renderer/lib/format'
import { navigate } from '@renderer/stores/router'
import { VAULT_QUERIES } from '@renderer/screens/practice/kit'
import { n } from './kit'

/** The permission form for the clients waiting on it: what is entered, and Record. */
export interface PasswordsPermission {
  givenOn: string | null
  setGivenOn: (v: string | null) => void
  method: ConsentMethod
  setMethod: (v: ConsentMethod) => void
  evidence: string
  setEvidence: (v: string) => void
  /** The form's own problem: no date, or the vault refused. */
  problem: string | null
  recording: boolean
  /** Records permission for every client waiting, or says the date is missing. */
  submit: () => void
}

export interface PasswordsPanelState {
  /** Null until the first preview. */
  preview: ImportPasswordsPreview | null
  busy: 'preview' | 'load' | null
  error: string | null
  /** What the last load stored. */
  loaded: { loaded: number; withPassword: number } | null
  /** Reads the Credentials sheet again. */
  read: () => void
  /** Asks first, then loads what was previewed. */
  load: () => void
  /** Settings → Vault. */
  openVault: () => void
  permission: PasswordsPermission
}

export function usePasswordsPanel(token: string): PasswordsPanelState {
  const [preview, setPreview] = useState<ImportPasswordsPreview | null>(null)
  const [busy, setBusy] = useState<'preview' | 'load' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loaded, setLoaded] = useState<{ loaded: number; withPassword: number } | null>(null)
  const confirm = useConfirm()

  const [givenOn, setGivenOn] = useState<string | null>(todayInLondon())
  const [method, setMethod] = useState<ConsentMethod>('signed_agreement')
  const [evidence, setEvidence] = useState('')
  const [problem, setProblem] = useState<string | null>(null)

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

  const record = useApiMutation('vault.recordConsents', {
    invalidates: VAULT_QUERIES,
    onSuccess: (r) => {
      toast.success(`Permission recorded for ${plural(r.recorded, 'client')}`, { description: r.alreadyOnRecord ? `${plural(r.alreadyOnRecord, 'client')} already had it on record.` : undefined })
      void read()
    },
    onError: (err) => setProblem(err.message)
  })

  const submit = (): void => {
    if (!preview) return
    if (!givenOn) {
      setProblem('Enter the date the permission was given.')
      return
    }
    setProblem(null)
    const waiting = preview.preview.clientsNeedingPermission
    record.mutate({ clientIds: waiting.map((c) => c.id), givenOn, method, evidence: evidence || null, scope: 'Government sign-ins from the master workbook' })
  }

  return {
    preview,
    busy,
    error,
    loaded,
    read: () => void read(),
    load: () => void load(),
    openVault: () => navigate('settings', { section: 'vault' }),
    permission: { givenOn, setGivenOn, method, setMethod, evidence, setEvidence, problem, recording: record.isPending, submit }
  }
}
