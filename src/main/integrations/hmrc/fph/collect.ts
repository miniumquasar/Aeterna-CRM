/**
 * Collecting the fraud-prevention headers (07 §26.4, §28 "a fraud header
 * cannot be collected"; C7.8, P8.8).
 *
 * One collector per header of §26.4. Each reads its facts from
 * `HmrcPlatform` (platform.ts) and the call's context, encodes them
 * (encode.ts) and returns either the header's value or the reason it has
 * none. **A value is never made up**: a fact that can't be read, a
 * collector that throws, or a value that wouldn't be US-ASCII all come back
 * as a reason. What happens then (left out in the sandbox; in production,
 * only an omission HMRC has agreed lets the call go ahead) is headers.ts's
 * (P8.9a), which also picks the set for the connection method.
 *
 * The local IPs, their timestamp and the MAC addresses are read from the
 * network interfaces once per collection, which runs immediately before
 * each request, so a new adapter or address is seen on the next call.
 *
 * `Gov-Client-Multi-Factor` is sent only for a call a person started, and
 * only when their session was signed in with the optional second factor
 * (OD-33 (b), P8.95e): `type=TOTP`, the time the session's code was
 * checked and a hash of the factor's random reference (auth/totp.ts's
 * secondFactorInSession), never the secret or a code. A password-only
 * sign-in comes back as a reason, and headers.ts's omission rule applies.
 *
 * Interfaces Node marks `internal` (loopback) and the all-zero MAC are left
 * out. Whether virtual and VPN adapters belong is confirmed with HMRC's Test
 * Fraud Prevention Headers API and, if unclear, SDST (§26.4); until then
 * every other interface is sent.
 */
import type { NetworkInterfaceInfo } from 'node:os'
import { PRODUCT_NAME } from '@shared/product'
import { runtimeInfo } from '../../../app/runtime'
import { secondFactorInSession, type SecondFactorInSession } from '../../../auth/totp'
import { getDb } from '../../../db/connection'
import { hmrcPlatform, type HmrcPlatform } from '../platform'
import { encodeKeyValueList, encodeKeyValues, encodeList, encodeTimestamp, encodeUtcOffset, isUsAscii, percentEncode } from './encode'

/** How the call reaches HMRC (§26.4, OD-39): a person started it, or the background sync did. */
export type ConnectionMethod = 'DESKTOP_APP_DIRECT' | 'BATCH_PROCESS_DIRECT'

/** Every header §26.4 collects, in KB §C3's order. */
export const FRAUD_HEADERS = [
  'Gov-Client-Connection-Method',
  'Gov-Client-Device-ID',
  'Gov-Client-Local-IPs',
  'Gov-Client-Local-IPs-Timestamp',
  'Gov-Client-MAC-Addresses',
  'Gov-Client-Multi-Factor',
  'Gov-Client-Screens',
  'Gov-Client-Timezone',
  'Gov-Client-User-Agent',
  'Gov-Client-User-IDs',
  'Gov-Client-Window-Size',
  'Gov-Vendor-License-IDs',
  'Gov-Vendor-Product-Name',
  'Gov-Vendor-Version'
] as const

export type FraudHeader = (typeof FRAUD_HEADERS)[number]

/** One header, collected: its value, or why there is none. Never both. */
export type Collected = { header: FraudHeader; value: string } | { header: FraudHeader; reason: string }

/** The key the product goes by in `key=value` headers (User-IDs, License-IDs, Version). */
export const PRODUCT_KEY = 'aeterna-crm'

/** What a collection needs beyond the platform. */
export interface CollectContext {
  method: ConnectionMethod
  /** The CRM user the call is for (the person who started it, or the batch's user); null when there is none. */
  crmUserId: string | null
  /** The SHA-256 hex of the licence key in use, or null on the trial (P8.9's `currentLicenceHash()`). */
  licenceHash: () => string | null
  /**
   * The second factor the person's session was signed in with, or null for a
   * password-only sign-in; defaults to auth/totp.ts's secondFactorInSession()
   * for `crmUserId`'s open session in the practice database.
   */
  secondFactor?: () => SecondFactorInSession | null
  /** The app's version from the build; defaults to the running copy's (`app.getVersion()`, never Electron's or Node's). */
  appVersion?: string
  /** The platform the facts are read from; defaults to the installed one. */
  platform?: HmrcPlatform
  now?: () => Date
}

/** A collector's answer before it is labelled: a value, or a reason. */
type Answer = { value: string } | { reason: string }

const reason = (text: string): Answer => ({ reason: text })

/** The facts one collection shares, each read at most once and only when a collector asks. */
interface Run {
  ctx: CollectContext
  platform: HmrcPlatform
  /** The interfaces with the time they were read. */
  interfaces(): { list: NetworkInterfaceInfo[]; at: Date }
}

function startRun(ctx: CollectContext): Run {
  const platform = ctx.platform ?? hmrcPlatform()
  const now = ctx.now ?? (() => new Date())
  let read: { list: NetworkInterfaceInfo[]; at: Date } | null = null
  return {
    ctx,
    platform,
    interfaces() {
      if (!read) {
        const all = platform.networkInterfaces()
        read = { list: Object.values(all).flat().filter((i) => !i.internal), at: now() }
      }
      return read
    }
  }
}

/** The default second-factor fact: the CRM user's open session, read from the practice database. */
function sessionSecondFactor(crmUserId: string | null): SecondFactorInSession | null {
  const id = crmUserId === null ? NaN : Number(crmUserId)
  if (!Number.isInteger(id)) return null
  let db
  try {
    db = getDb()
  } catch {
    // No practice database open (start-up, or a check outside a signed-in window): no session to read.
    return null
  }
  return secondFactorInSession(db, id)
}

const unique = (values: string[]): string[] => [...new Set(values)]

const ZERO_MAC = /^(00[:-]){5}00$/

/** The OS family as HMRC's examples name it (`Windows`); others as Node reports them. */
const osFamily = (family: string): string => (family === 'Windows_NT' ? 'Windows' : family)

const COLLECTORS: Record<FraudHeader, (run: Run) => Answer | Promise<Answer>> = {
  'Gov-Client-Connection-Method': ({ ctx }) => ({ value: ctx.method }),

  'Gov-Client-Device-ID': ({ platform }) => ({ value: percentEncode(platform.deviceId()) }),

  'Gov-Client-Local-IPs': (run) => {
    const ips = unique(run.interfaces().list.map((i) => i.address).filter(Boolean))
    return ips.length ? { value: encodeList(ips) } : reason('No local IP address could be read on this PC.')
  },

  'Gov-Client-Local-IPs-Timestamp': (run) => ({ value: encodeTimestamp(run.interfaces().at) }),

  'Gov-Client-MAC-Addresses': (run) => {
    const macs = unique(
      run
        .interfaces()
        .list.map((i) => i.mac?.toLowerCase())
        .filter((m): m is string => !!m && !ZERO_MAC.test(m))
    )
    return macs.length ? { value: encodeList(macs) } : reason('No MAC address could be read on this PC.')
  },

  'Gov-Client-Multi-Factor': ({ ctx }) => {
    // The batch set never carries it (headers.ts); a background call has no person signing in.
    if (ctx.method !== 'DESKTOP_APP_DIRECT') return reason('No person signed in for this call, so there is no second factor to report.')
    const factor = ctx.secondFactor ? ctx.secondFactor() : sessionSecondFactor(ctx.crmUserId)
    if (!factor) return reason('This person signed in with their password only, so there is no second factor to report.')
    return {
      value: encodeKeyValues([
        ['type', factor.type],
        ['timestamp', encodeTimestamp(new Date(factor.verifiedAt))],
        ['unique-reference', factor.uniqueReference]
      ])
    }
  },

  'Gov-Client-Screens': async ({ platform }) => {
    const displays = await platform.displays()
    if (!displays.length) return reason('No display could be read on this PC.')
    return {
      value: encodeKeyValueList(
        displays.map((d) => [
          ['width', String(d.width)],
          ['height', String(d.height)],
          ['scaling-factor', String(d.scalingFactor)],
          ['colour-depth', String(d.colourDepth)]
        ])
      )
    }
  },

  'Gov-Client-Timezone': ({ platform }) => ({ value: encodeUtcOffset(platform.utcOffsetMinutes()) }),

  'Gov-Client-User-Agent': ({ platform }) => {
    const os = platform.os()
    if (!os.family || !os.version) return reason('The operating system couldn’t be read.')
    if (!os.maker || !os.model) return reason('The PC’s maker and model couldn’t be read.')
    return {
      value: encodeKeyValues([
        ['os-family', osFamily(os.family)],
        ['os-version', os.version],
        ['device-manufacturer', os.maker],
        ['device-model', os.model]
      ])
    }
  },

  'Gov-Client-User-IDs': ({ ctx, platform }) => {
    const osUser = platform.osUser()
    if (!osUser) return reason('The Windows user’s name couldn’t be read.')
    if (!ctx.crmUserId) return reason('No CRM user is named for this call.')
    return {
      value: encodeKeyValues([
        ['os', osUser],
        [PRODUCT_KEY, ctx.crmUserId]
      ])
    }
  },

  'Gov-Client-Window-Size': async ({ platform }) => {
    const size = await platform.windowSize()
    if (!size) return reason('There is no main window to measure.')
    return {
      value: encodeKeyValues([
        ['width', String(size.width)],
        ['height', String(size.height)]
      ])
    }
  },

  'Gov-Vendor-License-IDs': ({ ctx }) => {
    const hash = ctx.licenceHash()
    return hash ? { value: encodeKeyValues([[PRODUCT_KEY, hash]]) } : reason('No licence key is entered (the trial).')
  },

  'Gov-Vendor-Product-Name': () => ({ value: percentEncode(PRODUCT_NAME) }),

  'Gov-Vendor-Version': ({ ctx }) => {
    const version = ctx.appVersion ?? runtimeInfo().version
    return version ? { value: encodeKeyValues([[PRODUCT_KEY, version]]) } : reason('The app’s version couldn’t be read.')
  }
}

/** Why a collector failed, in a sentence for the API log and Diagnostics; never the error's stack. */
const failure = (err: unknown): string => `The collector failed: ${err instanceof Error ? err.message : String(err)}`

async function collectOne(header: FraudHeader, run: Run): Promise<Collected> {
  let answer: Answer
  try {
    answer = await COLLECTORS[header](run)
  } catch (err) {
    return { header, reason: failure(err) }
  }
  if ('reason' in answer) return { header, reason: answer.reason }
  if (!isUsAscii(answer.value)) return { header, reason: 'The value wouldn’t be US-ASCII.' }
  return { header, value: answer.value }
}

/**
 * Collects the headers named, in that order, reading the facts now (call it
 * immediately before each request). Each comes back with its value or its
 * reason; nothing here throws for a fact that can't be read.
 */
export async function collectHeaders(headers: readonly FraudHeader[], ctx: CollectContext): Promise<Collected[]> {
  const run = startRun(ctx)
  const out: Collected[] = []
  for (const header of headers) out.push(await collectOne(header, run))
  return out
}

/** One header on its own (Diagnostics' collector check). */
export async function collectHeader(header: FraudHeader, ctx: CollectContext): Promise<Collected> {
  const [one] = await collectHeaders([header], ctx)
  return one
}
