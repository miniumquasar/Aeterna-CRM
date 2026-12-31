/**
 * The messages domain's vocabularies and the small rules that go with them,
 * for both processes (block 11C; docs/08_Client_Files_Messages_Onboarding.md
 * §6 and §7.3; OD-151): the channels a held message can come by, what can
 * become of it and of its files, one key for one sender, which files are
 * programs and are never saved or opened, how long a held message is kept,
 * and the limits. Pure, with no channels: the shapes and the channels stay in
 * the contract (src/shared/contracts/messages.ts).
 *
 * A message is held when the app can't place its sender. It waits, encrypted,
 * until a person makes an enquiry of it, attaches it to a client or an
 * enquiry, blocks its sender or dismisses it. Block 11C holds the messages a
 * person adds by hand; the mailboxes (block 11D) and the WhatsApp link (block
 * 11F) feed the same list.
 */
import { whatsappNumber } from './comms'

// ── A message ───────────────────────────────────────────────────────────────

/** What a message can come by. */
export const MESSAGE_CHANNELS = ['email', 'whatsapp'] as const
export type MessageChannel = (typeof MESSAGE_CHANNELS)[number]

export const MESSAGE_CHANNEL_LABELS: Record<MessageChannel, string> = { email: 'Email', whatsapp: 'WhatsApp' }

export function isMessageChannel(value: unknown): value is MessageChannel {
  return typeof value === 'string' && (MESSAGE_CHANNELS as readonly string[]).includes(value)
}

/**
 * What has become of a message:
 *   held       waiting for a person
 *   filed      attached to a client or an enquiry, whose timeline has its text
 *   dismissed  nothing of it is kept but its channel and its outside id, so
 *              that reading the same mailbox again doesn't bring it back
 */
export const MESSAGE_STATES = ['held', 'filed', 'dismissed'] as const
export type MessageState = (typeof MESSAGE_STATES)[number]

/** How the app came by it. */
export const MESSAGE_SOURCES = ['hand', 'mailbox', 'whatsapp'] as const
export type MessageSource = (typeof MESSAGE_SOURCES)[number]

/**
 * What has become of a file that came with a message:
 *   held     encrypted, waiting with its message
 *   kept     encrypted still, with the enquiry its message was attached to
 *   filed    in a folder, or a stored document of a client's
 *   refused  a program or a script: named on the message, and never given out
 */
export const MESSAGE_FILE_STATES = ['held', 'kept', 'filed', 'refused'] as const
export type MessageFileState = (typeof MESSAGE_FILE_STATES)[number]

// ── Its sender ──────────────────────────────────────────────────────────────

/**
 * Why a message that was read from a mailbox waits for a person (block 11D):
 *
 *   unknown     nobody the practice knows has the sender's address
 *   several     more than one client or enquiry has it
 *   folder      it is somebody's, but a file of it couldn't be put in their folder
 *   too_large   it is too large to take in: only its heading was read
 *   unreadable  it couldn't be read whole: it names no sender, or a file of it
 *               couldn't be kept
 */
export const MESSAGE_WAITS = ['unknown', 'several', 'folder', 'too_large', 'unreadable'] as const
export type MessageWait = (typeof MESSAGE_WAITS)[number]

/** What a file of a message is: one that came with it, or the email itself as it came. */
export const MESSAGE_PARTS = ['file', 'email'] as const
export type MessagePart = (typeof MESSAGE_PARTS)[number]

/** What the app does with a sender's next message: `client`, offer that client first; `blocked`, don't store it. */
export const SENDER_RULES = ['client', 'blocked'] as const
export type SenderRule = (typeof SENDER_RULES)[number]

/** An address as people write one, with or without a name before it: 'Ann Lee <ann@example.com>' gives 'ann@example.com'. */
const ADDRESS = /^[^\s@<>()",;:]+@[^\s@<>()",;:]+\.[^\s@<>()",;:]+$/

/**
 * One key for one sender, however the address or the number was written, or
 * null when it is neither: an email address in small letters without a name
 * or brackets; a telephone number as digits with its country code, a UK one
 * written 07…, 0044… or +44… alike. Matching, remembering and blocking all go
 * by it. Two addresses that differ only by dots or a '+' part are two senders:
 * whether they are one person is the mail provider's rule, not the app's.
 */
export function senderKey(channel: MessageChannel, sender: string | null | undefined): string | null {
  const text = (sender ?? '').normalize('NFKC').trim()
  if (channel === 'whatsapp') return whatsappNumber(text)
  const inBrackets = /<([^<>]*)>\s*$/.exec(text)?.[1] ?? text
  const address = inBrackets.trim().toLowerCase()
  return ADDRESS.test(address) ? address : null
}

// ── Its files ───────────────────────────────────────────────────────────────

/**
 * The endings of programs, scripts, installers, shortcuts and disk images, on
 * Windows and the Mac. A file with one is never saved to a folder, opened or
 * given out: it is named on its message and goes when the message is decided.
 */
export const PROGRAM_ENDINGS: ReadonlySet<string> = new Set(
  (
    'exe com scr pif cpl msi msp mst msix msixbundle appx appxbundle application appref-ms gadget dll sys ocx xll jar ' +
    'bat cmd ps1 ps1xml psm1 psd1 ps2 vb vbe vbs js jse mjs ws wsf wsh wsc sct hta msc msh reg inf ' +
    'lnk url scf desktop library-ms search-ms searchconnector-ms settingcontent-ms diagcab theme chm hlp ' +
    'iso img vhd vhdx dmg pkg mpkg app command sh bash zsh csh ksh tool scpt scptd applescript workflow terminal action prefpane ' +
    'webloc fileloc inetloc apk ipa deb rpm run bin'
  ).split(' ')
)

/**
 * Whether a file's name says it is a program, a script or a shortcut. The
 * name is read as Windows would: dots and spaces after the ending don't
 * count, nor does anything after a colon.
 */
export function isProgramFile(fileName: string): boolean {
  const name = fileName.replace(/:.*$/s, '').replace(/[.\s]+$/u, '').toLowerCase()
  const dot = name.lastIndexOf('.')
  return dot >= 0 && PROGRAM_ENDINGS.has(name.slice(dot + 1).trim())
}

// ── How long it is kept, and its limits ─────────────────────────────────────

/** How many days a held message waits before it is deleted: 90 to start with, and a partner may change it. */
export const HELD_MESSAGE_DAYS = { usual: 90, min: 7, max: 365 } as const

/** A text is as long as a client's communication may be, which it becomes. */
export const MESSAGE_LIMITS = {
  senderName: 200,
  senderAddress: 254,
  subject: 300,
  body: 100_000,
  files: 50
} as const
