// @vitest-environment jsdom
/**
 * The first-run wizard's last step, pinned as it is before the container
 * moves onto its hook and presenter (06_Plan §3H, P3.132a): the heading with
 * the firm's name, the summary of what setup covered once setup.status has
 * come (each step that can be done later, Done., Left for later or Any time,
 * with where to find it), the two notes, Back, and Open AETERNA CRM with
 * its refusal. A fake main process and made-up data; no network.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, screen, waitFor, within } from '@testing-library/react'
import userEvent, { type UserEvent } from '@testing-library/user-event'
import type { AuthStatus, SetupStatus } from '@shared/contracts/auth'
import DoneStep from '@renderer/screens/setup/DoneStep'
import { PARTNER, callsTo, installBridge, ok, refuse, renderWithApp, type Answer, type FakeBridge } from '../clients/kit'

const SUMMARY = 'What setup covered'
const LATER_TITLES = ['Recovery sheet', 'Vault passphrase', 'Trial or licence', 'Import']

/** The wizard at its last step, with the steps in the states given. */
function setupStatus(steps: SetupStatus['steps']): SetupStatus {
  return { complete: false, firstRun: false, firm: null, resumeAt: 'done', steps }
}

const STEPS: SetupStatus['steps'] = [
  { id: 'firm', state: 'done' },
  { id: 'partner', state: 'done' },
  { id: 'recovery', state: 'done' },
  { id: 'vault', state: 'skipped' },
  { id: 'licence', state: 'todo' },
  { id: 'import', state: 'passed' },
  { id: 'done', state: 'todo' }
]

/** The step drawn for a partner of the firm named; `table` answers channels in place of the defaults. */
function openStep(
  { firmName = 'Alder & Birch LLP', table = {} }: { firmName?: string | null; table?: Record<string, Answer> } = {}
): { bridge: FakeBridge; user: UserEvent; backs: () => number } {
  let backs = 0
  const bridge = installBridge({
    'setup.status': () => ok(setupStatus(STEPS)),
    'setup.finish': () => ok({ setupNeeded: false, setupComplete: true, signedIn: true, actor: PARTNER, firmName }),
    ...table
  })
  const status: AuthStatus = { setupNeeded: false, setupComplete: false, signedIn: true, actor: PARTNER, firmName }
  renderWithApp(
    <DoneStep
      status={status}
      draft={{ firmName: firmName ?? '' }}
      updateDraft={() => undefined}
      next={() => undefined}
      back={() => void (backs += 1)}
      isFirst={false}
    />
  )
  return { bridge, user: userEvent.setup(), backs: () => backs }
}

/** The summary's line for the step titled. */
async function lineFor(title: string): Promise<HTMLElement> {
  const list = await screen.findByRole('list', { name: SUMMARY })
  const item = within(list)
    .getAllByRole('listitem')
    .find((li) => within(li).queryByText(title) !== null)
  if (!item) throw new Error(`No summary line for ${title}`)
  return item
}

afterEach(() => {
  cleanup()
  delete window.aeterna
})

describe('the wizard’s last step (P3.132a)', () => {
  it('names the firm in its heading', async () => {
    openStep()
    expect(screen.getByRole('heading', { name: 'Alder & Birch LLP is ready' })).toBeTruthy()
    expect(screen.getByText('Everything you need to start is in place. Anything left for later can be done from Settings whenever suits.')).toBeTruthy()
    await screen.findByRole('list', { name: SUMMARY })
  })

  it('says the practice is ready when the firm has no name', async () => {
    openStep({ firmName: null })
    expect(screen.getByRole('heading', { name: 'The practice is ready' })).toBeTruthy()
    await screen.findByRole('list', { name: SUMMARY })
  })

  it('shows the summary only once setup.status has come', async () => {
    let release: () => void = () => undefined
    const { bridge } = openStep({
      table: {
        'setup.status': () =>
          new Promise((resolve) => {
            release = () => resolve(ok(setupStatus(STEPS)))
          })
      }
    })
    await waitFor(() => expect(callsTo(bridge, 'setup.status')).toHaveLength(1))
    expect(screen.getByRole('heading', { name: 'Alder & Birch LLP is ready' })).toBeTruthy()
    expect(screen.queryByRole('list', { name: SUMMARY })).toBeNull()
    release()
    expect(await screen.findByRole('list', { name: SUMMARY })).toBeTruthy()
  })

  it('lists the steps that can be done later, in the wizard’s order, and no others', async () => {
    openStep()
    const list = await screen.findByRole('list', { name: SUMMARY })
    const items = within(list).getAllByRole('listitem')
    expect(items).toHaveLength(LATER_TITLES.length)
    LATER_TITLES.forEach((title, i) => expect(within(items[i]).getByText(title)).toBeTruthy())
    for (const title of ['Firm details', 'First partner', 'Ready']) expect(within(list).queryByText(title)).toBeNull()
  })

  it('says Done. for a step done, Left for later for one skipped or not reached, and Any time for one passed', async () => {
    openStep()
    expect(within(await lineFor('Recovery sheet')).getByText('Done.')).toBeTruthy()
    expect(within(await lineFor('Vault passphrase')).getByText('Left for later. You’ll find it in Settings → Vault.')).toBeTruthy()
    expect(within(await lineFor('Trial or licence')).getByText('Left for later. You’ll find it in Settings → Licence.')).toBeTruthy()
    expect(within(await lineFor('Import')).getByText('Any time in Settings → Import.')).toBeTruthy()
  })

  it('reads a step missing from the status as passed: Any time, with where to find it', async () => {
    openStep({ table: { 'setup.status': () => ok(setupStatus([])) } })
    expect(within(await lineFor('Recovery sheet')).getByText('Any time in Settings → Backups.')).toBeTruthy()
    expect(within(await lineFor('Vault passphrase')).getByText('Any time in Settings → Vault.')).toBeTruthy()
    expect(within(await lineFor('Trial or licence')).getByText('Any time in Settings → Licence.')).toBeTruthy()
    expect(within(await lineFor('Import')).getByText('Any time in Settings → Import.')).toBeTruthy()
  })

  it('shows the two things to do next from Settings', async () => {
    openStep()
    expect(screen.getByText('Invite the rest of the practice')).toBeTruthy()
    expect(screen.getByText(/from Settings → People\. Each person gets a code to set up their own sign-in\./)).toBeTruthy()
    expect(screen.getByText('Add the firm’s references')).toBeTruthy()
    expect(screen.getByText(/\(company number, VAT, UTR and PAYE\) in Settings → Firm details\./)).toBeTruthy()
    await screen.findByRole('list', { name: SUMMARY })
  })

  it('goes back with Back, sending nothing', async () => {
    const { bridge, user, backs } = openStep()
    await screen.findByRole('list', { name: SUMMARY })
    await user.click(screen.getByRole('button', { name: 'Back' }))
    expect(backs()).toBe(1)
    expect(callsTo(bridge, 'setup.finish')).toEqual([])
  })

  it('sends setup.finish once with Open AETERNA CRM', async () => {
    const { bridge, user } = openStep()
    await screen.findByRole('list', { name: SUMMARY })
    await user.click(screen.getByTestId('setup-finish'))
    await waitFor(() => expect(callsTo(bridge, 'setup.finish')).toEqual([undefined]))
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('shows a refusal as an alert, the step staying', async () => {
    const { bridge, user } = openStep({ table: { 'setup.finish': () => refuse('forbidden', 'Only a partner can finish setup.') } })
    await screen.findByRole('list', { name: SUMMARY })
    await user.click(screen.getByRole('button', { name: 'Open AETERNA CRM' }))
    expect((await screen.findByRole('alert')).textContent).toBe('Only a partner can finish setup.')
    expect(callsTo(bridge, 'setup.finish')).toHaveLength(1)
    expect(screen.getByRole('heading', { name: 'Alder & Birch LLP is ready' })).toBeTruthy()
    expect(screen.getByTestId('setup-finish')).toBeTruthy()
  })
})
