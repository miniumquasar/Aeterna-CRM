/**
 * IPC handlers for the references domain: the practice's own identifiers,
 * clients' further references and agent authorisations, "whose reference is
 * this?", and the vault. The rules live in src/main/references/; every
 * handler names the person signed in, and every write is audited there in
 * the same transaction.
 *
 * Registering also: tells compliance that an active agent authorisation
 * answers the 'signed_64_8' onboarding requirement; tells clients that a
 * client's permission records are kept (so a client with any can't be
 * deleted); tells auth which records name a person; tells the setup wizard
 * whether the vault has a passphrase; wipes any vault key left in memory;
 * and starts the daily reminders for renewals falling due and authorisation
 * requests or codes past their expiry.
 *
 * A posted authorisation code is shown only to a manager or a partner who
 * has entered their password in the last few minutes (OD-7); the refusal
 * for want of it is forbidden with field 'reauth', which the screen answers
 * by asking for the password and trying once more.
 */
import { REAUTH_ACTIONS } from '@shared/contracts/auth'
import type { VaultSheetResult } from '@shared/contracts/references'
import { requireRole } from '../access/policy'
import { registerPersonLinkCheck, registerSetupProbe, requireRecentReauth } from '../auth'
import { SheetDrawingError, backupPlatform } from '../backup/platform'
import { intervalJob, registerJob } from '../jobs'
import { registerClientDeleteCheck } from '../records/clients'
import { registerOnboardingEvidence } from '../records/compliance'
import { authorisationNotices, authorisationsProvided, removeAuthorisation, revealAuthorisationCode, saveAuthorisation, setAuthorisationCode } from '../references/authorisations'
import { many } from '../references/common'
import { removeClientIdentifier, saveClientIdentifier } from '../references/identifiers'
import { practiceOverview, removePracticeIdentifier, renewalNotices, savePracticeIdentifier } from '../references/practice'
import { clientReferenceSheet, lookupReferences } from '../references/sheet'
import {
  changePassphrase,
  countConsents,
  countConsentsNaming,
  lockVault,
  outputPassphraseSheet,
  recordConsent,
  recordConsents,
  removeLogin,
  removeSecret,
  resetVault,
  revealSecret,
  saveLogin,
  setGovernmentSignIn,
  setUpVault,
  unlockVault,
  vaultSetUp,
  vaultStatus,
  withdrawConsent
} from '../references/vault'
import type { HandlerContext } from './context'
import { UserFacingError } from './errors'
import { record, requiredId } from './input'
import { handle } from './registry'

const clientIdOf = (req: unknown): number => requiredId(record(req).clientId, 'clientId', 'The client')

/** Renewals and overdue authorisations are looked for three minutes after start, then every twelve hours. */
export const REFERENCES_REMINDERS = { name: 'references.reminders', firstRunAfterMs: 180_000, everyMs: 12 * 60 * 60_000 } as const

export function registerReferencesHandlers(): void {
  resetVault()
  registerOnboardingEvidence({ id: 'references.authorisations', requirement: 'signed_64_8', provided: authorisationsProvided })
  registerClientDeleteCheck({
    id: 'references.consents',
    count: countConsents,
    describe: (n) => many(n, 'record of permission to hold a government sign-in', 'records of permission to hold a government sign-in'),
    tables: ['credential_consents']
  })
  registerPersonLinkCheck({
    id: 'references.consents',
    count: countConsentsNaming,
    describe: (n) => many(n, 'client permission record they signed', 'client permission records they signed')
  })
  registerSetupProbe('vault', (db) => vaultSetUp(db))
  registerJob(
    intervalJob(REFERENCES_REMINDERS.name, REFERENCES_REMINDERS, (ctx) => {
      const renewals = renewalNotices(ctx.db, ctx.now())
      const overdue = authorisationNotices(ctx.db, ctx.now())
      if (renewals || overdue) ctx.log.info(`References reminders: ${renewals} renewal${renewals === 1 ? '' : 's'} falling due, ${overdue} authorisation${overdue === 1 ? '' : 's'} overdue.`)
    })
  )

  // ── The practice ──────────────────────────────────────────────────────────
  handle('practice.overview', (_req, ctx) => practiceOverview(ctx.db, ctx.requireActor(), ctx.now()))
  handle('practice.saveIdentifier', (req, ctx) => savePracticeIdentifier(ctx.db, ctx.requireActor(), req, ctx.now()))
  handle('practice.removeIdentifier', (req, ctx) => removePracticeIdentifier(ctx.db, ctx.requireActor(), req, ctx.now()))

  // ── A client's references ─────────────────────────────────────────────────
  handle('references.forClient', (req, ctx) => clientReferenceSheet(ctx.db, ctx.requireActor(), clientIdOf(req), ctx.now()))
  handle('references.saveIdentifier', (req, ctx) => saveClientIdentifier(ctx.db, ctx.requireActor(), req, ctx.now()))
  handle('references.removeIdentifier', (req, ctx) => removeClientIdentifier(ctx.db, ctx.requireActor(), req, ctx.now()))
  handle('references.saveAuthorisation', (req, ctx) => saveAuthorisation(ctx.db, ctx.requireActor(), req, ctx.now()))
  handle('references.removeAuthorisation', (req, ctx) => removeAuthorisation(ctx.db, ctx.requireActor(), req, ctx.now()))
  handle('references.setAuthorisationCode', (req, ctx) => setAuthorisationCode(ctx.db, ctx.requireActor(), req, ctx.now()))
  handle('references.revealAuthorisationCode', (req, ctx) => {
    const actor = ctx.requireActor()
    requireRole(actor, 'manager', 'see an authorisation code')
    requireRecentReauth(ctx, REAUTH_ACTIONS.authorisationCode)
    return revealAuthorisationCode(ctx.db, actor, req, ctx.now())
  })
  handle('references.lookup', (req, ctx) => lookupReferences(ctx.db, ctx.requireActor(), req))

  // ── The vault ─────────────────────────────────────────────────────────────
  const changed = (ctx: HandlerContext, unlocked: boolean): void => ctx.emit('vault.changed', { unlocked })
  handle('vault.status', (_req, ctx) => vaultStatus(ctx.db, ctx.requireActor(), ctx.now()))
  handle('vault.setUp', async (req, ctx) => {
    const status = await setUpVault(ctx.db, ctx.requireActor(), req, ctx.now())
    changed(ctx, status.unlocked)
    return status
  })
  handle('vault.unlock', async (req, ctx) => {
    const status = await unlockVault(ctx.db, ctx.requireActor(), req, ctx.now())
    changed(ctx, true)
    return status
  })
  handle('vault.lock', (_req, ctx) => {
    const status = lockVault(ctx.db, ctx.requireActor(), ctx.now())
    changed(ctx, false)
    return status
  })
  handle('vault.setGovernmentSignIn', (req, ctx) => {
    const status = setGovernmentSignIn(ctx.db, ctx.requireActor(), req, ctx.now())
    changed(ctx, status.unlocked)
    return status
  })
  handle('vault.changePassphrase', async (req, ctx) => {
    const actor = ctx.requireActor()
    requireRecentReauth(ctx, 'change the vault passphrase')
    const result = await changePassphrase(ctx.db, actor, req, ctx.now())
    changed(ctx, result.status.unlocked)
    return result
  })
  const sheet = (method: 'print' | 'pdf') => async (req: unknown, ctx: HandlerContext): Promise<VaultSheetResult> => {
    const actor = ctx.requireActor()
    requireRecentReauth(ctx, 'print the passphrase sheet')
    try {
      const done = await outputPassphraseSheet(ctx.db, actor, req, method, backupPlatform(), ctx.now())
      if (done) changed(ctx, vaultStatus(ctx.db, actor, ctx.now()).unlocked)
      return { done, status: vaultStatus(ctx.db, actor, ctx.now()) }
    } catch (err) {
      if (err instanceof SheetDrawingError) {
        ctx.log.warn(err.message)
        throw new UserFacingError('unavailable', method === 'pdf' ? 'The passphrase sheet couldn’t be made into a PDF. Try again, or print it instead.' : 'The passphrase sheet couldn’t be printed. Check the printer is on and connected, or save the sheet as a PDF and print that.')
      }
      throw err
    }
  }
  handle('vault.printSheet', sheet('print'))
  handle('vault.saveSheetPdf', sheet('pdf'))
  handle('vault.recordConsent', (req, ctx) => recordConsent(ctx.db, ctx.requireActor(), req, ctx.now()))
  handle('vault.recordConsents', (req, ctx) => recordConsents(ctx.db, ctx.requireActor(), req, ctx.now()))
  handle('vault.withdrawConsent', (req, ctx) => withdrawConsent(ctx.db, ctx.requireActor(), req, ctx.now()))
  handle('vault.saveLogin', (req, ctx) => saveLogin(ctx.db, ctx.requireActor(), req, ctx.now()))
  handle('vault.removeLogin', (req, ctx) => removeLogin(ctx.db, ctx.requireActor(), req, ctx.now()))
  handle('vault.removeSecret', (req, ctx) => removeSecret(ctx.db, ctx.requireActor(), req, ctx.now()))
  handle('vault.reveal', (req, ctx) => revealSecret(ctx.db, ctx.requireActor(), req, ctx.now()))
}
