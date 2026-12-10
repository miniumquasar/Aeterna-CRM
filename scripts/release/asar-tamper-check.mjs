#!/usr/bin/env node
/**
 * Checks that a packaged AETERNA CRM refuses to start when its app archive has
 * been edited (the asar integrity fuse, switched on in electron-builder.yml).
 *
 *   npx electron-builder --dir                           (builds release/win-unpacked on Windows)
 *   node scripts/release/asar-tamper-check.mjs release/win-unpacked
 *   npm run release:tamper-check -- release/mac-arm64    (on a Mac: the folder holding the one .app, or the .app itself)
 *
 * With no folder given it looks where this system's build lands (defaultAppDir).
 *
 * Whether the app's own code ran is asked with the start-up probe
 * (src/main/app/startup-probe.ts): started with --aeterna-startup-probe=<token>,
 * the app writes one line holding the token and stops before start-up step 1.
 * It never reaches a data folder, so the check is safe on a PC that holds a
 * practice. AETERNA_DATA_DIR plays no part: a packaged copy ignores it.
 *
 * 1. The build must hold the probe. One that doesn't would start up in this
 *    PC's own data folder, so it is refused before it is started.
 * 2. The build is copied to a temporary folder. Both launches use that copy,
 *    so the edited byte is the only difference between them.
 * 3. Control: the copy, untouched, is started with the probe, its Chromium
 *    profile in a temporary folder, and must answer.
 * 4. One letter inside out/main/index.js in the copy's app.asar is changed (a
 *    harmless one, in the product's name), and the copy is started the same
 *    way. The app's code must never run: no answer comes, and Electron says
 *    why ("ASAR Integrity Violation", or "Integrity check failed for asar
 *    archive" when the archive's index is what changed).
 *
 * A copy that begins start-up instead of answering is stopped as soon as its
 * first start-up line is read ("step 1/9 …: started", which only the app's own
 * code prints, codeRan). That is a last resort, not a guarantee: the probe, and
 * the refusal of a build without one, are what keep the check away from a data
 * folder. An installed copy ignores AETERNA_DATA_DIR and keeps its log in its
 * own data folder, so its printed steps, not a log file, are what show it began.
 *
 * Windows and macOS only: Linux has no asar integrity check, so there the
 * edited copy answers and the result is reported as not applicable.
 */
import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join, relative, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

// Under Electron's own Node (as the tests run), fs treats .asar files as folders; read them as plain files.
process.noAsar = true

/**
 * @typedef {{ files?: Record<string, AsarNode>, offset?: string, size?: number, unpacked?: boolean }} AsarNode
 *   An entry of the archive's index: a folder's files, or a file's place and size.
 * @typedef {import('node:child_process').SpawnOptionsWithStdioTuple<import('node:child_process').StdioNull, import('node:child_process').StdioPipe, import('node:child_process').StdioPipe>} StartOptions
 * @typedef {(command: string, args: readonly string[], options: StartOptions) => import('node:child_process').ChildProcessByStdio<null, import('node:stream').Readable, import('node:stream').Readable>} Start
 *   How a copy is started: spawn, or a stand-in in the tests.
 * @typedef {{ answered: boolean, startedUp: boolean, ran: boolean, timedOut: boolean, code: number | null, signal: NodeJS.Signals | null, error: Error | null, integrityMessage: string | null, log: string }} Launch
 *   What one launch showed.
 * @typedef {{ result: 'pass' | 'fail' | 'not applicable' | 'unexpected', message: string, showLog?: boolean }} Verdict
 */

/**
 * Byte offset of a file inside an asar archive, and its size.
 * @param {Buffer} asar
 * @param {string} [filePath]
 * @returns {{ start: number, size: number }}
 */
export function locateInAsar(asar, filePath = 'out/main/index.js') {
  const headerSize = asar.readUInt32LE(4) // pickle: [4][header pickle size][payload size][string length][json]
  const jsonLength = asar.readUInt32LE(12)
  /** @type {AsarNode} */
  const header = JSON.parse(asar.subarray(16, 16 + jsonLength).toString('utf8'))
  /** @type {AsarNode | undefined} */
  let node = header
  for (const part of filePath.split('/')) {
    node = node.files?.[part]
    if (!node) throw new Error(`${filePath} is not in the archive`)
  }
  if (node.unpacked) throw new Error(`${filePath} is unpacked, not in the archive`)
  return { start: 8 + headerSize + Number(node.offset), size: Number(node.size) }
}

/**
 * The archive's index entry for a file (unpacked files included), or null.
 * @param {Buffer} asar
 * @param {string} filePath
 * @returns {AsarNode | null}
 */
export function asarEntry(asar, filePath) {
  const jsonLength = asar.readUInt32LE(12)
  /** @type {AsarNode} */
  const header = JSON.parse(asar.subarray(16, 16 + jsonLength).toString('utf8'))
  /** @type {AsarNode | undefined} */
  let node = header
  for (const part of filePath.split('/')) {
    node = node.files?.[part]
    if (!node) return null
  }
  return node
}

/** Changes "AETERNA CRM" to "AETERNB CRM" once inside out/main/index.js: same length, harmless to the code. @param {string} asarPath @returns {number} */
export function tamper(asarPath) {
  const asar = readFileSync(asarPath)
  const { start, size } = locateInAsar(asar)
  const at = asar.subarray(start, start + size).indexOf(Buffer.from('AETERNA CRM'))
  if (at < 0) throw new Error('Could not find the text to change in out/main/index.js')
  asar[start + at + 6] = 'B'.charCodeAt(0)
  writeFileSync(asarPath, asar)
  return start + at + 6
}

/** The switch a packaged copy answers before start-up step 1, and its answer. The same as in src/main/app/startup-probe.ts; a test holds them equal. */
export const PROBE_SWITCH = '--aeterna-startup-probe'
/** The line a probed app writes. @param {string} token */
export const probeLine = (token) => `aeterna-startup-probe: ${token}`

/** How a probed app ends: 0 when it answered, 2 when the switch's value was not a token. A refusal by Electron ends neither way. */
export const PROBE_EXIT_CODES = [0, 2]

/** A line the app writes when start-up begins (src/main/startup/steps.ts). A probed app stops before it. */
export const STARTED_UP = /\bstep \d+\/\d+ [^\n]*: started/

/** True when the output holds one of the app's own start-up step lines, which only its code prints. @param {string} output */
export function codeRan(output) {
  return STARTED_UP.test(output)
}

/** What Electron prints when it refuses an archive: a file doesn't match the archive's index, or the index doesn't match the one built into the app. */
export const INTEGRITY_MESSAGE = /ASAR Integrity Violation|Integrity check failed for asar archive/i

/** True when the archive's main bundle holds the code that answers the probe. @param {Buffer} asar */
export function holdsProbe(asar) {
  const { start, size } = locateInAsar(asar)
  return asar.subarray(start, start + size).includes(PROBE_SWITCH)
}

/**
 * Where a system's own build of the app lands, from the repository: electron-builder's folder for it.
 * On a Mac that is the Apple-silicon one (release/mac-arm64); no Intel app is built (P9.61).
 * @param {string} platform
 * @returns {string}
 */
export function defaultAppDir(platform) {
  return platform === 'win32' ? 'release/win-unpacked' : platform === 'darwin' ? 'release/mac-arm64' : 'release/linux-unpacked'
}

/**
 * The app's program and its archive in an unpacked build. On a Mac the path is the .app itself, or a folder
 * that holds exactly one: with more than one, which to check would be a guess, so it is refused.
 * @param {string} dir
 * @param {string} [platform] whose layout to look for: the system the check runs on, unless given
 * @returns {{ exe: string, asar: string }}
 */
export function findApp(dir, platform = process.platform) {
  if (platform === 'darwin') {
    let app = dir
    if (!basename(dir).endsWith('.app')) {
      const apps = readdirSync(dir)
        .filter((f) => f.endsWith('.app'))
        .sort()
      if (apps.length === 0) throw new Error(`No .app in ${dir}`)
      if (apps.length > 1) throw new Error(`More than one .app in ${dir} (${apps.join(', ')}). Give the path of the one to check`)
      app = join(dir, apps[0])
    }
    const macos = join(app, 'Contents', 'MacOS')
    return { exe: join(macos, readdirSync(macos)[0]), asar: join(app, 'Contents', 'Resources', 'app.asar') }
  }
  const asar = join(dir, 'resources', 'app.asar')
  const skip = /^(chrome-sandbox|chrome_crashpad_handler|uninstall.*)$/i
  const exe = readdirSync(dir).find((f) => {
    const p = join(dir, f)
    if (!statSync(p).isFile() || skip.test(f)) return false
    return platform === 'win32' ? f.toLowerCase().endsWith('.exe') : (statSync(p).mode & 0o111) !== 0 && !/\.(so|so\.\d+|bin|pak|dat|json)$/.test(f)
  })
  if (!exe) throw new Error(`No app executable in ${dir}`)
  return { exe: join(dir, exe), asar }
}

/**
 * Starts the app with the start-up probe and reports whether its own code ran:
 * `answered` when the probe's line came back, `startedUp` when the app began
 * start-up instead. It sets no data folder and waits for no file. Chromium's
 * own profile goes to a temporary folder, removed afterwards. `integrityMessage`
 * is Electron's refusal as it printed it, or null.
 * @param {string} exe
 * @param {{ seconds?: number, start?: Start }} [options]
 * @returns {Promise<Launch>}
 */
export function launch(exe, { seconds = 45, start = spawn } = {}) {
  return new Promise((done) => {
    const token = randomBytes(16).toString('hex')
    const answer = probeLine(token)
    const profile = mkdtempSync(join(tmpdir(), 'aeterna-tamper-profile-'))
    const args = [`${PROBE_SWITCH}=${token}`, `--user-data-dir=${profile}`, '--enable-logging=stderr', ...(process.platform === 'linux' ? ['--no-sandbox', '--disable-gpu'] : [])]
    const env = { ...process.env }
    delete env.ELECTRON_RUN_AS_NODE
    const streams = { stdout: '', stderr: '' }
    let log = ''
    let startedUp = false
    let timedOut = false
    let finished = false
    /** @type {NodeJS.Timeout | undefined} */
    let timer
    /** @type {NodeJS.Timeout | undefined} */
    let grace
    /** @type {(code: number | null, signal: NodeJS.Signals | null, error?: Error) => void} */
    const finish = (code, signal, error) => {
      if (finished) return
      finished = true
      clearTimeout(timer)
      clearTimeout(grace)
      try {
        rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
      } catch {
        // A file still held for a moment on Windows; the folder is in the temporary folder either way.
      }
      const answered = Object.values(streams).some((text) => text.split(/\r?\n/).includes(answer))
      done({ answered, startedUp, ran: answered || startedUp, timedOut, code, signal, error: error ?? null, integrityMessage: INTEGRITY_MESSAGE.exec(log)?.[0] ?? null, log })
    }
    /** @type {ReturnType<Start>} */
    let child
    try {
      child = start(exe, args, { env, stdio: ['ignore', 'pipe', 'pipe'] })
    } catch (err) {
      finish(null, null, /** @type {Error} */ (err)) // spawn throws only Errors
      return
    }
    const stop = () => child.kill('SIGKILL')
    /** @type {(name: 'stdout' | 'stderr') => (data: Buffer | string) => void} */
    const read = (name) => (data) => {
      streams[name] += data
      log += data
      // A copy that starts up instead of answering would go on to open a data folder: stop it at once.
      if (!startedUp && codeRan(streams[name])) {
        startedUp = true
        stop()
      }
    }
    child.stdout.on('data', read('stdout'))
    child.stderr.on('data', read('stderr'))
    timer = setTimeout(() => {
      timedOut = true
      stop()
    }, seconds * 1000)
    child.on('error', (err) => finish(null, null, err))
    // 'close' comes once the output has been read to its end. A helper process can hold the pipes open
    // a little longer than the app lives, so after 'exit' the wait for it is short.
    child.on('exit', (code, signal) => {
      grace = setTimeout(() => finish(code, signal), 2000)
    })
    child.on('close', (code, signal) => finish(code, signal))
  })
}

/** Why the untouched build's launch is no control, or null when it is one: the app answered, and did nothing else. @param {Launch} control */
export function controlProblem(control) {
  if (control.error) return `Control failed: the app could not be started (${control.error.message})`
  if (control.startedUp) return 'Control failed: the untouched app began start-up when it was probed. It was stopped at once'
  if (!control.answered) return 'Control failed: the untouched app did not answer the start-up probe, so the check would prove nothing'
  return null
}

/**
 * What an edited copy's launch means on this platform. On Windows and macOS it passes only when its
 * code did not run and it ended by itself, as a refused app does. A launch that proves nothing fails.
 * @param {string} platform
 * @param {Launch} edited
 * @returns {Verdict}
 */
export function editedVerdict(platform, edited) {
  if (edited.error) {
    return { result: 'fail', message: `FAIL: the edited copy could not be started (${edited.error.message}), so nothing was proved.` }
  }
  if (edited.startedUp) {
    return { result: 'fail', message: 'FAIL: the edited copy began start-up when it was probed. It was stopped at once.', showLog: true }
  }
  if (platform === 'linux') {
    return edited.answered
      ? { result: 'not applicable', message: 'NOT APPLICABLE: Linux has no asar integrity check, so the edited copy ran. Run this on Windows or macOS.' }
      : { result: 'unexpected', message: 'The edited copy did not run on Linux — unexpected; see the log above.', showLog: true }
  }
  if (edited.answered) {
    return { result: 'fail', message: 'FAIL: the edited app ran its code. Check that electron-builder.yml has enableEmbeddedAsarIntegrityValidation: true.', showLog: true }
  }
  if (edited.timedOut) {
    return { result: 'fail', message: 'FAIL: the edited copy neither answered nor ended by itself, so nothing was proved. It was stopped.', showLog: true }
  }
  if (edited.code !== null && PROBE_EXIT_CODES.includes(edited.code)) {
    return { result: 'fail', message: `FAIL: the edited copy ended as a probed app does (exit ${edited.code}), though no answer was read. Its code may have run, so nothing was proved.`, showLog: true }
  }
  if (edited.integrityMessage) return { result: 'pass', message: `PASS: the edited app refused to start ("${edited.integrityMessage}").` }
  return {
    result: 'pass',
    message: `PASS: the edited app did not run its code (exit ${edited.code ?? edited.signal}), though the same copy answered before the edit. Electron’s integrity message was not in its output, shown above.`,
    showLog: true
  }
}

/**
 * The whole check on one unpacked build. Returns the exit code: 0 for a pass (on Linux, for
 * "not applicable"), 1 when the edited copy ran or nothing was proved. Throws when the build has
 * no probe or the control fails.
 *
 * The build is found as the system the check runs on lays it out (findApp's default), whatever
 * `platform` is given: the copies are started here. `platform` only chooses how the edited copy's
 * result is read (editedVerdict).
 * @param {string} dir  the unpacked build; on a Mac, the .app or the folder holding it
 * @param {{ start?: Start, platform?: string, seconds?: number, say?: (text: string) => void }} [options]
 * @returns {Promise<number>}
 */
export async function check(dir, { start = spawn, platform = process.platform, seconds, say = console.log } = {}) {
  const built = findApp(dir)
  say(`App: ${built.exe}`)
  if (!holdsProbe(readFileSync(built.asar))) {
    throw new Error('This build has no start-up probe, so starting it would open this PC’s own data folder. It was not started. Build it again from this version (npm run dist:unpack), then run the check')
  }

  const work = mkdtempSync(join(tmpdir(), 'aeterna-tamper-'))
  try {
    const copy = join(work, basename(dir))
    cpSync(dir, copy, { recursive: true, verbatimSymlinks: true })
    const copied = findApp(copy)

    const control = await launch(copied.exe, { start, seconds })
    const problem = controlProblem(control)
    if (problem) {
      say(control.log.slice(-2000))
      throw new Error(problem)
    }
    say('Control: a copy of the untouched app runs its code. It answered the start-up probe and stopped before start-up began.')

    const offset = tamper(copied.asar)
    say(`Edited one byte of ${relative(copy, copied.asar)} at offset ${offset}.`)
    const edited = await launch(copied.exe, { start, seconds })
    const verdict = editedVerdict(platform, edited)
    if (verdict.showLog) say(edited.log.slice(-2000))
    say(verdict.message)
    return verdict.result === 'fail' ? 1 : 0
  } finally {
    try {
      rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
    } catch (err) {
      // The result stands: a file of the copy was still held. The copy is in the temporary folder.
      say(`The temporary copy could not be removed (${/** @type {Error} */ (err).message}): ${work}`)
    }
  }
}

async function main() {
  const dir = resolve(process.argv[2] ?? defaultAppDir(process.platform))
  if (!existsSync(dir)) throw new Error(`${dir} not found — run "npx electron-builder --dir" first`)
  process.exitCode = await check(dir)
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((err) => {
    console.error(`✖ ${err.message}`)
    process.exit(1)
  })
}
