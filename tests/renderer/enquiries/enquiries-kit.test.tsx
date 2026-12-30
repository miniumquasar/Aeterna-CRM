// @vitest-environment jsdom
/** What the enquiry screens draw alike (src/renderer/src/screens/enquiries/enquiriesKit.tsx). Everyone is made up. */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { EnquiryMatch } from '@shared/contracts/intake'
import { ENQUIRY_STATUSES, ENQUIRY_STATUS_LABELS } from '@shared/domain/intake'
import { DuplicateLines, duplicateWords, EnquiryStatusBadge, eraseWords } from '@renderer/screens/enquiries/enquiriesKit'
import { NOBODY } from './kit'

afterEach(() => cleanup())

const CLIENT: EnquiryMatch = { kind: 'client', id: 41, name: 'Harbour Test Ltd', code: 'CL0101', by: ['companyNumber', 'email', 'phone'] }
const ENQUIRY: EnquiryMatch = { kind: 'enquiry', id: 6, name: 'Harbour Test', code: null, by: ['name'] }

describe('the enquiry screens’ shared pieces', () => {
  it('say a status in its word, whatever its colour', () => {
    for (const status of ENQUIRY_STATUSES) {
      const { container, unmount } = render(<EnquiryStatusBadge status={status} />)
      expect(container.textContent).toBe(ENQUIRY_STATUS_LABELS[status])
      unmount()
    }
  })

  it('say when a lost one goes, and that it is due once its day has come', () => {
    expect(eraseWords('2027-03-30', '2027-03-29')).toBe('Erased on 30 Mar 2027')
    for (const today of ['2027-03-30', '2027-04-02']) expect(eraseWords('2027-03-30', today)).toBe('Due to be erased, once its folder can be reached')
  })

  it('name whom an enquiry may be already, with all they have in common', () => {
    expect(duplicateWords(CLIENT)).toBe('Harbour Test Ltd (CL0101) is a client with the same company number, email address and phone number.')
    expect(duplicateWords(ENQUIRY)).toBe('Harbour Test is an open enquiry with the same name.')
  })

  it('give the way to each, count those that can’t be named, and are not there when there is nobody', async () => {
    const open = vi.fn()
    const { rerender, container } = render(<DuplicateLines found={{ matches: [CLIENT, ENQUIRY], more: 2, hidden: 1 }} open={open} />)
    await userEvent.click(screen.getByRole('button', { name: 'Open Harbour Test' }))
    expect(open).toHaveBeenCalledWith(ENQUIRY)
    expect(screen.getByRole('status').textContent).toMatch(/And 2 more\.1 record you can’t see matches too\. Ask a manager/)
    rerender(<DuplicateLines found={{ matches: [], more: 0, hidden: 2 }} open={open} />)
    expect(screen.getByText(/^2 records you can’t see match too/)).toBeTruthy()
    for (const found of [undefined, NOBODY]) {
      rerender(<DuplicateLines found={found} open={open} />)
      expect(container.textContent).toBe('')
    }
  })
})
