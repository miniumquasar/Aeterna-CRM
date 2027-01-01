// @vitest-environment jsdom
/** Settings → Onboarding (block 11G, 08 §9): the practice's steps and the days between two reminders; and where the block's tabs and section are, by switch. */
import { cleanup, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { OnboardingSettings } from '@shared/contracts/onboarding'
import { USUAL_STEPS } from '@shared/domain/onboarding'
import { FILES_AND_MESSAGES } from '@shared/files-and-messages'
import { clientFileTabsFor } from '@renderer/screens/clients/clientFileTabs'
import OnboardingSection from '@renderer/screens/settings/OnboardingSection'
import { sectionsFor } from '@renderer/screens/settings/sections'
import { toast } from '@renderer/stores/toast'
import { callsTo, ok, onboardingBridge, refuse, renderWithApp, type Answer, type FakeBridge } from './kit'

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

const STEPS = USUAL_STEPS.slice(0, 5).map((s) => ({ ...s }))
function section(role: 'partner' | 'manager' = 'partner', table: Record<string, Answer> = {}): FakeBridge {
  const bridge = onboardingBridge({ 'clientOnboarding.settings': () => ok({ steps: STEPS, chaseDays: 2 }), 'clientOnboarding.saveSettings': (req) => ok(req), ...table }, role)
  renderWithApp(<OnboardingSection />)
  return bridge
}
const saved = (bridge: FakeBridge): OnboardingSettings => callsTo(bridge, 'clientOnboarding.saveSettings').at(-1) as OnboardingSettings

describe('Settings → Onboarding', () => {
  it('lists the steps in order, each with whom it waits for, how long and after what', async () => {
    section('partner', { 'clientOnboarding.settings': () => ok({ steps: [STEPS[0], { ...STEPS[1], required: false }, { ...STEPS[2], on: false }], chaseDays: 2 }) })
    const items = within(await screen.findByRole('list', { name: 'Onboarding steps' })).getAllByRole('listitem')
    expect(items.map((li) => li.textContent)).toEqual([
      'Engagement letter signedWaits for the client, usually 2 days. Read off the client’s record',
      'Photo ID and proof of addressNot requiredWaits for the client, usually 3 days',
      'AML due diligence recordedOffWaits for the practice, usually 3 days, after “Photo ID and proof of address”. Read off the client’s record'
    ])
  })

  it('moves a step, sending the whole list, and says why when it can’t go there', async () => {
    const bridge = section('partner', { 'clientOnboarding.saveSettings': () => refuse('invalid', '“AML due diligence recorded” waits for “Photo ID and proof of address”, so it has to come after it.') })
    await screen.findByRole('list', { name: 'Onboarding steps' })
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Move Engagement letter signed up' }).disabled).toBe(true)
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Move Clearance reply received down' }).disabled).toBe(true)
    await userEvent.click(screen.getByRole('button', { name: 'Move AML due diligence recorded up' }))
    await waitFor(() => expect(told).toHaveLength(1))
    expect(saved(bridge).steps.map((s) => s.key)).toEqual(['engagement_letter', 'aml', 'identity', 'clearance_asked', 'clearance_reply'])
    expect(saved(bridge).chaseDays).toBe(2)
    expect(told[0]).toContain('“AML due diligence recorded” wasn’t moved: “AML due diligence recorded” waits for')
  })

  it('adds a step at the end, once it has a name and a number of days', async () => {
    const bridge = section()
    await userEvent.click(await screen.findByTestId('onboarding-step-add'))
    const dialog = await screen.findByRole('dialog', { name: 'Add a step' })
    await userEvent.clear(within(dialog).getByLabelText(/Days it usually takes/))
    await userEvent.type(within(dialog).getByLabelText(/Days it usually takes/), '0')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Add it' }))
    expect(within(dialog).getByText('Give the step a name.')).toBeTruthy()
    expect(within(dialog).getByText('Enter a number of days from 1 to 365.')).toBeTruthy()
    expect(callsTo(bridge, 'clientOnboarding.saveSettings')).toEqual([])
    await userEvent.type(within(dialog).getByLabelText(/^Name/), ' Bank feed set up ')
    await userEvent.clear(within(dialog).getByLabelText(/Days it usually takes/))
    await userEvent.type(within(dialog).getByLabelText(/Days it usually takes/), '7')
    await userEvent.selectOptions(within(dialog).getByLabelText(/Who it waits for/), 'Somebody else')
    await userEvent.selectOptions(within(dialog).getByLabelText(/Comes after/), 'Engagement letter signed')
    await userEvent.click(within(dialog).getByRole('switch', { name: /^Required/ }))
    await userEvent.click(within(dialog).getByRole('button', { name: 'Add it' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    const { steps } = saved(bridge)
    expect(steps.slice(0, 5)).toEqual(STEPS)
    expect(steps[5]).toEqual({ key: expect.stringMatching(/^own-[0-9a-f-]{36}$/), kind: 'hand', label: 'Bank feed set up', about: '', asked: 'other', expectedDays: 7, waitsFor: 'engagement_letter', required: false, on: true })
  })

  it('changes one that the app reads off the record, but not whom it waits for, and never removes it', async () => {
    const bridge = section()
    await userEvent.click(await screen.findByRole('button', { name: 'Change AML due diligence recorded' }))
    const dialog = await screen.findByRole('dialog', { name: 'Change a step' })
    expect(within(dialog).getByLabelText<HTMLSelectElement>(/Who it waits for/).disabled).toBe(true)
    expect(within(dialog).queryByRole('button', { name: 'Remove it' })).toBeNull()
    expect(within(within(dialog).getByLabelText(/Comes after/)).getAllByRole('option').map((o) => o.textContent)).toEqual(['Nothing: it starts at once', 'Engagement letter signed', 'Photo ID and proof of address'])
    await userEvent.click(within(dialog).getByRole('switch', { name: /^On the checklist/ }))
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(saved(bridge).steps[2]).toEqual({ ...STEPS[2], on: false }))
  })

  it('removes one of the practice’s own once that is said, and shows a refusal in the dialog', async () => {
    let refused = true
    let done = (): void => undefined
    const taken = (req: unknown): unknown => new Promise((answer) => void (done = () => answer(ok(req))))
    const bridge = section('partner', { 'clientOnboarding.saveSettings': (req) => (refused ? refuse('invalid', '“AML due diligence recorded” waits for a step that isn’t in the list. Choose another.') : taken(req)) })
    await userEvent.click(await screen.findByRole('button', { name: 'Change Photo ID and proof of address' }))
    const dialog = await screen.findByRole('dialog', { name: 'Change a step' })
    const remove = async (): Promise<void> => {
      await userEvent.click(within(dialog).getByRole('button', { name: 'Remove it' }))
      const sure = await screen.findByRole('alertdialog', { name: 'Remove “Photo ID and proof of address”?' })
      await userEvent.click(within(sure).getByRole('button', { name: 'Remove it' }))
    }
    await userEvent.click(within(dialog).getByRole('button', { name: 'Remove it' }))
    await userEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Cancel' }))
    expect(callsTo(bridge, 'clientOnboarding.saveSettings')).toEqual([])
    await remove()
    expect(await within(dialog).findByText(/waits for a step that isn’t in the list/)).toBeTruthy()
    refused = false
    await remove()
    await waitFor(() => expect(callsTo(bridge, 'clientOnboarding.saveSettings')).toHaveLength(2))
    expect(within(dialog).queryByText(/waits for a step that isn’t in the list/)).toBeNull()
    done()
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(saved(bridge).steps.map((s) => s.key)).not.toContain('identity')
  })

  it('saves the days between two reminders, within its limits', async () => {
    const bridge = section()
    const box = await screen.findByLabelText(/Days between two reminders/)
    await userEvent.clear(box)
    await userEvent.type(box, '61')
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(await screen.findByText('Enter a number of days from 1 to 60.')).toBeTruthy()
    await userEvent.clear(box)
    await userEvent.type(box, '5')
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(told).toEqual(['Saved']))
    expect(saved(bridge)).toEqual({ steps: STEPS, chaseDays: 5 })
  })

  it('has what was saved in the box again, nothing to save for a space, and says what was refused until it is typed anew', async () => {
    let refused = true
    const bridge = section('partner', { 'clientOnboarding.saveSettings': (req) => (refused ? refuse('forbidden', 'Only a partner changes this.') : ok(req)) })
    const box = await screen.findByLabelText<HTMLInputElement>(/Days between two reminders/)
    const save = (): HTMLButtonElement => screen.getByRole<HTMLButtonElement>('button', { name: 'Save' })
    await userEvent.type(box, ' ')
    expect(save().disabled).toBe(true)
    await userEvent.clear(box)
    await userEvent.type(box, '0')
    await userEvent.click(save())
    expect(await screen.findByText('Enter a number of days from 1 to 60.')).toBeTruthy()
    await userEvent.clear(box)
    expect(screen.queryByText('Enter a number of days from 1 to 60.')).toBeNull()
    await userEvent.type(box, '9')
    await userEvent.click(save())
    expect(await screen.findByText('Only a partner changes this.')).toBeTruthy()
    refused = false
    await userEvent.click(save())
    await waitFor(() => expect(told).toEqual(['Saved']))
    expect(callsTo(bridge, 'clientOnboarding.saveSettings')).toHaveLength(2)
    // The bridge still says 2: what is in the box is what is on record.
    await waitFor(() => expect(box.value).toBe('2'))
  })

  it('moves a step down, and stays on the screen when it can’t be read again', async () => {
    let answer: () => unknown = () => ok({ steps: STEPS, chaseDays: 2 })
    const bridge = section('partner', { 'clientOnboarding.settings': () => answer() })
    await screen.findByRole('list', { name: 'Onboarding steps' })
    answer = () => refuse('internal', 'It broke.')
    await userEvent.click(screen.getByRole('button', { name: 'Move Engagement letter signed down' }))
    await waitFor(() => expect(callsTo(bridge, 'clientOnboarding.settings')).toHaveLength(2))
    expect(saved(bridge).steps.map((s) => s.key).slice(0, 3)).toEqual(['identity', 'engagement_letter', 'aml'])
    await new Promise((done) => setTimeout(done, 30))
    expect(screen.queryByRole('list', { name: 'Onboarding steps' })).not.toBeNull()
  })

  it('opens a step with what it has, and a new one with the usual', async () => {
    const own = { key: 'own-1', kind: 'hand' as const, label: 'Bank feed', about: 'By open banking.', asked: 'practice' as const, expectedDays: 7, waitsFor: 'identity', required: false, on: false }
    const bridge = section('partner', { 'clientOnboarding.settings': () => ok({ steps: [...STEPS, own], chaseDays: 2 }) })
    await userEvent.click(await screen.findByRole('button', { name: 'Change Bank feed' }))
    const dialog = await screen.findByRole('dialog', { name: 'Change a step' })
    await userEvent.type(within(dialog).getByLabelText(/What to ask for/), '  ')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(saved(bridge)?.steps.at(-1)).toEqual(own))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    await userEvent.click(screen.getByTestId('onboarding-step-add'))
    const fresh = await screen.findByRole('dialog', { name: 'Add a step' })
    await userEvent.click(within(fresh).getByRole('button', { name: 'Add it' }))
    expect(within(fresh).getByText('Give the step a name.')).toBeTruthy()
    await userEvent.type(within(fresh).getByLabelText(/^Name/), 'Payroll')
    expect(within(fresh).queryByText('Give the step a name.')).toBeNull()
    await userEvent.click(within(fresh).getByRole('button', { name: 'Add it' }))
    await waitFor(() => expect(saved(bridge).steps.at(-1)).toMatchObject({ label: 'Payroll', asked: 'client', expectedDays: 3, waitsFor: null, required: true, on: true }))
  })

  it('is to be read, not changed, by a manager', async () => {
    section('manager')
    await screen.findByRole('list', { name: 'Onboarding steps' })
    await waitFor(() => expect(screen.getByLabelText<HTMLInputElement>(/Days between two reminders/).disabled).toBe(true))
    expect(screen.queryAllByRole('button')).toEqual([])
    expect(screen.getByText('A partner changes these.')).toBeTruthy()
  })
})

describe('where onboarding is, by its switch', () => {
  const on = { ...FILES_AND_MESSAGES, onboarding: true }
  it('adds a tab after Overview and a section after Backups, and takes nothing away', () => {
    const off = clientFileTabsFor(FILES_AND_MESSAGES).map((t) => t.id)
    expect(off).not.toContain('onboarding')
    expect(clientFileTabsFor(on).map((t) => t.id)).toEqual([off[0], 'onboarding', ...off.slice(1)])
    const sections = sectionsFor(FILES_AND_MESSAGES).map((s) => s.id)
    const backups = sections.indexOf('backups') + 1
    expect(sections).not.toContain('onboarding')
    expect(sectionsFor(on).map((s) => s.id)).toEqual([...sections.slice(0, backups), 'onboarding', ...sections.slice(backups)])
  })
})
