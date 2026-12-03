/**
 * Settings → HMRC → Sync's shadow mode, the feed and held changes: state and
 * actions (07 §29.4, §29.11, §30.1, §30.7). It reads the sync's status
 * (`hmrcSync.status`: the feed setting, the pilot list, the shadow ledger and
 * the sign-offs that count), *What HMRC would change* (`hmrcSync.shadowDiff`)
 * and the changes the breaker holds (`hmrcSync.held`), and makes a partner's
 * decisions through the `hmrcSync.*` channels: mark a difference explained,
 * sign shadow mode off for chosen clients (then add them to the pilot) or for
 * every client, move **HMRC may update deadlines** between `off`, `pilot` and
 * `all`, take a client off the pilot, and accept or reject held changes. Each
 * decision asks for the password again when it wasn't confirmed in the last
 * few minutes (withReauth); main enforces the roles, the sign-off and the
 * password whatever this shows. Managers get the same figures with nothing to
 * decide. ShadowView.tsx draws what this returns.
 *
 *   const s = useHmrcShadow()
 *   if (s.state === 'ready' && s.canDecide) s.setFeed('pilot')
 */
import { useState } from 'react'
import type { HmrcClientRef, HmrcFeedMode, HmrcHeldChangeInfo, HmrcHeldChanges, HmrcRejectedChangeInfo, HmrcShadowResultInfo, HmrcSignOffScope, HmrcSyncStatus } from '@shared/contracts/hmrc'
import { ReauthCancelled, withReauth } from '@renderer/components/session/reauth'
import { confirmAction } from '@renderer/stores/confirm'
import { toast } from '@renderer/stores/toast'
import { errorMessage, useApiMutation, useApiQuery } from '@renderer/lib/api'
import { plural } from '@renderer/lib/format'

/** The setting's three positions, as the screen names them. */
export const HMRC_FEED_LABELS: Record<HmrcFeedMode, string> = { off: 'Off (shadow mode)', pilot: 'Pilot clients', all: 'Every client' }

/** The queries a decision here refreshes. */
const SYNC_QUERIES = ['hmrcSync.status', 'hmrcSync.shadowDiff', 'hmrcSync.held'] as const

/** One position of the setting, and whether it may be chosen now (the sign-off of 07 §29.4). */
export interface HmrcFeedOption {
  mode: HmrcFeedMode
  label: string
  enabled: boolean
  /** Why it can't be chosen, in words; null when it can. */
  why: string | null
}

/** One client's shadow results, newest look first, with its differences counted. */
export interface HmrcShadowClient {
  client: HmrcClientRef
  results: HmrcShadowResultInfo[]
  differences: number
  unexplained: number
}

/** One client in *Held changes*: what the breaker holds for it now, and its rejections still in force (OD-71). */
export interface HmrcHeldClient {
  client: HmrcClientRef
  held: HmrcHeldChangeInfo | null
  /** Newest first, as `hmrcSync.held` gives them. */
  rejected: HmrcRejectedChangeInfo[]
}

export interface HmrcShadowReady {
  state: 'ready'
  status: HmrcSyncStatus
  /** A partner: explain, sign off, move the setting and the pilot, decide held changes. */
  canDecide: boolean
  canExplain: boolean
  refreshing: boolean
  refresh: () => void
  // The feed setting.
  feedOptions: HmrcFeedOption[]
  setFeed: (mode: HmrcFeedMode) => void
  settingFeed: boolean
  // The pilot and the sign-off.
  /** Clients ticked in the ledger, to sign off and add to the pilot. */
  chosen: number[]
  toggleChosen: (clientId: number) => void
  signOffChosen: () => void
  signOffAll: () => void
  signingOff: HmrcSignOffScope | null
  removeFromPilot: (clientId: number) => void
  removingId: number | null
  // What HMRC would change.
  unexplainedOnly: boolean
  setUnexplainedOnly: (only: boolean) => void
  clients: HmrcShadowClient[]
  /** Marks one difference (`entry`, its place in the result's diff) or all of a result's (`null`) explained. */
  explain: (resultId: number, entry: number | null) => void
  /** `${resultId}:${entry ?? 'all'}` while it is being marked. */
  explaining: string | null
  // Held changes.
  held: HmrcHeldChanges
  /** The held changes and the rejections in force, client by client: the clients with something held first. */
  heldClients: HmrcHeldClient[]
  accept: (client: HmrcClientRef) => void
  reject: (client: HmrcClientRef) => void
  decidingId: number | null
}

export type HmrcShadowState = { state: 'loading' } | { state: 'error'; error: unknown; retry: () => void; retrying: boolean } | HmrcShadowReady

/** The key `explaining` holds while a result's difference (or all of them) is being marked. */
export function explainKey(resultId: number, entry: number | null): string {
  return `${resultId}:${entry ?? 'all'}`
}

/** The results grouped by client, in the order the clients first appear (newest look first). */
export function shadowByClient(results: readonly HmrcShadowResultInfo[]): HmrcShadowClient[] {
  const out = new Map<number, HmrcShadowClient>()
  for (const r of results) {
    const c = out.get(r.client.id) ?? { client: r.client, results: [], differences: 0, unexplained: 0 }
    c.results.push(r)
    c.differences += r.diff.length
    c.unexplained += r.diff.filter((d) => d.explained === null).length
    out.set(r.client.id, c)
  }
  return [...out.values()]
}

/** *Held changes* client by client: each held client with its rejections in force, then the clients with only rejections. */
export function heldByClient(held: HmrcHeldChanges): HmrcHeldClient[] {
  const out = new Map<number, HmrcHeldClient>()
  for (const h of held.clients) out.set(h.client.id, { client: h.client, held: h, rejected: [] })
  for (const r of held.rejected ?? []) {
    const c = out.get(r.client.id) ?? { client: r.client, held: null, rejected: [] }
    c.rejected.push(r)
    out.set(r.client.id, c)
  }
  return [...out.values()]
}

/** Which positions may be chosen now: `pilot` needs a pilot covered by a sign-off, `all` a sign-off for every client. */
export function feedOptions(status: HmrcSyncStatus): HmrcFeedOption[] {
  const signedOff = new Set(status.signOffs.flatMap((s) => s.clients.map((c) => c.id)))
  const everyClient = status.signOffs.some((s) => s.scope === 'all')
  const pilot = status.feed.pilot
  const uncovered = everyClient ? [] : pilot.filter((c) => !signedOff.has(c.id))
  const decide = status.canDecide ? null : 'Only a partner can change who HMRC feeds the deadlines of.'
  const pilotWhy = decide ?? (pilot.length === 0 ? 'Sign off shadow mode for some clients and add them to the pilot first.' : uncovered.length > 0 ? `Shadow mode isn’t signed off for ${uncovered.map((c) => c.name).join(', ')}.` : null)
  const allWhy = decide ?? (everyClient ? null : 'Sign off shadow mode for every client first.')
  return [
    { mode: 'off', label: HMRC_FEED_LABELS.off, enabled: decide === null, why: decide },
    { mode: 'pilot', label: HMRC_FEED_LABELS.pilot, enabled: pilotWhy === null || status.feed.mode === 'pilot', why: status.feed.mode === 'pilot' ? null : pilotWhy },
    { mode: 'all', label: HMRC_FEED_LABELS.all, enabled: allWhy === null || status.feed.mode === 'all', why: status.feed.mode === 'all' ? null : allWhy }
  ]
}

export function useHmrcShadow(): HmrcShadowState {
  const [unexplainedOnly, setUnexplainedOnly] = useState(false)
  const [chosen, setChosen] = useState<number[]>([])
  const [explaining, setExplaining] = useState<string | null>(null)
  const [signingOff, setSigningOff] = useState<HmrcSignOffScope | null>(null)
  const [removingId, setRemovingId] = useState<number | null>(null)
  const [decidingId, setDecidingId] = useState<number | null>(null)
  const status = useApiQuery('hmrcSync.status', undefined)
  const shadow = useApiQuery('hmrcSync.shadowDiff', { unexplainedOnly })
  const held = useApiQuery('hmrcSync.held', undefined)
  const invalidates = SYNC_QUERIES
  const explainMutation = useApiMutation('hmrcSync.markExplained', { invalidates })
  const signOffMutation = useApiMutation('hmrcSync.signOff', { invalidates })
  const pilotMutation = useApiMutation('hmrcSync.setPilot', { invalidates })
  const feedMutation = useApiMutation('hmrcSync.setFeed', { invalidates })
  const acceptMutation = useApiMutation('hmrcSync.acceptHeld', { invalidates })
  const rejectMutation = useApiMutation('hmrcSync.rejectHeld', { invalidates })

  const queries = [status, shadow, held]
  if (queries.some((q) => q.isPending)) return { state: 'loading' }
  const failed = queries.find((q) => q.isError)
  if (failed || !status.data || !shadow.data || !held.data) {
    return {
      state: 'error',
      error: failed?.error ?? null,
      retry: () => {
        for (const q of queries) if (q.isError) void q.refetch()
      },
      retrying: queries.some((q) => q.isFetching)
    }
  }
  const s = status.data

  /** Runs a partner's decision with the password, and says when it was refused. */
  const decide = async <T>(run: () => Promise<T>, action: string, refused: string): Promise<T | null> => {
    try {
      return await withReauth(run, { action })
    } catch (err) {
      if (!(err instanceof ReauthCancelled)) toast.error(refused, { description: errorMessage(err) })
      return null
    }
  }

  const explain = async (resultId: number, entry: number | null): Promise<void> => {
    setExplaining(explainKey(resultId, entry))
    const r = await decide(() => explainMutation.mutateAsync({ resultId, entries: entry === null ? null : [entry] }), 'mark a difference explained', 'The difference couldn’t be marked explained')
    setExplaining(null)
    if (r) toast.success(r.explained === 0 ? 'Already explained' : `Marked ${plural(r.explained, 'difference')} explained`, { description: r.result.client.name })
  }

  const signOff = async (scope: HmrcSignOffScope): Promise<void> => {
    const ids = scope === 'pilot' ? chosen : null
    if (scope === 'pilot' && chosen.length === 0) return
    const ok = await confirmAction({
      title: scope === 'all' ? 'Sign off shadow mode for every client?' : `Sign off shadow mode for ${plural(chosen.length, 'client')}?`,
      body:
        scope === 'all'
          ? 'You confirm that what HMRC would change has been compared with the agent services account and every difference is explained. HMRC may then update every fed client’s deadlines once you move the setting.'
          : 'You confirm that what HMRC would change for these clients has been compared with the agent services account and every difference is explained. They are then added to the pilot.',
      confirmLabel: 'Sign off'
    })
    if (!ok) return
    setSigningOff(scope)
    try {
      const done = await decide(() => signOffMutation.mutateAsync({ scope, clientIds: ids }), 'sign off shadow mode', 'Shadow mode couldn’t be signed off')
      if (!done) return
      if (scope === 'pilot' && ids) {
        const added = await decide(() => pilotMutation.mutateAsync({ add: ids }), 'change the pilot clients', 'The clients couldn’t be added to the pilot')
        if (!added) return
        setChosen([])
        toast.success('Signed off and added to the pilot', { description: `${plural(added.added, 'client')} added to HMRC’s pilot.` })
      } else {
        toast.success('Shadow mode is signed off for every client', { description: 'HMRC may now update every fed client’s deadlines once the setting is moved to Every client.' })
      }
    } finally {
      setSigningOff(null)
    }
  }

  const removeFromPilot = async (client: number): Promise<void> => {
    setRemovingId(client)
    const r = await decide(() => pilotMutation.mutateAsync({ remove: [client] }), 'change the pilot clients', 'The client couldn’t be taken off the pilot')
    setRemovingId(null)
    if (r) toast.success('Taken off the pilot', { description: r.frozen > 0 ? `${plural(r.frozen, 'row')} HMRC made ${r.frozen === 1 ? 'is' : 'are'} now frozen.` : undefined })
  }

  const setFeed = async (mode: HmrcFeedMode): Promise<void> => {
    if (mode === s.feed.mode) return
    const frozen = s.feed.frozenIf[mode]
    const ok = await confirmAction({
      title: `HMRC may update deadlines: ${HMRC_FEED_LABELS[mode]}?`,
      body: [
        mode === 'off' ? 'HMRC stops changing deadlines; every look is compared in shadow mode again.' : mode === 'pilot' ? 'HMRC may update the pilot clients’ deadlines.' : 'HMRC may update every fed client’s deadlines.',
        frozen > 0 ? `${plural(frozen, 'row')} HMRC made would be frozen.` : null
      ]
        .filter(Boolean)
        .join(' '),
      confirmLabel: 'Change the setting',
      tone: mode === 'off' ? 'default' : 'danger'
    })
    if (!ok) return
    const r = await decide(() => feedMutation.mutateAsync({ mode }), 'change who HMRC feeds the deadlines of', 'The setting couldn’t be changed')
    if (r) toast.success(`HMRC may update deadlines: ${HMRC_FEED_LABELS[r.mode]}`, { description: r.frozen > 0 ? `${plural(r.frozen, 'row')} HMRC made ${r.frozen === 1 ? 'is' : 'are'} now frozen.` : undefined })
  }

  const accept = async (client: HmrcClientRef): Promise<void> => {
    const ok = await confirmAction({ title: `Accept the changes held for ${client.name}?`, body: 'The held changes are applied to the client’s deadlines.', confirmLabel: 'Accept' })
    if (!ok) return
    setDecidingId(client.id)
    const r = await decide(() => acceptMutation.mutateAsync({ clientId: client.id }), 'accept changes held for a partner', 'The held changes couldn’t be accepted')
    setDecidingId(null)
    if (r) toast.success('Held changes accepted', { description: `${client.name}: ${plural(r.steps, 'change')} applied.` })
  }

  const reject = async (client: HmrcClientRef): Promise<void> => {
    const ok = await confirmAction({ title: `Reject the changes held for ${client.name}?`, body: 'The client’s deadlines stay as they are.', confirmLabel: 'Reject', tone: 'danger' })
    if (!ok) return
    setDecidingId(client.id)
    const r = await decide(() => rejectMutation.mutateAsync({ clientId: client.id }), 'reject changes held for a partner', 'The held changes couldn’t be rejected')
    setDecidingId(null)
    if (r) toast.success('Held changes rejected', { description: `${client.name}’s deadlines stay as they were.` })
  }

  return {
    state: 'ready',
    status: s,
    canDecide: s.canDecide,
    canExplain: shadow.data.canExplain,
    refreshing: queries.some((q) => q.isFetching),
    refresh: () => {
      for (const q of queries) void q.refetch()
    },
    feedOptions: feedOptions(s),
    setFeed: (mode) => void setFeed(mode),
    settingFeed: feedMutation.isPending,
    chosen,
    toggleChosen: (id) => setChosen((c) => (c.includes(id) ? c.filter((x) => x !== id) : [...c, id])),
    signOffChosen: () => void signOff('pilot'),
    signOffAll: () => void signOff('all'),
    signingOff,
    removeFromPilot: (id) => void removeFromPilot(id),
    removingId,
    unexplainedOnly,
    setUnexplainedOnly,
    clients: shadowByClient(shadow.data.results),
    explain: (resultId, entry) => void explain(resultId, entry),
    explaining,
    held: held.data,
    heldClients: heldByClient(held.data),
    accept: (c) => void accept(c),
    reject: (c) => void reject(c),
    decidingId
  }
}
