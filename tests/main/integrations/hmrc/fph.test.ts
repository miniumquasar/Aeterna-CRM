/**
 * Fraud-prevention headers (P8.8; 07 §26.4, KB §C5, §28): the encoding is
 * US-ASCII with values percent-encoded and separators not, IPv6 values and
 * MACs encoded and their commas not, timestamps `yyyy-MM-ddThh:mm:ss.sssZ`;
 * each collector returns a value or a reason, never a made-up value, and a
 * collector that throws comes back as a reason. The platform is faked;
 * nothing reads the real PC or reaches the network.
 */
import { describe, expect, it } from 'vitest'
import type { NetworkInterfaceInfo } from 'node:os'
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
import { DeviceIdUnavailable, type HmrcPlatform } from '@main/integrations/hmrc/platform'
import { PRODUCT_NAME } from '@shared/product'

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

  it('collects nothing for Multi-Factor today, with the reason', async () => {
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
