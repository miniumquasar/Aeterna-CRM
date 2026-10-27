/**
 * One stored login, the practice's own or a client's: the platform, the
 * user ID, the sign-in page, notes, and the secrets to add or replace
 * (password, recovery word, backup codes, memorable information, PIN).
 * A government sign-in says what it needs (the practice's switch, the
 * client's permission) before it saves. Owned by the references domain.
 */
import { useId, useState } from 'react'
import { Plus, X } from 'lucide-react'
import type { VaultEntry, VaultStatus } from '@shared/contracts/references'
import {
  GOVERNMENT_SIGN_IN_NEEDS_PERMISSION,
  GOVERNMENT_SIGN_IN_SWITCH_OFF,
  SECRET_FIELDS,
  SECRET_FIELD_LABELS,
  isGovernmentSignIn,
  type SecretField
} from '@shared/domain/reference-types'
import { Field, GlassBadge, GlassButton, GlassModal, Select, TextArea, TextInput, toast, useConfirm } from '@renderer/components/ui'
import { ReadOnlyNote } from '@renderer/components/licence/ReadOnlyNote'
import { WriteButton } from '@renderer/components/licence/WriteButton'
import { PasswordField } from '@renderer/components/session/PasswordField'
import { useApiMutation } from '@renderer/lib/api'
import { refusedField } from '@renderer/screens/clients/kit/ui'
import { Problem, REFERENCE_QUERIES, SectionTitle, VAULT_QUERIES } from './kit'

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

const FIELD_OPTIONS = SECRET_FIELDS.map((f) => ({ value: f, label: SECRET_FIELD_LABELS[f] }))
const LONG_FIELDS = new Set<SecretField>(['backup_codes', 'recovery_word', 'other'])
let nextKey = 1

export function LoginDialog({ owner, client, entry, vault, onClose }: LoginDialogProps): JSX.Element {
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
  const remove = useApiMutation('vault.removeLogin', { invalidates: [...REFERENCE_QUERIES, ...VAULT_QUERIES] })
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
        const m = f.field ? /^secrets\.(\d+)\.(\w+)$/.exec(f.field) : null
        if (m) setErrors({ [`secret-${secrets.filter((s) => s.value.length > 0)[Number(m[1])]?.key}`]: f.message })
        else if (f.field) setErrors({ [f.field]: f.message })
        else setProblem(f.message)
      }
    })
  }

  const del = async (): Promise<void> => {
    if (!entry) return
    const ok = await confirm({ title: `Remove the ${entry.platform} login?`, body: 'Everything stored with it goes too.', confirmLabel: 'Remove login', tone: 'danger' })
    if (!ok) return
    remove.mutate({ id: entry.id }, { onSuccess: () => void (toast.success('Login removed'), onClose()), onError: (err) => setProblem(refusedField(err).message) })
  }

  return (
    <GlassModal
      open
      onClose={save.isPending ? () => undefined : onClose}
      title={entry ? `Edit the ${entry.platform} login` : owner === 'practice' ? 'Store one of the practice’s logins' : `Store a login for ${client?.name ?? 'the client'}`}
      description="Secrets are sealed with the vault passphrase and never shown without the look being recorded."
      size="lg"
      closeOnBackdrop={false}
      onSubmit={(e) => {
        e.preventDefault()
        submit()
      }}
      footer={
        <>
          {entry && (
            <GlassButton variant="ghost" className="mr-auto text-danger" onClick={() => void del()} loading={remove.isPending} disabled={save.isPending}>
              Remove
            </GlassButton>
          )}
          <GlassButton variant="ghost" onClick={onClose} disabled={save.isPending}>
            Cancel
          </GlassButton>
          <WriteButton variant="primary" type="submit" loading={save.isPending} disabled={!!blocked || (needsKey && !vault.unlocked)} aria-describedby={problem ? problemId : undefined} data-testid="login-save">
            {entry ? 'Save login' : 'Store login'}
          </WriteButton>
        </>
      }
    >
      <div className="flex flex-col gap-5 pt-1">
        <ReadOnlyNote what="store logins" />
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field label="Platform" hint="For example NEST, Xero, HMRC Government Gateway" error={errors.platform ?? null} required>
            <TextInput
              value={platform}
              autoFocus
              onChange={(e) => {
                setPlatform(e.target.value)
                clear('platform')
              }}
            />
          </Field>
          <Field label="User ID or email" error={errors.loginId ?? null} optional>
            <TextInput
              value={loginId}
              autoComplete="off"
              onChange={(e) => {
                setLoginId(e.target.value)
                clear('loginId')
              }}
            />
          </Field>
        </div>
        <Field label="Sign-in page" hint="The https:// address" error={errors.url ?? null} optional>
          <TextInput
            value={url}
            autoComplete="off"
            spellCheck={false}
            onChange={(e) => {
              setUrl(e.target.value)
              clear('url')
            }}
          />
        </Field>
        {government && (
          <div className={blocked ? 'rounded-xl bg-warning-soft px-3 py-2 text-[13px] leading-5 text-fg' : 'flex items-center gap-2 text-[13px] text-fg-muted'}>
            <GlassBadge tone="warning" size="sm">
              Government sign-in
            </GlassBadge>
            <span className="ml-2">{blocked ?? (owner === 'client' ? 'Stored with the client’s permission on record; every reveal records whether the client was present.' : 'The practice’s own agent sign-in. Give each person their own user in the agent services account where you can.')}</span>
          </div>
        )}
        <section className="flex flex-col gap-3">
          <div className="flex items-center justify-between gap-3">
            <SectionTitle>{entry ? 'Secrets to add or replace' : 'Secrets'}</SectionTitle>
            <GlassButton size="sm" variant="ghost" icon={Plus} onClick={() => setSecrets((list) => [...list, { key: nextKey++, field: list.some((s) => s.field === 'password') ? 'recovery_word' : 'password', label: '', value: '' }])}>
              Add a secret
            </GlassButton>
          </div>
          {entry && <p className="text-[13px] leading-5 text-fg-muted">Anything already stored and not listed here is kept.</p>}
          {secrets.length === 0 && !entry && <p className="text-[13px] text-fg-muted">No secrets: the login is kept as a record only.</p>}
          {secrets.map((s) => (
            <div key={s.key} className="grid grid-cols-1 gap-3 rounded-xl border border-line p-3 sm:grid-cols-[11rem_1fr_auto]">
              <Field label="Kind of secret" labelHidden>
                <Select value={s.field} onChange={(f) => setSecret(s.key, { field: f })} options={FIELD_OPTIONS} aria-label="Kind of secret" />
              </Field>
              <div className="flex flex-col gap-2">
                {LONG_FIELDS.has(s.field) ? (
                  <Field label={SECRET_FIELD_LABELS[s.field]} labelHidden error={errors[`secret-${s.key}`] ?? null}>
                    <TextArea rows={2} className="ref-figures" value={s.value} autoComplete="off" spellCheck={false} onChange={(e) => setSecret(s.key, { value: e.target.value })} aria-label={SECRET_FIELD_LABELS[s.field]} />
                  </Field>
                ) : (
                  <PasswordField label={SECRET_FIELD_LABELS[s.field]} labelHidden value={s.value} onChange={(v) => setSecret(s.key, { value: v })} autoComplete="new-password" error={errors[`secret-${s.key}`] ?? null} />
                )}
                <TextInput value={s.label} onChange={(e) => setSecret(s.key, { label: e.target.value })} placeholder="Label (optional, for example whose)" aria-label="Label" size="sm" />
              </div>
              <GlassButton size="sm" variant="ghost" iconOnly icon={X} aria-label="Remove this secret from the form" onClick={() => setSecrets((list) => list.filter((x) => x.key !== s.key))} className="self-start" />
            </div>
          ))}
          {needsKey && !vault.unlocked && <p className="text-[13px] font-medium text-warning">Unlock the vault to store secrets; the login’s details save without them.</p>}
        </section>
        <Field label="Notes" error={errors.notes ?? null} optional>
          <TextArea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />
        </Field>
        <Problem id={problemId} message={problem} />
      </div>
    </GlassModal>
  )
}
