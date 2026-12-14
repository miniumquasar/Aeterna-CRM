#!/usr/bin/env node
/**
 * Reads the Electron fuses from a packaged binary (the app's .exe, or the
 * Electron Framework inside a Mac app) and checks them against what
 * electron-builder.yml asks for, so a build can't ship with anti-tamper
 * switches left at Electron's defaults.
 *
 *   node scripts/release/fuses.mjs "release/win-unpacked/AETERNA CRM.exe"
 *
 * The fuses sit in the binary after a fixed sentinel, as a version byte, a
 * length byte and one byte per fuse (0x30 off, 0x31 on, 0x72 removed) — the
 * layout @electron/fuses writes (fuse schema version 1).
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

export const SENTINEL = 'dL7pKGdnNz796PbbjQWNKmHXBZaB9tsX'

/** Fuse names in schema version 1, in wire order. */
export const FUSE_NAMES = [
  'runAsNode',
  'enableCookieEncryption',
  'enableNodeOptionsEnvironmentVariable',
  'enableNodeCliInspectArguments',
  'enableEmbeddedAsarIntegrityValidation',
  'onlyLoadAppFromAsar',
  'loadBrowserProcessSpecificV8Snapshot',
  'grantFileProtocolExtraPrivileges'
]

/** What electron-builder.yml asks for (tests check the two agree). */
export const EXPECTED = {
  runAsNode: false,
  enableNodeOptionsEnvironmentVariable: false,
  enableNodeCliInspectArguments: false,
  enableCookieEncryption: false,
  enableEmbeddedAsarIntegrityValidation: true,
  onlyLoadAppFromAsar: true,
  // The renderer is served from aeterna://app/, never file:// (GAP-TRD-12),
  // so file:// pages keep no privileges beyond a browser's.
  grantFileProtocolExtraPrivileges: false
}

/**
 * The fuses in a binary, by name: true (on), false (off) or 'removed'; null when the sentinel isn't there.
 * @param {Buffer} buf
 * @returns {{ version: number | undefined, fuses: Record<string, boolean | string> } | null}
 */
export function readFuses(buf) {
  const at = buf.indexOf(Buffer.from(SENTINEL, 'ascii'))
  if (at < 0) return null
  const version = buf[at + SENTINEL.length]
  const length = buf[at + SENTINEL.length + 1]
  const wire = buf.subarray(at + SENTINEL.length + 2, at + SENTINEL.length + 2 + length)
  /** @type {Record<string, boolean | string>} */
  const fuses = {}
  for (let i = 0; i < wire.length; i += 1) {
    const name = FUSE_NAMES[i] ?? `fuse${i}`
    fuses[name] = wire[i] === 0x31 ? true : wire[i] === 0x30 ? false : wire[i] === 0x72 ? 'removed' : `0x${wire[i].toString(16)}`
  }
  return { version, fuses }
}

/**
 * The fuses that differ from EXPECTED, as "name: found, wanted" lines.
 * @param {Record<string, boolean | string>} fuses
 * @param {Record<string, boolean>} [expected]
 * @returns {string[]}
 */
export function fuseProblems(fuses, expected = EXPECTED) {
  return Object.entries(expected)
    .filter(([name, want]) => fuses[name] !== want)
    .map(([name, want]) => `${name}: ${String(fuses[name])}, wanted ${String(want)}`)
}

function main() {
  const file = process.argv[2]
  if (!file) {
    console.error('Usage: node scripts/release/fuses.mjs <binary>')
    process.exit(2)
  }
  const read = readFuses(readFileSync(file))
  if (!read) {
    console.error(`${file}: no Electron fuse sentinel found`)
    process.exit(1)
  }
  for (const [name, value] of Object.entries(read.fuses)) console.log(`${name}: ${String(value)}`)
  const problems = fuseProblems(read.fuses)
  if (problems.length) {
    console.error(`Fuses not as electron-builder.yml asks:\n  ${problems.join('\n  ')}`)
    process.exit(1)
  }
  console.log('Every fuse is as electron-builder.yml asks.')
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) main()
