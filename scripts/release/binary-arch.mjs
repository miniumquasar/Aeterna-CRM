#!/usr/bin/env node
/**
 * Which processor a built program or native module is for, read from its
 * header: a Windows .exe or .node (PE), a Mac program or .node (Mach-O,
 * including a file holding more than one), or a Linux .node (ELF).
 *
 *   node scripts/release/binary-arch.mjs <file> [expected …]
 *
 * Prints the architectures found. Given expected ones (x64, arm64), it fails
 * unless the file is for exactly those, so a release can't ship an installer
 * whose database module was built for another processor — or, from a build
 * made on Linux, one whose module is still the Linux build.
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

/** @type {Record<number, string>} */
const PE_MACHINES = { 0x014c: 'ia32', 0x8664: 'x64', 0xaa64: 'arm64', 0x01c4: 'arm' }
/** @type {Record<number, string>} */
const MACHO_CPUS = { 0x01000007: 'x64', 0x0100000c: 'arm64', 7: 'ia32', 12: 'arm' }
/** @type {Record<number, string>} */
const ELF_MACHINES = { 0x03: 'ia32', 0x3e: 'x64', 0xb7: 'arm64', 0x28: 'arm' }

/** The architecture of a Windows program or library, from its PE header; null if it isn't one. @param {Buffer} buf @returns {string | null} */
export function peArch(buf) {
  if (buf.length < 64 || buf.readUInt16LE(0) !== 0x5a4d) return null // "MZ"
  const pe = buf.readUInt32LE(0x3c)
  if (pe + 6 > buf.length || buf.readUInt32LE(pe) !== 0x00004550) return null // "PE\0\0"
  return PE_MACHINES[buf.readUInt16LE(pe + 4)] ?? `unknown (0x${buf.readUInt16LE(pe + 4).toString(16)})`
}

/** The architectures in a Mac program or library, from its Mach-O header(s); null if it isn't one. @param {Buffer} buf @returns {string[] | null} */
export function machoArchs(buf) {
  if (buf.length < 8) return null
  const magicBE = buf.readUInt32BE(0)
  if (magicBE === 0xcafebabe || magicBE === 0xcafebabf) {
    // A file holding several (big-endian header): count, then one entry per architecture.
    const n = buf.readUInt32BE(4)
    const size = magicBE === 0xcafebabf ? 32 : 20
    const archs = []
    for (let i = 0; i < n; i += 1) archs.push(MACHO_CPUS[buf.readUInt32BE(8 + i * size)] ?? 'unknown')
    return archs
  }
  const magicLE = buf.readUInt32LE(0)
  if (magicLE === 0xfeedfacf || magicLE === 0xfeedface) return [MACHO_CPUS[buf.readUInt32LE(4)] ?? 'unknown']
  return null
}

/** The architecture of a Linux program or library, from its ELF header; null if it isn't one. @param {Buffer} buf @returns {string | null} */
export function elfArch(buf) {
  if (buf.length < 20 || buf.readUInt32BE(0) !== 0x7f454c46) return null // "\x7fELF"
  const littleEndian = buf[5] === 1
  const machine = littleEndian ? buf.readUInt16LE(18) : buf.readUInt16BE(18)
  return ELF_MACHINES[machine] ?? `unknown (0x${machine.toString(16)})`
}

/**
 * The kind of file and its architectures: { format: 'pe' | 'macho' | 'elf', archs } or null.
 * @param {Buffer} buf
 * @returns {{ format: 'pe' | 'macho' | 'elf', archs: string[] } | null}
 */
export function describeBinary(buf) {
  const pe = peArch(buf)
  if (pe) return { format: 'pe', archs: [pe] }
  const macho = machoArchs(buf)
  if (macho) return { format: 'macho', archs: macho }
  const elf = elfArch(buf)
  if (elf) return { format: 'elf', archs: [elf] }
  return null
}

/** Only the architectures of describeBinary(buf), or null. @param {Buffer} buf */
export function archsOf(buf) {
  return describeBinary(buf)?.archs ?? null
}

function main() {
  const [file, ...expected] = process.argv.slice(2)
  if (!file) {
    console.error('Usage: node scripts/release/binary-arch.mjs <file> [expected …]')
    process.exit(2)
  }
  const found = describeBinary(readFileSync(file))
  if (!found) {
    console.error(`${file}: not a Windows, Mac or Linux program`)
    process.exit(1)
  }
  console.log(`${file}: ${found.format === 'pe' ? 'Windows' : found.format === 'macho' ? 'Mac' : 'Linux'} ${found.archs.join(', ')}`)
  if (expected.length && [...found.archs].sort().join(',') !== [...expected].sort().join(',')) {
    console.error(`Expected ${expected.join(', ')}`)
    process.exit(1)
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) main()
