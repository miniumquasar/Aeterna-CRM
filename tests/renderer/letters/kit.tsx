/**
 * The letters' screens' test kit: the files domain's stand-in bridge and
 * render (tests/renderer/files/kit.tsx), with made-up letters, fees and
 * wording. Everyone is made up.
 */
import { useState } from 'react'
import type { Letter, LetterRow, LetterSettings, LetterValues } from '@shared/contracts/letters'
import { FILES_AND_MESSAGES, type FilesAndMessagesSwitches } from '@shared/files-and-messages'
import { STARTING_WORDING, type FeeItem } from '@shared/domain/letters'
import type { Role } from '@shared/domain/roles'
import { installBridge, type Answer, type FakeBridge } from '../files/kit'

export { callsTo, clientFiles, file, hearEvents, installBridge, ok, refuse, renderWithApp, type Answer, type FakeBridge } from '../files/kit'

/** A bridge that says client folders and letters are on. */
export function lettersBridge(table: Record<string, Answer>, role: Role = 'partner', switches: Partial<FilesAndMessagesSwitches> = {}): FakeBridge {
  const bridge = installBridge(table, role)
  bridge.info = { ...bridge.info, switches: { ...FILES_AND_MESSAGES, clientFolders: true, letters: true, ...switches } }
  return bridge
}

export const ALDER = { kind: 'client', id: 1, name: 'Alder Ltd', code: 'CL0001' } as const
export const HAZEL = { kind: 'enquiry', id: 7, name: 'Hazel Trading', code: null } as const

export const ACCOUNTS: FeeItem = { key: 'fee-1', service: 'accounts', label: 'Year-end accounts', about: 'Accounts and the filing of them.', frequency: 'annual', feePence: 90_000, on: true }
export const PAYROLL: FeeItem = { key: 'fee-2', service: 'payroll', label: 'Payroll', about: '', frequency: 'monthly', feePence: 4_500, on: true }
export const OLD: FeeItem = { key: 'fee-3', service: 'vat', label: 'VAT return', about: '', frequency: 'quarterly', feePence: null, on: false }

export const settings = (over: Partial<LetterSettings> = {}): LetterSettings => ({ fees: [ACCOUNTS, PAYROLL, OLD], wording: STARTING_WORDING, plusVat: true, openDays: 30, ...over })

/** A letter in a list: a draft proposal to Alder unless something else is said. */
export function row(over: Partial<LetterRow> = {}): LetterRow {
  return {
    id: 21, kind: 'proposal', party: ALDER, title: 'Proposal for Alder Ltd', state: 'draft', past: false, yearlyPence: 144_000, validUntil: '2027-01-29', sentOn: null, closedOn: null,
    fileId: null, answerFileId: null, answerNote: null, updatedAt: '2026-12-29T10:00:00.000Z', ...over
  }
}

export const values = (over: Partial<LetterValues> = {}): LetterValues => {
  const { key: _key, on: _on, ...line } = ACCOUNTS
  return { title: 'Proposal for {client_name}', body: 'Dear Alder\n\n# Services and fees\n\n{services_and_fees}', lines: [line], plusVat: true, validUntil: '2027-01-29', to: null, ...over }
}

export function letter(over: Partial<Letter> = {}): Letter {
  return {
    ...values(), id: 21, kind: 'proposal', party: ALDER, state: 'draft', past: false, file: null, answer: null, madeAt: null, sentOn: null, closedOn: null, next: [],
    addedBy: 'Sam Staff', addedAt: '2026-12-29T09:00:00.000Z', updatedAt: '2026-12-29T10:00:00.000Z', ...over
  }
}

/** A dialog that can be closed and opened again, as from a list: 'Open again' draws it afresh with what the app still holds. */
export function Reopened({ dialog }: { dialog: (onClose: () => void) => JSX.Element }): JSX.Element {
  const [open, setOpen] = useState(true)
  return open ? dialog(() => setOpen(false)) : <button onClick={() => setOpen(true)}>Open again</button>
}
