/**
 * The licence gate the rest of the app asks. The IPC registry calls
 * isReadOnly() for every write (so read-only refuses every write channel in
 * one place, unless the channel is allowWhenReadOnly, the list the policy
 * in src/shared/contracts/licence.ts keeps open; the other settings are
 * refused); the title bar, About, reports and export file names use
 * licenceHolder() and licensedFileName(); the HMRC fraud-prevention headers
 * use currentLicenceHash(); main's HMRC settings, alone, use
 * currentLicenceKey() to open the HMRC block delivered with the licence.
 */
import { licensedFileName as fileNameFor } from '@shared/domain/licence-keys'
import { todayInLondon } from '@shared/domain/dates'
import { licenceService } from './runtime'

/**
 * True once the trial, or the licence and its 3 days' grace, has ended.
 * Before start-up step 5 has run there is nothing to enforce yet (no
 * handler is installed before step 6), so it is false.
 */
export function isReadOnly(): boolean {
  return licenceService()?.isReadOnly() ?? false
}

/** The firm the licence names (the key's own name), or null on the trial before any key is entered. */
export function licenceHolder(): string | null {
  return licenceService()?.holder() ?? null
}

/**
 * The SHA-256 hex of the licence key that applies now, for HMRC's
 * Gov-Vendor-License-IDs header, or null on the trial before any key is
 * entered (and before start-up step 5). The key itself leaves the licence
 * service only through currentLicenceKey, for main's HMRC settings.
 */
export function currentLicenceHash(): string | null {
  return licenceService()?.activeKeyHash() ?? null
}

/**
 * The licence key that applies now, in its canonical form, for main's HMRC
 * settings only: enterLicenceSecret opens the HMRC block against it
 * (OD-32 (a), C7.1a). Null on the trial before any key is entered, and
 * before start-up step 5. It is never sent to the renderer, logged or
 * audited; anything else that needs to name the key uses
 * currentLicenceHash.
 */
export function currentLicenceKey(): string | null {
  return licenceService()?.activeKeyText() ?? null
}

/**
 * A file name for a saved report or export that carries the licence
 * holder's name, or the firm's own name (`firmName`) on the trial:
 *
 *   licensedFileName('Practice report', 'pdf', firmName(db))
 *     → 'Practice report - Alder & Birch LLP - 2026-10-20.pdf'
 */
export function licensedFileName(title: string, extension: string, firmName: string | null = null, now: Date = new Date()): string {
  return fileNameFor(title, licenceHolder() ?? firmName, todayInLondon(now), extension)
}
