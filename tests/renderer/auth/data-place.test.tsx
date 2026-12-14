// @vitest-environment jsdom
/**
 * Question 2 of the first run (07 §56.1, P6.6): "Where will the practice's
 * data live?", asked for a new practice before Firm details with the
 * networkFolders switch on. The switch stays off until P9.59, so these tests
 * tell the wizard, as first-run.test.tsx does for firstRunChoice. With the
 * switch off the question is absent and data.location is never read. Each
 * state of P6.6 (02_AppFlow §5.0): where the data is being read, or can't
 * be; every button off while a call runs; a refusal, and an error the call
 * throws, with Choose another folder; a folder that holds a practice, opened
 * with the answer's token and no chooser; one that holds other files; the
 * chooser cancelled; and the restart. The confirmation comes before
 * data.chooseNetworkFolder, and on a network root neither question is asked.
 *
 * The fake bridge answers data.location and data.chooseNetworkFolder from
 * each test (an answer can be held, as a call that is still running), and
 * the host mounts the confirmation host as App.tsx does. Made-up folders,
 * PCs and people only.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { act, cleanup, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { AuthStatus, SetupStatus } from '@shared/contracts/auth'
import { SETUP_STEP_IDS } from '@shared/domain/auth'
import type { DataFolderLocation, NetworkFolderChoice } from '@shared/contracts/system'
import { SEVERAL_PCS } from '@shared/several-pcs'
import { ConfirmHost } from '@renderer/components/layout/ConfirmHost'
import { useApiQuery } from '@renderer/lib/api'
import { SetupWizard } from '@renderer/screens/setup/SetupWizard'
import { callsTo, installBridge, ok, refuse, renderWithApp, type Answer, type FakeBridge } from './kit'

const THIS_PC: DataFolderLocation = { root: 'C:\\Users\\Reception\\AppData\\Roaming\\AETERNA CRM', kind: 'local' }
const SHARE = '\\\\NAS-OFFICE\\practice\\AETERNA'
const ON_THE_SHARE: DataFolderLocation = { root: SHARE, kind: 'network' }

const RESTARTING: NetworkFolderChoice = { outcome: 'restarting', root: SHARE }
const IN_USE_MESSAGE = 'In use on PC-RECEPTION (Jane) since 09:12. One PC at a time can use the practice’s data.'
const IN_USE: NetworkFolderChoice = { outcome: 'refused', reason: 'in_use', message: IN_USE_MESSAGE }
const HOLDS_PRACTICE: NetworkFolderChoice = { outcome: 'mismatch', token: 'token-practice-1', holdsPractice: true, root: SHARE }
const HOLDS_OTHER_FILES: NetworkFolderChoice = { outcome: 'mismatch', token: 'token-other-1', holdsPractice: false, root: '\\\\NAS-OFFICE\\scans' }

/** A new installation: nobody can sign in and no firm is saved (src/main/auth/setup.ts, setup-state.ts). */
const AUTH: AuthStatus = { setupNeeded: true, setupComplete: false, signedIn: false, actor: null, firmName: null }
const SETUP: SetupStatus = { complete: false, firstRun: true, firm: null, resumeAt: 'firm', steps: SETUP_STEP_IDS.map((id) => ({ id, state: 'todo' as const })) }

interface Place {
  /** data.location's answer: this PC's own data folder unless a test says otherwise. */
  location?: Answer
  /** data.chooseNetworkFolder's answers, one a call, in turn; the last one repeats. The chooser cancelled unless a test says otherwise. */
  choices?: Answer[]
}

function practice({ location = () => ok(THIS_PC), choices = [() => ok(null)] }: Place = {}): FakeBridge {
  let turn = 0
  return installBridge({
    'auth.status': () => ok(AUTH),
    'setup.status': () => ok(SETUP),
    'data.location': (req) => location(req),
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

/** The wizard as App.tsx shows it, with the confirmation host App mounts once. */
function Host({ networkFolders, firstRunChoice = true }: { networkFolders?: boolean; firstRunChoice?: boolean }): JSX.Element {
  const auth = useApiQuery('auth.status', undefined)
  return (
    <>
      {auth.data && <SetupWizard status={auth.data} firstRunChoice={firstRunChoice} networkFolders={networkFolders} />}
      <ConfirmHost />
    </>
  )
}

const QUESTION_2 = 'Where will the practice’s data live?'
const MAKE_IT = 'Make the practice’s data in this folder?'
const OPEN_IT = 'A practice’s data is already in this folder. Open it instead?'
const RESTARTS_TO_MAKE = 'AETERNA CRM restarts to make the practice’s data in the folder.'
const RESTARTS_TO_OPEN = 'AETERNA CRM restarts to open the practice’s data in the folder.'

type User = ReturnType<typeof userEvent.setup>

const button = (testId: string): HTMLButtonElement => screen.getByTestId(testId) as HTMLButtonElement
const backButton = (): HTMLButtonElement | null => within(screen.getByTestId('data-place')).queryByText('Back')?.closest('button') ?? null
const networkCard = (): HTMLElement => screen.getByTestId('data-place-network')
const stepTitle = async (title: string): Promise<HTMLElement> => screen.findByRole('heading', { level: 2, name: title })
const stepList = (): string[] =>
  within(screen.getByRole('list', { name: 'Setup steps' }))
    .getAllByRole('listitem')
    .map((li) => li.querySelector('span.block')?.textContent ?? '')

/** Every button of question 2 is off (or on). */
function expectButtons(off: boolean): void {
  expect(button('data-place-this-pc').disabled).toBe(off)
  expect(button('data-place-choose').disabled).toBe(off)
  expect(backButton()?.disabled).toBe(off)
}

/** Start a new practice at the first-run question, then wait for question 2. */
async function openQuestion2(user: User): Promise<HTMLElement> {
  await user.click(await screen.findByTestId('first-run-new'))
  return screen.findByTestId('data-place')
}

/** Choose the folder… (or Choose another folder), and go ahead at the question it asks first. */
async function chooseAndConfirm(user: User): Promise<void> {
  await user.click(button('data-place-choose'))
  await user.click(within(await screen.findByRole('alertdialog', { name: MAKE_IT })).getByTestId('confirm-ok'))
  await waitFor(() => expect(screen.queryByRole('alertdialog', { name: MAKE_IT })).toBeNull())
}

afterEach(() => {
  cleanup()
  delete window.aeterna
  window.localStorage.clear()
})

describe('question 2: where the practice’s data will live', () => {
  it('is asked with the switch on, after Start a new practice and before Firm details, offering only what is built', async () => {
    const bridge = practice()
    renderWithApp(<Host networkFolders />)
    const user = userEvent.setup()
    const question = await openQuestion2(user)
    expect(within(question).getByRole('heading', { level: 2, name: QUESTION_2 })).toBeTruthy()
    expect(within(question).getByRole('heading', { level: 3, name: 'On this PC' })).toBeTruthy()
    expect(within(question).getByText('Kept in this PC’s own data folder. Backups can go to another drive or a network folder.')).toBeTruthy()
    expect(within(question).getByText(THIS_PC.root)).toBeTruthy()
    expect(button('data-place-this-pc').textContent).toBe('Keep it on this PC')
    expect(within(networkCard()).getByRole('heading', { level: 3, name: 'In a shared network folder' })).toBeTruthy()
    expect(within(networkCard()).getByText('One PC at a time can use it. The key stays on each PC.')).toBeTruthy()
    expect(button('data-place-choose').textContent).toBe('Choose the folder…')
    expectButtons(false)
    // Ways 3 and 4 aren't built: their cards are absent, not shown switched off.
    const page = document.body.textContent ?? ''
    for (const absent of [/OneDrive/i, /iCloud/i, /host PC/i, /practice’s host/i]) expect(page).not.toMatch(absent)
    // Not a step: no step list, no "Step n of 7", no firm form yet, and nothing called.
    expect(screen.queryByRole('list', { name: 'Setup steps' })).toBeNull()
    expect(screen.queryByText(/^Step \d of \d$/)).toBeNull()
    expect(screen.queryByTestId('setup-firm-name')).toBeNull()
    expect(screen.queryByTestId('first-run')).toBeNull()
    expect(callsTo(bridge, 'data.location').length).toBeGreaterThan(0)
    expect(callsTo(bridge, 'data.chooseNetworkFolder')).toEqual([])
  })

  it('is absent with the switch off: Start a new practice opens Firm details, and where the data is is never read', async () => {
    const bridge = practice()
    renderWithApp(<Host networkFolders={false} />)
    const user = userEvent.setup()
    await user.click(await screen.findByTestId('first-run-new'))
    await stepTitle('Firm details')
    expect(screen.getByText('Step 1 of 7')).toBeTruthy()
    expect(await screen.findByTestId('setup-firm-name')).toBeTruthy()
    expect(screen.queryByTestId('data-place')).toBeNull()
    expect(screen.queryByText(QUESTION_2)).toBeNull()
    expect(callsTo(bridge, 'data.location')).toEqual([])
    expect(callsTo(bridge, 'data.chooseNetworkFolder')).toEqual([])
  })

  it('follows the switch when the wizard is not told otherwise', async () => {
    const bridge = practice()
    renderWithApp(<Host />)
    const user = userEvent.setup()
    await user.click(await screen.findByTestId('first-run-new'))
    if (SEVERAL_PCS.networkFolders) {
      await screen.findByTestId('data-place')
      expect(screen.queryByTestId('setup-firm-name')).toBeNull()
    } else {
      await stepTitle('Firm details')
      expect(screen.queryByTestId('data-place')).toBeNull()
      expect(callsTo(bridge, 'data.location')).toEqual([])
    }
  })

  it('is asked straight away, with no Back, when the first-run question is off', async () => {
    practice()
    renderWithApp(<Host networkFolders firstRunChoice={false} />)
    const question = await screen.findByTestId('data-place')
    expect(within(question).getByRole('heading', { level: 2, name: QUESTION_2 })).toBeTruthy()
    expect(backButton()).toBeNull()
    expect(screen.queryByTestId('first-run')).toBeNull()
    expect(screen.queryByTestId('setup-firm-name')).toBeNull()
  })

  it('On this PC goes on to Firm details with the steps the first answer chose, and Back returns to the first-run question', async () => {
    const bridge = practice()
    renderWithApp(<Host networkFolders />)
    const user = userEvent.setup()
    await openQuestion2(user)
    await user.click(backButton() as HTMLButtonElement)
    await screen.findByTestId('first-run')
    expect(screen.queryByTestId('data-place')).toBeNull()

    // The workbook this time: question 2 keeps the choice, and Import comes straight after the first partner.
    await user.click(screen.getByTestId('first-run-new-import'))
    await screen.findByTestId('data-place')
    await user.click(button('data-place-this-pc'))
    await stepTitle('Firm details')
    expect(screen.getByText('Step 1 of 7')).toBeTruthy()
    expect(await screen.findByTestId('setup-firm-name')).toBeTruthy()
    expect(stepList()).toEqual(['Firm details', 'First partner', 'Import', 'Recovery sheet', 'Vault passphrase', 'Trial or licence', 'Ready'])
    expect(screen.queryByTestId('data-place')).toBeNull()
    expect(screen.queryByTestId('first-run')).toBeNull()
    expect(callsTo(bridge, 'data.chooseNetworkFolder')).toEqual([])
  })

  it('reads where the data is before either question', async () => {
    const reading = held<DataFolderLocation>()
    practice({ location: reading.answer })
    renderWithApp(<Host networkFolders />)
    expect(await screen.findByText('Reading where the data is…')).toBeTruthy()
    expect(screen.queryByTestId('first-run')).toBeNull()
    expect(screen.queryByTestId('data-place')).toBeNull()
    expect(screen.queryByTestId('setup-firm-name')).toBeNull()
    await act(async () => reading.release(THIS_PC))
    expect(await screen.findByTestId('first-run')).toBeTruthy()
    expect(screen.queryByText('Reading where the data is…')).toBeNull()
  })

  it('says when where the data is can’t be read, and Try again reads it again', async () => {
    let fails = true
    const bridge = practice({ location: () => (fails ? refuse('unavailable', 'The data folder couldn’t be reached.') : ok(THIS_PC)) })
    renderWithApp(<Host networkFolders />)
    expect(await screen.findByRole('heading', { level: 2, name: 'The data folder couldn’t be read' })).toBeTruthy()
    expect(screen.getByText('The data folder couldn’t be reached.')).toBeTruthy()
    expect(screen.queryByTestId('first-run')).toBeNull()
    expect(screen.queryByTestId('data-place')).toBeNull()
    fails = false
    const reads = callsTo(bridge, 'data.location').length
    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByTestId('first-run')).toBeTruthy()
    expect(callsTo(bridge, 'data.location').length).toBeGreaterThan(reads)
  })

  it('asks before data.chooseNetworkFolder, with every button off while it asks; Cancel calls nothing', async () => {
    const bridge = practice()
    renderWithApp(<Host networkFolders />)
    const user = userEvent.setup()
    await openQuestion2(user)
    await user.click(button('data-place-choose'))
    const ask = await screen.findByRole('alertdialog', { name: MAKE_IT })
    expect(within(ask).getByText('AETERNA CRM restarts. Next, choose an empty folder on the practice’s network share; the key stays on this PC.')).toBeTruthy()
    expect(within(ask).getByTestId('confirm-ok').textContent).toBe('Choose the folder…')
    expectButtons(true)
    expect(callsTo(bridge, 'data.chooseNetworkFolder')).toEqual([])

    await user.click(within(ask).getByTestId('confirm-cancel'))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
    await waitFor(() => expectButtons(false))
    expect(callsTo(bridge, 'data.chooseNetworkFolder')).toEqual([])
    expect(button('data-place-choose').textContent).toBe('Choose the folder…')
    expect(within(networkCard()).queryByRole('alert')).toBeNull()
  })

  it('keeps every button off while the call runs, then while the app restarts into the folder', async () => {
    const running = held<NetworkFolderChoice>()
    const bridge = practice({ choices: [running.answer] })
    renderWithApp(<Host networkFolders />)
    const user = userEvent.setup()
    await openQuestion2(user)
    await chooseAndConfirm(user)
    await waitFor(() => expect(callsTo(bridge, 'data.chooseNetworkFolder')).toEqual([{ purpose: 'new' }]))
    expectButtons(true)
    expect(button('data-place-choose').getAttribute('aria-busy')).toBe('true')
    expect(screen.queryByText(RESTARTS_TO_MAKE)).toBeNull()

    await act(async () => running.release(RESTARTING))
    expect(await screen.findByText(RESTARTS_TO_MAKE)).toBeTruthy()
    expect(screen.getByText(SHARE)).toBeTruthy()
    expectButtons(true)
    expect(button('data-place-choose').getAttribute('aria-busy')).toBeNull()
    // Nothing more is asked or called: the main process relaunches the app into the folder.
    expect(screen.queryByRole('alertdialog')).toBeNull()
    expect(callsTo(bridge, 'data.chooseNetworkFolder')).toHaveLength(1)
    expect(screen.queryByTestId('setup-firm-name')).toBeNull()
  })

  it('shows a refusal in its own words with Choose another folder, which asks and calls again', async () => {
    const bridge = practice({ choices: [() => ok(IN_USE), () => ok(RESTARTING)] })
    renderWithApp(<Host networkFolders />)
    const user = userEvent.setup()
    await openQuestion2(user)
    await chooseAndConfirm(user)
    const refusal = await within(networkCard()).findByRole('alert')
    expect(refusal.textContent).toBe(IN_USE_MESSAGE)
    expect(button('data-place-choose').textContent).toBe('Choose another folder')
    await waitFor(() => expectButtons(false))

    await chooseAndConfirm(user)
    expect(await screen.findByText(RESTARTS_TO_MAKE)).toBeTruthy()
    expect(within(networkCard()).queryByRole('alert')).toBeNull()
    expect(callsTo(bridge, 'data.chooseNetworkFolder')).toEqual([{ purpose: 'new' }, { purpose: 'new' }])
  })

  it('shows an error the call throws the same way', async () => {
    const bridge = practice({ choices: [() => refuse('unavailable', 'The folder chooser couldn’t be opened.')] })
    renderWithApp(<Host networkFolders />)
    const user = userEvent.setup()
    await openQuestion2(user)
    await chooseAndConfirm(user)
    const refusal = await within(networkCard()).findByRole('alert')
    expect(refusal.textContent).toBe('The folder chooser couldn’t be opened.')
    expect(button('data-place-choose').textContent).toBe('Choose another folder')
    await waitFor(() => expectButtons(false))
    expect(callsTo(bridge, 'data.chooseNetworkFolder')).toEqual([{ purpose: 'new' }])
  })

  it('leaves the page as it was when the chooser is cancelled', async () => {
    const bridge = practice({ choices: [() => ok(null)] })
    renderWithApp(<Host networkFolders />)
    const user = userEvent.setup()
    await openQuestion2(user)
    await chooseAndConfirm(user)
    await waitFor(() => expect(callsTo(bridge, 'data.chooseNetworkFolder')).toEqual([{ purpose: 'new' }]))
    await waitFor(() => expectButtons(false))
    expect(button('data-place-choose').textContent).toBe('Choose the folder…')
    expect(within(networkCard()).queryByRole('alert')).toBeNull()
    expect(screen.queryByText(RESTARTS_TO_MAKE)).toBeNull()
    expect(screen.getByTestId('data-place')).toBeTruthy()
  })

  it('offers to open a practice already in the folder, then opens it with the answer’s token and no chooser', async () => {
    const bridge = practice({ choices: [() => ok(HOLDS_PRACTICE), () => ok(HOLDS_PRACTICE), () => ok(RESTARTING)] })
    renderWithApp(<Host networkFolders />)
    const user = userEvent.setup()
    await openQuestion2(user)

    // Not opened: nothing more is called, and the page is as it was.
    await chooseAndConfirm(user)
    const first = await screen.findByRole('alertdialog', { name: OPEN_IT })
    expect(first.textContent).toContain(SHARE)
    expect(first.textContent).toContain('AETERNA CRM restarts to open it. If this PC doesn’t hold the practice’s key, you type it from the recovery sheet.')
    expect(within(first).getByTestId('confirm-ok').textContent).toBe('Open it')
    expectButtons(true)
    await user.click(within(first).getByTestId('confirm-cancel'))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
    await waitFor(() => expectButtons(false))
    expect(within(networkCard()).queryByRole('alert')).toBeNull()
    expect(callsTo(bridge, 'data.chooseNetworkFolder')).toEqual([{ purpose: 'new' }])

    // Opened: the same call with the token and purpose 'open', then the restart.
    await chooseAndConfirm(user)
    await user.click(within(await screen.findByRole('alertdialog', { name: OPEN_IT })).getByTestId('confirm-ok'))
    expect(await screen.findByText(RESTARTS_TO_OPEN)).toBeTruthy()
    expect(screen.getByText(SHARE)).toBeTruthy()
    expectButtons(true)
    expect(callsTo(bridge, 'data.chooseNetworkFolder')).toEqual([{ purpose: 'new' }, { purpose: 'new' }, { purpose: 'open', token: 'token-practice-1' }])
  })

  it('says a folder that holds other files is for a new practice only, with Choose another folder', async () => {
    const bridge = practice({ choices: [() => ok(HOLDS_OTHER_FILES)] })
    renderWithApp(<Host networkFolders />)
    const user = userEvent.setup()
    await openQuestion2(user)
    await chooseAndConfirm(user)
    const refusal = await within(networkCard()).findByRole('alert')
    expect(refusal.textContent).toBe('That folder already holds other files. Choose an empty folder on the practice’s network share for a new practice.')
    expect(button('data-place-choose').textContent).toBe('Choose another folder')
    expect(screen.queryByRole('alertdialog')).toBeNull()
    await waitFor(() => expectButtons(false))
    expect(callsTo(bridge, 'data.chooseNetworkFolder')).toEqual([{ purpose: 'new' }])
  })

  it('asks neither question on a network root: the wizard opens on Firm details', async () => {
    for (const firstRunChoice of [true, false]) {
      const bridge = practice({ location: () => ok(ON_THE_SHARE) })
      renderWithApp(<Host networkFolders firstRunChoice={firstRunChoice} />)
      await stepTitle('Firm details')
      expect(screen.getByText('Step 1 of 7')).toBeTruthy()
      expect(await screen.findByTestId('setup-firm-name')).toBeTruthy()
      expect(screen.queryByTestId('first-run')).toBeNull()
      expect(screen.queryByTestId('data-place')).toBeNull()
      expect(screen.queryByText(QUESTION_2)).toBeNull()
      expect(callsTo(bridge, 'data.chooseNetworkFolder')).toEqual([])
      cleanup()
    }
  })
})
