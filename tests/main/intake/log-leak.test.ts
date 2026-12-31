/**
 * Nothing personal of an enquiry, of a message nobody has placed or of its
 * sender reaches the audit log or the app's log (block 11C; docs/04_TRD.md
 * §9.20): the audit log can't be erased from, and they can. Through the real
 * registry an enquiry is written, worked, given files, lost, refused and
 * erased, and messages are held, opened, attached, dismissed and blocked;
 * each also fails, with the disk in the way. Everyone is made up.
 */
import { existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createMemoryLogger, nullLogger, setAppLogger } from '@main/app/logger'
import { dataPathsFor, setDataPaths } from '@main/app/paths'
import { grantReauth } from '@main/auth/reauth'
import { createSession } from '@main/auth/service'
import { setEnquiryKeeper } from '@main/files/enquiry-folders'
import { newLocationId, recordPracticeLocation, writeMarker, writePcPath } from '@main/files/location'
import { setFilesSwitches } from '@main/files/switch'
import { bindSession, clearSessionBindings } from '@main/ipc/context'
import { clearHandlers } from '@main/ipc/registry'
import { clearJobs } from '@main/jobs'
import { clearClientChangeListeners, clearClientDeleteChecks } from '@main/records/clients'
import { removeOpenedCopies, setDocumentsKey } from '@main/records/comms/documents'
import { setCommsPlatform } from '@main/records/comms/platform'
import { scopeKit, type ScopeKit } from '../../helpers/access'
import { TEST_DB_KEY, actorFor } from '../../helpers/db'
import { registerAllForTest } from '../../helpers/ipc'
import { fakePlatform } from '../comms/helpers'

/** Every word of theirs there is, each unlike anything the app says itself. */
const THEIRS = {
  name: 'Quillfeather Bakery', contact: 'Ottoline Quillfeather', email: 'ottoline@quillfeather.example', phone: '07700 900321', number: '09876543', detail: 'the marzipan supplier', wants: 'payroll for nineteen confectioners',
  said: 'worried about the liquorice invoice', subject: 'Nougat accounts', file: 'Praline ledger.pdf', other: 'Sherbet passport.jpg', why: 'chose the toffee people'
}
let scratch = ''
let place = ''
let appLog: ReturnType<typeof createMemoryLogger>

beforeEach(() => {
  setFilesSwitches({ clientFolders: true, enquiries: true })
  scratch = realpathSync.native(mkdtempSync(join(tmpdir(), 'aeterna-intake-leak-')))
  const [pcFolder, dataRoot] = [join(scratch, 'this-pc'), join(scratch, 'AppData', 'AETERNA CRM')]
  place = join(scratch, 'Client folders')
  for (const dir of [pcFolder, dataRoot, place]) mkdirSync(dir, { recursive: true })
  setDataPaths(dataPathsFor(dataRoot, undefined, { pcFolder }))
  setDocumentsKey(TEST_DB_KEY)
  appLog = createMemoryLogger()
  setAppLogger(appLog)
})
afterEach(() => {
  setAppLogger(nullLogger)
  setFilesSwitches(null)
  setEnquiryKeeper(null)
  clearHandlers()
  clearJobs()
  clearSessionBindings()
  clearClientChangeListeners()
  clearClientDeleteChecks()
  setCommsPlatform(null)
  removeOpenedCopies()
  setDocumentsKey(undefined)
  rmSync(scratch, { recursive: true, force: true })
})

/** A practice with its place connected, and somebody signed in who may do everything. */
async function kit(): Promise<ScopeKit> {
  registerAllForTest()
  const k = scopeKit()
  const id = newLocationId()
  recordPracticeLocation(k.db, id, null, k.now())
  await writeMarker(place, id)
  writePcPath(join(scratch, 'this-pc'), id, place, k.now())
  k.signInAs('partner')
  return k
}
function chooses(...names: string[]): void {
  const inbox = join(scratch, 'inbox')
  mkdirSync(inbox, { recursive: true })
  for (const name of names) writeFileSync(join(inbox, name), `made-up content of ${name}`)
  fakePlatform().chosen = names.map((name) => join(inbox, name))
}
/** Every line of both logs that has a word of theirs in it. */
function leaks(k: ScopeKit): string[] {
  const audit = k.db.prepare("SELECT action || ' ' || coalesce(summary, '') || ' ' || coalesce(before_json, '') || ' ' || coalesce(after_json, '') FROM audit_log").pluck().all() as string[]
  const words = Object.values(THEIRS).flatMap((words) => [words, words.replace(/\s/g, ''), encodeURIComponent(words)]).concat('Quillfeather', '447700900321').map((w) => w.toLowerCase())
  return [...audit, ...appLog.lines, ...k.ipc.log.lines].filter((line) => words.some((word) => line.toLowerCase().includes(word)))
}

describe('the audit log and the app’s log have nothing of', () => {
  it('an enquiry, from its first note until it is erased', async () => {
    const k = await kit()
    const values = { name: THEIRS.name, contactName: THEIRS.contact, email: THEIRS.email, phone: THEIRS.phone, companyNumber: THEIRS.number, source: 'referral' as const, sourceDetail: THEIRS.detail, wants: THEIRS.wants }
    const { id } = await k.ipc.ok('enquiries.save', { values })
    await k.ipc.ok('enquiries.save', { id, values: { name: `${THEIRS.name} Ltd`, phone: null, wants: `${THEIRS.wants}, soon` } })
    const entry = await k.ipc.ok('enquiries.logEntry', { enquiryId: id, values: { kind: 'call', direction: 'incoming', subject: THEIRS.subject, body: THEIRS.said } })
    await k.ipc.ok('enquiries.logEntry', { enquiryId: id, id: entry.id, values: { kind: 'note', body: `${THEIRS.said} again` } })
    chooses(THEIRS.file, THEIRS.other)
    expect((await k.ipc.ok('enquiryFiles.add', { enquiryId: id }))?.added).toHaveLength(2)
    await k.ipc.ok('enquiries.removeEntry', { id: entry.id })
    // A file that has gone is said on the screen, and in neither log.
    const [folder] = readdirSync(join(place, 'Enquiries'))
    const files = (await k.ipc.ok('enquiryFiles.list', { enquiryId: id })).files
    rmSync(join(place, 'Enquiries', folder, 'General', THEIRS.file))
    expect(await k.ipc.call('enquiryFiles.open', { id: files.find((f) => f.fileName === THEIRS.file)?.id ?? 0 })).toMatchObject({ ok: false })
    // Not made a client: no type, then a code that is taken, after its folder was moved and moved back.
    expect(await k.ipc.call('enquiries.convert', { id })).toMatchObject({ ok: false })
    expect(await k.ipc.call('enquiries.convert', { id, type: 'company', code: k.db.prepare('SELECT code FROM clients').pluck().get() as string })).toMatchObject({ ok: false })
    await k.ipc.ok('enquiries.setStatus', { id, status: 'lost', reason: 'price', note: THEIRS.why })
    const session = createSession(k.db, actorFor('partner').id, k.now())
    bindSession(k.ipc.senderId, session)
    grantReauth(session, k.now())
    await k.ipc.ok('enquiries.erase', { id })
    expect([existsSync(join(place, 'Enquiries', folder)), k.db.prepare('SELECT count(*) FROM enquiries').pluck().get()]).toEqual([false, 0])
    expect(leaks(k)).toEqual([])
  })

  it('a message nobody has placed, whatever becomes of it, or its sender', async () => {
    const k = await kit()
    const message = { channel: 'email' as const, senderName: THEIRS.contact, senderAddress: THEIRS.email, subject: THEIRS.subject, body: THEIRS.said }
    const add = async (over = {}): Promise<number> => {
      chooses(THEIRS.file, THEIRS.other)
      const files = ((await k.ipc.ok('messages.chooseFiles', undefined)) ?? []).map((file) => file.token)
      return (await k.ipc.ok('messages.add', { ...message, files, ...over })).id
    }
    const first = await add()
    await k.ipc.ok('messages.candidates', { id: first })
    const { files } = await k.ipc.ok('messages.get', { id: first })
    await k.ipc.ok('messages.openFile', { id: files[0].id })
    // Changed on the disk since: opening it, and attaching it to a client, are both refused.
    writeFileSync(join(scratch, 'AppData', 'AETERNA CRM', 'documents', '.held', String(files[1].id)), 'overwritten')
    expect(await k.ipc.call('messages.openFile', { id: files[1].id })).toMatchObject({ ok: false })
    expect(await k.ipc.call('messages.fileToClient', { id: first, clientId: k.clientId, files: files.map(({ id }) => ({ id, to: 'encrypted' as const, category: 'identity' as const })) })).toMatchObject({ ok: false })
    const { enquiryId } = await k.ipc.ok('messages.fileToEnquiry', { id: first, enquiryId: null, files: [{ id: files[0].id, to: 'folder' }, { id: files[1].id, to: 'folder' }] })
    await k.ipc.ok('enquiries.setStatus', { id: enquiryId, status: 'lost', reason: 'no_reply' })
    await k.ipc.ok('messages.dismiss', { id: await add() })
    await add()
    await k.ipc.ok('messages.block', { id: await add() })
    expect(await k.ipc.call('messages.add', { ...message, files: [] })).toMatchObject({ ok: false })
    const [{ id: sender }] = await k.ipc.ok('messages.senders', undefined)
    await k.ipc.ok('messages.forgetSender', { id: sender })
    expect(leaks(k)).toEqual([])
  })

  it('and says what was done, so that the test above has something to look through', async () => {
    const k = await kit()
    await k.ipc.ok('enquiries.save', { values: { name: THEIRS.name } })
    appLog.info(`Added ${THEIRS.contact}`)
    expect(leaks(k)).toHaveLength(1)
    expect(k.db.prepare("SELECT count(*) FROM audit_log WHERE action LIKE 'enquiries.%'").pluck().get()).toBe(1)
  })
})
