/**
 * HMRC's Create Test User API (1.0, pinned in config.ts), for the sandbox
 * tools of development builds (07 §26.2 item 5, §26.5, §29.10; C7.18,
 * P8.18). It makes the sandbox's dummy agents, organisations and
 * individuals that the manual acceptance script signs in as.
 *
 *   POST /create-test-user/agents         an agent with `agent-services`: an ARN.
 *   POST /create-test-user/organisations  an organisation: `mtd-vat` gives a VRN, and so on.
 *   POST /create-test-user/individuals    an individual: `mtd-income-tax` gives a NINO and an MTD IT ID.
 *   GET  /create-test-user/services       the services, and which user types may enrol for each.
 *
 * The API exists **only in the sandbox**: config.ts marks it sandbox-only,
 * so HmrcClient refuses it in production before anything is sent. Every
 * endpoint is application-restricted (the client-credentials token). Every
 * call goes through HmrcClient (P8.11), which adds the fraud headers and
 * writes the API log (the path template only, never the body); nothing
 * here retries, and a POST is never retried (§26.3).
 *
 * The answer carries the test user's Government Gateway user ID and
 * password, which the person needs to sign in to the sandbox as that user.
 * They are sandbox-only dummy credentials (HMRC deletes a test user unused
 * for 90 days), returned to the caller and never stored or logged here.
 */
import type { HmrcClient } from '../http/client'
import type { HmrcCallKind } from '../http/limiter'

export type TestUserType = 'agent' | 'organisation' | 'individual'

/** Each user type's endpoint. */
export const TEST_USER_PATHS: Readonly<Record<TestUserType, string>> = {
  agent: '/create-test-user/agents',
  organisation: '/create-test-user/organisations',
  individual: '/create-test-user/individuals'
}

export const SERVICES_PATH = '/create-test-user/services'

/**
 * The services the product's tests enrol each user type for, by HMRC's key
 * (Create Test User 1.0's request schemas). HMRC offers more (customs,
 * excise, ISA and so on); the product calls none of their APIs, so they
 * are refused here before anything is sent.
 */
export const TEST_USER_SERVICES = {
  agent: ['agent-services'],
  organisation: ['mtd-vat', 'corporation-tax', 'paye-for-employers', 'self-assessment', 'mtd-income-tax', 'national-insurance'],
  individual: ['mtd-income-tax', 'self-assessment', 'national-insurance', 'mtd-vat']
} as const satisfies Readonly<Record<TestUserType, readonly string[]>>

export type TestUserService<T extends TestUserType = TestUserType> = (typeof TEST_USER_SERVICES)[T][number]

/** What each type is enrolled for when the caller names nothing: what the acceptance script needs (§29.10). */
export const DEFAULT_SERVICES: { readonly [T in TestUserType]: readonly TestUserService<T>[] } = {
  agent: ['agent-services'],
  organisation: ['mtd-vat'],
  individual: ['mtd-income-tax']
}

/** The identifiers HMRC generated for the enrolments, each null when not enrolled for. */
export interface TestUserIdentifiers {
  /** The agent services account reference number (`agentServicesAccountNumber`). */
  arn: string | null
  vrn: string | null
  vatRegistrationDate: string | null
  nino: string | null
  mtdItId: string | null
  saUtr: string | null
  ctUtr: string | null
  crn: string | null
  empRef: string | null
}

/** One test user, as HMRC made it. */
export interface TestUser {
  type: TestUserType
  services: readonly string[]
  /** The Government Gateway user ID and password to sign in to the sandbox with. */
  userId: string
  password: string
  userFullName: string | null
  emailAddress: string | null
  /** The organisation's name, or the individual's first and last name. */
  name: string | null
  identifiers: TestUserIdentifiers
}

/** One service HMRC lists. */
export interface TestUserServiceInfo {
  key: string
  name: string | null
  allowedUserTypes: string[]
}

/** The part of HmrcClient this module uses. */
export type TestUserClient = Pick<HmrcClient, 'call'>

export interface TestUserOptions {
  /** `interactive` when a person pressed the button (the default), `batch` for the weekly sandbox regression. */
  kind?: HmrcCallKind
  userId?: number | null
  signal?: AbortSignal
}

/** A test user HMRC's answer did not describe: no user ID or password. */
export class TestUserAnswerError extends Error {
  constructor(type: TestUserType) {
    super(`HMRC's Create Test User answer for the ${type} named no user ID and password.`)
    this.name = 'TestUserAnswerError'
  }
}

const str = (v: unknown): string | null => (typeof v === 'string' && v ? v : null)
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {})

function nameOf(body: Record<string, unknown>): string | null {
  const org = str(obj(body.organisationDetails).name)
  if (org) return org
  const person = obj(body.individualDetails)
  const full = [str(person.firstName), str(person.lastName)].filter((p): p is string => p !== null).join(' ')
  return full || null
}

/** The test user from HMRC's answer; throws TestUserAnswerError for one without its sign-in. */
export function readTestUser(type: TestUserType, services: readonly string[], raw: unknown): TestUser {
  const b = obj(raw)
  const userId = str(b.userId)
  const password = str(b.password)
  if (userId === null || password === null) throw new TestUserAnswerError(type)
  return {
    type,
    services: [...services],
    userId,
    password,
    userFullName: str(b.userFullName),
    emailAddress: str(b.emailAddress),
    name: nameOf(b),
    identifiers: {
      arn: str(b.agentServicesAccountNumber),
      vrn: str(b.vrn),
      vatRegistrationDate: str(b.vatRegistrationDate),
      nino: str(b.nino),
      mtdItId: str(b.mtdItId),
      saUtr: str(b.saUtr),
      ctUtr: str(b.ctUtr),
      crn: str(b.crn),
      empRef: str(b.empRef)
    }
  }
}

/** Creates a test user of that type, enrolled for the services named (DEFAULT_SERVICES when none are). A service the type cannot take is refused before anything is sent. */
export async function createTestUser<T extends TestUserType>(client: TestUserClient, type: T, services?: readonly TestUserService<T>[], o: TestUserOptions = {}): Promise<TestUser> {
  const names: readonly string[] = services ?? DEFAULT_SERVICES[type]
  const allowed: readonly string[] = TEST_USER_SERVICES[type]
  const refused = names.filter((s) => !allowed.includes(s))
  if (refused.length) throw new Error(`A ${type} test user cannot be enrolled for ${refused.join(', ')}.`)
  const serviceNames = [...new Set(names)]
  const r = await client.call({
    api: 'create-test-user',
    method: 'POST',
    path: TEST_USER_PATHS[type],
    body: { serviceNames },
    kind: o.kind ?? 'interactive',
    userId: o.userId ?? null,
    signal: o.signal
  })
  return readTestUser(type, serviceNames, r.body)
}

export const createTestAgent = (client: TestUserClient, o: TestUserOptions = {}): Promise<TestUser> => createTestUser(client, 'agent', undefined, o)
export const createTestOrganisation = (client: TestUserClient, services?: readonly TestUserService<'organisation'>[], o: TestUserOptions = {}): Promise<TestUser> =>
  createTestUser(client, 'organisation', services, o)
export const createTestIndividual = (client: TestUserClient, services?: readonly TestUserService<'individual'>[], o: TestUserOptions = {}): Promise<TestUser> =>
  createTestUser(client, 'individual', services, o)

/** HMRC's list of services and the user types that may enrol for each; also the quick check that the application is subscribed (A1). */
export async function listTestUserServices(client: TestUserClient, o: TestUserOptions = {}): Promise<TestUserServiceInfo[]> {
  const r = await client.call({ api: 'create-test-user', method: 'GET', path: SERVICES_PATH, kind: o.kind ?? 'interactive', userId: o.userId ?? null, signal: o.signal })
  const list = Array.isArray(r.body) ? r.body : []
  return list.flatMap((item): TestUserServiceInfo[] => {
    const s = obj(item)
    const key = str(s.key)
    if (key === null) return []
    const types = Array.isArray(s.allowedUserTypes) ? s.allowedUserTypes.filter((t): t is string => typeof t === 'string') : []
    return [{ key, name: str(s.name), allowedUserTypes: types }]
  })
}
