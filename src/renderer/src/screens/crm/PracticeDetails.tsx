import { useCallback, useEffect, useState } from 'react'
import { GlassButton } from '@aether/primitives/GlassButton'
import type { AuthorisationWaitingRow, PracticeIdentifier, PracticeIdentifierList, VaultStatus } from '@shared/types'
import {
  AUTHORISATION_STATUS_LABELS,
  authorisationService,
  CATEGORY_LABELS,
  HANDLING_NOTES,
  kindsFor,
  referenceInputError,
  validateReference,
  type AuthorisationStatusKey,
  type ReferenceCategory,
  type ReferenceKind
} from '@shared/references'
import { useUiStore } from '@renderer/stores/ui'
import { useReferenceTarget } from './references/target'
import { GovernmentSignInSwitch, VaultPanel } from './references/VaultPanel'
import { WorkbookPasswords } from './references/WorkbookPasswords'
import { call, dangerButton, dueText, Field, formatDate, inputClass, Notice, Section, smallButton, todayLocal, toneClass } from './references/ui'
import { confirmAction } from '@renderer/components/ui/Confirm'

const PRACTICE_CATEGORIES: ReferenceCategory[] = ['agent', 'companies_house', 'regulation', 'firm']

function PracticeEditor({ kind, item, onDone }: { kind: ReferenceKind; item?: PracticeIdentifier; onDone: (saved: boolean) => void }): JSX.Element {
  const [value, setValue] = useState(item?.value ?? '')
  const [issuer, setIssuer] = useState(item?.issuer ?? '')
  const [context, setContext] = useState(item?.context ?? '')
  const [issuedOn, setIssuedOn] = useState(item?.issuedOn ?? '')
  const [renewalDue, setRenewalDue] = useState(item?.renewalDue ?? '')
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
      window.api.references.savePractice({ id: item?.id, kind: kind.key, value, issuer, context, issuedOn: issuedOn || null, renewalDue: renewalDue || null, notes }),
      setError
    )
    setSaving(false)
    if (saved) onDone(true)
  }

  return (
    <div className="mt-3 space-y-3 rounded-2xl border border-aether/20 bg-black/20 p-4">
      <div className="grid gap-3 md:grid-cols-2">
        <Field
          label={kind.label}
          hint={`${kind.format}${kind.example ? ` — for example ${kind.example}` : ''}`}
          error={refused}
          warning={refused || !check ? null : check.ok ? (check.warning ?? null) : `${check.error} Saving keeps it as entered, with this note.`}
        >
          <input className={`${inputClass} font-mono`} value={value} onChange={(e) => setValue(e.target.value)} autoFocus />
        </Field>
        {kind.askIssuer && (
          <Field label={kind.issuer}>
            <input className={inputClass} value={issuer} onChange={(e) => setIssuer(e.target.value)} />
          </Field>
        )}
        {kind.context && (
          <Field label={kind.context}>
            <input className={inputClass} value={context} onChange={(e) => setContext(e.target.value)} />
          </Field>
        )}
        {kind.dates === 'renewal' && (
          <Field label="Renewal due">
            <input type="date" className={inputClass} value={renewalDue} onChange={(e) => setRenewalDue(e.target.value)} />
          </Field>
        )}
        {kind.dates === 'issued' && (
          <Field label="Issued on">
            <input type="date" className={inputClass} value={issuedOn} onChange={(e) => setIssuedOn(e.target.value)} />
          </Field>
        )}
        <Field label="Notes">
          <input className={inputClass} value={notes} onChange={(e) => setNotes(e.target.value)} />
        </Field>
      </div>
      {check?.ok && check.value !== value.trim() && <p className="text-xs text-white/60">Saved as {check.value}</p>}
      {error && <Notice tone="error">{error}</Notice>}
      <div className="flex gap-2">
        <GlassButton variant="primary" size="sm" loading={saving} disabled={!check || refused !== null} onClick={() => void save()}>
          Save
        </GlassButton>
        <GlassButton variant="ghost" size="sm" onClick={() => onDone(false)}>
          Cancel
        </GlassButton>
      </div>
    </div>
  )
}

/** The firm's own references and registrations, what is waiting on clients, and the practice's stored logins. */
export function PracticeDetails(): JSX.Element {
  const navigateTo = useUiStore((s) => s.navigateTo)
  const setTarget = useReferenceTarget((s) => s.setClientRef)
  const [list, setList] = useState<PracticeIdentifierList>({ items: [], canEdit: false })
  const [waiting, setWaiting] = useState<AuthorisationWaitingRow[]>([])
  const [editing, setEditing] = useState<{ kind: string; item?: PracticeIdentifier } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [vaultStatus, setVaultStatus] = useState<VaultStatus | null>(null)
  const today = todayLocal()

  const load = useCallback(async () => {
    setList(await window.api.references.listPractice())
    setWaiting(await window.api.references.listWaitingAuthorisations())
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const remove = async (item: PracticeIdentifier, label: string): Promise<void> => {
    if (!(await confirmAction({ title: `Delete the ${label.toLowerCase()} ${item.value}?`, confirm: 'Delete', tone: 'danger' }))) return
    await call(window.api.references.deletePractice(item.id), setError)
    await load()
  }

  const openClient = (clientRef: string): void => {
    setTarget(clientRef)
    navigateTo('references')
  }

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <header>
        <p className="mt-1 max-w-prose text-sm text-white/50">
          Your firm’s own references and registrations, authorisations still waiting on clients, and the practice’s stored logins.
          {!list.canEdit && ' Partners and managers can change these.'}
        </p>
      </header>
      {error && <Notice tone="error">{error}</Notice>}

      {PRACTICE_CATEGORIES.map((category) => (
        <Section key={category} title={CATEGORY_LABELS[category]}>
          <ul className="divide-y divide-white/5">
            {kindsFor('practice')
              .filter((k) => k.category === category)
              .map((kind) => {
                const items = list.items.filter((i) => i.kind === kind.key)
                return (
                  <li key={kind.key} className="py-3">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0 flex-1">
                        <p className="text-sm text-white/80">{kind.label}</p>
                        {items.length === 0 && <p className="text-xs text-white/55">Not recorded</p>}
                        {items.map((item) => {
                          const due = dueText(item.renewalDue, today)
                          return (
                            <div key={item.id} className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1">
                              <span className="select-all font-mono text-sm text-white/90">{item.value}</span>
                              {item.issuer && <span className="text-xs text-white/50">{item.issuer}</span>}
                              {item.context && <span className="text-xs text-white/50">{item.context}</span>}
                              {due && <span className={`text-xs ${toneClass[due.tone]}`}>{due.text}</span>}
                              {item.warning && <span className="text-xs text-amber-200/80">{item.warning}</span>}
                              {list.canEdit && (
                                <>
                                  <button type="button" className={smallButton} onClick={() => setEditing({ kind: kind.key, item })}>
                                    Edit
                                  </button>
                                  <button type="button" className={dangerButton} onClick={() => void remove(item, kind.label)}>
                                    Delete
                                  </button>
                                </>
                              )}
                            </div>
                          )
                        })}
                        {kind.note && <p className="mt-1 max-w-prose text-xs text-white/60">{kind.note}</p>}
                      </div>
                      {list.canEdit && (kind.repeatable || items.length === 0) && editing?.kind !== kind.key && (
                        <button type="button" className={smallButton} onClick={() => setEditing({ kind: kind.key })}>
                          {items.length ? 'Add another' : 'Add'}
                        </button>
                      )}
                    </div>
                    {editing?.kind === kind.key && (
                      <PracticeEditor
                        key={editing.item?.id ?? 'new'}
                        kind={kind}
                        item={editing.item}
                        onDone={(saved) => {
                          setEditing(null)
                          if (saved) void load()
                        }}
                      />
                    )}
                  </li>
                )
              })}
          </ul>
        </Section>
      ))}

      <Section title="Authorisations waiting on clients" description="Requests sent and codes posted that the client hasn’t completed yet, soonest expiry first.">
        {waiting.length === 0 ? (
          <p className="text-sm text-white/60">Nothing is waiting.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="text-xs text-white/60">
                <tr>
                  <th className="py-2 pr-4 font-normal">Client</th>
                  <th className="py-2 pr-4 font-normal">Service</th>
                  <th className="py-2 pr-4 font-normal">Status</th>
                  <th className="py-2 pr-4 font-normal">Expires</th>
                  <th className="py-2 font-normal">
                    <span className="sr-only">Open</span>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/5">
                {waiting.map((w) => {
                  const due = dueText(w.expiresOn, today, 'Expires', 'Expired')
                  return (
                    <tr key={w.id}>
                      <td className="py-2 pr-4 text-white/85">{w.clientName}</td>
                      <td className="py-2 pr-4 text-white/70">{authorisationService(w.service)?.label ?? w.service}</td>
                      <td className="py-2 pr-4 text-white/70">{AUTHORISATION_STATUS_LABELS[w.status as AuthorisationStatusKey]}</td>
                      <td className={`py-2 pr-4 ${due ? toneClass[due.tone] : 'text-white/60'}`}>{due ? `${formatDate(w.expiresOn)} — ${due.text.toLowerCase()}` : 'No date'}</td>
                      <td className="py-2 text-right">
                        <button type="button" className={smallButton} onClick={() => openClient(w.clientRef)}>
                          Open
                        </button>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </Section>

      <Section title="Stored logins" description="The practice’s own portal logins. Secrets are encrypted with the vault passphrase and every reveal is logged.">
        <div className="space-y-4">
          {vaultStatus && <GovernmentSignInSwitch status={vaultStatus} onStatus={setVaultStatus} />}
          <VaultPanel owner="practice" onStatus={setVaultStatus} refreshKey={vaultStatus?.governmentSignIn.allowed ? 1 : 0} />
        </div>
      </Section>

      {vaultStatus?.canManage && (
        <Section title="Passwords from the master workbook">
          <WorkbookPasswords status={vaultStatus} onOpenClient={openClient} />
        </Section>
      )}

      <Section title="How some items are handled">
        <dl className="space-y-3">
          {HANDLING_NOTES.map((n) => (
            <div key={n.item}>
              <dt className="text-sm text-white/80">{n.item}</dt>
              <dd className="max-w-prose text-xs text-white/50">{n.how}</dd>
            </div>
          ))}
        </dl>
      </Section>
    </div>
  )
}
