/**
 * One agent authorisation, drawn: the tax service, how it was asked for,
 * where it stands, the dates each status implies (with those filled in with
 * today when left out), the code HMRC posted (its standing, Show the code,
 * Clear the code, and storing it from the letter while the vault is open)
 * and the notes; Record authorisation for a new one, Save authorisation and
 * Remove for one opened.
 * Visual only (CLAUDE.md, State Separation; 03_UI_Spec §7.1): everything it
 * shows and does comes from useAuthorisationDialog(). Owned by the
 * references domain.
 */
import { KeyRound } from 'lucide-react'
import type { AgentAuthorisation } from '@shared/contracts/references'
import { AUTHORISATION_STATUSES, AUTHORISATION_STATUS_HINTS, AUTHORISATION_STATUS_LABELS } from '@shared/domain/reference-types'
import { DateInput, Field, GlassButton, GlassModal, Select, TextArea, TextInput } from '@renderer/components/ui'
import { ReadOnlyNote } from '@renderer/components/licence/ReadOnlyNote'
import { WriteButton } from '@renderer/components/licence/WriteButton'
import { formatDate } from '@renderer/lib/format'
import { CodeStatusBadge, Problem, SecretReveal, SectionTitle } from './kit'
import type { AuthorisationDialogState } from './useAuthorisationDialog'

export type AuthorisationDialogViewProps = AuthorisationDialogState

const STATUS_OPTIONS = AUTHORISATION_STATUSES.map((s) => ({ value: s, label: AUTHORISATION_STATUS_LABELS[s] }))

/** The words under a date that main fills in with today when it is left out. */
const TODAY_UNLESS_GIVEN = 'Today, unless another date is given'

/** The dates each status implies, and any already given. */
function DatesView({ dates, status, today, errors }: Pick<AuthorisationDialogViewProps, 'dates' | 'status' | 'today' | 'errors'>): JSX.Element {
  const { requestedOn, codePostedOn, codeReceivedOn, expiresOn, authorisedOn, removedOn } = dates
  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
      {requestedOn.shown && (
        <Field label="Requested on" error={errors.requestedOn ?? null} optional hint={requestedOn.filledToday ? TODAY_UNLESS_GIVEN : undefined}>
          <DateInput value={requestedOn.value} max={today} onChange={requestedOn.set} />
        </Field>
      )}
      {codePostedOn.shown && (
        <Field label="Code posted on" error={errors.codePostedOn ?? null} optional hint={codePostedOn.filledToday ? TODAY_UNLESS_GIVEN : undefined}>
          <DateInput value={codePostedOn.value} max={today} onChange={codePostedOn.set} />
        </Field>
      )}
      {codeReceivedOn.shown && (
        <Field label="Code received on" error={errors.codeReceivedOn ?? null} optional hint="When the client passed the code on">
          <DateInput value={codeReceivedOn.value} max={today} onChange={codeReceivedOn.set} />
        </Field>
      )}
      {expiresOn.shown && (
        <Field label="Expires on" error={errors.expiresOn ?? null} optional hint={status === 'code_posted' ? 'HMRC codes are usually valid for 30 days' : 'Requests are usually open for 21 days'}>
          <DateInput value={expiresOn.value} onChange={expiresOn.set} />
        </Field>
      )}
      {authorisedOn.shown && (
        <Field label="Authorised on" error={errors.authorisedOn ?? null} optional hint={authorisedOn.filledToday ? TODAY_UNLESS_GIVEN : undefined}>
          <DateInput value={authorisedOn.value} max={today} onChange={authorisedOn.set} />
        </Field>
      )}
      {removedOn.shown && (
        <Field label="Removed on" error={errors.removedOn ?? null} optional>
          <DateInput value={removedOn.value} max={today} onChange={removedOn.set} />
        </Field>
      )}
    </div>
  )
}

/** The code HMRC posted, for an authorisation opened: its standing, showing and clearing it, and storing it while the vault is open. */
function CodeView({ authorisation: a, ...props }: AuthorisationDialogViewProps & { authorisation: AgentAuthorisation }): JSX.Element {
  const { vault, errors } = props
  return (
    <section className="flex flex-col gap-3">
      <SectionTitle>The code HMRC posted</SectionTitle>
      <div className="flex flex-wrap items-center gap-3 text-sm">
        <CodeStatusBadge authorisation={a} size="md" />
        {a.codeHeld && <SecretReveal what="Code" load={props.revealCode} blocked={vault.unlocked ? null : 'Unlock the vault to show the code'} />}
        {a.codeHeld && (
          <GlassButton size="sm" variant="ghost" onClick={props.clearCode} loading={props.storing} data-print="hide">
            Clear the code
          </GlassButton>
        )}
      </div>
      {vault.setUp ? (
        vault.unlocked ? (
          <Field label={a.codeHeld ? 'Replace the stored code' : 'Store the code from the letter'} hint="Kept sealed in the vault beside this authorisation, so it goes straight into HMRC online services." error={errors.code ?? null} optional>
            <div className="flex flex-col gap-2 sm:flex-row">
              <TextInput className="ref-figures sm:max-w-xs" value={props.code} onChange={(e) => props.setCode(e.target.value)} placeholder="Code from the letter" autoComplete="off" spellCheck={false} />
              <WriteButton icon={KeyRound} onClick={props.storeCode} disabled={!props.canStoreCode} loading={props.storing}>
                Store the code
              </WriteButton>
            </div>
          </Field>
        ) : (
          <p className="text-[13px] leading-5 text-fg-muted">Unlock the vault (on the References tab) to store or show the posted code.</p>
        )
      ) : (
        <p className="text-[13px] leading-5 text-fg-muted">A posted code can be kept sealed once a partner has set the vault up in Settings → Vault.</p>
      )}
      {a.codePostedOn && (
        <p className="text-xs text-fg-muted">
          Posted {formatDate(a.codePostedOn)}
          {a.expiresOn ? `, to be used by ${formatDate(a.expiresOn)}` : ''}.
        </p>
      )}
    </section>
  )
}

export function AuthorisationDialogView(props: AuthorisationDialogViewProps): JSX.Element {
  const { authorisation: a, client, errors, problem, saving } = props
  return (
    <GlassModal
      open
      onClose={props.dismiss}
      title={a ? `${a.serviceLabel} authorisation` : 'Record an agent authorisation'}
      description={a ? `${client.name}${a.updatedBy ? ` · last changed by ${a.updatedBy}` : ''}` : `Whether HMRC deals with the practice for ${client.name}, how it was asked for, and what is still waiting on the client.`}
      size="lg"
      closeOnBackdrop={false}
      onSubmit={(e) => {
        e.preventDefault()
        props.submit()
      }}
      footer={
        <>
          {a && (
            <GlassButton variant="ghost" className="mr-auto text-danger" onClick={props.remove} loading={props.removing} disabled={saving}>
              Remove
            </GlassButton>
          )}
          <GlassButton variant="ghost" onClick={props.onClose} disabled={saving}>
            Cancel
          </GlassButton>
          <WriteButton variant="primary" type="submit" loading={saving} aria-describedby={problem ? props.problemId : undefined} data-testid="authorisation-save">
            {a ? 'Save authorisation' : 'Record authorisation'}
          </WriteButton>
        </>
      }
    >
      <div className="flex flex-col gap-5 pt-1">
        <ReadOnlyNote what="change authorisations" />
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field label="Tax service" error={errors.service ?? null}>
            {a ? (
              <p className="flex h-9 items-center text-sm font-medium text-fg">{a.serviceLabel}</p>
            ) : props.serviceOptions.length ? (
              <Select value={props.serviceKey} onChange={props.chooseService} options={props.serviceOptions} data-autofocus />
            ) : (
              <p className="text-[13px] text-fg-muted">Every service already has a record. Open one to change it.</p>
            )}
          </Field>
          <Field label="How it was asked for" error={errors.method ?? null} optional>
            <Select value={props.method} onChange={props.chooseMethod} options={props.methodOptions} placeholder="Not recorded" />
          </Field>
        </div>
        <Field label="Status" hint={AUTHORISATION_STATUS_HINTS[props.status]} error={errors.status ?? null}>
          <Select value={props.status} onChange={props.chooseStatus} options={STATUS_OPTIONS} />
        </Field>
        <DatesView dates={props.dates} status={props.status} today={props.today} errors={errors} />
        {a && <CodeView {...props} authorisation={a} />}
        <Field label="Notes" error={errors.notes ?? null} optional>
          <TextArea rows={2} value={props.notes} onChange={(e) => props.setNotes(e.target.value)} />
        </Field>
        <Problem id={props.problemId} message={problem} />
      </div>
    </GlassModal>
  )
}
