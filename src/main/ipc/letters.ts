/**
 * The handlers of proposals and letters (block 11H, 08 §10). The rules are in
 * src/main/intake/letters/. Owned by the intake domain.
 *
 * Every handler here starts with requireLetters(), so while the `letters`
 * switch or client folders are off they answer `unavailable` and look at
 * nothing.
 */
import type { Letter } from '@shared/contracts/letters'
import type { Actor } from '@shared/domain/roles'
import { registerPersonLinkCheck } from '../auth'
import { backupPlatform } from '../backup/platform'
import { readEnquiryFile, showEnquiryFile } from '../files/enquiry-files'
import { requireLetters } from '../files/switch'
import { moveLetter } from '../intake/letters/course'
import { countMadeFor, countWrittenBy, getLetter, listLetters, previewLetter, removeLetter, saveLetter, startLetter } from '../intake/letters/letters'
import { makeLetter } from '../intake/letters/make'
import { letterEmail, sendLetter } from '../intake/letters/send'
import { letterSettings, saveLetterSettings } from '../intake/letters/settings'
import type { PartyId } from '../intake/letters/values'
import { registerClientDeleteCheck } from '../records/clients'
import { many } from '../records/comms/common'
import { commsPlatform } from '../records/comms/platform'
import type { HandlerContext } from './context'
import { openDeps, readyPlace } from './files'
import { record, requiredId } from './input'
import { handle } from './registry'

/** Who is calling, once the switches are known to be on. */
function caller(ctx: HandlerContext): Actor {
  requireLetters()
  return ctx.requireActor()
}

const idOf = (req: unknown): number => requiredId(record(req).id, 'id', 'The letter')

/** Tells the screens that a letter of this client's or this enquiry's changed. */
const changed = (ctx: HandlerContext, party: PartyId): void =>
  ctx.emit('letters.changed', { clientId: party.kind === 'client' ? party.id : null, enquiryId: party.kind === 'enquiry' ? party.id : null, at: ctx.now().toISOString() })

/** What else changed with it: the client's record and checklist, or the enquiry. */
function followed(ctx: HandlerContext, letter: Letter): Letter {
  const at = ctx.now().toISOString()
  changed(ctx, letter.party)
  if (letter.party.kind === 'client') ctx.emit('clientOnboarding.changed', { clientId: letter.party.id, at })
  else ctx.emit('enquiries.changed', { enquiryId: letter.party.id, at })
  return letter
}

export function registerLettersHandlers(): void {
  // What was made is kept whichever way the switch stands: the records are there either way.
  registerClientDeleteCheck({ id: 'intake.letters', count: countMadeFor, describe: (n) => many(n, 'proposal or letter', 'proposals and letters'), tables: ['letters'] })
  registerPersonLinkCheck({ id: 'intake.letters', count: countWrittenBy, describe: (n) => many(n, 'proposal or letter they wrote', 'proposals and letters they wrote') })

  handle('letters.settings', (_req, ctx) => {
    caller(ctx)
    return letterSettings(ctx.db)
  })
  handle('letters.saveSettings', (req, ctx) => saveLetterSettings(ctx.db, caller(ctx), req, ctx.now()))
  handle('letters.list', (req, ctx) => listLetters(ctx.db, caller(ctx), req, ctx.now()))
  handle('letters.get', (req, ctx) => getLetter(ctx.db, caller(ctx), idOf(req), ctx.now()))
  handle('letters.start', (req, ctx) => startLetter(ctx.db, caller(ctx), req, ctx.now()))
  handle('letters.preview', (req, ctx) => previewLetter(ctx.db, caller(ctx), req, ctx.now()))
  handle('letters.save', (req, ctx) => {
    const saved = saveLetter(ctx.db, caller(ctx), req, ctx.now())
    changed(ctx, saved.party)
    return saved
  })
  handle('letters.remove', (req, ctx) => changed(ctx, removeLetter(ctx.db, caller(ctx), idOf(req), ctx.now())))
  handle('letters.make', async (req, ctx) => {
    const made = await makeLetter(ctx.db, caller(ctx), idOf(req), { place: () => readyPlace(ctx.db), platform: backupPlatform() }, ctx.now())
    changed(ctx, made.party)
    const client = made.party.kind === 'client'
    ctx.emit('files.changed', { clientIds: client ? [made.party.id] : [], ...(client ? {} : { enquiries: true }), at: ctx.now().toISOString() })
    return made
  })
  handle('letters.move', (req, ctx) => followed(ctx, moveLetter(ctx.db, caller(ctx), req, ctx.now())))
  handle('letters.email', (req, ctx) => letterEmail(ctx.db, caller(ctx), idOf(req), ctx.now()))
  handle('letters.send', async (req, ctx) => {
    const actor = caller(ctx)
    const files = openDeps(ctx.db)
    const deps = {
      platform: commsPlatform(),
      enquiryFile: { read: (id: number, most: number) => readEnquiryFile(ctx.db, actor, id, most, files, ctx.now()), show: (id: number) => showEnquiryFile(ctx.db, actor, { id }, files, ctx.now()) }
    }
    const sent = await sendLetter(ctx.db, actor, req, deps, ctx.now())
    if (sent.outcome === 'sent') followed(ctx, sent.letter)
    return sent
  })
}
