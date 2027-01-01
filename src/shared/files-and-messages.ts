/**
 * The switches for client files, messages and onboarding (Phase 11,
 * docs/08_Client_Files_Messages_Onboarding.md; OD-146).
 *
 * Each stage is built and merged with its behaviour behind a switch that is
 * off, so today's behaviour is unchanged until the stage's own switch-on task
 * (with its Installer pass on real PCs) turns it on, as the several-PCs
 * switches are (src/shared/several-pcs.ts). Code a switch guards takes the
 * switch as a parameter rather than reading this file, so a test covers both
 * settings; only the calls that start guarded work read the constant.
 *
 * Block 11B's switch, `clientFolders`, stays off until P11.71; block 11C's,
 * `enquiries`, block 11D's, `mailboxes`, block 11E's, `groupReminders`, block
 * 11G's, `onboarding`, and block 11H's, `letters`, until that block's last task. The handlers read them through
 * src/main/files/switch.ts, and the page is told which switches are on through
 * the bridge (below). Each later block adds its own switch here.
 */
export interface FilesAndMessagesSwitches {
  /**
   * Client folders and tags (block 11B, 08 §5; OD-147): one plain folder for
   * each client in a place the practice chooses, the index of its files and
   * its scans, tags, the Files tab and the Files list, the sealed store for
   * identity documents, and backups that hold the folders. Off until P11.71
   * turns it on, after the Installer pass on a real Windows PC and a real Mac.
   */
  readonly clientFolders: boolean
  /**
   * Enquiries and the review list (block 11C, 08 §6; OD-151, OD-154): people
   * who have asked about the practice's services and are not clients, each
   * with a timeline and a folder, converted to a client once or erased; and
   * the messages from senders the app can't place, held encrypted until a
   * person decides. One switch for both, since neither is of use without the
   * other. Off until its switch-on task, after its own Installer pass. With
   * client folders off, or no place chosen for them, an enquiry has no folder
   * and the rest of it works.
   */
  readonly enquiries: boolean
  /**
   * Email in and out (block 11D, 08 §7; OD-150): the practice's mailboxes,
   * read once an hour while the app is open, what came and what was sent put
   * on the record of the client or the enquiry it is with, and emails sent
   * with files and answered from the app. It needs `enquiries`: what the app
   * can't place waits on the review list. With that switch off this one
   * changes nothing. Off until its switch-on task, after its own Installer
   * pass.
   */
  readonly mailboxes: boolean
  /**
   * Group reminders by email (block 11E, 08 §7.5; OD-152, OD-153): a person
   * picks a group of clients and a message, sees who gets it, and presses
   * Send once; each client gets an email of their own at a steady pace. It
   * needs neither of the others; with the mailboxes read as well, an email
   * that came back is shown as such. Off until its switch-on task, after its
   * own Installer pass.
   */
  readonly groupReminders: boolean
  /**
   * Onboarding a client (block 11G, 08 §9; OD-155): the checklist of a client
   * whose status is Onboarding, which holds them there until it is settled or
   * somebody overrides it with a reason, and whom to ask again. It needs none
   * of the others; with client folders a step can have files, and with the
   * mailboxes read, those that came are offered. Off until its switch-on task,
   * after its own Installer pass.
   */
  readonly onboarding: boolean
  /**
   * Proposals and letters (block 11H, 08 §10; OD-158): the practice's fee
   * table and wording, and the proposals, engagement letters and clearance
   * letters written from them. A letter is a file in a folder, so it needs
   * `clientFolders`: with that switch off this one changes nothing. With
   * `enquiries` a proposal can go to an enquiry, with `mailboxes` a letter's
   * file goes with its email, and with `onboarding` a letter settles its step.
   * Off until its switch-on task, after its own Installer pass.
   */
  readonly letters: boolean
  /**
   * Microsoft 365 mailboxes (block 11I, 08 §7.6; OD-150): a mailbox read
   * through Microsoft's own sign-in, beside those read by IMAP. It feeds the
   * same check, so it needs `mailboxes`, and through it `enquiries`: without
   * them this one changes nothing. Off until its switch-on task, after its own
   * Installer pass.
   */
  readonly microsoftMailboxes: boolean
}

export const FILES_AND_MESSAGES: FilesAndMessagesSwitches = Object.freeze({
  clientFolders: false,
  enquiries: false,
  mailboxes: false,
  groupReminders: false,
  onboarding: false,
  letters: false,
  microsoftMailboxes: false
})

/**
 * The source-only override that turns client folders on for one run:
 * AETERNA_CLIENT_FOLDERS=1. The main process reads it, and an installed copy
 * ignores it (src/main/files/switch.ts). A registry of the page's reads it
 * too when it is imported under Node, where no bridge tells it the switches
 * (src/renderer/src/lib/switches.ts).
 */
export const CLIENT_FOLDERS_OVERRIDE = 'AETERNA_CLIENT_FOLDERS'

/** The same, for enquiries and the review list: AETERNA_ENQUIRIES=1. */
export const ENQUIRIES_OVERRIDE = 'AETERNA_ENQUIRIES'

/** The same, for the mailboxes: AETERNA_MAILBOXES=1, with AETERNA_ENQUIRIES=1. */
export const MAILBOXES_OVERRIDE = 'AETERNA_MAILBOXES'

/** The same, for group reminders: AETERNA_GROUP_REMINDERS=1. */
export const GROUP_REMINDERS_OVERRIDE = 'AETERNA_GROUP_REMINDERS'

/** The same, for onboarding: AETERNA_ONBOARDING=1. */
export const ONBOARDING_OVERRIDE = 'AETERNA_ONBOARDING'

/** The same, for proposals and letters: AETERNA_LETTERS=1, with AETERNA_CLIENT_FOLDERS=1. */
export const LETTERS_OVERRIDE = 'AETERNA_LETTERS'

/** The same, for Microsoft 365 mailboxes: AETERNA_MICROSOFT_MAILBOXES=1, with AETERNA_MAILBOXES=1 and AETERNA_ENQUIRIES=1. */
export const MICROSOFT_MAILBOXES_OVERRIDE = 'AETERNA_MICROSOFT_MAILBOXES'

/** Which variable turns which switch on, for a copy run from source. */
export const SWITCH_OVERRIDES: Readonly<Record<keyof FilesAndMessagesSwitches, string>> = Object.freeze({
  clientFolders: CLIENT_FOLDERS_OVERRIDE,
  enquiries: ENQUIRIES_OVERRIDE,
  mailboxes: MAILBOXES_OVERRIDE,
  groupReminders: GROUP_REMINDERS_OVERRIDE,
  onboarding: ONBOARDING_OVERRIDE,
  letters: LETTERS_OVERRIDE,
  microsoftMailboxes: MICROSOFT_MAILBOXES_OVERRIDE
})

/** Every switch's name, in the order they are told. */
export const SWITCH_NAMES = ['clientFolders', 'enquiries', 'mailboxes', 'groupReminders', 'onboarding', 'letters', 'microsoftMailboxes'] as const satisfies ReadonlyArray<keyof FilesAndMessagesSwitches>

/**
 * How the main process tells the page's process which switches are on: one
 * argument added to that process's own argument list when the window is made
 * (webPreferences.additionalArguments), `--aeterna-switches=clientFolders`,
 * the names that are on with commas between them, and nothing after the `=`
 * when none is. The preload reads it (src/preload/index.ts) and gives the
 * page `info.switches`, so the page's registries show a block's screens
 * exactly when the main process serves them.
 *
 * It tells the page what to show and decides nothing: the main process
 * refuses every channel of a block whose switch is off, whatever a page was
 * told.
 */
export const SWITCHES_ARGUMENT = '--aeterna-switches='

/** Whether the app reads mailboxes: its switch is on, and so is the review list's, where what it can't place waits. */
export const readsMailboxes = (switches: Pick<FilesAndMessagesSwitches, 'enquiries' | 'mailboxes'>): boolean => switches.enquiries && switches.mailboxes

/** Whether it reads those of Microsoft 365 too. */
export const readsMicrosoft = (switches: Pick<FilesAndMessagesSwitches, 'enquiries' | 'mailboxes' | 'microsoftMailboxes'>): boolean => readsMailboxes(switches) && switches.microsoftMailboxes

/** Whether the app writes proposals and letters: its switch is on, and so are the client folders their files go to. */
export const writesLetters = (switches: Pick<FilesAndMessagesSwitches, 'clientFolders' | 'letters'>): boolean => switches.clientFolders && switches.letters

/** The argument that tells these switches. */
export function switchesArgument(switches: FilesAndMessagesSwitches): string {
  return SWITCHES_ARGUMENT + SWITCH_NAMES.filter((name) => switches[name]).join(',')
}

/**
 * The switches an argument list tells: on for each name the last such
 * argument holds, off for every other, and all off without the argument. A
 * name it doesn't know is ignored.
 */
export function switchesFromArguments(args: readonly string[]): FilesAndMessagesSwitches {
  const told = [...args].reverse().find((arg) => typeof arg === 'string' && arg.startsWith(SWITCHES_ARGUMENT))
  const on = new Set(told ? told.slice(SWITCHES_ARGUMENT.length).split(',').map((name) => name.trim()) : [])
  return Object.freeze(Object.fromEntries(SWITCH_NAMES.map((name) => [name, on.has(name)])) as unknown as FilesAndMessagesSwitches)
}
