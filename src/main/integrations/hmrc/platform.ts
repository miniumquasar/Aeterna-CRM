/**
 * What the HMRC integration needs from Electron, the operating system and
 * the network, behind one interface (07 §26.2 item 2, §26.4, §25.3; C7.2),
 * so the rest of the module runs, and is tested, under plain Node:
 *
 *   - the transport OD-16 settled (P2.8, 04_TRD.md §10.6): Electron's
 *     `net.fetch`, Chromium's network stack, so the PC's proxy settings
 *     apply; only HMRC's two API hosts, over HTTPS, with nothing kept in
 *     the HTTP cache and no redirect followed. Calls are made only here, in
 *     the main process, never from the renderer (no CORS, TLS 1.2+ and no
 *     certificate pinning, which Chromium gives);
 *   - the system browser, opened only at HMRC's two authorise URLs and at a
 *     checked payment redirect, HMRC's payment page
 *     `https://tax.gov.uk/payments/start/…` (PAYMENT_PAGE; nothing else is
 *     opened for a payment), and refused anything else; HMRC's sign-in
 *     pages are never automated;
 *   - the facts the fraud-prevention headers are built from (§26.4): the
 *     displays and the main window's size, the network interfaces, the
 *     system offset, the OS user and the OS with the PC's maker and model
 *     (`reg.exe` on Windows, `/usr/sbin/sysctl hw.model` on macOS, where the
 *     OS is `macOS` and its version; no new dependency);
 *   - the device id: a UUID made once per device and kept outside the data
 *     folder. It is never the database's `install_id`, which moves with
 *     backups and the shared folder.
 *
 * The facts are read raw; encoding them as headers is fph/encode.ts's
 * (P8.8). A fact that can't be read is never made up: the reader throws or
 * returns null and the collector decides (§26.4). The default platform
 * loads Electron only when a call needs it; tests install their own with
 * setHmrcPlatform().
 */
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir, networkInterfaces, release, type, userInfo, type NetworkInterfaceInfo } from 'node:os'
import { dirname, posix, win32 } from 'node:path'
import type * as ElectronApi from 'electron'
import type { Logger } from '../../app/logger'
import { isAllowedExternalUrl } from '../../app/external-links'
import { readMachineIdentity, type MachineIdSources } from '../../licence/machine'
import { REGISTRY_KEY, registrySink, runRegExe, type RegRunner } from '../../licence/store'
import { HMRC_ENVIRONMENTS, HMRC_PROFILES } from './config'

type ElectronModule = typeof ElectronApi

// ── The transport ────────────────────────────────────────────────────────────

/** The HTTP methods HMRC's APIs use: GET to read, POST to submit, and PUT and DELETE for Agent Authorisation Test Support (07 §26.2 item 5). */
export type HmrcMethod = 'GET' | 'POST' | 'PUT' | 'DELETE'

/** What one HMRC request may say; the method, headers, body and the caller's timeout signal. */
export interface HmrcRequestInit {
  method: HmrcMethod
  headers: Record<string, string>
  body?: string
  signal?: AbortSignal
}

export interface HmrcResponse {
  status: number
  headers: { get(name: string): string | null }
  text(): Promise<string>
}

/** The part of a fetch an HMRC call needs. */
export type HmrcFetch = (url: string, init: RequestInit) => Promise<HmrcResponse>

/** A URL the transport won't send to: not HTTPS, not one of HMRC's API hosts, or carrying credentials or a port. */
export class HmrcHostRefused extends Error {}

/** HMRC's API hosts, one per environment (config.ts); the only hosts the transport sends to. */
const API_HOSTS: ReadonlySet<string> = new Set(HMRC_ENVIRONMENTS.map((e) => new URL(HMRC_PROFILES[e].apiBase).hostname))

/** True for an HTTPS URL on one of HMRC's API hosts, with no credentials and no port of its own. */
export function isHmrcApiUrl(raw: string): boolean {
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    return false
  }
  return url.protocol === 'https:' && !url.username && !url.password && !url.port && API_HOSTS.has(url.hostname.toLowerCase())
}

/**
 * One request to HMRC through `fetch`. Nothing is kept in Chromium's HTTP
 * cache (`no-store`), so no token or client data is left on disk outside
 * the database, and a redirect is refused rather than followed, since it
 * would carry the token's header somewhere the egress register doesn't
 * list (04_TRD.md §10.1). The timeout is the caller's (HmrcClient's 30 s
 * `AbortSignal`, §26.3).
 */
export function hmrcTransport(fetch: HmrcFetch): (url: string, init: HmrcRequestInit) => Promise<HmrcResponse> {
  return async (url, init) => {
    if (!isHmrcApiUrl(url)) throw new HmrcHostRefused('Only HMRC’s API hosts are called from here.')
    return fetch(url, { method: init.method, headers: init.headers, body: init.body, signal: init.signal, cache: 'no-store', redirect: 'error' })
  }
}

// ── The browser allow-list ───────────────────────────────────────────────────

/** HMRC's two authorise URLs, exactly as config.ts holds them. */
const AUTHORISE_URLS: ReadonlySet<string> = new Set(HMRC_ENVIRONMENTS.map((e) => HMRC_PROFILES[e].authorizeUrl))
/** The hosts HMRC's two authorise pages are on. */
const AUTHORISE_HOSTS: ReadonlySet<string> = new Set(HMRC_ENVIRONMENTS.map((e) => new URL(HMRC_PROFILES[e].authorizeUrl).hostname))

/**
 * HMRC's payment journey's page, the `redirectURL` an Initiate payment 1.0
 * journey returns: on `tax.gov.uk`, under `/payments/start/`. HMRC's
 * published documentation for the API (the Developer Hub's Initiate payment
 * page and its OpenAPI file, version 1.0.3, last updated 7 October 2026;
 * read 9 November 2026) names this one page, the same for the sandbox and
 * production. Exact host, never a suffix match.
 */
export const PAYMENT_PAGE = { host: 'tax.gov.uk', pathPrefix: '/payments/start/' } as const

/** A port written into the address, even the default one the URL parser drops (`https://tax.gov.uk:443/...`). */
const WRITTEN_PORT = /^[a-z][a-z0-9+.-]*:\/\/[^/?#]*:/i

/**
 * True for a URL the system browser may be opened at: one of HMRC's two
 * authorise URLs (with the query the authorise step adds), or HMRC's own
 * payment page (PAYMENT_PAGE), the `redirectURL` an Initiate payment journey
 * returns. HTTPS only, no credentials, no port, no fragment; and it must pass
 * the app's own allow-list as well (external-links.ts). Everything else is
 * refused.
 */
export function mayOpenInBrowser(raw: string): boolean {
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    return false
  }
  if (url.protocol !== 'https:' || url.username || url.password || url.port || url.hash) return false
  if (WRITTEN_PORT.test(raw.trim())) return false
  if (!isAllowedExternalUrl(raw)) return false
  const host = url.hostname.toLowerCase()
  if (AUTHORISE_HOSTS.has(host)) return AUTHORISE_URLS.has(`${url.origin}${url.pathname}`)
  return host === PAYMENT_PAGE.host && isPaymentPath(url.pathname)
}

/** HMRC's payment page's path: `/payments/start/` and something after it, with no `.` or `..` segments or encoded separators or dots in it. */
function isPaymentPath(path: string): boolean {
  if (!path.startsWith(PAYMENT_PAGE.pathPrefix) || path.length <= PAYMENT_PAGE.pathPrefix.length) return false
  return !/(^|\/)\.\.?(\/|$)|%2f|%5c|%2e|\\/i.test(path)
}

/** A URL refused by the browser allow-list. */
export class HmrcBrowserRefused extends Error {}

// ── The facts the fraud-prevention headers are made of ───────────────────────

/** One display, as Electron reports it: its size in device-independent pixels, its scaling factor and colour depth. */
export interface DisplayFact {
  width: number
  height: number
  scalingFactor: number
  colourDepth: number
}

/** The main window's content size, in device-independent pixels. */
export interface WindowSizeFact {
  width: number
  height: number
}

/** The OS and the machine: `os` itself, and the maker and model when they can be read (null when they can't). */
export interface OsFact {
  family: string
  version: string
  maker: string | null
  model: string | null
}

/** A command as these readers run it: its output, or a throw when it fails. */
export type CommandRunner = (file: string, args: string[]) => string

export const runCommand: CommandRunner = (file, args) => execFileSync(file, args, { encoding: 'utf8', windowsHide: true, timeout: 15_000, stdio: ['ignore', 'pipe', 'pipe'] })

/** The Windows registry key that holds the PC's maker and model (written by the firmware's SMBIOS tables). */
const BIOS_KEY = 'HKLM\\HARDWARE\\DESCRIPTION\\System\\BIOS'

/** One REG_SZ value from `reg.exe query`'s output, or null. */
export function regValue(out: string, value: string): string | null {
  const escaped = value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const m = new RegExp(`^\\s*${escaped}\\s+REG_SZ\\s+(.*?)\\s*$`, 'm').exec(out)
  return m && m[1] ? m[1] : null
}

/**
 * The maker and model: Windows through `reg.exe`, macOS through
 * `/usr/sbin/sysctl hw.model` by its absolute path, as
 * integrations/assistant/verify.ts runs `/usr/sbin/lsof` (the maker is
 * Apple; no model table, OD-132); elsewhere, or on a failure, nulls.
 */
export function makerAndModel(platform: NodeJS.Platform, run: CommandRunner = runCommand): { maker: string | null; model: string | null } {
  try {
    if (platform === 'win32') {
      const out = run('reg.exe', ['query', BIOS_KEY])
      return { maker: regValue(out, 'SystemManufacturer'), model: regValue(out, 'SystemProductName') }
    }
    if (platform === 'darwin') {
      const model = run('/usr/sbin/sysctl', ['-n', 'hw.model']).trim()
      return { maker: 'Apple', model: model || null }
    }
  } catch {
    // Not readable on this PC: left null, never made up.
  }
  return { maker: null, model: null }
}

/** Where osNameAndVersion reads from: Node's `os.type()` and `os.release()`, and Electron's `process.getSystemVersion()`. */
export interface OsReaders {
  type: () => string
  release: () => string
  /** The macOS version (`15.5`); empty when it can't be read (plain Node has no `process.getSystemVersion`). */
  systemVersion: () => string
}

const osReaders: OsReaders = { type, release, systemVersion: () => process.getSystemVersion?.() ?? '' }

/**
 * The OS's name and version for Gov-Client-User-Agent (P9.63, OD-132). On a
 * Mac, `os.type()` is `Darwin` and `os.release()` the kernel's version, where
 * HMRC asks for the operating system's, so it is `macOS` and the macOS
 * version Electron reports (the kernel's only when that is empty). Every
 * other platform, Windows included, gets `os.type()` and `os.release()`,
 * exactly what `os()` gave before.
 */
export function osNameAndVersion(platform: NodeJS.Platform = process.platform, read: OsReaders = osReaders): { family: string; version: string } {
  if (platform === 'darwin') return { family: 'macOS', version: read.systemVersion() || read.release() }
  return { family: read.type(), version: read.release() }
}

/** The system's offset from UTC, in minutes east (UTC+01:00 is 60), at `now`. */
export const utcOffsetMinutes = (now: Date = new Date()): number => -now.getTimezoneOffset()

// ── The device id ────────────────────────────────────────────────────────────

/** Where the device id is kept, as plain files; tests hand in their own. */
export interface DeviceIdFiles {
  /** The file's text, or null when there is none. May throw when it can't be read. */
  read(path: string): string | null
  /** Writes the file, making its folder. Throws when it can't. */
  write(path: string, text: string): void
}

export const diskFiles: DeviceIdFiles = {
  read(path) {
    try {
      return readFileSync(path, 'utf8')
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null
      throw err
    }
  },
  write(path, text) {
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, text, 'utf8')
  }
}

export interface DeviceIdOptions {
  platform: NodeJS.Platform
  /** The process's environment, for `%ProgramData%`. */
  env: NodeJS.ProcessEnv
  home: string
  files?: DeviceIdFiles
  /** reg.exe, for the per-user fallback on Windows. */
  reg?: RegRunner
  log?: Pick<Logger, 'warn'>
  newId?: () => string
  /**
   * macOS only: this Mac's IOPlatformUUID, lower case, or null when it can't
   * be read (P9.76k). Defaults to thisMacUuid(), licence/machine.ts's reader;
   * tests hand in their own. Never asked on any other platform.
   */
  machineUuid?: () => string | null
}

/** The registry value of the per-user fallback, under the licence store's key. */
export const DEVICE_ID_REGISTRY_VALUE = 'HmrcDeviceId'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

/** The text as a device id, lower case, or null when it isn't a UUID. */
const asDeviceId = (text: string | null): string | null => {
  const t = text?.trim() ?? ''
  return UUID.test(t) ? t.toLowerCase() : null
}

/**
 * Where the device id lives on this platform. Windows:
 * `%ProgramData%\Bitopi\AETERNA CRM\device-id`, readable by every Windows
 * user of the PC; macOS and Linux (development and test machines): a file
 * beside the licence store's outside copy (store.ts, `outsideCopy`). On a Mac
 * a second file beside it names the Mac the id was made on
 * (deviceIdMachinePath, P9.76k).
 */
export function deviceIdPath(platform: NodeJS.Platform, env: NodeJS.ProcessEnv, home: string): string {
  if (platform === 'win32') return win32.join(env.ProgramData ?? env.PROGRAMDATA ?? 'C:\\ProgramData', 'Bitopi', 'AETERNA CRM', 'device-id')
  if (platform === 'darwin') return posix.join(home, 'Library', 'Application Support', '.uk.co.bitopi.aeternacrm.device-id')
  return posix.join(home, '.config', '.aeternacrm.device-id')
}

/** No device id could be read or kept on this PC; the collector decides what that means (§26.4). */
export class DeviceIdUnavailable extends Error {}

/** macOS: the file beside the device id that names the Mac it was made on (its IOPlatformUUID; P9.76k). */
export const deviceIdMachinePath = (deviceIdFile: string): string => `${deviceIdFile}.machine`

/**
 * This Mac's IOPlatformUUID, lower case, through licence/machine.ts's reader
 * (`/usr/sbin/ioreg` by its absolute path, fixed arguments and a timeout), or
 * null when it can't be read and the reader falls back to the computer's and
 * user's names. Run on a Mac only; tests give `exec` an ioreg fixture.
 */
export function thisMacUuid(sources: MachineIdSources = {}): string | null {
  const identity = readMachineIdentity('darwin', sources)
  return identity.source === 'os' ? identity.id.slice('darwin:'.length) : null
}

/** This Mac's UUID from the options' reader, or null when it can't be read (a passing failure changes nothing). */
function macUuid(o: DeviceIdOptions): string | null {
  try {
    const uuid = (o.machineUuid ?? thisMacUuid)()?.trim().toLowerCase()
    return uuid || null
  } catch {
    return null
  }
}

/** Writes the Mac's UUID beside the device id; false, logged, when it can't. */
function noteMac(files: DeviceIdFiles, path: string, uuid: string, log: DeviceIdOptions['log']): boolean {
  try {
    files.write(deviceIdMachinePath(path), `${uuid}\n`)
    return true
  } catch (err) {
    log?.warn(`The Mac HMRC’s device id was made on couldn’t be noted beside ${path}.`, err)
    return false
  }
}

/**
 * macOS (P9.76k, M-184): the device id file sits in ~/Library, which moves to
 * a new Mac with Migration Assistant (and, assumed, a Time Machine restore),
 * so the new Mac would send the old one's id. The IOPlatformUUID of the Mac it
 * was made on is kept beside it ('<device-id path>.machine'): the same UUID
 * keeps the id (assumed to stay the same across a macOS update, as M-184
 * requires; the owner checks both assumptions under P9.69 line (73)), and
 * another Mac's makes a fresh id for this one, logged. With no UUID noted yet (an id made before this check) this
 * Mac's is noted and the id kept; when the UUID can't be read or noted, the id
 * is kept and nothing changes, so it never changes on every start.
 */
function keptOnThisMac(o: DeviceIdOptions, files: DeviceIdFiles, path: string, held: string, newId: () => string): string {
  const mac = macUuid(o)
  if (!mac) return held
  let noted: string | null
  try {
    noted = files.read(deviceIdMachinePath(path))?.trim().toLowerCase() || null
  } catch {
    return held
  }
  if (noted === mac) return held
  if (!noted) {
    noteMac(files, path, mac, o.log)
    return held
  }
  // Another Mac's id. This Mac is noted first: if it can't be, the id is kept rather than made again at every start.
  if (!noteMac(files, path, mac, o.log)) return held
  const id = newId()
  try {
    files.write(path, `${id}\n`)
  } catch (err) {
    // Put the other Mac back, so the next start tries again.
    noteMac(files, path, noted, o.log)
    throw new DeviceIdUnavailable(`The device id couldn’t be kept at ${path}.`, { cause: err })
  }
  o.log?.warn('HMRC’s device id was made afresh: the one kept here was made on another Mac (moved with this account’s files), and each device sends its own.')
  return id
}

/**
 * The device id: read from its file; if there is none, made once and
 * written there. On Windows, when that file can't be written, the
 * per-user registry value the licence store uses holds it instead
 * (`HKCU\Software\Bitopi\AETERNA CRM`), and the fallback is logged; an id
 * already in that value is kept, so the device doesn't change identity.
 * When nothing can be kept, it throws rather than send an id that would
 * change on every call.
 */
export function readOrMakeDeviceId(o: DeviceIdOptions): string {
  const files = o.files ?? diskFiles
  const newId = o.newId ?? randomUUID
  const path = deviceIdPath(o.platform, o.env, o.home)
  let primaryError: unknown = null
  let held: string | null = null
  try {
    held = asDeviceId(files.read(path))
  } catch (err) {
    primaryError = err
  }
  // macOS: checked outside the read's try, so a failure to keep a fresh id is thrown as it is (P9.76k).
  if (held) return o.platform === 'darwin' ? keptOnThisMac(o, files, path, held, newId) : held
  const fallback = o.platform === 'win32' ? registrySink(REGISTRY_KEY, DEVICE_ID_REGISTRY_VALUE, o.reg ?? runRegExe) : null
  const inFallback = (() => {
    try {
      return fallback ? asDeviceId(fallback.read()) : null
    } catch {
      return null
    }
  })()
  const id = inFallback ?? newId()
  if (primaryError === null) {
    try {
      files.write(path, `${id}\n`)
    } catch (err) {
      primaryError = err
    }
    if (primaryError === null) {
      // macOS: the Mac it is made on is noted beside it (P9.76k); a Mac whose UUID can't be read notes nothing.
      const mac = o.platform === 'darwin' ? macUuid(o) : null
      if (mac) noteMac(files, path, mac, o.log)
      return id
    }
  }
  if (!fallback) throw new DeviceIdUnavailable(`The device id couldn’t be kept at ${path}.`, { cause: primaryError })
  if (inFallback) {
    o.log?.warn(`HMRC’s device id is read from the per-user registry value, since ${path} couldn’t be used.`, primaryError)
    return inFallback
  }
  try {
    fallback.write(id)
  } catch (err) {
    throw new DeviceIdUnavailable(`The device id couldn’t be kept at ${path} or in the registry.`, { cause: err })
  }
  o.log?.warn(`HMRC’s device id is kept in the per-user registry value, since ${path} couldn’t be written.`, primaryError)
  return id
}

// ── The platform ─────────────────────────────────────────────────────────────

export interface HmrcPlatform {
  /** Sends one request to HMRC's API hosts through Chromium's network stack (OD-16). */
  request(url: string, init: HmrcRequestInit): Promise<HmrcResponse>
  /** Opens the system browser at HMRC's authorise page or its payment page; rejects anything else. */
  openBrowser(url: string): Promise<void>
  /** Every display attached. */
  displays(): Promise<DisplayFact[]>
  /** The main window's content size, or null when there is no window. */
  windowSize(): Promise<WindowSizeFact | null>
  /** Every network interface, read now (the headers want them immediately before each request). */
  networkInterfaces(): Record<string, NetworkInterfaceInfo[]>
  /** The system offset from UTC, in minutes east. */
  utcOffsetMinutes(): number
  /** The OS user's name, or null when it can't be read. */
  osUser(): string | null
  /** The OS and the PC's maker and model. */
  os(): OsFact
  /** The device id (made once per device, kept outside the data folder). Throws DeviceIdUnavailable when it can't be kept. */
  deviceId(): string
}

async function electron(): Promise<ElectronModule> {
  return import('electron')
}

export interface ElectronHmrcPlatformOptions {
  log?: Pick<Logger, 'warn'>
  run?: CommandRunner
  device?: Partial<DeviceIdOptions>
}

/** The real platform: Electron for the network, the browser, the displays and the window; Node's `os` for the rest. */
export function electronHmrcPlatform(o: ElectronHmrcPlatformOptions = {}): HmrcPlatform {
  const send = hmrcTransport(async (url, init) => {
    const { net } = await electron()
    const res = await net.fetch(url, init)
    return { status: res.status, headers: { get: (name) => res.headers.get(name) }, text: () => res.text() }
  })
  let deviceId: string | null = null
  let machine: { maker: string | null; model: string | null } | null = null
  return {
    request: send,
    async openBrowser(url) {
      if (!mayOpenInBrowser(url)) throw new HmrcBrowserRefused('Only HMRC’s sign-in page and its payment page open from here.')
      const { shell } = await electron()
      await shell.openExternal(url)
    },
    async displays() {
      const { screen } = await electron()
      return screen.getAllDisplays().map((d) => ({ width: d.size.width, height: d.size.height, scalingFactor: d.scaleFactor, colourDepth: d.colorDepth }))
    },
    async windowSize() {
      const { getMainWindow } = await import('../../app/window')
      const win = getMainWindow()
      if (!win || win.isDestroyed()) return null
      const [width, height] = win.getContentSize()
      return { width, height }
    },
    networkInterfaces() {
      const all = networkInterfaces()
      return Object.fromEntries(Object.entries(all).map(([name, list]) => [name, list ?? []]))
    },
    utcOffsetMinutes: () => utcOffsetMinutes(),
    osUser() {
      try {
        return userInfo().username || null
      } catch {
        return null
      }
    },
    os() {
      machine ??= makerAndModel(process.platform, o.run)
      return { ...osNameAndVersion(), ...machine }
    },
    deviceId() {
      deviceId ??= readOrMakeDeviceId({ platform: process.platform, env: process.env, home: homedir(), log: o.log, ...o.device })
      return deviceId
    }
  }
}

let current: HmrcPlatform | null = null

/** Installs a platform (tests, or main at start with its logger); null puts back the default. */
export function setHmrcPlatform(next: HmrcPlatform | null): void {
  current = next
}

export function hmrcPlatform(): HmrcPlatform {
  current ??= electronHmrcPlatform()
  return current
}
