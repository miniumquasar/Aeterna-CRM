/**
 * The first-run wizard's Vault passphrase step, drawn: what the vault
 * seals, then setting it up (or who can), and once it is set up, printing
 * the passphrase sheet while the app still holds the passphrase, and the
 * practice's switch for storing HMRC and GOV.UK sign-ins, with the same
 * label and notice as Settings → Vault (07 §17.2 option (b)). Visual
 * only (CLAUDE.md, State Separation; 03_UI_Spec §7.1): everything it shows
 * and does comes from useVaultStep(). Owned by the references domain.
 */
import { ArrowLeft, ArrowRight, CircleCheck, FileDown, KeyRound, LockKeyhole, Printer, ShieldCheck } from 'lucide-react'
import { GOVERNMENT_SIGN_IN_NOTICE, VAULT_IDLE_MINUTES } from '@shared/domain/reference-types'
import { ReadOnlyNote } from '@renderer/components/licence/ReadOnlyNote'
import { GlassButton, GlassPanel, Loading, LoadProblem, Toggle } from '@renderer/components/ui'
import { SetUp } from '@renderer/screens/settings/VaultSection'
import type { VaultStepState } from './useVaultStep'

const POINTS = [
  { icon: KeyRound, text: 'Client portal logins, the practice’s own, and the codes HMRC posts are sealed under this passphrase, apart from the database key.' },
  { icon: LockKeyhole, text: `It is never stored and never in a backup. The vault locks itself after ${VAULT_IDLE_MINUTES} minutes without use, and every look at a secret is recorded.` },
  { icon: ShieldCheck, text: 'Clients’ HMRC and GOV.UK sign-ins are stored only once a partner switches that on (here, once the vault is set up, or in Settings → Vault) and each client’s permission is on record.' }
]

export function VaultStepView(v: VaultStepState): JSX.Element {
  const s = v.status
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
        {v.problem ? (
          <LoadProblem size="sm" title="The vault couldn’t be read" error={v.problem.error} onRetry={v.problem.retry} retrying={v.problem.retrying} />
        ) : !s ? (
          <Loading inline label="Reading the vault…" />
        ) : !s.setUp ? (
          s.can.setUp ? (
            <SetUp />
          ) : (
            <p className="text-[13px] text-fg-muted">A partner sets the vault up once, with a passphrase.</p>
          )
        ) : (
          <GlassPanel tone={v.printed ? 'success' : 'default'} padding="md">
            <p className="flex items-center gap-2 text-sm font-semibold text-fg">
              <CircleCheck size={17} aria-hidden className="text-success" />
              The vault is set up
            </p>
            {v.printable ? (
              <>
                <p className="mt-1 text-[13px] leading-5 text-fg-muted">
                  {v.printed ? `The passphrase sheet was ${s.sheet.last?.method === 'pdf' ? 'saved' : 'printed'}. Seal it in an envelope and keep it in the safe.` : `Print the passphrase sheet now: the app holds the passphrase until ${v.printableUntil} and never again.`}
                </p>
                {!v.printed && (
                  <div className="mt-3 flex flex-col gap-2 sm:flex-row">
                    <GlassButton variant="primary" icon={Printer} loading={v.printing} disabled={v.savingPdf} onClick={() => v.output('print')} data-testid="vault-step-print">
                      Print the passphrase sheet…
                    </GlassButton>
                    <GlassButton icon={FileDown} loading={v.savingPdf} disabled={v.printing} onClick={() => v.output('pdf')} data-testid="vault-step-pdf">
                      Save as PDF…
                    </GlassButton>
                  </div>
                )}
              </>
            ) : (
              <p className="mt-1 text-[13px] leading-5 text-fg-muted">{v.printed ? 'Its passphrase sheet is in the safe.' : 'Its passphrase sheet can be printed from Settings → Vault, with the passphrase typed in.'}</p>
            )}
          </GlassPanel>
        )}
      </div>
      {v.signIns && (
        <div className="hairline mt-5 border-t pt-5" data-testid="vault-step-switch">
          <ReadOnlyNote what="change the switch" className="mb-3" />
          <Toggle checked={v.signIns.store} onChange={v.signIns.choose} disabled={v.signIns.saving} label="Store HMRC and GOV.UK sign-in details for this practice" description={GOVERNMENT_SIGN_IN_NOTICE} />
          <p className="mt-2 text-xs leading-5 text-fg-muted">
            {v.signIns.recorded ? `${v.signIns.recorded} A change made here is saved when you continue.` : 'Your answer is saved when you continue, under your name. It can be changed later in Settings → Vault.'}
          </p>
        </div>
      )}
      <div className="mt-6 flex justify-between gap-2">
        <GlassButton variant="ghost" icon={ArrowLeft} onClick={v.back} disabled={v.isFirst}>
          Back
        </GlassButton>
        {v.setUp ? (
          <GlassButton variant="primary" icon={ArrowRight} iconPosition="end" loading={v.signIns?.saving} onClick={v.carryOn}>
            Continue
          </GlassButton>
        ) : (
          <GlassButton variant="ghost" icon={ArrowRight} iconPosition="end" onClick={v.skip}>
            Skip for now
          </GlassButton>
        )}
      </div>
    </div>
  )
}
