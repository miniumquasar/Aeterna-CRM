/**
 * The files kept encrypted with an enquiry, drawn: each with what it is kept
 * under, its size and when it came, and the way to open a copy. Not there
 * when there are none. Visual only (CLAUDE.md, State Separation; 03_UI_Spec
 * §7.1): everything it shows and does comes from useKeptFiles(). Owned by the
 * messages domain.
 */
import { ExternalLink } from 'lucide-react'
import { DOCUMENT_CATEGORY_LABELS } from '@shared/domain/comms'
import { formatBytes } from '@renderer/components/system/format'
import { GlassButton, GlassCard, LoadProblem } from '@renderer/components/ui'
import { formatDateTime } from '@renderer/lib/format'
import type { KeptFilesState } from './useKeptFiles'

export function KeptFilesView({ files, problem, open }: KeptFilesState): JSX.Element | null {
  if (problem) return <LoadProblem size="sm" title="The files kept encrypted couldn’t be loaded" error={problem.error} onRetry={problem.retry} retrying={problem.retrying} />
  if (files.length === 0) return null
  return (
    <GlassCard title="Kept encrypted" subtitle="Files that came with a message. They become the client’s sealed files when the enquiry is converted." padding="sm">
      <ul className="hairline flex flex-col divide-y" aria-label="Files kept encrypted">
        {files.map((file) => (
          <li key={file.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-medium text-fg">{file.fileName}</span>
              <span className="block text-xs text-fg-muted">
                {DOCUMENT_CATEGORY_LABELS[file.category]}, {formatBytes(file.sizeBytes)}, sent {formatDateTime(file.sentAt)}
              </span>
            </span>
            {file.opens ? (
              <GlassButton size="sm" variant="ghost" icon={ExternalLink} aria-label={`Open a copy of ${file.fileName}`} onClick={() => open(file)}>
                Open a copy
              </GlassButton>
            ) : (
              <span className="text-xs text-fg-muted">Not opened from here</span>
            )}
          </li>
        ))}
      </ul>
    </GlassCard>
  )
}
