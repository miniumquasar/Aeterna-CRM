/**
 * The release domain: reading which processor a program or module is for (scripts/release/binary-arch.mjs),
 * which the release workflow uses to prove the installer carries the x64 app and database module. Moved out
 * of packaging.test.ts (P1.10e) to hold that file within the size P4.17 holds it at.
 */
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
// @ts-expect-error — a plain .mjs script
import { archsOf, describeBinary } from '../../../scripts/release/binary-arch.mjs'

const ROOT = resolve(__dirname, '../../..')

describe('reading which processor a program is for', () => {
  const pe = (machine: number): Buffer => {
    const b = Buffer.alloc(256)
    b.write('MZ', 0, 'latin1')
    b.writeUInt32LE(0x80, 0x3c)
    b.writeUInt32LE(0x00004550, 0x80)
    b.writeUInt16LE(machine, 0x84)
    return b
  }
  it('reads a Windows program or module', () => {
    expect(archsOf(pe(0x8664))).toEqual(['x64'])
    expect(archsOf(pe(0xaa64))).toEqual(['arm64'])
    expect(describeBinary(pe(0x8664))).toEqual({ format: 'pe', archs: ['x64'] })
  })
  it('reads a Mac program, and one holding both', () => {
    const thin = Buffer.alloc(32)
    thin.writeUInt32LE(0xfeedfacf, 0)
    thin.writeUInt32LE(0x0100000c, 4)
    expect(archsOf(thin)).toEqual(['arm64'])
    const fat = Buffer.alloc(64)
    fat.writeUInt32BE(0xcafebabe, 0)
    fat.writeUInt32BE(2, 4)
    fat.writeUInt32BE(0x01000007, 8)
    fat.writeUInt32BE(0x0100000c, 28)
    expect(archsOf(fat)).toEqual(['x64', 'arm64'])
  })
  it('reads a Linux module, so a Linux-hosted build can prove it did not pack the Linux one', () => {
    const elf = Buffer.alloc(64)
    elf.writeUInt32BE(0x7f454c46, 0)
    elf[5] = 1
    elf.writeUInt16LE(0x3e, 18)
    expect(describeBinary(elf)).toEqual({ format: 'elf', archs: ['x64'] })
    expect(describeBinary(readFileSync(join(ROOT, 'node_modules/better-sqlite3-multiple-ciphers/build/Release/better_sqlite3.node')))?.format).toBe(process.platform === 'win32' ? 'pe' : process.platform === 'darwin' ? 'macho' : 'elf')
  })
  it('says when a file is neither', () => {
    expect(archsOf(Buffer.from('not a program at all'))).toBeNull()
  })
})
