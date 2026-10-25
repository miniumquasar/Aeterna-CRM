/**
 * Machine identity for node-locked keys.
 *
 * Uses the identifier the operating system itself keeps for the installation
 * (Windows MachineGuid, macOS IOPlatformUUID, Linux machine-id). Only a
 * salted 64-bit hash ever leaves this module, so the raw ID is never shown
 * or sent anywhere.
 */
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import os from 'node:os'

export interface MachineIdentity {
  id: string
  /** Where the id came from; 'fallback' ids can change with hardware. */
  source: string
}

export function readMachineId(): MachineIdentity {
  try {
    if (process.platform === 'win32') {
      const out = execFileSync('reg', ['query', 'HKLM\\SOFTWARE\\Microsoft\\Cryptography', '/v', 'MachineGuid', '/reg:64'],
        { encoding: 'utf8', windowsHide: true, timeout: 5000 })
      const m = /MachineGuid\s+REG_SZ\s+([0-9a-fA-F-]{36})/.exec(out)
      if (m) return { id: m[1].toLowerCase(), source: 'windows-machine-guid' }
    } else if (process.platform === 'darwin') {
      const out = execFileSync('ioreg', ['-rd1', '-c', 'IOPlatformExpertDevice'], { encoding: 'utf8', timeout: 5000 })
      const m = /"IOPlatformUUID"\s*=\s*"([0-9A-Fa-f-]{36})"/.exec(out)
      if (m) return { id: m[1].toLowerCase(), source: 'macos-platform-uuid' }
    } else {
      for (const path of ['/etc/machine-id', '/var/lib/dbus/machine-id']) {
        try {
          const v = readFileSync(path, 'utf8').trim().toLowerCase()
          if (/^[0-9a-f]{32}$/.test(v)) return { id: v, source: path }
        } catch {
          /* try the next location */
        }
      }
    }
  } catch {
    /* fall through to the hardware fallback */
  }
  const fallback = [os.hostname(), os.platform(), os.arch(), os.cpus()[0]?.model ?? '', String(os.totalmem())].join('|')
  return { id: fallback, source: 'fallback' }
}

/** 8-byte machine code bound into node-locked keys. */
export function machineCodeBytes(machineId: string): Uint8Array {
  return new Uint8Array(createHash('sha256').update('AETERNA-CRM/machine/v1\0').update(machineId).digest().subarray(0, 8))
}
