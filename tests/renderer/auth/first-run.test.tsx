// @vitest-environment jsdom
/**
 * The first-run question (07 §41, as §56.1 changes it): with the
 * firstRunChoice switch on, a PC where nobody can sign in and no firm is
 * saved is asked first whether the practice already uses AETERNA CRM. Yes
 * opens the restore dialog; No starts the wizard at Firm details, either as
 * it stands or with Import straight after the first partner. Off, and once a
 * firm is saved or someone can sign in, the wizard is as it was. Only what is
 * built is offered: nothing for a shared folder or a network share.
 *
 * The fake bridge keeps a small practice (firm saved or not, a partner or
 * not), and the host reads auth.status as App.tsx does, so the wizard sees
 * the partner arrive as it would in the app.
 *
 * With the networkFolders switch on (off until P9.59, so the tests tell the
 * wizard), Yes also offers From the practice's network folder (way 2,
 * 07 §56.3, P9.57): data.chooseNetworkFolder with purpose 'open' and no
 * question first, every button off while it runs; a refusal or an error
 * with Choose another folder; an empty folder; the chooser cancelled; and
 * the restart. Its words stay on the first run, not question 2. Made-up
 * folders, PCs and people only.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { act, cleanup, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { AuthStatus, FirmDetails, SetupStatus, SetupStepId } from '@shared/contracts/auth'
import { SETUP_STEP_IDS } from '@shared/domain/auth'
import type { ImportStatus } from '@shared/contracts/import'
import type { DataFolderLocation, NetworkFolderChoice } from '@shared/contracts/system'
import { SEVERAL_PCS } from '@shared/several-pcs'
import { ConfirmHost } from '@renderer/components/layout/ConfirmHost'
import { useApiQuery } from '@renderer/lib/api'
import { SetupWizard } from '@renderer/screens/setup/SetupWizard'
import { callsTo, installBridge, ok, refuse, renderWithApp, type Answer, type FakeBridge } from './kit'

const FIRM: FirmDetails = {
  name: 'Alder & Birch LLP',
  tradingName: null,
  addressLine1: null,
  addressLine2: null,
  town: null,
  county: null,
  postcode: null,
  country: 'United Kingdom',
  email: null,
  phone: null,
  website: null,
  companyNumber: null,
  vatNumber: null,
  utr: null,
  payeRef: null,
  updatedAt: '2026-11-16T09:00:00.000Z'
}

const NOT_IMPORTED: ImportStatus = { imported: false, latest: null, batches: [], clients: { total: 0, imported: 0 }, can: { preview: true, commit: true } }

/** A new installation's practice, as the main process reports it (src/main/auth/setup.ts, setup-state.ts). */
function practice(start: { firm?: boolean; partner?: boolean } = {}): FakeBridge {
  const state: { firm: FirmDetails | null; partner: boolean; position: SetupStepId | null } = { firm: start.firm ? FIRM : null, partner: !!start.partner, position: null }
  const auth = (): AuthStatus =>
    state.partner
      ? { setupNeeded: false, setupComplete: false, signedIn: true, actor: { id: 1, username: 'pat.partner', name: 'Pat Partner', role: 'partner' }, firmName: state.firm?.name ?? null }
      : { setupNeeded: true, setupComplete: false, signedIn: false, actor: null, firmName: state.firm?.name ?? null }
  const setup = (): SetupStatus => ({
    complete: false,
    firstRun: !state.partner,
    firm: state.firm,
    resumeAt: state.partner ? (state.position ?? 'recovery') : state.firm ? 'partner' : 'firm',
    steps: SETUP_STEP_IDS.map((id) => ({ id, state: (id === 'firm' && state.firm) || (id === 'partner' && state.partner) ? 'done' : 'todo' }))
  })
  return installBridge({
    'auth.status': () => ok(auth()),
    'setup.status': () => ok(setup()),
    'setup.saveFirm': (req) => {
      state.firm = { ...FIRM, name: (req as { name: string }).name }
      return ok(setup())
    },
    'setup.createFirstPartner': () => {
      state.partner = true
      return ok(auth())
    },
    'setup.progress': (req) => {
      state.position = (req as { at: SetupStepId }).at
      return ok(setup())
    },
    'backup.chooseFile': () => ok(null),
    'import.status': () => ok(NOT_IMPORTED)
  })
}

/** The wizard as App.tsx shows it: with the status auth.status gives, read again when a step changes it. */
function Host({ firstRunChoice }: { firstRunChoice?: boolean }): JSX.Element | null {
  const auth = useApiQuery('auth.status', undefined)
  return auth.data ? <SetupWizard status={auth.data} firstRunChoice={firstRunChoice} /> : null
}

const QUESTION = 'Does your practice already use AETERNA CRM?'

const stepTitle = async (title: string): Promise<HTMLElement> => screen.findByRole('heading', { level: 2, name: title })
const stepList = (): string[] =>
  within(screen.getByRole('list', { name: 'Setup steps' }))
    .getAllByRole('listitem')
    .map((li) => li.querySelector('span.block')?.textContent ?? '')

async function createFirstPartner(user: ReturnType<typeof userEvent.setup>): Promise<void> {
  await user.type(await screen.findByTestId('setup-partner-name'), 'Pat Partner')
  await user.type(screen.getByTestId('setup-partner-password'), 'kettle orchard lantern')
  await user.type(screen.getByTestId('setup-partner-confirm'), 'kettle orchard lantern')
  await user.click(screen.getByRole('button', { name: 'Create partner account' }))
}

afterEach(() => {
  cleanup()
  delete window.aeterna
  window.localStorage.clear()
})

describe('the first-run question', () => {
  it('is asked with the switch on, before any step', async () => {
    practice()
    renderWithApp(<Host firstRunChoice />)
    const question = await screen.findByTestId('first-run')
    expect(within(question).getByRole('heading', { level: 2, name: QUESTION })).toBeTruthy()
    expect(within(question).getByTestId('first-run-restore').textContent).toBe('From a backup file')
    expect(within(question).getByTestId('first-run-new').textContent).toBe('Start a new practice')
    expect(within(question).getByTestId('first-run-new-import').textContent).toBe('Start a new practice and bring in our workbook')
    expect(within(question).getByText(/For replacing a PC, or for a second PC that only needs to look\./)).toBeTruthy()
    // The question is not a step: no step list, no "Step n of 7", no firm form yet.
    expect(screen.queryByRole('list', { name: 'Setup steps' })).toBeNull()
    expect(screen.queryByText(/^Step \d of \d$/)).toBeNull()
    expect(screen.queryByTestId('setup-firm-name')).toBeNull()
  })

  it('is not asked with the switch off: the wizard opens at Firm details as before', async () => {
    practice()
    renderWithApp(<Host firstRunChoice={false} />)
    await stepTitle('Firm details')
    expect(screen.getByText('Step 1 of 7')).toBeTruthy()
    expect(await screen.findByTestId('setup-firm-name')).toBeTruthy()
    expect(screen.getByTestId('restore-offer')).toBeTruthy()
    expect(screen.queryByTestId('first-run')).toBeNull()
    expect(screen.queryByText(QUESTION)).toBeNull()
  })

  it('follows the switch when the wizard is not told otherwise', async () => {
    practice()
    renderWithApp(<Host />)
    if (SEVERAL_PCS.firstRunChoice) {
      await screen.findByTestId('first-run')
      expect(screen.queryByTestId('setup-firm-name')).toBeNull()
    } else {
      await stepTitle('Firm details')
      expect(screen.queryByTestId('first-run')).toBeNull()
    }
  })

  it('No: Start a new practice shows Firm details, with the steps in their usual order', async () => {
    practice()
    renderWithApp(<Host firstRunChoice />)
    const user = userEvent.setup()
    await user.click(await screen.findByTestId('first-run-new'))
    await stepTitle('Firm details')
    expect(screen.getByText('Step 1 of 7')).toBeTruthy()
    expect(await screen.findByTestId('setup-firm-name')).toBeTruthy()
    expect(stepList()).toEqual(['Firm details', 'First partner', 'Recovery sheet', 'Vault passphrase', 'Trial or licence', 'Import', 'Ready'])
    // The backup domain's offer stays under the steps while nobody can sign in.
    expect(screen.getByTestId('restore-offer')).toBeTruthy()
    expect(screen.queryByTestId('first-run')).toBeNull()
  })

  it('Yes: From a backup file opens the restore dialog for a new PC, and Cancel comes back to the question', async () => {
    const bridge = practice()
    renderWithApp(<Host firstRunChoice />)
    const user = userEvent.setup()
    await user.click(await screen.findByTestId('first-run-restore'))
    const dialog = await screen.findByRole('dialog', { name: 'Restore from a backup' })
    expect(within(dialog).getByText('Bring the practice onto this computer from a backup made on another one, with the key from its recovery sheet.')).toBeTruthy()
    await user.click(within(dialog).getByTestId('restore-choose-file'))
    await waitFor(() => expect(callsTo(bridge, 'backup.chooseFile')).toHaveLength(1))
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(screen.getByTestId('first-run')).toBeTruthy()
    expect(screen.queryByTestId('setup-firm-name')).toBeNull()
    expect(callsTo(bridge, 'setup.saveFirm')).toEqual([])
  })

  it('No, with the workbook: Firm details first, then Import as soon as the first partner exists', async () => {
    const bridge = practice()
    renderWithApp(<Host firstRunChoice />)
    const user = userEvent.setup()
    await user.click(await screen.findByTestId('first-run-new-import'))

    await stepTitle('Firm details')
    expect(screen.getByText('Step 1 of 7')).toBeTruthy()
    expect(stepList()).toEqual(['Firm details', 'First partner', 'Import', 'Recovery sheet', 'Vault passphrase', 'Trial or licence', 'Ready'])
    await user.type(await screen.findByTestId('setup-firm-name'), 'Alder & Birch LLP')
    await user.click(screen.getByRole('button', { name: 'Continue' }))

    await stepTitle('First partner')
    expect(callsTo(bridge, 'setup.saveFirm')).toHaveLength(1)
    expect(screen.getByText('Step 2 of 7')).toBeTruthy()
    await createFirstPartner(user)

    await stepTitle('Import')
    expect(callsTo(bridge, 'setup.createFirstPartner')).toHaveLength(1)
    // The partner is signed in now: the steps before it are done, and the restore offer has gone.
    await waitFor(() => expect(screen.queryByTestId('restore-offer')).toBeNull())
    expect(screen.getByText('Step 3 of 7')).toBeTruthy()
    expect(screen.queryByTestId('first-run')).toBeNull()
    expect(callsTo(bridge, 'setup.progress')).toEqual([])

    // Skipping it carries on at the Recovery sheet, and only that is recorded as where the wizard is.
    await user.click(await screen.findByRole('button', { name: 'Skip for now' }))
    await stepTitle('Recovery sheet')
    expect(screen.getByText('Step 4 of 7')).toBeTruthy()
    await waitFor(() => expect(callsTo(bridge, 'setup.progress')).toEqual([{ at: 'recovery' }]))
  })

  it('is not asked once the firm is saved (a restart part-way through): the wizard carries on at the first partner', async () => {
    practice({ firm: true })
    renderWithApp(<Host firstRunChoice />)
    await stepTitle('First partner')
    expect(screen.getByText('Step 2 of 7')).toBeTruthy()
    expect(screen.queryByTestId('first-run')).toBeNull()
    expect(screen.queryByText(QUESTION)).toBeNull()
  })

  it('is not asked once someone can sign in (setupNeeded false)', async () => {
    practice({ firm: true, partner: true })
    renderWithApp(<Host firstRunChoice />)
    await stepTitle('Recovery sheet')
    expect(screen.getByText('Step 3 of 7')).toBeTruthy()
    expect(screen.queryByTestId('first-run')).toBeNull()
    expect(screen.queryByText(QUESTION)).toBeNull()
  })

  it('offers nothing for a shared folder or a network share, not even switched off', async () => {
    practice()
    renderWithApp(<Host firstRunChoice />)
    const question = await screen.findByTestId('first-run')
    const page = document.body.textContent ?? ''
    for (const absent of [/shared folder/i, /network/i, /OneDrive/i, /iCloud/i, /host PC/i]) expect(page).not.toMatch(absent)
    const buttons = within(question).getAllByRole('button')
    expect(buttons.map((b) => b.getAttribute('data-testid'))).toEqual(['first-run-restore', 'first-run-new', 'first-run-new-import'])
    for (const b of buttons) {
      expect((b as HTMLButtonElement).disabled).toBe(false)
      expect(b.getAttribute('aria-disabled')).not.toBe('true')
    }
  })
})

// ── Yes: From the practice's network folder (way 2, P9.57) ──────────────────

const THIS_PC: DataFolderLocation = { root: 'C:\\Users\\Reception\\AppData\\Roaming\\AETERNA CRM', kind: 'local' }
const SHARE = '\\\\NAS-OFFICE\\practice\\AETERNA'
const RESTARTING: NetworkFolderChoice = { outcome: 'restarting', root: SHARE }
const IN_USE_MESSAGE = 'In use on PC-RECEPTION (Jane) since 09:12. One PC at a time can use the practice’s data.'
const IN_USE: NetworkFolderChoice = { outcome: 'refused', reason: 'in_use', message: IN_USE_MESSAGE }
const EMPTY_FOLDER: NetworkFolderChoice = { outcome: 'mismatch', token: 'token-empty-1', holdsPractice: false, root: '\\\\NAS-OFFICE\\empty' }

const FROM_THE_FOLDER = 'From the practice’s network folder'
const THE_FOLDER_LINE = 'For another of the practice’s PCs, when its data is in a shared network folder. One PC at a time can use it, and you type the key from the recovery sheet once on this PC.'
const NO_PRACTICE_IN_IT = 'There is no practice’s data in this folder. Choose the folder that holds it, or start a new practice.'
const RESTARTS_TO_OPEN = 'AETERNA CRM restarts to open the practice’s data.'
const QUESTION_BUTTONS = ['first-run-restore', 'first-run-network-folder', 'first-run-new', 'first-run-new-import']

/** A new installation on this PC, with data.chooseNetworkFolder's answers, one a call, in turn; the last one repeats. The chooser cancelled unless a test says otherwise. */
function networkPractice(choices: Answer[] = [() => ok(null)]): FakeBridge {
  let turn = 0
  return installBridge({
    'auth.status': () => ok({ setupNeeded: true, setupComplete: false, signedIn: false, actor: null, firmName: null } satisfies AuthStatus),
    'setup.status': () => ok({ complete: false, firstRun: true, firm: null, resumeAt: 'firm', steps: SETUP_STEP_IDS.map((id) => ({ id, state: 'todo' as const })) } satisfies SetupStatus),
    'data.location': () => ok(THIS_PC),
    'data.chooseNetworkFolder': (req) => choices[Math.min(turn++, choices.length - 1)](req),
    'backup.chooseFile': () => ok(null)
  })
}

/** An answer held until the test lets it go: the call is still running until then. */
function held<T>(): { answer: Answer; release: (value: T) => void } {
  let release: (value: T) => void = () => undefined
  const answer = new Promise<unknown>((resolve) => {
    release = (value) => resolve(ok(value))
  })
  return { answer: () => answer, release: (value) => release(value) }
}

/** The wizard as App.tsx shows it, told the networkFolders switch, with the confirmation host App mounts once (so a question would show). */
function NetworkHost({ networkFolders }: { networkFolders: boolean }): JSX.Element {
  const auth = useApiQuery('auth.status', undefined)
  return (
    <>
      {auth.data && <SetupWizard status={auth.data} firstRunChoice networkFolders={networkFolders} />}
      <ConfirmHost />
    </>
  )
}

const folderButton = (): HTMLButtonElement => screen.getByTestId('first-run-network-folder') as HTMLButtonElement

/** Every button of the first-run question is off (or on). */
function expectQuestionButtons(off: boolean): void {
  for (const id of QUESTION_BUTTONS) expect((screen.getByTestId(id) as HTMLButtonElement).disabled).toBe(off)
}

describe('the first-run question: Yes, from the practice’s network folder', () => {
  it('is offered under Yes with the networkFolders switch on, beside the backup file, and nothing for ways 3 and 4', async () => {
    const bridge = networkPractice()
    renderWithApp(<NetworkHost networkFolders />)
    const question = await screen.findByTestId('first-run')
    expect(within(question).getByRole('heading', { level: 2, name: QUESTION })).toBeTruthy()
    const yes = within(question).getByRole('region', { name: 'Yes: bring it onto this PC' })
    expect(within(yes).getByText('Where is it?')).toBeTruthy()
    expect(within(yes).getByTestId('first-run-restore').textContent).toBe('From a backup file')
    expect(within(yes).getByTestId('first-run-network-folder').textContent).toBe(FROM_THE_FOLDER)
    expect(within(yes).getByText(THE_FOLDER_LINE)).toBeTruthy()
    expect(within(yes).getByText(/For replacing a PC, or for a second PC that only needs to look\./)).toBeTruthy()
    expect(within(question).getAllByRole('button').map((b) => b.getAttribute('data-testid'))).toEqual(QUESTION_BUTTONS)
    expectQuestionButtons(false)
    const page = document.body.textContent ?? ''
    for (const absent of [/OneDrive/i, /iCloud/i, /host PC/i, /practice’s host/i]) expect(page).not.toMatch(absent)
    expect(within(question).queryByRole('alert')).toBeNull()
    expect(callsTo(bridge, 'data.chooseNetworkFolder')).toEqual([])
  })

  it('is absent with the switch off: Yes offers only the backup file, and where the data is is never read', async () => {
    const bridge = networkPractice()
    renderWithApp(<NetworkHost networkFolders={false} />)
    const question = await screen.findByTestId('first-run')
    expect(screen.queryByTestId('first-run-network-folder')).toBeNull()
    expect(screen.queryByText(FROM_THE_FOLDER)).toBeNull()
    expect(within(question).getAllByRole('button').map((b) => b.getAttribute('data-testid'))).toEqual(['first-run-restore', 'first-run-new', 'first-run-new-import'])
    expect(document.body.textContent ?? '').not.toMatch(/network/i)

    // Yes opens the restore dialog as today.
    const user = userEvent.setup()
    await user.click(screen.getByTestId('first-run-restore'))
    expect(await screen.findByRole('dialog', { name: 'Restore from a backup' })).toBeTruthy()
    expect(callsTo(bridge, 'data.location')).toEqual([])
    expect(callsTo(bridge, 'data.chooseNetworkFolder')).toEqual([])
  })

  it('calls data.chooseNetworkFolder with purpose open, asking nothing first, with every button off while it runs, then says it restarts', async () => {
    const running = held<NetworkFolderChoice>()
    const bridge = networkPractice([running.answer])
    renderWithApp(<NetworkHost networkFolders />)
    const user = userEvent.setup()
    await screen.findByTestId('first-run')
    await user.click(folderButton())
    await waitFor(() => expect(callsTo(bridge, 'data.chooseNetworkFolder')).toEqual([{ purpose: 'open' }]))
    expect(screen.queryByRole('alertdialog')).toBeNull()
    expectQuestionButtons(true)
    expect(folderButton().getAttribute('aria-busy')).toBe('true')
    expect(screen.queryByText(RESTARTS_TO_OPEN)).toBeNull()

    await act(async () => running.release(RESTARTING))
    expect(await screen.findByText(RESTARTS_TO_OPEN)).toBeTruthy()
    expect(screen.getByText(SHARE)).toBeTruthy()
    expectQuestionButtons(true)
    expect(folderButton().getAttribute('aria-busy')).toBeNull()
    // Nothing more is asked or called: the main process relaunches the app into the folder.
    expect(screen.queryByRole('alertdialog')).toBeNull()
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(callsTo(bridge, 'data.chooseNetworkFolder')).toHaveLength(1)
    expect(screen.queryByTestId('data-place')).toBeNull()
    expect(screen.queryByTestId('setup-firm-name')).toBeNull()
  })

  it('shows a refusal in its own words with Choose another folder, which calls again', async () => {
    const bridge = networkPractice([() => ok(IN_USE), () => ok(RESTARTING)])
    renderWithApp(<NetworkHost networkFolders />)
    const user = userEvent.setup()
    await screen.findByTestId('first-run')
    await user.click(folderButton())
    const refusal = await within(screen.getByTestId('first-run')).findByRole('alert')
    expect(refusal.textContent).toBe(IN_USE_MESSAGE)
    expect(folderButton().textContent).toBe('Choose another folder')
    await waitFor(() => expectQuestionButtons(false))

    await user.click(folderButton())
    expect(await screen.findByText(RESTARTS_TO_OPEN)).toBeTruthy()
    expect(within(screen.getByTestId('first-run')).queryByRole('alert')).toBeNull()
    expect(callsTo(bridge, 'data.chooseNetworkFolder')).toEqual([{ purpose: 'open' }, { purpose: 'open' }])
  })

  it('shows an error the call throws the same way', async () => {
    const bridge = networkPractice([() => refuse('unavailable', 'The folder chooser couldn’t be opened.')])
    renderWithApp(<NetworkHost networkFolders />)
    const user = userEvent.setup()
    await screen.findByTestId('first-run')
    await user.click(folderButton())
    const refusal = await within(screen.getByTestId('first-run')).findByRole('alert')
    expect(refusal.textContent).toBe('The folder chooser couldn’t be opened.')
    expect(folderButton().textContent).toBe('Choose another folder')
    await waitFor(() => expectQuestionButtons(false))
    expect(callsTo(bridge, 'data.chooseNetworkFolder')).toEqual([{ purpose: 'open' }])
  })

  it('says an empty folder holds no practice’s data, with Choose another folder', async () => {
    const bridge = networkPractice([() => ok(EMPTY_FOLDER)])
    renderWithApp(<NetworkHost networkFolders />)
    const user = userEvent.setup()
    await screen.findByTestId('first-run')
    await user.click(folderButton())
    const refusal = await within(screen.getByTestId('first-run')).findByRole('alert')
    expect(refusal.textContent).toBe(NO_PRACTICE_IN_IT)
    expect(folderButton().textContent).toBe('Choose another folder')
    expect(screen.queryByRole('alertdialog')).toBeNull()
    expect(screen.queryByText(RESTARTS_TO_OPEN)).toBeNull()
    await waitFor(() => expectQuestionButtons(false))
    // The answer's token isn't used: a folder for a new practice is chosen through question 2.
    expect(callsTo(bridge, 'data.chooseNetworkFolder')).toEqual([{ purpose: 'open' }])
  })

  it('leaves the page as it was when the chooser is cancelled', async () => {
    const bridge = networkPractice([() => ok(null)])
    renderWithApp(<NetworkHost networkFolders />)
    const user = userEvent.setup()
    await screen.findByTestId('first-run')
    await user.click(folderButton())
    await waitFor(() => expect(callsTo(bridge, 'data.chooseNetworkFolder')).toEqual([{ purpose: 'open' }]))
    await waitFor(() => expectQuestionButtons(false))
    expect(folderButton().textContent).toBe(FROM_THE_FOLDER)
    expect(within(screen.getByTestId('first-run')).queryByRole('alert')).toBeNull()
    expect(screen.queryByText(RESTARTS_TO_OPEN)).toBeNull()
    expect(screen.getByTestId('first-run')).toBeTruthy()
  })

  it('keeps its words to the first run: question 2, after Start a new practice, shows none of them', async () => {
    const bridge = networkPractice([() => ok(EMPTY_FOLDER)])
    renderWithApp(<NetworkHost networkFolders />)
    const user = userEvent.setup()
    await screen.findByTestId('first-run')
    await user.click(folderButton())
    await within(screen.getByTestId('first-run')).findByRole('alert')
    await waitFor(() => expectQuestionButtons(false))

    await user.click(screen.getByTestId('first-run-new'))
    const question2 = await screen.findByTestId('data-place')
    expect(within(question2).queryByRole('alert')).toBeNull()
    expect((screen.getByTestId('data-place-choose') as HTMLButtonElement).textContent).toBe('Choose the folder…')
    expect(screen.queryByText(NO_PRACTICE_IN_IT)).toBeNull()
    expect(screen.queryByTestId('first-run')).toBeNull()
    expect(callsTo(bridge, 'data.chooseNetworkFolder')).toEqual([{ purpose: 'open' }])
  })
})
