/**
 * The client file's identity confirmation, drawn (07 §30.2, §27.1, §27.3;
 * OD-78 (c)): what the client's record says beside what HMRC returned, fact
 * by fact; main's warning as a note that is always in view (HMRC's VAT record
 * gives no name, so the person decides on the data there is); the other live
 * clients that may be the same business, each opening its file; the one
 * action main recommends, with its button where there is one; and **This is
 * the client**, once, before HMRC's record feeds the file, whenever main
 * allows it, with or without a name. Nothing HMRC returned is written to the
 * record here. Confirming is a manager's or a partner's; anyone else sees
 * why they can't. Visual only (CLAUDE.md, State Separation): it shows the
 * `hmrcSync.identity` answer it is given and calls back; nothing is read,
 * compared or decided here.
 */
import { ArrowUpRight, BadgeCheck, Fingerprint, Pencil, ShieldCheck, TriangleAlert, Users } from 'lucide-react'
import type { HmrcClientIdentity, HmrcIdentityAction, HmrcIdentityFact } from '@shared/contracts/hmrc'
import { ReadOnlyNote } from '@renderer/components/licence/ReadOnlyNote'
import { WriteButton } from '@renderer/components/licence/WriteButton'
import { EmptyState, GlassBadge, GlassButton, GlassCard, Loading, LoadProblem } from '@renderer/components/ui'
import { formatDateTime, plural } from '@renderer/lib/format'

export interface IdentityReady {
  state: 'ready'
  identity: HmrcClientIdentity
  /** While the confirmation is being saved. */
  confirming: boolean
  /** Confirms what is shown is this client: the name shown, or null when HMRC gave none. The hook sends the date shown with it. */
  onConfirm: (businessName: string | null) => void
  /** While the recommended action is running. */
  acting?: boolean
  /** Runs the action main recommends: the check with HMRC, the client's details, or the choice of filing client. Without it, the sentence stands alone. */
  onRecommended?: (action: HmrcIdentityAction) => void
  /** Opens the file of a client that may be the same business. Without it, the clients are named, not linked. */
  onOpenClient?: (clientId: number) => void
}

export type IdentityViewProps = { state: 'loading' } | { state: 'error'; error: unknown; retry: () => void; retrying: boolean } | IdentityReady

export function IdentityView(props: IdentityViewProps): JSX.Element {
  if (props.state === 'loading') return <Loading label="Reading the business HMRC returns…" />
  if (props.state === 'error') return <LoadProblem size="sm" title="The business HMRC returns couldn’t be read" error={props.error} onRetry={props.retry} retrying={props.retrying} />
  const { identity: id, confirming, onConfirm, acting = false, onRecommended, onOpenClient } = props
  const subtitle = id.seenAt ? `HMRC as at ${formatDateTime(id.seenAt)}` : 'Not read from HMRC yet'
  const facts = id.facts ?? []
  const matches = id.possibleMatches ?? []
  const others = id.otherPossibleMatches ?? 0
  // Once confirmed, a recommendation to confirm has been followed.
  const recommended = id.recommended && !(id.confirmed && id.recommended.action === 'confirm') ? id.recommended : null
  // An answer with no name, no facts and no warning has nothing to confirm on.
  const nothingYet = facts.length === 0 && id.hmrcBusinessName === null && !id.warning && !id.confirmed
  return (
    <GlassCard title="Identity" subtitle={subtitle} data-testid="client-hmrc-identity">
      {nothingYet ? (
        <EmptyState
          size="sm"
          icon={Fingerprint}
          title="No business name from HMRC yet"
          body={`What HMRC holds for ${id.clientName}’s VAT number appears here once HMRC’s record has been read, to be confirmed as this client before it updates the file.`}
        />
      ) : (
        <div className="flex flex-col gap-4">
          {facts.length > 0 ? <Facts clientName={id.clientName} facts={facts} /> : <Names identity={id} />}
          {id.warning && (
            <div className="flex items-start gap-2 rounded-xl border border-warning/25 bg-warning-soft px-4 py-3" role="note" data-testid="client-hmrc-identity-warning">
              <TriangleAlert size={16} strokeWidth={1.8} className="mt-0.5 shrink-0 text-warning" aria-hidden />
              <p className="text-[13px] leading-5 text-fg">{id.warning}</p>
            </div>
          )}
          {(matches.length > 0 || others > 0) && (
            <div className="flex flex-col gap-1" data-testid="client-hmrc-identity-matches">
              <p className="text-[13px] text-fg-muted">Other clients that may be the same business</p>
              <ul className="flex flex-col divide-y divide-line/10" aria-label="Other clients that may be the same business">
                {matches.map((m) => (
                  <li key={m.id} className="flex flex-wrap items-center gap-x-2 gap-y-1 py-2 text-[13px]" data-testid={`client-hmrc-identity-match-${m.id}`}>
                    <Users size={14} strokeWidth={1.8} className="shrink-0 text-fg-muted" aria-hidden />
                    {onOpenClient ? (
                      <button
                        type="button"
                        className="inline-flex items-center gap-1 rounded text-accent-text underline-offset-2 hover:underline focus-visible:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
                        onClick={() => onOpenClient(m.id)}
                        aria-label={`Open ${m.name}`}
                      >
                        {m.name}
                        <ArrowUpRight size={13} strokeWidth={1.8} aria-hidden />
                      </button>
                    ) : (
                      <span className="text-fg">{m.name}</span>
                    )}
                    <span className="text-fg-muted">{m.sharesText}</span>
                  </li>
                ))}
                {others > 0 && (
                  <li className="py-2 text-[13px] text-fg-muted" data-testid="client-hmrc-identity-matches-more">
                    {matches.length > 0 ? 'And ' : ''}
                    {plural(others, 'other client')} that {others === 1 ? 'isn’t' : 'aren’t'} yours to open. A manager or partner can look.
                  </li>
                )}
              </ul>
            </div>
          )}
          {recommended && (
            <div className="flex flex-col gap-2" data-testid="client-hmrc-identity-recommended">
              <p className="text-[13px] text-fg">
                <span className="text-fg-muted">Recommended: </span>
                {recommended.sentence}
              </p>
              {onRecommended && <RecommendedButton action={recommended.action} hasFilerChoice={Boolean(id.shared)} acting={acting} onRecommended={onRecommended} />}
            </div>
          )}
          {id.confirmed ? (
            <p className="flex items-center gap-2 text-[13px] text-success" data-testid="client-hmrc-identity-confirmed">
              <BadgeCheck size={16} strokeWidth={1.8} aria-hidden />
              {id.confirmedAt ? `Confirmed as this client on ${formatDateTime(id.confirmedAt)}` : 'Confirmed as this client'}
            </p>
          ) : (
            <div className="flex flex-col gap-2">
              <p className="text-[13px] text-fg-muted">Nothing from HMRC’s record updates {id.clientName}’s file until a manager or partner confirms this business is the client.</p>
              {id.canConfirm ? (
                <div>
                  <WriteButton size="sm" variant="primary" icon={BadgeCheck} loading={confirming} onClick={() => onConfirm(id.hmrcBusinessName)} data-print="hide">
                    This is the client
                  </WriteButton>
                </div>
              ) : (
                id.reason && (
                  <p className="text-[13px] text-fg-muted" data-testid="client-hmrc-identity-reason">
                    {id.reason}
                  </p>
                )
              )}
              <ReadOnlyNote what="confirm the business HMRC returns" />
            </div>
          )}
        </div>
      )}
    </GlassCard>
  )
}

/** Each fact main compared: the record beside HMRC, in main's words. */
function Facts({ clientName, facts }: { clientName: string; facts: HmrcIdentityFact[] }): JSX.Element {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-[13px]" data-testid="client-hmrc-identity-facts">
        <caption className="sr-only">What the record says for {clientName} beside what HMRC returned</caption>
        <thead>
          <tr className="text-fg-muted">
            <th scope="col" className="py-1.5 pr-4 font-normal">
              <span className="sr-only">Fact</span>
            </th>
            <th scope="col" className="py-1.5 pr-4 font-normal">
              This client’s record
            </th>
            <th scope="col" className="py-1.5 font-normal">
              HMRC
            </th>
          </tr>
        </thead>
        <tbody className="divide-y divide-line/10">
          {facts.map((f) => (
            <tr key={f.id} data-testid={`client-hmrc-identity-fact-${f.id}`} data-agreement={f.agreement}>
              <th scope="row" className="py-2 pr-4 align-top font-normal text-fg-muted">
                {f.label}
              </th>
              <td className="py-2 pr-4 align-top text-fg">{f.record ?? <span className="text-fg-muted">Not on the record</span>}</td>
              <td className="py-2 align-top text-fg">
                <span className="flex flex-wrap items-center gap-2">
                  {f.hmrc ?? <span className="text-fg-muted">Not given by HMRC</span>}
                  {f.agreement === 'differs' && (
                    <GlassBadge size="sm" tone="warning" dot>
                      Differs
                    </GlassBadge>
                  )}
                  {f.agreement === 'match' && (
                    <GlassBadge size="sm" tone="success" dot>
                      Agrees
                    </GlassBadge>
                  )}
                </span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

/** The two names alone, for an answer that carries no facts. */
function Names({ identity: id }: { identity: HmrcClientIdentity }): JSX.Element {
  return (
    <dl className="grid gap-x-6 gap-y-3 text-[13px] sm:grid-cols-2">
      <div className="flex flex-col gap-1">
        <dt className="text-fg-muted">This client</dt>
        <dd className="text-fg" data-testid="client-hmrc-identity-client">
          {id.clientName}
        </dd>
      </div>
      <div className="flex flex-col gap-1">
        <dt className="text-fg-muted">The business HMRC returns</dt>
        <dd className="flex flex-wrap items-center gap-2 text-fg" data-testid="client-hmrc-identity-hmrc">
          {id.hmrcBusinessName === null ? (
            <span className="text-fg-muted">No name given by HMRC</span>
          ) : (
            <>
              <span>{id.hmrcBusinessName}</span>
              {!id.namesMatch && (
                <GlassBadge size="sm" tone="warning" dot>
                  The names differ
                </GlassBadge>
              )}
            </>
          )}
        </dd>
      </div>
    </dl>
  )
}

/** The recommended action's button, where it has one; confirming is **This is the client** below. */
function RecommendedButton({ action, hasFilerChoice, acting, onRecommended }: { action: HmrcIdentityAction; hasFilerChoice: boolean; acting: boolean; onRecommended: (action: HmrcIdentityAction) => void }): JSX.Element | null {
  if (action === 'checkWithHmrc') {
    return (
      <div>
        <WriteButton size="sm" variant="secondary" icon={ShieldCheck} loading={acting} onClick={() => onRecommended(action)} data-print="hide" data-testid="client-hmrc-identity-check">
          Check with HMRC
        </WriteButton>
      </div>
    )
  }
  if (action === 'correctVatNumber') {
    return (
      <div>
        <WriteButton size="sm" variant="secondary" icon={Pencil} onClick={() => onRecommended(action)} data-print="hide" data-testid="client-hmrc-identity-details">
          Open the client’s details
        </WriteButton>
      </div>
    )
  }
  if (action === 'chooseFiler' && hasFilerChoice) {
    return (
      <div>
        <GlassButton size="sm" variant="secondary" icon={Users} onClick={() => onRecommended(action)} data-print="hide" data-testid="client-hmrc-identity-choose-filer">
          Choose the client that files
        </GlassButton>
      </div>
    )
  }
  return null
}
