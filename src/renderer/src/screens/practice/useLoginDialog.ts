/**
 * One stored login, opened or new: state and actions for LoginDialogView.tsx,
 * which draws what this returns (03_UI_Spec §7.1, OD-2 strict). Owned by the
 * references domain.
 *
 * useLoginDialog(props) holds:
 *  - the form as typed: the platform, the user ID, the sign-in page and the
 *    notes (from the login opened, or empty), and the secrets to add or
 *    replace (for a new login, one password to start with; Add a secret adds
 *    a password, or a recovery word once a password is listed), each with
 *    its kind, its value and its label;
 *  - whether the platform or the sign-in page is a government sign-in, and
 *    what it needs before it saves (the practice's switch, and for a client
 *    the client's permission), from the rule's words in
 *    `@shared/domain/reference-types`; main refuses the same;
 *  - whether a secret is typed while the vault is locked, which holds the
 *    save back with the sentence;
 *  - the dialog's own check (a platform), and main's refusal put by the
 *    field it names (a secret's by its row), or under the fields; a change to
 *    the platform, the user ID or the sign-in page clears its refusal and the
 *    problem under the fields;
 *  - `vault.saveLogin` (Store login, or Save login), sending only the secrets
 *    typed, with its toast and closing the dialog, and `vault.removeLogin`
 *    (Remove, after asking), with its toast and closing the dialog.
 *
 * Every change invalidates through REFERENCE_QUERIES and VAULT_QUERIES.
 *
 *   const s = useLoginDialog(props)
 *   <LoginDialogView {...s} />
 */
import { useId, useState } from 'react'
import type { VaultEntry, VaultStatus } from '@shared/contracts/references'
import { GOVERNMENT_SIGN_IN_NEEDS_PERMISSION, GOVERNMENT_SIGN_IN_SWITCH_OFF, isGovernmentSignIn, type SecretField } from '@shared/domain/reference-types'
import { useConfirm } from '@renderer/stores/confirm'
import { toast } from '@renderer/stores/toast'
import { useApiMutation } from '@renderer/lib/api'
import { refusedField } from '@renderer/screens/clients/kit/ui'
import { REFERENCE_QUERIES, VAULT_QUERIES } from './kit'

export interface LoginDialogProps {
  owner: 'client' | 'practice'
  client?: { id: number; name: string; hasPermission: boolean } | null
  entry: VaultEntry | null
  vault: VaultStatus
  onClose: () => void
}

interface SecretDraft {
  key: number
  field: SecretField
  label: string
  value: string
}

/** One secret on the form, as typed. */
export interface LoginSecretRow {
  /** Stays the same while the row is on the form. */
  key: number
  field: SecretField
  value: string
  label: string
  /** Main's refusal of this secret, or null. */
  error: string | null
  chooseField: (field: SecretField) => void
  setValue: (value: string) => void
  setLabel: (label: string) => void
  /** Take the secret off the form. */
  remove: () => void
}

export interface LoginDialogState {
  owner: LoginDialogProps['owner']
  client: LoginDialogProps['client']
  /** The login opened, or null to store one. */
  entry: VaultEntry | null
  /** Cancel: close the dialog. */
  onClose: () => void
  /** The modal's own close (Escape, ×): nothing while a save is under way. */
  dismiss: () => void
  platform: string
  /** Change the platform, clearing its refusal and the problem under the fields. */
  setPlatform: (platform: string) => void
  loginId: string
  setLoginId: (loginId: string) => void
  url: string
  setUrl: (url: string) => void
  notes: string
  setNotes: (notes: string) => void
  /** The platform or the sign-in page is a government sign-in. */
  government: boolean
  /** What a government sign-in needs before it saves, or null when nothing holds it back. */
  blocked: string | null
  secrets: LoginSecretRow[]
  /** Add a password, or a recovery word once a password is listed. */
  addSecret: () => void
  /** A secret is typed while the vault is locked, so the save is held back. */
  needsUnlock: boolean
  /** A check or refusal by field (`platform`, `loginId`, `url`, `notes`). */
  errors: Record<string, string>
  /** A refusal that belongs to no field, shown under the fields. */
  problem: string | null
  /** The problem's id, which the save button names while it is shown. */
  problemId: string
  saving: boolean
  /** Store, or Save, once a platform is given; closes the dialog once saved. */
  submit: () => void
  removing: boolean
  /** Remove the login, after asking; closes the dialog once removed. */
  remove: () => void
}

let nextKey = 1

export function useLoginDialog({ owner, client, entry, vault, onClose }: LoginDialogProps): LoginDialogState {
  const [platform, setPlatform] = useState(entry?.platform ?? '')
  const [loginId, setLoginId] = useState(entry?.loginId ?? '')
  const [url, setUrl] = useState(entry?.url ?? '')
  const [notes, setNotes] = useState(entry?.notes ?? '')
  const [secrets, setSecrets] = useState<SecretDraft[]>(entry ? [] : [{ key: nextKey++, field: 'password', label: '', value: '' }])
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [problem, setProblem] = useState<string | null>(null)
  const problemId = useId()
  const confirm = useConfirm()
  const save = useApiMutation('vault.saveLogin', { invalidates: [...REFERENCE_QUERIES, ...VAULT_QUERIES] })
  const removeCall = useApiMutation('vault.removeLogin', { invalidates: [...REFERENCE_QUERIES, ...VAULT_QUERIES] })
  const government = isGovernmentSignIn(platform) || isGovernmentSignIn(url)
  const needsKey = secrets.some((s) => s.value.length > 0)
  const blocked = government ? (!vault.governmentSignIn.allowed ? GOVERNMENT_SIGN_IN_SWITCH_OFF : owner === 'client' && client && !client.hasPermission ? GOVERNMENT_SIGN_IN_NEEDS_PERMISSION : null) : null
  const clear = (field: string): void => {
    setErrors((e) => {
      const n = { ...e }
      delete n[field]
      return n
    })
    setProblem(null)
  }
  const setSecret = (key: number, patch: Partial<SecretDraft>): void => setSecrets((list) => list.map((s) => (s.key === key ? { ...s, ...patch } : s)))

  const submit = (): void => {
    if (!platform.trim()) {
      setErrors({ platform: 'Say which platform or website the login is for.' })
      return
    }
    const filled = secrets.filter((s) => s.value.length > 0)
    const values = { platform: platform.trim(), loginId: loginId.trim() || null, url: url.trim() || null, notes: notes.trim() || null, secrets: filled.map((s) => ({ field: s.field, label: s.label.trim(), value: s.value })) }
    const req = entry ? { id: entry.id, values } : { values: { ...values, owner, clientId: owner === 'client' ? (client?.id ?? null) : null } }
    save.mutate(req, {
      onSuccess: (r) => {
        toast.success(entry ? 'Login saved' : `Login for ${r.platform} stored`, { description: filled.length ? `${filled.length === 1 ? '1 secret' : `${filled.length} secrets`} sealed in the vault.` : undefined })
        onClose()
      },
      onError: (err) => {
        const f = refusedField(err)
        // A secret's refusal names its place among those sent (`secrets.1.value`); it is put by that secret's row.
        const m = f.field ? /^secrets\.(\d+)\.(\w+)$/.exec(f.field) : null
        if (m) setErrors({ [`secret-${secrets.filter((s) => s.value.length > 0)[Number(m[1])]?.key}`]: f.message })
        else if (f.field) setErrors({ [f.field]: f.message })
        else setProblem(f.message)
      }
    })
  }

  const remove = async (): Promise<void> => {
    if (!entry) return
    const ok = await confirm({ title: `Remove the ${entry.platform} login?`, body: 'Everything stored with it goes too.', confirmLabel: 'Remove login', tone: 'danger' })
    if (!ok) return
    removeCall.mutate({ id: entry.id }, { onSuccess: () => void (toast.success('Login removed'), onClose()), onError: (err) => setProblem(refusedField(err).message) })
  }

  return {
    owner,
    client,
    entry,
    onClose,
    dismiss: save.isPending ? () => undefined : onClose,
    platform,
    setPlatform: (v) => {
      setPlatform(v)
      clear('platform')
    },
    loginId,
    setLoginId: (v) => {
      setLoginId(v)
      clear('loginId')
    },
    url,
    setUrl: (v) => {
      setUrl(v)
      clear('url')
    },
    notes,
    setNotes,
    government,
    blocked,
    secrets: secrets.map((s) => ({
      key: s.key,
      field: s.field,
      value: s.value,
      label: s.label,
      error: errors[`secret-${s.key}`] ?? null,
      chooseField: (field) => setSecret(s.key, { field }),
      setValue: (value) => setSecret(s.key, { value }),
      setLabel: (label) => setSecret(s.key, { label }),
      remove: () => setSecrets((list) => list.filter((x) => x.key !== s.key))
    })),
    addSecret: () => setSecrets((list) => [...list, { key: nextKey++, field: list.some((s) => s.field === 'password') ? 'recovery_word' : 'password', label: '', value: '' }]),
    needsUnlock: needsKey && !vault.unlocked,
    errors,
    problem,
    problemId,
    saving: save.isPending,
    submit,
    removing: removeCall.isPending,
    remove: () => {
      void remove()
    }
  }
}
