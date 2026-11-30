/**
 * The first-run question (07 §41, as §56.1 changes it), shown by the wizard
 * while nobody can sign in and no firm has been saved: does the practice
 * already use AETERNA CRM? *Yes* asks "Where is it?": from a backup file
 * (the restore dialog), or, with the networkFolders switch on (the wizard
 * passes `networkFolder`), from the practice's network folder (way 2,
 * 07 §56.3), which opens the practice already there and restarts. *No*
 * starts a new practice, with or without the master workbook brought in as
 * soon as the first partner exists. Only what is built is offered: the
 * practice's OneDrive or iCloud Drive folder and the practice's host PC are
 * absent until their stages, as the network folder is with the switch off,
 * never shown switched off. Visual only: the wizard (SetupWizard.tsx)
 * decides what each choice does, and every call sits in useNetworkFolder.ts.
 * Owned by the auth domain.
 */
import type { ReactNode } from 'react'
import { ArchiveRestore, ArrowRight, FileSpreadsheet, FolderOpen } from 'lucide-react'
import { PRODUCT_NAME } from '@shared/product'
import { GlassButton, GlassPanel, Loading } from '@renderer/components/ui'
import type { NetworkFolderOpening } from './useNetworkFolder'

export interface FirstRunChoiceProps {
  /** No: set up a new practice, from Firm details. */
  onNew: () => void
  /** No: the same wizard, which opens the Import step as soon as the first partner exists. */
  onNewWithImport: () => void
  /** Yes: the restore dialog, from a backup file. */
  onRestore: () => void
  /** Yes: from the practice's network folder (way 2); absent with the networkFolders switch off, and the choice with it. */
  networkFolder?: NetworkFolderOpening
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

export function FirstRunChoice({ onNew, onNewWithImport, onRestore, networkFolder }: FirstRunChoiceProps): JSX.Element {
  // While the network folder's call runs, or the app is about to restart into it, every button is off.
  const off = !!networkFolder && (networkFolder.working || networkFolder.restarting !== null)
  return (
    <GlassPanel tone="raised" padding="lg" as="section" aria-labelledby="first-run-title" data-testid="first-run">
      <p className="text-xs font-semibold uppercase tracking-[0.16em] text-fg-subtle">Before you start</p>
      <h2 id="first-run-title" className="mb-5 mt-1 font-display text-xl font-semibold text-fg">
        Does your practice already use {PRODUCT_NAME}?
      </h2>
      <div className="flex flex-col gap-4">
        <Answer id="first-run-yes" title="Yes: bring it onto this PC">
          <p className="mt-0.5 text-[13px] leading-5 text-fg-muted">Where is it?</p>
          <GlassButton icon={ArchiveRestore} className="mt-3" disabled={off} onClick={onRestore} data-testid="first-run-restore">
            From a backup file
          </GlassButton>
          <p className="mt-3 text-xs leading-5 text-fg-subtle">
            For replacing a PC, or for a second PC that only needs to look. Work done on this PC afterwards stays on this PC. It does not go back to the other one.
          </p>
          {networkFolder && (
            <>
              <GlassButton
                icon={FolderOpen}
                className="mt-4"
                loading={networkFolder.working}
                disabled={off}
                onClick={networkFolder.open}
                data-testid="first-run-network-folder"
              >
                {networkFolder.refusal ? 'Choose another folder' : 'From the practice’s network folder'}
              </GlassButton>
              <p className="mt-3 text-xs leading-5 text-fg-subtle">
                For another of the practice’s PCs, when its data is in a shared network folder. One PC at a time can use it, and you type the key from the recovery sheet once on this PC.
              </p>
              {networkFolder.refusal && (
                <p role="alert" className="mt-3 text-[13px] leading-5 text-danger">
                  {networkFolder.refusal}
                </p>
              )}
              {networkFolder.restarting && (
                <div className="mt-4">
                  <Loading inline label={networkFolder.restarting.message} />
                  <p className="ref-figures mt-1 break-all font-mono text-xs leading-5 text-fg-subtle">{networkFolder.restarting.root}</p>
                </div>
              )}
            </>
          )}
        </Answer>
        <Answer id="first-run-no" title="No: set up a new practice">
          <p className="mt-0.5 text-[13px] leading-5 text-fg-muted">Both start with the firm’s details and your own partner account.</p>
          <div className="mt-3 flex flex-wrap gap-2">
            <GlassButton variant="primary" icon={ArrowRight} iconPosition="end" disabled={off} onClick={onNew} data-testid="first-run-new">
              Start a new practice
            </GlassButton>
            <GlassButton icon={FileSpreadsheet} disabled={off} onClick={onNewWithImport} data-testid="first-run-new-import">
              Start a new practice and bring in our workbook
            </GlassButton>
          </div>
          <p className="mt-3 text-xs leading-5 text-fg-subtle">With the workbook, the Import step comes as soon as your partner account exists, rather than at the end.</p>
        </Answer>
      </div>
    </GlassPanel>
  )
}
