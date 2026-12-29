/**
 * The Licence Desk's contract (docs/04_TRD.md §12.9): each action as data, and
 * what the window and the main process say to each other. For Bitopi only: the
 * Desk never ships inside AETERNA CRM.
 *
 * Nothing here imports from Node or Electron, so the window can import it.
 *
 * An action is one command of the vendor's licence tool
 * (tools/licence-generator/commands.ts). A field's `name` is that command's
 * option of the same name; the one field of kind `key` is what the command
 * takes without a name. The service (service.ts) passes the tool only the
 * fields an action lists here.
 */

/** The fewest characters a new passphrase may have: the tool's own rule (vault.ts, MIN_PASSPHRASE_LENGTH). */
export const MIN_PASSPHRASE = 12

export type ActionId = 'setup' | 'issue' | 'renew' | 'replace' | 'withdraw' | 'show' | 'clock-reset' | 'hmrc-block' | 'check' | 'trust-file'

/** What must be typed, and is never kept, before an action runs. */
export type Secret = 'none' | 'passphrase' | 'new-passphrase' | 'passphrase-and-hmrc-secret'

export interface Field {
  name: string
  label: string
  /** `key` is a box for a whole key or HMRC block; `tick` is a switch with no value. */
  kind: 'text' | 'date' | 'number' | 'key' | 'tick'
  required: boolean
  help?: string
}

export interface Action {
  id: ActionId
  /** The licence tool's command. */
  command: string
  /** Its name in the list of pages. */
  nav: string
  title: string
  intro: string
  fields: readonly Field[]
  secret: Secret
  /** The button's words: what happens when it is pressed. */
  submit: string
  /** Whether it adds to the register or the folder, so the list is read again afterwards. */
  changes: boolean
}

/** Said under every Licence number box: the list's own way of writing a number is taken (service.ts). */
const AS_LISTED = 'Write it as the list shows it. If two signing keys have issued the same number, put the signing key first: 0/000012.'
const SERIAL_HELP = `The number of any of the firm’s licences. ${AS_LISTED}`
const TERM: Field = { name: 'term', label: 'Term', kind: 'text', required: false, help: 'Leave empty for 12 months. Or write, for example, 1y, 6m or 30d.' }
const REFERENCE: Field = { name: 'reference', label: 'Reference', kind: 'text', required: false, help: 'An invoice number, say. It goes in the register.' }

export const ACTIONS: readonly Action[] = [
  {
    id: 'issue',
    command: 'issue',
    nav: 'New licence',
    title: 'Issue a licence to a new firm',
    intro: 'For a firm that has no licence yet. A firm that already has one is renewed instead.',
    fields: [
      { name: 'firm', label: 'Firm’s name', kind: 'text', required: true, help: 'Exactly as it should show in the app, on reports and on exports.' },
      TERM,
      { name: 'starts', label: 'First day covered', kind: 'date', required: false, help: 'Leave empty for today.' },
      { name: 'machine', label: 'Machine code', kind: 'text', required: false, help: 'Only to lock the key to one computer: the code on the firm’s Licence screen.' },
      REFERENCE,
      { name: 'new-account', label: 'This is a different firm that has the same name as one in the register', kind: 'tick', required: false }
    ],
    secret: 'passphrase',
    submit: 'Issue licence',
    changes: true
  },
  {
    id: 'renew',
    command: 'renew',
    nav: 'Renew',
    title: 'Renew a firm’s licence',
    intro: 'Adds a term for a firm that already has a licence. The new term starts the day after the current one ends, or today if that day has passed, so paying early never loses time.',
    fields: [
      { name: 'serial', label: 'Licence number', kind: 'number', required: true, help: SERIAL_HELP },
      TERM,
      { name: 'starts', label: 'First day covered', kind: 'date', required: false, help: 'Leave empty to follow the rule above.' },
      REFERENCE
    ],
    secret: 'passphrase',
    submit: 'Issue renewal',
    changes: true
  },
  {
    id: 'replace',
    command: 'replace',
    nav: 'Change of name',
    title: 'Replace a licence under a new name',
    intro: 'For a firm that changes its name, or a practice that is sold. The new key covers the same dates, with no extra time, and the old key is withdrawn.',
    fields: [
      { name: 'serial', label: 'Licence number', kind: 'number', required: true, help: `The licence to replace. ${AS_LISTED}` },
      { name: 'firm', label: 'Firm’s new name', kind: 'text', required: true, help: 'Exactly as it should show in the app, on reports and on exports.' },
      REFERENCE
    ],
    secret: 'passphrase',
    submit: 'Issue replacement',
    changes: true
  },
  {
    id: 'withdraw',
    command: 'revoke',
    nav: 'Withdraw',
    title: 'Withdraw a licence',
    intro: 'For a refund, or a key that leaked. The key stops working on the firm’s PCs once they install a release built with a trust file saved after this.',
    fields: [
      { name: 'serial', label: 'Licence number', kind: 'number', required: true, help: `The licence to withdraw. ${AS_LISTED}` },
      { name: 'reason', label: 'Reason', kind: 'text', required: true, help: 'Refund, leaked, issued in error. It goes in the register.' }
    ],
    secret: 'none',
    submit: 'Withdraw licence',
    changes: true
  },
  {
    id: 'show',
    command: 'show',
    nav: 'Send a key again',
    title: 'Show a key and its message again',
    intro: 'For a firm that lost its key. A new or extra PC needs nothing new: the firm enters the same key. Nothing is issued here.',
    fields: [{ name: 'serial', label: 'Licence number', kind: 'number', required: true, help: SERIAL_HELP }],
    secret: 'none',
    submit: 'Show key',
    changes: false
  },
  {
    id: 'clock-reset',
    command: 'clock-reset',
    nav: 'Clock reset',
    title: 'Issue a clock reset key',
    intro: 'For a PC whose clock ran far ahead and has been put right. The key works on that PC only.',
    fields: [
      { name: 'machine', label: 'Machine code', kind: 'text', required: true, help: 'The code on the firm’s Licence screen, 14 characters, like ABCDE-FGHJK-MNPQ.' },
      { name: 'serial', label: 'Licence number', kind: 'number', required: false, help: `One of the firm’s licences, so that the register names the firm. ${AS_LISTED}` },
      REFERENCE
    ],
    secret: 'passphrase',
    submit: 'Issue clock reset key',
    changes: true
  },
  {
    id: 'hmrc-block',
    command: 'hmrc-secret',
    nav: 'HMRC block',
    title: 'Issue an HMRC block',
    intro: 'Seals the production HMRC client secret to one firm’s licence key. The secret is never kept: the register records only the licence and the generation.',
    fields: [
      { name: 'serial', label: 'Licence number', kind: 'number', required: true, help: `The licence the block goes with. ${AS_LISTED}` },
      { name: 'generation', label: 'Generation', kind: 'number', required: true, help: '1 for the first secret. One more each time the secret is changed at the HMRC Developer Hub.' }
    ],
    secret: 'passphrase-and-hmrc-secret',
    submit: 'Issue HMRC block',
    changes: true
  },
  {
    id: 'check',
    command: 'verify',
    nav: 'Check a key',
    title: 'Check a key or an HMRC block',
    intro: 'Says which firm and which days a key carries, and whether it was withdrawn. For an HMRC block it says the licence and the generation, never the secret.',
    fields: [
      { name: 'key', label: 'Key or HMRC block', kind: 'key', required: true, help: 'Paste the whole key. Spaces, dashes and line breaks don’t matter.' },
      { name: 'machine', label: 'Machine code', kind: 'text', required: false, help: 'Only for a key that is locked to one computer.' }
    ],
    secret: 'none',
    submit: 'Check',
    changes: false
  },
  {
    id: 'setup',
    command: 'init',
    nav: 'Signing key',
    title: 'Create a signing key',
    intro:
      'Every licence key is signed with Bitopi’s signing key. This makes one in the licensing folder, sealed with a passphrase. Do it once. ' +
      'Then back up the folder and the passphrase, separately, and save the trust file. To replace a key that may have leaked, create the next number.',
    fields: [{ name: 'key-id', label: 'Signing key number', kind: 'number', required: false, help: 'Leave empty for 0, the first key.' }],
    secret: 'new-passphrase',
    submit: 'Create signing key',
    changes: true
  },
  {
    id: 'trust-file',
    command: 'trust-file',
    nav: 'Trust file',
    title: 'Save the trust file',
    intro:
      'The trust file, public-keys.ts, holds the public half of each signing key and the list of withdrawn keys. ' +
      'Save it over src/main/licence/public-keys.ts in the app’s source before every release, so that the release accepts new keys and refuses withdrawn ones.',
    fields: [],
    secret: 'none',
    submit: 'Save trust file…',
    changes: false
  }
]

/** One action sent from the window. */
export interface RunRequest {
  action: ActionId
  /** The action's fields by name: text as typed, a tick as true. */
  values: Readonly<Record<string, string | boolean>>
  passphrase?: string
  /** A new passphrase is typed twice. */
  passphraseAgain?: string
  hmrcSecret?: string
  hmrcSecretAgain?: string
}

/**
 * What the tool printed (`output`), with the message for the firm and the key
 * picked out and `summary` the rest of it (all of it, when there is no
 * message); or why nothing was done.
 */
export type RunResult = { ok: true; output: string; summary: string; message: string | null; key: string | null } | { ok: false; error: string }

export interface DeskStatus {
  /** The licensing folder: the signing keys and the register. */
  home: string
  /** The signing keys in it, by number. */
  signingKeys: readonly number[]
  /** How many lines the register holds, or why it can't be trusted. */
  register: { ok: true; lines: number } | { ok: false; error: string }
  version: string
}

export type RowState = 'current' | 'starts-later' | 'ended' | 'withdrawn'

/** One line of the list: a key issued, or an HMRC block issued. */
export interface LicenceRow {
  id: string
  /** The licence's number as the tool writes it. */
  label: string
  serial: number
  keyId: number
  kind: 'licence' | 'clock-reset' | 'hmrc-block' | 'older-format'
  firm: string
  /** The days it covers, or what else it is, in words. */
  covers: string
  machineCode: string | null
  reference: string | null
  state: RowState | null
  /** Why it was withdrawn, when it was. */
  withdrawn: string | null
}

export type LicenceList = { ok: true; rows: readonly LicenceRow[] } | { ok: false; error: string }

/** window.desk: everything the window can ask the main process for. */
export interface DeskBridge {
  status(): Promise<DeskStatus>
  licences(): Promise<LicenceList>
  run(request: RunRequest): Promise<RunResult>
  /** Asks for another licensing folder; null when nothing was chosen. */
  chooseFolder(): Promise<DeskStatus | null>
  /** Asks where to save public-keys.ts; null when nothing was chosen. */
  saveTrustFile(): Promise<RunResult | null>
  copy(text: string): Promise<void>
  openFolder(): Promise<void>
}

export const CHANNELS = {
  status: 'desk:status',
  licences: 'desk:licences',
  run: 'desk:run',
  chooseFolder: 'desk:choose-folder',
  saveTrustFile: 'desk:save-trust-file',
  copy: 'desk:copy',
  openFolder: 'desk:open-folder'
} as const
