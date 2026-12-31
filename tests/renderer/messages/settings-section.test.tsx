// @vitest-environment jsdom
/** Settings → Enquiries and messages (block 11C; src/renderer/src/screens/settings/EnquiriesSection.tsx): the periods, what a shorter one erases, the senders, and whom the section is listed for. Everyone is made up. */
import { cleanup, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FILES_AND_MESSAGES } from '@shared/files-and-messages'
import type { Role } from '@shared/domain/roles'
import EnquiriesSection from '@renderer/screens/settings/EnquiriesSection'
import { sectionsFor } from '@renderer/screens/settings/sections'
import { dueWords } from '@renderer/screens/settings/useEnquiriesSection'
import { toast } from '@renderer/stores/toast'
import { callsTo, installBridge, ok, refuse, renderWithApp, sender, type Answer } from './kit'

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

async function open(over: Record<string, Answer> = {}, role: Role = 'partner') {
  const bridge = installBridge({ 'intake.settings': () => ok({ lostDays: 90, heldDays: 90 }), 'messages.senders': () => ok([]), 'intake.saveSettings': (req) => ok({ saved: req }), ...over }, role)
  renderWithApp(<EnquiriesSection />)
  await screen.findByText('How long they are kept')
  return { bridge, user: userEvent.setup() }
}
const box = (name: string): HTMLInputElement => screen.getByLabelText(new RegExp(`^${name}`))
const retype = async (user: ReturnType<typeof userEvent.setup>, name: string, text: string): Promise<void> => {
  await user.clear(box(name))
  if (text) await user.type(box(name), text)
}

describe('where it is listed', () => {
  it('is for managers and partners, after Backups, while enquiries are on', () => {
    const ids = (enquiries: boolean, clientFolders: boolean): string[] => sectionsFor({ ...FILES_AND_MESSAGES, enquiries, clientFolders }).map((s) => s.id)
    const today = ids(false, false)
    expect(today).not.toContain('enquiries')
    const at = today.indexOf('backups') + 1
    expect(ids(true, false)).toEqual([...today.slice(0, at), 'enquiries', ...today.slice(at)])
    expect(ids(true, true)).toEqual([...today.slice(0, at), 'clientFolders', 'enquiries', ...today.slice(at)])
    expect(sectionsFor({ ...FILES_AND_MESSAGES, enquiries: true, clientFolders: false }).find((s) => s.id === 'enquiries')?.minRole).toBe('manager')
  })
})

describe('how long they are kept', () => {
  it('is changed by a partner, once something is changed and it is within the limits', async () => {
    const { bridge, user } = await open()
    const save = screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement
    expect([box('A lost enquiry').value, box('A message').value, save.disabled]).toEqual(['90', '90', true])
    for (const bad of ['', '29', '366', '40.5', 'ten']) {
      await retype(user, 'A lost enquiry', bad)
      await user.click(save)
      expect(screen.getByText('Enter a number of days from 30 to 365.')).toBeTruthy()
    }
    expect(callsTo(bridge, 'intake.saveSettings')).toEqual([])
    await retype(user, 'A lost enquiry', '120')
    await user.click(save)
    await waitFor(() => expect(told).toEqual(['Saved']))
    expect(callsTo(bridge, 'intake.saveSettings')).toEqual([{ lostDays: 120, heldDays: 90 }])
  })

  it('says how many a shorter one erases, and saves only once that is agreed to', async () => {
    const { bridge, user } = await open({ 'intake.saveSettings': (req) => ok((req as { confirm?: boolean }).confirm ? { saved: { lostDays: 90, heldDays: 7 } } : { confirm: { enquiries: 0, messages: 3 } }) })
    await retype(user, 'A message', '7')
    await user.click(screen.getByRole('button', { name: 'Save' }))
    const asked = await screen.findByRole('alertdialog')
    expect(asked.textContent).toContain('3 waiting messages have been kept longer than that already. They are erased within a day, for good.')
    await user.click(within(asked).getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
    expect(callsTo(bridge, 'intake.saveSettings')).toHaveLength(1)
    expect(box('A message').value).toBe('7')
    await user.click(screen.getByRole('button', { name: 'Save' }))
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Save and erase' }))
    await waitFor(() => expect(told).toEqual(['Saved']))
    expect(callsTo(bridge, 'intake.saveSettings').at(-1)).toEqual({ lostDays: 90, heldDays: 7, confirm: true })
  })

  it('counts them in words', () => {
    expect(dueWords({ enquiries: 1, messages: 0 })).toBe('1 lost enquiry has been kept longer than that already. It is erased within a day, for good.')
    expect(dueWords({ enquiries: 2, messages: 1 })).toBe('2 lost enquiries and 1 waiting message have been kept longer than that already. They are erased within a day, for good.')
  })

  it('is only shown to a manager', async () => {
    await open({}, 'manager')
    await screen.findByText('A partner changes these.')
    expect(box('A lost enquiry').disabled).toBe(true)
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull()
  })
})

describe('the senders', () => {
  it('are listed with what happens, and each can be undone', async () => {
    const remembered = sender({ id: 4, channel: 'whatsapp', address: '07700 900123', rule: 'client', client: { id: 41, code: 'CL0101', name: 'Harbour Test Ltd' }, turnedAway: 0, since: '2026-12-02T09:00:00.000Z' })
    let list = [sender(), remembered]
    const { bridge, user } = await open({
      'messages.senders': () => ok(list),
      'messages.forgetSender': (req) => {
        list = list.filter((x) => x.id !== (req as { id: number }).id)
        return ok(undefined)
      }
    }, 'manager')
    const table = await screen.findByRole('table', { name: 'Senders' })
    const rows = within(table).getAllByRole('row').slice(1).map((r) => r.textContent)
    expect(rows[0]).toContain('07700 900123WhatsAppHarbour Test Ltd is offered first')
    expect(rows[1]).toContain('offers@post.exampleEmailBlocked4 messages not kept')
    await user.click(within(table).getByRole('button', { name: 'Unblock offers@post.example' }))
    await waitFor(() => expect(told).toEqual(['offers@post.example is unblocked: Their next message waits on the review list.']))
    await user.click(await screen.findByRole('button', { name: 'Forget 07700 900123' }))
    expect(await screen.findByText('Nobody yet')).toBeTruthy()
    expect(callsTo(bridge, 'messages.forgetSender')).toEqual([{ id: 3 }, { id: 4 }])
  })

  it('say why they can’t be read, or undone', async () => {
    const { user } = await open({ 'messages.senders': () => ok([sender()]), 'messages.forgetSender': () => refuse('conflict', 'Try again.') })
    await user.click(await screen.findByRole('button', { name: 'Unblock offers@post.example' }))
    await waitFor(() => expect(told).toEqual(['The sender wasn’t unblocked: Try again.']))
    cleanup()
    await open({ 'messages.senders': () => refuse('internal', 'The records couldn’t be read.') })
    expect(await screen.findByText('The senders couldn’t be loaded')).toBeTruthy()
  })
})
