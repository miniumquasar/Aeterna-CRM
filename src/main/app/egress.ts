/**
 * The egress register: every place the app reaches over the network, the
 * one port it listens on, and every address it hands to the operating
 * system to open (04_TRD.md §10.1, GAP-TRD-13). One list, kept in step
 * with §10.1 and with the code by tests/main/egress.test.ts, which reads
 * src/main and src/shared and fails on
 *
 *   - a network call (net.fetch, fetch(), Node's http, https, net, tls,
 *     dgram or dns, nodemailer, shell.openExternal, …) in a module that
 *     no destination here names, and
 *   - a URL or host written into the code that no destination lists, or
 *     that is written outside its destination's modules, or with a
 *     scheme or port the destination doesn't use.
 *
 * So a new destination is added here, and as a row of §10.1, before the
 * code that calls it. The renderer can't reach the network at all (CSP
 * `connect-src 'self'`); its links reach the browser only through
 * external-links.ts. Owned by the integrator (DOMAINS.md): a domain asks
 * for a new destination in its report.
 */

export interface EgressDestination {
  /** As 04_TRD.md §10.1 names it in its Destination column, without the Markdown; the test matches the two. */
  destination: string
  /** What the app uses it for. */
  purpose: string
  /**
   * outbound: the app calls it. inbound: the app listens for it, on this
   * PC's loopback only. os: the app hands it to the operating system (the
   * browser, the mail app, WhatsApp), which opens it.
   */
  direction: 'outbound' | 'inbound' | 'os'
  /** The URL schemes used, without the colon. */
  schemes: readonly string[]
  /** The hosts the code names, lower case, IPv6 without brackets. Empty when the practice enters it (its own SMTP server). */
  hosts: readonly string[]
  /** True when each host's subdomains are allowed too (links the browser opens). */
  subdomains?: boolean
  /** The ports used; null when any (a free one picked at run time, or the one the practice enters). */
  ports: readonly number[] | null
  /**
   * The files that make the call or name the host, from the repository's
   * root. A destination is registered before the code that calls it, so
   * this may name a module the plan's next task writes (HMRC's: P8.20,
   * then P8.1); once written, it must make the call or name the host.
   */
  modules: readonly string[]
}

const CH = 'src/main/integrations/companies-house'
const MICROSOFT_MODULE = 'src/main/email/microsoft.ts'
const TRANSPORTS = 'src/main/email/transports.ts'
// Writes an email with the same library; it opens no connection.
const COMPOSER = 'src/main/email/compose.ts'
/** The comms platform: net.fetch for Microsoft 365 (its mailboxes too) and Resend; the mail app, WhatsApp and Microsoft's sign-in page handed to the OS. */
const COMMS_PLATFORM = 'src/main/records/comms/platform.ts'
/** The practice's mailboxes, read by IMAP (block 11D). */
const MAILBOX_READER = 'src/main/messages/mail/imap.ts'
/** Those at Microsoft 365 (block 11I): graph.ts reads them, through the platform's net.fetch, and this file names the host. */
const MICROSOFT_MAILBOXES = 'src/main/messages/mail/microsoft-mailboxes.ts'
const EXTERNAL_LINKS = 'src/main/app/external-links.ts'
/**
 * HMRC (Phase 8, still to write when P8.20 registered it): config.ts holds
 * each environment's base and authorise URLs and the redirect URI (P8.1);
 * HmrcPlatform makes the calls with net.fetch and opens the authorise page
 * in the browser (P8.2), and HMRC's payment page too (P8.47b); the
 * loopback listener takes the redirect (P8.3).
 */
const HMRC = 'src/main/integrations/hmrc'
const HMRC_CONFIG = `${HMRC}/config.ts`
const HMRC_PLATFORM = `${HMRC}/platform.ts`

export const EGRESS: readonly EgressDestination[] = [
  {
    destination: 'https://api.company-information.service.gov.uk',
    purpose: 'Companies House REST: search, lookup and the daily check',
    direction: 'outbound',
    schemes: ['https'],
    hosts: ['api.company-information.service.gov.uk'],
    ports: [443],
    modules: [`${CH}/client.ts`, `${CH}/http.ts`]
  },
  {
    destination: 'https://stream.companieshouse.gov.uk',
    purpose: 'Companies House Streaming, when it is switched on',
    direction: 'outbound',
    schemes: ['https'],
    hosts: ['stream.companieshouse.gov.uk'],
    ports: [443],
    modules: [`${CH}/stream.ts`]
  },
  {
    destination: 'http://127.0.0.1:11434',
    purpose: 'The assistant: Ollama on this PC (a stand-in on another port in unpackaged builds)',
    direction: 'outbound',
    schemes: ['http'],
    hosts: ['127.0.0.1'],
    ports: [11434],
    modules: ['src/main/integrations/assistant/ollama.ts', 'src/main/integrations/assistant/verify.ts', 'src/main/ipc/integrations.ts']
  },
  {
    destination: 'https://login.microsoftonline.com/<tenant>/oauth2/v2.0/{authorize,token}',
    purpose: 'Microsoft 365 sign-in (in the browser) and token refresh',
    direction: 'outbound',
    schemes: ['https'],
    hosts: ['login.microsoftonline.com'],
    ports: [443],
    modules: [MICROSOFT_MODULE, COMMS_PLATFORM, EXTERNAL_LINKS]
  },
  {
    destination: 'https://graph.microsoft.com/v1.0/me, /v1.0/me/sendMail, /v1.0/{me,users/<address>}/{mailFolders,messages}/…',
    purpose: 'Microsoft 365: the sign-in check, sending, and reading the mailboxes signed in to',
    direction: 'outbound',
    schemes: ['https'],
    hosts: ['graph.microsoft.com'],
    ports: [443],
    modules: [MICROSOFT_MODULE, MICROSOFT_MAILBOXES, COMMS_PLATFORM]
  },
  {
    destination: 'https://api.resend.com/emails',
    purpose: 'Sending by Resend',
    direction: 'outbound',
    schemes: ['https'],
    hosts: ['api.resend.com'],
    ports: [443],
    // microsoft.ts holds callWithTimeout, which makes Resend's calls too.
    modules: [TRANSPORTS, MICROSOFT_MODULE, COMMS_PLATFORM]
  },
  {
    destination: "Firm's SMTP host:port",
    purpose: 'Sending by SMTP, to the server the practice enters',
    direction: 'outbound',
    schemes: ['smtp'],
    hosts: [],
    ports: null,
    modules: [TRANSPORTS, COMPOSER]
  },
  {
    destination: "Firm's IMAP host:port",
    purpose: 'Reading the practice’s mailboxes, on the servers the practice enters',
    direction: 'outbound',
    schemes: ['imap'],
    hosts: [],
    ports: null,
    modules: [MAILBOX_READER]
  },
  {
    destination: 'http://localhost:<random>, served on 127.0.0.1 and [::1] (inbound, loopback)',
    purpose: 'The Microsoft 365 sign-in’s redirect, during a sign-in only',
    direction: 'inbound',
    schemes: ['http'],
    hosts: ['localhost', '127.0.0.1', '::1'],
    ports: null,
    modules: [MICROSOFT_MODULE]
  },
  {
    destination: 'https://test-api.service.hmrc.gov.uk (sandbox), https://api.service.hmrc.gov.uk (production)',
    purpose: 'HMRC’s APIs: tokens, agent authorisation, VAT and the rest of Phase 8, each environment on its own host',
    direction: 'outbound',
    schemes: ['https'],
    hosts: ['test-api.service.hmrc.gov.uk', 'api.service.hmrc.gov.uk'],
    ports: [443],
    modules: [HMRC_CONFIG, HMRC_PLATFORM]
  },
  {
    destination: 'https://test-www.tax.service.gov.uk/oauth/authorize (sandbox), https://www.tax.service.gov.uk/oauth/authorize (production)',
    purpose: 'HMRC’s sign-in and grant page, opened in the browser for the agent services account',
    direction: 'os',
    schemes: ['https'],
    hosts: ['test-www.tax.service.gov.uk', 'www.tax.service.gov.uk'],
    ports: [443],
    modules: [HMRC_CONFIG, HMRC_PLATFORM]
  },
  {
    destination: 'https://tax.gov.uk/payments/start/ (sandbox and production)',
    purpose: 'HMRC’s payment page, the redirectURL an Initiate payment journey returns, opened in the browser by Pay now',
    direction: 'os',
    schemes: ['https'],
    hosts: ['tax.gov.uk'],
    ports: [443],
    modules: [HMRC_PLATFORM]
  },
  {
    destination: 'http://localhost:8095/hmrc-callback (ports 8095–8099), served on 127.0.0.1 and [::1] (inbound, loopback)',
    purpose: 'HMRC sign-in’s redirect, during a sign-in only; 8096–8099 only if registered with HMRC',
    direction: 'inbound',
    schemes: ['http'],
    hosts: ['localhost', '127.0.0.1', '::1'],
    ports: [8095, 8096, 8097, 8098, 8099],
    modules: [HMRC_CONFIG, `${HMRC}/oauth/loopback.ts`]
  },
  {
    destination: 'mailto: / https://wa.me/<number>?text=…',
    purpose: 'Messages opened in the mail app and WhatsApp',
    direction: 'os',
    schemes: ['mailto', 'https'],
    hosts: ['wa.me'],
    ports: [443],
    modules: [COMMS_PLATFORM, 'src/shared/domain/comms.ts', EXTERNAL_LINKS]
  },
  {
    destination: 'http://127.0.0.1:9/dictionaries/',
    purpose: 'Chromium’s spelling dictionary download, pointed at the discard port so it never succeeds',
    direction: 'outbound',
    schemes: ['http'],
    hosts: ['127.0.0.1'],
    ports: [9],
    modules: ['src/main/release/spellcheck.ts']
  },
  {
    destination: 'https://gov.uk, https://ollama.com, https://bitopi.co.uk and their subdomains',
    purpose: 'Links opened in the browser: HMRC and Companies House pages, the assistant’s installer, the download page',
    direction: 'os',
    schemes: ['https'],
    hosts: ['gov.uk', 'ollama.com', 'bitopi.co.uk'],
    subdomains: true,
    ports: [443],
    modules: [EXTERNAL_LINKS, 'src/main/app/window.ts', 'src/shared/product.ts']
  }
]

const DEFAULT_PORTS: Readonly<Record<string, number>> = { http: 80, https: 443 }

/** True when the destination lists the host, or a parent of it when subdomains are allowed. */
export function servesHost(d: EgressDestination, host: string): boolean {
  const h = host.toLowerCase().replace(/^\[|\]$/g, '')
  return d.hosts.includes(h) || (d.subdomains === true && d.hosts.some((parent) => h.endsWith(`.${parent}`)))
}

/**
 * The destination the app may call or open an absolute URL as, by its
 * scheme, host and port (a mailto: link by its scheme alone); null when
 * the register doesn't list it. A listed host is preferred to a parent
 * that allows its subdomains; the inbound loopback is never a place to
 * call, and the practice's SMTP server has no host here to match.
 */
export function egressFor(raw: string): EgressDestination | null {
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    return null
  }
  const scheme = url.protocol.replace(/:$/, '')
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, '')
  const port = url.port ? Number(url.port) : (DEFAULT_PORTS[scheme] ?? null)
  const callable = EGRESS.filter((d) => d.direction !== 'inbound' && d.schemes.includes(scheme))
  if (!host) return callable.find((d) => d.direction === 'os') ?? null
  const fits = callable.filter((d) => d.ports === null || (port !== null && d.ports.includes(port)))
  return fits.find((d) => d.hosts.includes(host)) ?? fits.find((d) => servesHost(d, host)) ?? null
}
