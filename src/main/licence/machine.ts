/**
 * This PC's identity, for two things: the seal on the licence state (a copy
 * moved from another PC fails it) and the machine code a key can be locked
 * to. It is read from the operating system's own machine identifier:
 *
 *   Windows  HKLM\SOFTWARE\Microsoft\Cryptography\MachineGuid (through reg.exe)
 *   macOS    the IOPlatformUUID (through ioreg)
 *   Linux    /etc/machine-id (or /var/lib/dbus/machine-id)
 *
 * If that can't be read, a fallback from the computer's and user's names is
 * used, and marked as such, so the state isn't judged tampered with because
 * of a passing failure (see store.ts merge()).
 */
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { hostname, userInfo } from 'node:os'
import { MACHINE_BYTES } from './format'
import { runRegExe, type RegRunner } from './store'

export interface MachineIdentity {
  id: string
  /** 'os' when read from the operating system; 'fallback' when it couldn't be. */
  source: 'os' | 'fallback'
}

/** The 8 bytes of the machine code. */
export function machineCodeBytes(machineId: string): Uint8Array {
  return new Uint8Array(createHash('sha256').update('AETERNA-CRM/machine/v1\0').update(machineId).digest().subarray(0, MACHINE_BYTES))
}

export interface MachineIdSources {
  reg?: RegRunner
  /** Runs a program and returns what it printed (macOS `/usr/sbin/ioreg`, by its absolute path, as integrations/assistant/verify.ts runs `/usr/sbin/lsof`; P9.63a). */
  exec?: (file: string, args: string[]) => string
  readFile?: (path: string) => string
  names?: () => { host: string; user: string }
}

const defaultExec = (file: string, args: string[]): string => execFileSync(file, args, { encoding: 'utf8', timeout: 15_000, stdio: ['ignore', 'pipe', 'ignore'] })

function fromOs(platform: NodeJS.Platform, s: Required<MachineIdSources>): string | null {
  try {
    if (platform === 'win32') {
      const out = s.reg(['query', 'HKLM\\SOFTWARE\\Microsoft\\Cryptography', '/v', 'MachineGuid'])
      const m = /MachineGuid\s+REG_SZ\s+([0-9A-Fa-f-]{16,})/.exec(out)
      return m ? m[1].toLowerCase() : null
    }
    if (platform === 'darwin') {
      const m = /"IOPlatformUUID"\s*=\s*"([^"]+)"/.exec(s.exec('/usr/sbin/ioreg', ['-rd1', '-c', 'IOPlatformExpertDevice']))
      return m ? m[1].toLowerCase() : null
    }
    for (const path of ['/etc/machine-id', '/var/lib/dbus/machine-id']) {
      try {
        const id = s.readFile(path).trim()
        if (/^[0-9a-f]{16,}$/i.test(id)) return id.toLowerCase()
      } catch {
        // Try the next place.
      }
    }
    return null
  } catch {
    return null
  }
}

export function readMachineIdentity(platform: NodeJS.Platform = process.platform, sources: MachineIdSources = {}): MachineIdentity {
  const s: Required<MachineIdSources> = {
    reg: sources.reg ?? runRegExe,
    exec: sources.exec ?? defaultExec,
    readFile: sources.readFile ?? ((p) => readFileSync(p, 'utf8')),
    names: sources.names ?? (() => ({ host: hostname(), user: safeUser() }))
  }
  const id = fromOs(platform, s)
  if (id) return { id: `${platform}:${id}`, source: 'os' }
  const { host, user } = s.names()
  return { id: `${platform}:fallback:${host.toLowerCase()}:${user.toLowerCase()}`, source: 'fallback' }
}

function safeUser(): string {
  try {
    return userInfo().username
  } catch {
    return 'user'
  }
}
