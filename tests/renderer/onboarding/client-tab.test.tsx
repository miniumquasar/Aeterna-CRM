// @vitest-environment jsdom
/** The client file's Onboarding tab (block 11G, 08 §9): the checklist, what can be done with each step, and making the client active. Everyone is made up. */
import { cleanup, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import ClientOnboardingTab from '@renderer/screens/onboarding/ClientOnboardingTab'
import { useRouter } from '@renderer/stores/router'
import { toast } from '@renderer/stores/toast'
import { callsTo, clientFiles, file, hearEvents, ok, onboarding, onboardingBridge, refuse, renderWithApp, step, type Answer, type FakeBridge } from './kit'

const told: string[] = []
beforeEach(() => {
  told.length = 0
  for (const tone of ['success', 'error'] as const) vi.spyOn(toast, tone).mockImplementation((words, options) => told.push([words, options?.description].filter(Boolean).join(': ')))
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  delete window.aeterna
})

function tab(checklist = onboarding(), table: Record<string, Answer> = {}, switches = {}): FakeBridge {
  const answers = Object.fromEntries(['get', 'setStep', 'addFiles', 'removeFile', 'finish'].map((name) => [`clientOnboarding.${name}`, () => ok(checklist)]))
  const bridge = onboardingBridge({ ...answers, 'files.open': () => ok({}), ...table }, 'partner', switches)
  renderWithApp(<ClientOnboardingTab clientId={1} />)
  return bridge
}
const stepOf = (key: string) => screen.findByTestId(`onboarding-step-${key}`)
const buttons = (el: HTMLElement): string[] => within(el).queryAllByRole('button').map((b) => b.getAttribute('aria-label') ?? b.textContent ?? '')

describe('a client’s onboarding checklist', () => {
  it('says how far it has come, and for each step where it stands and what can be done', async () => {
    tab()
    expect((await screen.findByTestId('onboarding-progress')).textContent).toBe('2 of 6 steps settled')
    expect(screen.getByRole('progressbar', { name: 'Steps settled' }).getAttribute('aria-valuenow')).toBe('2')
    const said: Record<string, [string[], string[]]> = {
      engagement_letter: [['Verified', 'On the client’s record, 21 Dec 2026.'], []],
      identity: [
        ['Stalled', 'Open since 20 Dec 2026, usually done in 3 days. Asked 2 times, last on 26 Dec 2026.', 'Waits for the client.', 'A passport and a bank statement.'],
        ['Mark as verified', 'Mark as received', 'Put files on it…', 'Not needed…']
      ],
      aml: [['Waiting', 'Its turn comes after “Photo ID and proof of address”.'], ['Mark as received', 'Put files on it…', 'Open the AML tab']],
      clearance: [
        ['Received', 'Waits for somebody else.', 'Old.pdf · no longer among the client’s files'],
        ['Open Clearance.pdf', 'Take Clearance.pdf off this step', 'Take Old.pdf off this step', 'Mark as verified', 'Put files on it…', 'Not needed…', 'Open it again']
      ],
      records: [['Not needed', 'Not required', 'A new company. (Morgan Manager)'], ['Open it again']],
      record: [['Outstanding', 'Still missing: UTR, Year end.'], ['Open Onboarding gaps']]
    }
    for (const [key, [words, does]] of Object.entries(said)) {
      const el = await stepOf(key)
      for (const w of words) expect(el.textContent, key).toContain(w)
      expect(buttons(el), key).toEqual(does)
    }
  })

  it('settles a step by a press, and says why when it is refused', async () => {
    const bridge = tab(onboarding(), { 'clientOnboarding.setStep': (req) => ((req as { state: string }).state === 'received' ? refuse('conflict', 'It was settled a moment ago.') : ok(onboarding())) })
    await userEvent.click(within(await stepOf('identity')).getByRole('button', { name: 'Mark as verified' }))
    await userEvent.click(within(await stepOf('clearance')).getByRole('button', { name: 'Open it again' }))
    await userEvent.click(within(await stepOf('aml')).getByRole('button', { name: 'Mark as received' }))
    expect(callsTo(bridge, 'clientOnboarding.setStep')).toEqual([{ id: 11, state: 'verified' }, { id: 13, state: 'outstanding' }, { id: 12, state: 'received' }])
    await waitFor(() => expect(told).toEqual(['“AML due diligence recorded” wasn’t changed: It was settled a moment ago.']))
  })

  it('asks why a step isn’t needed, and keeps the dialog open while there is no reason or a refusal', async () => {
    let refused = true
    const bridge = tab(onboarding(), { 'clientOnboarding.setStep': () => (refused ? refuse('invalid', 'Say a little more.') : ok(onboarding())) })
    await userEvent.click(within(await stepOf('identity')).getByRole('button', { name: 'Not needed…' }))
    const dialog = await screen.findByRole('dialog', { name: '“Photo ID and proof of address” isn’t needed' })
    await userEvent.click(within(dialog).getByTestId('onboarding-reason-save'))
    expect(await within(dialog).findByText('Give the reason.')).toBeTruthy()
    expect(callsTo(bridge, 'clientOnboarding.setStep')).toEqual([])
    await userEvent.type(within(dialog).getByTestId('onboarding-reason'), '  Known to us ')
    await userEvent.click(within(dialog).getByTestId('onboarding-reason-save'))
    expect(await within(dialog).findByText('Say a little more.')).toBeTruthy()
    refused = false
    await userEvent.click(within(dialog).getByTestId('onboarding-reason-save'))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(callsTo(bridge, 'clientOnboarding.setStep').at(-1)).toEqual({ id: 11, state: 'not_needed', reason: 'Known to us' })
  })

  it('makes them active at once when everything is settled, and with a reason when it isn’t', async () => {
    const bridge = tab(onboarding({ finish: 'ready', left: [] }))
    await userEvent.click(await screen.findByTestId('onboarding-finish'))
    await waitFor(() => expect(callsTo(bridge, 'clientOnboarding.finish')).toEqual([{ clientId: 1 }]))
    cleanup()
    const early = tab()
    expect((await screen.findByTestId('onboarding-steps')).parentElement?.textContent).toContain('4 required steps are left, so this asks for a reason.')
    await userEvent.click(screen.getByTestId('onboarding-override'))
    const dialog = await screen.findByRole('dialog', { name: 'Make them active now?' })
    expect(dialog.textContent).toContain('Left on their checklist: Photo ID and proof of address, AML due diligence recorded, Clearance reply, Record details.')
    await userEvent.type(within(dialog).getByTestId('onboarding-reason'), 'Payroll starts tomorrow')
    await userEvent.click(within(dialog).getByTestId('onboarding-reason-save'))
    await waitFor(() => expect(callsTo(early, 'clientOnboarding.finish')).toEqual([{ clientId: 1, reason: 'Payroll starts tomorrow' }]))
    await waitFor(() => expect(told).toEqual(['The client is active: Their onboarding checklist stays here.', 'The client is active: Their onboarding checklist stays here.']))
  })

  it('says who may make them active when this person may not', async () => {
    tab(onboarding({ finish: 'manager' }))
    expect(await screen.findByText(/A manager or a partner can make them active before that, with a reason\./)).toBeTruthy()
    expect(screen.queryByTestId('onboarding-override')).toBeNull()
    cleanup()
    tab(onboarding({ finish: 'partner', left: ['Records'] }))
    expect(await screen.findByText(/until 1 required step is settled\. With no AML check on file, only a partner/)).toBeTruthy()
  })

  it('offers what came from the client, to be put on a step', async () => {
    const bridge = tab(onboarding({ arrived: [{ fileId: 77, name: 'Passport.jpg', addedAt: '2026-12-28T10:00:00.000Z' }] }))
    const list = await screen.findByTestId('onboarding-arrived')
    const choice = within(list).getByRole('combobox', { name: 'Put Passport.jpg on a step' })
    expect(within(choice).queryByRole('option', { name: 'Record details' })).toBeNull()
    await userEvent.selectOptions(choice, 'Photo ID and proof of address')
    await waitFor(() => expect(callsTo(bridge, 'clientOnboarding.addFiles')).toEqual([{ id: 11, fileIds: [77] }]))
    await userEvent.click(within(list).getByRole('button', { name: 'Open Passport.jpg' }))
    expect(callsTo(bridge, 'files.open')).toEqual([{ id: 77 }])
  })

  it('puts files on a step from the client’s own, but not one that is on it or missing', async () => {
    const files = [
      file({ id: 31, fileName: 'Clearance.pdf' }), file({ id: 32, fileName: 'Accounts 2025.pdf', folder: 'Accounts' }),
      file({ id: 33, fileName: 'Letter.docx', folder: '', addedAt: '2999-01-01T10:00:00.000Z' }), file({ id: 34, fileName: 'Lost.pdf', state: 'missing' })
    ]
    const bridge = tab(onboarding(), { 'files.list': () => ok(clientFiles({ files })) })
    await userEvent.click(within(await stepOf('clearance')).getByRole('button', { name: 'Put files on it…' }))
    const dialog = await screen.findByRole('dialog', { name: 'Put files on “Clearance reply”' })
    const names = async (): Promise<string[]> => (await within(dialog).findAllByRole('checkbox')).map((b) => b.closest('li')?.textContent?.match(/^[\w ]+\.\w{3,4}(?=[A-Z])/)?.[0] ?? '')
    expect(await names()).toEqual(['Letter.docx', 'Accounts 2025.pdf'])
    expect(within(dialog).getByTestId<HTMLButtonElement>('onboarding-files-save').disabled).toBe(true)
    await userEvent.type(within(dialog).getByRole('searchbox'), 'accounts')
    await waitFor(async () => expect(await names()).toEqual(['Accounts 2025.pdf']))
    await userEvent.click(within(dialog).getByRole('checkbox'))
    await userEvent.click(within(dialog).getByRole('button', { name: 'Put 1 file on it' }))
    await waitFor(() => expect(callsTo(bridge, 'clientOnboarding.addFiles')).toEqual([{ id: 13, fileIds: [32] }]))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    await userEvent.click(within(await stepOf('clearance')).getByRole('button', { name: 'Take Clearance.pdf off this step' }))
    expect(callsTo(bridge, 'clientOnboarding.removeFile')).toEqual([{ id: 91 }])
  })

  it('has no files on it while client folders are off', async () => {
    tab(onboarding({ arrived: [{ fileId: 77, name: 'Passport.jpg', addedAt: '2026-12-28T10:00:00.000Z' }] }), {}, { clientFolders: false })
    expect(buttons(await stepOf('identity'))).toEqual(['Mark as verified', 'Mark as received', 'Not needed…'])
    expect(screen.queryByTestId('onboarding-arrived')).toBeNull()
  })

  it('shows one that is over, with why it was ended early and nothing to press', async () => {
    tab(onboarding({ state: 'overridden', endedAt: '2026-12-29T12:00:00.000Z', finish: null, left: [], override: { by: 'Pat Partner', reason: 'Payroll starts tomorrow.', left: ['Clearance reply'] } }))
    expect(await screen.findByText('Made active early by Pat Partner: Payroll starts tomorrow.')).toBeTruthy()
    expect(screen.getByText('Left then: Clearance reply')).toBeTruthy()
    expect(buttons(await stepOf('identity'))).toEqual([])
    expect(buttons(await stepOf('clearance'))).toEqual(['Open Clearance.pdf'])
  })

  it('says so when there never was one, and offers to try again when it can’t be read', async () => {
    onboardingBridge({ 'clientOnboarding.get': () => ok(null) })
    renderWithApp(<ClientOnboardingTab clientId={1} />)
    expect(await screen.findByText('No onboarding checklist')).toBeTruthy()
    cleanup()
    tab(onboarding(), { 'clientOnboarding.get': () => refuse('internal', 'It broke.') })
    expect(await screen.findByText('The onboarding checklist couldn’t be loaded')).toBeTruthy()
  })

  it('leads to where the app reads a step from', async () => {
    tab()
    await userEvent.click(within(await stepOf('aml')).getByRole('button', { name: 'Open the AML tab' }))
    expect(useRouter.getState().location).toMatchObject({ id: 'clientFile', params: { clientId: 1, tab: 'aml' } })
    await userEvent.click(within(await stepOf('record')).getByRole('button', { name: 'Open Onboarding gaps' }))
    expect(useRouter.getState().location.id).toBe('onboardingGaps')
  })

  it('leads to the letter’s date and to the authorisation as well', async () => {
    const steps = [step({ id: 10, key: 'letter', kind: 'engagement_letter' }), step({ id: 14, key: 'agent', kind: 'authorisation' })]
    tab(onboarding({ steps }))
    for (const [key, name, at] of [['letter', 'Open the client’s details', 'overview'], ['agent', 'Open the References tab', 'references']]) {
      await userEvent.click(within(await stepOf(key)).getByRole('button', { name }))
      expect(useRouter.getState().location).toMatchObject({ id: 'clientFile', params: { clientId: 1, tab: at } })
    }
  })

  it('is read again when it changes elsewhere, and stays on the screen when that fails', async () => {
    let answer: () => unknown = () => ok(onboarding())
    const bridge = onboardingBridge({ 'clientOnboarding.get': () => answer() })
    const tell = hearEvents(bridge)
    renderWithApp(<ClientOnboardingTab clientId={1} />)
    await stepOf('identity')
    answer = () => ok(onboarding({ steps: [step({ state: 'verified', can: ['outstanding'] })] }))
    tell('clientOnboarding.changed', { clientId: 1, at: '2026-12-30T09:00:00.000Z' })
    await waitFor(async () => expect((await screen.findByTestId('onboarding-progress')).textContent).toBe('1 of 1 step settled'))
    answer = () => refuse('internal', 'It broke.')
    tell('clientOnboarding.changed', { clientId: 1, at: '2026-12-30T09:01:00.000Z' })
    await waitFor(() => expect(callsTo(bridge, 'clientOnboarding.get')).toHaveLength(3))
    await new Promise((done) => setTimeout(done, 30))
    expect([screen.queryByText('The onboarding checklist couldn’t be loaded'), screen.queryByTestId('onboarding-progress') !== null]).toEqual([null, true])
  })

  it('says why when a file isn’t put on, taken off or opened, or the client isn’t made active', async () => {
    const no = (): unknown => refuse('conflict', 'It has ended.')
    const arrived = [{ fileId: 77, name: 'Passport.jpg', addedAt: '2026-12-28T10:00:00.000Z' }]
    tab(onboarding({ finish: 'ready', left: [], arrived }), { 'clientOnboarding.addFiles': no, 'clientOnboarding.removeFile': no, 'clientOnboarding.finish': no, 'files.open': no })
    await userEvent.selectOptions(within(await screen.findByTestId('onboarding-arrived')).getByRole('combobox'), 'Photo ID and proof of address')
    await waitFor(() => expect(told).toHaveLength(1))
    await userEvent.click(within(await stepOf('clearance')).getByRole('button', { name: 'Take Clearance.pdf off this step' }))
    await waitFor(() => expect(told).toHaveLength(2))
    await userEvent.click(within(await stepOf('clearance')).getByRole('button', { name: 'Open Clearance.pdf' }))
    await waitFor(() => expect(told).toHaveLength(3))
    await userEvent.click(screen.getByTestId('onboarding-finish'))
    const wrong = ['Nothing was put on “Photo ID and proof of address”', 'Clearance.pdf wasn’t taken off', 'Clearance.pdf couldn’t be opened', 'The client wasn’t made active']
    await waitFor(() => expect(told).toEqual(wrong.map((w) => `${w}: It has ended.`)))
  })

  it('finds a client’s files by every word of their name and folder, the newest first, and takes a tick back', async () => {
    const files = [
      file({ id: 32, fileName: 'Accounts 2025.pdf', folder: 'Year end', addedAt: '2026-11-01T10:00:00.000Z' }), file({ id: 33, fileName: 'Accounts 2024.pdf', folder: 'Old', addedAt: '2026-12-01T10:00:00.000Z' }),
      file({ id: 34, fileName: 'Letter.docx', folder: 'Year end', addedAt: '2026-12-02T10:00:00.000Z' })
    ]
    tab(onboarding(), { 'files.list': () => ok(clientFiles({ files })) })
    await userEvent.click(within(await stepOf('identity')).getByRole('button', { name: 'Put files on it…' }))
    const dialog = await screen.findByRole('dialog', { name: 'Put files on “Photo ID and proof of address”' })
    const names = (): string[] => within(dialog).queryAllByRole('checkbox').map((b) => /(Accounts \d+|Letter)/.exec(b.closest('li')?.textContent ?? '')?.[0] ?? '')
    await waitFor(() => expect(names()).toEqual(['Letter', 'Accounts 2024', 'Accounts 2025']))
    await userEvent.type(within(dialog).getByRole('searchbox'), 'YEAR accounts')
    await waitFor(() => expect(names()).toEqual(['Accounts 2025']))
    await userEvent.click(within(dialog).getByRole('checkbox'))
    expect(within(dialog).getByTestId<HTMLButtonElement>('onboarding-files-save').disabled).toBe(false)
    await userEvent.click(within(dialog).getByRole('checkbox'))
    expect(within(dialog).getByTestId<HTMLButtonElement>('onboarding-files-save').disabled).toBe(true)
  })
})
