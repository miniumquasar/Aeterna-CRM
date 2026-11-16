/**
 * The first-run question (07 §41, as §56.1 changes it), shown by the wizard
 * while nobody can sign in and no firm has been saved: does the practice
 * already use AETERNA CRM? *Yes* brings it onto this PC from a backup file
 * (the restore dialog); *No* starts a new practice, with or without the
 * master workbook brought in as soon as the first partner exists. Only what
 * is built is offered: the practice's shared folder and a network share are
 * absent until their stages, never shown switched off. Visual only: the
 * wizard (SetupWizard.tsx) decides what each choice does. Owned by the auth
 * domain.
 */
import type { ReactNode } from 'react'
import { ArchiveRestore, ArrowRight, FileSpreadsheet } from 'lucide-react'
import { PRODUCT_NAME } from '@shared/product'
import { GlassButton, GlassPanel } from '@renderer/components/ui'

export interface FirstRunChoiceProps {
  /** No: set up a new practice, from Firm details. */
  onNew: () => void
  /** No: the same wizard, which opens the Import step as soon as the first partner exists. */
  onNewWithImport: () => void
  /** Yes: the restore dialog, from a backup file. */
  onRestore: () => void
}

function Answer({ id, title, children }: { id: string; title: string; children: ReactNode }): JSX.Element {
  return (
    <section aria-labelledby={id} className="glass-sunken rounded-xl px-4 py-3.5">
      <h3 id={id} className="text-sm font-semibold leading-5 text-fg">
        {title}
      </h3>
      {children}
    </section>
  )
}

export function FirstRunChoice({ onNew, onNewWithImport, onRestore }: FirstRunChoiceProps): JSX.Element {
  return (
    <GlassPanel tone="raised" padding="lg" as="section" aria-labelledby="first-run-title" data-testid="first-run">
      <p className="text-xs font-semibold uppercase tracking-[0.16em] text-fg-subtle">Before you start</p>
      <h2 id="first-run-title" className="mb-5 mt-1 font-display text-xl font-semibold text-fg">
        Does your practice already use {PRODUCT_NAME}?
      </h2>
      <div className="flex flex-col gap-4">
        <Answer id="first-run-yes" title="Yes: bring it onto this PC">
          <p className="mt-0.5 text-[13px] leading-5 text-fg-muted">Where is it?</p>
          <GlassButton icon={ArchiveRestore} className="mt-3" onClick={onRestore} data-testid="first-run-restore">
            From a backup file
          </GlassButton>
          <p className="mt-3 text-xs leading-5 text-fg-subtle">
            For replacing a PC, or for a second PC that only needs to look. Work done on this PC afterwards stays on this PC. It does not go back to the other one.
          </p>
        </Answer>
        <Answer id="first-run-no" title="No: set up a new practice">
          <p className="mt-0.5 text-[13px] leading-5 text-fg-muted">Both start with the firm’s details and your own partner account.</p>
          <div className="mt-3 flex flex-wrap gap-2">
            <GlassButton variant="primary" icon={ArrowRight} iconPosition="end" onClick={onNew} data-testid="first-run-new">
              Start a new practice
            </GlassButton>
            <GlassButton icon={FileSpreadsheet} onClick={onNewWithImport} data-testid="first-run-new-import">
              Start a new practice and bring in our workbook
            </GlassButton>
          </div>
          <p className="mt-3 text-xs leading-5 text-fg-subtle">With the workbook, the Import step comes as soon as your partner account exists, rather than at the end.</p>
        </Answer>
      </div>
    </GlassPanel>
  )
}
