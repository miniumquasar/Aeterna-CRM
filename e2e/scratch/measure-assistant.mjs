// Measurement only (P4.25c): how long Settings → Assistant's two calls take after sign-in, with and
// without the first background jobs in the way, and what the machine itself charges for the two things
// those calls do when Ollama isn't running (PowerShell's Get-NetTCPConnection, and a request to a port
// nothing listens on). Usage: node measure-assistant.mjs <repository> [seconds]
import { execFile } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync } from 'node:fs'
import { request } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { performance } from 'node:perf_hooks'
import { pathToFileURL } from 'node:url'

const repo = process.argv[2]
const seconds = Number(process.argv[3] ?? 150)
const { launchApp, firstRun, watchedWindow, PRACTICE } = await import(pathToFileURL(join(repo, 'e2e', 'launch.mjs')).href)

const psPath = () => {
  const root = process.env.SystemRoot ?? process.env.SYSTEMROOT ?? process.env.windir
  return root ? join(root, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe') : 'powershell.exe'
}
/** The app's own listener check, timed, with a long limit so its true cost shows. */
const probePs = () =>
  new Promise((resolve) => {
    const t = performance.now()
    const [file, args] =
      process.platform === 'win32'
        ? [psPath(), ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', 'Get-NetTCPConnection -LocalAddress 127.0.0.1 -LocalPort 11434 -State Listen -ErrorAction Stop | ForEach-Object { $_.OwningProcess }']]
        : ['lsof', ['-nP', '-iTCP@127.0.0.1:11434', '-sTCP:LISTEN', '-Fp']]
    execFile(file, args, { timeout: 30_000, windowsHide: true }, (err) => resolve({ ms: Math.round(performance.now() - t), how: err ? (err.killed ? 'killed' : `exit ${err.code}`) : 'ok' }))
  })
/** GET http://127.0.0.1:11434/api/version, timed, with a long limit. */
const probeHttp = () =>
  new Promise((resolve) => {
    const t = performance.now()
    const done = (/** @type {string} */ how) => resolve({ ms: Math.round(performance.now() - t), how })
    const req = request({ hostname: '127.0.0.1', port: 11434, path: '/api/version', method: 'GET', timeout: 10_000 }, (res) => {
      res.resume()
      res.on('end', () => done(`status ${res.statusCode}`))
    })
    req.on('timeout', () => req.destroy(new Error('timeout')))
    req.on('error', (/** @type {NodeJS.ErrnoException} */ e) => done(e.code ?? e.message))
    req.end()
  })

console.log(`platform ${process.platform}, ${(await import('node:os')).cpus().length} processors`)
for (let i = 0; i < 5; i++) {
  const a = await probePs()
  const b = await probeHttp()
  console.log(`before the app: listener check ${a.ms} ms (${a.how}); /api/version ${b.ms} ms (${b.how})`)
}

const dataDir = mkdtempSync(join(tmpdir(), 'measure-assistant-'))
const app = await launchApp(dataDir)
/** @type {string[]} */
const problems = []
const page = await watchedWindow(app, problems)
await firstRun(page, PRACTICE)
const t0 = performance.now()
console.log(`signed in at ${new Date().toISOString()} (t = 0); data folder ${dataDir}`)

// Main's responsiveness: a ping every 200 ms from the window, the worst in each window of time kept.
await page.evaluate(() => {
  const w = /** @type {any} */ (window)
  w.__pings = []
  const tick = async () => {
    const s = performance.now()
    await w.aeterna.invoke('system.ping', undefined)
    w.__pings.push(Math.round(performance.now() - s))
    setTimeout(tick, 200)
  }
  void tick()
})

// The section as the smoke test meets it, once, at the start.
{
  const s = performance.now()
  await page.evaluate(() => {
    window.location.hash = '#/settings?section=assistant'
  })
  await page.locator('main h2', { hasText: 'Assistant' }).first().waitFor()
  await page.waitForFunction(() => !document.querySelector('main [role="status"]'), undefined, { timeout: 60_000 })
  console.log(`Settings → Assistant settled ${Math.round(performance.now() - s)} ms after it was opened, at t = ${((s - t0) / 1000).toFixed(1)} s`)
}

console.log('t (s) | ping worst (ms) | assistant.status (ms) | assistant.settings (ms) | listener check (ms) | /api/version (ms)')
let i = 0
while (performance.now() - t0 < seconds * 1000) {
  const start = performance.now()
  const outside = i % 2 === 0 ? Promise.all([probePs(), probeHttp()]) : Promise.resolve(null)
  const inside = await page.evaluate(async () => {
    const w = /** @type {any} */ (window)
    const time = async (/** @type {string} */ c) => {
      const s = performance.now()
      const r = await w.aeterna.invoke(c, undefined)
      return `${Math.round(performance.now() - s)}${r.ok ? '' : ' (failed)'}`
    }
    const [status, settings] = await Promise.all([time('assistant.status'), time('assistant.settings')])
    const pings = w.__pings.splice(0)
    return { status, settings, ping: pings.length ? Math.max(...pings) : null }
  })
  const out = await outside
  console.log(`${((start - t0) / 1000).toFixed(1)} | ${inside.ping} | ${inside.status} | ${inside.settings} | ${out ? `${out[0].ms} (${out[0].how})` : ''} | ${out ? `${out[1].ms} (${out[1].how})` : ''}`)
  i++
  const wait = 3000 - (performance.now() - start)
  if (wait > 0) await new Promise((r) => setTimeout(r, wait))
}

const log = join(dataDir, 'logs', 'app.log')
if (existsSync(log)) {
  console.log('--- app.log: the background jobs and the backups')
  for (const line of readFileSync(log, 'utf8').split(/\r?\n/)) if (/job|backup|deadline|Background/i.test(line)) console.log(line.slice(0, 300))
}
if (problems.length) console.log(`problems: ${problems.join('; ')}`)
await app.close()
