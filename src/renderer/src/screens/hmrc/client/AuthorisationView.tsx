/**
 * The client file's HMRC tab, drawn (07 §30.2): the header (environment
 * badge, the connected agent services account, Refresh from HMRC) and the
 * authorisation section, one row per service (VAT; Income Tax, main or
 * supporting agent) with HMRC's status, the connection it is under and
 * "checked {time}", and Request authorisation…, Cancel request and
 * De-authorise. *Not connected* says how to connect (managers and partners
 * get a button to Settings → HMRC); *Not authorised* offers Request
 * authorisation. A row with no identifier on the record (no VAT number or
 * NINO) offers **Open the client's record**, the client file's overview
 * (07 §30.2 *States*, P8.59h). Visual only (CLAUDE.md, State Separation): everything it
 * shows and does comes from useClientHmrc().
 */
import { Landmark, RefreshCw, Send, Settings2, ShieldOff, UserRound, XCircle } from 'lucide-react'
import type { HmrcRelationshipState, HmrcRequestStatus } from '@shared/contracts/hmrc'
import { ReadOnlyNote } from '@renderer/components/licence/ReadOnlyNote'
import { WriteButton } from '@renderer/components/licence/WriteButton'
import { EmptyState, GlassBadge, GlassButton, GlassCard, Loading, LoadProblem, type Tone } from '@renderer/components/ui'
import { formatDate, formatDateTime } from '@renderer/lib/format'
import { navigate } from '@renderer/stores/router'
import { EnvironmentBadge } from '../settings/HmrcSettingsView'
import { HMRC_AGENT_TYPE_LABELS, HMRC_SERVICE_LABELS, type ClientHmrcReady, type ClientHmrcState, type HmrcServiceRow } from './useClientHmrc'

const STATE_LABEL: Record<HmrcRelationshipState, string> = {
  unknown: 'Not checked yet',
  ok: 'Authorised',
  not_authorised: 'Not authorised',
  not_enrolled: 'Not signed up for this service at HMRC',
  insolvent: 'Insolvent at HMRC',
  not_found: 'HMRC doesn’t know this client',
  invalid_identifier: 'HMRC refused the identifier',
  missing_identifier: 'No identifier on the record',
  no_obligations: 'No obligations at HMRC',
  shared_identifier: 'The identifier is on another client'
}

const STATE_TONE: Record<HmrcRelationshipState, Tone> = {
  unknown: 'neutral',
  ok: 'success',
  not_authorised: 'warning',
  not_enrolled: 'warning',
  insolvent: 'danger',
  not_found: 'danger',
  invalid_identifier: 'danger',
  missing_identifier: 'warning',
  no_obligations: 'neutral',
  shared_identifier: 'warning'
}

/** What became of the newest request, when none is waiting and the practice isn't authorised. */
const REQUEST_OUTCOME: Partial<Record<HmrcRequestStatus, string>> = {
  rejected: 'The client turned down the last request',
  expired: 'The last request expired unanswered',
  cancelled: 'The last request was cancelled',
  deauthorised: 'The authorisation was ended',
  partialauth: 'The client accepted, but hasn’t signed up for Making Tax Digital yet'
}

export function AuthorisationView(props: ClientHmrcState): JSX.Element {
  if (props.state === 'loading') return <Loading label="Reading the client’s HMRC record…" />
  if (props.state === 'error') return <LoadProblem size="sm" title="The client’s HMRC record couldn’t be read" error={props.error} onRetry={props.retry} retrying={props.retrying} />
  return (
    <div className="flex flex-col gap-4" data-testid="client-hmrc">
      <Header s={props} />
      {props.connected ? <Authorisation s={props} /> : <NotConnected s={props} />}
    </div>
  )
}

function Header({ s }: { s: ClientHmrcReady }): JSX.Element {
  return (
    <div className="flex flex-col gap-1">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <EnvironmentBadge environment={s.environment} />
          <span className="text-[13px] text-fg-muted" data-testid="client-hmrc-account">
            {s.account ? (
              <>
                Agent services account <span className="ref-figures text-fg">{s.account.arn}</span>
                {s.connections.length > 1 ? ` and ${s.connections.length - 1} more` : ''}
              </>
            ) : (
              'No agent services account is connected'
            )}
          </span>
        </div>
        {s.connected && (
          <WriteButton size="sm" variant="ghost" icon={RefreshCw} loading={s.refreshing} disabled={s.refreshBlocked} onClick={s.refresh} data-print="hide">
            Refresh from HMRC
          </WriteButton>
        )}
      </div>
      {s.connected && (s.refreshTooSoon || s.refreshSummary) && (
        <div className="flex flex-col gap-0.5 text-[13px]" data-testid="client-hmrc-refresh">
          <p className="text-fg">{s.refreshTooSoon ?? s.refreshSummary}</p>
          {s.refreshBlocked && s.nextRefreshAt && <p className="text-fg-muted">Refresh from HMRC again after {formatDateTime(s.nextRefreshAt)}.</p>}
        </div>
      )}
    </div>
  )
}

function NotConnected({ s }: { s: ClientHmrcReady }): JSX.Element {
  return (
    <GlassCard>
      <EmptyState
        size="sm"
        icon={Landmark}
        title="Not connected to HMRC"
        body={
          s.canOpenSettings
            ? `Connect the practice’s agent services account in Settings → HMRC, and ${s.clientName}’s VAT and Income Tax authorisation can be requested and checked here. A partner connects it.`
            : `A partner connects the practice’s agent services account in Settings → HMRC. Once it is connected, ${s.clientName}’s VAT and Income Tax authorisation can be requested and checked here. Ask a manager or partner.`
        }
        action={
          s.canOpenSettings ? (
            <GlassButton size="sm" variant="secondary" icon={Settings2} onClick={s.openSettings}>
              Open Settings → HMRC
            </GlassButton>
          ) : undefined
        }
      />
    </GlassCard>
  )
}

function Authorisation({ s }: { s: ClientHmrcReady }): JSX.Element {
  return (
    <GlassCard title="Authorisation" subtitle={`Whether ${s.clientName} has authorised the practice at HMRC, service by service.`} data-testid="client-hmrc-authorisation">
      <div className="flex flex-col gap-4">
        {s.notAuthorised && (
          <EmptyState
            size="sm"
            icon={Send}
            title="Not authorised"
            body={`${s.clientName} hasn’t authorised the practice for VAT or Income Tax through software yet. Send a request, and the client accepts it at HMRC with the link it gives.`}
            action={
              <WriteButton size="sm" variant="primary" icon={Send} onClick={() => s.openRequest({ service: 'MTD-VAT', agentType: 'main' })}>
                Request authorisation
              </WriteButton>
            }
          />
        )}
        <ul className="flex flex-col divide-y divide-line/10">
          {s.rows.map((row) => (
            <li key={row.service}>
              <ServiceRow row={row} s={s} />
            </li>
          ))}
        </ul>
        <ReadOnlyNote what="request or end the client’s HMRC authorisation" />
      </div>
    </GlassCard>
  )
}

function ServiceRow({ row, s }: { row: HmrcServiceRow; s: ClientHmrcReady }): JSX.Element {
  const outcome = !row.authorised && !row.waiting && row.lastRequest ? REQUEST_OUTCOME[row.lastRequest.status] : undefined
  return (
    <div className="flex flex-wrap items-start justify-between gap-3 py-3" data-testid={`client-hmrc-${row.service}`}>
      <div className="flex min-w-0 flex-col gap-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-medium text-fg">{HMRC_SERVICE_LABELS[row.service]}</span>
          {row.service === 'MTD-IT' && row.agentType && (
            <GlassBadge size="sm" tone="neutral">
              {HMRC_AGENT_TYPE_LABELS[row.agentType]}
            </GlassBadge>
          )}
          <StatusBadge row={row} />
        </div>
        <p className="text-[13px] text-fg-muted">
          {row.connection ? (
            <>
              Under <span className="ref-figures">{row.connection.arn}</span>
            </>
          ) : (
            'No connection yet'
          )}
          {' · '}
          {row.checkedAt ? `checked ${formatDateTime(row.checkedAt)}` : 'not checked with HMRC yet'}
        </p>
        {row.waiting && <p className="text-[13px] text-fg-muted">Sent {formatDateTime(row.waiting.createdAt)}; the client’s link expires on {formatDate(row.waiting.expiresOn)}.</p>}
        {outcome && <p className="text-[13px] text-fg-muted">{outcome}.</p>}
        {row.lastError && !row.authorised && (
          <div className="flex flex-col gap-0.5" data-testid={`client-hmrc-${row.service}-answer`}>
            <p className="text-[13px] text-fg">{row.lastError.sentence}</p>
            <p className="text-[13px] text-fg-muted">{row.lastError.next}</p>
            <p className="ref-figures text-[11px] text-fg-subtle">HMRC’s code: {row.lastError.code}</p>
          </div>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-2" data-print="hide">
        {row.waiting ? (
          <WriteButton size="sm" variant="secondary" icon={XCircle} loading={s.cancellingId === row.waiting.id} onClick={() => s.cancel(row)}>
            Cancel request
          </WriteButton>
        ) : row.authorised ? (
          s.canDeauthorise && (
            <WriteButton size="sm" variant="danger" icon={ShieldOff} loading={s.deauthorisingService === row.service} onClick={() => s.deauthorise(row)}>
              De-authorise
            </WriteButton>
          )
        ) : row.state === 'missing_identifier' ? (
          <GlassButton size="sm" variant="secondary" icon={UserRound} onClick={() => navigate('clientFile', { clientId: s.clientId })} data-testid={`client-hmrc-${row.service}-open-record`}>
            Open the client’s record
          </GlassButton>
        ) : (
          <WriteButton size="sm" variant="secondary" icon={Send} onClick={() => s.openRequest({ service: row.service, agentType: row.agentType })}>
            Request authorisation…
          </WriteButton>
        )}
      </div>
    </div>
  )
}

function StatusBadge({ row }: { row: HmrcServiceRow }): JSX.Element {
  if (row.authorised || !row.waiting) {
    const state = row.state ?? 'unknown'
    return (
      <GlassBadge size="sm" tone={STATE_TONE[state]} dot>
        {STATE_LABEL[state]}
      </GlassBadge>
    )
  }
  return (
    <GlassBadge size="sm" tone="info" dot>
      Waiting for the client
    </GlassBadge>
  )
}
