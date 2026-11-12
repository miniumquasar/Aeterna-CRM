/**
 * One agent authorisation: the tax service, how it was asked for, where it
 * stands, the dates each status implies (filled in when left out), the code
 * HMRC posted (stored sealed in the vault and shown with the look recorded)
 * and notes. Owned by the references domain. The code is shown only to a
 * manager or a partner who entered their password lately (OD-7): a refusal
 * for want of it asks for the password and tries once more.
 */
import { useId, useState } from 'react'
import { KeyRound } from 'lucide-react'
import { REAUTH_ACTIONS } from '@shared/contracts/auth'
import type { ClientType } from '@shared/contracts/clients'
import type { AgentAuthorisation, VaultStatus } from '@shared/contracts/references'
import {
  AUTHORISATION_METHOD_LABELS,
  AUTHORISATION_STATUSES,
  AUTHORISATION_STATUS_HINTS,
  AUTHORISATION_STATUS_LABELS,
  authorisationService,
  authorisationServicesFor,
  type AuthorisationMethod,
  type AuthorisationStatus
} from '@shared/domain/reference-types'
import { todayInLondon } from '@shared/domain/dates'
import { DateInput, Field, GlassButton, GlassModal, Select, TextArea, TextInput, toast, useConfirm } from '@renderer/components/ui'
import { ReadOnlyNote } from '@renderer/components/licence/ReadOnlyNote'
import { WriteButton } from '@renderer/components/licence/WriteButton'
import { ReauthCancelled, withReauth } from '@renderer/components/session/reauth'
import { useApiMutation } from '@renderer/lib/api'
import { formatDate } from '@renderer/lib/format'
import { refusedField } from '@renderer/screens/clients/kit/ui'
import { CodeStatusBadge, Problem, REFERENCE_QUERIES, SecretReveal, SectionTitle } from './kit'

export interface AuthorisationDialogProps {
  client: { id: number; name: string; type: ClientType }
  authorisation: AgentAuthorisation | null
  /** Services already recorded for the client (each has one row). */
  taken: readonly string[]
  vault: VaultStatus
  onClose: () => void
}

const STATUS_OPTIONS = AUTHORISATION_STATUSES.map((s) => ({ value: s, label: AUTHORISATION_STATUS_LABELS[s] }))

export function AuthorisationDialog({ client, authorisation: a, taken, vault, onClose }: AuthorisationDialogProps): JSX.Element {
  const today = todayInLondon()
  const services = authorisationServicesFor(client.type).filter((s) => a?.service === s.key || !taken.includes(s.key))
  const [serviceKey, setServiceKey] = useState(a?.service ?? services[0]?.key ?? '')
  const service = authorisationService(serviceKey)
  const [method, setMethod] = useState<AuthorisationMethod | ''>(a?.method ?? '')
  const [status, setStatus] = useState<AuthorisationStatus>(a?.status ?? 'requested')
  const [requestedOn, setRequestedOn] = useState<string | null>(a?.requestedOn ?? null)
  const [codePostedOn, setCodePostedOn] = useState<string | null>(a?.codePostedOn ?? null)
  const [codeReceivedOn, setCodeReceivedOn] = useState<string | null>(a?.codeReceivedOn ?? null)
  const [authorisedOn, setAuthorisedOn] = useState<string | null>(a?.authorisedOn ?? null)
  const [expiresOn, setExpiresOn] = useState<string | null>(a?.expiresOn ?? null)
  const [removedOn, setRemovedOn] = useState<string | null>(a?.removedOn ?? null)
  const [notes, setNotes] = useState(a?.notes ?? '')
  const [code, setCode] = useState('')
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [problem, setProblem] = useState<string | null>(null)
  const problemId = useId()
  const confirm = useConfirm()
  const save = useApiMutation('references.saveAuthorisation', { invalidates: REFERENCE_QUERIES })
  const remove = useApiMutation('references.removeAuthorisation', { invalidates: REFERENCE_QUERIES })
  const setCodeStored = useApiMutation('references.setAuthorisationCode', { invalidates: REFERENCE_QUERIES })
  const look = useApiMutation('references.revealAuthorisationCode')
  const methodOptions = (service?.methods ?? []).map((m) => ({ value: m, label: AUTHORISATION_METHOD_LABELS[m] }))
  const waiting = status === 'requested' || status === 'code_posted'
  const clear = (field: string): void => {
    setErrors((e) => {
      if (!(field in e)) return e
      const n = { ...e }
      delete n[field]
      return n
    })
    setProblem(null)
  }
  const onError = (err: unknown): void => {
    const f = refusedField(err)
    if (f.field) setErrors({ [f.field]: f.message })
    else setProblem(f.message)
  }

  const submit = (): void => {
    if (!service) {
      setErrors({ service: 'Choose the tax service.' })
      return
    }
    const values = { method: method || null, status, requestedOn, codePostedOn, codeReceivedOn, authorisedOn, expiresOn, removedOn, notes: notes.trim() || null }
    save.mutate(a ? { id: a.id, values } : { values: { ...values, clientId: client.id, service: service.key } }, {
      onSuccess: (r) => {
        toast.success(a ? 'Authorisation saved' : `${r.authorisation.serviceLabel} authorisation recorded`, { description: r.note ?? undefined })
        onClose()
      },
      onError
    })
  }

  const del = async (): Promise<void> => {
    if (!a) return
    const ok = await confirm({ title: `Remove the ${a.serviceLabel} authorisation record?`, body: 'The record leaves the file; HMRC’s own authorisation is unaffected. Any code stored with it goes too.', confirmLabel: 'Remove record', tone: 'danger' })
    if (!ok) return
    remove.mutate({ id: a.id }, { onSuccess: () => void (toast.success('Authorisation record removed'), onClose()), onError: (err) => setProblem(refusedField(err).message) })
  }

  const storeCode = (value: string | null): void => {
    if (!a) return
    setCodeStored.mutate(
      { id: a.id, code: value },
      {
        onSuccess: () => {
          setCode('')
          toast.success(value ? 'Code stored in the vault' : 'Code cleared')
        },
        onError: (err) => setErrors({ code: refusedField(err).message })
      }
    )
  }

  const revealCode = async (): Promise<string | null> => {
    if (!a) return null
    try {
      // The code asks for the password again when it wasn't given lately (OD-7); the question is answered here, not as an error.
      return (await withReauth(() => look.mutateAsync({ id: a.id }), { action: REAUTH_ACTIONS.authorisationCode })).code
    } catch (err) {
      if (!(err instanceof ReauthCancelled)) toast.error('The code couldn’t be shown', { description: err instanceof Error ? err.message : String(err) })
      return null
    }
  }

  const dates = (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
      {status !== 'not_requested' && (
        <Field label="Requested on" error={errors.requestedOn ?? null} optional hint={status === 'requested' && !requestedOn ? 'Today, unless another date is given' : undefined}>
          <DateInput
            value={requestedOn}
            max={today}
            onChange={(v) => {
              setRequestedOn(v)
              clear('requestedOn')
            }}
          />
        </Field>
      )}
      {(status === 'code_posted' || codePostedOn || method === 'online_code') && (
        <Field label="Code posted on" error={errors.codePostedOn ?? null} optional hint={status === 'code_posted' && !codePostedOn ? 'Today, unless another date is given' : undefined}>
          <DateInput
            value={codePostedOn}
            max={today}
            onChange={(v) => {
              setCodePostedOn(v)
              clear('codePostedOn')
            }}
          />
        </Field>
      )}
      {(codePostedOn || status === 'code_posted') && (
        <Field label="Code received on" error={errors.codeReceivedOn ?? null} optional hint="When the client passed the code on">
          <DateInput
            value={codeReceivedOn}
            max={today}
            onChange={(v) => {
              setCodeReceivedOn(v)
              clear('codeReceivedOn')
            }}
          />
        </Field>
      )}
      {(waiting || expiresOn) && (
        <Field label="Expires on" error={errors.expiresOn ?? null} optional hint={status === 'code_posted' ? 'HMRC codes are usually valid for 30 days' : 'Requests are usually open for 21 days'}>
          <DateInput
            value={expiresOn}
            onChange={(v) => {
              setExpiresOn(v)
              clear('expiresOn')
            }}
          />
        </Field>
      )}
      {(status === 'active' || authorisedOn) && (
        <Field label="Authorised on" error={errors.authorisedOn ?? null} optional hint={status === 'active' && !authorisedOn ? 'Today, unless another date is given' : undefined}>
          <DateInput
            value={authorisedOn}
            max={today}
            onChange={(v) => {
              setAuthorisedOn(v)
              clear('authorisedOn')
            }}
          />
        </Field>
      )}
      {(status === 'removed' || removedOn) && (
        <Field label="Removed on" error={errors.removedOn ?? null} optional>
          <DateInput
            value={removedOn}
            max={today}
            onChange={(v) => {
              setRemovedOn(v)
              clear('removedOn')
            }}
          />
        </Field>
      )}
    </div>
  )

  return (
    <GlassModal
      open
      onClose={save.isPending ? () => undefined : onClose}
      title={a ? `${a.serviceLabel} authorisation` : 'Record an agent authorisation'}
      description={a ? `${client.name}${a.updatedBy ? ` · last changed by ${a.updatedBy}` : ''}` : `Whether HMRC deals with the practice for ${client.name}, how it was asked for, and what is still waiting on the client.`}
      size="lg"
      closeOnBackdrop={false}
      onSubmit={(e) => {
        e.preventDefault()
        submit()
      }}
      footer={
        <>
          {a && (
            <GlassButton variant="ghost" className="mr-auto text-danger" onClick={() => void del()} loading={remove.isPending} disabled={save.isPending}>
              Remove
            </GlassButton>
          )}
          <GlassButton variant="ghost" onClick={onClose} disabled={save.isPending}>
            Cancel
          </GlassButton>
          <WriteButton variant="primary" type="submit" loading={save.isPending} aria-describedby={problem ? problemId : undefined} data-testid="authorisation-save">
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
            ) : services.length ? (
              <Select
                value={serviceKey}
                onChange={(k) => {
                  setServiceKey(k)
                  setMethod('')
                  clear('service')
                }}
                options={services.map((s) => ({ value: s.key, label: s.label }))}
                autoFocus
              />
            ) : (
              <p className="text-[13px] text-fg-muted">Every service already has a record. Open one to change it.</p>
            )}
          </Field>
          <Field label="How it was asked for" error={errors.method ?? null} optional>
            <Select
              value={method}
              onChange={(m) => {
                setMethod(m)
                clear('method')
              }}
              options={methodOptions}
              placeholder="Not recorded"
            />
          </Field>
        </div>
        <Field label="Status" hint={AUTHORISATION_STATUS_HINTS[status]} error={errors.status ?? null}>
          <Select
            value={status}
            onChange={(s) => {
              setStatus(s)
              clear('status')
            }}
            options={STATUS_OPTIONS}
          />
        </Field>
        {dates}
        {a && (
          <section className="flex flex-col gap-3">
            <SectionTitle>The code HMRC posted</SectionTitle>
            <div className="flex flex-wrap items-center gap-3 text-sm">
              <CodeStatusBadge authorisation={a} size="md" />
              {a.codeHeld && <SecretReveal what="Code" load={revealCode} blocked={vault.unlocked ? null : 'Unlock the vault to show the code'} />}
              {a.codeHeld && (
                <GlassButton size="sm" variant="ghost" onClick={() => storeCode(null)} loading={setCodeStored.isPending} data-print="hide">
                  Clear the code
                </GlassButton>
              )}
            </div>
            {vault.setUp ? (
              vault.unlocked ? (
                <Field label={a.codeHeld ? 'Replace the stored code' : 'Store the code from the letter'} hint="Kept sealed in the vault beside this authorisation, so it goes straight into HMRC online services." error={errors.code ?? null} optional>
                  <div className="flex flex-col gap-2 sm:flex-row">
                    <TextInput
                      className="ref-figures sm:max-w-xs"
                      value={code}
                      onChange={(e) => {
                        setCode(e.target.value)
                        clear('code')
                      }}
                      placeholder="Code from the letter"
                      autoComplete="off"
                      spellCheck={false}
                    />
                    <WriteButton icon={KeyRound} onClick={() => storeCode(code.trim() || null)} disabled={!code.trim()} loading={setCodeStored.isPending}>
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
        )}
        <Field label="Notes" error={errors.notes ?? null} optional>
          <TextArea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />
        </Field>
        <Problem id={problemId} message={problem} />
      </div>
    </GlassModal>
  )
}
