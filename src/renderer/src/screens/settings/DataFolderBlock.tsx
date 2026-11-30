/**
 * Settings → Backups → *The data folder* (07 §58.4, §60.3; OD-105), drawn:
 * the data folder's path, a badge (*This PC*, or *Shared network folder, one
 * PC at a time*), **Move the practice…**, a dialog that moves nothing and
 * explains how a practice changes place or way (a backup here, AETERNA CRM
 * started in the new place, the backup restored there), and **Open the
 * folder**. While AETERNA CRM is read-only the block is shown with both
 * buttons off. Shown to partners, with the networkFolders switch on (off
 * until P9.59).
 *
 * Visual only (CLAUDE.md, State Separation; 03_UI_Spec §7.1): every call and
 * the dialog's open state sit in useDataFolderBlock.ts, and BackupsSection.tsx
 * decides when it is shown. Owned by the backup domain.
 */
import type { ReactNode } from 'react'
import { ArchiveRestore, DatabaseBackup, FolderOpen, MonitorSmartphone, Truck, type LucideIcon } from 'lucide-react'
import type { DataFolderKind } from '@shared/contracts/system'
import { PRODUCT_NAME } from '@shared/product'
import { GlassBadge, GlassButton, GlassModal, Loading, LoadProblem } from '@renderer/components/ui'
import type { DataFolderBlockState } from './useDataFolderBlock'

export type DataFolderBlockProps = Exclude<DataFolderBlockState, { state: 'hidden' }>

const BADGE: Record<DataFolderKind, { tone: 'neutral' | 'info'; words: string }> = {
  local: { tone: 'neutral', words: 'This PC' },
  network: { tone: 'info', words: 'Shared network folder, one PC at a time' }
}

const ABOUT: Record<DataFolderKind, string> = {
  local: 'Kept in this PC’s own data folder. Backups can go to another drive or a network folder.',
  network: 'One PC at a time can use it. The key stays on each PC, never on the share.'
}

function Step({ n, icon: Icon, title, children }: { n: number; icon: LucideIcon; title: string; children: ReactNode }): JSX.Element {
  return (
    <li className="flex gap-3">
      <span aria-hidden className="glass-sunken mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-fg-muted">
        <Icon size={15} />
      </span>
      <div className="min-w-0">
        <p className="font-semibold text-fg">
          {n}. {title}
        </p>
        <p className="mt-0.5">{children}</p>
      </div>
    </li>
  )
}

function MoveThePractice({ open, onClose }: { open: boolean; onClose: () => void }): JSX.Element {
  return (
    <GlassModal
      open={open}
      onClose={onClose}
      title="Move the practice"
      description="Nothing is moved from here. A practice changes place, or the way its data is kept, through a backup and a restore."
      footer={
        <GlassButton variant="primary" onClick={onClose}>
          Close
        </GlassButton>
      }
    >
      <ol className="flex flex-col gap-4" data-testid="data-folder-move-steps">
        <Step n={1} icon={DatabaseBackup} title="Make a backup here">
          Once everyone has finished for the day, use Back up now, above, to a folder the new place can reach, such as a USB drive or the network share. Work done here after the backup isn’t in it. Keep the recovery sheet to hand: the backup opens only with its key.
        </Step>
        <Step n={2} icon={MonitorSmartphone} title={`Start ${PRODUCT_NAME} in the new place`}>
          For a shared network folder, make a new practice there through the first run: No: set up a new practice, then In a shared network folder. For another PC, choose the first run’s Yes: bring it onto this PC, then From a backup file.
        </Step>
        <Step n={3} icon={ArchiveRestore} title="Restore the backup there">
          In the new practice, a partner restores it from Settings → Backups with Restore from a file…; on another PC, the first run’s restore does it. Type the key from the recovery sheet when asked.
        </Step>
      </ol>
      <p className="mt-4">The practice’s data here is left as it is: nothing is deleted or changed.</p>
    </GlassModal>
  )
}

export function DataFolderBlock(props: DataFolderBlockProps): JSX.Element {
  const ready = props.state === 'ready' ? props : null
  const off = !ready || ready.readOnly
  return (
    <section aria-labelledby="backups-data-folder" className="hairline border-t pt-6" data-testid="data-folder-block">
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 id="backups-data-folder" className="font-display text-[15px] font-semibold text-fg">
            The data folder
          </h3>
          <p className="mt-0.5 max-w-2xl text-[13px] leading-5 text-fg-muted">
            The folder holding the practice’s database and documents. Changing its place, or the way it is kept, goes through a backup and a restore.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <GlassButton size="sm" icon={Truck} disabled={off} onClick={ready?.openMove} data-testid="data-folder-move">
            Move the practice…
          </GlassButton>
          <GlassButton size="sm" variant="ghost" icon={FolderOpen} loading={ready?.openingFolder} disabled={off} onClick={ready?.openFolder} data-testid="data-folder-open">
            Open the folder
          </GlassButton>
        </div>
      </div>
      {props.state === 'loading' && <Loading label="Reading where the data is…" />}
      {props.state === 'error' && <LoadProblem size="sm" title="The data folder couldn’t be read" error={props.error} onRetry={props.retry} retrying={props.retrying} />}
      {ready && (
        <div className="glass-sunken flex flex-col gap-2 rounded-xl px-4 py-3">
          <div className="flex flex-wrap items-center gap-2">
            <GlassBadge tone={BADGE[ready.kind].tone} dot>
              {BADGE[ready.kind].words}
            </GlassBadge>
          </div>
          <p className="break-all font-mono text-[12.5px] leading-5 text-fg" translate="no" data-testid="data-folder-path">
            {ready.root}
          </p>
          <p className="text-[13px] leading-5 text-fg-muted">{ABOUT[ready.kind]}</p>
          {ready.readOnlyReason && <p className="text-[13px] leading-5 text-fg-muted">{ready.readOnlyReason}</p>}
        </div>
      )}
      {ready && <MoveThePractice open={ready.moveOpen} onClose={ready.closeMove} />}
    </section>
  )
}
