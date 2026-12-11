/**
 * HmrcPlatform (P8.2; 07 §26.2 item 2, §26.4, §25.3): the browser opens
 * only at HMRC's two authorise URLs and its payment page; the transport
 * sends only to HMRC's API hosts, through Chromium's network stack, with no
 * cache and no redirect; the device id is made once per device outside the
 * data folder, with the per-user registry fallback on Windows logged. Electron
 * is faked; nothing reaches the network, the browser or the real registry.
 */
import { release, type } from 'node:os'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const electron = vi.hoisted(() => ({
  opened: [] as string[],
  fetched: [] as { url: string; init: RequestInit }[]
}))

vi.mock('electron', () => ({
  shell: {
    openExternal: async (url: string) => {
      electron.opened.push(url)
    }
  },
  net: {
    fetch: async (url: string, init: RequestInit) => {
      electron.fetched.push({ url, init })
      return new Response('{"message":"Hello World"}', { status: 200, headers: { 'x-correlationid': 'abc' } })
    }
  },
  screen: {
    getAllDisplays: () => [
      { size: { width: 1920, height: 1080 }, scaleFactor: 1, colorDepth: 24 },
      { size: { width: 1280, height: 720 }, scaleFactor: 1.5, colorDepth: 30 }
    ]
  }
}))

import {
  DEVICE_ID_REGISTRY_VALUE,
  DeviceIdUnavailable,
  deviceIdMachinePath,
  deviceIdPath,
  electronHmrcPlatform,
  HmrcBrowserRefused,
  HmrcHostRefused,
  hmrcPlatform,
  isHmrcApiUrl,
  makerAndModel,
  mayOpenInBrowser,
  osNameAndVersion,
  PAYMENT_PAGE,
  readOrMakeDeviceId,
  regValue,
  setHmrcPlatform,
  thisMacUuid,
  utcOffsetMinutes,
  type DeviceIdFiles
} from '@main/integrations/hmrc/platform'
import { HMRC_PROFILES } from '@main/integrations/hmrc/config'
import { REGISTRY_KEY, type RegRunner } from '@main/licence/store'

beforeEach(() => {
  electron.opened.length = 0
  electron.fetched.length = 0
})

describe('the browser allow-list', () => {
  const authorise = (env: 'sandbox' | 'production'): string =>
    `${HMRC_PROFILES[env].authorizeUrl}?response_type=code&client_id=made-up&scope=read%3Avat+hello&state=s&code_challenge=c&code_challenge_method=S256&redirect_uri=${encodeURIComponent('http://localhost:8095/hmrc-callback')}`

  it('opens HMRC’s two authorise URLs, with the query the authorise step adds', () => {
    expect(mayOpenInBrowser(HMRC_PROFILES.sandbox.authorizeUrl)).toBe(true)
    expect(mayOpenInBrowser(HMRC_PROFILES.production.authorizeUrl)).toBe(true)
    expect(mayOpenInBrowser(authorise('sandbox'))).toBe(true)
    expect(mayOpenInBrowser(authorise('production'))).toBe(true)
  })

  it('opens HMRC’s own payment page, the one its Initiate payment documentation names for both environments', () => {
    expect(PAYMENT_PAGE).toEqual({ host: 'tax.gov.uk', pathPrefix: '/payments/start/' })
    expect(mayOpenInBrowser('https://tax.gov.uk/payments/start/jhdugiuygdwuygsxajvbh')).toBe(true)
    expect(mayOpenInBrowser('https://TAX.GOV.UK/payments/start/a218f71d9bf2438e851c71d50866c2e9')).toBe(true)
    expect(mayOpenInBrowser('https://tax.gov.uk/payments/start/abc?traceId=12345678')).toBe(true)
  })

  it('refuses the payment page’s path on a look-alike or another gov.uk host', () => {
    const path = '/payments/start/jhdugiuygdwuygsxajvbh'
    for (const host of ['tax.gov.uk.example.com', 'evil-tax.gov.uk', 'www.gov.uk', 'gov.uk', 'www.tax.gov.uk', 'pay.tax.gov.uk', 'tax.gov.uk.', 'test-tax.gov.uk', 'www.tax.service.gov.uk', 'test-www.tax.service.gov.uk']) {
      expect(mayOpenInBrowser(`https://${host}${path}`), host).toBe(false)
    }
  })

  it('refuses another path, plain HTTP, a port, credentials, a fragment or a disguised path on the payment page’s host', () => {
    for (const url of [
      'https://tax.gov.uk/',
      'https://tax.gov.uk/payments',
      'https://tax.gov.uk/payments/start',
      'https://tax.gov.uk/payments/start/',
      'https://tax.gov.uk/payments/other/abc',
      'https://tax.gov.uk/pay/initiate-journey',
      'https://tax.gov.uk/oauth/authorize',
      'https://tax.gov.uk/payments/start/../../oauth/token',
      'https://tax.gov.uk/payments/start/%2e%2e/x',
      'https://tax.gov.uk/payments/start/x%2Fy',
      'https://tax.gov.uk/payments/start/x%5Cy',
      'https://tax.gov.uk/payments/start/abc#fragment',
      'http://tax.gov.uk/payments/start/abc',
      'https://tax.gov.uk:443/payments/start/abc',
      'https://tax.gov.uk:8443/payments/start/abc',
      'https://someone:secret@tax.gov.uk/payments/start/abc'
    ]) {
      expect(mayOpenInBrowser(url), url).toBe(false)
    }
  })

  it('no longer opens the undocumented `/pay/` path on the authorise hosts', () => {
    for (const env of ['sandbox', 'production'] as const) {
      const origin = new URL(HMRC_PROFILES[env].authorizeUrl).origin
      expect(mayOpenInBrowser(`${origin}/pay/initiate-journey?traceId=12345678`)).toBe(false)
      expect(mayOpenInBrowser(`${origin}/payments/start/abc`)).toBe(false)
    }
  })

  it('opens only what it allows, and never hands a refused URL to the OS', async () => {
    const platform = electronHmrcPlatform()
    await platform.openBrowser(HMRC_PROFILES.sandbox.authorizeUrl)
    await expect(platform.openBrowser('https://evil.example.com/oauth/authorize')).rejects.toBeInstanceOf(HmrcBrowserRefused)
    await expect(platform.openBrowser(`${new URL(HMRC_PROFILES.production.authorizeUrl).origin}/somewhere-else`)).rejects.toThrow(/Only HMRC’s sign-in page and its payment page/)
    expect(electron.opened).toEqual([HMRC_PROFILES.sandbox.authorizeUrl])
  })
})

describe('the transport', () => {
  it('sends only to HMRC’s two API hosts, over HTTPS', () => {
    expect(isHmrcApiUrl(`${HMRC_PROFILES.sandbox.apiBase}/hello/world`)).toBe(true)
    expect(isHmrcApiUrl(`${HMRC_PROFILES.production.apiBase}/organisations/vat/123456789/obligations`)).toBe(true)
    const host = new URL(HMRC_PROFILES.production.apiBase).host
    expect(isHmrcApiUrl(`http://${host}/hello/world`)).toBe(false)
    expect(isHmrcApiUrl(`https://${host}:444/hello/world`)).toBe(false)
    expect(isHmrcApiUrl(`https://a:b@${host}/hello/world`)).toBe(false)
    expect(isHmrcApiUrl(HMRC_PROFILES.production.authorizeUrl)).toBe(false)
    expect(isHmrcApiUrl('https://example.com/hello/world')).toBe(false)
  })

  it('goes through Electron’s net.fetch with no cache and no redirect, and refuses another host without a call', async () => {
    const platform = electronHmrcPlatform()
    const controller = new AbortController()
    const res = await platform.request(`${HMRC_PROFILES.sandbox.apiBase}/hello/world`, { method: 'GET', headers: { Accept: 'application/vnd.hmrc.1.0+json' }, signal: controller.signal })
    expect(res.status).toBe(200)
    expect(res.headers.get('x-correlationid')).toBe('abc')
    expect(await res.text()).toContain('Hello World')
    expect(electron.fetched).toHaveLength(1)
    expect(electron.fetched[0].init).toMatchObject({ method: 'GET', cache: 'no-store', redirect: 'error', headers: { Accept: 'application/vnd.hmrc.1.0+json' }, signal: controller.signal })
    await expect(platform.request('https://example.com/oauth/token', { method: 'POST', headers: {}, body: 'x' })).rejects.toBeInstanceOf(HmrcHostRefused)
    expect(electron.fetched).toHaveLength(1)
  })
})

describe('the facts for the fraud-prevention headers', () => {
  it('reads every display from Electron’s screen', async () => {
    expect(await electronHmrcPlatform().displays()).toEqual([
      { width: 1920, height: 1080, scalingFactor: 1, colourDepth: 24 },
      { width: 1280, height: 720, scalingFactor: 1.5, colourDepth: 30 }
    ])
  })

  it('reads the network interfaces, the OS user and the OS', () => {
    const platform = electronHmrcPlatform({ run: () => 'MacBookPro18,3\n' })
    expect(typeof platform.networkInterfaces()).toBe('object')
    for (const list of Object.values(platform.networkInterfaces())) expect(Array.isArray(list)).toBe(true)
    expect(platform.osUser() === null || typeof platform.osUser() === 'string').toBe(true)
    expect(platform.os().family.length).toBeGreaterThan(0)
    expect(platform.os().version.length).toBeGreaterThan(0)
    // Off a Mac, os() is os.type() and os.release(), as it was before P9.63 (Windows unchanged).
    if (process.platform !== 'darwin') expect(platform.os()).toMatchObject({ family: type(), version: release() })
  })

  it('names macOS and its version on a Mac, and the kernel’s version only when Electron gives none (P9.63)', () => {
    const read = { type: () => 'Darwin', release: () => '24.5.0', systemVersion: () => '15.5' }
    expect(osNameAndVersion('darwin', read)).toEqual({ family: 'macOS', version: '15.5' })
    expect(osNameAndVersion('darwin', { ...read, systemVersion: () => '' })).toEqual({ family: 'macOS', version: '24.5.0' })
  })

  it('gives os.type() and os.release() exactly, as before, on Windows and everywhere but a Mac', () => {
    const read = { type, release, systemVersion: () => '15.5' }
    expect(osNameAndVersion('win32', read)).toEqual({ family: type(), version: release() })
    expect(osNameAndVersion('win32', { type: () => 'Windows_NT', release: () => '10.0.26100', systemVersion: () => '10.0.26100' })).toEqual({ family: 'Windows_NT', version: '10.0.26100' })
    expect(osNameAndVersion('linux', read)).toEqual({ family: type(), version: release() })
    // Under plain Node (no Electron) the default readers are os.type() and os.release() off a Mac.
    if (process.platform !== 'darwin') expect(osNameAndVersion()).toEqual({ family: type(), version: release() })
  })

  it('reads the maker and model through reg.exe on Windows and sysctl on macOS, and makes none up', () => {
    const reg = `\r\nHKEY_LOCAL_MACHINE\\HARDWARE\\DESCRIPTION\\System\\BIOS\r\n    BIOSVendor    REG_SZ    Dell Inc.\r\n    SystemManufacturer    REG_SZ    Dell Inc.\r\n    SystemProductName    REG_SZ    XPS 13 9310\r\n`
    const calls: string[][] = []
    const run = (file: string, args: string[]): string => {
      calls.push([file, ...args])
      return file === 'reg.exe' ? reg : 'MacBookPro18,3\n'
    }
    expect(makerAndModel('win32', run)).toEqual({ maker: 'Dell Inc.', model: 'XPS 13 9310' })
    expect(makerAndModel('darwin', run)).toEqual({ maker: 'Apple', model: 'MacBookPro18,3' })
    expect(calls).toEqual([
      ['reg.exe', 'query', 'HKLM\\HARDWARE\\DESCRIPTION\\System\\BIOS'],
      ['/usr/sbin/sysctl', '-n', 'hw.model']
    ])
    const failing = (): string => {
      throw new Error('not here')
    }
    expect(makerAndModel('win32', failing)).toEqual({ maker: null, model: null })
    expect(makerAndModel('darwin', failing)).toEqual({ maker: null, model: null })
    expect(makerAndModel('linux', run)).toEqual({ maker: null, model: null })
    expect(regValue(reg, 'Missing')).toBeNull()
  })

  it('gives the system offset in minutes east of UTC', () => {
    const now = new Date('2026-07-01T12:00:00Z')
    expect(utcOffsetMinutes(now)).toBe(-now.getTimezoneOffset())
  })
})

describe('the device id', () => {
  const ID_A = '3f2504e0-4f89-41d3-9a0c-0305e82c3301'
  const ID_B = '6ba7b810-9dad-41d1-80b4-00c04fd430c8'

  function memoryFiles(initial: Record<string, string> = {}, o: { unwritable?: boolean; unreadable?: boolean } = {}): DeviceIdFiles & { held: Record<string, string> } {
    const held = { ...initial }
    return {
      held,
      read(path) {
        if (o.unreadable) throw Object.assign(new Error('access denied'), { code: 'EACCES' })
        return held[path] ?? null
      },
      write(path, text) {
        if (o.unwritable) throw Object.assign(new Error('access denied'), { code: 'EACCES' })
        held[path] = text
      }
    }
  }

  function fakeRegistry(initial: string | null = null, o: { failWrite?: boolean } = {}): RegRunner & { value: string | null; calls: string[][] } {
    const run = ((args: string[]) => {
      run.calls.push(args)
      expect(args[1]).toBe(REGISTRY_KEY)
      expect(args.slice(2, 4)).toEqual(['/v', DEVICE_ID_REGISTRY_VALUE])
      if (args[0] === 'query') {
        if (run.value === null) throw new Error('ERROR: The system was unable to find the specified registry key or value.')
        return `\r\n${REGISTRY_KEY}\r\n    ${DEVICE_ID_REGISTRY_VALUE}    REG_SZ    ${Buffer.from(run.value, 'utf8').toString('base64')}\r\n`
      }
      if (o.failWrite) throw new Error('ERROR: Access is denied.')
      run.value = Buffer.from(args[args.indexOf('/d') + 1], 'base64').toString('utf8')
      return 'The operation completed successfully.'
    }) as RegRunner & { value: string | null; calls: string[][] }
    run.value = initial
    run.calls = []
    return run
  }

  const WIN_ENV = { ProgramData: 'C:\\ProgramData' }
  const WIN_PATH = 'C:\\ProgramData/Bitopi/AETERNA CRM/device-id'

  it('lives outside the data folder: %ProgramData% on Windows, beside the licence’s outside copy elsewhere', () => {
    expect(deviceIdPath('win32', WIN_ENV, 'C:\\Users\\jo').replace(/\\/g, '/')).toBe('C:/ProgramData/Bitopi/AETERNA CRM/device-id')
    expect(deviceIdPath('win32', {}, 'C:\\Users\\jo').replace(/\\/g, '/')).toBe('C:/ProgramData/Bitopi/AETERNA CRM/device-id')
    expect(deviceIdPath('darwin', {}, '/Users/jo')).toBe('/Users/jo/Library/Application Support/.uk.co.bitopi.aeternacrm.device-id')
    expect(deviceIdPath('linux', {}, '/home/jo')).toBe('/home/jo/.config/.aeternacrm.device-id')
  })

  it('is made once and kept in %ProgramData%, then read back unchanged', () => {
    const files = memoryFiles()
    const reg = fakeRegistry()
    const log = { warn: vi.fn() }
    const first = readOrMakeDeviceId({ platform: 'win32', env: WIN_ENV, home: 'C:\\Users\\jo', files, reg, log, newId: () => ID_A })
    expect(first).toBe(ID_A)
    const [path] = Object.keys(files.held)
    expect(path.replace(/\\/g, '/')).toBe(WIN_PATH.replace(/\\/g, '/'))
    expect(files.held[path].trim()).toBe(ID_A)
    const again = readOrMakeDeviceId({ platform: 'win32', env: WIN_ENV, home: 'C:\\Users\\jo', files, reg, log, newId: () => ID_B })
    expect(again).toBe(ID_A)
    expect(reg.value).toBeNull()
    expect(log.warn).not.toHaveBeenCalled()
  })

  it('falls back to the per-user registry value the licence store uses when %ProgramData% can’t be written, and logs it', () => {
    const files = memoryFiles({}, { unwritable: true })
    const reg = fakeRegistry()
    const log = { warn: vi.fn() }
    const id = readOrMakeDeviceId({ platform: 'win32', env: WIN_ENV, home: 'C:\\Users\\jo', files, reg, log, newId: () => ID_A })
    expect(id).toBe(ID_A)
    expect(reg.value).toBe(ID_A)
    expect(log.warn).toHaveBeenCalledTimes(1)
    expect(log.warn.mock.calls[0][0]).toMatch(/per-user registry value/)
    // The next start reads the same id from the fallback, logged again, and makes no new one.
    const again = readOrMakeDeviceId({ platform: 'win32', env: WIN_ENV, home: 'C:\\Users\\jo', files, reg, log, newId: () => ID_B })
    expect(again).toBe(ID_A)
    expect(log.warn).toHaveBeenCalledTimes(2)
  })

  it('uses the fallback when %ProgramData%’s file can’t even be read', () => {
    const reg = fakeRegistry(ID_B)
    const log = { warn: vi.fn() }
    const id = readOrMakeDeviceId({ platform: 'win32', env: WIN_ENV, home: 'C:\\Users\\jo', files: memoryFiles({}, { unreadable: true }), reg, log, newId: () => ID_A })
    expect(id).toBe(ID_B)
    expect(log.warn).toHaveBeenCalledTimes(1)
  })

  it('keeps a fallback id when %ProgramData% becomes writable, so the device keeps its identity', () => {
    const files = memoryFiles()
    const id = readOrMakeDeviceId({ platform: 'win32', env: WIN_ENV, home: 'C:\\Users\\jo', files, reg: fakeRegistry(ID_B), newId: () => ID_A })
    expect(id).toBe(ID_B)
    expect(Object.values(files.held).map((t) => t.trim())).toEqual([ID_B])
  })

  it('replaces a file that doesn’t hold a UUID', () => {
    const path = deviceIdPath('linux', {}, '/home/jo')
    const files = memoryFiles({ [path]: 'not-an-id' })
    expect(readOrMakeDeviceId({ platform: 'linux', env: {}, home: '/home/jo', files, newId: () => ID_A })).toBe(ID_A)
    expect(files.held[path].trim()).toBe(ID_A)
  })

  it('throws, rather than send an id that would change, when nothing can be kept', () => {
    expect(() => readOrMakeDeviceId({ platform: 'win32', env: WIN_ENV, home: 'C:\\Users\\jo', files: memoryFiles({}, { unwritable: true }), reg: fakeRegistry(null, { failWrite: true }), newId: () => ID_A })).toThrow(DeviceIdUnavailable)
    expect(() => readOrMakeDeviceId({ platform: 'darwin', env: {}, home: '/Users/jo', files: memoryFiles({}, { unwritable: true }), newId: () => ID_A })).toThrow(DeviceIdUnavailable)
  })

  describe('on a Mac moved to another (P9.76k)', () => {
    const MAC_OLD = '0a1b2c3d-1111-4222-8333-444455556666'
    const MAC_NEW = '9f8e7d6c-aaaa-4bbb-8ccc-ddddeeeeffff'
    const HOME = '/Users/jo'
    const PATH = deviceIdPath('darwin', {}, HOME)
    const MACHINE = deviceIdMachinePath(PATH)
    const onMac = (files: DeviceIdFiles, uuid: string | null | (() => string | null), o: { log?: { warn: (message: string, detail?: unknown) => void }; newId?: () => string } = {}): string =>
      readOrMakeDeviceId({ platform: 'darwin', env: {}, home: HOME, files, machineUuid: typeof uuid === 'function' ? uuid : () => uuid, newId: o.newId ?? (() => ID_B), log: o.log })

    it('notes the Mac beside the id it makes', () => {
      const files = memoryFiles()
      expect(onMac(files, MAC_OLD.toUpperCase(), { newId: () => ID_A })).toBe(ID_A)
      expect(MACHINE).toBe(`${PATH}.machine`)
      expect(files.held).toEqual({ [PATH]: `${ID_A}\n`, [MACHINE]: `${MAC_OLD}\n` })
    })

    it('keeps the id on the same Mac, as after a macOS update, which keeps the UUID', () => {
      const files = memoryFiles({ [PATH]: `${ID_A}\n`, [MACHINE]: `${MAC_OLD}\n` })
      const log = { warn: vi.fn() }
      const newId = vi.fn(() => ID_B)
      expect(onMac(files, MAC_OLD, { log, newId })).toBe(ID_A)
      expect(onMac(files, MAC_OLD, { log, newId })).toBe(ID_A)
      expect(newId).not.toHaveBeenCalled()
      expect(log.warn).not.toHaveBeenCalled()
      expect(files.held).toEqual({ [PATH]: `${ID_A}\n`, [MACHINE]: `${MAC_OLD}\n` })
    })

    it('makes a fresh id, logged, when the id came from another Mac, and keeps it from then on', () => {
      const files = memoryFiles({ [PATH]: `${ID_A}\n`, [MACHINE]: `${MAC_OLD}\n` })
      const log = { warn: vi.fn() }
      expect(onMac(files, MAC_NEW, { log, newId: () => ID_B })).toBe(ID_B)
      expect(files.held).toEqual({ [PATH]: `${ID_B}\n`, [MACHINE]: `${MAC_NEW}\n` })
      expect(log.warn).toHaveBeenCalledTimes(1)
      expect(log.warn.mock.calls[0][0]).toMatch(/made afresh: the one kept here was made on another Mac/)
      // The next start on the new Mac keeps the new id.
      expect(onMac(files, MAC_NEW, { log, newId: () => ID_A })).toBe(ID_B)
      expect(log.warn).toHaveBeenCalledTimes(1)
    })

    it('notes this Mac and keeps an id made before the check, since it can’t be told where that was made', () => {
      const files = memoryFiles({ [PATH]: `${ID_A}\n` })
      expect(onMac(files, MAC_NEW)).toBe(ID_A)
      expect(files.held[MACHINE]).toBe(`${MAC_NEW}\n`)
    })

    it('keeps the id and changes nothing when the Mac’s UUID can’t be read', () => {
      for (const uuid of [null, '', () => { throw new Error('ioreg timed out') }] as const) {
        const files = memoryFiles({ [PATH]: `${ID_A}\n`, [MACHINE]: `${MAC_OLD}\n` })
        expect(onMac(files, uuid)).toBe(ID_A)
        expect(files.held).toEqual({ [PATH]: `${ID_A}\n`, [MACHINE]: `${MAC_OLD}\n` })
      }
      const fresh = memoryFiles()
      expect(onMac(fresh, null, { newId: () => ID_A })).toBe(ID_A)
      expect(fresh.held).toEqual({ [PATH]: `${ID_A}\n` })
    })

    it('keeps the id, logged, when this Mac can’t be noted, so it never changes at every start', () => {
      const held: Record<string, string> = { [PATH]: `${ID_A}\n`, [MACHINE]: `${MAC_OLD}\n` }
      const files: DeviceIdFiles = {
        read: (path) => held[path] ?? null,
        write: (path, text) => {
          if (path === MACHINE) throw Object.assign(new Error('access denied'), { code: 'EACCES' })
          held[path] = text
        }
      }
      const log = { warn: vi.fn() }
      expect(onMac(files, MAC_NEW, { log })).toBe(ID_A)
      expect(onMac(files, MAC_NEW, { log })).toBe(ID_A)
      expect(held).toEqual({ [PATH]: `${ID_A}\n`, [MACHINE]: `${MAC_OLD}\n` })
      expect(log.warn.mock.calls.map((c) => c[0])).toEqual([expect.stringMatching(/couldn’t be noted/), expect.stringMatching(/couldn’t be noted/)])
    })

    it('throws when the fresh id can’t be kept, and puts the other Mac back so the next start tries again', () => {
      const held: Record<string, string> = { [PATH]: `${ID_A}\n`, [MACHINE]: `${MAC_OLD}\n` }
      const files: DeviceIdFiles = {
        read: (path) => held[path] ?? null,
        write: (path, text) => {
          if (path === PATH) throw Object.assign(new Error('access denied'), { code: 'EACCES' })
          held[path] = text
        }
      }
      const newId = vi.fn(() => ID_B)
      expect(() => onMac(files, MAC_NEW, { newId })).toThrow(DeviceIdUnavailable)
      expect(newId).toHaveBeenCalledTimes(1)
      expect(held).toEqual({ [PATH]: `${ID_A}\n`, [MACHINE]: `${MAC_OLD}\n` })
    })

    it('reads the UUID through licence/machine.ts’s ioreg reader, fed a fixture here', () => {
      const runs: Array<[string, string[]]> = []
      const exec = (file: string, args: string[]): string => {
        runs.push([file, args])
        return `+-o J616sAP  <class IOPlatformExpertDevice, id 0x100000110>\n    {\n      "IOPlatformUUID" = "${MAC_NEW.toUpperCase()}"\n    }\n`
      }
      expect(thisMacUuid({ exec })).toBe(MAC_NEW)
      expect(runs).toEqual([['/usr/sbin/ioreg', ['-rd1', '-c', 'IOPlatformExpertDevice']]])
      // An answer without the UUID is no UUID, not the reader's fallback of names.
      expect(thisMacUuid({ exec: () => 'nothing here', names: () => ({ host: 'mac', user: 'jo' }) })).toBeNull()
    })

    it('Windows proof: on win32 (and Linux) the device id behaves as today, and no Mac is asked or noted', () => {
      const machineUuid = vi.fn(() => MAC_NEW)
      const files = memoryFiles()
      const reg = fakeRegistry()
      const log = { warn: vi.fn() }
      expect(readOrMakeDeviceId({ platform: 'win32', env: WIN_ENV, home: 'C:\\Users\\jo', files, reg, log, newId: () => ID_A, machineUuid })).toBe(ID_A)
      expect(readOrMakeDeviceId({ platform: 'win32', env: WIN_ENV, home: 'C:\\Users\\jo', files, reg, log, newId: () => ID_B, machineUuid })).toBe(ID_A)
      expect(Object.keys(files.held).map((k) => k.replace(/\\/g, '/'))).toEqual([WIN_PATH.replace(/\\/g, '/')])
      // A device id file and a stray .machine file naming another computer change nothing off a Mac.
      const winPath = deviceIdPath('win32', WIN_ENV, 'C:\\Users\\jo')
      const moved = memoryFiles({ [winPath]: `${ID_A}\n`, [deviceIdMachinePath(winPath)]: `${MAC_OLD}\n` })
      expect(readOrMakeDeviceId({ platform: 'win32', env: WIN_ENV, home: 'C:\\Users\\jo', files: moved, reg, newId: () => ID_B, machineUuid })).toBe(ID_A)
      const linuxPath = deviceIdPath('linux', {}, '/home/jo')
      const linux = memoryFiles({ [linuxPath]: `${ID_A}\n`, [deviceIdMachinePath(linuxPath)]: `${MAC_OLD}\n` })
      expect(readOrMakeDeviceId({ platform: 'linux', env: {}, home: '/home/jo', files: linux, newId: () => ID_B, machineUuid })).toBe(ID_A)
      expect(machineUuid).not.toHaveBeenCalled()
      expect(reg.value).toBeNull()
      expect(log.warn).not.toHaveBeenCalled()
      expect(deviceIdPath('win32', WIN_ENV, 'C:\\Users\\jo').replace(/\\/g, '/')).toBe('C:/ProgramData/Bitopi/AETERNA CRM/device-id')
    })
  })

  it('is never the database’s install_id, and is made once per platform object', () => {
    const files = memoryFiles()
    let made = 0
    const platform = electronHmrcPlatform({ device: { platform: 'linux', env: {}, home: '/home/jo', files, newId: () => (made++ === 0 ? ID_A : ID_B) } })
    expect(platform.deviceId()).toBe(ID_A)
    expect(platform.deviceId()).toBe(ID_A)
    expect(made).toBe(1)
    const source = (readOrMakeDeviceId as (...a: unknown[]) => unknown).toString() + electronHmrcPlatform.toString()
    expect(source).not.toMatch(/install_id|installId/)
  })
})

describe('the platform in use', () => {
  it('can be replaced by a test’s own and put back', () => {
    const fake = electronHmrcPlatform()
    setHmrcPlatform(fake)
    expect(hmrcPlatform()).toBe(fake)
    setHmrcPlatform(null)
    expect(hmrcPlatform()).not.toBe(fake)
  })
})
