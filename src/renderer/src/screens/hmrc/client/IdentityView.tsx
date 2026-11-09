/**
 * The client file's identity confirmation, drawn (07 §30.2, §27.1, §27.3):
 * the business name HMRC returns for the client's VAT number beside the
 * client's own record, a hint when the two names differ (a hint, not a
 * check), and **This is the client**, once, before HMRC's record feeds the
 * file. HMRC's name is shown, never written to the record. Confirming is a
 * manager's or a partner's; anyone else sees why they can't. Visual only
 * (CLAUDE.md, State Separation): it shows the `hmrcSync.identity` answer it
 * is given and calls back on confirm; nothing is read or decided here.
 */
import { BadgeCheck, Fingerprint } from 'lucide-react'
import type { HmrcClientIdentity } from '@shared/contracts/hmrc'
import { ReadOnlyNote } from '@renderer/components/licence/ReadOnlyNote'
import { WriteButton } from '@renderer/components/licence/WriteButton'
import { EmptyState, GlassBadge, GlassCard, Loading, LoadProblem } from '@renderer/components/ui'
import { formatDateTime } from '@renderer/lib/format'

export interface IdentityReady {
  state: 'ready'
  identity: HmrcClientIdentity
  /** While the confirmation is being saved. */
  confirming: boolean
  /** Confirms the name shown is this client; sent back with that name. */
  onConfirm: (businessName: string) => void
}

export type IdentityViewProps = { state: 'loading' } | { state: 'error'; error: unknown; retry: () => void; retrying: boolean } | IdentityReady

export function IdentityView(props: IdentityViewProps): JSX.Element {
  if (props.state === 'loading') return <Loading label="Reading the business HMRC returns…" />
  if (props.state === 'error') return <LoadProblem size="sm" title="The business HMRC returns couldn’t be read" error={props.error} onRetry={props.retry} retrying={props.retrying} />
  const { identity: id, confirming, onConfirm } = props
  const subtitle = id.seenAt ? `HMRC as at ${formatDateTime(id.seenAt)}` : 'Not read from HMRC yet'
  return (
    <GlassCard title="Identity" subtitle={subtitle} data-testid="client-hmrc-identity">
      {id.hmrcBusinessName === null ? (
        <EmptyState
          size="sm"
          icon={Fingerprint}
          title="No business name from HMRC yet"
          body={`The business HMRC holds for ${id.clientName}’s VAT number appears here once HMRC’s record has been read, to be confirmed as this client before it updates the file.`}
        />
      ) : (
        <div className="flex flex-col gap-4">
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
                <span>{id.hmrcBusinessName}</span>
                {!id.namesMatch && (
                  <GlassBadge size="sm" tone="warning" dot>
                    The names differ
                  </GlassBadge>
                )}
              </dd>
            </div>
          </dl>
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
                  <WriteButton size="sm" variant="primary" icon={BadgeCheck} loading={confirming} onClick={() => onConfirm(id.hmrcBusinessName ?? '')} data-print="hide">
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
