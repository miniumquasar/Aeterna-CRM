/**
 * Fraud-prevention headers (P8.8; 07 §26.4, KB §C5, §28): the encoding is
 * US-ASCII with values percent-encoded and separators not, IPv6 values and
 * MACs encoded and their commas not, timestamps `yyyy-MM-ddThh:mm:ss.sssZ`;
 * each collector returns a value or a reason, never a made-up value, and a
 * collector that throws comes back as a reason. The platform is faked;
 * nothing reads the real PC or reaches the network. Multi-Factor (P8.95e) is
 * read from a test practice database with a second factor set up in it.
 */
import { createHash } from 'node:crypto'
import { afterEach, describe, expect, it } from 'vitest'
import type { NetworkInterfaceInfo } from 'node:os'
import { base32Decode, beginSecondFactor, confirmSecondFactor, secondFactorInSession, signInWithSecondFactor, totpCode, turnOffSecondFactor } from '@main/auth/totp'
import { setDb } from '@main/db/connection'
import {
  encodeKeyValueList,
  encodeKeyValues,
  encodeList,
  encodeTimestamp,
  encodeUtcOffset,
  isUsAscii,
  percentEncode
} from '@main/integrations/hmrc/fph/encode'
import { collectHeader, collectHeaders, FRAUD_HEADERS, type Collected, type CollectContext } from '@main/integrations/hmrc/fph/collect'
import {
  buildHeaderSet,
  HEADERS_BY_METHOD,
  HMRC_AGREED_OMISSIONS,
  type HeaderSetInput
} from '@main/integrations/hmrc/fph/headers'
import { DeviceIdUnavailable, type HmrcPlatform } from '@main/integrations/hmrc/platform'
import { PRODUCT_NAME } from '@shared/product'
import { TEST_PASSWORD, createTestDb } from '../../../helpers/db'

// ── Encoding ─────────────────────────────────────────────────────────────────

describe('encoding (KB §C5)', () => {
  it('percent-encodes everything but the unreserved characters, in upper-case hex', () => {
    expect(percentEncode('AETERNA CRM')).toBe('AETERNA%20CRM')
    expect(percentEncode('a-b.c_d~e')).toBe('a-b.c_d~e')
    expect(percentEncode("a&b=c,d!'()*/")).toBe('a%26b%3Dc%2Cd%21%27%28%29%2A%2F')
    expect(percentEncode('Ünïcødé')).toBe('%C3%9Cn%C3%AFc%C3%B8d%C3%A9')
  })

  it('encodes values in a list but not the commas between them', () => {
    expect(encodeList(['10.0.0.2', 'fe80::1c2b:3aff:fe4d:5e6f'])).toBe('10.0.0.2,fe80%3A%3A1c2b%3A3aff%3Afe4d%3A5e6f')
    expect(encodeList(['ea:43:1a:5d:21:45', 'ab,cd'])).toBe('ea%3A43%3A1a%3A5d%3A21%3A45,ab%2Ccd')
  })

  it('encodes keys and values of a key=value list but not = and &', () => {
    expect(encodeKeyValues([['os', 'Jane Doe'], ['aeterna-crm', 'u=1&2']])).toBe('os=Jane%20Doe&aeterna-crm=u%3D1%262')
    expect(
      encodeKeyValueList([
        [['width', '1920'], ['height', '1080']],
        [['width', '1280'], ['height', '720']]
      ])
    ).toBe('width=1920&height=1080,width=1280&height=720')
  })

  it('gives timestamps as yyyy-MM-ddThh:mm:ss.sssZ in UTC', () => {
    expect(encodeTimestamp(new Date(Date.UTC(2026, 10, 8, 9, 5, 3, 7)))).toBe('2026-11-08T09:05:03.007Z')
    expect(() => encodeTimestamp(new Date(Number.NaN))).toThrow(RangeError)
    expect(() => encodeTimestamp(new Date(Date.UTC(10000, 0, 1)))).toThrow(RangeError)
  })

  it('gives the offset as UTC±hh:mm', () => {
    expect(encodeUtcOffset(0)).toBe('UTC+00:00')
    expect(encodeUtcOffset(60)).toBe('UTC+01:00')
    expect(encodeUtcOffset(-330)).toBe('UTC-05:30')
    expect(() => encodeUtcOffset(1.5)).toThrow(RangeError)
  })

  it('checks a value is printable US-ASCII', () => {
    expect(isUsAscii('UTC+00:00')).toBe(true)
    expect(isUsAscii('café')).toBe(false)
    expect(isUsAscii('a\nb')).toBe(false)
  })
})

// ── Collectors ───────────────────────────────────────────────────────────────

const iface = (address: string, mac: string, family: 'IPv4' | 'IPv6' = 'IPv4', internal = false): NetworkInterfaceInfo =>
  ({ address, mac, family, internal, netmask: '', cidr: null, ...(family === 'IPv6' ? { scopeid: 0 } : {}) }) as NetworkInterfaceInfo

function fakePlatform(over: Partial<HmrcPlatform> = {}): HmrcPlatform & { reads: number } {
  const p = {
    reads: 0,
    request: async () => {
      throw new Error('no network in tests')
    },
    openBrowser: async () => undefined,
    displays: async () => [
      { width: 1920, height: 1080, scalingFactor: 1, colourDepth: 24 },
      { width: 1280, height: 720, scalingFactor: 1.5, colourDepth: 30 }
    ],
    windowSize: async () => ({ width: 1256, height: 803 }),
    networkInterfaces() {
      p.reads += 1
      return {
        lo: [iface('127.0.0.1', '00:00:00:00:00:00', 'IPv4', true)],
        Ethernet: [iface('192.168.1.20', 'EA:43:1A:5D:21:45'), iface('fe80::1c2b:3aff:fe4d:5e6f', 'EA:43:1A:5D:21:45', 'IPv6')],
        Tunnel: [iface('10.8.0.2', '00:00:00:00:00:00')]
      }
    },
    utcOffsetMinutes: () => 60,
    osUser: () => 'Jane Doe',
    os: () => ({ family: 'Windows_NT', version: '10.0.19045', maker: 'Dell Inc.', model: 'XPS 13' }),
    deviceId: () => 'beec798b-b366-47fa-b1f8-92cede14a1ce',
    ...over
  }
  return p
}

const ctx = (over: Partial<CollectContext> = {}): CollectContext => ({
  method: 'DESKTOP_APP_DIRECT',
  crmUserId: 'user-7',
  licenceHash: () => 'ab'.repeat(32),
  appVersion: '1.4.2',
  platform: fakePlatform(),
  now: () => new Date(Date.UTC(2026, 10, 8, 12, 0, 0, 250)),
  ...over
})

const byHeader = (all: Collected[]): Record<string, Collected> => Object.fromEntries(all.map((c) => [c.header, c]))

describe('collectors (07 §26.4)', () => {
  it('collects all 14 headers, each with a value, from a working PC', async () => {
    const all = byHeader(await collectHeaders(FRAUD_HEADERS, ctx()))
    expect(Object.keys(all)).toHaveLength(14)
    expect(all['Gov-Client-Connection-Method']).toEqual({ header: 'Gov-Client-Connection-Method', value: 'DESKTOP_APP_DIRECT' })
    expect(all['Gov-Client-Device-ID']).toMatchObject({ value: 'beec798b-b366-47fa-b1f8-92cede14a1ce' })
    expect(all['Gov-Client-Local-IPs']).toMatchObject({ value: '192.168.1.20,fe80%3A%3A1c2b%3A3aff%3Afe4d%3A5e6f,10.8.0.2' })
    expect(all['Gov-Client-Local-IPs-Timestamp']).toMatchObject({ value: '2026-11-08T12:00:00.250Z' })
    expect(all['Gov-Client-MAC-Addresses']).toMatchObject({ value: 'ea%3A43%3A1a%3A5d%3A21%3A45' })
    expect(all['Gov-Client-Screens']).toMatchObject({
      value: 'width=1920&height=1080&scaling-factor=1&colour-depth=24,width=1280&height=720&scaling-factor=1.5&colour-depth=30'
    })
    expect(all['Gov-Client-Timezone']).toMatchObject({ value: 'UTC+01:00' })
    expect(all['Gov-Client-User-Agent']).toMatchObject({
      value: 'os-family=Windows&os-version=10.0.19045&device-manufacturer=Dell%20Inc.&device-model=XPS%2013'
    })
    expect(all['Gov-Client-User-IDs']).toMatchObject({ value: 'os=Jane%20Doe&aeterna-crm=user-7' })
    expect(all['Gov-Client-Window-Size']).toMatchObject({ value: 'width=1256&height=803' })
    expect(all['Gov-Vendor-License-IDs']).toMatchObject({ value: `aeterna-crm=${'ab'.repeat(32)}` })
    expect(all['Gov-Vendor-Product-Name']).toMatchObject({ value: percentEncode(PRODUCT_NAME) })
    expect(all['Gov-Vendor-Version']).toMatchObject({ value: 'aeterna-crm=1.4.2' })
    for (const c of Object.values(all)) if ('value' in c) expect(isUsAscii(c.value)).toBe(true)
  })

  it('collects nothing for Multi-Factor after a password-only sign-in, with the reason', async () => {
    const mf = await collectHeader('Gov-Client-Multi-Factor', ctx())
    expect('value' in mf).toBe(false)
    expect(mf).toMatchObject({ reason: expect.stringContaining('password only') })
  })

  it('names the batch method when the background sync calls', async () => {
    expect(await collectHeader('Gov-Client-Connection-Method', ctx({ method: 'BATCH_PROCESS_DIRECT' }))).toMatchObject({ value: 'BATCH_PROCESS_DIRECT' })
  })

  it('takes the product name from PRODUCT_NAME and the version from the build, never Electron or Node', async () => {
    const version = await collectHeader('Gov-Vendor-Version', { ...ctx(), appVersion: undefined })
    expect(version).toMatchObject({ value: 'aeterna-crm=0.0.0-test' })
    if ('value' in version) {
      expect(version.value).not.toContain(process.versions.node)
      if (process.versions.electron) expect(version.value).not.toContain(process.versions.electron)
    }
  })

  it('reads the network interfaces once per collection, and afresh for the next request', async () => {
    const platform = fakePlatform()
    await collectHeaders(['Gov-Client-Local-IPs', 'Gov-Client-Local-IPs-Timestamp', 'Gov-Client-MAC-Addresses'], ctx({ platform }))
    expect(platform.reads).toBe(1)
    await collectHeaders(['Gov-Client-Local-IPs'], ctx({ platform }))
    expect(platform.reads).toBe(2)
  })

  it('gives a reason, never a value, when a fact cannot be read', async () => {
    const platform = fakePlatform({
      displays: async () => [],
      windowSize: async () => null,
      networkInterfaces: () => ({ lo: [iface('127.0.0.1', '00:00:00:00:00:00', 'IPv4', true)] }),
      osUser: () => null,
      os: () => ({ family: 'Linux', version: '6.1', maker: null, model: null })
    })
    const all = byHeader(
      await collectHeaders(
        ['Gov-Client-Screens', 'Gov-Client-Window-Size', 'Gov-Client-Local-IPs', 'Gov-Client-MAC-Addresses', 'Gov-Client-User-IDs', 'Gov-Client-User-Agent'],
        ctx({ platform })
      )
    )
    for (const c of Object.values(all)) {
      expect('value' in c).toBe(false)
      expect('reason' in c && c.reason.length > 0).toBe(true)
    }
  })

  it('gives a reason for License-IDs on the trial and for User-IDs with no CRM user', async () => {
    const all = byHeader(await collectHeaders(['Gov-Vendor-License-IDs', 'Gov-Client-User-IDs'], ctx({ licenceHash: () => null, crmUserId: null })))
    expect(all['Gov-Vendor-License-IDs']).toMatchObject({ reason: expect.stringContaining('trial') })
    expect(all['Gov-Client-User-IDs']).toMatchObject({ reason: expect.any(String) })
  })

  it('turns a collector that throws into a reason, and the others still collect', async () => {
    const platform = fakePlatform({
      deviceId: () => {
        throw new DeviceIdUnavailable('The device id couldn’t be kept.')
      },
      networkInterfaces: () => {
        throw new Error('interfaces unreadable')
      }
    })
    const all = byHeader(
      await collectHeaders(['Gov-Client-Device-ID', 'Gov-Client-Local-IPs', 'Gov-Client-Local-IPs-Timestamp', 'Gov-Client-Timezone'], ctx({ platform }))
    )
    expect(all['Gov-Client-Device-ID']).toMatchObject({ reason: expect.stringContaining('device id') })
    expect(all['Gov-Client-Local-IPs']).toMatchObject({ reason: expect.stringContaining('interfaces unreadable') })
    expect(all['Gov-Client-Local-IPs-Timestamp']).toMatchObject({ reason: expect.any(String) })
    expect(all['Gov-Client-Timezone']).toMatchObject({ value: 'UTC+01:00' })
  })

  it('gives a reason when a value would not be US-ASCII', async () => {
    const platform = fakePlatform({ utcOffsetMinutes: () => Number.NaN })
    expect(await collectHeader('Gov-Client-Timezone', ctx({ platform }))).toMatchObject({ reason: expect.any(String) })
  })
})

// ── Header sets by connection method (P8.9a; §26.4, OD-39) ──────────────────

const setInput = (over: Partial<HeaderSetInput> = {}): HeaderSetInput => {
  const { licenceHash, ...base } = ctx()
  return { ...base, licenceHash, environment: 'sandbox', ...over }
}

/** The headers the batch set leaves out; Multi-Factor also has no value here, the fake context signing in with a password only. */
const BATCH_LEFT_OUT = ['Gov-Client-Multi-Factor', 'Gov-Client-Screens', 'Gov-Client-Window-Size']

describe('header sets (07 §26.4)', () => {
  it('sends the 14 headers of KB §C3 for DESKTOP_APP_DIRECT and the batch 11 for BATCH_PROCESS_DIRECT', () => {
    expect(HEADERS_BY_METHOD.DESKTOP_APP_DIRECT).toEqual(FRAUD_HEADERS)
    expect(HEADERS_BY_METHOD.DESKTOP_APP_DIRECT).toHaveLength(14)
    expect(HEADERS_BY_METHOD.BATCH_PROCESS_DIRECT).toHaveLength(11)
    expect(HEADERS_BY_METHOD.BATCH_PROCESS_DIRECT).toEqual(FRAUD_HEADERS.filter((h) => !BATCH_LEFT_OUT.includes(h)))
  })

  it('agrees no omission until HMRC has agreed one in writing', () => {
    expect(HMRC_AGREED_OMISSIONS).toEqual([])
  })

  it('builds the desktop set in the sandbox, leaving out Multi-Factor and reporting it', async () => {
    const set = await buildHeaderSet(setInput())
    expect(set.method).toBe('DESKTOP_APP_DIRECT')
    expect(Object.keys(set.headers)).toEqual(FRAUD_HEADERS.filter((h) => h !== 'Gov-Client-Multi-Factor'))
    expect(set.headers['Gov-Client-Connection-Method']).toBe('DESKTOP_APP_DIRECT')
    expect(set.headers['Gov-Vendor-License-IDs']).toBe(`aeterna-crm=${'ab'.repeat(32)}`)
    expect(set.headers['Gov-Client-User-IDs']).toBe('os=Jane%20Doe&aeterna-crm=user-7')
    expect(set.omissions).toEqual([{ header: 'Gov-Client-Multi-Factor', reason: expect.stringContaining('password only'), sent: 'omitted', agreed: false }])
    expect(set.blocked).toBe(false)
  })

  it('builds the batch set of 11, all collected, without Multi-Factor, Screens or Window-Size', async () => {
    const set = await buildHeaderSet(setInput({ method: 'BATCH_PROCESS_DIRECT', environment: 'production' }))
    expect(Object.keys(set.headers)).toEqual(HEADERS_BY_METHOD.BATCH_PROCESS_DIRECT)
    expect(set.headers['Gov-Client-Connection-Method']).toBe('BATCH_PROCESS_DIRECT')
    for (const h of BATCH_LEFT_OUT) expect(h in set.headers).toBe(false)
    expect(set.omissions).toEqual([])
    expect(set.blocked).toBe(false)
  })

  it('percent-encodes the licence hash in License-IDs', async () => {
    const set = await buildHeaderSet(setInput({ licenceHash: () => 'a b' }))
    expect(set.headers['Gov-Vendor-License-IDs']).toBe('aeterna-crm=a%20b')
  })

  it('blocks a production desktop call for an omission HMRC has not agreed', async () => {
    const set = await buildHeaderSet(setInput({ environment: 'production' }))
    expect(set.blocked).toBe(true)
    expect(set.blockedBy).toEqual(['Gov-Client-Multi-Factor'])
    expect(set.omissions).toEqual([expect.objectContaining({ header: 'Gov-Client-Multi-Factor', agreed: false })])
  })

  it('lets a production call go ahead with an agreed omission, left out or sent empty, and still reports it', async () => {
    const left = await buildHeaderSet(setInput({ environment: 'production', agreedOmissions: [{ header: 'Gov-Client-Multi-Factor', send: 'omit' }] }))
    expect(left.blocked).toBe(false)
    expect('Gov-Client-Multi-Factor' in left.headers).toBe(false)
    expect(left.omissions).toEqual([expect.objectContaining({ header: 'Gov-Client-Multi-Factor', sent: 'omitted', agreed: true })])

    const empty = await buildHeaderSet(
      setInput({
        environment: 'production',
        licenceHash: () => null,
        agreedOmissions: [
          { header: 'Gov-Client-Multi-Factor', send: 'omit' },
          { header: 'Gov-Vendor-License-IDs', send: 'empty' }
        ]
      })
    )
    expect(empty.blocked).toBe(false)
    expect(empty.headers['Gov-Vendor-License-IDs']).toBe('')
    expect(empty.omissions.map((o) => [o.header, o.sent, o.agreed])).toEqual([
      ['Gov-Client-Multi-Factor', 'omitted', true],
      ['Gov-Vendor-License-IDs', 'empty', true]
    ])
  })

  it('ignores the agreed list in the sandbox: the header is left out, not sent empty', async () => {
    const set = await buildHeaderSet(setInput({ licenceHash: () => null, agreedOmissions: [{ header: 'Gov-Vendor-License-IDs', send: 'empty' }] }))
    expect('Gov-Vendor-License-IDs' in set.headers).toBe(false)
    expect(set.omissions.find((o) => o.header === 'Gov-Vendor-License-IDs')).toMatchObject({ sent: 'omitted', agreed: false })
    expect(set.blocked).toBe(false)
  })

  const throwing = (): HmrcPlatform =>
    fakePlatform({
      networkInterfaces: () => {
        throw new Error('interfaces unreadable')
      }
    })

  it('leaves out the headers of a collector that throws in the sandbox, reports them, and goes ahead', async () => {
    const set = await buildHeaderSet(setInput({ method: 'BATCH_PROCESS_DIRECT', platform: throwing() }))
    expect(set.blocked).toBe(false)
    const lost = ['Gov-Client-Local-IPs', 'Gov-Client-Local-IPs-Timestamp', 'Gov-Client-MAC-Addresses']
    for (const h of lost) expect(h in set.headers).toBe(false)
    expect(set.omissions.map((o) => o.header)).toEqual(lost)
    expect(set.omissions[0]).toMatchObject({ reason: expect.stringContaining('interfaces unreadable'), agreed: false })
    expect(set.headers['Gov-Client-Timezone']).toBe('UTC+01:00')
  })

  it('blocks the call when a collector throws in production, even with Multi-Factor agreed', async () => {
    const set = await buildHeaderSet(
      setInput({ environment: 'production', platform: throwing(), agreedOmissions: [{ header: 'Gov-Client-Multi-Factor', send: 'omit' }] })
    )
    expect(set.blocked).toBe(true)
    expect(set.blockedBy).toEqual(['Gov-Client-Local-IPs', 'Gov-Client-Local-IPs-Timestamp', 'Gov-Client-MAC-Addresses'])
    expect(set.omissions.map((o) => [o.header, o.agreed])).toEqual([
      ['Gov-Client-Local-IPs', false],
      ['Gov-Client-Local-IPs-Timestamp', false],
      ['Gov-Client-MAC-Addresses', false],
      ['Gov-Client-Multi-Factor', true]
    ])
  })
})

// ── Multi-Factor from the optional second factor (P8.95e; §26.4, OD-33 (b)) ──

describe('Gov-Client-Multi-Factor (P8.95e)', () => {
  afterEach(() => setDb(null))

  const SIGNED_IN = new Date('2026-11-08T11:58:30.000Z')

  /** A practice where the partner turned the second factor on, then signed in with password and code. */
  async function practiceWithFactor(): Promise<{ db: ReturnType<typeof createTestDb>['db']; userId: number; sessionId: string; secret: string }> {
    const { db, users } = createTestDb()
    const partner = users.partner
    const setup = beginSecondFactor(db, partner, new Date('2026-11-08T10:00:00.000Z'))
    const key = base32Decode(setup.secret)
    confirmSecondFactor(db, partner, null, { code: totpCode(key, new Date('2026-11-08T10:00:10.000Z')) }, new Date('2026-11-08T10:00:10.000Z'))
    const answer = await signInWithSecondFactor(db, { username: partner.username, password: TEST_PASSWORD, code: totpCode(key, SIGNED_IN) }, SIGNED_IN)
    if (answer.kind !== 'signedIn') throw new Error(`expected a session, got ${answer.kind}`)
    return { db, userId: partner.id, sessionId: answer.sessionId, secret: setup.secret }
  }

  /** The factor's reference, read straight from the table only to check the hash. */
  const referenceOf = (db: ReturnType<typeof createTestDb>['db'], userId: number): string =>
    (db.prepare('SELECT reference FROM user_totp WHERE user_id = ?').get(userId) as { reference: string }).reference

  it('sends type TOTP, the time the session’s code was checked and a hashed reference', async () => {
    const { db, userId, sessionId } = await practiceWithFactor()
    const hashed = createHash('sha256').update(referenceOf(db, userId)).digest('hex')
    expect(secondFactorInSession(db, userId, sessionId)).toEqual({ type: 'TOTP', verifiedAt: SIGNED_IN.toISOString(), uniqueReference: hashed })

    setDb(db)
    const mf = await collectHeader('Gov-Client-Multi-Factor', ctx({ crmUserId: String(userId) }))
    expect(mf).toEqual({ header: 'Gov-Client-Multi-Factor', value: `type=TOTP&timestamp=2026-11-08T11%3A58%3A30.000Z&unique-reference=${hashed}` })
    if ('value' in mf) expect(isUsAscii(mf.value)).toBe(true)

    const set = await buildHeaderSet(setInput({ crmUserId: String(userId), environment: 'production', agreedOmissions: [] }))
    expect(set.headers['Gov-Client-Multi-Factor']).toBe(`type=TOTP&timestamp=2026-11-08T11%3A58%3A30.000Z&unique-reference=${hashed}`)
    expect(set.omissions.map((o) => o.header)).not.toContain('Gov-Client-Multi-Factor')
  })

  it('never puts the secret, a code or the raw reference in any header', async () => {
    const { db, userId, secret } = await practiceWithFactor()
    setDb(db)
    const key = base32Decode(secret)
    const set = await buildHeaderSet(setInput({ crmUserId: String(userId) }))
    const sent = Object.values(set.headers).join('\n')
    const raw = secret.replace(/[\s-]+/g, '')
    expect(sent).not.toContain(raw)
    expect(sent).not.toContain(key.toString('hex'))
    for (const at of [SIGNED_IN, new Date('2026-11-08T10:00:10.000Z')]) expect(set.headers['Gov-Client-Multi-Factor']).not.toMatch(new RegExp(`(^|[^0-9a-f])${totpCode(key, at)}([^0-9a-f]|$)`))
    expect(sent).not.toContain(referenceOf(db, userId))
  })

  it('reports no value, with the reason, after a password-only sign-in; the omission rule then applies', async () => {
    const { db, users } = createTestDb()
    const answer = await signInWithSecondFactor(db, { username: users.staff.username, password: TEST_PASSWORD }, SIGNED_IN)
    expect(answer.kind).toBe('signedIn')
    expect(secondFactorInSession(db, users.staff.id)).toBeNull()

    setDb(db)
    const mf = await collectHeader('Gov-Client-Multi-Factor', ctx({ crmUserId: String(users.staff.id) }))
    expect(mf).toEqual({ header: 'Gov-Client-Multi-Factor', reason: expect.stringContaining('password only') })
    const sandbox = await buildHeaderSet(setInput({ crmUserId: String(users.staff.id) }))
    expect('Gov-Client-Multi-Factor' in sandbox.headers).toBe(false)
    expect(sandbox.blocked).toBe(false)
    const production = await buildHeaderSet(setInput({ crmUserId: String(users.staff.id), environment: 'production' }))
    expect(production.blockedBy).toEqual(['Gov-Client-Multi-Factor'])
  })

  it('stops sending it once the factor is turned off, even in the same session', async () => {
    const { db, userId, sessionId } = await practiceWithFactor()
    turnOffSecondFactor(db, { id: userId, username: 'pat.partner', name: 'Pat Partner', role: 'partner' }, new Date('2026-11-08T12:10:00.000Z'))
    expect(secondFactorInSession(db, userId, sessionId)).toBeNull()
    setDb(db)
    expect(await collectHeader('Gov-Client-Multi-Factor', ctx({ crmUserId: String(userId) }))).toMatchObject({ reason: expect.stringContaining('password only') })
  })

  it('reads nothing for a session that has ended or belongs to someone else', async () => {
    const { db, userId, sessionId } = await practiceWithFactor()
    expect(secondFactorInSession(db, userId + 1, sessionId)).toBeNull()
    db.prepare("UPDATE sessions SET ended_at = ?, end_reason = 'signed_out' WHERE id = ?").run('2026-11-08T12:30:00.000Z', sessionId)
    expect(secondFactorInSession(db, userId, sessionId)).toBeNull()
    expect(secondFactorInSession(db, userId)).toBeNull()
  })

  it('never sends it in the batch set, nor for a background call', async () => {
    const { db, userId } = await practiceWithFactor()
    setDb(db)
    const batch = await buildHeaderSet(setInput({ method: 'BATCH_PROCESS_DIRECT', crmUserId: String(userId), environment: 'production' }))
    expect('Gov-Client-Multi-Factor' in batch.headers).toBe(false)
    expect(batch.omissions).toEqual([])
    expect(await collectHeader('Gov-Client-Multi-Factor', ctx({ method: 'BATCH_PROCESS_DIRECT', crmUserId: String(userId) }))).toMatchObject({
      reason: expect.stringContaining('No person signed in')
    })
  })

  it('takes the fact from the context when one is given, and a bad time comes back as a reason', async () => {
    const given = await collectHeader('Gov-Client-Multi-Factor', ctx({ secondFactor: () => ({ type: 'TOTP', verifiedAt: '2026-11-08T09:00:00.000Z', uniqueReference: 'c'.repeat(64) }) }))
    expect(given).toMatchObject({ value: `type=TOTP&timestamp=2026-11-08T09%3A00%3A00.000Z&unique-reference=${'c'.repeat(64)}` })
    const bad = await collectHeader('Gov-Client-Multi-Factor', ctx({ secondFactor: () => ({ type: 'TOTP', verifiedAt: 'not a time', uniqueReference: 'c'.repeat(64) }) }))
    expect('value' in bad).toBe(false)
  })

  it('reports a password-only sign-in when no practice database is open', async () => {
    setDb(null)
    expect(await collectHeader('Gov-Client-Multi-Factor', ctx({ crmUserId: '1' }))).toMatchObject({ reason: expect.stringContaining('password only') })
  })
})
