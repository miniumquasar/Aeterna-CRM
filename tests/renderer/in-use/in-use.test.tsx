// @vitest-environment jsdom
/**
 * The "In use on another PC" page (P6.3a, P6.3d; 07 §15.5, §58.2 item 4,
 * §62 row 5): each of its four states as the window's address shows it, and
 * the address changing in place, as the main process changes it while it
 * watches a network folder's lock (P6.3c): `checking` offers Try again and
 * Quit but no Take over, with a busy indicator, and the page follows the
 * change to `stale`, which offers Take over after today's question. Made-up
 * PCs and people only.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { inUseChoiceHash, inUseHash, type InUseView } from '@shared/in-use'
import { InUse } from '@renderer/components/in-use/InUse'
import { ConfirmHost } from '@renderer/components/layout/ConfirmHost'
import { formatDateTime } from '@renderer/lib/format'

const since = '2026-11-30T09:12:00.000Z'
const checked = '2026-11-30T10:40:00.000Z'
const held = (state: InUseView['state'], heartbeat: string | null = null): InUseView => ({ state, pc: 'PC-RECEPTION', user: 'Jane', since, heartbeat, checked })
const unreadable: InUseView = { state: 'unreadable', pc: null, user: null, since: null, heartbeat: null, checked }

afterEach(() => {
  cleanup()
  window.location.hash = ''
})

/** Opens the page at the address that shows `view`, as the window loads it. */
function openAt(view: InUseView): void {
  window.location.hash = inUseHash(view)
  render(
    <>
      <InUse />
      <ConfirmHost />
    </>
  )
}

/** Changes the address in place, as the main process does while it watches the lock, and waits for the page to hear of it. */
async function moveTo(view: InUseView): Promise<void> {
  await act(async () => {
    const heard = new Promise<void>((resolve) => window.addEventListener('hashchange', () => resolve(), { once: true }))
    window.location.hash = inUseHash(view)
    await heard
  })
}

const lead = (): string => screen.getByTestId('in-use-lead').textContent ?? ''
const takeOverButton = (): HTMLElement | null => screen.queryByTestId('in-use-take-over')

describe('the in-use page', () => {
  it('draws a fresh lease as today: the PC, the person and since when, with Try again and Quit and no Take over', () => {
    openAt(held('fresh', '2026-11-30T10:39:00.000Z'))
    expect(screen.getByRole('heading', { level: 1, name: 'In use on another PC' })).toBeTruthy()
    expect(lead()).toBe(`The data folder is in use on PC-RECEPTION (Jane) since ${formatDateTime(since)}. Try again when it has closed the app.`)
    expect(screen.getByTestId('in-use-try-again')).toHaveProperty('disabled', false)
    expect(screen.getByTestId('in-use-quit')).toHaveProperty('disabled', false)
    expect(takeOverButton()).toBeNull()
    expect(screen.queryByTestId('in-use-checking')).toBeNull()
  })

  it('says it is checking whether that PC is still using the folder, with the person, since when and a busy indicator, and offers no Take over', () => {
    openAt(held('checking'))
    expect(lead()).toBe(`Checking whether PC-RECEPTION (Jane) is still using the folder… It has had the data folder open since ${formatDateTime(since)}.`)
    expect(screen.getAllByRole('definition').map((fact) => fact.textContent)).toEqual(['PC-RECEPTION', 'Jane', formatDateTime(since)])
    const busy = within(screen.getByTestId('in-use-checking')).getByRole('status')
    expect(busy.textContent).toMatch(/up to 75 seconds/)
    expect(screen.getByTestId('in-use-try-again')).toHaveProperty('disabled', false)
    expect(screen.getByTestId('in-use-quit')).toHaveProperty('disabled', false)
    expect(takeOverButton()).toBeNull()
  })

  it('draws a stale lease as today and asks today’s question before Take over', async () => {
    const heartbeat = '2026-11-30T10:30:00.000Z'
    openAt(held('stale', heartbeat))
    expect(lead()).toBe(
      `The data folder was last open on PC-RECEPTION (Jane) since ${formatDateTime(since)}, but that PC hasn’t been heard from since ${formatDateTime(heartbeat)}. It may have closed without letting go of the folder.`
    )
    expect(screen.queryByTestId('in-use-checking')).toBeNull()
    const user = userEvent.setup()
    await user.click(takeOverButton() as HTMLElement)
    const question = await screen.findByRole('alertdialog', { name: 'Take over the data folder?' })
    expect(question.textContent).toContain(`The data folder was last open on PC-RECEPTION (Jane), last heard from at ${formatDateTime(heartbeat)}.`)
    await user.click(within(question).getByTestId('confirm-cancel'))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
    expect(window.location.hash).toBe(inUseHash(held('stale', heartbeat)))
  })

  it('draws a lease file it can’t read as today, offering Take over', () => {
    openAt(unreadable)
    expect(lead()).toBe('The data folder’s lease file can’t be read, so the PC that last had it open isn’t known.')
    expect(screen.queryByRole('definition')).toBeNull()
    expect(screen.queryByTestId('in-use-checking')).toBeNull()
    expect(takeOverButton()).toBeTruthy()
    expect(screen.getByTestId('in-use-try-again')).toHaveProperty('disabled', false)
  })

  it('follows the address from checking to stale, then offers Take over with today’s question', async () => {
    openAt(held('checking'))
    expect(takeOverButton()).toBeNull()

    await moveTo(held('stale'))
    expect(screen.queryByTestId('in-use-checking')).toBeNull()
    expect(lead()).toBe(
      `The data folder was last open on PC-RECEPTION (Jane) since ${formatDateTime(since)}, but that PC hasn’t been heard from for over 75 seconds. It may have closed without letting go of the folder.`
    )
    const user = userEvent.setup()
    await user.click(takeOverButton() as HTMLElement)
    const question = await screen.findByRole('alertdialog', { name: 'Take over the data folder?' })
    expect(question.textContent).toContain('The data folder was last open on PC-RECEPTION (Jane). One PC at a time can use it.')
    await user.click(within(question).getByTestId('confirm-ok'))

    await waitFor(() => expect(window.location.hash).toBe(inUseChoiceHash('take-over')))
    // While the choice is answered the page keeps the lease it was chosen from, with every button off.
    await waitFor(() => expect(screen.getByTestId('in-use-try-again')).toHaveProperty('disabled', true))
    expect(screen.getByTestId('in-use-quit')).toHaveProperty('disabled', true)
    expect(takeOverButton()?.getAttribute('aria-busy')).toBe('true')
  })

  it('does not take over when the lock moves while the question is open', async () => {
    openAt(held('checking'))
    await moveTo(held('stale'))
    const user = userEvent.setup()
    await user.click(takeOverButton() as HTMLElement)
    const question = await screen.findByRole('alertdialog', { name: 'Take over the data folder?' })

    // The holder's counter moved: the address goes back to fresh before the person answers.
    await moveTo(held('fresh'))
    expect(takeOverButton()).toBeNull()
    await user.click(within(question).getByTestId('confirm-ok'))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
    expect(window.location.hash).toBe(inUseHash(held('fresh')))
  })
})
