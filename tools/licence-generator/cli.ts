/**
 * AETERNA CRM licence tool — for the vendor only. It never ships inside the app.
 *
 *   npm run licence -- init         [--key-id 0]
 *   npm run licence -- issue        --firm "Firm Ltd" [--term 12m] [--starts YYYY-MM-DD] [--machine CODE] [--reference INV-1042]
 *   npm run licence -- renew        --serial 12 [--term 12m] [--starts YYYY-MM-DD] [--reference INV-1101]
 *   npm run licence -- replace      --serial 12 --firm "New Name Ltd" [--reference …]
 *   npm run licence -- revoke       --serial 12 --reason "refund"
 *   npm run licence -- clock-reset  --machine CODE [--serial 12] [--reference …]
 *   npm run licence -- show         --serial 12            (the key and the message again, for a firm that lost it)
 *   npm run licence -- verify       <KEY> [--machine CODE]
 *   npm run licence -- list         [--firm text]
 *   npm run licence -- trust-file   [--write src/main/licence/public-keys.ts]
 *   npm run licence -- public-key   [--key-id 0]
 *
 * Common options: --issued YYYY-MM-DD (default today), --key-id N (default: the newest
 * signing key), --home DIR (default ~/.aeterna-licensing, or LICENCE_HOME).
 *
 * The files live outside the repository so they can never be committed. The passphrase is
 * prompted for, or read from LICENCE_PASSPHRASE for scripted use. See docs/LICENSING.md.
 */
import { writeFileSync } from 'node:fs'
import { isIsoDate, todayIso } from '../../src/main/import/core/rules'
import { parseTerm } from './issue'
import {
  checkKey, checkKeyId, clockResetKey, createSigningKey, defaultHome, describe, ensureHome, existingLicence, findKey, firmName, issueLicence, keyIdOrNewest,
  listKeys, loadVault, longDate, machineCode, messageFor, readRecords, renewLicence, replaceLicence, serialLabel, showKey, trustFileText, withdrawKey
} from './operations'

type Opts = Record<string, string | true>

function parseArgs(argv: string[]): { cmd: string; positional: string[]; opt: Opts } {
  const [cmd = 'help', ...rest] = argv
  const opt: Opts = {}
  const positional: string[] = []
  for (let i = 0; i < rest.length; i += 1) {
    const a = rest[i]
    if (!a.startsWith('--')) {
      positional.push(a)
      continue
    }
    const next = rest[i + 1]
    if (next === undefined || next.startsWith('--')) opt[a.slice(2)] = true
    else {
      opt[a.slice(2)] = next
      i += 1
    }
  }
  return { cmd, positional, opt }
}

const str = (o: Opts, k: string): string | undefined => (typeof o[k] === 'string' ? (o[k] as string) : undefined)

const homeDir = (o: Opts): string => ensureHome(str(o, 'home') ?? defaultHome())

function keyIdOpt(o: Opts): number | undefined {
  const given = str(o, 'key-id')
  if (given === undefined) return undefined
  const id = Number(given)
  if (!Number.isInteger(id) || id < 0 || id > 15) throw new Error('--key-id must be 0–15')
  return id
}

function serialOpt(o: Opts): number {
  const serial = Number(str(o, 'serial'))
  if (!Number.isInteger(serial) || serial < 1) throw new Error('--serial is required: the licence number, as `list` shows it')
  return serial
}

async function askHidden(question: string): Promise<string> {
  const stdin = process.stdin
  if (!stdin.isTTY) throw new Error('No terminal to ask for the passphrase. Set LICENCE_PASSPHRASE.')
  process.stdout.write(question)
  stdin.setRawMode(true)
  stdin.resume()
  stdin.setEncoding('utf8')
  return new Promise((resolve) => {
    let value = ''
    const onData = (chunk: string): void => {
      for (const ch of chunk) {
        if (ch === '\r' || ch === '\n') {
          stdin.setRawMode(false)
          stdin.pause()
          stdin.off('data', onData)
          process.stdout.write('\n')
          resolve(value)
          return
        }
        if (ch === '\u0003') {
          process.stdout.write('\n')
          process.exit(130)
        }
        value = ch === '\u007f' || ch === '\b' ? value.slice(0, -1) : value + ch
      }
    }
    stdin.on('data', onData)
  })
}

async function passphrase(confirm: boolean): Promise<string> {
  if (process.env.LICENCE_PASSPHRASE) return process.env.LICENCE_PASSPHRASE
  const first = await askHidden(confirm ? 'New passphrase (12+ characters): ' : 'Passphrase: ')
  if (confirm && (await askHidden('Repeat passphrase: ')) !== first) throw new Error('The passphrases did not match')
  return first
}

function dateOpt(o: Opts, name: string): string | undefined {
  const v = str(o, name)
  if (v !== undefined && !isIsoDate(v)) throw new Error(`--${name} must be a date, YYYY-MM-DD`)
  return v
}

function firmOpt(o: Opts): string {
  const raw = str(o, 'firm') ?? str(o, 'customer') // --customer: the first version's name for it
  if (!raw || raw.trim().length < 2) throw new Error('--firm is required: the firm’s name exactly as it should show in the app')
  return firmName(raw)
}

// ── Commands ─────────────────────────────────────────────────────────────────

async function main(): Promise<void> {
  const { cmd, positional, opt } = parseArgs(process.argv.slice(2))
  if (cmd === 'help') {
    console.log('Commands: init | issue | renew | replace | revoke | clock-reset | show | verify | list | trust-file | public-key   (see docs/LICENSING.md)')
    return
  }
  const dir = homeDir(opt)
  const issuedOn = dateOpt(opt, 'issued') ?? todayIso()
  const reference = str(opt, 'reference') ?? null

  if (cmd === 'init') {
    const keyId = checkKeyIdOpt(opt)
    const created = createSigningKey(dir, keyId, await passphrase(true))
    console.log(`Signing key ${keyId} created: ${created.path}\n`)
    console.log('Next, put the public key into the app:')
    console.log('  npm run licence -- trust-file --write src/main/licence/public-keys.ts')
    console.log('then build the release from that.\n')
    console.log('Back up the key file and the passphrase, separately — two offline copies of each.')
    console.log('Without both you cannot issue keys this app accepts.')
    return
  }

  if (cmd === 'public-key') {
    const v = loadVault(dir, keyIdOrNewest(dir, keyIdOpt(opt)))
    console.log(`  ${v.keyId}: '${v.publicKey}',`)
    return
  }

  if (cmd === 'trust-file') {
    const trust = trustFileText(dir)
    const target = str(opt, 'write')
    if (!target) {
      process.stdout.write(trust.text)
      return
    }
    writeFileSync(target, trust.text)
    console.log(`Wrote ${target}: ${trust.signingKeys} signing key(s), ${trust.withdrawn} withdrawn key(s). Build and release the app from this.`)
    return
  }

  if (cmd === 'issue') {
    const firm = firmOpt(opt)
    const term = parseTerm(str(opt, 'term') ?? '12m')
    const last = opt['new-account'] === true ? null : existingLicence(dir, firm)
    if (last) {
      throw new Error(`${firm} already has licence ${serialLabel(last.keyId, last.serial)}. To add a year, use: renew --serial ${last.serial}` +
        ' — or add --new-account if this really is a different firm.')
    }
    const startsOn = dateOpt(opt, 'starts') ?? issuedOn
    const machine = machineCode(str(opt, 'machine'))
    const keyId = keyIdOrNewest(dir, keyIdOpt(opt))
    loadVault(dir, keyId) // a missing signing key is reported before the passphrase is asked for
    const r = issueLicence({ dir, passphrase: await passphrase(false) }, { firm, term, issuedOn, startsOn, machine, reference, keyId, newAccount: true })
    console.log(`\n${describe(r)}\n\n${messageFor(r)}`)
    return
  }

  if (cmd === 'renew') {
    const serial = serialOpt(opt)
    const keyId = keyIdOpt(opt)
    findKey(readRecords(dir), serial, keyId) // a wrong serial is reported before the passphrase is asked for
    const { record: r, endedOn } = renewLicence({ dir, passphrase: await passphrase(false) }, {
      serial, keyId, term: parseTerm(str(opt, 'term') ?? '12m'), issuedOn, startsOn: dateOpt(opt, 'starts'),
      machine: str(opt, 'machine') ? machineCode(str(opt, 'machine')) : undefined, reference
    })
    if (endedOn) {
      console.log(`Note: ${r.firm}'s licence ended on ${longDate(endedOn)}. Following the renewal rule, the new year starts the day after;` +
        ' add --starts YYYY-MM-DD to start it on another date.')
    }
    console.log(`\n${describe(r)}\n\n${messageFor(r)}`)
    return
  }

  if (cmd === 'replace') {
    const serial = serialOpt(opt)
    const keyId = keyIdOpt(opt)
    const from = findKey(readRecords(dir), serial, keyId)
    const firm = (str(opt, 'firm') ?? str(opt, 'customer')) !== undefined ? firmOpt(opt) : undefined
    if ((firm ?? from.firm) === from.firm && keyIdOrNewest(dir, keyId) === from.keyId) {
      throw new Error('Give the firm’s new name with --firm (or a new signing key with --key-id)')
    }
    const { record: r, replaced } = replaceLicence({ dir, passphrase: await passphrase(false) }, { serial, keyId, firm, issuedOn, reference })
    console.log(`\n${describe(r)}\nReplaces licence ${serialLabel(replaced.keyId, replaced.serial)} — same dates, no extra time.`)
    console.log('The old key is withdrawn in the register; run trust-file --write before the next release so it stops working.')
    console.log(`\n${messageFor(r)}`)
    return
  }

  if (cmd === 'revoke') {
    const reason = str(opt, 'reason')?.trim()
    if (!reason) throw new Error('--reason is required (refund, leaked, issued in error…); it goes in the register')
    const from = withdrawKey(dir, { serial: serialOpt(opt), keyId: keyIdOpt(opt), reason })
    console.log(`Withdrew ${describe(from)}.`)
    console.log('It stops working on the firm’s PCs once they install a release built after:')
    console.log('  npm run licence -- trust-file --write src/main/licence/public-keys.ts')
    return
  }

  if (cmd === 'clock-reset') {
    const machine = machineCode(str(opt, 'machine'))
    if (!machine) throw new Error('A clock reset key is for one computer: add --machine (from the firm’s Licence screen)')
    const serial = str(opt, 'serial') ? serialOpt(opt) : undefined
    const firm = serial === undefined && str(opt, 'firm') ? firmOpt(opt) : undefined
    const r = clockResetKey({ dir, passphrase: await passphrase(false) }, { machine, serial, keyId: keyIdOpt(opt), firm, issuedOn, reference })
    console.log(`\n${describe(r)}\n${r.key}`)
    return
  }

  if (cmd === 'show') {
    const { record: r, withdrawn } = showKey(dir, { serial: serialOpt(opt), keyId: keyIdOpt(opt) })
    console.log(`${describe(r)}${withdrawn ? `\nWITHDRAWN: ${withdrawn} — do not send this key again.` : ''}\n\n${messageFor(r)}`)
    return
  }

  if (cmd === 'verify') {
    const c = checkKey(dir, positional[0] ?? '', str(opt, 'machine'))
    if (!c.ok) {
      if (c.reason === 'legacy') throw new Error('That is an older-format key (format 1). The app no longer accepts it: issue a new key.')
      if (c.reason === 'incomplete') throw new Error('That is not a complete key')
      if (c.reason === 'no_signing_key') throw new Error(`No signing key ${c.keyId} here to verify against`)
      console.log('INVALID — this key was not issued with this signing key, or it has been altered.')
      process.exitCode = 2
      return
    }
    if (c.type === 'term') {
      console.log(`Valid licence ${serialLabel(c.keyId, c.serial)} for ${c.firm} · ${c.termLabel} · covers ${longDate(c.startsOn)} – ${longDate(c.validUntil)} · issued ${c.issuedOn}`)
    } else {
      console.log(`Valid clock reset ${serialLabel(c.keyId, c.serial)} · issued ${c.issuedOn}`)
    }
    console.log(c.machineCode ? `Locked to machine ${c.machineCode}` : 'Works on any computer')
    if (c.withdrawn) console.log(`WITHDRAWN in the register: ${c.withdrawn}`)
    if (c.machineMatches !== null) console.log(c.machineMatches ? 'Matches the machine code given.' : 'Does NOT match the machine code given.')
    return
  }

  if (cmd === 'list') {
    const filter = str(opt, 'firm')
    const { keys, lines } = listKeys(dir, filter)
    for (const k of keys) {
      if (k.kind === 'key') {
        const r = k.record
        console.log([
          serialLabel(r.keyId, r.serial).padEnd(9),
          r.type === 'term' ? `${r.startsOn} → ${r.validUntil}` : `clock reset ${r.issuedOn}  `,
          (r.machineCode ?? 'any computer').padEnd(16),
          r.firm,
          r.reference ?? '',
          k.withdrawn ? `[withdrawn: ${k.withdrawn}]` : ''
        ].join('  ').trimEnd())
      } else {
        const r = k.record
        console.log(`${serialLabel(r.keyId, r.serial).padEnd(9)}  issued ${r.issuedOn}  ${r.customer}  [older format: issue a new key]`)
      }
    }
    if (!keys.length) console.log(filter ? 'No keys for that firm.' : 'No keys issued yet.')
    console.log(`\n${lines} register line(s) · integrity verified`)
    return
  }

  throw new Error(`Unknown command "${cmd}"`)
}

function checkKeyIdOpt(o: Opts): number {
  const given = str(o, 'key-id')
  const keyId = given === undefined ? 0 : Number(given)
  if (!Number.isInteger(keyId) || keyId < 0 || keyId > 15) throw new Error('--key-id must be 0–15')
  return checkKeyId(keyId)
}

main().catch((err: unknown) => {
  console.error(`✖ ${(err as Error).message}`)
  process.exit(1)
})

