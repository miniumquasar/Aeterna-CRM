import { generateKeyPairSync } from 'node:crypto'
import { rawPublicKey, toBase64Url } from '../../src/main/licence/ed25519'
import type { KeyType } from '../../src/main/licence/format'
import { machineCodeBytes } from '../../src/main/licence/machine'
import { LicenceService } from '../../src/main/licence/service'
import type { MarkerSink } from '../../src/main/licence/store'
import { issueKey } from '../../tools/licence-generator/issue'

/** A throwaway vendor signing key — tests never touch a real one. */
export function vendor(keyId = 0) {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519')
  return {
    keyId,
    publicKey: toBase64Url(rawPublicKey(publicKey)),
    key: (o: {
      serial: number; issuedOn: string; startsOn?: string; months?: number; days?: number; machineId?: string; type?: KeyType; firm?: string
    }): string =>
      issueKey({
        privateKey, keyId, serial: o.serial, type: o.type ?? 'term',
        term: o.days ? { unit: 'days', amount: o.days } : { unit: 'months', amount: o.months ?? 12 },
        issuedOn: o.issuedOn, startsOn: o.startsOn, machine: o.machineId ? machineCodeBytes(o.machineId) : null,
        firm: o.firm ?? (o.type === 'clock_reset' ? '' : 'Made Up Accountants Ltd')
      })
  }
}

export function memorySink(name: string): MarkerSink & { text: string | null } {
  const sink = {
    name,
    text: null as string | null,
    read: (): string | null => sink.text,
    write: (t: string): void => {
      sink.text = t
    }
  }
  return sink
}

export function clock(start: string) {
  let t = new Date(`${start}T10:00:00`)
  return {
    now: (): Date => new Date(t),
    set: (iso: string): void => {
      t = new Date(`${iso}T10:00:00`)
    },
    days: (n: number): void => {
      t = new Date(t.getTime() + n * 86_400_000)
    }
  }
}

export function makeService(o: {
  sinks: MarkerSink[]
  trusted: Record<number, string>
  clock: ReturnType<typeof clock>
  machineId?: string
  revoked?: Set<string>
}): LicenceService {
  return new LicenceService({
    sinks: o.sinks, trustedKeys: o.trusted, now: o.clock.now, machineId: o.machineId ?? 'machine-A',
    revoked: o.revoked, log: () => undefined
  })
}

/** The LicenceError code a call throws, or 'ok'. */
export function codeOf(fn: () => unknown): string {
  try {
    fn()
    return 'ok'
  } catch (err) {
    return (err as { code?: string }).code ?? (err as Error).message
  }
}
