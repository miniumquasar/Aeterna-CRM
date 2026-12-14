/**
 * Settings → Vault (partners): state and actions for VaultSectionView.tsx,
 * which draws what these return (03_UI_Spec §7.1, OD-2 strict). Owned by the
 * references domain.
 *
 * The channels:
 *  - `vault.status` (useVaultSection): where the vault stands, its counts,
 *    the passphrase sheet and the switch, and what this person may do;
 *  - `vault.setGovernmentSignIn` (useVault): the practice's switch for
 *    storing HMRC and GOV.UK sign-ins, after asking which way it goes, with
 *    its toast;
 *  - `vault.printSheet` and `vault.saveSheetPdf` (useVaultSheet): the
 *    passphrase sheet, with the partner's password again when it wasn't
 *    confirmed lately (withReauth); at once while the passphrase just chosen
 *    is held, otherwise with the passphrase typed (useTypedSheet);
 *  - `vault.setUp` (useVaultSetUp): the passphrase typed twice and checked
 *    here first, main's refusal put by the field it names;
 *  - `vault.changePassphrase` (useChangePassphrase): the current passphrase
 *    and the new one twice, checked here first, then the partner's password
 *    again; once done, how many stored items were sealed again.
 *
 * Every change invalidates through VAULT_QUERIES. The section's state starts
 * afresh whenever the status is read again after a problem (the container
 * calls useVault() only while the status is shown), and each dialog's
 * whenever it opens.
 *
 *   const v = useVaultSection()
 *   if (v.state === 'ready') <Vault status={v.status} />   // which draws <VaultSectionView {...useVault(status)} />
 */
import { useId, useState, type FormEvent } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import type { VaultStatus } from '@shared/contracts/references'
import { passphraseProblem } from '@shared/domain/reference-types'
import { ReauthCancelled, withReauth } from '@renderer/components/session/reauth'
import { useConfirm } from '@renderer/stores/confirm'
import { toast } from '@renderer/stores/toast'
import { errorMessage, useApiMutation, type ApiCallError } from '@renderer/lib/api'
import { refusedField } from '@renderer/screens/clients/kit/ui'
import { VAULT_QUERIES, useVaultStatus } from '@renderer/screens/practice/kit'

/** How the passphrase sheet goes out: printed, or saved as a PDF. */
export type SheetMethod = 'print' | 'pdf'

export interface VaultSheetState {
  /** The sheet being printed or saved; null while neither is. */
  busy: SheetMethod | null
  /** Print or save the sheet, with the passphrase typed or, while the one just chosen is held, null; true once it went out. */
  run: (method: SheetMethod, passphrase: string | null) => Promise<boolean>
}

export type VaultSectionState = { state: 'loading' } | { state: 'error'; error: ApiCallError; retry: () => void; retrying: boolean } | { state: 'ready'; status: VaultStatus }

export interface VaultState {
  status: VaultStatus
  sheet: VaultSheetState
  /** Print or save the sheet: at once while the passphrase just chosen is held, otherwise the dialog for typing it opens. */
  startSheet: (method: SheetMethod) => void
  /** The dialog for typing the passphrase, open for this method; null while closed. */
  printing: SheetMethod | null
  closePrinting: () => void
  /** Change the passphrase: the dialog for it is open. */
  changing: boolean
  openChange: () => void
  closeChange: () => void
  /** Turn the switch for storing HMRC and GOV.UK sign-ins, after asking. */
  toggleSwitch: (allowed: boolean) => void
  /** The switch is being changed. */
  switching: boolean
}

export interface VaultSetUpState {
  passphrase: string
  setPassphrase: (v: string) => void
  again: string
  setAgain: (v: string) => void
  /** What is wrong with the passphrases typed, shown under the second. */
  error: string | null
  /** A refusal that belongs to neither field. */
  problem: string | null
  problemId: string
  saving: boolean
  submit: (e: FormEvent<HTMLFormElement>) => void
}

export interface ChangePassphraseState {
  current: string
  setCurrent: (v: string) => void
  next: string
  setNext: (v: string) => void
  again: string
  setAgain: (v: string) => void
  /** A problem by field (`current`, `passphrase`, `confirm`). */
  errors: Record<string, string>
  /** A refusal that belongs to no field. */
  problem: string | null
  problemId: string
  /** How many stored items were sealed again; null until it is done. */
  done: number | null
  /** Everything is being sealed again under the new passphrase. */
  saving: boolean
  submit: (e: FormEvent<HTMLFormElement>) => void
  onClose: () => void
  /** Print the new passphrase sheet, once it is done. */
  printSheet: () => void
  printingSheet: boolean
}

export interface TypedSheetState {
  method: SheetMethod
  passphrase: string
  setPassphrase: (v: string) => void
  error: string | null
  busy: boolean
  submit: (e: FormEvent<HTMLFormElement>) => void
  onClose: () => void
}

/** Where the vault stands: loading, a problem with the way to try again, or the status to show. */
export function useVaultSection(): VaultSectionState {
  const status = useVaultStatus()
  if (status.isPending) return { state: 'loading' }
  if (status.isError) return { state: 'error', error: status.error, retry: () => void status.refetch(), retrying: status.isFetching }
  return { state: 'ready', status: status.data }
}

/** The section while the status is shown: the switch, the sheet and which dialog is open. */
export function useVault(status: VaultStatus): VaultState {
  const [changing, setChanging] = useState(false)
  const [printing, setPrinting] = useState<SheetMethod | null>(null)
  const confirm = useConfirm()
  const switchIt = useApiMutation('vault.setGovernmentSignIn', { invalidates: VAULT_QUERIES, onError: (err) => toast.error('The switch wasn’t changed', { description: err.message }) })
  const sheet = useVaultSheet()

  const toggle = async (allowed: boolean): Promise<void> => {
    const ok = allowed
      ? await confirm({ title: 'Allow HMRC and GOV.UK sign-in details to be stored for this practice?', body: 'Client sign-ins will still need the client’s permission on record, and every reveal is logged with whether the client was present.', confirmLabel: 'Allow them' })
      : await confirm({ title: 'Stop storing new HMRC and GOV.UK sign-in details?', body: 'Anything already stored stays until it is removed or a client withdraws permission.', confirmLabel: 'Stop storing them' })
    if (ok) switchIt.mutate({ allowed }, { onSuccess: () => toast.success(allowed ? 'Government sign-ins can now be stored' : 'New government sign-ins are no longer stored') })
  }

  return {
    status,
    sheet,
    startSheet: (method) => (status.sheet.availableUntil ? void sheet.run(method, null) : setPrinting(method)),
    printing,
    closePrinting: () => setPrinting(null),
    changing,
    openChange: () => setChanging(true),
    closeChange: () => setChanging(false),
    toggleSwitch: (allowed) => void toggle(allowed),
    switching: switchIt.isPending
  }
}

/** Print or save the sheet, asking for the partner's password again when it wasn't confirmed lately. */
export function useVaultSheet(): VaultSheetState {
  const queryClient = useQueryClient()
  const [busy, setBusy] = useState<SheetMethod | null>(null)
  const print = useApiMutation('vault.printSheet')
  const pdf = useApiMutation('vault.saveSheetPdf')
  const run = async (method: SheetMethod, passphrase: string | null): Promise<boolean> => {
    setBusy(method)
    try {
      const r = await withReauth(() => (method === 'print' ? print : pdf).mutateAsync(passphrase ? { passphrase } : undefined), { action: 'print the passphrase sheet' })
      for (const c of VAULT_QUERIES) void queryClient.invalidateQueries({ queryKey: [c] })
      if (r.done) toast.success(method === 'pdf' ? 'Passphrase sheet saved' : 'Passphrase sheet printed', { description: 'Seal it in an envelope and keep it in the safe, apart from the recovery sheet.' })
      return r.done
    } catch (err) {
      if (err instanceof ReauthCancelled) return false
      throw err
    } finally {
      setBusy(null)
    }
  }
  return { busy, run }
}

/** Setting the vault up: the passphrase typed twice, checked here, then sent. */
export function useVaultSetUp(onDone?: () => void): VaultSetUpState {
  const [passphrase, setPassphrase] = useState('')
  const [again, setAgain] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const problemId = useId()
  const setUp = useApiMutation('vault.setUp', { invalidates: VAULT_QUERIES })

  const submit = (e: FormEvent<HTMLFormElement>): void => {
    e.preventDefault()
    const p = passphraseProblem(passphrase)
    if (p) {
      setError(p)
      return
    }
    if (again !== passphrase) {
      setError('The two passphrases don’t match.')
      return
    }
    setUp.mutate(
      { passphrase, confirm: again },
      {
        onSuccess: () => {
          toast.success('The vault is set up', { description: 'Print the passphrase sheet now: the passphrase is never stored, so this is the one chance.' })
          setPassphrase('')
          setAgain('')
          onDone?.()
        },
        onError: (err) => {
          const f = refusedField(err)
          if (f.field === 'passphrase' || f.field === 'confirm') setError(f.message)
          else setProblem(f.message)
        }
      }
    )
  }

  return {
    passphrase,
    setPassphrase: (v) => {
      setPassphrase(v)
      setError(null)
    },
    again,
    setAgain: (v) => {
      setAgain(v)
      setError(null)
    },
    error,
    problem,
    problemId,
    saving: setUp.isPending,
    submit
  }
}

/** Changing the passphrase: the current one and the new one twice, checked here, then sent with the partner's password again. */
export function useChangePassphrase(onClose: () => void): ChangePassphraseState {
  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')
  const [again, setAgain] = useState('')
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [problem, setProblem] = useState<string | null>(null)
  const [done, setDone] = useState<number | null>(null)
  const problemId = useId()
  const change = useApiMutation('vault.changePassphrase', { invalidates: VAULT_QUERIES })
  const sheet = useVaultSheet()

  const send = async (): Promise<void> => {
    const p = passphraseProblem(next, { current })
    if (!current) return setErrors({ current: 'Enter the current passphrase.' })
    if (p) return setErrors({ passphrase: p })
    if (again !== next) return setErrors({ confirm: 'The two new passphrases don’t match.' })
    try {
      const r = await withReauth(() => change.mutateAsync({ current, passphrase: next, confirm: again }), { action: 'change the vault passphrase' })
      setDone(r.resealed)
      setCurrent('')
      setNext('')
      setAgain('')
    } catch (err) {
      if (err instanceof ReauthCancelled) return
      const f = refusedField(err)
      if (f.field) setErrors({ [f.field]: f.message })
      else setProblem(f.message)
    }
  }

  return {
    current,
    setCurrent: (v) => void (setCurrent(v), setErrors({})),
    next,
    setNext: (v) => void (setNext(v), setErrors({})),
    again,
    setAgain: (v) => void (setAgain(v), setErrors({})),
    errors,
    problem,
    problemId,
    done,
    saving: change.isPending,
    submit: (e) => {
      e.preventDefault()
      if (done === null) void send()
    },
    onClose,
    printSheet: () => void sheet.run('print', null),
    printingSheet: sheet.busy === 'print'
  }
}

/** Printing or saving the sheet with the passphrase typed: checked by main first, closing once it went out. */
export function useTypedSheet(method: SheetMethod, onClose: () => void, run: VaultSheetState['run']): TypedSheetState {
  const [passphrase, setPassphrase] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  return {
    method,
    passphrase,
    setPassphrase: (v) => void (setPassphrase(v), setError(null)),
    error,
    busy,
    submit: (e) => {
      e.preventDefault()
      if (!passphrase) return setError('Enter the vault passphrase.')
      setBusy(true)
      run(method, passphrase)
        .then((done) => {
          if (done) onClose()
        })
        .catch((err: unknown) => setError(errorMessage(err)))
        .finally(() => setBusy(false))
    },
    onClose
  }
}
