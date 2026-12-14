/**
 * Settings → HMRC's state and actions (07 §30.1, §26.2, §26.5): the settings
 * and the connections of the current environment, read through the
 * `hmrcConnection.*` channels, and the partner's actions on them (connect,
 * reconnect, disconnect, replace the credentials, enter the HMRC block that
 * came with the licence key, switch the environment).
 * Each action asks for the password again when it wasn't confirmed in the
 * last few minutes (withReauth) and says how it went. HmrcSettingsView.tsx
 * draws what this returns; HmrcSection.tsx joins the two. When the sync's
 * progress (`hmrcSync.progressed`) ends, a toast says how far it got (07
 * §29.8; P8.61), and the status is read again.
 *
 *   const s = useHmrcSettings()
 *   if (s.state === 'ready') s.connect('XARN1234567')
 */
import { useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import type { HmrcConnectionInfo, HmrcConnectionStatus, HmrcEnvironmentName, HmrcSettingsInfo, HmrcSettingsInput } from '@shared/contracts/hmrc'
import { ReauthCancelled, withReauth } from '@renderer/components/session/reauth'
import { confirmAction } from '@renderer/stores/confirm'
import { toast } from '@renderer/stores/toast'
import { errorMessage, useApiEvent, useApiMutation, useApiQuery } from '@renderer/lib/api'
import { plural } from '@renderer/lib/format'

/** The queries an HMRC connection change refreshes. */
export const HMRC_CONNECTION_QUERIES = ['hmrcConnection.settings', 'hmrcConnection.status', 'hmrcConnection.diagnostics'] as const

/**
 * HMRC's *Manage authority* page, where a person withdraws the authority they
 * gave software (KB §B5). Opened in the system browser: gov.uk is on the list
 * of places a link may open (src/main/app/external-links.ts).
 */
export const HMRC_MANAGE_AUTHORITY_URL: Record<HmrcEnvironmentName, string> = {
  sandbox: 'https://test-www.tax.service.gov.uk/applications-manage-authority',
  production: 'https://www.tax.service.gov.uk/applications-manage-authority'
}

export const HMRC_ENVIRONMENT_LABELS: Record<HmrcEnvironmentName, string> = { sandbox: 'Sandbox', production: 'Production' }

/** A replacement client ID and secret for the current environment (development builds). */
export interface HmrcCredentialsDraft {
  clientId: string
  clientSecret: string
}

const EMPTY_DRAFT: HmrcCredentialsDraft = { clientId: '', clientSecret: '' }

export interface HmrcSettingsReady {
  state: 'ready'
  settings: HmrcSettingsInfo
  status: HmrcConnectionStatus
  environment: HmrcEnvironmentName
  /** The connections still held here (connected or needing a reconnect), one card each. */
  connections: HmrcConnectionInfo[]
  /** The agent services account the header names: the first connected one, else the first held. */
  account: HmrcConnectionInfo | null
  /** When HMRC's last look finished (`hmrcSync.status`'s `lastCompletedAt`), for the header's "HMRC as at"; null before the first look. */
  lastLookAt: string | null
  manageAuthorityUrl: string
  /** The agent reference number typed for a new connection. */
  arn: string
  setArn: (arn: string) => void
  connect: (arn: string) => void
  connectingArn: string | null
  disconnect: (c: HmrcConnectionInfo) => void
  disconnectingId: number | null
  /** The Replace… form (development builds): whether it is open, and what is typed in it. */
  credentialsOpen: boolean
  setCredentialsOpen: (open: boolean) => void
  credentialsDraft: HmrcCredentialsDraft
  setCredentialsDraft: (draft: HmrcCredentialsDraft) => void
  saveCredentials: () => void
  savingCredentials: boolean
  /**
   * The box for the HMRC block delivered with the licence key (OD-32 (a)):
   * whether it is open, the block pasted in it (held only here, and emptied
   * after a save or a cancel), and the refusal's sentence shown under it.
   */
  blockOpen: boolean
  setBlockOpen: (open: boolean) => void
  block: string
  setBlock: (block: string) => void
  blockError: string | null
  saveBlock: () => void
  savingBlock: boolean
  switchEnvironment: (to: HmrcEnvironmentName) => void
  switchingEnvironment: boolean
}

/** The finish toast's words: "Synced 312 of 318 clients." */
export function syncFinishedDescription(last: { done: number; total: number }): string {
  return `Synced ${last.done} of ${last.total} ${last.total === 1 ? 'client' : 'clients'}.`
}

export type HmrcSettingsState = { state: 'loading' } | { state: 'error'; error: unknown; retry: () => void; retrying: boolean } | HmrcSettingsReady

export function useHmrcSettings(): HmrcSettingsState {
  const queryClient = useQueryClient()
  const settings = useApiQuery('hmrcConnection.settings', undefined)
  const status = useApiQuery('hmrcConnection.status', undefined, { refetchInterval: (q) => (q.state.data?.connecting ? 2_000 : false) })
  // How many rows a switch of environment would freeze: every feed stops, the same count as moving the feed setting to off (07 §27.1).
  const syncStatus = useApiQuery('hmrcSync.status', undefined)
  useApiEvent('hmrcConnection.changed', () => {
    for (const channel of HMRC_CONNECTION_QUERIES) void queryClient.invalidateQueries({ queryKey: [channel] })
  })
  // The last progress seen: when it turns to null the look ended (07 §29.8: a toast shows when progress ends).
  const progress = useRef<{ done: number; total: number } | null>(null)
  useApiEvent('hmrcSync.progressed', (p) => {
    const last = progress.current
    progress.current = p
    if (p !== null || last === null) return
    toast.success('The HMRC sync finished', { description: syncFinishedDescription(last) })
    for (const channel of HMRC_CONNECTION_QUERIES) void queryClient.invalidateQueries({ queryKey: [channel] })
    void queryClient.invalidateQueries({ queryKey: ['hmrcSync.status'] })
  })
  const invalidates = HMRC_CONNECTION_QUERIES
  const connectMutation = useApiMutation('hmrcConnection.connect', { invalidates })
  const disconnectMutation = useApiMutation('hmrcConnection.disconnect', { invalidates })
  const saveMutation = useApiMutation('hmrcConnection.saveSettings', { invalidates })
  const blockMutation = useApiMutation('hmrcConnection.enterLicenceSecret', { invalidates })
  const [arn, setArn] = useState('')
  const [connectingArn, setConnectingArn] = useState<string | null>(null)
  const [disconnectingId, setDisconnectingId] = useState<number | null>(null)
  const [credentialsOpen, setCredentialsOpen] = useState(false)
  const [credentialsDraft, setCredentialsDraft] = useState<HmrcCredentialsDraft>(EMPTY_DRAFT)
  const [blockOpen, setBlockOpen] = useState(false)
  const [block, setBlock] = useState('')
  const [blockError, setBlockError] = useState<string | null>(null)

  if (settings.isPending || status.isPending) return { state: 'loading' }
  if (settings.isError || status.isError) {
    const failed = settings.isError ? settings : status
    return {
      state: 'error',
      error: failed.error,
      retry: () => {
        void settings.refetch()
        void status.refetch()
      },
      retrying: settings.isFetching || status.isFetching
    }
  }

  const environment = status.data.environment
  const connections = status.data.connections.filter((c) => c.status !== 'disconnected')
  const account = connections.find((c) => c.status === 'connected') ?? connections[0] ?? null

  const connect = async (typed: string): Promise<void> => {
    const value = typed.replace(/\s+/g, '').toUpperCase()
    setConnectingArn(value)
    try {
      const c = await withReauth(() => connectMutation.mutateAsync({ arn: value }), { action: 'connect AETERNA CRM to HMRC' })
      setArn('')
      toast.success('Connected to HMRC', { description: `The agent services account ${c.arn} is connected in the ${HMRC_ENVIRONMENT_LABELS[c.environment].toLowerCase()}.` })
    } catch (err) {
      if (!(err instanceof ReauthCancelled)) toast.error('AETERNA CRM couldn’t connect to HMRC', { description: errorMessage(err) })
    } finally {
      setConnectingArn(null)
    }
  }

  const disconnect = async (c: HmrcConnectionInfo): Promise<void> => {
    const ok = await confirmAction({
      title: `Disconnect ${c.arn}?`,
      body: 'AETERNA CRM forgets this connection’s HMRC tokens on this PC. The authority stays in place at HMRC until it ends or is withdrawn on HMRC’s Manage authority page.',
      confirmLabel: 'Disconnect',
      tone: 'danger'
    })
    if (!ok) return
    setDisconnectingId(c.id)
    try {
      await withReauth(() => disconnectMutation.mutateAsync({ id: c.id }), { action: 'disconnect AETERNA CRM from HMRC' })
      toast.success('Disconnected from HMRC', { description: `${c.arn}’s tokens are no longer held on this PC.` })
    } catch (err) {
      if (!(err instanceof ReauthCancelled)) toast.error('The connection couldn’t be removed', { description: errorMessage(err) })
    } finally {
      setDisconnectingId(null)
    }
  }

  const save = async (input: HmrcSettingsInput, done: string): Promise<boolean> => {
    try {
      await withReauth(() => saveMutation.mutateAsync(input), { action: 'change the HMRC settings' })
      toast.success(done)
      return true
    } catch (err) {
      if (!(err instanceof ReauthCancelled)) toast.error('The HMRC settings couldn’t be saved', { description: errorMessage(err) })
      return false
    }
  }

  const saveCredentials = async (): Promise<void> => {
    const clientId = credentialsDraft.clientId.trim()
    const clientSecret = credentialsDraft.clientSecret.trim()
    if (!clientId && !clientSecret) return
    const input: HmrcSettingsInput =
      environment === 'sandbox'
        ? { ...(clientId ? { sandboxClientId: clientId } : {}), ...(clientSecret ? { sandboxClientSecret: clientSecret } : {}) }
        : { ...(clientId ? { productionClientId: clientId } : {}), ...(clientSecret ? { productionClientSecret: clientSecret } : {}) }
    if (await save(input, `The ${HMRC_ENVIRONMENT_LABELS[environment].toLowerCase()} credentials are saved`)) {
      setCredentialsDraft(EMPTY_DRAFT)
      setCredentialsOpen(false)
    }
  }

  const saveBlock = async (): Promise<void> => {
    const pasted = block.trim()
    if (!pasted) return
    setBlockError(null)
    try {
      const taken = await withReauth(() => blockMutation.mutateAsync({ block: pasted }), { action: 'change the HMRC settings' })
      setBlock('')
      setBlockOpen(false)
      if (taken.outcome === 'replaced') toast.success('The HMRC secret is taken in', { description: `The block’s secret, generation ${taken.generation}, is now the production secret.` })
      else toast.info('This HMRC block is already in use', { description: `Its secret, generation ${taken.generation}, was already the production secret. Nothing changed.` })
    } catch (err) {
      if (err instanceof ReauthCancelled) return
      setBlockError(errorMessage(err))
    }
  }

  const switchEnvironment = async (to: HmrcEnvironmentName): Promise<void> => {
    if (to === environment) return
    const fresh = await syncStatus.refetch()
    const frozen = (fresh.data ?? syncStatus.data)?.feed.frozenIf.off ?? 0
    const ok = await confirmAction({
      title: `Switch to HMRC’s ${HMRC_ENVIRONMENT_LABELS[to].toLowerCase()}?`,
      body: [
        to === 'production'
          ? 'AETERNA CRM will talk to HMRC’s live service, with real clients’ data. Sandbox data stays apart and is never shown as real.'
          : 'AETERNA CRM will talk to HMRC’s test service. Nothing from the sandbox is ever shown as real data.',
        frozen > 0 ? `${plural(frozen, 'row')} HMRC made would be frozen.` : null
      ]
        .filter(Boolean)
        .join(' '),
      confirmLabel: `Switch to the ${HMRC_ENVIRONMENT_LABELS[to].toLowerCase()}`
    })
    if (ok) await save({ environment: to }, `HMRC’s ${HMRC_ENVIRONMENT_LABELS[to].toLowerCase()} is now in use`)
  }

  return {
    state: 'ready',
    settings: settings.data,
    status: status.data,
    environment,
    connections,
    account,
    lastLookAt: syncStatus.data?.lastCompletedAt ?? null,
    manageAuthorityUrl: HMRC_MANAGE_AUTHORITY_URL[environment],
    arn,
    setArn,
    connect: (typed) => void connect(typed),
    connectingArn: connectingArn ?? (status.data.connecting ? '' : null),
    disconnect: (c) => void disconnect(c),
    disconnectingId,
    credentialsOpen,
    setCredentialsOpen: (open) => {
      setCredentialsOpen(open)
      if (!open) setCredentialsDraft(EMPTY_DRAFT)
    },
    credentialsDraft,
    setCredentialsDraft,
    saveCredentials: () => void saveCredentials(),
    savingCredentials: saveMutation.isPending && saveMutation.variables?.environment === undefined,
    blockOpen,
    setBlockOpen: (open) => {
      setBlockOpen(open)
      if (!open) {
        setBlock('')
        setBlockError(null)
      }
    },
    block,
    setBlock: (value) => {
      setBlock(value)
      setBlockError(null)
    },
    blockError,
    saveBlock: () => void saveBlock(),
    savingBlock: blockMutation.isPending,
    switchEnvironment: (to) => void switchEnvironment(to),
    switchingEnvironment: saveMutation.isPending && saveMutation.variables?.environment !== undefined
  }
}
