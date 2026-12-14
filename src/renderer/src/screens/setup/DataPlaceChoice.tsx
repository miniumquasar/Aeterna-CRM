/**
 * Question 2 of the first run (07 §56.1): "Where will the practice's data
 * live?", asked for a new practice before Firm details, with the
 * networkFolders switch on. Two cards: **On this PC** (way 1), which goes on
 * to Firm details, and **In a shared network folder** (way 2), whose
 * **Choose the folder…** asks first and restarts the app into the folder.
 * The cards for ways 3 and 4 are absent until they are built, never shown
 * switched off. It is not a wizard step: the step list and "Step n of 7"
 * don't count it.
 *
 * Visual only (CLAUDE.md, State Separation): every call and its questions
 * sit in useNetworkFolder.ts, and the wizard (SetupWizard.tsx) decides when
 * it is shown. Owned by the auth domain.
 */
import type { ReactNode } from 'react'
import { ArrowLeft, ArrowRight, FolderOpen } from 'lucide-react'
import { GlassButton, GlassPanel, Loading } from '@renderer/components/ui'
import type { NetworkFolder } from './useNetworkFolder'

export interface DataPlaceChoiceProps extends Pick<NetworkFolder, 'thisPcFolder' | 'working' | 'refusal' | 'restarting' | 'choose'> {
  /** On this PC: go on to Firm details. */
  onThisPc: () => void
  /** Back to the first-run question; absent when it wasn't asked. */
  onBack?: () => void
}

function Place({ id, title, testId, children }: { id: string; title: string; testId?: string; children: ReactNode }): JSX.Element {
  return (
    <section aria-labelledby={id} className="glass-sunken rounded-xl px-4 py-3.5" data-testid={testId}>
      <h3 id={id} className="text-sm font-semibold leading-5 text-fg">
        {title}
      </h3>
      {children}
    </section>
  )
}

export function DataPlaceChoice({ thisPcFolder, working, refusal, restarting, choose, onThisPc, onBack }: DataPlaceChoiceProps): JSX.Element {
  const off = working || restarting !== null
  return (
    <GlassPanel tone="raised" padding="lg" as="section" aria-labelledby="data-place-title" data-testid="data-place">
      <p className="text-xs font-semibold uppercase tracking-[0.16em] text-fg-subtle">A new practice</p>
      <h2 id="data-place-title" className="mb-5 mt-1 font-display text-xl font-semibold text-fg">
        Where will the practice’s data live?
      </h2>
      <div className="flex flex-col gap-4">
        <Place id="data-place-this-pc-title" title="On this PC">
          <p className="mt-0.5 text-[13px] leading-5 text-fg-muted">Kept in this PC’s own data folder. Backups can go to another drive or a network folder.</p>
          {thisPcFolder && <p className="ref-figures mt-1 break-all font-mono text-xs leading-5 text-fg-subtle">{thisPcFolder}</p>}
          <GlassButton variant="primary" icon={ArrowRight} iconPosition="end" className="mt-3" disabled={off} onClick={onThisPc} data-testid="data-place-this-pc">
            Keep it on this PC
          </GlassButton>
        </Place>
        <Place id="data-place-network-title" title="In a shared network folder" testId="data-place-network">
          <p className="mt-0.5 text-[13px] leading-5 text-fg-muted">One PC at a time can use it. The key stays on each PC.</p>
          {refusal && (
            <p role="alert" className="mt-3 text-[13px] leading-5 text-danger">
              {refusal}
            </p>
          )}
          <GlassButton icon={FolderOpen} className="mt-3" loading={working} disabled={off} onClick={choose} data-testid="data-place-choose">
            {refusal ? 'Choose another folder' : 'Choose the folder…'}
          </GlassButton>
        </Place>
      </div>
      {restarting && (
        <div className="mt-5">
          <Loading inline label={restarting.message} />
          <p className="ref-figures mt-1 break-all font-mono text-xs leading-5 text-fg-subtle">{restarting.root}</p>
        </div>
      )}
      {onBack && (
        <div className="mt-6">
          <GlassButton variant="ghost" icon={ArrowLeft} disabled={off} onClick={onBack}>
            Back
          </GlassButton>
        </div>
      )}
    </GlassPanel>
  )
}
