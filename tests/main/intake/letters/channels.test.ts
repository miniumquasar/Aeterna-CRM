/** The channels of proposals and letters (block 11H; src/main/ipc/letters.ts). Everyone is made up. */
import { mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { lettersChannels, type LetterValues } from '@shared/contracts/letters'
import type { Channel } from '@shared/ipc/contract'
import { dataPathsFor, setDataPaths } from '@main/app/paths'
import { setBackupPlatform, type BackupPlatform } from '@main/backup/platform'
import { setEmailFiles } from '@main/email/files'
import { newLocationId, recordPracticeLocation, writeMarker, writePcPath } from '@main/files/location'
import * as sending from '@main/intake/letters/send'
import { LETTERS_OFF, setFilesSwitches } from '@main/files/switch'
import { clearSessionBindings } from '@main/ipc/context'
import { clearHandlers } from '@main/ipc/registry'
import { clearJobs } from '@main/jobs'
import { setLicenceService } from '@main/licence/runtime'
import { setCommsPlatform } from '@main/records/comms/platform'
import { proveClientScoping, scopeKit, type ScopeKit } from '../../../helpers/access'
import { registerAllForTest } from '../../../helpers/ipc'
import { fakePlatform } from '../../comms/helpers'
import { line } from './kit'

let scratch = ''
beforeEach(() => {
  setFilesSwitches({ clientFolders: true, enquiries: true, mailboxes: true, letters: true })
  scratch = realpathSync(mkdtempSync(join(tmpdir(), 'aeterna-letters-ipc-')))
  for (const dir of ['Client folders', 'Data', 'this-pc']) mkdirSync(join(scratch, dir))
  setDataPaths(dataPathsFor(join(scratch, 'Data'), undefined, { pcFolder: join(scratch, 'this-pc') }))
  setBackupPlatform({ renderPdf: async () => Buffer.from('%PDF made up') } as unknown as BackupPlatform)
  setCommsPlatform(fakePlatform())
})
afterEach(() => {
  setBackupPlatform(null)
  setCommsPlatform(null)
  setEmailFiles(null)
  clearJobs()
  rmSync(scratch, { recursive: true, force: true })
  setLicenceService(null)
  setFilesSwitches(null)
  clearHandlers()
  clearSessionBindings()
})

const VALUES: LetterValues = { title: 'Hello', body: '{services_and_fees}', lines: [line()], plusVat: false, validUntil: null, to: null }
/** A letter of the client's, as its record. */
const letter = (k: ScopeKit, state = 'draft'): number =>
  Number(k.db.prepare('INSERT INTO letters (kind, client_id, title, body, state, made_at) VALUES (?, ?, ?, ?, ?, ?)')
    .run('proposal', k.clientId, 'Hello', 'Nothing to pay.', state, state === 'draft' ? null : '2026-12-30T09:00:00.000Z').lastInsertRowid)

/** Chooses a place for the client folders, and connects this PC to it. */
async function placed(k: ScopeKit): Promise<void> {
  const id = newLocationId()
  recordPracticeLocation(k.db, id, null, k.now())
  await writeMarker(join(scratch, 'Client folders'), id)
  writePcPath(join(scratch, 'this-pc'), id, join(scratch, 'Client folders'), k.now())
}
/** A letter of the client's that was made, with its file. */
async function made(k: ScopeKit): Promise<number> {
  await placed(k)
  k.signInAs('partner')
  const { id } = await k.ipc.ok('letters.save', { kind: 'proposal', clientId: k.clientId, values: VALUES })
  await k.ipc.ok('letters.make', { id })
  return id
}

proveClientScoping({
  'letters.list': { arrange: (k) => (letter(k), {}), shows: (rows, k) => rows.some((r) => r.party.id === k.clientId) },
  'letters.get': { arrange: (k) => ({ id: letter(k) }), shows: 'refused' },
  'letters.start': { arrange: (k) => ({ kind: 'engagement' as const, clientId: k.clientId }), shows: 'refused' },
  'letters.preview': { arrange: (k) => ({ kind: 'proposal' as const, clientId: k.clientId, values: VALUES }), shows: 'refused' },
  'letters.save': { arrange: (k) => ({ kind: 'proposal' as const, clientId: k.clientId, values: VALUES }), shows: 'refused' },
  'letters.remove': { arrange: (k) => ({ id: letter(k) }), shows: 'refused' },
  'letters.make': { arrange: async (k) => (await placed(k), { id: letter(k) }), shows: 'refused' },
  'letters.email': { arrange: async (k) => ({ id: await made(k) }), shows: 'refused' },
  'letters.send': { arrange: async (k) => ({ id: await made(k), to: 'ann.lee@example.com', subject: 'Hello', body: 'Attached.' }), shows: 'refused' },
  'letters.move': { arrange: (k) => ({ id: letter(k, 'ready'), to: 'sent' as const }), shows: 'refused' }
})

describe('the letters’ channels', () => {
  it('answer that they are switched off, whatever is asked, without the switch or without client folders', async () => {
    for (const switches of [{ letters: true, clientFolders: false }, { clientFolders: true, letters: false }]) {
      setFilesSwitches(switches)
      registerAllForTest()
      const k = scopeKit()
      k.signInAs('partner')
      for (const channel of Object.keys(lettersChannels) as Channel[]) expect(await k.ipc.call(channel, { id: 1 } as never), channel).toMatchObject({ ok: false, error: { code: 'unavailable', message: LETTERS_OFF } })
      clearHandlers()
      clearSessionBindings()
    }
  })

  it('write, make and answer a letter, tell the screens, and keep its client', async () => {
    registerAllForTest()
    const k = scopeKit()
    await placed(k)
    k.signInAs('partner')
    const events = (): string[] => k.ipc.events.splice(0).map((e) => e.event)
    const kept = async (): Promise<boolean> => JSON.stringify(await k.ipc.ok('clients.deleteCheck', { id: k.clientId })).includes('1 proposal or letter')
    const { id } = await k.ipc.ok('letters.save', { kind: 'engagement', clientId: k.clientId, values: VALUES })
    expect([events(), await kept()]).toEqual([['letters.changed'], false])
    const made = await k.ipc.ok('letters.make', { id })
    expect([made.state, events()]).toEqual(['ready', ['letters.changed', 'files.changed']])
    expect(readdirSync(join(scratch, 'Client folders'), { recursive: true }).map(String).filter((f) => f.endsWith('.pdf'))).toHaveLength(1)
    expect((await k.ipc.ok('letters.email', { id })).how).toBe('dragged')
    expect(await k.ipc.ok('letters.send', { id, to: 'ann.lee@example.com', subject: 'Hello', body: 'Attached.' })).toMatchObject({ outcome: 'opened', letter: { state: 'ready' } })
    expect(events()).toEqual([])
    await k.ipc.ok('letters.move', { id, to: 'sent' })
    expect([events(), await kept()]).toEqual([['letters.changed', 'clientOnboarding.changed'], true])
    expect((await k.ipc.ok('letters.settings', undefined)).openDays).toBe(30)
    expect((await k.ipc.ok('letters.saveSettings', { openDays: 10 })).openDays).toBe(10)
    await k.ipc.ok('letters.remove', { id: (await k.ipc.ok('letters.save', { kind: 'proposal', clientId: k.clientId, values: VALUES })).id })
    expect(events()).toEqual(['letters.changed', 'letters.changed'])
  })

  it('tell the screens of one that was sent, and only then', async () => {
    registerAllForTest()
    const k = scopeKit()
    const id = await made(k)
    const email = { id, to: 'ann.lee@example.com', subject: 'Hello', body: 'Attached.' }
    const letter = await k.ipc.ok('letters.get', { id })
    k.ipc.events.length = 0
    const sent = vi.spyOn(sending, 'sendLetter')
    sent.mockResolvedValueOnce({ outcome: 'failed', error: 'Refused.', onClipboard: false, letter })
    await k.ipc.ok('letters.send', email)
    expect(k.ipc.events).toEqual([])
    sent.mockResolvedValueOnce({ outcome: 'sent', error: null, onClipboard: false, letter })
    await k.ipc.ok('letters.send', email)
    expect(k.ipc.events.map((e) => e.event)).toEqual(['letters.changed', 'clientOnboarding.changed'])
    sent.mockRestore()
  })

  it('open to the screens of enquiries for an enquiry’s', async () => {
    registerAllForTest()
    const k = scopeKit()
    await placed(k)
    k.signInAs('partner')
    const enquiry = await k.ipc.ok('enquiries.save', { values: { name: 'Harbour Test Ltd' } })
    const { id } = await k.ipc.ok('letters.save', { kind: 'proposal', enquiryId: enquiry.id, values: VALUES })
    k.ipc.events.length = 0
    await k.ipc.ok('letters.make', { id })
    await k.ipc.ok('letters.move', { id, to: 'sent' })
    expect(k.ipc.events.map((e) => [e.event, (e.payload as { enquiryId?: number }).enquiryId ?? (e.payload as { enquiries?: boolean }).enquiries])).toEqual([
      ['letters.changed', enquiry.id], ['files.changed', true], ['letters.changed', enquiry.id], ['enquiries.changed', enquiry.id]
    ])
  })
})
