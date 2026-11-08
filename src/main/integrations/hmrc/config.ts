/**
 * HMRC's configuration (07 §25.1, §25.3, §26.5; C7.1): the two
 * environments as separate profiles, each with its own hosts, the API
 * versions pinned for the `Accept` header, the registered redirect URI and
 * the scopes one connection asks for up front. Nothing here reaches the
 * network: the calls go through HmrcPlatform (P8.2) and the redirect is
 * served by the loopback listener (P8.3). The hosts are in the egress
 * register (src/main/app/egress.ts, P8.20).
 *
 * Pure data and small pure helpers only; the credentials live in the HMRC
 * settings group (settings.ts), never here.
 */

export type HmrcEnvironment = 'sandbox' | 'production'
export const HMRC_ENVIRONMENTS: readonly HmrcEnvironment[] = ['sandbox', 'production']

export const isHmrcEnvironment = (v: unknown): v is HmrcEnvironment => v === 'sandbox' || v === 'production'

/** The APIs the product calls, by HMRC's API name (the `vnd.hmrc` media type's subject is the version only). */
export type HmrcApi =
  | 'agent-authorisation'
  | 'vat'
  | 'check-vat-number'
  | 'initiate-payment'
  | 'hello'
  | 'create-test-user'
  | 'test-fraud-prevention-headers'
  | 'agent-authorisation-test-support'
  | 'self-assessment-individual-details'
  | 'business-details'
  | 'obligations'
  | 'individual-calculations'
  | 'self-assessment-accounts'
  | 'business-income-source-summary'
  | 'self-assessment-test-support'

export interface HmrcApiSpec {
  /** The version pinned, sent as `Accept: application/vnd.hmrc.<version>+json` (KB §B9). */
  version: string
  /** The release tier of 07 §25.1. */
  tier: 'R1' | 'R2' | 'test'
  /** How a call is authorised: the agent's token, client credentials, or none. */
  access: 'user' | 'application' | 'open'
  /** True when the API exists only in the sandbox; such an API is never called in production. */
  sandboxOnly: boolean
}

/** One pinned version per API (07 §25.1's table). */
export const HMRC_APIS: Readonly<Record<HmrcApi, HmrcApiSpec>> = {
  'agent-authorisation': { version: '2.0', tier: 'R1', access: 'user', sandboxOnly: false },
  vat: { version: '1.0', tier: 'R1', access: 'user', sandboxOnly: false },
  'check-vat-number': { version: '2.0', tier: 'R1', access: 'application', sandboxOnly: false },
  'initiate-payment': { version: '1.0', tier: 'R1', access: 'application', sandboxOnly: false },
  // Hello World is in production too, for *Test connection*.
  hello: { version: '1.0', tier: 'test', access: 'user', sandboxOnly: false },
  'create-test-user': { version: '1.0', tier: 'test', access: 'application', sandboxOnly: true },
  'test-fraud-prevention-headers': { version: '1.0', tier: 'test', access: 'application', sandboxOnly: true },
  'agent-authorisation-test-support': { version: '1.0', tier: 'test', access: 'open', sandboxOnly: true },
  'self-assessment-individual-details': { version: '2.0', tier: 'R2', access: 'user', sandboxOnly: false },
  'business-details': { version: '2.0', tier: 'R2', access: 'user', sandboxOnly: false },
  obligations: { version: '3.0', tier: 'R2', access: 'user', sandboxOnly: false },
  'individual-calculations': { version: '8.0', tier: 'R2', access: 'user', sandboxOnly: false },
  'self-assessment-accounts': { version: '4.0', tier: 'R2', access: 'user', sandboxOnly: false },
  'business-income-source-summary': { version: '3.0', tier: 'R2', access: 'user', sandboxOnly: false },
  'self-assessment-test-support': { version: '1.0', tier: 'test', access: 'user', sandboxOnly: true }
}

/** The `Accept` header for a call to that API. */
export const acceptHeader = (api: HmrcApi): string => `application/vnd.hmrc.${HMRC_APIS[api].version}+json`

/** The five Agent Authorisation 2.0 scopes (HMRC's OpenAPI file for agent-authorisation-api 2.0). */
export const AGENT_AUTHORISATION_SCOPES = ['read:sent-invitations', 'write:sent-invitations', 'write:cancel-invitations', 'read:check-relationship', 'write:relationships'] as const

/** Release 1's scopes, with `hello` for the connection check (07 §25.3, §26.3). */
export const R1_SCOPES = ['read:vat', 'write:vat', ...AGENT_AUTHORISATION_SCOPES, 'hello'] as const
/** Release 2's scope (Income Tax, read-only). */
export const R2_SCOPE = 'read:self-assessment'

/**
 * Whether the production application is subscribed to the Income Tax APIs.
 * Not yet (SDST's answer, A4; OD-31): production asks only for R1's scopes
 * until P8.99 and P8.1b turn this on. Adding the scope later forces one
 * reconnect with 2-step verification, which that release tells every practice.
 */
export const PRODUCTION_SUBSCRIBED_TO_INCOME_TAX = false

/** The registered redirect URI (07 §26.2 item 2). */
export const REDIRECT_URI = 'http://localhost:8095/hmrc-callback'
/**
 * The fallbacks, tried in order after a busy 8095, but only once the owner
 * has registered them on the Developer Hub (A3). Until then a profile lists
 * none of them.
 */
export const FALLBACK_REDIRECT_URIS = [
  'http://localhost:8096/hmrc-callback',
  'http://localhost:8097/hmrc-callback',
  'http://localhost:8098/hmrc-callback',
  'http://localhost:8099/hmrc-callback'
] as const
/** Whether A3 has registered the fallbacks. Not yet. */
export const FALLBACK_REDIRECTS_REGISTERED = false

export interface HmrcProfile {
  environment: HmrcEnvironment
  /** The API host: tokens, and every API call. */
  apiBase: string
  /** HMRC's sign-in and grant page, opened in the system browser. */
  authorizeUrl: string
  /** Where the code (and the refresh token) is exchanged. */
  tokenUrl: string
  /** The redirect URIs to try, in order; the first is always the registered 8095. */
  redirectUris: readonly string[]
  /** Every scope one connection asks for, space-separated in the authorise URL. */
  scopes: readonly string[]
}

const redirects: readonly string[] = FALLBACK_REDIRECTS_REGISTERED ? [REDIRECT_URI, ...FALLBACK_REDIRECT_URIS] : [REDIRECT_URI]

/** The scopes for a profile: R1 everywhere; R2's in the sandbox, and in production once subscribed. */
export function scopesFor(environment: HmrcEnvironment, productionSubscribedToIncomeTax = PRODUCTION_SUBSCRIBED_TO_INCOME_TAX): readonly string[] {
  const withIncomeTax = environment === 'sandbox' || productionSubscribedToIncomeTax
  return withIncomeTax ? [...R1_SCOPES, R2_SCOPE] : [...R1_SCOPES]
}

export const HMRC_PROFILES: Readonly<Record<HmrcEnvironment, HmrcProfile>> = {
  sandbox: {
    environment: 'sandbox',
    apiBase: 'https://test-api.service.hmrc.gov.uk',
    authorizeUrl: 'https://test-www.tax.service.gov.uk/oauth/authorize',
    tokenUrl: 'https://test-api.service.hmrc.gov.uk/oauth/token',
    redirectUris: redirects,
    scopes: scopesFor('sandbox')
  },
  production: {
    environment: 'production',
    apiBase: 'https://api.service.hmrc.gov.uk',
    authorizeUrl: 'https://www.tax.service.gov.uk/oauth/authorize',
    tokenUrl: 'https://api.service.hmrc.gov.uk/oauth/token',
    redirectUris: redirects,
    scopes: scopesFor('production')
  }
}

export const profileFor = (environment: HmrcEnvironment): HmrcProfile => HMRC_PROFILES[environment]

/** Whether the API may be called in that environment (sandbox-only APIs never in production). */
export const apiAvailableIn = (api: HmrcApi, environment: HmrcEnvironment): boolean => environment === 'sandbox' || !HMRC_APIS[api].sandboxOnly
