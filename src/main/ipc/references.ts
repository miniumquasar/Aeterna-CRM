/**
 * references.ts — practice and client references, agent authorisations and
 * the credential vault. The rules live in ../references/service.ts and
 * ../references/vault.ts; this file only connects them to the renderer.
 *
 * Every change is saved together with its audit entries, in one transaction:
 * if an entry can't be written, nothing changes. Unlocking the vault and
 * revealing a secret are not wrapped, so a failed attempt's audit entry stays.
 */
import { ipcMain } from 'electron'
import { getDb, logAction } from '../db/schema'
import { writeAudit } from '../access/audit'
import type { IpcResult, UserRole } from '@shared/types'
import {
  canManage,
  clientSheet,
  deleteClientIdentifier,
  deletePractice,
  findReferences,
  listPractice,
  saveAuthorisation,
  saveClientIdentifier,
  savePractice,
  UserFacingError,
  waitingAuthorisations,
  type Actor,
  type AuditFn
} from '../references/service'
import { storageRefusal } from '../licence'
import { CredentialVault } from '../references/vault'
import { commitPasswordLoad, planPasswordLoad, readWorkbookCredentials } from '../references/workbook-passwords'
import { getCurrentUser } from './auth'
import { selectedFile } from './import'

let vault: CredentialVault | null = null
/**
 * One vault per process: the unlocked key lives in this object's memory only.
 * On first use, stored logins are re-checked against the current government
 * sign-in rule (it gains patterns between versions).
 */
export function getVault(): CredentialVault {
  if (!vault) {
    vault = new CredentialVault(getDb())
    try {
      vault.reclassifyAll((action, table, recordId, oldValue, newValue) => logAction(null, 'system', action, table, recordId, oldValue, newValue))
    } catch (err) {
      console.error('[references] reclassifying stored logins failed', err)
    }
  }
  return vault
}

function currentActor(): Actor {
  const user = getCurrentUser() as { id?: number | null; name?: string | null; role?: UserRole } | null
  if (!user?.role) throw new UserFacingError('Sign in first.')
  return { id: user.id ?? null, name: user.name ?? null, role: user.role }
}

/** Written on the shared connection; throws if it can't be, so inside a transaction no entry means no change. */
const auditAs =
  (actor: Actor): AuditFn =>
  (action, table, recordId, oldValue, newValue) =>
    writeAudit(getDb(), actor, action, table, recordId, oldValue, newValue)

/** A change and its audit entries: saved together, or not at all. */
const atomically = <T>(fn: () => T): T => getDb().transaction(fn)()

async function resultAsync<T>(fn: () => Promise<T>): Promise<IpcResult<T>> {
  try {
    return { ok: true, data: await fn() }
  } catch (err) {
    if (err instanceof UserFacingError) return { ok: false, error: err.message }
    console.error('[references]', err)
    return { ok: false, error: err instanceof Error && /selection has expired/.test(err.message) ? err.message : 'Something went wrong. Nothing was changed.' }
  }
}

function result<T>(fn: () => T): IpcResult<T> {
  try {
    return { ok: true, data: fn() }
  } catch (err) {
    if (err instanceof UserFacingError) return { ok: false, error: err.message }
    console.error('[references]', err)
    return { ok: false, error: 'Something went wrong saving that. Nothing was changed.' }
  }
}

export function registerReferenceHandlers(): void {
  ipcMain.handle('references:list-practice', () => {
    try {
      return listPractice(getDb(), currentActor())
    } catch {
      return { items: [], canEdit: false }
    }
  })
  ipcMain.handle('references:save-practice', (_e, input) => result(() => {
    const actor = currentActor()
    return atomically(() => savePractice(getDb(), input, actor, auditAs(actor)))
  }))
  ipcMain.handle('references:delete-practice', (_e, id: number) => result(() => {
    const actor = currentActor()
    atomically(() => deletePractice(getDb(), id, actor, auditAs(actor)))
    return null
  }))
  ipcMain.handle('references:client-sheet', (_e, clientRef: string) => result(() => {
    const actor = currentActor()
    const v = getVault()
    return {
      ...clientSheet(getDb(), clientRef, actor),
      credentials: v.list({ clientRef }, actor),
      consent: v.activeConsent(clientRef),
      consentHistory: v.consentHistory(clientRef)
    }
  }))
  ipcMain.handle('references:save-client-identifier', (_e, input) => result(() => {
    const actor = currentActor()
    return atomically(() => saveClientIdentifier(getDb(), input, actor, auditAs(actor)))
  }))
  ipcMain.handle('references:delete-client-identifier', (_e, id: number) => result(() => {
    const actor = currentActor()
    atomically(() => deleteClientIdentifier(getDb(), id, actor, auditAs(actor)))
    return null
  }))
  ipcMain.handle('references:save-authorisation', (_e, input) => result(() => {
    const actor = currentActor()
    return atomically(() => saveAuthorisation(getDb(), input, actor, auditAs(actor)))
  }))
  ipcMain.handle('references:waiting-authorisations', () => {
    try {
      return waitingAuthorisations(getDb(), currentActor())
    } catch {
      return []
    }
  })
  ipcMain.handle('references:find', (_e, query: string) => {
    try {
      return findReferences(getDb(), query, currentActor())
    } catch {
      return []
    }
  })

  const actorOrUndefined = (): Actor | undefined => {
    try {
      return currentActor()
    } catch {
      return undefined
    }
  }

  ipcMain.handle('vault:status', () => getVault().status(actorOrUndefined()))
  ipcMain.handle('vault:set-up', (_e, passphrase: string) => result(() => {
    const actor = currentActor()
    try {
      return atomically(() => getVault().setUp(passphrase, actor, auditAs(actor)))
    } catch (err) {
      getVault().lock() // never keep a key in memory that wasn't saved
      throw err
    }
  }))
  ipcMain.handle('vault:unlock', (_e, passphrase: string) => result(() => {
    const actor = currentActor()
    return getVault().unlock(passphrase, actor, auditAs(actor))
  }))
  ipcMain.handle('vault:lock', () => {
    getVault().lock()
    return getVault().status(actorOrUndefined())
  })
  // Works when the licence has run out (security housekeeping), never when the change wouldn't be saved.
  // Not wrapped: the vault re-seals everything in its own transaction, and a wrong passphrase's entry stays.
  ipcMain.handle('vault:change-passphrase', (_e, current: unknown, next: unknown) => result(() => {
    const actor = currentActor()
    const refusal = storageRefusal()
    if (refusal) throw new UserFacingError(refusal)
    if (typeof current !== 'string' || typeof next !== 'string' || current.length > 1000 || next.length > 1000) {
      throw new UserFacingError('Type the current passphrase and the new one.')
    }
    return getVault().changePassphrase(current, next, actor, auditAs(actor))
  }))
  ipcMain.handle('vault:set-government-sign-in', (_e, allowed: boolean) => result(() => {
    const actor = currentActor()
    return atomically(() => getVault().setGovernmentSignIn(allowed === true, actor, auditAs(actor)))
  }))
  ipcMain.handle('vault:list', (_e, scope: { clientRef?: string; practice?: boolean }) =>
    result(() => getVault().list(scope ?? {}, currentActor()))
  )
  ipcMain.handle('vault:save', (_e, input) => result(() => {
    const actor = currentActor()
    return atomically(() => getVault().save(input, actor, auditAs(actor)))
  }))
  ipcMain.handle('vault:reveal', (_e, secretId: number, options?: { clientPresent?: boolean }) => result(() => {
    const actor = currentActor()
    return { secret: getVault().reveal(secretId, options ?? {}, actor, auditAs(actor)) }
  }))
  ipcMain.handle('vault:remove-secret', (_e, secretId: number) => result(() => {
    const actor = currentActor()
    atomically(() => getVault().removeSecret(secretId, actor, auditAs(actor)))
    return null
  }))
  ipcMain.handle('vault:remove', (_e, entryId: number) => result(() => {
    const actor = currentActor()
    atomically(() => getVault().remove(entryId, actor, auditAs(actor)))
    return null
  }))
  ipcMain.handle('vault:record-consent', (_e, input) => result(() => {
    const actor = currentActor()
    return atomically(() => getVault().recordConsent(input, actor, auditAs(actor)))
  }))
  // Classified as a read on purpose: a client's request to delete must work even in read-only mode.
  ipcMain.handle('vault:withdraw-consent', (_e, clientRef: string) => result(() => {
    const actor = currentActor()
    return atomically(() => getVault().withdrawConsent(clientRef, actor, auditAs(actor)))
  }))
  ipcMain.handle('vault:set-authorisation-code', (_e, authorisationId: number, code: string | null) => result(() => {
    const actor = currentActor()
    return atomically(() => getVault().setAuthorisationCode(authorisationId, code, actor, auditAs(actor)))
  }))
  ipcMain.handle('vault:reveal-authorisation-code', (_e, authorisationId: number) => result(() => {
    const actor = currentActor()
    return { code: getVault().revealAuthorisationCode(authorisationId, actor, auditAs(actor)) }
  }))
  ipcMain.handle('vault:record-consents', (_e, clientRefs: string[], details) => result(() => {
    const actor = currentActor()
    return atomically(() => getVault().recordConsents(clientRefs, details, actor, auditAs(actor)))
  }))
  ipcMain.handle('vault:preview-workbook-passwords', (_e, token: unknown) => resultAsync(async () => {
    const actor = currentActor()
    if (!canManage(actor)) throw new UserFacingError('Only partners and managers can load passwords.')
    const file = selectedFile(token)
    const plan = planPasswordLoad(getDb(), getVault(), await readWorkbookCredentials(file.path))
    return { fileName: file.name, ...plan.preview }
  }))
  ipcMain.handle('vault:import-workbook-passwords', (_e, token: unknown, fingerprint: unknown) => resultAsync(async () => {
    const actor = currentActor()
    if (!canManage(actor)) throw new UserFacingError('Only partners and managers can load passwords.')
    const file = selectedFile(token)
    const source = await readWorkbookCredentials(file.path)
    const plan = planPasswordLoad(getDb(), getVault(), source)
    if (typeof fingerprint !== 'string' || plan.preview.fingerprint !== fingerprint) {
      throw new UserFacingError('Something changed since the preview — the file, a permission or the switch. Preview again before loading.')
    }
    return atomically(() => commitPasswordLoad(getDb(), getVault(), plan, actor, auditAs(actor), { name: file.name, sha256: source.sha256 }))
  }))
}
