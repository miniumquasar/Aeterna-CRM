/**
 * The client file's HMRC tab, its state and actions (07 §30.2, §30.7): what
 * is on record about the practice's authorisation for the client, read
 * through `hmrcAgent.authorisation` (no call to HMRC), one row per service,
 * and the actions on it: Refresh from HMRC (the client's HMRC record read
 * again through `hmrcSync.refreshClient`, at most once every 5 minutes, and
 * the waiting requests through `hmrcAgent.refresh`, 07 §27.5),
 * cancelling a request the client hasn't answered and, for a partner with
 * the password entered again, de-authorising. Request authorisation… only
 * says which service the dialog is for; the dialog and its hook come with
 * P8.29. AuthorisationView.tsx draws what this returns; ClientHmrcTab.tsx
 * joins the two.
 *
 *   const s = useClientHmrc(clientId)
 *   if (s.state === 'ready') s.cancel(s.rows[0])
 *
 * The VRN and NINO are never held here: de-authorising reads the VRN from
 * the client record just before the call and doesn't keep it, and for
 * Income Tax names only the client, whose NINO main reads from the record
 * (07 §27.3): it is never revealed to this window for that.
 */
import { useEffect, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { roleAtLeast } from '@shared/domain/roles'
import {
  HMRC_AGENT_SERVICES,
  type HmrcAgentService,
  type HmrcAgentType,
  type HmrcAuthorisationRequestInfo,
  type HmrcClientAuthorisation,
  type HmrcConnectionRef,
  type HmrcConnectionState,
  type HmrcDeauthoriseInput,
  type HmrcEnvironmentName,
  type HmrcRelationshipInfo,
  type HmrcRelationshipState,
  type HmrcSyncDiffEntry
} from '@shared/contracts/hmrc'
import { explainHmrcError, isKnownHmrcErrorCode } from '@shared/domain/hmrc/errors'
import { ReauthCancelled, withReauth } from '@renderer/components/session/reauth'
import { confirmAction } from '@renderer/stores/confirm'
import { toast } from '@renderer/stores/toast'
import { ApiCallError, errorMessage, useApiEvent, useApiMutation, useApiQuery } from '@renderer/lib/api'
import { navigate } from '@renderer/stores/router'
import { useActor } from '@renderer/stores/session'

/** The queries an authorisation change refreshes. */
export const CLIENT_HMRC_QUERIES = ['hmrcAgent.authorisation'] as const

/** The queries Refresh from HMRC refreshes: VAT, Income Tax, authorisation and HMRC's suggestions. */
export const CLIENT_HMRC_REFRESH_QUERIES = ['hmrcAgent.authorisation', 'hmrcVat.client', 'hmrcPay.journeys', 'hmrcItsa.client', 'hmrcSync.identity', 'hmrcSync.suggestions', 'deadlines.forClient'] as const

/** How long a refused refresh waits when HMRC's next time isn't known: the 5-minute limit (07 §27.5). */
const REFRESH_INTERVAL_MS = 5 * 60_000

const CHANGE_WORDS: Record<HmrcSyncDiffEntry['change'], [string, string]> = {
  added: ['period added', 'periods added'],
  closed: ['period closed', 'periods closed'],
  moved: ['due date moved', 'due dates moved'],
  reversioned: ['period updated', 'periods updated'],
  superseded: ['period replaced', 'periods replaced'],
  removed: ['period removed', 'periods removed'],
  held: ['change held for a check', 'changes held for a check']
}

/** The refresh's diff as one sentence: what changed, or that nothing did. */
export function refreshSummary(diff: readonly HmrcSyncDiffEntry[]): string {
  if (diff.length === 0) return 'Nothing has changed at HMRC since the last look.'
  const counts = new Map<HmrcSyncDiffEntry['change'], number>()
  for (const d of diff) counts.set(d.change, (counts.get(d.change) ?? 0) + 1)
  const parts = [...counts].map(([change, n]) => `${n} ${CHANGE_WORDS[change][n === 1 ? 0 : 1]}`)
  return `${parts.join(', ')}.`
}

export const HMRC_SERVICE_LABELS: Record<HmrcAgentService, string> = { 'MTD-VAT': 'VAT', 'MTD-IT': 'Income Tax' }
export const HMRC_AGENT_TYPE_LABELS: Record<HmrcAgentType, string> = { main: 'Main agent', supporting: 'Supporting agent' }

/** One service's row of the authorisation section. */
export interface HmrcServiceRow {
  service: HmrcAgentService
  /** VAT has the main agent only; for Income Tax, the type HMRC holds or was asked for, if known. */
  agentType: HmrcAgentType | null
  /** What HMRC last said: the authorised connection's, else the latest; null when never checked. */
  state: HmrcRelationshipState | null
  /** The connection the state is under, or the waiting request was sent from. */
  connection: HmrcConnectionRef | null
  /** "checked {time}": HMRC was last asked. */
  checkedAt: string | null
  /** HMRC's error code when the last check failed. */
  lastErrorCode: string | null
  /** That code as a person reads it (07 §26.3): what HMRC said and what to do; null when there is none. */
  lastError: HmrcAnswer | null
  authorised: boolean
  /** A request the client hasn't answered yet. */
  waiting: HmrcAuthorisationRequestInfo | null
  /** The newest request, whatever became of it. */
  lastRequest: HmrcAuthorisationRequestInfo | null
}

/** HMRC's answer on a row, as a sentence and what to do, with the code kept for a secondary line. */
export interface HmrcAnswer {
  sentence: string
  next: string
  code: string
}

/**
 * The plain sentence for the code kept on a relationship. A documented code
 * gives its own sentence; `HTTP_{status}` falls back by its status; any other
 * code HMRC sent is an answer it gave but the app doesn't know, so it reads
 * as a refusal the software supplier should hear about (never as "couldn't be
 * reached", which is for no answer at all).
 */
export function explainHmrcAnswer(code: string | null): HmrcAnswer | null {
  const c = (code ?? '').trim()
  if (!c) return null
  const status = /^HTTP_(\d{3})$/.exec(c)
  const e = isKnownHmrcErrorCode(c) ? explainHmrcError(c) : explainHmrcError(c, status ? Number(status[1]) : 400)
  return { sentence: e.sentence, next: e.next, code: c }
}

/** The service and agent type the Request authorisation dialog opens on (07 §30.4). */
export interface HmrcRequestTarget {
  service: HmrcAgentService
  agentType: HmrcAgentType | null
}

export interface ClientHmrcReady {
  state: 'ready'
  clientId: number
  clientName: string
  environment: HmrcEnvironmentName
  /** The environment's connections that have not been disconnected. */
  connections: Array<HmrcConnectionRef & { status: HmrcConnectionState }>
  /** The agent services account the header names: the first connected one, else the first held. */
  account: (HmrcConnectionRef & { status: HmrcConnectionState }) | null
  /** A connection is connected, so a request or a check can be sent. */
  connected: boolean
  /** Managers and partners may open Settings → HMRC to connect. */
  canOpenSettings: boolean
  openSettings: () => void
  /** Opens the client file's overview: a row with no identifier on the record offers it (P8.59h). */
  openRecord: () => void
  rows: HmrcServiceRow[]
  /** No service is authorised and no request is waiting. */
  notAuthorised: boolean
  refresh: () => void
  refreshing: boolean
  /** The last refresh's diff, as a sentence; null before one ran. */
  refreshSummary: string | null
  /** When the next refresh may be asked for; the button is disabled until then. */
  nextRefreshAt: string | null
  /** HMRC's refusal of a refresh asked for too soon, as the main process worded it. */
  refreshTooSoon: string | null
  /** The 5-minute limit is in force: Refresh from HMRC is disabled. */
  refreshBlocked: boolean
  /** The person may de-authorise (a partner; the password is asked for again). */
  canDeauthorise: boolean
  requestTarget: HmrcRequestTarget | null
  openRequest: (target: HmrcRequestTarget) => void
  closeRequest: () => void
  cancel: (row: HmrcServiceRow) => void
  /** The stored id of the request being cancelled. */
  cancellingId: number | null
  deauthorise: (row: HmrcServiceRow) => void
  deauthorisingService: HmrcAgentService | null
}

export type ClientHmrcState = { state: 'loading' } | { state: 'error'; error: unknown; retry: () => void; retrying: boolean } | ClientHmrcReady

const newest = (a: string | null, b: string | null): number => (b ?? '').localeCompare(a ?? '')

/** The authorisation section's rows, one per service, from what is on record. */
export function serviceRows(a: HmrcClientAuthorisation): HmrcServiceRow[] {
  return HMRC_AGENT_SERVICES.map((service) => {
    const rels: HmrcRelationshipInfo[] = a.relationships.filter((r) => r.service === service).sort((x, y) => newest(x.lastAttemptAt ?? x.stateSince, y.lastAttemptAt ?? y.stateSince))
    const rel = rels.find((r) => r.state === 'ok') ?? rels[0] ?? null
    const requests = a.requests.filter((r) => r.service === service)
    const waiting = requests.find((r) => r.status === 'pending') ?? null
    const lastRequest = requests[0] ?? null
    const authorised = rel?.state === 'ok'
    return {
      service,
      agentType: service === 'MTD-VAT' ? 'main' : ((authorised ? rel?.agentType : null) ?? waiting?.agentType ?? rel?.agentType ?? lastRequest?.agentType ?? null),
      state: rel?.state ?? null,
      connection: (authorised ? rel?.connection : null) ?? waiting?.connection ?? rel?.connection ?? null,
      checkedAt: rel?.lastAttemptAt ?? null,
      lastErrorCode: rel?.lastErrorCode ?? null,
      lastError: explainHmrcAnswer(rel?.lastErrorCode ?? null),
      authorised,
      waiting,
      lastRequest
    }
  })
}

export function useClientHmrc(clientId: number): ClientHmrcState {
  const queryClient = useQueryClient()
  const actor = useActor()
  const client = useApiQuery('clients.get', { id: clientId })
  const authorisation = useApiQuery('hmrcAgent.authorisation', { clientId })
  useApiEvent('hmrcConnection.changed', () => {
    for (const channel of CLIENT_HMRC_QUERIES) void queryClient.invalidateQueries({ queryKey: [channel] })
  })
  const invalidates = CLIENT_HMRC_QUERIES
  const refreshMutation = useApiMutation('hmrcAgent.refresh', { invalidates })
  const refreshClientMutation = useApiMutation('hmrcSync.refreshClient', { invalidates: CLIENT_HMRC_REFRESH_QUERIES })
  const [summary, setSummary] = useState<string | null>(null)
  const [nextRefreshAt, setNextRefreshAt] = useState<string | null>(null)
  const [tooSoon, setTooSoon] = useState<string | null>(null)
  const [now, setNow] = useState(() => Date.now())
  const blockedUntil = nextRefreshAt ? Date.parse(nextRefreshAt) : NaN
  useEffect(() => {
    if (!Number.isFinite(blockedUntil) || blockedUntil <= now) return
    const timer = setTimeout(() => setNow(Date.now()), Math.min(blockedUntil - now + 50, REFRESH_INTERVAL_MS))
    return () => clearTimeout(timer)
  }, [blockedUntil, now])
  const refreshBlocked = Number.isFinite(blockedUntil) && blockedUntil > now
  const cancelMutation = useApiMutation('hmrcAgent.cancel', { invalidates })
  const deauthoriseMutation = useApiMutation('hmrcAgent.deauthorise', { invalidates })
  const [requestTarget, setRequestTarget] = useState<HmrcRequestTarget | null>(null)
  const [cancellingId, setCancellingId] = useState<number | null>(null)
  const [deauthorisingService, setDeauthorisingService] = useState<HmrcAgentService | null>(null)

  if (client.isPending || authorisation.isPending) return { state: 'loading' }
  if (client.isError || authorisation.isError) {
    const failed = client.isError ? client : authorisation
    return {
      state: 'error',
      error: failed.error,
      retry: () => {
        void client.refetch()
        void authorisation.refetch()
      },
      retrying: client.isFetching || authorisation.isFetching
    }
  }

  const a = authorisation.data
  const rows = serviceRows(a)
  const account = a.connections.find((c) => c.status === 'connected') ?? a.connections[0] ?? null

  const refresh = async (): Promise<void> => {
    if (refreshBlocked) return
    try {
      const r = await refreshClientMutation.mutateAsync({ clientId })
      setTooSoon(null)
      setNextRefreshAt(r.nextRefreshAt)
      setNow(Date.now())
      const text = r.message ?? refreshSummary(r.diff)
      setSummary(text)
      await refreshMutation.mutateAsync({ clientId })
      toast.success('Read from HMRC', { description: r.warning ? `${text} ${r.warning}` : text })
    } catch (err) {
      if (err instanceof ApiCallError && err.code === 'conflict' && err.field === 'clientId') {
        setTooSoon(err.message)
        setNextRefreshAt((prev) => (prev && Date.parse(prev) > Date.now() ? prev : new Date(Date.now() + REFRESH_INTERVAL_MS).toISOString()))
        setNow(Date.now())
        toast.error('Refreshed too recently', { description: err.message })
        return
      }
      toast.error('HMRC couldn’t be read', { description: errorMessage(err) })
    }
  }

  const cancel = async (row: HmrcServiceRow): Promise<void> => {
    const request = row.waiting
    if (!request) return
    const ok = await confirmAction({
      title: `Cancel the ${HMRC_SERVICE_LABELS[row.service]} authorisation request?`,
      body: 'The client’s link stops working, and HMRC is told the request is withdrawn. A new request can be sent at any time.',
      confirmLabel: 'Cancel request',
      cancelLabel: 'Keep it',
      tone: 'danger'
    })
    if (!ok) return
    setCancellingId(request.id)
    try {
      await cancelMutation.mutateAsync({ id: request.id })
      toast.success('Request cancelled', { description: `The ${HMRC_SERVICE_LABELS[row.service]} authorisation request is withdrawn at HMRC.` })
    } catch (err) {
      toast.error('The request couldn’t be cancelled', { description: errorMessage(err) })
    } finally {
      setCancellingId(null)
    }
  }

  /** What De-authorise sends: the VRN from the record, or, for Income Tax, only the client, whose NINO main reads itself. */
  const deauthoriseInput = (row: HmrcServiceRow, connectionId: number): HmrcDeauthoriseInput | string => {
    if (row.service === 'MTD-VAT') {
      const vrn = client.data.vatNumber
      return vrn ? { service: 'MTD-VAT', vrn, clientId, connectionId } : 'The client record has no VAT number. Add it to the record, then try again.'
    }
    return { service: 'MTD-IT', agentType: row.agentType ?? 'main', clientId, connectionId }
  }

  const deauthorise = async (row: HmrcServiceRow): Promise<void> => {
    const connection = row.connection
    if (!row.authorised || !connection) return
    const service = HMRC_SERVICE_LABELS[row.service]
    const ok = await confirmAction({
      title: `De-authorise the practice for ${client.data.name}’s ${service}?`,
      body: `HMRC ends the authority ${connection.arn} holds for this client’s ${service}. AETERNA CRM stops reading it from HMRC, and the client would need to accept a new request to authorise the practice again.`,
      confirmLabel: 'De-authorise',
      tone: 'danger'
    })
    if (!ok) return
    setDeauthorisingService(row.service)
    try {
      const input = deauthoriseInput(row, connection.id)
      if (typeof input === 'string') {
        toast.error('The practice couldn’t be de-authorised', { description: input })
        return
      }
      const r = await withReauth(() => deauthoriseMutation.mutateAsync(input), { action: 'de-authorise a client at HMRC' })
      toast.success(r.result === 'deauthorised' ? 'De-authorised at HMRC' : 'Recorded as ended', {
        description: r.result === 'deauthorised' ? `The practice is no longer authorised for ${client.data.name}’s ${service}.` : `HMRC held no authorisation for ${client.data.name}’s ${service} to end; it is recorded as ended here.`
      })
    } catch (err) {
      if (!(err instanceof ReauthCancelled)) toast.error('The practice couldn’t be de-authorised', { description: errorMessage(err) })
    } finally {
      setDeauthorisingService(null)
    }
  }

  return {
    state: 'ready',
    clientId,
    clientName: client.data.name,
    environment: a.environment,
    connections: a.connections,
    account,
    connected: a.connected,
    canOpenSettings: roleAtLeast(actor?.role, 'manager'),
    openSettings: () => navigate('settings', { section: 'hmrc' }),
    openRecord: () => navigate('clientFile', { clientId }),
    rows,
    notAuthorised: rows.every((r) => !r.authorised && !r.waiting),
    refresh: () => void refresh(),
    refreshing: refreshClientMutation.isPending || refreshMutation.isPending,
    refreshSummary: summary,
    nextRefreshAt,
    refreshTooSoon: refreshBlocked ? tooSoon : null,
    refreshBlocked,
    canDeauthorise: a.canDeauthorise,
    requestTarget,
    openRequest: setRequestTarget,
    closeRequest: () => setRequestTarget(null),
    cancel: (row) => void cancel(row),
    cancellingId,
    deauthorise: (row) => void deauthorise(row),
    deauthorisingService
  }
}
