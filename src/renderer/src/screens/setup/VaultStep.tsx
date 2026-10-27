/**
 * The first-run wizard's Vault passphrase step: choose the passphrase that
 * seals stored logins and posted authorisation codes (never stored
 * anywhere), then print its sheet, the one chance while the app still holds
 * it. It can be left for Settings → Vault. Owned by the references domain.
 */
import { ArrowLeft, ArrowRight, CircleCheck, FileDown, KeyRound, LockKeyhole, Printer, ShieldCheck } from 'lucide-react'
import { VAULT_IDLE_MINUTES } from '@shared/domain/reference-types'
import { GlassButton, GlassPanel, Loading, LoadProblem, toast, useConfirm } from '@renderer/components/ui'
import { ReauthCancelled, withReauth } from '@renderer/components/session/reauth'
import { useApiMutation } from '@renderer/lib/api'
import { formatDateTime } from '@renderer/lib/format'
import { SetUp } from '@renderer/screens/settings/VaultSection'
import { VAULT_QUERIES, useVaultStatus } from '@renderer/screens/practice/kit'
import type { SetupStepProps } from './steps'

const POINTS = [
  { icon: KeyRound, text: 'Client portal logins, the practice’s own, and the codes HMRC posts are sealed under this passphrase, apart from the database key.' },
  { icon: LockKeyhole, text: `It is never stored and never in a backup. The vault locks itself after ${VAULT_IDLE_MINUTES} minutes without use, and every look at a secret is recorded.` },
  { icon: ShieldCheck, text: 'Clients’ HMRC and GOV.UK sign-ins are stored only once a partner switches that on (Settings → Vault) and each client’s permission is on record.' }
]

export default function VaultStep({ next, back, isFirst }: SetupStepProps): JSX.Element {
  const status = useVaultStatus()
  const confirm = useConfirm()
  const print = useApiMutation('vault.printSheet', { invalidates: VAULT_QUERIES })
  const pdf = useApiMutation('vault.saveSheetPdf', { invalidates: VAULT_QUERIES })
  const s = status.data
  const setUp = !!s?.setUp
  const printable = !!s?.sheet.availableUntil
  const printed = !!s?.sheet.last && !s.sheet.outOfDate

  const output = async (method: 'print' | 'pdf'): Promise<void> => {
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

  return (
    <div>
      <p className="text-sm leading-6 text-fg-muted">Choose the passphrase that seals the vault. A few words are easiest to remember and type; write it down and keep it in the safe.</p>
      <ul className="mt-4 flex flex-col gap-2.5">
        {POINTS.map(({ icon: Icon, text }) => (
          <li key={text} className="flex items-start gap-2.5 text-[13px] leading-5 text-fg">
            <Icon size={15} strokeWidth={1.9} className="mt-0.5 shrink-0 text-accent-text" aria-hidden />
            <span>{text}</span>
          </li>
        ))}
      </ul>
      <div className="mt-5">
        {status.isError ? (
          <LoadProblem size="sm" title="The vault couldn’t be read" error={status.error} onRetry={() => void status.refetch()} retrying={status.isFetching} />
        ) : !s ? (
          <Loading inline label="Reading the vault…" />
        ) : !s.setUp ? (
          s.can.setUp ? (
            <SetUp />
          ) : (
            <p className="text-[13px] text-fg-muted">A partner sets the vault up once, with a passphrase.</p>
          )
        ) : (
          <GlassPanel tone={printed ? 'success' : 'default'} padding="md">
            <p className="flex items-center gap-2 text-sm font-semibold text-fg">
              <CircleCheck size={17} aria-hidden className="text-success" />
              The vault is set up
            </p>
            {printable ? (
              <>
                <p className="mt-1 text-[13px] leading-5 text-fg-muted">
                  {printed ? `The passphrase sheet was ${s.sheet.last?.method === 'pdf' ? 'saved' : 'printed'}. Seal it in an envelope and keep it in the safe.` : `Print the passphrase sheet now: the app holds the passphrase until ${formatDateTime(s.sheet.availableUntil).split(', ')[1]} and never again.`}
                </p>
                {!printed && (
                  <div className="mt-3 flex flex-col gap-2 sm:flex-row">
                    <GlassButton variant="primary" icon={Printer} loading={print.isPending} disabled={pdf.isPending} onClick={() => void output('print')} data-testid="vault-step-print">
                      Print the passphrase sheet…
                    </GlassButton>
                    <GlassButton icon={FileDown} loading={pdf.isPending} disabled={print.isPending} onClick={() => void output('pdf')} data-testid="vault-step-pdf">
                      Save as PDF…
                    </GlassButton>
                  </div>
                )}
              </>
            ) : (
              <p className="mt-1 text-[13px] leading-5 text-fg-muted">{printed ? 'Its passphrase sheet is in the safe.' : 'Its passphrase sheet can be printed from Settings → Vault, with the passphrase typed in.'}</p>
            )}
          </GlassPanel>
        )}
      </div>
      <div className="mt-6 flex justify-between gap-2">
        <GlassButton variant="ghost" icon={ArrowLeft} onClick={back} disabled={isFirst}>
          Back
        </GlassButton>
        {setUp ? (
          <GlassButton variant="primary" icon={ArrowRight} iconPosition="end" onClick={() => void carryOn()}>
            Continue
          </GlassButton>
        ) : (
          <GlassButton variant="ghost" icon={ArrowRight} iconPosition="end" onClick={next}>
            Skip for now
          </GlassButton>
        )}
      </div>
    </div>
  )
}
