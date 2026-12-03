/**
 * One stored login, drawn: the platform, the user ID, the sign-in page, what
 * a government sign-in needs, the secrets to add or replace (each with its
 * kind, its value and its label, and Add a secret), the sentence while the
 * vault is locked, and the notes; Store login for a new one, Save login and
 * Remove for one opened.
 * Visual only (CLAUDE.md, State Separation; 03_UI_Spec §7.1): everything it
 * shows and does comes from useLoginDialog(). Owned by the references domain.
 */
import { Plus, X } from 'lucide-react'
import { SECRET_FIELDS, SECRET_FIELD_LABELS, type SecretField } from '@shared/domain/reference-types'
import { Field, GlassBadge, GlassButton, GlassModal, Select, TextArea, TextInput } from '@renderer/components/ui'
import { ReadOnlyNote } from '@renderer/components/licence/ReadOnlyNote'
import { WriteButton } from '@renderer/components/licence/WriteButton'
import { PasswordField } from '@renderer/components/session/PasswordField'
import { Problem, SectionTitle } from './kit'
import type { LoginDialogState, LoginSecretRow } from './useLoginDialog'

export type LoginDialogViewProps = LoginDialogState

const FIELD_OPTIONS = SECRET_FIELDS.map((f) => ({ value: f, label: SECRET_FIELD_LABELS[f] }))
/** Kinds of secret typed in a box of their own lines rather than a hidden field. */
const LONG_FIELDS = new Set<SecretField>(['backup_codes', 'recovery_word', 'other'])

/** One secret on the form: its kind, its value, its label, and taking it off. */
function SecretRowView({ secret: s }: { secret: LoginSecretRow }): JSX.Element {
  return (
    <div className="hairline grid grid-cols-1 gap-3 rounded-xl border p-3 sm:grid-cols-[11rem_1fr_auto]">
      <Field label="Kind of secret" labelHidden>
        <Select value={s.field} onChange={s.chooseField} options={FIELD_OPTIONS} aria-label="Kind of secret" />
      </Field>
      <div className="flex flex-col gap-2">
        {LONG_FIELDS.has(s.field) ? (
          <Field label={SECRET_FIELD_LABELS[s.field]} labelHidden error={s.error}>
            <TextArea rows={2} className="ref-figures" value={s.value} autoComplete="off" spellCheck={false} onChange={(e) => s.setValue(e.target.value)} aria-label={SECRET_FIELD_LABELS[s.field]} />
          </Field>
        ) : (
          <PasswordField label={SECRET_FIELD_LABELS[s.field]} labelHidden value={s.value} onChange={s.setValue} autoComplete="new-password" error={s.error} />
        )}
        <TextInput value={s.label} onChange={(e) => s.setLabel(e.target.value)} placeholder="Label (optional, for example whose)" aria-label="Label" size="sm" />
      </div>
      <GlassButton size="sm" variant="ghost" iconOnly icon={X} aria-label="Remove this secret from the form" onClick={s.remove} className="self-start" />
    </div>
  )
}

export function LoginDialogView(props: LoginDialogViewProps): JSX.Element {
  const { owner, client, entry, errors, problem, saving, blocked } = props
  return (
    <GlassModal
      open
      onClose={props.dismiss}
      title={entry ? `Edit the ${entry.platform} login` : owner === 'practice' ? 'Store one of the practice’s logins' : `Store a login for ${client?.name ?? 'the client'}`}
      description="Secrets are sealed with the vault passphrase and never shown without the look being recorded."
      size="lg"
      closeOnBackdrop={false}
      onSubmit={(e) => {
        e.preventDefault()
        props.submit()
      }}
      footer={
        <>
          {entry && (
            <GlassButton variant="ghost" className="mr-auto text-danger" onClick={props.remove} loading={props.removing} disabled={saving}>
              Remove
            </GlassButton>
          )}
          <GlassButton variant="ghost" onClick={props.onClose} disabled={saving}>
            Cancel
          </GlassButton>
          <WriteButton variant="primary" type="submit" loading={saving} disabled={!!blocked || props.needsUnlock} aria-describedby={problem ? props.problemId : undefined} data-testid="login-save">
            {entry ? 'Save login' : 'Store login'}
          </WriteButton>
        </>
      }
    >
      <div className="flex flex-col gap-5 pt-1">
        <ReadOnlyNote what="store logins" />
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field label="Platform" hint="For example NEST, Xero, HMRC Government Gateway" error={errors.platform ?? null} required>
            <TextInput value={props.platform} data-autofocus onChange={(e) => props.setPlatform(e.target.value)} />
          </Field>
          <Field label="User ID or email" error={errors.loginId ?? null} optional>
            <TextInput value={props.loginId} autoComplete="off" onChange={(e) => props.setLoginId(e.target.value)} />
          </Field>
        </div>
        <Field label="Sign-in page" hint="The https:// address" error={errors.url ?? null} optional>
          <TextInput value={props.url} autoComplete="off" spellCheck={false} onChange={(e) => props.setUrl(e.target.value)} />
        </Field>
        {props.government && (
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
            <GlassButton size="sm" variant="ghost" icon={Plus} onClick={props.addSecret}>
              Add a secret
            </GlassButton>
          </div>
          {entry && <p className="text-[13px] leading-5 text-fg-muted">Anything already stored and not listed here is kept.</p>}
          {props.secrets.length === 0 && !entry && <p className="text-[13px] text-fg-muted">No secrets: the login is kept as a record only.</p>}
          {props.secrets.map((s) => (
            <SecretRowView key={s.key} secret={s} />
          ))}
          {props.needsUnlock && <p className="text-[13px] font-medium text-warning">Unlock the vault to store secrets; the login’s details save without them.</p>}
        </section>
        <Field label="Notes" error={errors.notes ?? null} optional>
          <TextArea rows={2} value={props.notes} onChange={(e) => props.setNotes(e.target.value)} />
        </Field>
        <Problem id={props.problemId} message={problem} />
      </div>
    </GlassModal>
  )
}
