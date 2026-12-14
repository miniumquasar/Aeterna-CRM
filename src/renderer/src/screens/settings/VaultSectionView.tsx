/**
 * Settings → Vault (partners), drawn: where the vault stands (set up, locked
 * or unlocked and until when, how many logins and which to follow up), the
 * set-up form while it is not set up, the passphrase and the way to change
 * it, the passphrase sheet (printed at once just after the passphrase is
 * chosen, or with the passphrase typed), and the practice's switch for
 * storing HMRC and GOV.UK sign-ins; and the dialogs for setting it up,
 * changing the passphrase and typing it for the sheet. Visual only
 * (CLAUDE.md, State Separation; 03_UI_Spec §7.1): everything shown and done
 * comes from the hooks in useVaultSection.ts, and the set-up form and the
 * open dialogs come in as given. Owned by the references domain.
 */
import type { ReactNode } from 'react'
import { CircleCheck, FileDown, KeyRound, LockKeyhole, Printer, ShieldAlert } from 'lucide-react'
import { GOVERNMENT_SIGN_IN_NOTICE, MIN_PASSPHRASE_LENGTH, VAULT_IDLE_MINUTES } from '@shared/domain/reference-types'
import { ReadOnlyNote } from '@renderer/components/licence/ReadOnlyNote'
import { WriteButton } from '@renderer/components/licence/WriteButton'
import { PasswordField } from '@renderer/components/session/PasswordField'
import { Banner } from '@renderer/components/system/Banner'
import { GlassBadge, GlassButton, GlassModal, Toggle } from '@renderer/components/ui'
import { formatDateTime, formatRelative, plural } from '@renderer/lib/format'
import { Problem, VaultLine } from '@renderer/screens/practice/kit'
import type { ChangePassphraseState, TypedSheetState, VaultSetUpState, VaultState } from './useVaultSection'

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

export interface VaultSectionViewProps extends VaultState {
  /** The set-up form (SetUp), drawn while the vault is not set up and this partner may set it up. */
  setUpForm: ReactNode
  /** The dialogs open over the section (changing the passphrase, typing it for the sheet). */
  children?: ReactNode
}

export function VaultSectionView({ status: s, sheet, startSheet, openChange, toggleSwitch, switching, setUpForm, children }: VaultSectionViewProps): JSX.Element {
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
        {!s.setUp && (s.can.setUp ? setUpForm : <p className="mt-3 text-[13px] text-fg-muted">A partner sets the vault up once, with a passphrase.</p>)}
      </Block>

      {s.setUp && (
        <Block
          id="vault-passphrase"
          title="The passphrase"
          description="Changing it opens every stored login, password and posted code with the current passphrase and seals them again under the new one, all at once: everything moves or nothing does."
          actions={
            s.can.administer && (
              <WriteButton icon={KeyRound} onClick={openChange} data-testid="vault-change">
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
            <GlassButton icon={Printer} variant={s.sheet.availableUntil ? 'primary' : 'secondary'} loading={sheet.busy === 'print'} disabled={!!sheet.busy} onClick={() => startSheet('print')} data-testid="vault-print">
              Print the passphrase sheet…
            </GlassButton>
            <GlassButton icon={FileDown} loading={sheet.busy === 'pdf'} disabled={!!sheet.busy} onClick={() => startSheet('pdf')} data-testid="vault-save-pdf">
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
          onChange={toggleSwitch}
          disabled={!s.can.administer || switching}
          label="Store HMRC and GOV.UK sign-in details for this practice"
          description={s.governmentSignIn.changedAt ? `${s.governmentSignIn.allowed ? 'Switched on' : 'Switched off'} by ${s.governmentSignIn.changedBy}, ${formatRelative(s.governmentSignIn.changedAt)}.` : 'Off on a fresh installation. A partner switches it on.'}
        />
      </Block>

      {children}
    </div>
  )
}

/** Setting the vault up: the passphrase typed twice. Also drawn by the setup wizard's vault step. */
export function VaultSetUpView({ passphrase, setPassphrase, again, setAgain, error, problem, problemId, saving, submit }: VaultSetUpState): JSX.Element {
  return (
    <form className="mt-4 flex max-w-md flex-col gap-4" onSubmit={submit}>
      <ReadOnlyNote what="set up the vault" />
      <PasswordField
        label="Vault passphrase"
        value={passphrase}
        onChange={setPassphrase}
        autoComplete="new-password"
        hint={`At least ${MIN_PASSPHRASE_LENGTH} characters: a few words are easiest to remember and type. It is never stored, so write it down and keep it in the safe.`}
        strength={{}}
        testId="vault-new-passphrase"
      />
      <PasswordField label="Type it again" value={again} onChange={setAgain} autoComplete="new-password" error={error} testId="vault-new-passphrase-again" />
      <Problem id={problemId} message={problem} />
      <WriteButton type="submit" variant="primary" icon={LockKeyhole} loading={saving} className="self-start" aria-describedby={problem ? problemId : undefined} data-testid="vault-set-up">
        Set up the vault
      </WriteButton>
    </form>
  )
}

/** Changing the passphrase, then how many stored items were sealed again and the way to print the new sheet. */
export function ChangePassphraseDialogView({ current, setCurrent, next, setNext, again, setAgain, errors, problem, problemId, done, saving, submit, onClose, printSheet, printingSheet }: ChangePassphraseState): JSX.Element {
  return (
    <GlassModal
      open
      onClose={saving ? () => undefined : onClose}
      title={done !== null ? 'The passphrase is changed' : 'Change the vault passphrase'}
      description={done !== null ? undefined : 'Every stored login, password and posted code is sealed again under the new passphrase, all at once. The old passphrase stops working the moment it is done.'}
      size="md"
      closeOnBackdrop={false}
      onSubmit={submit}
      footer={
        done !== null ? (
          <>
            <GlassButton variant="ghost" onClick={onClose}>
              Close
            </GlassButton>
            <GlassButton variant="primary" icon={Printer} loading={printingSheet} onClick={printSheet}>
              Print the new passphrase sheet…
            </GlassButton>
          </>
        ) : (
          <>
            <GlassButton variant="ghost" onClick={onClose} disabled={saving}>
              Cancel
            </GlassButton>
            <GlassButton variant="primary" type="submit" loading={saving} aria-describedby={problem ? problemId : undefined} data-testid="vault-change-save">
              {saving ? 'Sealing everything again…' : 'Change the passphrase'}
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
          <PasswordField label="Current passphrase" value={current} onChange={setCurrent} autoComplete="current-password" error={errors.current ?? null} firstFocus />
          <PasswordField label="New passphrase" value={next} onChange={setNext} autoComplete="new-password" hint={`At least ${MIN_PASSPHRASE_LENGTH} characters, different from the current one.`} error={errors.passphrase ?? null} strength={{}} />
          <PasswordField label="Type the new passphrase again" value={again} onChange={setAgain} autoComplete="new-password" error={errors.confirm ?? null} />
          <Problem id={problemId} message={problem} />
        </div>
      )}
    </GlassModal>
  )
}

/** Printing or saving the sheet with the vault passphrase typed. */
export function TypedSheetDialogView({ method, passphrase, setPassphrase, error, busy, submit, onClose }: TypedSheetState): JSX.Element {
  return (
    <GlassModal
      open
      onClose={busy ? () => undefined : onClose}
      title={method === 'pdf' ? 'Save the passphrase sheet as a PDF' : 'Print the passphrase sheet'}
      description="Type the vault passphrase. It is checked first, so a mistyped one is never put on paper, and it isn’t kept afterwards."
      size="sm"
      closeOnBackdrop={false}
      onSubmit={submit}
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
        <PasswordField label="Vault passphrase" value={passphrase} onChange={setPassphrase} autoComplete="current-password" error={error} firstFocus />
      </div>
    </GlassModal>
  )
}
