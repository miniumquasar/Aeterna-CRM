/**
 * Settings → Vault (partners): where the vault stands (set up, locked or
 * unlocked and until when, how many logins and which to follow up), setting
 * it up with its passphrase, the practice's switch for storing HMRC and
 * GOV.UK sign-ins, changing the passphrase (everything is sealed again at
 * once), and the passphrase sheet: printed once just after the passphrase
 * is chosen, or again with the passphrase typed and checked first. Owned by
 * the references domain.
 */
import { useId, useState, type ReactNode } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { CircleCheck, FileDown, KeyRound, LockKeyhole, Printer, ShieldAlert } from 'lucide-react'
import type { VaultStatus } from '@shared/contracts/references'
import { GOVERNMENT_SIGN_IN_NOTICE, MIN_PASSPHRASE_LENGTH, VAULT_IDLE_MINUTES, passphraseProblem } from '@shared/domain/reference-types'
import { ReauthCancelled, withReauth } from '@renderer/components/session/reauth'
import { PasswordField } from '@renderer/components/session/PasswordField'
import { Banner } from '@renderer/components/system/Banner'
import { GlassBadge, GlassButton, GlassModal, Loading, LoadProblem, Toggle, toast, useConfirm } from '@renderer/components/ui'
import { ReadOnlyNote } from '@renderer/components/licence/ReadOnlyNote'
import { WriteButton } from '@renderer/components/licence/WriteButton'
import { errorMessage, useApiMutation } from '@renderer/lib/api'
import { formatDateTime, formatRelative, plural } from '@renderer/lib/format'
import { refusedField } from '@renderer/screens/clients/kit/ui'
import { Problem, VAULT_QUERIES, VaultLine, useVaultStatus } from '@renderer/screens/practice/kit'

function Block({ id, title, description, actions, children }: { id: string; title: string; description?: ReactNode; actions?: ReactNode; children?: ReactNode }): JSX.Element {
  return (
    <section aria-labelledby={id} className="hairline border-t pt-6 first:border-t-0 first:pt-0">
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 id={id} className="font-display text-[15px] font-semibold text-fg">
            {title}
          </h3>
          {description && <p className="mt-0.5 max-w-2xl text-[13px] leading-5 text-fg-muted">{description}</p>}
        </div>
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </div>
      {children}
    </section>
  )
}

export default function VaultSection(): JSX.Element {
  const status = useVaultStatus()
  if (status.isPending) return <Loading label="Reading the vault…" />
  if (status.isError) return <LoadProblem size="sm" title="The vault couldn’t be read" error={status.error} onRetry={() => void status.refetch()} retrying={status.isFetching} />
  return <Vault status={status.data} />
}

function Vault({ status: s }: { status: VaultStatus }): JSX.Element {
  const [changing, setChanging] = useState(false)
  const [printing, setPrinting] = useState<'print' | 'pdf' | null>(null)
  const confirm = useConfirm()
  const switchIt = useApiMutation('vault.setGovernmentSignIn', { invalidates: VAULT_QUERIES, onError: (err) => toast.error('The switch wasn’t changed', { description: err.message }) })
  const sheet = useSheet()

  const toggle = async (allowed: boolean): Promise<void> => {
    const ok = allowed
      ? await confirm({ title: 'Allow HMRC and GOV.UK sign-in details to be stored for this practice?', body: 'Client sign-ins will still need the client’s permission on record, and every reveal is logged with whether the client was present.', confirmLabel: 'Allow them' })
      : await confirm({ title: 'Stop storing new HMRC and GOV.UK sign-in details?', body: 'Anything already stored stays until it is removed or a client withdraws permission.', confirmLabel: 'Stop storing them' })
    if (ok) switchIt.mutate({ allowed }, { onSuccess: () => toast.success(allowed ? 'Government sign-ins can now be stored' : 'New government sign-ins are no longer stored') })
  }

  return (
    <div className="flex flex-col gap-6">
      <Block id="vault-status" title="The vault" description={`Stored logins and posted authorisation codes are sealed under a passphrase that is never stored. The vault locks itself after ${VAULT_IDLE_MINUTES} minutes without use.`}>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm text-fg">
          <VaultLine status={s} />
          {s.setUp && (
            <>
              <span className="text-fg-muted">{plural(s.counts.logins, 'login')} stored</span>
              {s.counts.toFollowUp > 0 && (
                <GlassBadge tone="warning" size="sm">
                  {plural(s.counts.toFollowUp, 'login')} to follow up
                </GlassBadge>
              )}
              <span className="text-fg-muted">{plural(s.counts.clientsWithPermission, 'client')} with permission on record</span>
            </>
          )}
        </div>
        {!s.setUp && (s.can.setUp ? <SetUp /> : <p className="mt-3 text-[13px] text-fg-muted">A partner sets the vault up once, with a passphrase.</p>)}
      </Block>

      {s.setUp && (
        <Block
          id="vault-passphrase"
          title="The passphrase"
          description="Changing it opens every stored login, password and posted code with the current passphrase and seals them again under the new one, all at once: everything moves or nothing does."
          actions={
            s.can.administer && (
              <WriteButton icon={KeyRound} onClick={() => setChanging(true)} data-testid="vault-change">
                Change the passphrase…
              </WriteButton>
            )
          }
        >
          <ReadOnlyNote what="change the passphrase" className="mb-3" />
          {!s.can.administer && <p className="text-[13px] text-fg-muted">A partner changes the passphrase and prints its sheet.</p>}
        </Block>
      )}

      {s.setUp && s.can.administer && (
        <Block
          id="vault-sheet"
          title="The passphrase sheet"
          description={
            s.sheet.availableUntil
              ? `The passphrase just chosen can be printed once, until ${formatDateTime(s.sheet.availableUntil).split(', ')[1]}. After that it is gone from the app, and printing a sheet means typing the passphrase.`
              : 'Prints the passphrase on one page for the safe. The passphrase is typed in and checked first, so a mistyped one is never put on paper, then printed and not kept.'
          }
        >
          {s.sheet.outOfDate && <Banner tone="warning" icon={ShieldAlert} label="Passphrase sheet out of date" title="The sheet in the safe is for an earlier passphrase" body="Print a new one and destroy the old sheet." className="mb-3" />}
          <div className="flex flex-wrap items-center gap-2">
            <GlassButton icon={Printer} variant={s.sheet.availableUntil ? 'primary' : 'secondary'} loading={sheet.busy === 'print'} disabled={!!sheet.busy} onClick={() => (s.sheet.availableUntil ? void sheet.run('print', null) : setPrinting('print'))} data-testid="vault-print">
              Print the passphrase sheet…
            </GlassButton>
            <GlassButton icon={FileDown} loading={sheet.busy === 'pdf'} disabled={!!sheet.busy} onClick={() => (s.sheet.availableUntil ? void sheet.run('pdf', null) : setPrinting('pdf'))} data-testid="vault-save-pdf">
              Save as PDF…
            </GlassButton>
          </div>
          <p className="mt-2 text-xs leading-5 text-fg-muted">
            {s.sheet.last ? (
              <span className="inline-flex items-center gap-1.5 text-success">
                <CircleCheck size={13} aria-hidden />
                {s.sheet.last.method === 'pdf' ? 'Saved as a PDF' : 'Printed'} by {s.sheet.last.by}, {formatRelative(s.sheet.last.at)}
                {s.sheet.outOfDate ? ' (for an earlier passphrase)' : ''}.
              </span>
            ) : (
              'Not printed yet.'
            )}
          </p>
        </Block>
      )}

      <Block id="vault-switch" title="HMRC and GOV.UK sign-ins" description={GOVERNMENT_SIGN_IN_NOTICE}>
        <ReadOnlyNote what="change the switch" className="mb-3" />
        <Toggle
          checked={s.governmentSignIn.allowed}
          onChange={(v) => void toggle(v)}
          disabled={!s.can.administer || switchIt.isPending}
          label="Store HMRC and GOV.UK sign-in details for this practice"
          description={s.governmentSignIn.changedAt ? `${s.governmentSignIn.allowed ? 'Switched on' : 'Switched off'} by ${s.governmentSignIn.changedBy}, ${formatRelative(s.governmentSignIn.changedAt)}.` : 'Off on a fresh installation. A partner switches it on.'}
        />
      </Block>

      {changing && <ChangePassphraseDialog onClose={() => setChanging(false)} />}
      {printing && <TypedSheetDialog method={printing} onClose={() => setPrinting(null)} run={sheet.run} />}
    </div>
  )
}

/** Print or save the sheet, asking for the partner's password again when it wasn't confirmed lately. */
function useSheet(): { busy: 'print' | 'pdf' | null; run: (method: 'print' | 'pdf', passphrase: string | null) => Promise<boolean> } {
  const queryClient = useQueryClient()
  const [busy, setBusy] = useState<'print' | 'pdf' | null>(null)
  const print = useApiMutation('vault.printSheet')
  const pdf = useApiMutation('vault.saveSheetPdf')
  const run = async (method: 'print' | 'pdf', passphrase: string | null): Promise<boolean> => {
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

export function SetUp({ onDone }: { onDone?: () => void } = {}): JSX.Element {
  const [passphrase, setPassphrase] = useState('')
  const [again, setAgain] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const problemId = useId()
  const setUp = useApiMutation('vault.setUp', { invalidates: VAULT_QUERIES })
  return (
    <form
      className="mt-4 flex max-w-md flex-col gap-4"
      onSubmit={(e) => {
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
      }}
    >
      <ReadOnlyNote what="set up the vault" />
      <PasswordField
        label="Vault passphrase"
        value={passphrase}
        onChange={(v) => {
          setPassphrase(v)
          setError(null)
        }}
        autoComplete="new-password"
        hint={`At least ${MIN_PASSPHRASE_LENGTH} characters: a few words are easiest to remember and type. It is never stored, so write it down and keep it in the safe.`}
        strength={{}}
        testId="vault-new-passphrase"
      />
      <PasswordField
        label="Type it again"
        value={again}
        onChange={(v) => {
          setAgain(v)
          setError(null)
        }}
        autoComplete="new-password"
        error={error}
        testId="vault-new-passphrase-again"
      />
      <Problem id={problemId} message={problem} />
      <WriteButton type="submit" variant="primary" icon={LockKeyhole} loading={setUp.isPending} className="self-start" aria-describedby={problem ? problemId : undefined} data-testid="vault-set-up">
        Set up the vault
      </WriteButton>
    </form>
  )
}

function ChangePassphraseDialog({ onClose }: { onClose: () => void }): JSX.Element {
  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')
  const [again, setAgain] = useState('')
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [problem, setProblem] = useState<string | null>(null)
  const [done, setDone] = useState<number | null>(null)
  const problemId = useId()
  const change = useApiMutation('vault.changePassphrase', { invalidates: VAULT_QUERIES })
  const sheet = useSheet()
  const submit = async (): Promise<void> => {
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
  return (
    <GlassModal
      open
      onClose={change.isPending ? () => undefined : onClose}
      title={done !== null ? 'The passphrase is changed' : 'Change the vault passphrase'}
      description={done !== null ? undefined : 'Every stored login, password and posted code is sealed again under the new passphrase, all at once. The old passphrase stops working the moment it is done.'}
      size="md"
      closeOnBackdrop={false}
      onSubmit={(e) => {
        e.preventDefault()
        if (done === null) void submit()
      }}
      footer={
        done !== null ? (
          <>
            <GlassButton variant="ghost" onClick={onClose}>
              Close
            </GlassButton>
            <GlassButton variant="primary" icon={Printer} loading={sheet.busy === 'print'} onClick={() => void sheet.run('print', null)}>
              Print the new passphrase sheet…
            </GlassButton>
          </>
        ) : (
          <>
            <GlassButton variant="ghost" onClick={onClose} disabled={change.isPending}>
              Cancel
            </GlassButton>
            <GlassButton variant="primary" type="submit" loading={change.isPending} aria-describedby={problem ? problemId : undefined} data-testid="vault-change-save">
              {change.isPending ? 'Sealing everything again…' : 'Change the passphrase'}
            </GlassButton>
          </>
        )
      }
    >
      {done !== null ? (
        <p className="text-sm leading-6 text-fg">
          {done ? `${plural(done, 'stored item')} ${done === 1 ? 'was' : 'were'} sealed again under it.` : 'Nothing was stored yet.'} The old passphrase no longer opens the vault, and the vault stays unlocked until it locks itself. Print the new sheet now and destroy the old one.
        </p>
      ) : (
        <div className="flex flex-col gap-4 pt-1">
          <PasswordField label="Current passphrase" value={current} onChange={(v) => void (setCurrent(v), setErrors({}))} autoComplete="current-password" error={errors.current ?? null} autoFocus />
          <PasswordField label="New passphrase" value={next} onChange={(v) => void (setNext(v), setErrors({}))} autoComplete="new-password" hint={`At least ${MIN_PASSPHRASE_LENGTH} characters, different from the current one.`} error={errors.passphrase ?? null} strength={{}} />
          <PasswordField label="Type the new passphrase again" value={again} onChange={(v) => void (setAgain(v), setErrors({}))} autoComplete="new-password" error={errors.confirm ?? null} />
          <Problem id={problemId} message={problem} />
        </div>
      )}
    </GlassModal>
  )
}

function TypedSheetDialog({ method, onClose, run }: { method: 'print' | 'pdf'; onClose: () => void; run: (method: 'print' | 'pdf', passphrase: string | null) => Promise<boolean> }): JSX.Element {
  const [passphrase, setPassphrase] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  return (
    <GlassModal
      open
      onClose={busy ? () => undefined : onClose}
      title={method === 'pdf' ? 'Save the passphrase sheet as a PDF' : 'Print the passphrase sheet'}
      description="Type the vault passphrase. It is checked first, so a mistyped one is never put on paper, and it isn’t kept afterwards."
      size="sm"
      closeOnBackdrop={false}
      onSubmit={(e) => {
        e.preventDefault()
        if (!passphrase) return setError('Enter the vault passphrase.')
        setBusy(true)
        run(method, passphrase)
          .then((done) => {
            if (done) onClose()
          })
          .catch((err: unknown) => setError(errorMessage(err)))
          .finally(() => setBusy(false))
      }}
      footer={
        <>
          <GlassButton variant="ghost" onClick={onClose} disabled={busy}>
            Cancel
          </GlassButton>
          <GlassButton variant="primary" type="submit" icon={method === 'pdf' ? FileDown : Printer} loading={busy}>
            {method === 'pdf' ? 'Save as PDF…' : 'Print…'}
          </GlassButton>
        </>
      }
    >
      <div className="pt-1">
        <PasswordField label="Vault passphrase" value={passphrase} onChange={(v) => void (setPassphrase(v), setError(null))} autoComplete="current-password" error={error} autoFocus />
      </div>
    </GlassModal>
  )
}
