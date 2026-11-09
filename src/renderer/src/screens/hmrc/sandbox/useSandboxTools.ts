/**
 * The HMRC sandbox tools: state and actions (07 §26.5, §29.9, §29.10, §30.7).
 * Development builds only, in the `dev.firstUser` pattern: in a packaged
 * build the hook is `hidden` and calls nothing, so nothing of the tools is
 * drawn (the main process answers every `hmrcSandbox.*` channel as not found
 * there anyway). In a development build they are a partner's, and only while
 * Settings → HMRC is on the sandbox; against the live service the hook says
 * so and calls none of them.
 *
 * Three tools:
 *  - the scenario picker: the `Gov-Test-Scenario` the next VAT obligations
 *    read sends (`hmrcSandbox.scenario`, `hmrcSandbox.setScenario`), or
 *    HMRC's default;
 *  - Create Test User (`hmrcSandbox.services`, `hmrcSandbox.createTestUser`):
 *    an agent, organisation or individual, enrolled for the services chosen,
 *    or for what the acceptance script needs when none is; the dummy sandbox
 *    sign-in HMRC returns is held here only, never stored;
 *  - Agent Authorisation Test Support (`hmrcSandbox.answerInvitation`):
 *    accept or reject an authorisation request by its id, as the client would.
 *
 * SandboxToolsView.tsx draws what this returns.
 *
 *   const tools = useSandboxTools()
 *   if (tools.state === 'ready') tools.scenario.set('QUARTERLY_ONE_MET')
 */
import { useState } from 'react'
import {
  HMRC_TEST_USER_TYPES,
  type HmrcInvitationAction,
  type HmrcInvitationAnswerInfo,
  type HmrcTestUserInfo,
  type HmrcTestUserServiceInfo,
  type HmrcTestUserType
} from '@shared/contracts/hmrc'
import { roleAtLeast } from '@shared/domain/roles'
import { errorMessage, useApiEvent, useApiMutation, useApiQuery } from '@renderer/lib/api'
import { useAuthStatus } from '@renderer/stores/session'

export const HMRC_TEST_USER_TYPE_LABELS: Record<HmrcTestUserType, string> = { agent: 'Agent', organisation: 'Organisation', individual: 'Individual' }

/** What the main process enrols each kind for when no service is chosen (§29.10's acceptance script). */
export const HMRC_DEFAULT_TEST_USER_SERVICES: Record<HmrcTestUserType, string> = {
  agent: 'agent services',
  organisation: 'MTD VAT',
  individual: 'MTD Income Tax'
}

/** HMRC's ids for an authorisation request are letters and digits. */
const INVITATION_ID = /^[A-Za-z0-9]{1,64}$/

export interface SandboxScenarioState {
  /** The scenario the next VAT obligations read sends, or null for HMRC's default. */
  value: string | null
  options: readonly string[]
  loading: boolean
  saving: boolean
  error: string | null
  set: (vat: string | null) => void
}

export interface SandboxTestUserState {
  type: HmrcTestUserType
  setType: (type: HmrcTestUserType) => void
  types: readonly HmrcTestUserType[]
  /** The services HMRC lists for the chosen kind, once read. */
  services: HmrcTestUserServiceInfo[]
  servicesLoading: boolean
  servicesError: string | null
  /** The services chosen; none is what the acceptance script needs. */
  chosen: string[]
  toggleService: (key: string) => void
  creating: boolean
  error: string | null
  /** The test user just made, with its dummy sign-in; held only while the tools are open. */
  created: HmrcTestUserInfo | null
  create: () => void
}

export interface SandboxInvitationState {
  id: string
  setId: (id: string) => void
  /** The id is letters and digits. */
  valid: boolean
  /** The action being sent, or null. */
  answering: HmrcInvitationAction | null
  error: string | null
  answer: HmrcInvitationAnswerInfo | null
  send: (action: HmrcInvitationAction) => void
}

export interface SandboxToolsReady {
  state: 'ready'
  scenario: SandboxScenarioState
  testUser: SandboxTestUserState
  invitation: SandboxInvitationState
}

export type SandboxToolsState =
  /** A packaged build: nothing is drawn and nothing is called. */
  | { state: 'hidden' }
  | { state: 'loading' }
  | { state: 'error'; error: unknown; retry: () => void; retrying: boolean }
  /** A development build, but the person isn't a partner. */
  | { state: 'not-partner' }
  /** A development build on HMRC's live service: the tools work only against the sandbox. */
  | { state: 'production' }
  | SandboxToolsReady

/** Whether HMRC lists the service for this kind of user (it names kinds in capitals). */
function offeredTo(service: HmrcTestUserServiceInfo, type: HmrcTestUserType): boolean {
  return service.allowedUserTypes.some((t) => t.toLowerCase() === type)
}

/**
 * @param development Whether this is a development (unpackaged) build, where
 * the tools exist: the build's own answer unless a test says otherwise.
 */
export function useSandboxTools(development: boolean = import.meta.env.DEV): SandboxToolsState {
  const auth = useAuthStatus()
  const role = auth.data?.actor?.role ?? null
  const partner = development && role !== null && roleAtLeast(role, 'partner')
  const status = useApiQuery('hmrcConnection.status', undefined, { enabled: partner })
  const onSandbox = partner && status.data?.environment === 'sandbox'

  const scenario = useApiQuery('hmrcSandbox.scenario', undefined, { enabled: onSandbox })
  const services = useApiQuery('hmrcSandbox.services', undefined, { enabled: onSandbox, staleTime: Infinity })
  const setScenario = useApiMutation('hmrcSandbox.setScenario', { invalidates: ['hmrcSandbox.scenario'] })
  const createTestUser = useApiMutation('hmrcSandbox.createTestUser', { invalidates: ['hmrcApiLog.list', 'hmrcConnection.diagnostics'] })
  const answerInvitation = useApiMutation('hmrcSandbox.answerInvitation', { invalidates: ['hmrcApiLog.list', 'hmrcConnection.diagnostics'] })

  const [type, setTypeState] = useState<HmrcTestUserType>('agent')
  const [chosen, setChosen] = useState<string[]>([])
  const [invitationId, setInvitationId] = useState('')

  // A switch of environment ends what was made against the old one.
  useApiEvent('hmrcConnection.changed', () => {
    createTestUser.reset()
    answerInvitation.reset()
    setScenario.reset()
  })

  if (!development) return { state: 'hidden' }
  if (auth.isPending) return { state: 'loading' }
  if (auth.isError) return { state: 'error', error: auth.error, retry: () => void auth.refetch(), retrying: auth.isFetching }
  if (!partner) return { state: 'not-partner' }
  if (status.isPending) return { state: 'loading' }
  if (status.isError) return { state: 'error', error: status.error, retry: () => void status.refetch(), retrying: status.isFetching }
  if (status.data.environment !== 'sandbox') return { state: 'production' }

  const offered = (services.data ?? []).filter((s) => offeredTo(s, type))
  const trimmedId = invitationId.trim()

  return {
    state: 'ready',
    scenario: {
      value: scenario.data?.vat ?? null,
      options: scenario.data?.vatOptions ?? [],
      loading: scenario.isPending,
      saving: setScenario.isPending,
      error: scenario.isError ? errorMessage(scenario.error) : setScenario.isError ? errorMessage(setScenario.error) : null,
      set: (vat) => setScenario.mutate({ vat })
    },
    testUser: {
      type,
      setType: (t) => {
        setTypeState(t)
        setChosen([])
      },
      types: HMRC_TEST_USER_TYPES,
      services: offered,
      servicesLoading: services.isPending,
      servicesError: services.isError ? errorMessage(services.error) : null,
      chosen,
      toggleService: (key) => setChosen((c) => (c.includes(key) ? c.filter((k) => k !== key) : [...c, key])),
      creating: createTestUser.isPending,
      error: createTestUser.isError ? errorMessage(createTestUser.error) : null,
      created: createTestUser.data ?? null,
      create: () => createTestUser.mutate(chosen.length ? { type, services: chosen } : { type })
    },
    invitation: {
      id: invitationId,
      setId: setInvitationId,
      valid: INVITATION_ID.test(trimmedId),
      answering: answerInvitation.isPending ? (answerInvitation.variables?.action ?? null) : null,
      error: answerInvitation.isError ? errorMessage(answerInvitation.error) : null,
      answer: answerInvitation.data ?? null,
      send: (action) => {
        if (INVITATION_ID.test(trimmedId)) answerInvitation.mutate({ action, invitationId: trimmedId })
      }
    }
  }
}
