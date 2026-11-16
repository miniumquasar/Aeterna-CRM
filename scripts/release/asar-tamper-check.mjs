#!/usr/bin/env node
/**
 * Checks that a packaged AETERNA CRM refuses to start when its app archive has
 * been edited (the asar integrity fuse, switched on in electron-builder.yml).
 *
 *   npx electron-builder --dir                           (builds release/win-unpacked on Windows)
 *   node scripts/release/asar-tamper-check.mjs release/win-unpacked
 *
 * Whether the app's own code ran is asked with the start-up probe
 * (src/main/app/startup-probe.ts): started with --aeterna-startup-probe=<token>,
 * the app writes one line holding the token and stops before start-up step 1.
 * It never reaches a data folder, so the check is safe on a PC that holds a
 * practice. AETERNA_DATA_DIR plays no part: a packaged copy ignores it.
 *
 * 1. The build must hold the probe. One that doesn't would start up in this
 *    PC's own data folder, so it is refused before it is started.
 * 2. Control: the untouched build is started with the probe, its Chromium
 *    profile in a temporary folder, and must answer.
 * 3. A copy is made, one letter inside out/main/index.js in the copy's app.asar
 *    is changed (a harmless one, in the product's name), and the copy is
 *    started the same way. The app's code must never run: no answer comes, and
 *    Electron reports the failed integrity check.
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

/** Byte offset of a file inside an asar archive, and its size. */
export function locateInAsar(asar, filePath = 'out/main/index.js') {
  const headerSize = asar.readUInt32LE(4) // pickle: [4][header pickle size][payload size][string length][json]
  const jsonLength = asar.readUInt32LE(12)
  const header = JSON.parse(asar.subarray(16, 16 + jsonLength).toString('utf8'))
  let node = header
  for (const part of filePath.split('/')) {
    node = node.files?.[part]
    if (!node) throw new Error(`${filePath} is not in the archive`)
  }
  if (node.unpacked) throw new Error(`${filePath} is unpacked, not in the archive`)
  return { start: 8 + headerSize + Number(node.offset), size: node.size }
}

/** The archive's index entry for a file (unpacked files included), or null. */
export function asarEntry(asar, filePath) {
  const jsonLength = asar.readUInt32LE(12)
  const header = JSON.parse(asar.subarray(16, 16 + jsonLength).toString('utf8'))
  let node = header
  for (const part of filePath.split('/')) {
    node = node.files?.[part]
    if (!node) return null
  }
  return node
}

/** Changes "AETERNA CRM" to "AETERNB CRM" once inside out/main/index.js: same length, harmless to the code. */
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
export const probeLine = (token) => `aeterna-startup-probe: ${token}`

/** A line the app writes when start-up begins (src/main/startup/steps.ts). A probed app stops before it. */
export const STARTED_UP = /\bstep \d+\/\d+ [^\n]*: started/

/** True when the archive's main bundle holds the code that answers the probe. */
export function holdsProbe(asar) {
  const { start, size } = locateInAsar(asar)
  return asar.subarray(start, start + size).includes(PROBE_SWITCH)
}

function findApp(dir) {
  if (process.platform === 'darwin') {
    const app = readdirSync(dir).find((f) => f.endsWith('.app'))
    if (!app) throw new Error(`No .app in ${dir}`)
    const macos = join(dir, app, 'Contents', 'MacOS')
    return { exe: join(macos, readdirSync(macos)[0]), asar: join(dir, app, 'Contents', 'Resources', 'app.asar') }
  }
  const asar = join(dir, 'resources', 'app.asar')
  const skip = /^(chrome-sandbox|chrome_crashpad_handler|uninstall.*)$/i
  const exe = readdirSync(dir).find((f) => {
    const p = join(dir, f)
    if (!statSync(p).isFile() || skip.test(f)) return false
    return process.platform === 'win32' ? f.toLowerCase().endsWith('.exe') : (statSync(p).mode & 0o111) !== 0 && !/\.(so|so\.\d+|bin|pak|dat|json)$/.test(f)
  })
  if (!exe) throw new Error(`No app executable in ${dir}`)
  return { exe: join(dir, exe), asar }
}

/**
 * Starts the app with the start-up probe and reports whether its own code ran:
 * `answered` when the probe's line came back, `startedUp` when the app began
 * start-up instead. It sets no data folder and waits for no file. Chromium's
 * own profile goes to a temporary folder, removed afterwards.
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
    let timer = null
    let grace = null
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
      done({ answered, startedUp, ran: answered || startedUp, timedOut, code, signal, error: error ?? null, integrityMessage: /integrity check failed/i.test(log), log })
    }
    let child
    try {
      child = start(exe, args, { env, stdio: ['ignore', 'pipe', 'pipe'] })
    } catch (err) {
      finish(null, null, err)
      return
    }
    const stop = () => child.kill('SIGKILL')
    const read = (name) => (data) => {
      streams[name] += data
      log += data
      // A copy that starts up instead of answering would go on to open a data folder: stop it at once.
      if (!startedUp && STARTED_UP.test(streams[name])) {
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

/** Why the untouched build's launch is no control, or null when it is one: the app answered, and did nothing else. */
export function controlProblem(control) {
  if (control.error) return `Control failed: the app could not be started (${control.error.message})`
  if (control.startedUp) return 'Control failed: the untouched app began start-up when it was probed. It was stopped at once'
  if (!control.answered) return 'Control failed: the untouched app did not answer the start-up probe, so the check would prove nothing'
  return null
}

/**
 * What an edited copy's launch means on this platform. On Windows and macOS only a copy whose code
 * never ran passes, and one that could not be started at all proves nothing.
 */
export function editedVerdict(platform, edited) {
  if (edited.error) {
    return { result: 'fail', message: `FAIL: the edited copy could not be started (${edited.error.message}), so nothing was proved.` }
  }
  if (platform === 'linux') {
    return edited.ran
      ? { result: 'not applicable', message: 'NOT APPLICABLE: Linux has no asar integrity check, so the edited copy ran. Run this on Windows or macOS.' }
      : { result: 'unexpected', message: 'The edited copy did not run on Linux — unexpected; see the log above.', showLog: true }
  }
  if (edited.ran) {
    return { result: 'fail', message: 'FAIL: the edited app ran its code. Check that electron-builder.yml has enableEmbeddedAsarIntegrityValidation: true.', showLog: true }
  }
  if (edited.integrityMessage) return { result: 'pass', message: 'PASS: the edited app refused to start ("Integrity check failed for asar archive").' }
  const how = edited.timedOut ? 'it had to be stopped' : `exit ${edited.code ?? edited.signal}`
  return { result: 'pass', message: `PASS: the edited app refused to start (${how}); its code never ran.` }
}

async function main() {
  const dir = resolve(process.argv[2] ?? (process.platform === 'win32' ? 'release/win-unpacked' : process.platform === 'darwin' ? 'release/mac' : 'release/linux-unpacked'))
  if (!existsSync(dir)) throw new Error(`${dir} not found — run "npx electron-builder --dir" first`)
  const { exe, asar } = findApp(dir)
  console.log(`App: ${exe}`)
  if (!holdsProbe(readFileSync(asar))) {
    throw new Error('This build has no start-up probe, so starting it would open this PC’s own data folder. It was not started. Build it again from this version (npm run dist:unpack), then run the check')
  }

  const control = await launch(exe)
  const problem = controlProblem(control)
  if (problem) {
    console.log(control.log.slice(-2000))
    throw new Error(problem)
  }
  console.log('Control: the untouched app runs its code. It answered the start-up probe and stopped before start-up began.')

  const work = mkdtempSync(join(tmpdir(), 'aeterna-tamper-'))
  try {
    const copy = join(work, basename(dir))
    cpSync(dir, copy, { recursive: true, verbatimSymlinks: true })
    const copied = findApp(copy)
    const offset = tamper(copied.asar)
    console.log(`Edited one byte of ${relative(copy, copied.asar)} at offset ${offset}.`)
    const edited = await launch(copied.exe)
    const verdict = editedVerdict(process.platform, edited)
    if (verdict.showLog) console.log(edited.log.slice(-2000))
    console.log(verdict.message)
    if (verdict.result === 'fail') process.exitCode = 1
  } finally {
    rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((err) => {
    console.error(`✖ ${err.message}`)
    process.exit(1)
  })
}
