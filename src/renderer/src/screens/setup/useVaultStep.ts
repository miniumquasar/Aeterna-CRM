/**
 * The first-run wizard's Vault passphrase step: state and actions for
 * VaultStepView.tsx, which draws what this returns (03_UI_Spec §7.1, OD-2
 * strict). Owned by the references domain.
 *
 * The channels:
 *  - `vault.status` (through useVaultStatus()): whether the vault is set up,
 *    whether its passphrase sheet can still be printed, and whether it was;
 *  - `vault.printSheet` and `vault.saveSheetPdf`: print the passphrase sheet
 *    or save it as a PDF, after the person's password is asked again, with
 *    their toasts, invalidating through VAULT_QUERIES.
 *
 * Also here: Continue, which asks before carrying on while the sheet can
 * still be printed and hasn't been, and the wizard's Back and Skip.
 *
 *   const s = useVaultStep({ next, back, isFirst })
 *   <VaultStepView {...s} />
 */
import type { VaultStatus } from '@shared/contracts/references'
import { toast, useConfirm } from '@renderer/components/ui'
import { ReauthCancelled, withReauth } from '@renderer/components/session/reauth'
import { useApiMutation, type ApiCallError } from '@renderer/lib/api'
import { formatDateTime } from '@renderer/lib/format'
import { VAULT_QUERIES, useVaultStatus } from '@renderer/screens/practice/kit'
import type { SetupStepProps } from './steps'

/** How the passphrase sheet goes out: to a printer, or saved as a PDF. */
export type VaultSheetOutput = 'print' | 'pdf'

export interface VaultStepState {
  /** The vault's status couldn't be read. */
  problem: { error: ApiCallError; retry: () => void; retrying: boolean } | null
  /** The vault's status, once it has come. */
  status: VaultStatus | undefined
  /** The vault is set up. */
  setUp: boolean
  /** The passphrase just chosen can still be printed (once). */
  printable: boolean
  /** The current passphrase's sheet was printed or saved. */
  printed: boolean
  /** The time of day until which the app holds the passphrase, or null. */
  printableUntil: string | null
  /** The sheet is being printed. */
  printing: boolean
  /** The sheet is being saved as a PDF. */
  savingPdf: boolean
  /** Print the sheet or save it as a PDF, with the password asked again. */
  output: (method: VaultSheetOutput) => void
  /** Continue, asking first if the sheet could still be printed and hasn't been. */
  carryOn: () => void
  /** Skip for now (the vault isn't set up). */
  skip: () => void
  back: () => void
  /** Back is disabled on the first step that can be shown. */
  isFirst: boolean
}

/** The time part of a formatted date and time ("Mon 2 Nov 2026, 14:05" gives "14:05"). */
const timeOf = (dateTime: string): string => dateTime.split(', ')[1] ?? dateTime

export function useVaultStep({ next, back, isFirst }: Pick<SetupStepProps, 'next' | 'back' | 'isFirst'>): VaultStepState {
  const status = useVaultStatus()
  const confirm = useConfirm()
  const print = useApiMutation('vault.printSheet', { invalidates: VAULT_QUERIES })
  const pdf = useApiMutation('vault.saveSheetPdf', { invalidates: VAULT_QUERIES })
  const s = status.data
  const setUp = !!s?.setUp
  const printable = !!s?.sheet.availableUntil
  const printed = !!s?.sheet.last && !s.sheet.outOfDate

  const output = async (method: VaultSheetOutput): Promise<void> => {
    try {
      const r = await withReauth(() => (method === 'print' ? print : pdf).mutateAsync(undefined), { action: 'print the passphrase sheet' })
      if (r.done) toast.success(method === 'pdf' ? 'Passphrase sheet saved' : 'Passphrase sheet printed', { description: 'Seal it in an envelope and keep it in the safe, apart from the recovery sheet.' })
    } catch (err) {
      if (!(err instanceof ReauthCancelled)) toast.error('The passphrase sheet wasn’t printed', { description: err instanceof Error ? err.message : undefined })
    }
  }

  const carryOn = async (): Promise<void> => {
    if (setUp && printable && !printed) {
      const ok = await confirm({ title: 'Carry on without printing?', body: 'Make sure the passphrase is written down somewhere safe first: it is never stored, so it can’t be shown again.', confirmLabel: 'Carry on', cancelLabel: 'Go back', tone: 'danger' })
      if (!ok) return
    }
    next()
  }

  return {
    problem: status.isError ? { error: status.error, retry: () => void status.refetch(), retrying: status.isFetching } : null,
    status: s,
    setUp,
    printable,
    printed,
    printableUntil: s?.sheet.availableUntil ? timeOf(formatDateTime(s.sheet.availableUntil)) : null,
    printing: print.isPending,
    savingPdf: pdf.isPending,
    output: (method) => void output(method),
    carryOn: () => void carryOn(),
    skip: next,
    back,
    isFirst
  }
}
