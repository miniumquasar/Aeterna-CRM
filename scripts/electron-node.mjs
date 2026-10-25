#!/usr/bin/env node
/**
 * Runs a Node script with Electron's own Node (ELECTRON_RUN_AS_NODE), so the
 * native database module — built for Electron — loads in the tests exactly as
 * it does in the app.
 *
 *   node scripts/electron-node.mjs node_modules/vitest/vitest.mjs run
 */
import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import process from 'node:process'

const require = createRequire(import.meta.url)
/** The electron package's main export is the path to its binary. */
const electron = require('electron')

const child = spawn(electron, process.argv.slice(2), {
  stdio: 'inherit',
  env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }
})

for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => child.kill(signal))

child.on('exit', (code, signal) => {
  if (signal) process.kill(process.pid, signal)
  else process.exit(code ?? 1)
})
