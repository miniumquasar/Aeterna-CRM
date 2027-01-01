/**
 * The Phase 11 switches as the main process reads them (block 11B, 08 §5).
 *
 * The switches are constants (src/shared/files-and-messages.ts), off until
 * each stage's own switch-on task. Two things can stand in for them:
 *
 *   - A copy run from source can turn client folders on for itself with
 *     AETERNA_CLIENT_FOLDERS=1, enquiries with AETERNA_ENQUIRIES=1, the
 *     mailboxes with AETERNA_MAILBOXES=1, group reminders with
 *     AETERNA_GROUP_REMINDERS=1, onboarding with AETERNA_ONBOARDING=1,
 *     proposals and letters with AETERNA_LETTERS=1 and Microsoft 365 mailboxes with
 *     AETERNA_MICROSOFT_MAILBOXES=1, for tests, the smoke test and the flows, as AETERNA_ROOT_KIND forces a
 *     kind of data root (src/main/app/paths.ts). An installed copy ignores
 *     these variables and says so once in the log.
 *   - A test sets them with setFilesSwitches(), as it sets a platform
 *     stand-in, and puts them back with setFilesSwitches(null).
 *
 * Every channel of the files domain starts with requireClientFolders(), so
 * while the switch is off the domain answers `unavailable` and looks at
 * nothing. The intake and messages domains (block 11C) start theirs with
 * requireEnquiries() in the same way, and the mailboxes' channels (block 11D)
 * with requireMailboxes(), group reminders' (block 11E) with
 * requireGroupReminders(), onboarding's (block 11G) with
 * requireOnboarding(), the letters' (block 11H) with requireLetters() and signing in to a Microsoft
 * 365 mailbox (block 11I) with requireMicrosoftMailboxes(). Owned by the files domain.
 */
import { CLIENT_FOLDERS_OVERRIDE, FILES_AND_MESSAGES, readsMailboxes, readsMicrosoft, SWITCH_NAMES, SWITCH_OVERRIDES, writesLetters, type FilesAndMessagesSwitches } from '@shared/files-and-messages'
import { log } from '../app/logger'
import { runtimeInfo } from '../app/runtime'
import { UserFacingError } from '../ipc/errors'

/** The source-only override that turns client folders on for one run; named in src/shared/files-and-messages.ts. */
export { CLIENT_FOLDERS_OVERRIDE }

/** The warning logged when an installed copy finds AETERNA_CLIENT_FOLDERS set. */
export const CLIENT_FOLDERS_IGNORED_WARNING = 'AETERNA_CLIENT_FOLDERS is set but ignored: an installed copy keeps client folders switched as it was built.'

/** What a channel of the files domain answers while the switch is off. */
export const CLIENT_FOLDERS_OFF = 'Client folders aren’t switched on in this version of AETERNA CRM.'

/** The warning logged when an installed copy finds AETERNA_ENQUIRIES set. */
export const ENQUIRIES_IGNORED_WARNING = 'AETERNA_ENQUIRIES is set but ignored: an installed copy keeps enquiries and the review list switched as it was built.'

/** What a channel of the intake or messages domain answers while the switch is off. */
export const ENQUIRIES_OFF = 'Enquiries and the review list aren’t switched on in this version of AETERNA CRM.'

/** The warning logged when an installed copy finds AETERNA_MAILBOXES set. */
export const MAILBOXES_IGNORED_WARNING = 'AETERNA_MAILBOXES is set but ignored: an installed copy keeps the mailboxes switched as it was built.'

/** The warning logged when an installed copy finds AETERNA_GROUP_REMINDERS set. */
export const GROUP_REMINDERS_IGNORED_WARNING = 'AETERNA_GROUP_REMINDERS is set but ignored: an installed copy keeps group reminders switched as it was built.'

/** What a channel of group reminders' answers while the switch is off. */
export const GROUP_REMINDERS_OFF = 'Group reminders aren’t switched on in this version of AETERNA CRM.'

/** The warning logged when an installed copy finds AETERNA_ONBOARDING set. */
export const ONBOARDING_IGNORED_WARNING = 'AETERNA_ONBOARDING is set but ignored: an installed copy keeps onboarding switched as it was built.'

/** What a channel of onboarding's answers while the switch is off. */
export const ONBOARDING_OFF = 'Onboarding checklists aren’t switched on in this version of AETERNA CRM.'

/** The warning logged when an installed copy finds AETERNA_LETTERS set. */
export const LETTERS_IGNORED_WARNING = 'AETERNA_LETTERS is set but ignored: an installed copy keeps proposals and letters switched as it was built.'

/** What a channel of the letters' answers while the switch, or the client folders', is off. */
export const LETTERS_OFF = 'Proposals and letters aren’t switched on in this version of AETERNA CRM.'

/** The warning logged when an installed copy finds AETERNA_MICROSOFT_MAILBOXES set. */
export const MICROSOFT_MAILBOXES_IGNORED_WARNING = 'AETERNA_MICROSOFT_MAILBOXES is set but ignored: an installed copy keeps Microsoft 365 mailboxes switched as it was built.'

/** What signing in to a Microsoft 365 mailbox answers while the switch, or the mailboxes', is off. */
export const MICROSOFT_MAILBOXES_OFF = 'Reading Microsoft 365 mailboxes isn’t switched on in this version of AETERNA CRM.'

/** What a channel of the mailboxes' answers while the switch, or the review list's, is off. */
export const MAILBOXES_OFF = 'Reading mailboxes isn’t switched on in this version of AETERNA CRM.'

const IGNORED_WARNINGS: Readonly<Record<keyof FilesAndMessagesSwitches, string>> = {
  clientFolders: CLIENT_FOLDERS_IGNORED_WARNING,
  enquiries: ENQUIRIES_IGNORED_WARNING,
  mailboxes: MAILBOXES_IGNORED_WARNING,
  groupReminders: GROUP_REMINDERS_IGNORED_WARNING,
  onboarding: ONBOARDING_IGNORED_WARNING,
  letters: LETTERS_IGNORED_WARNING,
  microsoftMailboxes: MICROSOFT_MAILBOXES_IGNORED_WARNING
}

export interface SwitchReading {
  switches: FilesAndMessagesSwitches
  /** Lines for the log: an override that is set but ignored, or not understood. */
  warnings: string[]
}

/**
 * The switches for a copy with this environment. `packaged` is true in an
 * installed copy, which ignores the variables; from source, `1` turns the
 * variable's switch on and any other value is ignored with a warning. Neither
 * switch turns the other on.
 */
export function switchesFor(env: Readonly<Record<string, string | undefined>>, packaged: boolean, built: FilesAndMessagesSwitches = FILES_AND_MESSAGES): SwitchReading {
  const warnings: string[] = []
  const turnedOn: Partial<Record<keyof FilesAndMessagesSwitches, true>> = {}
  for (const name of SWITCH_NAMES) {
    const value = env[SWITCH_OVERRIDES[name]]?.trim()
    if (!value) continue
    if (packaged) warnings.push(IGNORED_WARNINGS[name])
    else if (value === '1') turnedOn[name] = true
    else warnings.push(`${SWITCH_OVERRIDES[name]} is "${value}", which is not 1, so it is ignored.`)
  }
  return { switches: Object.keys(turnedOn).length === 0 ? built : Object.freeze({ ...built, ...turnedOn }), warnings }
}

/** A test's stand-in, or null. */
let standIn: FilesAndMessagesSwitches | null = null
/** This run's reading of the environment, made once. */
let reading: SwitchReading | null = null

/** The switches the files domain goes by in this run. */
export function filesSwitches(): FilesAndMessagesSwitches {
  if (standIn) return standIn
  if (!reading) {
    reading = switchesFor(process.env, runtimeInfo().packaged)
    for (const warning of reading.warnings) log().warn(warning)
  }
  return reading.switches
}

/** Sets the switches (tests), one not named as it is built; null goes back to the constants and the environment, read again. */
export function setFilesSwitches(next: Partial<FilesAndMessagesSwitches> | null): void {
  standIn = next && Object.freeze({ ...FILES_AND_MESSAGES, ...next })
  reading = null
}

/** Refuses, as `unavailable`, while client folders are switched off. */
export function requireClientFolders(switches: Pick<FilesAndMessagesSwitches, 'clientFolders'> = filesSwitches()): void {
  if (!switches.clientFolders) throw new UserFacingError('unavailable', CLIENT_FOLDERS_OFF)
}

/** Refuses, as `unavailable`, while enquiries and the review list are switched off. */
export function requireEnquiries(switches: Pick<FilesAndMessagesSwitches, 'enquiries'> = filesSwitches()): void {
  if (!switches.enquiries) throw new UserFacingError('unavailable', ENQUIRIES_OFF)
}

/** Refuses, as `unavailable`, while the app reads no mailboxes. */
export function requireMailboxes(switches: Pick<FilesAndMessagesSwitches, 'enquiries' | 'mailboxes'> = filesSwitches()): void {
  if (!readsMailboxes(switches)) throw new UserFacingError('unavailable', MAILBOXES_OFF)
}

/** Refuses, as `unavailable`, while the app reads no Microsoft 365 mailboxes. */
export function requireMicrosoftMailboxes(switches: Pick<FilesAndMessagesSwitches, 'enquiries' | 'mailboxes' | 'microsoftMailboxes'> = filesSwitches()): void {
  if (!readsMicrosoft(switches)) throw new UserFacingError('unavailable', MICROSOFT_MAILBOXES_OFF)
}

/** Refuses, as `unavailable`, while group reminders are switched off. */
export function requireGroupReminders(switches: Pick<FilesAndMessagesSwitches, 'groupReminders'> = filesSwitches()): void {
  if (!switches.groupReminders) throw new UserFacingError('unavailable', GROUP_REMINDERS_OFF)
}

/** Refuses, as `unavailable`, while onboarding checklists are switched off. */
export function requireOnboarding(switches: Pick<FilesAndMessagesSwitches, 'onboarding'> = filesSwitches()): void {
  if (!switches.onboarding) throw new UserFacingError('unavailable', ONBOARDING_OFF)
}

/** Refuses, as `unavailable`, while the app writes no letters. */
export function requireLetters(switches: Pick<FilesAndMessagesSwitches, 'clientFolders' | 'letters'> = filesSwitches()): void {
  if (!writesLetters(switches)) throw new UserFacingError('unavailable', LETTERS_OFF)
}
