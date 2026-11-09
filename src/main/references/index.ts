/**
 * What the references domain offers the other domains' main-process code.
 *
 *   authorisationsProvided(db, clientIds)
 *       Of these clients, the ones with an active agent authorisation: the
 *       'signed_64_8' onboarding requirement (registered with compliance).
 *
 *   waitingAuthorisations(db, actor, now), authorisationSubjectKey(id)
 *       Requests and posted codes still waiting on clients, soonest expiry
 *       first (Risk's "missing or expiring authorisations"), and the subject
 *       ('authorisation:42') their notifications name.
 *
 *   applyHmrcRelationship(db, actor, update, now)
 *       The HMRC integration passes what HMRC said about a request or a
 *       relationship (VAT; Income Tax, main or supporting) through this one
 *       function; references records it on agent_authorisations (method
 *       'asa_request') and returns what changed. hmrcAuthorisationStatus()
 *       is the mapping, without the database.
 *
 *   practiceIdentifiers(db, now), practiceIdentifierSubjectKey(id)
 *       The firm's own identifiers with their renewal countdowns (Security's
 *       and Home's "renewals due"), and the subject ('practiceIdentifier:7')
 *       their notifications name.
 *
 *   vaultStatus(db, actor, now), vaultSetUp(db), vaultUnlocked(db, now)
 *       The vault as Security's overview shows it: set up, unlocked, the
 *       practice's switch, whether the passphrase sheet was printed.
 *
 *   activeConsent(db, clientId), clientsWithConsent(db, clientIds)
 *       Whether a client's permission to hold their government sign-in is
 *       on record.
 *
 *   lookupReferences(db, actor, { query })
 *       "Whose reference is this?" (the assistant's look-ups may use it; it
 *       never returns sealed values).
 *
 *   previewWorkbookLogins(db, actor, source, now), loadWorkbookLogins(db, actor, source, fingerprint, now)
 *       The import domain loads the master workbook's passwords through
 *       these: it reads the Credentials sheet into WorkbookLoginRow[] (from
 *       @shared/contracts/references) with the file's sha256, previews (no
 *       password shown, one outcome per row), has permission recorded in one
 *       step for the clients waiting on it (the vault.recordConsents
 *       channel, or recordConsents here), then loads exactly what was
 *       previewed. See workbook.ts.
 *
 *   Notification kinds: references.renewalDue, references.renewalOverdue
 *   (managers; route 'practice'), references.authorisationOverdue (the
 *   client's assignee; route clientFile { tab: 'references' }).
 */
export { authorisationsProvided, waitingAuthorisations, authorisationSubjectKey, countAuthorisations, applyHmrcRelationship, hmrcAuthorisationStatus, hmrcAuthorisationServiceKey } from './authorisations'
export type { HmrcAuthorisationUpdate, HmrcAuthorisationApplied, HmrcAuthorisationService, HmrcAgentType, HmrcRequestStatus, HmrcRelationshipState } from './authorisations'
export { practiceIdentifiers, practiceIdentifierSubjectKey, renewalNotices } from './practice'
export { vaultStatus, vaultSetUp, vaultUnlocked, activeConsent, clientsWithConsent, governmentSignInAllowed, countConsents, countConsentsNaming, countLogins, setVaultKdf, resetVault } from './vault'
export { lookupReferences, clientReferenceSheet } from './sheet'
export { previewWorkbookLogins, loadWorkbookLogins } from './workbook'
export { recordConsents } from './vault'
