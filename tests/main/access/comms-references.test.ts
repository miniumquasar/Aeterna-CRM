/**
 * Client scoping for the comms and references channels (GAP-SC-09, P1.46):
 * every client-scoped comms.*, email.*, whatsapp.*, templates.*,
 * documents.*, practice.*, references.* and vault.* channel, called as a
 * member of staff the client isn't assigned to, as the one it is, as a
 * manager and as a partner (proveClientScoping(), tests/helpers/access.ts).
 * What a call needs is arranged on the client through the channels, signed
 * in as a partner; an item in the conversation is logged by Sam Staff, since
 * only its author, a manager or a partner may change or remove it. The file
 * dialog, Explorer, the mail app and WhatsApp are stand-ins, each call's
 * documents go to a fresh data folder, and the vault's key is derived
 * cheaply. Reveals are proved for a posted authorisation code and a stored
 * secret, and again for a client's government sign-in shown with the
 * client present. Stored logins and the client's permission are for
 * managers and partners only, so staff, assigned or not, are refused them.
 * The follow-up check reminds whoever looks after the client, not an author
 * it has moved from (P1.46a). A Mac's drag out of the window
 * (documents.startDrag, P9.73d) runs with mac-documents.ts's seam set to a
 * Mac and a stand-in for Electron; so do a Mac's paste into a client's
 * documents (documents.pasteFromClipboard, with a stand-in clipboard
 * holding a made-up file) and Open to edit (documents.openToEdit, its copy
 * opened in the stand-in for the file's own app), P9.73e, and the copies
 * opened to edit, listed, filed back once saved, or thrown away
 * (documents.editedCopies, documents.fileEditedCopy and
 * documents.discardEditedCopy, P9.73f). Filing a scan from a Mac's scan
 * inbox (scanInbox.file, P9.73g) runs with scan-inbox.ts's seam set to a
 * Mac whose home holds no synced folder, the inbox being a folder beside the
 * call's data folder, chosen by the partner. Made-up data only.
 */
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterAll, afterEach, describe, expect, it } from 'vitest'
import { CHANNELS, type Channel, type Req, type Res } from '@shared/ipc/contract'
import { dataPathsFor, setDataPaths } from '@main/app/paths'
import { createSession } from '@main/auth/service'
import { grantReauth } from '@main/auth/reauth'
import { bindSession, clearSessionBindings } from '@main/ipc/context'
import { clearHandlers } from '@main/ipc/registry'
import { clearJobs } from '@main/jobs'
import { followUpNotices } from '@main/records/comms/communications'
import { NOT_ON_THIS_COMPUTER, forgetEditedCopies, setMacDocumentsShell, type MacDocumentsShell } from '@main/records/comms/mac-documents'
import { setCommsPlatform } from '@main/records/comms/platform'
import { setInboxFolder, setScanInboxSeam } from '@main/records/comms/scan-inbox'
import { resetVault, setVaultKdf } from '@main/references/vault'
import { OUTSIDER, checkClientScoping, proveClientScoping, scopeKit, type Caller, type ScopeKit } from '../../helpers/access'
import { actorFor } from '../../helpers/db'
import { registerAllForTest } from '../../helpers/ipc'
import { fakePlatform, type FakePlatform } from '../comms/helpers'

/** Cheap scrypt for the vault's key while this file runs. */
setVaultKdf({ N: 2 ** 12, r: 8, p: 1 })

/** Each call's data folder and the files it stores, removed at the end. */
const scratch = mkdtempSync(join(tmpdir(), 'aeterna-access-'))
let desks = 0

afterEach(() => {
  clearHandlers()
  clearJobs()
  clearSessionBindings()
  setCommsPlatform(null)
  forgetEditedCopies({ remove: true })
  setMacDocumentsShell(null)
  setScanInboxSeam(null)
  resetVault()
})

afterAll(() => {
  setVaultKdf(null)
  rmSync(scratch, { recursive: true, force: true })
})

/** Each caller signs in having just entered the password again, as showing a posted code asks. */
function withPasswordEntered(k: ScopeKit): void {
  k.signInAs = (who) => {
    const sessionId = createSession(k.db, who === 'outsider' ? OUTSIDER.id : actorFor(who).id, k.now())
    bindSession(k.ipc.senderId, sessionId)
    grantReauth(sessionId, k.now())
  }
}

/** Arranges a record through a channel, signed in as a partner unless someone else is named. */
async function seed<C extends Channel>(k: ScopeKit, channel: C, req: Req<C>, who: Caller = 'partner'): Promise<Res<C>> {
  k.signInAs(who)
  return k.ipc.ok(channel, req)
}

const codeOf = (k: ScopeKit): string => (k.db.prepare('SELECT code FROM clients WHERE id = ?').get(k.clientId) as { code: string }).code
const count = (k: ScopeKit, table: 'communications' | 'documents'): number => (k.db.prepare(`SELECT count(*) AS n FROM ${table} WHERE client_id = ?`).get(k.clientId) as { n: number }).n

interface Desk {
  platform: FakePlatform
  /** The data folder's documents folder. */
  documents: string
  /** A made-up file outside the data folder, ready to store. */
  file(name: string): string
}

/** A fresh data folder for the call, and stand-ins for the file dialog, Explorer, the mail app and WhatsApp. */
function desk(): Desk {
  const root = join(scratch, `desk-${++desks}`)
  const paths = dataPathsFor(join(root, 'data'))
  mkdirSync(paths.documents, { recursive: true })
  mkdirSync(join(root, 'inbox'))
  setDataPaths(paths)
  return {
    platform: fakePlatform(),
    documents: paths.documents,
    file(name) {
      const path = join(root, 'inbox', name)
      writeFileSync(path, 'Made-up contents')
      return path
    }
  }
}

/** A call with the client, logged by Sam Staff, with a follow-up due next week. */
const item = async (k: ScopeKit): Promise<number> =>
  (await seed(k, 'comms.log', { clientId: k.clientId, channel: 'call', body: 'Made-up: talked through the year-end timetable', withWhom: 'Ann Alder', followUpOn: '2026-11-09' }, 'staff')).id

/** The client's year-end accounts, chosen in the file dialog's stand-in and stored as a PDF in a fresh data folder. */
async function stored(k: ScopeKit, d: Desk = desk()): Promise<number> {
  d.platform.chosen = [d.file('Made-up accounts 2026.pdf')]
  const { added } = await seed(k, 'documents.add', { clientId: k.clientId, category: 'accounts' })
  if (added.length !== 1) throw new Error('The document wasn’t stored.')
  return added[0].id
}

/** A Mac's Electron for a drag out of the window (P9.73d): an icon for any file, and a window that takes the drag. */
const macDrag: MacDocumentsShell = {
  fileIcon: async () => ({ isEmpty: () => false, toDataURL: () => 'data:image/png;base64,' }),
  sender: async () => ({ startDrag: () => undefined })
}

/** A made-up file copied in Finder, on the stand-in clipboard of a Mac's paste (P9.73e); `reads` counts each look at it. */
function clipboardWith(d: Desk, name: string): { reads: number } {
  const copied = d.file(name)
  const seen = { reads: 0 }
  d.platform.readClipboardItem = async () => {
    seen.reads += 1
    return { kind: 'file', path: copied }
  }
  return seen
}

/**
 * A stored document opened to edit on a Mac by the partner (P9.73f), in a
 * fresh data folder; with `saved`, its copy is then saved in its app, so it
 * can be filed back. Run with mac-documents.ts's seam set to a Mac.
 */
async function openedToEdit(k: ScopeKit, saved = false, d: Desk = desk()): Promise<number> {
  const id = await stored(k, d)
  await seed(k, 'documents.openToEdit', { id })
  if (saved) writeFileSync(d.platform.openedPaths[d.platform.openedPaths.length - 1], 'Made-up contents, signed and saved')
  return id
}

/** scan-inbox.ts's seam for a made-up Mac whose home, `home`, holds no folder a sync program keeps (P9.73g). */
const macInbox = (home: string) =>
  ({ platform: 'darwin', user: 'made-up-mac-user', probe: { platform: 'darwin', home, env: {}, realPath: () => null, readText: () => null, registryRoots: () => [] } }) as const

/** The made-up scan waiting in a Mac's scan inbox (P9.73g). */
const SCAN = 'Made-up scan 0412.pdf'

/**
 * A Mac's scan inbox (P9.73g): the desk's folder, beside the call's data
 * folder, chosen by the partner, with a made-up scan waiting in it. Sets
 * scan-inbox.ts's seam to a Mac; returns the scan's path.
 */
function scanWaiting(k: ScopeKit, d: Desk): string {
  const scan = d.file(SCAN)
  setScanInboxSeam(macInbox(join(dirname(scan), '..', 'home')))
  setInboxFolder(k.db, actorFor('partner'), dirname(scan), k.now())
  return scan
}

/** An EORI number in the client's further references. */
const identifier = async (k: ScopeKit): Promise<number> => (await seed(k, 'references.saveIdentifier', { values: { clientId: k.clientId, kind: 'eori_gb', value: 'GB123456782000' } })).identifier.id

/** A Corporation Tax authorisation, requested with an online code. */
const authorisation = async (k: ScopeKit): Promise<number> =>
  (await seed(k, 'references.saveAuthorisation', { values: { clientId: k.clientId, service: 'corporation_tax', method: 'online_code', status: 'requested' } })).authorisation.id

const PASSPHRASE = 'made-up scoping passphrase'

/** The vault set up by the partner, and so left unlocked, for codes and secrets to be sealed and opened. */
const vault = (k: ScopeKit) => seed(k, 'vault.setUp', { passphrase: PASSPHRASE, confirm: PASSPHRASE })

/** An authorisation whose posted code is held sealed in the vault. */
async function postedCode(k: ScopeKit): Promise<number> {
  await vault(k)
  const id = await authorisation(k)
  await seed(k, 'references.setAuthorisationCode', { id, code: 'MADE 12UP' })
  return id
}

/** The client's login to a made-up bookkeeping site; with `secret`, its password is sealed in the vault. */
async function login(k: ScopeKit, secret = false) {
  if (secret) await vault(k)
  return seed(k, 'vault.saveLogin', {
    values: { owner: 'client', clientId: k.clientId, platform: 'Made-up Bookkeeping', loginId: 'office@alder-scoping.example', secrets: secret ? [{ field: 'password', value: 'made-up-bookkeeping-secret' }] : [] }
  })
}

/** The client's written permission to hold their government sign-in. */
const consent = (k: ScopeKit) => seed(k, 'vault.recordConsent', { clientId: k.clientId, givenOn: '2026-10-20', method: 'signed_agreement' })

proveClientScoping({
  // ── The conversation ──
  'comms.conversations': {
    arrange: async (k) => {
      await item(k)
      return {}
    },
    shows: (list, k) => list.rows.some((r) => r.client.id === k.clientId)
  },
  'comms.timeline': {
    arrange: async (k) => {
      await item(k)
      return { clientId: k.clientId }
    },
    shows: 'refused'
  },
  'comms.get': { arrange: async (k) => ({ id: await item(k) }), shows: 'refused' },
  // The outsider's own client has no conversation.
  'comms.summary': {
    arrange: async (k) => {
      await item(k)
    },
    shows: (summary) => summary.recent > 0 && summary.followUps.open > 0
  },
  'comms.log': { arrange: (k) => ({ clientId: k.clientId, channel: 'note', body: 'Made-up: the director is away until December' }), shows: 'refused' },
  // Sam logged the call, so the outsider isn't its author either; an item the outsider logged himself, below, shows the client is what turns him away.
  'comms.update':{ arrange: async (k) => ({ id: await item(k), values: { body: 'Made-up: talked through the year-end timetable and the VAT return' } }), shows: 'refused' },
  'comms.setFollowUp': { arrange: async (k) => ({ id: await item(k), followUpOn: '2026-11-16' }), shows: 'refused' },
  'comms.completeFollowUp': { arrange: async (k) => ({ id: await item(k), done: true }), shows: 'refused' },
  // The author, a manager or a partner (the outsider's own item: 'a member of staff turned away', below).
  'comms.delete': { arrange: async (k) => ({ id: await item(k) }), shows: 'refused' },

  // ── Email and WhatsApp, through the mail app and WhatsApp's stand-ins ──
  'email.send': {
    arrange: (k) => {
      desk()
      return { clientId: k.clientId, to: 'office@alder-scoping.example', subject: 'Made-up: your year-end accounts', body: 'Made-up: please send the bank statements.' }
    },
    shows: 'refused'
  },
  'whatsapp.open': {
    arrange: (k) => {
      desk()
      return { clientId: k.clientId, phone: '07700 900123', message: 'Made-up: the accounts are ready to sign.' }
    },
    shows: 'refused'
  },

  // ── Templates filled from the client's record ──
  'templates.merge': { arrange: (k) => ({ clientId: k.clientId, subject: 'Made-up: {client_name}', body: 'Made-up: dear {client_name}, your code is {client_code}.' }), shows: 'refused' },
  'templates.suggest': { arrange: (k) => ({ clientId: k.clientId }), shows: 'refused' },

  // ── Documents, each call in a fresh data folder ──
  'documents.list': {
    arrange: async (k) => {
      await stored(k)
      return { clientId: k.clientId }
    },
    shows: 'refused'
  },
  'documents.add': {
    arrange: (k) => {
      const d = desk()
      d.platform.chosen = [d.file('Made-up engagement letter.pdf')]
      return { clientId: k.clientId, category: 'engagement' }
    },
    shows: 'refused'
  },
  'documents.open': { arrange: async (k) => ({ id: await stored(k) }), shows: 'refused' },
  'documents.showInFolder': { arrange: async (k) => ({ id: await stored(k) }), shows: 'refused' },
  'documents.openFolder': {
    arrange: (k) => {
      desk()
      return { clientId: k.clientId }
    },
    shows: 'refused'
  },
  'documents.update': { arrange: async (k) => ({ id: await stored(k), values: { note: 'Made-up note: signed copy to follow' } }), shows: 'refused' },
  // A record the practice must keep: partners only.
  'documents.delete': { arrange: async (k) => ({ id: await stored(k) }), shows: 'refused', minRole: 'partner' },
  // A Mac only (P9.73d): run as on a Mac, so the roles that may see the client drag it out.
  'documents.startDrag': {
    arrange: async (k) => {
      setMacDocumentsShell(macDrag, 'darwin')
      return { id: await stored(k) }
    },
    shows: 'refused'
  },
  // A Mac only (P9.73e): the clipboard holds a made-up statement copied in Finder, filed under the name given.
  'documents.pasteFromClipboard': {
    arrange: (k) => {
      setMacDocumentsShell(macDrag, 'darwin')
      clipboardWith(desk(), 'Made-up bank statement.pdf')
      return { clientId: k.clientId, name: 'Made-up statement March' }
    },
    shows: 'refused'
  },
  // A Mac only (P9.73e): the writable copy opens in the stand-in for the file's own app.
  'documents.openToEdit': {
    arrange: async (k) => {
      setMacDocumentsShell(macDrag, 'darwin')
      return { id: await stored(k) }
    },
    shows: 'refused'
  },
  // A Mac only (P9.73f): the partner opened the client's accounts to edit, so the list holds that copy.
  'documents.editedCopies': {
    arrange: async (k) => {
      setMacDocumentsShell(macDrag, 'darwin')
      await openedToEdit(k)
      return { clientId: k.clientId }
    },
    shows: (copies, k) => copies.some((c) => c.clientId === k.clientId)
  },
  // A Mac only (P9.73f): the copy was saved in its app, so it can be filed back.
  'documents.fileEditedCopy': {
    arrange: async (k) => {
      setMacDocumentsShell(macDrag, 'darwin')
      return { id: await openedToEdit(k, true) }
    },
    shows: 'refused'
  },
  'documents.discardEditedCopy': {
    arrange: async (k) => {
      setMacDocumentsShell(macDrag, 'darwin')
      return { id: await openedToEdit(k) }
    },
    shows: 'refused'
  },
  // A Mac only (P9.73g): a scan waits in the scan inbox the partner chose.
  'scanInbox.file': {
    arrange: (k) => {
      scanWaiting(k, desk())
      return { name: SCAN, clientId: k.clientId, title: 'Made-up bank statement April' }
    },
    shows: 'refused'
  },

  // ── The practice page: staff see only their own clients' authorisations waiting ──
  'practice.overview': {
    arrange: async (k) => {
      await authorisation(k)
    },
    shows: (overview, k) => overview.waiting.some((w) => w.client.id === k.clientId)
  },

  // ── A client's references and authorisations ──
  'references.forClient': {
    arrange: async (k) => {
      await identifier(k)
      return { clientId: k.clientId }
    },
    shows: 'refused'
  },
  'references.saveIdentifier': { arrange: (k) => ({ values: { clientId: k.clientId, kind: 'eori_gb', value: 'GB123456782000' } }), shows: 'refused' },
  'references.removeIdentifier': { arrange: async (k) => ({ id: await identifier(k) }), shows: 'refused' },
  'references.saveAuthorisation': { arrange: (k) => ({ values: { clientId: k.clientId, service: 'paye', method: 'online_code', status: 'requested' } }), shows: 'refused' },
  'references.removeAuthorisation': { arrange: async (k) => ({ id: await authorisation(k) }), shows: 'refused' },
  // The vault is unlocked, so the code is sealed for anyone who may work on the client.
  'references.setAuthorisationCode': {
    arrange: async (k) => {
      await vault(k)
      return { id: await authorisation(k), code: 'MADE 12UP' }
    },
    shows: 'refused'
  },
  // A posted code is shown only to a manager or a partner who has just entered their password again (OD-7, P1.58).
  'references.revealAuthorisationCode': {
    arrange: async (k) => {
      const id = await postedCode(k)
      withPasswordEntered(k)
      return { id }
    },
    shows: 'refused',
    minRole: 'manager'
  },
  // Whose reference is this? The client's Corporation Tax UTR, typed with a space.
  'references.lookup': {
    arrange: async (k) => {
      await seed(k, 'clients.update', { id: k.clientId, values: { ctUtr: '1234567802' } })
      return { query: '12345 67802' }
    },
    shows: (found, k) => found.some((m) => m.owner.kind === 'client' && m.owner.id === k.clientId)
  },

  // ── The vault: managers and partners ──
  'vault.recordConsent': { arrange: (k) => ({ clientId: k.clientId, givenOn: '2026-10-20', method: 'signed_agreement' }), shows: 'refused', minRole: 'manager' },
  // Permission for several clients at once: partners only.
  'vault.recordConsents': { arrange: (k) => ({ clientIds: [k.clientId], givenOn: '2026-10-20', method: 'engagement_letter' }), shows: 'refused', minRole: 'partner' },
  'vault.withdrawConsent': {
    arrange: async (k) => {
      await consent(k)
      return { clientId: k.clientId }
    },
    shows: 'refused',
    minRole: 'manager'
  },
  'vault.saveLogin': { arrange: (k) => ({ values: { owner: 'client', clientId: k.clientId, platform: 'Made-up Payroll Portal', loginId: 'payroll@alder-scoping.example' } }), shows: 'refused', minRole: 'manager' },
  'vault.removeLogin': { arrange: async (k) => ({ id: (await login(k)).id }), shows: 'refused', minRole: 'manager' },
  'vault.removeSecret': { arrange: async (k) => ({ id: (await login(k, true)).secrets[0].id }), shows: 'refused', minRole: 'manager' },
  'vault.reveal': { arrange: async (k) => ({ secretId: (await login(k, true)).secrets[0].id }), shows: 'refused', minRole: 'manager' }
})

describe('client scoping, by a second route', () => {
  it('comms.conversations keeps a member of staff to the clients assigned to them when searching by name, or showing follow-ups', async () => {
    for (const req of [{ search: 'Alder Scoping' }, { filter: 'followUps' as const }]) {
      await checkClientScoping('comms.conversations', {
        arrange: async (k) => {
          await item(k)
          return req
        },
        shows: (list, k) => list.rows.some((r) => r.client.id === k.clientId)
      })
    }
  })

  // The outsider logged the call while he looked after the client; it has since moved to Sam Staff.
  it('comms.update keeps an item out of its own author’s reach once the client is no longer his', () =>
    checkClientScoping('comms.update', {
      arrange: async (k) => {
        await seed(k, 'clients.assign', { ids: [k.clientId], userId: OUTSIDER.id })
        const { id } = await seed(k, 'comms.log', { clientId: k.clientId, channel: 'call', body: 'Made-up: asked for the payroll summary', followUpOn: '2026-11-09' }, 'outsider')
        await seed(k, 'clients.assign', { ids: [k.clientId], userId: actorFor('staff').id })
        return { id, values: { followUpOn: '2026-11-16' } }
      },
      shows: 'refused'
    }))

  it('documents.add keeps a member of staff to the clients assigned to them when the file dialog asks', () =>
    checkClientScoping('documents.add', {
      arrange: (k) => {
        desk().platform.chosen = null
        return { clientId: k.clientId }
      },
      shows: 'refused'
    }))

  it('references.saveIdentifier and references.saveAuthorisation keep a member of staff to the clients assigned to them when changing one', async () => {
    await checkClientScoping('references.saveIdentifier', { arrange: async (k) => ({ id: await identifier(k), values: { notes: 'Made-up note: confirmed by HMRC' } }), shows: 'refused' })
    await checkClientScoping('references.saveAuthorisation', { arrange: async (k) => ({ id: await authorisation(k), values: { status: 'active' } }), shows: 'refused' })
  })

  it('references.setAuthorisationCode keeps a member of staff to the clients assigned to them when clearing a code', () =>
    checkClientScoping('references.setAuthorisationCode', { arrange: async (k) => ({ id: await postedCode(k), code: null }), shows: 'refused' }))

  it('references.lookup keeps a member of staff to the clients assigned to them for a further reference and a payroll reference', async () => {
    await checkClientScoping('references.lookup', {
      arrange: async (k) => {
        await identifier(k)
        return { query: 'gb 123 456 782 000' }
      },
      shows: (found, k) => found.some((m) => m.owner.kind === 'client' && m.owner.id === k.clientId && m.where === 'Further references')
    })
    await checkClientScoping('references.lookup', {
      arrange: async (k) => {
        await seed(k, 'clients.savePayrollScheme', { clientId: k.clientId, values: { payeReference: '475/ZZ12345' } })
        return { query: '475 zz12345' }
      },
      shows: (found, k) => found.some((m) => m.owner.kind === 'client' && m.owner.id === k.clientId && m.where === 'Payroll register')
    })
  })

  it('vault.saveLogin keeps stored logins to managers and partners when changing one and sealing its password', () =>
    checkClientScoping('vault.saveLogin', {
      arrange: async (k) => {
        const { id } = await login(k)
        await vault(k)
        return { id, values: { secrets: [{ field: 'password', value: 'made-up-new-secret' }] } }
      },
      shows: 'refused',
      minRole: 'manager'
    }))

  // The switch is on and the client's permission is on record; the look is recorded with the client present.
  it('vault.reveal keeps a client’s government sign-in to managers and partners, shown with the client present', () =>
    checkClientScoping('vault.reveal', {
      arrange: async (k) => {
        await vault(k)
        await seed(k, 'vault.setGovernmentSignIn', { allowed: true })
        await consent(k)
        const gateway = await seed(k, 'vault.saveLogin', {
          values: { owner: 'client', clientId: k.clientId, platform: 'HMRC Government Gateway', loginId: '112233445566', secrets: [{ field: 'password', value: 'made-up-gateway-secret' }] }
        })
        return { secretId: gateway.secrets[0].id, clientPresent: true }
      },
      shows: 'refused',
      minRole: 'manager'
    }))
})

describe('a member of staff turned away', () => {
  it('opens nothing, copies nothing and records nothing for a client not assigned to them', async () => {
    registerAllForTest()
    const k = scopeKit()
    const d = desk()
    const id = await stored(k, d)
    const folder = join(d.documents, codeOf(k))
    const refusal = async <C extends Channel>(channel: C, req: Req<C>): Promise<string> => {
      k.signInAs('outsider')
      const r = await k.ipc.call(channel, req)
      return r.ok ? 'served' : r.error.code
    }
    expect(await refusal('email.send', { clientId: k.clientId, to: 'office@alder-scoping.example', subject: 'Made-up: hello', body: 'Made-up: hello.' })).toBe('forbidden')
    expect(await refusal('whatsapp.open', { clientId: k.clientId, phone: '07700 900123', message: 'Made-up: hello.' })).toBe('forbidden')
    d.platform.chosen = [d.file('Made-up letter.pdf')]
    expect(await refusal('documents.add', { clientId: k.clientId })).toBe('forbidden')
    expect(await refusal('documents.open', { id })).toBe('forbidden')
    expect(await refusal('documents.showInFolder', { id })).toBe('forbidden')
    expect(await refusal('documents.openFolder', { clientId: k.clientId })).toBe('forbidden')
    expect({ opened: d.platform.opened, openedPaths: d.platform.openedPaths, shown: d.platform.shown, clipboard: d.platform.clipboard }).toEqual({ opened: [], openedPaths: [], shown: [], clipboard: [] })
    expect({ files: readdirSync(folder), documents: count(k, 'documents'), communications: count(k, 'communications') }).toEqual({ files: ['Made-up accounts 2026.pdf'], documents: 1, communications: 0 })
    // Sam Staff, who looks after the client, gets through the same stand-ins.
    await seed(k, 'email.send', { clientId: k.clientId, to: 'office@alder-scoping.example', subject: 'Made-up: hello', body: 'Made-up: hello.' }, 'staff')
    await seed(k, 'documents.open', { id }, 'staff')
    expect({ opened: d.platform.opened.length, openedPaths: d.platform.openedPaths, communications: count(k, 'communications') }).toEqual({ opened: 1, openedPaths: [join(folder, 'Made-up accounts 2026.pdf')], communications: 1 })
  })

  it('can’t change, remove or count an item they logged once the client is no longer theirs', async () => {
    registerAllForTest()
    const k = scopeKit()
    await seed(k, 'clients.assign', { ids: [k.clientId], userId: OUTSIDER.id })
    const { id } = await seed(k, 'comms.log', { clientId: k.clientId, channel: 'call', body: 'Made-up: asked for the payroll summary', followUpOn: '2026-11-09' }, 'outsider')
    await seed(k, 'clients.assign', { ids: [k.clientId], userId: actorFor('staff').id })
    k.signInAs('outsider')
    for (const r of [
      await k.ipc.call('comms.get', { id }),
      await k.ipc.call('comms.update', { id, values: { body: 'Made-up: asked for the payroll summary again' } }),
      await k.ipc.call('comms.completeFollowUp', { id, done: true }),
      await k.ipc.call('comms.delete', { id })
    ]) {
      expect(r.ok ? 'served' : r.error.code).toBe('forbidden')
    }
    const mine = await k.ipc.ok('comms.conversations', { filter: 'mine' })
    const summary = await k.ipc.ok('comms.summary', undefined)
    expect({ mine: mine.rows.filter((r) => r.client.id === k.clientId), followUps: summary.followUps.mine.open, items: count(k, 'communications') }).toEqual({ mine: [], followUps: 0, items: 1 })
  })

  // P1.46a: the follow-up check reminds whoever looks after the client now, not the item's author once it has moved from him.
  it('isn’t reminded of a follow-up they logged once the client is no longer theirs, and the person now looking after it is', async () => {
    registerAllForTest()
    const k = scopeKit()
    const reminders = async (who: Caller, view: 'open' | 'done' = 'open') =>
      (await seed(k, 'notifications.list', { view, group: 'followUps' }, who)).filter((n) => n.client?.id === k.clientId).map((n) => ({ id: n.id, title: n.title, body: n.body, doneReason: n.doneReason }))
    const counts = (who: Caller) => seed(k, 'notifications.count', undefined, who)
    await seed(k, 'clients.assign', { ids: [k.clientId], userId: OUTSIDER.id })
    await seed(k, 'comms.log', { clientId: k.clientId, channel: 'call', body: 'Made-up: asked for the payroll summary', followUpOn: '2026-11-02' }, 'outsider')
    const reminder = { title: 'Follow up Alder Scoping Ltd', body: 'A call with Alder Scoping Ltd on 2 Nov 2026 — follow-up due today.', doneReason: null }
    // While the client is his, he is reminded.
    expect(followUpNotices(k.db, k.now())).toBe(1)
    const his = await reminders('outsider')
    expect(his).toMatchObject([reminder])
    // The client moves to Sam Staff: the next check hands the reminder to her.
    await seed(k, 'clients.assign', { ids: [k.clientId], userId: actorFor('staff').id })
    expect(followUpNotices(k.db, k.now())).toBe(1)
    expect({ list: await reminders('outsider'), count: await counts('outsider') }).toEqual({ list: [], count: { open: 0, unread: 0, urgent: 0 } })
    expect(await reminders('outsider', 'done')).toEqual([{ ...his[0], doneReason: 'expired' }])
    const sams = await reminders('staff')
    expect({ list: sams, count: await counts('staff') }).toMatchObject({ list: [reminder], count: { open: 1, unread: 1, urgent: 0 } })
    // Seen on her bell, it stays as it is when the check runs again.
    await seed(k, 'notifications.markRead', undefined, 'staff')
    expect(followUpNotices(k.db, k.now())).toBe(1)
    expect({ list: await reminders('staff'), count: await counts('staff') }).toEqual({ list: sams, count: { open: 1, unread: 0, urgent: 0 } })
    expect({ list: await reminders('outsider'), count: await counts('outsider') }).toEqual({ list: [], count: { open: 0, unread: 0, urgent: 0 } })
  })

  it('leaves a follow-up a manager logged on the manager’s bell when the client moves, and gives one whose author can’t sign in to the person looking after the client', async () => {
    registerAllForTest()
    const k = scopeKit()
    const bodies = async (who: Caller) => (await seed(k, 'notifications.list', { group: 'followUps' }, who)).filter((n) => n.client?.id === k.clientId).map((n) => n.body)
    await seed(k, 'comms.log', { clientId: k.clientId, channel: 'meeting', body: 'Made-up: year-end planning', followUpOn: '2026-11-02' }, 'manager')
    await seed(k, 'comms.log', { clientId: k.clientId, channel: 'call', body: 'Made-up: chased the statements', followUpOn: '2026-11-01' }, 'partner')
    await seed(k, 'clients.assign', { ids: [k.clientId], userId: OUTSIDER.id })
    // The partner who logged the call has since left, so can no longer sign in.
    k.db.prepare('UPDATE users SET active = 0 WHERE id = ?').run(actorFor('partner').id)
    expect(followUpNotices(k.db, k.now())).toBe(2)
    expect(await bodies('manager')).toEqual(['A meeting with Alder Scoping Ltd on 2 Nov 2026 — follow-up due today.'])
    expect(await bodies('outsider')).toEqual(['A call with Alder Scoping Ltd on 2 Nov 2026 — follow-up 1 day overdue.'])
    expect(await bodies('staff')).toEqual([])
  })
})

describe('dragging a document out on a Mac (P9.73d)', () => {
  it('drags the document’s copy from the calling window for those who may see the client, and answers unavailable on Windows before looking it up', async () => {
    registerAllForTest()
    const k = scopeKit()
    const d = desk()
    const id = await stored(k, d)
    const asked: string[] = []
    const dragged: Array<{ senderId: number; file: string }> = []
    const mac: MacDocumentsShell = {
      fileIcon: async (path) => {
        asked.push(`icon ${path}`)
        return { isEmpty: () => false, toDataURL: () => 'data:image/png;base64,' }
      },
      sender: async (senderId) => {
        asked.push(`sender ${senderId}`)
        return { startDrag: (item) => void dragged.push({ senderId, file: item.file }) }
      }
    }
    const call = async (who: Caller, req: Req<'documents.startDrag'>): Promise<string> => {
      k.signInAs(who)
      const r = await k.ipc.call('documents.startDrag', req)
      return r.ok ? 'dragged' : `${r.error.code}: ${r.error.message}`
    }
    setMacDocumentsShell(mac, 'darwin')
    expect(await call('outsider', { id })).toMatch(/^forbidden/)
    expect(asked).toEqual([])
    expect(await call('staff', { id })).toBe('dragged')
    expect(dragged).toEqual([{ senderId: k.ipc.senderId, file: dragged[0].file }])
    expect(asked).toEqual([`sender ${k.ipc.senderId}`, `icon ${dragged[0].file}`])
    // On Windows the channel answers unavailable before the document is looked up, even one that doesn't exist.
    asked.length = 0
    setMacDocumentsShell(mac, 'win32')
    for (const req of [{ id }, { id: id + 999 }]) expect(await call('partner', req)).toBe(`unavailable: ${NOT_ON_THIS_COMPUTER}`)
    if (process.platform !== 'darwin') {
      setMacDocumentsShell(null)
      expect(await call('partner', { id })).toBe(`unavailable: ${NOT_ON_THIS_COMPUTER}`)
    }
    expect(asked).toEqual([])
    expect(dragged).toHaveLength(1)
    expect({ opened: d.platform.openedPaths, shown: d.platform.shown }).toEqual({ opened: [], shown: [] })
  })
})

describe('pasting into a client and opening to edit on a Mac (P9.73e)', () => {
  it('declares both as writes, so the read-only gate and the audit check apply to them', () => {
    expect([CHANNELS['documents.pasteFromClipboard'].kind, CHANNELS['documents.openToEdit'].kind]).toEqual(['write', 'write'])
  })

  it('reads the clipboard and opens a copy only for those who may work on the client, and answers unavailable on Windows before anything is read', async () => {
    registerAllForTest()
    const k = scopeKit()
    const d = desk()
    const id = await stored(k, d)
    const clipboard = clipboardWith(d, 'Made-up receipt.pdf')
    const outcome = async <C extends Channel>(who: Caller, channel: C, req: Req<C>): Promise<string> => {
      k.signInAs(who)
      const r = await k.ipc.call(channel, req)
      return r.ok ? 'served' : `${r.error.code}: ${r.error.message}`
    }
    const paste = { clientId: k.clientId, name: 'Made-up receipt' }
    const seen = () => ({ reads: clipboard.reads, opened: d.platform.openedPaths.length, documents: count(k, 'documents') })
    setMacDocumentsShell(macDrag, 'darwin')
    // A member of staff the client isn't assigned to is turned away before the clipboard is read or a copy made.
    expect(await outcome('outsider', 'documents.pasteFromClipboard', paste)).toMatch(/^forbidden/)
    expect(await outcome('outsider', 'documents.openToEdit', { id })).toMatch(/^forbidden/)
    expect(seen()).toEqual({ reads: 0, opened: 0, documents: 1 })
    // Sam Staff, who looks after the client, pastes and opens to edit.
    expect(await outcome('staff', 'documents.pasteFromClipboard', paste)).toBe('served')
    expect(await outcome('staff', 'documents.openToEdit', { id })).toBe('served')
    expect(seen()).toEqual({ reads: 1, opened: 1, documents: 2 })
    // On Windows both answer unavailable before the client or the document is looked up, even one that doesn't exist.
    const unavailable = `unavailable: ${NOT_ON_THIS_COMPUTER}`
    const onWindows = async (): Promise<string[]> => [
      await outcome('partner', 'documents.pasteFromClipboard', paste),
      await outcome('partner', 'documents.pasteFromClipboard', { clientId: k.clientId + 999, name: 'Made-up receipt' }),
      await outcome('partner', 'documents.openToEdit', { id }),
      await outcome('partner', 'documents.openToEdit', { id: id + 999 })
    ]
    setMacDocumentsShell(macDrag, 'win32')
    expect(await onWindows()).toEqual([unavailable, unavailable, unavailable, unavailable])
    if (process.platform !== 'darwin') {
      setMacDocumentsShell(null)
      expect(await onWindows()).toEqual([unavailable, unavailable, unavailable, unavailable])
    }
    expect(seen()).toEqual({ reads: 1, opened: 1, documents: 2 })
  })
})

describe('the copies opened to edit on a Mac (P9.73f)', () => {
  it('declares the list a read and filing back and throwing away writes', () => {
    expect([CHANNELS['documents.editedCopies'].kind, CHANNELS['documents.fileEditedCopy'].kind, CHANNELS['documents.discardEditedCopy'].kind]).toEqual(['read', 'write', 'write'])
  })

  it('lists, files back and throws away a copy only for those who may work on the client, and answers unavailable on Windows before anything is read', async () => {
    registerAllForTest()
    const k = scopeKit()
    const d = desk()
    setMacDocumentsShell(macDrag, 'darwin')
    const filed = await openedToEdit(k, true, d)
    const thrown = await openedToEdit(k, false, d)
    const [, copy] = d.platform.openedPaths
    const outcome = async <C extends Channel>(who: Caller, channel: C, req: Req<C>): Promise<string> => {
      k.signInAs(who)
      const r = await k.ipc.call(channel, req)
      return r.ok ? 'served' : `${r.error.code}: ${r.error.message}`
    }
    const listed = async (who: Caller) => {
      k.signInAs(who)
      return (await k.ipc.ok('documents.editedCopies', { clientId: k.clientId })).map((c) => ({ documentId: c.documentId, edited: c.edited }))
    }
    const seen = () => ({ documents: count(k, 'documents'), copy: existsSync(copy) })
    // A member of staff the client isn't assigned to is turned away, and nothing is filed or thrown away.
    for (const r of [
      await outcome('outsider', 'documents.editedCopies', { clientId: k.clientId }),
      await outcome('outsider', 'documents.fileEditedCopy', { id: filed }),
      await outcome('outsider', 'documents.discardEditedCopy', { id: thrown })
    ]) {
      expect(r).toMatch(/^forbidden/)
    }
    expect(seen()).toEqual({ documents: 2, copy: true })
    // Sam Staff, who looks after the client, sees both copies, files back the saved one and throws the other away.
    expect(await listed('staff')).toEqual([
      { documentId: thrown, edited: false },
      { documentId: filed, edited: true }
    ])
    expect(await outcome('staff', 'documents.fileEditedCopy', { id: filed })).toBe('served')
    expect(await outcome('staff', 'documents.discardEditedCopy', { id: thrown })).toBe('served')
    expect({ ...seen(), listed: await listed('staff') }).toEqual({ documents: 3, copy: false, listed: [] })
    // On Windows all three answer unavailable before the client or the document is looked up, even one that doesn't exist.
    const unavailable = `unavailable: ${NOT_ON_THIS_COMPUTER}`
    const onWindows = async (): Promise<string[]> => [
      await outcome('partner', 'documents.editedCopies', { clientId: k.clientId }),
      await outcome('partner', 'documents.editedCopies', { clientId: k.clientId + 999 }),
      await outcome('partner', 'documents.fileEditedCopy', { id: filed }),
      await outcome('partner', 'documents.fileEditedCopy', { id: filed + 999 }),
      await outcome('partner', 'documents.discardEditedCopy', { id: thrown }),
      await outcome('partner', 'documents.discardEditedCopy', { id: thrown + 999 })
    ]
    setMacDocumentsShell(macDrag, 'win32')
    expect(await onWindows()).toEqual(Array.from({ length: 6 }, () => unavailable))
    if (process.platform !== 'darwin') {
      setMacDocumentsShell(null)
      expect(await onWindows()).toEqual(Array.from({ length: 6 }, () => unavailable))
    }
    expect(seen()).toEqual({ documents: 3, copy: false })
  })
})

describe('filing a scan from the scan inbox on a Mac (P9.73g)', () => {
  it('declares it a write', () => {
    expect(CHANNELS['scanInbox.file'].kind).toBe('write')
  })

  it('files a scan only for those who may work on the client, moving it to the Bin once filed, and answers unavailable on Windows before anything is read', async () => {
    registerAllForTest()
    const k = scopeKit()
    const d = desk()
    const scan = scanWaiting(k, d)
    const trashed: string[] = []
    d.platform.trashItem = async (path) => {
      trashed.push(path)
      rmSync(path)
    }
    const req = { name: SCAN, clientId: k.clientId, title: 'Made-up bank statement April' }
    const outcome = async (who: Caller, r: Req<'scanInbox.file'>): Promise<string> => {
      k.signInAs(who)
      const answer = await k.ipc.call('scanInbox.file', r)
      return answer.ok ? 'served' : `${answer.error.code}: ${answer.error.message}`
    }
    const seen = () => ({ trashed: trashed.length, waiting: existsSync(scan), documents: count(k, 'documents') })
    // A member of staff the client isn't assigned to is turned away, and the scan stays where it is.
    expect(await outcome('outsider', req)).toMatch(/^forbidden/)
    expect(seen()).toEqual({ trashed: 0, waiting: true, documents: 0 })
    // On Windows it answers unavailable before the folder, the scan or the client is looked at: a path, a client that doesn't exist.
    const unavailable = `unavailable: ${NOT_ON_THIS_COMPUTER}`
    const onWindows = async (): Promise<string[]> => [
      await outcome('partner', req),
      await outcome('partner', { ...req, name: '../Made-up elsewhere.pdf' }),
      await outcome('partner', { ...req, clientId: k.clientId + 999 })
    ]
    setScanInboxSeam({ platform: 'win32' })
    expect(await onWindows()).toEqual([unavailable, unavailable, unavailable])
    if (process.platform !== 'darwin') {
      setScanInboxSeam(null)
      expect(await onWindows()).toEqual([unavailable, unavailable, unavailable])
    }
    expect(seen()).toEqual({ trashed: 0, waiting: true, documents: 0 })
    // Sam Staff, who looks after the client, files it on the Mac; only then does it go to the Bin.
    setScanInboxSeam(macInbox(join(dirname(scan), '..', 'home')))
    k.signInAs('staff')
    const filed = await k.ipc.ok('scanInbox.file', req)
    expect({ fileName: filed.document.fileName, client: filed.document.client.id, movedToBin: filed.movedToBin }).toEqual({ fileName: 'Made-up bank statement April.pdf', client: k.clientId, movedToBin: true })
    expect(seen()).toEqual({ trashed: 1, waiting: false, documents: 1 })
  })
})
