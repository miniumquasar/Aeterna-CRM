/**
 * Email for the practice.
 *
 *   mail_app      the default: the message opens in the PC's own mail app
 *                 (Outlook, Apple Mail, Thunderbird…), ready to check and send
 *                 from there. The app can't know whether it was sent, so the
 *                 record says "opened in the mail app".
 *   smtp          sent from the app through the practice's mail server
 *   microsoft365  sent from the app through Microsoft 365 (Graph), signed in once
 *   resend        sent from the app through Resend
 *
 * The three sending methods are off until a partner or manager sets one up
 * and chooses it in Settings → Email. Passwords, API keys and the Microsoft
 * 365 sign-in are sealed with the database key (field-crypto) in the
 * settings table and never shown again; the audit log records that a secret
 * was replaced, never its value.
 *
 * Every email to a client goes in the client's conversation — before sending
 * as "sending", then "sent" (with the service's message id) or "not sent"
 * (with why) — and in the audit log. Staff send to their own clients only.
 * Owned by the comms domain.
 */
import type { Actor } from '@shared/domain/roles'
import { ROLE_LABELS, roleAtLeast } from '@shared/domain/roles'
import type { EmailMethod, EmailSendResult, EmailSettings, EmailStatus, EmailTestResult, SendEmailInput, SentVia } from '@shared/contracts/comms'
import { EMAIL_METHODS, EMAIL_METHOD_LABELS } from '@shared/domain/comms'
import { recordChange } from '../access/audit'
import { requireRole } from '../access/policy'
import { firmName } from '../auth/firm'
import type { Db } from '../db/connection'
import { deleteSetting, getSetting, setSetting } from '../db/settings'
import { UserFacingError, invalid } from '../ipc/errors'
import { optionalDate, optionalInteger, optionalText, record } from '../ipc/input'
import { decryptField, encryptField } from '../security/field-crypto'
import { clientFor } from '../records/comms/common'
import { getCommunication, recordMessage, settleMessage } from '../records/comms/communications'
import type { CommsPlatform } from '../records/comms/platform'
import { checkEmail, isEmailAddress, mailtoLink, recipientsOf, type OutgoingEmail } from './message'
import { MICROSOFT, MicrosoftError, graphSendMail, refreshTokens, signIn, validClientId, validTenant, type MicrosoftEndpoints } from './microsoft'
import { RESEND_API, SendError, sendByResend, sendBySmtp, type Sender } from './transports'

export const EMAIL_GROUP = 'email'

const K = {
  method: 'method',
  fromName: 'fromName',
  replyTo: 'replyTo',
  smtpHost: 'smtpHost',
  smtpPort: 'smtpPort',
  smtpSecurity: 'smtpSecurity',
  smtpUser: 'smtpUsername',
  smtpFrom: 'smtpFrom',
  smtpPassword: 'smtpPassword_enc',
  m365Tenant: 'm365Tenant',
  m365Client: 'm365ClientId',
  m365Account: 'm365Account',
  m365Refresh: 'm365RefreshToken_enc',
  resendFrom: 'resendFrom',
  resendKey: 'resendApiKey_enc'
} as const

const HOST = /^(?=.{1,253}$)(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.)*[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?$|^\d{1,3}(?:\.\d{1,3}){3}$/

const sealedContext = (key: string): string => `settings.email.${key}`

/** How the email service reaches the outside world; the handlers pass the platform, tests a stand-in. */
export interface EmailDeps {
  platform: CommsPlatform
  microsoft?: MicrosoftEndpoints
  resendApi?: string
  /** Tests only: trust a local test mail server's certificate. */
  smtpTestCa?: string | Buffer
}

// ── Settings ────────────────────────────────────────────────────────────────

function get(db: Db, key: string): string | null {
  const v = getSetting<unknown>(db, EMAIL_GROUP, key)
  return typeof v === 'string' && v !== '' ? v : null
}

function set(db: Db, key: string, value: string | null, by: number | null): void {
  if (value === null || value === '') deleteSetting(db, EMAIL_GROUP, key)
  else setSetting(db, EMAIL_GROUP, key, value, by)
}

function secret(db: Db, key: string): string | null {
  const stored = get(db, key)
  if (!stored) return null
  try {
    return decryptField(stored, sealedContext(key))
  } catch {
    return null
  }
}

function setSecret(db: Db, key: string, value: string | null, by: number | null): void {
  set(db, key, value ? encryptField(value, sealedContext(key)) : null, by)
}

export function emailMethod(db: Db): EmailMethod {
  const m = get(db, K.method)
  return m && (EMAIL_METHODS as readonly string[]).includes(m) ? (m as EmailMethod) : 'mail_app'
}

function readSettings(db: Db, canChange: boolean): EmailSettings {
  const port = Number(get(db, K.smtpPort))
  return {
    method: emailMethod(db),
    fromName: get(db, K.fromName) || firmName(db) || 'The practice',
    replyTo: get(db, K.replyTo),
    smtp: {
      host: get(db, K.smtpHost) ?? '',
      port: Number.isInteger(port) && port > 0 ? port : 587,
      security: get(db, K.smtpSecurity) === 'tls' ? 'tls' : 'starttls',
      username: get(db, K.smtpUser) ?? '',
      from: get(db, K.smtpFrom) ?? '',
      hasPassword: !!get(db, K.smtpPassword)
    },
    microsoft365: {
      tenant: get(db, K.m365Tenant) ?? '',
      clientId: get(db, K.m365Client) ?? '',
      account: get(db, K.m365Account),
      connected: !!get(db, K.m365Refresh)
    },
    resend: { from: get(db, K.resendFrom) ?? '', hasKey: !!get(db, K.resendKey) },
    canChange
  }
}

const canChangeEmail = (actor: Actor): boolean => roleAtLeast(actor.role, 'manager')

/** The settings, for Settings → Email (partners and managers). */
export function emailSettings(db: Db, actor: Actor): EmailSettings {
  requireRole(actor, 'manager', 'see the email settings')
  return readSettings(db, true)
}

/** What stops a method from sending, or null when it's ready. */
export function problemWith(method: EmailMethod, s: EmailSettings): string | null {
  switch (method) {
    case 'mail_app':
      return null
    case 'smtp':
      if (!s.smtp.host) return 'Enter the SMTP server’s name.'
      if (!s.smtp.from) return 'Enter the address emails come from.'
      if (s.smtp.username && !s.smtp.hasPassword) return 'Enter the SMTP password.'
      return null
    case 'microsoft365':
      if (!s.microsoft365.tenant || !s.microsoft365.clientId) return 'Enter the tenant ID and application (client) ID, then sign in to Microsoft 365.'
      if (!s.microsoft365.connected) return 'Sign in to Microsoft 365 first.'
      return null
    case 'resend':
      if (!s.resend.hasKey) return 'Enter the Resend API key.'
      if (!s.resend.from) return 'Enter the address emails come from (on a domain verified in Resend).'
      return null
  }
}

/** How "Send" will behave, for every screen that sends. */
export function emailStatus(db: Db, actor: Actor): EmailStatus {
  const s = readSettings(db, canChangeEmail(actor))
  const problem = problemWith(s.method, s)
  const from =
    s.method === 'mail_app'
      ? 'the mail app on this computer'
      : s.method === 'microsoft365'
        ? `${s.microsoft365.account ?? 'Microsoft 365'} via Microsoft 365`
        : `${s.fromName} <${s.method === 'smtp' ? s.smtp.from : s.resend.from}> via ${EMAIL_METHOD_LABELS[s.method]}`
  return { method: s.method, sendsDirectly: s.method !== 'mail_app', from, ready: !problem, problem, canChange: s.canChange }
}

/** The non-secret settings as one flat row, for the audit log. */
function flatten(s: EmailSettings): Record<string, unknown> {
  return {
    method: s.method,
    from_name: s.fromName,
    reply_to: s.replyTo,
    smtp_host: s.smtp.host,
    smtp_port: s.smtp.port,
    smtp_security: s.smtp.security,
    smtp_username: s.smtp.username,
    smtp_from: s.smtp.from,
    m365_tenant: s.microsoft365.tenant,
    m365_client_id: s.microsoft365.clientId,
    m365_account: s.microsoft365.account,
    resend_from: s.resend.from
  }
}

function changed(before: Record<string, unknown>, after: Record<string, unknown>): { before: Record<string, unknown>; after: Record<string, unknown> } | null {
  const b: Record<string, unknown> = {}
  const a: Record<string, unknown> = {}
  for (const k of Object.keys(after)) {
    if (JSON.stringify(before[k] ?? null) !== JSON.stringify(after[k] ?? null)) {
      b[k] = before[k] ?? null
      a[k] = after[k] ?? null
    }
  }
  return Object.keys(a).length ? { before: b, after: a } : null
}

export function saveEmailSettings(db: Db, actor: Actor, input: unknown, now: Date): EmailSettings {
  requireRole(actor, 'manager', 'change the email settings')
  const i = record(input)
  const text = (v: unknown, field: string, label: string, max: number): string => {
    const t = optionalText(v, field, label, { max }) ?? ''
    if (/[\r\n]/.test(t)) throw invalid(`${label} can’t contain a line break.`, field)
    return t
  }
  const address = (v: unknown, field: string, label: string): string => {
    const t = text(v, field, label, 254)
    if (t && !isEmailAddress(t)) throw invalid(`${label}: “${t.slice(0, 80)}” isn’t an email address.`, field)
    return t
  }
  const before = readSettings(db, true)
  const secretsChanged: string[] = []
  const by = actor.id
  db.transaction(() => {
    if (i.method !== undefined) {
      if (!(EMAIL_METHODS as readonly unknown[]).includes(i.method)) throw invalid('Choose one of the ways of sending email.', 'method')
      set(db, K.method, i.method as string, by)
    }
    if (i.fromName !== undefined) {
      const name = text(i.fromName, 'fromName', 'The name emails come from', 100)
      if (/[<>"]/.test(name)) throw invalid('The name emails come from can’t contain < > or ".', 'fromName')
      set(db, K.fromName, name || null, by)
    }
    if (i.replyTo !== undefined) set(db, K.replyTo, address(i.replyTo, 'replyTo', 'Replies go to') || null, by)
    const smtp = i.smtp && typeof i.smtp === 'object' ? (i.smtp as Record<string, unknown>) : null
    if (smtp) {
      if (smtp.host !== undefined) {
        const host = text(smtp.host, 'smtp.host', 'The SMTP server', 253)
        if (host && !HOST.test(host)) throw invalid('The SMTP server should be a name like smtp.example.com.', 'smtp.host')
        set(db, K.smtpHost, host || null, by)
      }
      if (smtp.port !== undefined) {
        const port = optionalInteger(smtp.port, 'smtp.port', 'The SMTP port', { min: 1, max: 65535 })
        if (port === null) throw invalid('The SMTP port is a number, usually 587 or 465.', 'smtp.port')
        set(db, K.smtpPort, String(port), by)
      }
      if (smtp.security !== undefined) {
        if (smtp.security !== 'starttls' && smtp.security !== 'tls') throw invalid('Choose STARTTLS or TLS.', 'smtp.security')
        set(db, K.smtpSecurity, smtp.security, by)
      }
      if (smtp.username !== undefined) set(db, K.smtpUser, text(smtp.username, 'smtp.username', 'The SMTP username', 254) || null, by)
      if (smtp.from !== undefined) set(db, K.smtpFrom, address(smtp.from, 'smtp.from', 'Emails come from') || null, by)
      if (typeof smtp.password === 'string' && smtp.password) {
        setSecret(db, K.smtpPassword, text(smtp.password, 'smtp.password', 'The SMTP password', 500), by)
        secretsChanged.push('smtp_password')
      }
    }
    const ms = i.microsoft365 && typeof i.microsoft365 === 'object' ? (i.microsoft365 as Record<string, unknown>) : null
    if (ms) {
      const tenant = ms.tenant !== undefined ? text(ms.tenant, 'microsoft365.tenant', 'The tenant', 253) : before.microsoft365.tenant
      const clientId = ms.clientId !== undefined ? text(ms.clientId, 'microsoft365.clientId', 'The application (client) ID', 36) : before.microsoft365.clientId
      if (tenant && !validTenant(tenant)) throw invalid('The tenant is its ID (a long code) or the organisation’s domain, like practice.onmicrosoft.com.', 'microsoft365.tenant')
      if (clientId && !validClientId(clientId)) throw invalid('The application (client) ID is a long code like 1a2b3c4d-….', 'microsoft365.clientId')
      if (tenant !== before.microsoft365.tenant || clientId !== before.microsoft365.clientId) {
        // A different organisation or app: the old sign-in no longer applies.
        set(db, K.m365Refresh, null, by)
        set(db, K.m365Account, null, by)
        access = null
      }
      set(db, K.m365Tenant, tenant || null, by)
      set(db, K.m365Client, clientId || null, by)
    }
    const rs = i.resend && typeof i.resend === 'object' ? (i.resend as Record<string, unknown>) : null
    if (rs) {
      if (rs.from !== undefined) set(db, K.resendFrom, address(rs.from, 'resend.from', 'Emails come from') || null, by)
      if (typeof rs.apiKey === 'string' && rs.apiKey) {
        const key = text(rs.apiKey, 'resend.apiKey', 'The Resend API key', 200)
        if (!/^re_[A-Za-z0-9_]{8,}$/.test(key)) throw invalid('A Resend API key starts with re_.', 'resend.apiKey')
        setSecret(db, K.resendKey, key, by)
        secretsChanged.push('resend_api_key')
      }
    }
    const after = readSettings(db, true)
    const problem = problemWith(after.method, after)
    if (problem) throw invalid(`${EMAIL_METHOD_LABELS[after.method]} isn’t ready, so it can’t be chosen yet: ${problem}`, 'method')
    const diff = changed(flatten(before), flatten(after))
    if (diff || secretsChanged.length) {
      recordChange(
        db,
        actor,
        {
          action: 'email.saveSettings',
          entity: 'settings',
          entityId: 'email',
          summary: `Changed the email settings${after.method !== before.method ? `: emails now go by ${EMAIL_METHOD_LABELS[after.method].toLowerCase()}` : ''}`,
          before: diff?.before ?? null,
          after: { ...(diff?.after ?? {}), ...(secretsChanged.length ? { replaced: secretsChanged } : {}) }
        },
        now
      )
    }
  })()
  return readSettings(db, true)
}

// ── Microsoft 365 sign-in ───────────────────────────────────────────────────

let access: { token: string; expiresAt: number } | null = null

/** Forgets the access token held in memory (tests, and a sign-out). */
export function resetEmailAccess(): void {
  access = null
}

export async function microsoftSignIn(db: Db, actor: Actor, deps: EmailDeps, now: Date): Promise<{ account: string }> {
  requireRole(actor, 'manager', 'sign in to Microsoft 365 for the practice')
  const s = readSettings(db, true).microsoft365
  if (!s.tenant || !s.clientId) throw invalid('Enter and save the tenant ID and the application (client) ID first.', 'microsoft365.tenant')
  let signed
  try {
    signed = await signIn({ tenant: s.tenant, clientId: s.clientId, fetch: deps.platform.fetch, openBrowser: (url) => deps.platform.openBrowser(url), endpoints: deps.microsoft ?? MICROSOFT })
  } catch (err) {
    if (err instanceof MicrosoftError) throw new UserFacingError('unavailable', err.message)
    throw err
  }
  // Signed in: on a Mac the app comes back in front of the browser the person finished in (P9.71i, M-089).
  // Only a Mac's platform has bringToFront, so elsewhere nothing more is called; a failure doesn't undo the sign-in.
  try {
    await deps.platform.bringToFront?.()
  } catch {
    /* the app stays where it is */
  }
  db.transaction(() => {
    setSecret(db, K.m365Refresh, signed.refreshToken, actor.id)
    set(db, K.m365Account, signed.account, actor.id)
    recordChange(db, actor, { action: 'email.microsoftSignIn', entity: 'settings', entityId: 'email', summary: `Signed in to Microsoft 365 for email as ${signed.account}`, after: { m365_account: signed.account } }, now)
  })()
  access = { token: signed.accessToken, expiresAt: signed.expiresAt }
  return { account: signed.account }
}

export function microsoftSignOut(db: Db, actor: Actor, now: Date): EmailSettings {
  requireRole(actor, 'manager', 'sign out of Microsoft 365 for the practice')
  const account = get(db, K.m365Account)
  db.transaction(() => {
    set(db, K.m365Refresh, null, actor.id)
    set(db, K.m365Account, null, actor.id)
    const fellBack = emailMethod(db) === 'microsoft365'
    if (fellBack) set(db, K.method, 'mail_app', actor.id)
    recordChange(
      db,
      actor,
      { action: 'email.microsoftSignOut', entity: 'settings', entityId: 'email', summary: `Signed out of Microsoft 365 for email${fellBack ? '; emails open in the mail app' : ''}`, before: { m365_account: account }, after: { m365_account: null } },
      now
    )
  })()
  access = null
  return readSettings(db, true)
}

async function microsoftToken(db: Db, deps: EmailDeps, force = false): Promise<string> {
  if (!force && access && access.expiresAt > Date.now()) return access.token
  const s = readSettings(db, true).microsoft365
  const refresh = secret(db, K.m365Refresh)
  if (!refresh) throw new SendError('Sign in to Microsoft 365 again (Settings → Email).')
  let t
  try {
    t = await refreshTokens({ tenant: s.tenant, clientId: s.clientId, refreshToken: refresh, fetch: deps.platform.fetch, endpoints: deps.microsoft ?? MICROSOFT })
  } catch (err) {
    if (err instanceof MicrosoftError && err.kind === 'sign-in-again') {
      set(db, K.m365Refresh, null, null)
      throw new SendError('Microsoft 365 needs you to sign in again (Settings → Email). Nothing was sent.')
    }
    throw new SendError(err instanceof Error ? err.message : 'Microsoft 365 couldn’t be reached.')
  }
  if (t.refreshToken !== refresh) setSecret(db, K.m365Refresh, t.refreshToken, null)
  access = { token: t.accessToken, expiresAt: t.expiresAt }
  return t.accessToken
}

// ── Sending ─────────────────────────────────────────────────────────────────

const sender = (s: EmailSettings): Sender => ({ name: s.fromName, address: s.method === 'resend' ? s.resend.from : s.smtp.from })

/** Sends by the chosen method (not the mail app). Returns the service's message id. */
async function transmit(db: Db, deps: EmailDeps, method: Exclude<EmailMethod, 'mail_app'>, email: OutgoingEmail): Promise<string | null> {
  const s = readSettings(db, true)
  const problem = problemWith(method, s)
  if (problem) throw new SendError(`Email isn’t set up: ${problem}`)
  try {
    if (method === 'smtp') {
      const password = s.smtp.username ? secret(db, K.smtpPassword) : ''
      if (s.smtp.username && !password) throw new SendError('The SMTP password can’t be read. Enter it again in Settings → Email.')
      return (await sendBySmtp({ host: s.smtp.host, port: s.smtp.port, security: s.smtp.security, username: s.smtp.username, password: password ?? '', testCa: deps.smtpTestCa }, sender(s), s.replyTo, email)).messageId
    }
    if (method === 'resend') {
      const key = secret(db, K.resendKey)
      if (!key) throw new SendError('The Resend API key can’t be read. Enter it again in Settings → Email.')
      return (await sendByResend(deps.platform.fetch, key, sender(s), s.replyTo, email, deps.resendApi ?? RESEND_API)).messageId
    }
    const send = async (force: boolean): Promise<void> => graphSendMail(deps.platform.fetch, await microsoftToken(db, deps, force), email, deps.microsoft ?? MICROSOFT)
    try {
      await send(false)
    } catch (err) {
      if (!(err instanceof MicrosoftError && err.kind === 'sign-in-again')) throw err
      await send(true)
    }
    return null
  } catch (err) {
    if (err instanceof SendError) throw err
    if (err instanceof MicrosoftError) throw new SendError(err.message)
    throw new SendError(`The email couldn’t be sent: ${(err as Error).message}`)
  }
}

const VIA: Record<EmailMethod, SentVia> = { mail_app: 'mail_app', smtp: 'smtp', microsoft365: 'microsoft365', resend: 'resend' }

/**
 * Sends one email to a client (or opens it in the mail app), recording it in
 * the client's conversation. A send the service refuses is recorded as not
 * sent, with why, and returned as 'failed' rather than thrown, so the
 * record's id comes back with it.
 */
export async function sendEmail(db: Db, actor: Actor, input: unknown, deps: EmailDeps, now: Date): Promise<EmailSendResult> {
  const i = record(input)
  const clientId = optionalInteger(i.clientId, 'clientId', 'The client', { min: 1 })
  if (clientId === null) throw invalid('Choose the client the email is for.', 'clientId')
  const client = clientFor(db, actor, clientId)
  const email = checkEmail(i)
  const templateKey = optionalText(i.templateKey, 'templateKey', 'The template', { max: 60 })
  const followUpOn = optionalDate(i.followUpOn, 'followUpOn', 'The follow-up date')
  const method = emailMethod(db)
  const via = VIA[method]
  const log = (status: 'pending' | 'opened'): number =>
    recordMessage(db, actor, { clientId: client.client_id, channel: 'email', subject: email.subject, body: email.body, recipients: recipientsOf(email), status, sentVia: via, templateKey, followUpOn }, now)

  if (method === 'mail_app') {
    const { url, tooLong } = mailtoLink(email)
    if (tooLong) deps.platform.copyToClipboard(email.body)
    try {
      await deps.platform.openExternal(url)
    } catch {
      throw new UserFacingError('unavailable', 'The mail app couldn’t be opened. Check this computer has a default mail app (in Windows: Settings → Apps → Default apps).')
    }
    const id = log('opened')
    return { outcome: 'opened', via, communication: getCommunication(db, actor, id, now), error: null, onClipboard: tooLong }
  }

  const id = log('pending')
  try {
    const messageId = await transmit(db, deps, method, email)
    settleMessage(db, actor, id, { status: 'sent', messageId }, now)
    return { outcome: 'sent', via, communication: getCommunication(db, actor, id, now), error: null, onClipboard: false }
  } catch (err) {
    const why = err instanceof Error ? err.message : 'The email couldn’t be sent.'
    settleMessage(db, actor, id, { status: 'failed', error: why }, now)
    return { outcome: 'failed', via, communication: getCommunication(db, actor, id, now), error: why, onClipboard: false }
  }
}

/** A test email to `to`, by the chosen method (partners and managers). */
export async function sendTestEmail(db: Db, actor: Actor, input: unknown, deps: EmailDeps, now: Date): Promise<EmailTestResult> {
  requireRole(actor, 'manager', 'send a test email')
  const method = emailMethod(db)
  const when = now.toLocaleString('en-GB', { dateStyle: 'long', timeStyle: 'short', timeZone: 'Europe/London' })
  const email = checkEmail({
    to: record(input).to,
    subject: 'AETERNA CRM test email',
    body: `This is a test email from AETERNA CRM, sent ${when} by ${actor.name} (${ROLE_LABELS[actor.role]}) using ${EMAIL_METHOD_LABELS[method].toLowerCase()}.\n\nIf it arrived, emails to clients will reach them the same way.`
  })
  if (method === 'mail_app') {
    try {
      await deps.platform.openExternal(mailtoLink(email).url)
    } catch {
      throw new UserFacingError('unavailable', 'The mail app couldn’t be opened. Check this computer has a default mail app (in Windows: Settings → Apps → Default apps).')
    }
    recordChange(db, actor, { action: 'email.sendTest', entity: 'settings', entityId: 'email', summary: `Opened a test email to ${email.to[0]} in the mail app`, after: { to: email.to } }, now)
    return { to: email.to[0], via: method, outcome: 'opened' }
  }
  try {
    await transmit(db, deps, method, email)
  } catch (err) {
    const why = (err as Error).message
    recordChange(db, actor, { action: 'email.sendTest', entity: 'settings', entityId: 'email', summary: `A test email to ${email.to[0]} wasn’t sent`, after: { to: email.to, via: method, error: why } }, now)
    throw new UserFacingError('unavailable', why)
  }
  recordChange(db, actor, { action: 'email.sendTest', entity: 'settings', entityId: 'email', summary: `Sent a test email to ${email.to[0]} by ${EMAIL_METHOD_LABELS[method]}`, after: { to: email.to, via: method } }, now)
  return { to: email.to[0], via: method, outcome: 'sent' }
}

/** A sentence for the email the person is about to send: who it goes to and from. */
export function sendingSentence(status: EmailStatus): string {
  return status.sendsDirectly ? `It will be sent from ${status.from}.` : 'It will open in the mail app on this computer, ready to check and send from there.'
}

export type { SendEmailInput }
