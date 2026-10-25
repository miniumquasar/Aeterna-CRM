import { useCallback, useEffect, useMemo, useState } from 'react'
import { GlassButton } from '@aether/primitives/GlassButton'
import type { AgentAuthorisation, AuthorisationStatus, Client, ClientIdentifier, ClientReferenceSheet, ConsentMethod, ReferenceMatch } from '@shared/types'
import {
  AUTHORISATION_METHODS,
  AUTHORISATION_SERVICES,
  AUTHORISATION_STATUS_LABELS,
  AUTHORISATION_STATUSES,
  authorisationService,
  CATEGORY_LABELS,
  CONSENT_METHODS,
  kindsFor,
  referenceKind,
  SUGGESTED_EXPIRY_DAYS,
  referenceInputError,
  validateReference,
  type AuthorisationMethodKey,
  type ReferenceCategory
} from '@shared/references'
import { rankClients } from '@renderer/navigation/search'
import { noLongerLabel } from '@shared/client-status'
import { useReferenceTarget } from './references/target'
import { VaultPanel } from './references/VaultPanel'
import { addDays, call, dangerButton, dueText, Field, formatDate, inlineInputClass, inputClass, Notice, SecretReveal, Section, smallButton, todayLocal, toneClass } from './references/ui'
import { confirmAction } from '@renderer/components/ui/Confirm'
import { KEPT_ON_SAVE } from '@renderer/components/forms/reference-note'

export interface ClientOption {
  id: number
  ref: string
  name: string
  business_name?: string | null
  reg_no?: string | null
  other_names?: string | null
  status?: string | null
  company_status?: string | null
}

/** The client list as the pickers use it: those with a client code, with what else they can be found by. */
export const pickerClients = (list: readonly Client[]): ClientOption[] =>
  list.flatMap((c) =>
    c.ref
      ? [{ id: c.id, ref: c.ref, name: c.client_name, business_name: c.business_name, reg_no: c.reg_no, other_names: c.other_names ?? null, status: c.status, company_status: c.company_status }]
      : []
  )

// ── Picking a client ───────────────────────────────────────────────────────

export function ClientPicker({ clients, onPick }: { clients: ClientOption[]; onPick: (ref: string) => void }): JSX.Element {
  const [query, setQuery] = useState('')
  const [refQuery, setRefQuery] = useState('')
  const [found, setFound] = useState<ReferenceMatch[] | null>(null)
  // Ranked as Go to… ranks them: name, code, trading or other name, company number.
  const matches = useMemo(() => rankClients(clients.map((c) => ({ ...c, client_name: c.name })), query, 8), [clients, query])

  const find = async (): Promise<void> => {
    setFound(await window.api.references.find(refQuery))
  }

  return (
    <div className="grid gap-4 md:grid-cols-2">
      <div>
        <Field label="Find a client by name or code" hint="Trading names, other names and company numbers find them too">
          <input className={inputClass} value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Start typing" data-testid="client-picker-find" />
        </Field>
        {matches.length > 0 && (
          <ul className="mt-2 divide-y divide-white/5 rounded-xl border border-white/10">
            {matches.map((c) => (
              <li key={c.ref}>
                <button
                  type="button"
                  className="flex w-full justify-between px-3 py-2 text-left text-sm text-white/80 hover:bg-white/[0.05]"
                  onClick={() => {
                    onPick(c.ref)
                    setQuery('')
                  }}
                >
                  <span>
                    {c.name}
                    {noLongerLabel(c) && <span className="ml-2 rounded-full border border-white/15 px-1.5 text-[11px] text-white/65">{noLongerLabel(c)}</span>}
                  </span>
                  <span className="font-mono text-xs text-white/60">{c.ref}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
      <div>
        <form
          className="flex items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault()
            void find()
          }}
        >
          <div className="flex-1">
            <Field label="Whose reference is this?" hint="UTR, VAT, company number, NINO, PAYE, EORI or any stored reference">
              <input className={`${inputClass} font-mono`} value={refQuery} onChange={(e) => setRefQuery(e.target.value)} />
            </Field>
          </div>
          <GlassButton type="submit" size="sm" disabled={refQuery.trim().length < 4}>
            Find
          </GlassButton>
        </form>
        {found !== null &&
          (found.length === 0 ? (
            <p className="mt-2 text-xs text-white/60">No client has that reference.</p>
          ) : (
            <ul className="mt-2 divide-y divide-white/5 rounded-xl border border-white/10">
              {found.map((m, i) => (
                <li key={`${m.clientRef}-${i}`}>
                  <button type="button" className="w-full px-3 py-2 text-left hover:bg-white/[0.05]" onClick={() => onPick(m.clientRef)}>
                    <span className="text-sm text-white/85">{m.clientName}</span>
                    <span className="block text-xs text-white/60">
                      {m.kind} <span className="font-mono">{m.value}</span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          ))}
      </div>
    </div>
  )
}

// ── References on the client record ────────────────────────────────────────

function Masked({ value }: { value: string }): JSX.Element {
  const [shown, setShown] = useState(false)
  return (
    <span className="inline-flex items-center gap-2">
      <span className="font-mono">{shown ? value : '••••••'}</span>
      <button type="button" className={smallButton} onClick={() => setShown((s) => !s)}>
        {shown ? 'Hide' : 'Show'}
      </button>
    </span>
  )
}

// ── More references ────────────────────────────────────────────────────────

const CLIENT_CATEGORIES: ReferenceCategory[] = ['companies_house', 'hmrc', 'payroll_cis', 'trade', 'pensions', 'charity', 'penalties', 'insolvency', 'aml', 'other']

function IdentifierEditor({ clientRef, item, onDone }: { clientRef: string; item?: ClientIdentifier; onDone: (saved: boolean) => void }): JSX.Element {
  const kinds = kindsFor('client')
  const [kindKey, setKindKey] = useState(item?.kind ?? kinds[0].key)
  const kind = referenceKind(kindKey) ?? kinds[0]
  const [value, setValue] = useState(item?.value ?? '')
  const [issuer, setIssuer] = useState(item?.issuer ?? '')
  const [context, setContext] = useState(item?.context ?? '')
  const [issuedOn, setIssuedOn] = useState(item?.issuedOn ?? '')
  const [validTo, setValidTo] = useState(item?.validTo ?? '')
  const [notes, setNotes] = useState(item?.notes ?? '')
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  // Only an empty or over-long value is refused; one that fails its check is kept and flagged.
  const check = value.trim() ? validateReference(kind.key, value) : null
  const refused = value.trim() ? referenceInputError(kind.key, value) : null

  const save = async (): Promise<void> => {
    setError(null)
    setSaving(true)
    const saved = await call(
      window.api.references.saveClientIdentifier({
        id: item?.id,
        clientRef,
        kind: kind.key,
        value,
        issuer,
        context,
        issuedOn: issuedOn || null,
        validTo: validTo || null,
        status: item?.status ?? 'active',
        notes
      }),
      setError
    )
    setSaving(false)
    if (saved) onDone(true)
  }

  return (
    <div className="space-y-3 rounded-2xl border border-aether/20 bg-black/20 p-4">
      <div className="grid gap-3 md:grid-cols-2">
        <Field label="Reference type">
          <select className={inputClass} value={kind.key} disabled={item !== undefined} onChange={(e) => setKindKey(e.target.value)}>
            {CLIENT_CATEGORIES.map((cat) => (
              <optgroup key={cat} label={CATEGORY_LABELS[cat]}>
                {kinds
                  .filter((k) => k.category === cat)
                  .map((k) => (
                    <option key={k.key} value={k.key}>
                      {k.label}
                    </option>
                  ))}
              </optgroup>
            ))}
          </select>
        </Field>
        <Field
          label="Reference"
          hint={`${kind.format}${kind.example ? ` — for example ${kind.example}` : ''}`}
          error={refused}
          warning={refused || !check ? null : check.ok ? (check.warning ?? null) : `${check.error} ${KEPT_ON_SAVE}`}
        >
          <input className={`${inputClass} font-mono`} value={value} onChange={(e) => setValue(e.target.value)} />
        </Field>
        {kind.context && (
          <Field label={kind.context}>
            <input className={inputClass} value={context} onChange={(e) => setContext(e.target.value)} />
          </Field>
        )}
        {kind.askIssuer && (
          <Field label={kind.issuer}>
            <input className={inputClass} value={issuer} onChange={(e) => setIssuer(e.target.value)} />
          </Field>
        )}
        {(kind.dates === 'issued' || kind.dates === 'validity') && (
          <Field label={kind.dates === 'validity' ? 'Checked on' : 'Issued on'}>
            <input type="date" className={inputClass} value={issuedOn} onChange={(e) => setIssuedOn(e.target.value)} />
          </Field>
        )}
        {kind.dates === 'validity' && (
          <Field label="Valid until" hint="For example the ID document’s expiry">
            <input type="date" className={inputClass} value={validTo} onChange={(e) => setValidTo(e.target.value)} />
          </Field>
        )}
        <Field label="Notes">
          <input className={inputClass} value={notes} onChange={(e) => setNotes(e.target.value)} />
        </Field>
      </div>
      {kind.note && <p className="max-w-prose text-xs text-white/60">{kind.note}</p>}
      {check?.ok && check.value !== value.trim() && <p className="text-xs text-white/60">Saved as {check.value}</p>}
      {error && <Notice tone="error">{error}</Notice>}
      <div className="flex gap-2">
        <GlassButton variant="primary" size="sm" loading={saving} disabled={!check || refused !== null} onClick={() => void save()}>
          Save reference
        </GlassButton>
        <GlassButton variant="ghost" size="sm" onClick={() => onDone(false)}>
          Cancel
        </GlassButton>
      </div>
    </div>
  )
}

// ── Agent authorisations ───────────────────────────────────────────────────

function AuthorisationEditor({
  clientRef,
  service,
  current,
  onDone
}: {
  clientRef: string
  service: string
  current?: AgentAuthorisation
  onDone: (saved: boolean) => void
}): JSX.Element {
  const spec = authorisationService(service)
  const today = todayLocal()
  const [status, setStatus] = useState<AuthorisationStatus>(current?.status ?? 'requested')
  const [method, setMethod] = useState<string>(current?.method ?? spec?.methods[0] ?? '')
  const [requestedOn, setRequestedOn] = useState(current?.requestedOn ?? today)
  const [expiresOn, setExpiresOn] = useState(current?.expiresOn ?? addDays(today, SUGGESTED_EXPIRY_DAYS.requested ?? 21))
  const [authorisedOn, setAuthorisedOn] = useState(current?.authorisedOn ?? '')
  const [notes, setNotes] = useState(current?.notes ?? '')
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  const changeStatus = (next: AuthorisationStatus): void => {
    setStatus(next)
    const days = SUGGESTED_EXPIRY_DAYS[next]
    if (days && requestedOn) setExpiresOn(addDays(requestedOn, days))
    if (next === 'active' && !authorisedOn) setAuthorisedOn(today)
  }

  const save = async (): Promise<void> => {
    setError(null)
    setSaving(true)
    const saved = await call(
      window.api.references.saveAuthorisation({
        clientRef,
        service,
        method: method || null,
        status,
        requestedOn: requestedOn || null,
        expiresOn: status === 'requested' || status === 'code_posted' ? expiresOn || null : current?.expiresOn ?? null,
        authorisedOn: authorisedOn || null,
        notes
      }),
      setError
    )
    setSaving(false)
    if (saved) onDone(true)
  }

  return (
    <div className="mt-3 space-y-3 rounded-2xl border border-aether/20 bg-black/20 p-4">
      <div className="grid gap-3 md:grid-cols-3">
        <Field label="Status">
          <select className={inputClass} value={status} onChange={(e) => changeStatus(e.target.value as AuthorisationStatus)}>
            {AUTHORISATION_STATUSES.map((s) => (
              <option key={s} value={s}>
                {AUTHORISATION_STATUS_LABELS[s]}
              </option>
            ))}
          </select>
        </Field>
        <Field label="How">
          <select className={inputClass} value={method} onChange={(e) => setMethod(e.target.value)}>
            {(spec?.methods ?? []).map((m) => (
              <option key={m} value={m}>
                {AUTHORISATION_METHODS[m as AuthorisationMethodKey]}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Requested on">
          <input type="date" className={inputClass} value={requestedOn} onChange={(e) => setRequestedOn(e.target.value)} />
        </Field>
        {(status === 'requested' || status === 'code_posted') && (
          <Field label="Expires on" hint={status === 'code_posted' ? 'HMRC codes are usually valid for 30 days' : 'Requests are usually open for 21 days'}>
            <input type="date" className={inputClass} value={expiresOn} onChange={(e) => setExpiresOn(e.target.value)} />
          </Field>
        )}
        {status === 'active' && (
          <Field label="Authorised on">
            <input type="date" className={inputClass} value={authorisedOn} onChange={(e) => setAuthorisedOn(e.target.value)} />
          </Field>
        )}
        <Field label="Notes">
          <input className={inputClass} value={notes} onChange={(e) => setNotes(e.target.value)} />
        </Field>
      </div>
      {error && <Notice tone="error">{error}</Notice>}
      <div className="flex gap-2">
        <GlassButton variant="primary" size="sm" loading={saving} onClick={() => void save()}>
          Save authorisation
        </GlassButton>
        <GlassButton variant="ghost" size="sm" onClick={() => onDone(false)}>
          Cancel
        </GlassButton>
      </div>
    </div>
  )
}

function AuthorisationCode({ authorisation, onChanged }: { authorisation: AgentAuthorisation; onChanged: () => void }): JSX.Element | null {
  const [code, setCode] = useState('')
  const [error, setError] = useState<string | null>(null)
  if (!authorisation.hasCode && authorisation.status !== 'code_posted') return null
  const store = async (value: string | null): Promise<void> => {
    setError(null)
    if (await call(window.api.vault.setAuthorisationCode(authorisation.id, value), setError)) {
      setCode('')
      onChanged()
    }
  }
  return (
    <div className="mt-2 flex flex-wrap items-center gap-2">
      <span className="text-xs text-white/55">Postal code</span>
      {authorisation.hasCode ? (
        <>
          <SecretReveal
            load={async () => {
              const r = await call(window.api.vault.revealAuthorisationCode(authorisation.id), setError)
              return r ? r.code : null
            }}
          />
          <button type="button" className={smallButton} onClick={() => void store(null)}>
            Clear
          </button>
        </>
      ) : (
        <form
          className="flex items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault()
            void store(code)
          }}
        >
          <input className={`${inlineInputClass} w-44 font-mono`} value={code} onChange={(e) => setCode(e.target.value)} placeholder="Code from the letter" aria-label="Postal authorisation code" />
          <button type="submit" className={smallButton} disabled={!code.trim()}>
            Store code
          </button>
        </form>
      )}
      {error && <span className="text-xs text-rose-300">{error}</span>}
    </div>
  )
}

// ── Permission to hold sign-in details ─────────────────────────────────────

function PermissionPanel({ sheet, onChanged }: { sheet: ClientReferenceSheet; onChanged: () => void }): JSX.Element {
  const today = todayLocal()
  const [givenOn, setGivenOn] = useState(today)
  const [method, setMethod] = useState<ConsentMethod>('signed_agreement')
  const [evidence, setEvidence] = useState('')
  const [scope, setScope] = useState('')
  const [notes, setNotes] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const consent = sheet.consent
  const governmentLogins = sheet.credentials.filter((c) => c.kind === 'government_sign_in').length
  const past = sheet.consentHistory.filter((c) => c.withdrawnOn !== null)

  const record = async (): Promise<void> => {
    setError(null)
    setBusy(true)
    const saved = await call(window.api.vault.recordConsent({ clientRef: sheet.client.ref, givenOn, method, evidence, scope, notes }), setError)
    setBusy(false)
    if (saved) onChanged()
  }

  const withdraw = async (): Promise<void> => {
    const what = governmentLogins === 0 ? 'No HMRC or GOV.UK sign-ins are stored for this client.' : `This deletes ${governmentLogins} stored HMRC or GOV.UK sign-in${governmentLogins === 1 ? '' : 's'} for this client.`
    if (!(await confirmAction({ title: `Withdraw ${sheet.client.name}’s permission?`, body: what, confirm: 'Withdraw permission', tone: 'danger' }))) return
    if (await call(window.api.vault.withdrawConsent(sheet.client.ref), setError)) onChanged()
  }

  return (
    <div className="space-y-3">
      {consent ? (
        <div className="flex flex-wrap items-start justify-between gap-3 rounded-2xl border border-white/10 p-4">
          <div className="space-y-1 text-sm">
            <p className="text-white/85">
              Given on {formatDate(consent.givenOn)} — {CONSENT_METHODS[consent.method].toLowerCase()}
            </p>
            {consent.scope && <p className="text-xs text-white/55">Covers: {consent.scope}</p>}
            {consent.evidence && <p className="text-xs text-white/55">Filed: {consent.evidence}</p>}
            {consent.notes && <p className="text-xs text-white/60">{consent.notes}</p>}
            <p className="text-xs text-white/60">Recorded by {consent.recordedBy ?? 'someone'} on {formatDate(consent.recordedAt)}</p>
          </div>
          {sheet.canReveal && (
            <button type="button" className={dangerButton} onClick={() => void withdraw()}>
              Withdraw permission
            </button>
          )}
        </div>
      ) : sheet.canReveal ? (
        <div className="space-y-3 rounded-2xl border border-white/10 p-4">
          <p className="max-w-prose text-sm text-white/65">
            No permission is on record. Record it when the client has signed the authority, and their HMRC and GOV.UK sign-in details can then be stored.
          </p>
          <div className="grid gap-3 md:grid-cols-2">
            <Field label="Given on">
              <input type="date" className={inputClass} value={givenOn} max={today} onChange={(e) => setGivenOn(e.target.value)} />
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
            <Field label="Where the signed authority is filed">
              <input className={inputClass} value={evidence} onChange={(e) => setEvidence(e.target.value)} />
            </Field>
            <Field label="What it covers" hint="For example HMRC Government Gateway and Companies House">
              <input className={inputClass} value={scope} onChange={(e) => setScope(e.target.value)} />
            </Field>
          </div>
          <Field label="Notes">
            <input className={inputClass} value={notes} onChange={(e) => setNotes(e.target.value)} />
          </Field>
          <GlassButton variant="primary" size="sm" loading={busy} disabled={!givenOn} onClick={() => void record()}>
            Record permission
          </GlassButton>
        </div>
      ) : (
        <p className="text-sm text-white/60">No permission is on record. A partner or manager can record it.</p>
      )}
      {!consent && governmentLogins > 0 && (
        <Notice tone="warn">
          {governmentLogins} HMRC or GOV.UK sign-in{governmentLogins === 1 ? ' is' : 's are'} stored for this client without permission on record — saved
          before the app recognised {governmentLogins === 1 ? 'it' : 'them'} as a government sign-in, or moved from the older logins list. Record the client’s
          permission, or remove {governmentLogins === 1 ? 'it' : 'them'} below.
        </Notice>
      )}
      {error && <Notice tone="error">{error}</Notice>}
      {past.length > 0 && (
        <details className="text-xs text-white/60">
          <summary className="cursor-pointer">Earlier permissions ({past.length})</summary>
          <ul className="mt-2 space-y-1">
            {past.map((c) => (
              <li key={c.id}>
                Given {formatDate(c.givenOn)}, withdrawn {formatDate(c.withdrawnOn)} by {c.withdrawnBy ?? 'someone'}
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  )
}

// ── The screen ─────────────────────────────────────────────────────────────

/** Everything that identifies one client to HMRC, Companies House and others, plus authorisations and stored logins. */
export function ClientReferences(): JSX.Element {
  const target = useReferenceTarget((s) => s.clientRef)
  const setTarget = useReferenceTarget((s) => s.setClientRef)
  const [clients, setClients] = useState<ClientOption[]>([])
  const [sheet, setSheet] = useState<ClientReferenceSheet | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [editingIdentifier, setEditingIdentifier] = useState<ClientIdentifier | 'new' | null>(null)
  const [editingService, setEditingService] = useState<string | null>(null)
  const [addService, setAddService] = useState('')
  const [vaultRefresh, setVaultRefresh] = useState(0)
  const today = todayLocal()

  useEffect(() => {
    void window.api.getClients().then((list) => setClients(pickerClients(list))).catch(() => setClients([]))
  }, [])

  const load = useCallback(async () => {
    if (!target) {
      setSheet(null)
      return
    }
    setError(null)
    const next = await call(window.api.references.getClientSheet(target), setError)
    setSheet(next)
  }, [target])

  useEffect(() => {
    void load()
  }, [load])

  const removeIdentifier = async (item: ClientIdentifier): Promise<void> => {
    if (!(await confirmAction({ title: `Delete ${referenceKind(item.kind)?.label ?? item.kind} ${item.value}?`, confirm: 'Delete reference', tone: 'danger' }))) return
    await call(window.api.references.deleteClientIdentifier(item.id), setError)
    await load()
  }

  const toggleClosed = async (item: ClientIdentifier): Promise<void> => {
    await call(
      window.api.references.saveClientIdentifier({ ...item, status: item.status === 'active' ? 'closed' : 'active' }),
      setError
    )
    await load()
  }

  const servicesToAdd = useMemo(() => {
    if (!sheet) return []
    const have = new Set(sheet.authorisations.map((a) => a.service))
    const category = sheet.client.category ?? ''
    return AUTHORISATION_SERVICES.filter((s) => !have.has(s.key)).sort(
      (a, b) => Number(b.appliesTo.includes(category)) - Number(a.appliesTo.includes(category))
    )
  }, [sheet])

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <header>
        <p className="mt-1 max-w-prose text-sm text-white/50">
          Every reference a client is known by, the authorisations you hold for them, and their stored logins.
        </p>
      </header>

      <Section title={sheet ? sheet.client.name : 'Choose a client'} description={sheet ? `Client code ${sheet.client.ref}` : undefined}>
        <ClientPicker
          clients={clients}
          onPick={(ref) => {
            setEditingIdentifier(null)
            setEditingService(null)
            setTarget(ref)
          }}
        />
      </Section>

      {error && <Notice tone="error">{error}</Notice>}

      {sheet && (
        <>
          <Section title="On the client record" description="Change these on the client record itself.">
            <dl className="grid gap-x-6 gap-y-4 sm:grid-cols-2 xl:grid-cols-3">
              {sheet.core.map((c) => (
                <div key={c.key}>
                  <dt className="text-xs text-white/50">{c.label}</dt>
                  <dd className="mt-0.5 text-sm text-white/85">
                    {c.value === null ? <span className="text-white/55">Not recorded</span> : c.secret ? <Masked value={c.value} /> : <span className="select-all font-mono">{c.value}</span>}
                  </dd>
                </div>
              ))}
              {sheet.derived.map((d) => (
                <div key={d.label}>
                  <dt className="text-xs text-white/50">{d.label}</dt>
                  <dd className="mt-0.5 select-all font-mono text-sm text-white/85">{d.value}</dd>
                  <p className="text-[11px] text-white/60">{d.note}</p>
                </div>
              ))}
            </dl>
          </Section>

          <Section
            title="More references"
            description="Customs, pensions, property, penalties, insolvency and anything else HMRC or others know this client by."
            actions={
              editingIdentifier === null ? (
                <button type="button" className={smallButton} onClick={() => setEditingIdentifier('new')}>
                  Add a reference
                </button>
              ) : undefined
            }
          >
            <div className="space-y-4">
              {editingIdentifier === 'new' && (
                <IdentifierEditor
                  clientRef={sheet.client.ref}
                  onDone={(saved) => {
                    setEditingIdentifier(null)
                    if (saved) void load()
                  }}
                />
              )}
              {sheet.identifiers.length === 0 && editingIdentifier !== 'new' && <p className="text-sm text-white/60">None recorded yet.</p>}
              {CLIENT_CATEGORIES.map((cat) => {
                const items = sheet.identifiers.filter((i) => referenceKind(i.kind)?.category === cat)
                if (items.length === 0) return null
                return (
                  <div key={cat}>
                    <h3 className="mb-2 text-xs text-white/60">{CATEGORY_LABELS[cat]}</h3>
                    <ul className="divide-y divide-white/5">
                      {items.map((item) => {
                        const kind = referenceKind(item.kind)
                        const validity = dueText(item.validTo, today, 'Valid for', 'Expired')
                        return (
                          <li key={item.id} className="py-2">
                            {editingIdentifier !== 'new' && editingIdentifier?.id === item.id ? (
                              <IdentifierEditor
                                clientRef={sheet.client.ref}
                                item={item}
                                onDone={(saved) => {
                                  setEditingIdentifier(null)
                                  if (saved) void load()
                                }}
                              />
                            ) : (
                              <div className={`flex flex-wrap items-center gap-x-3 gap-y-1 ${item.status === 'closed' ? 'opacity-50' : ''}`}>
                                <span className="w-60 shrink-0 text-sm text-white/75">{kind?.label ?? item.kind}</span>
                                <span className="select-all font-mono text-sm text-white/90">{item.value}</span>
                                {item.context && <span className="text-xs text-white/50">{item.context}</span>}
                                {item.issuer && <span className="text-xs text-white/50">{item.issuer}</span>}
                                {item.issuedOn && <span className="text-xs text-white/60">{formatDate(item.issuedOn)}</span>}
                                {validity && <span className={`text-xs ${toneClass[validity.tone]}`}>{validity.text}</span>}
                                {item.status === 'closed' && <span className="text-xs text-white/50">Closed</span>}
                                {item.warning && <span className="text-xs text-amber-200/80">{item.warning}</span>}
                                <span className="ml-auto flex gap-2">
                                  <button type="button" className={smallButton} onClick={() => setEditingIdentifier(item)}>
                                    Edit
                                  </button>
                                  <button type="button" className={smallButton} onClick={() => void toggleClosed(item)}>
                                    {item.status === 'active' ? 'Mark closed' : 'Reopen'}
                                  </button>
                                  <button type="button" className={dangerButton} onClick={() => void removeIdentifier(item)}>
                                    Delete
                                  </button>
                                </span>
                              </div>
                            )}
                          </li>
                        )
                      })}
                    </ul>
                  </div>
                )
              })}
            </div>
          </Section>

          <Section title="Agent authorisations" description="Whether you are authorised for each tax, how, and what is still waiting on the client.">
            <ul className="divide-y divide-white/5">
              {sheet.authorisations.map((a) => {
                const due = a.status === 'requested' || a.status === 'code_posted' ? dueText(a.expiresOn, today, 'Expires', 'Expired') : null
                return (
                  <li key={a.id} className="py-3">
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                      <span className="w-64 shrink-0 text-sm text-white/85">{authorisationService(a.service)?.label ?? a.service}</span>
                      <span className={`text-sm ${a.status === 'active' ? 'text-emerald-200/85' : a.overdue ? 'text-rose-300' : 'text-white/65'}`}>
                        {AUTHORISATION_STATUS_LABELS[a.status]}
                      </span>
                      {a.method && <span className="text-xs text-white/60">{AUTHORISATION_METHODS[a.method as AuthorisationMethodKey] ?? a.method}</span>}
                      {a.status === 'active' && a.authorisedOn && <span className="text-xs text-white/60">since {formatDate(a.authorisedOn)}</span>}
                      {due && <span className={`text-xs ${toneClass[due.tone]}`}>{due.text}</span>}
                      {editingService !== a.service && (
                        <button type="button" className={`${smallButton} ml-auto`} onClick={() => setEditingService(a.service)}>
                          Update
                        </button>
                      )}
                    </div>
                    <AuthorisationCode authorisation={a} onChanged={() => void load()} />
                    {editingService === a.service && (
                      <AuthorisationEditor
                        clientRef={sheet.client.ref}
                        service={a.service}
                        current={a}
                        onDone={(saved) => {
                          setEditingService(null)
                          if (saved) void load()
                        }}
                      />
                    )}
                  </li>
                )
              })}
            </ul>
            {sheet.authorisations.length === 0 && <p className="text-sm text-white/60">No authorisations recorded yet.</p>}
            {editingService !== null && !sheet.authorisations.some((a) => a.service === editingService) && (
              <AuthorisationEditor
                clientRef={sheet.client.ref}
                service={editingService}
                onDone={(saved) => {
                  setEditingService(null)
                  setAddService('')
                  if (saved) void load()
                }}
              />
            )}
            {editingService === null && servicesToAdd.length > 0 && (
              <div className="mt-4 flex flex-wrap items-end gap-2">
                <div className="min-w-[16rem]">
                  <Field label="Add a service">
                    <select className={inputClass} value={addService} onChange={(e) => setAddService(e.target.value)}>
                      <option value="">Choose…</option>
                      {servicesToAdd.map((s) => (
                        <option key={s.key} value={s.key}>
                          {s.label}
                        </option>
                      ))}
                    </select>
                  </Field>
                </div>
                <button type="button" className={smallButton} disabled={!addService} onClick={() => setEditingService(addService)}>
                  Add
                </button>
              </div>
            )}
          </Section>

          <Section title="Permission to hold sign-in details" description="Needed before this client’s HMRC or GOV.UK sign-in details can be stored.">
            <PermissionPanel
              sheet={sheet}
              onChanged={() => {
                void load()
                setVaultRefresh((n) => n + 1)
              }}
            />
          </Section>

          <Section title="Stored logins" description="Secrets are encrypted with the vault passphrase. Every reveal is logged.">
            <VaultPanel
              owner="client"
              clientRef={sheet.client.ref}
              consentOnRecord={sheet.consent !== null}
              refreshKey={vaultRefresh}
              onChanged={() => void load()}
            />
          </Section>
        </>
      )}
    </div>
  )
}
