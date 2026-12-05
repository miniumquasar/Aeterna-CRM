#!/usr/bin/env node
/**
 * npm run smoke: launches the BUILT app (out/) with Playwright and checks it
 * end to end (e2e/smoke.mjs). With no display (CI, a server) it runs under
 * xvfb-run. Build first: npx electron-vite build, or npm run build.
 *
 * npm run smoke -- --flows: the smoke test, then each flow in e2e/flows/*.mjs
 * in name order, each its own run of the app on its own new data folder
 * (e2e/launch.mjs). The flows run whether or not the smoke test passed, and
 * every one runs whatever the others did. A line for each flow, from its own
 * report, goes to test-results/flows/report.json. The exit code is the smoke
 * test's when it failed, and otherwise 1 when any flow failed. Anything else
 * after the -- (keep-open) goes to the smoke test as before.
 */
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
for (const file of ['out/main/index.js', 'out/preload/index.js', 'out/renderer/index.html']) {
  if (!existsSync(join(root, file))) {
    console.error(`The app isn’t built (${file} is missing). Run “npx electron-vite build” or “npm run build” first.`)
    process.exit(2)
  }
}

const given = process.argv.slice(2)
const withFlows = given.includes('--flows')
const smokeArgs = given.filter((a) => a !== '--flows')
const headless = process.platform === 'linux' && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY

/** Runs one e2e script (under xvfb-run when there is no display) and gives its exit code. @param {string} script @param {string[]} [scriptArgs] */
function run(script, scriptArgs = []) {
  const [command, args] = headless
    ? ['xvfb-run', ['--auto-servernum', '--server-args=-screen 0 1600x1000x24', process.execPath, script, ...scriptArgs]]
    : [process.execPath, [script, ...scriptArgs]]
  return new Promise((resolve) => {
    const child = spawn(command, args, { stdio: 'inherit', cwd: root, env: process.env })
    child.on('error', (err) => {
      console.error(headless ? `Couldn’t start xvfb-run (${err.message}). Install xvfb, or run with a display.` : err.message)
      process.exit(1)
    })
    child.on('exit', (code, signal) => resolve(signal ? 1 : (code ?? 1)))
  })
}

const smokeCode = await run(join(root, 'e2e', 'smoke.mjs'), smokeArgs)
if (!withFlows) process.exit(smokeCode)

const flowsDir = join(root, 'e2e', 'flows')
const results = join(root, 'test-results', 'flows')
const names = existsSync(flowsDir)
  ? readdirSync(flowsDir)
      .filter((f) => f.endsWith('.mjs'))
      .sort()
      .map((f) => f.slice(0, -'.mjs'.length))
  : []
rmSync(results, { recursive: true, force: true })
mkdirSync(results, { recursive: true })

const flows = []
for (const name of names) {
  const code = await run(join(flowsDir, `${name}.mjs`))
  // The flow's own report (runFlow, e2e/launch.mjs); a flow that ended without one failed before it could write it.
  let report
  try {
    report = JSON.parse(readFileSync(join(results, name, 'report.json'), 'utf8'))
  } catch {
    report = { flow: name, passed: false, problems: [`the flow ended with exit code ${code} and no report`] }
  }
  if (code !== 0 && report.passed) report = { ...report, passed: false, problems: [...(report.problems ?? []), `the flow ended with exit code ${code}`] }
  flows.push(report)
}
writeFileSync(join(results, 'report.json'), JSON.stringify({ smokePassed: smokeCode === 0, flows }, null, 2))

const failed = flows.filter((f) => !f.passed)
if (names.length === 0) console.log('flows: there are no flows in e2e/flows/ to run')
else if (failed.length) console.error(`flows: FAILED — ${failed.length} of ${flows.length} failed (${failed.map((f) => f.flow).join(', ')}); see test-results/flows/`)
else console.log(`flows: passed — ${flows.length} of ${flows.length} (${names.join(', ')}); the report is test-results/flows/report.json`)
process.exit(smokeCode !== 0 ? smokeCode : failed.length ? 1 : 0)
