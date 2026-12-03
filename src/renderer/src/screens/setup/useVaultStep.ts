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
 *    their toasts, invalidating through VAULT_QUERIES;
 *  - `vault.setGovernmentSignIn`: the practice's switch for storing HMRC and
 *    GOV.UK sign-ins, saved when the step continues (07 §17.2 option (b)),
 *    invalidating through VAULT_QUERIES. The main process writes the
 *    partner's answer to the audit log, as it does from Settings → Vault.
 *
 * The switch is asked about once the vault is set up, of a partner. Its
 * answer on show is the one chosen here, else the one on record, else on
 * (OD-28 (b), the owner, 22 November 2026). Nothing is saved until Continue:
 * a first answer is saved either way, a later one only when it changes the
 * switch, and a change is put as Settings → Vault puts it first.
 *
 * Also here: Continue, which asks before carrying on while the sheet can
 * still be printed and hasn't been, and the wizard's Back and Skip.
 *
 *   const s = useVaultStep({ next, back, isFirst })
 *   <VaultStepView {...s} />
 */
import { useState } from 'react'
import type { VaultStatus } from '@shared/contracts/references'
import type { ConfirmOptions } from '@renderer/components/ui'
import { useConfirm } from '@renderer/stores/confirm'
import { toast } from '@renderer/stores/toast'
import { ReauthCancelled, withReauth } from '@renderer/components/session/reauth'
import { errorMessage, useApiMutation, type ApiCallError } from '@renderer/lib/api'
import { formatDateTime, formatRelative } from '@renderer/lib/format'
import { VAULT_QUERIES, useVaultStatus } from '@renderer/screens/practice/kit'
import type { SetupStepProps } from './steps'

/** How the passphrase sheet goes out: to a printer, or saved as a PDF. */
export type VaultSheetOutput = 'print' | 'pdf'

/** The switch's answer in the wizard before anyone has given one: on (OD-28 (b)). */
const STORE_SIGN_INS_BY_DEFAULT = true

/** What Settings → Vault asks before the switch goes on, and before it goes off. */
const ALLOW_SIGN_INS: ConfirmOptions = {
  title: 'Allow HMRC and GOV.UK sign-in details to be stored for this practice?',
  body: 'Client sign-ins will still need the client’s permission on record, and every reveal is logged with whether the client was present.',
  confirmLabel: 'Allow them'
}
const STOP_SIGN_INS: ConfirmOptions = {
  title: 'Stop storing new HMRC and GOV.UK sign-in details?',
  body: 'Anything already stored stays until it is removed or a client withdraws permission.',
  confirmLabel: 'Stop storing them'
}

/** The practice's switch for storing HMRC and GOV.UK sign-ins, as the step asks about it. */
export interface VaultStepSignIns {
  /** The answer on show: the one chosen here, else the one on record, else on. */
  store: boolean
  /** Changes the answer; nothing is saved until Continue. */
  choose: (store: boolean) => void
  /** Who last set the switch and when ("Switched on by Pat Partner, 5 minutes ago."), or null when nobody has. */
  recorded: string | null
  /** The answer is being saved. */
  saving: boolean
}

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
  /** The switch, once the vault is set up and the person may change it (a partner); otherwise null. */
  signIns: VaultStepSignIns | null
  /** Continue, asking first if the sheet could still be printed and hasn't been, then saving the switch's answer. */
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
  const switchIt = useApiMutation('vault.setGovernmentSignIn', { invalidates: VAULT_QUERIES })
  const [chosen, setChosen] = useState<boolean | null>(null)
  const s = status.data
  const setUp = !!s?.setUp
  const printable = !!s?.sheet.availableUntil
  const printed = !!s?.sheet.last && !s.sheet.outOfDate
  const onRecord = s?.governmentSignIn
  const asked = setUp && !!s?.can.administer
  const store = chosen ?? (onRecord?.changedAt ? onRecord.allowed : STORE_SIGN_INS_BY_DEFAULT)

  const output = async (method: VaultSheetOutput): Promise<void> => {
    try {
      const r = await withReauth(() => (method === 'print' ? print : pdf).mutateAsync(undefined), { action: 'print the passphrase sheet' })
      if (r.done) toast.success(method === 'pdf' ? 'Passphrase sheet saved' : 'Passphrase sheet printed', { description: 'Seal it in an envelope and keep it in the safe, apart from the recovery sheet.' })
    } catch (err) {
      if (!(err instanceof ReauthCancelled)) toast.error('The passphrase sheet wasn’t printed', { description: err instanceof Error ? err.message : undefined })
    }
  }

  /** Saves the switch's answer as the step continues; false when the step stays (the question was turned down, or the switch couldn't be changed). */
  const saveSignIns = async (): Promise<boolean> => {
    if (!asked || !onRecord) return true
    const changes = store !== onRecord.allowed
    // The answer on record already: nothing to save, and nothing more for the audit log.
    if (!changes && onRecord.changedAt) return true
    if (changes && !(await confirm(store ? ALLOW_SIGN_INS : STOP_SIGN_INS))) return false
    try {
      await switchIt.mutateAsync({ allowed: store })
    } catch (err) {
      // An answer that leaves the switch as it stands has nothing to put right, so the wizard carries on.
      if (!changes) return true
      toast.error('The switch wasn’t changed', { description: errorMessage(err) })
      return false
    }
    if (changes) toast.success(store ? 'Government sign-ins can now be stored' : 'New government sign-ins are no longer stored')
    return true
  }

  const carryOn = async (): Promise<void> => {
    if (setUp && printable && !printed) {
      const ok = await confirm({ title: 'Carry on without printing?', body: 'Make sure the passphrase is written down somewhere safe first: it is never stored, so it can’t be shown again.', confirmLabel: 'Carry on', cancelLabel: 'Go back', tone: 'danger' })
      if (!ok) return
    }
    if (!(await saveSignIns())) return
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
    signIns:
      asked && onRecord
        ? {
            store,
            choose: setChosen,
            recorded: onRecord.changedAt ? `${onRecord.allowed ? 'Switched on' : 'Switched off'} by ${onRecord.changedBy ?? 'a partner'}, ${formatRelative(onRecord.changedAt)}.` : null,
            saving: switchIt.isPending
          }
        : null,
    carryOn: () => void carryOn(),
    skip: next,
    back,
    isFirst
  }
}
