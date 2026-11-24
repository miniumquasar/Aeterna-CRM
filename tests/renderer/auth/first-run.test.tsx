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
 */
import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { AuthStatus, FirmDetails, SetupStatus, SetupStepId } from '@shared/contracts/auth'
import { SETUP_STEP_IDS } from '@shared/domain/auth'
import type { ImportStatus } from '@shared/contracts/import'
import { SEVERAL_PCS } from '@shared/several-pcs'
import { useApiQuery } from '@renderer/lib/api'
import { SetupWizard } from '@renderer/screens/setup/SetupWizard'
import { callsTo, installBridge, ok, renderWithApp, type FakeBridge } from './kit'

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
