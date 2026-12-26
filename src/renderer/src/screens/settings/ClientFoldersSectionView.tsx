/**
 * Settings → Client folders, drawn: how this PC stands to the place the
 * practice's client folders are kept (a badge and a sentence for each state,
 * never the colour alone), this PC's path and when the place was chosen (for
 * managers and partners), the step that fits the state (Choose where client
 * folders are kept…, Connect this PC…, Try again, Scan now, Open the folder)
 * or, for someone who may not take it, who does; a line while a scan asked
 * for here runs; the main process's own words when a step is refused; and
 * the last scan. Visual only (CLAUDE.md, State
 * Separation; 03_UI_Spec §7.1): everything it shows and does comes from
 * useClientFoldersSection(). Owned by the files domain.
 */
import type { ReactNode } from 'react'
import { FolderInput, FolderOpen, FolderSearch, Link2, RefreshCw } from 'lucide-react'
import type { FileLocationMismatch, FileScanSummary } from '@shared/contracts/files'
import { FILE_LOCATION_STEPS, FILE_SCAN_CAUSE_LABELS } from '@shared/domain/files'
import { ReadOnlyNote } from '@renderer/components/licence/ReadOnlyNote'
import { WriteButton } from '@renderer/components/licence/WriteButton'
import { Fact, FormProblem, GlassBadge, GlassButton, GlassPanel, Loading, type BadgeTone } from '@renderer/components/ui'
import { formatCount, formatDateTime } from '@renderer/lib/format'
import type { ClientFoldersSectionReady } from './useClientFoldersSection'

type Place = ClientFoldersSectionReady['place']

/** Each state in words: the badge beside the heading, and the sentence under it. */
const STATE: Record<Place, { badge: string; tone: BadgeTone; words: string }> = {
  unset: { badge: 'Not chosen yet', tone: 'neutral', words: 'Client folders have no place yet.' },
  unconnected: { badge: 'This PC isn’t connected', tone: 'warning', words: 'The practice’s client folders have a place, but this PC isn’t connected to it yet.' },
  unreachable: { badge: 'Can’t be reached', tone: 'warning', words: 'The client folders can’t be reached just now. A drive may be unplugged, or the share may be off.' },
  mismatch: { badge: 'Not the practice’s folder', tone: 'danger', words: 'The folder this PC is connected to isn’t the practice’s client folders.' },
  ready: { badge: 'Ready', tone: 'success', words: 'This PC is connected to the practice’s client folders.' }
}

/** Why the folder there isn't the practice's, for managers and partners. */
const MISMATCH: Record<FileLocationMismatch, string> = {
  no_marker: 'It has no marker: the small file that says whose client folders these are. It may be another folder, or a copy made without that file.',
  damaged_marker: 'Its marker, the small file that says whose client folders these are, can’t be read.',
  newer_marker: 'It was set up by a newer version of AETERNA CRM. Update this PC, then try again.',
  other_practice: 'It holds another practice’s client folders.'
}

function Block({ id, title, badge, description, children }: { id: string; title: string; badge?: ReactNode; description?: string; children: ReactNode }): JSX.Element {
  return (
    <section aria-labelledby={id} className="hairline border-t pt-6 first:border-t-0 first:pt-0">
      <div className="mb-4">
        <div className="flex flex-wrap items-center gap-2">
          <h3 id={id} className="font-display text-[15px] font-semibold text-fg">
            {title}
          </h3>
          {badge}
        </div>
        {description && <p className="mt-0.5 max-w-2xl text-[13px] leading-5 text-fg-muted">{description}</p>}
      </div>
      {children}
    </section>
  )
}

/** The step that fits the state, for someone who may take it; otherwise who does, in a sentence. */
function Steps(p: ClientFoldersSectionReady): JSX.Element {
  const busy = p.choosing || p.connecting
  return (
    <div className="flex flex-wrap items-center gap-2">
      {p.place === 'unset' &&
        (p.canChoose ? (
          <WriteButton size="sm" variant="primary" icon={FolderInput} loading={p.choosing} onClick={p.choose} data-testid="client-folders-choose">
            Choose where client folders are kept…
          </WriteButton>
        ) : (
          <p className="text-[13px] text-fg-muted">A partner chooses where client folders are kept.</p>
        ))}
      {p.place === 'unreachable' && (
        <GlassButton size="sm" variant="primary" icon={RefreshCw} loading={p.checking} disabled={busy} onClick={p.tryAgain} data-testid="client-folders-try-again">
          Try again
        </GlassButton>
      )}
      {p.place !== 'unset' &&
        p.place !== 'ready' &&
        (p.canConnect ? (
          <WriteButton size="sm" variant={p.place === 'unreachable' ? 'secondary' : 'primary'} icon={Link2} loading={p.connecting} onClick={p.connect} data-testid="client-folders-connect">
            Connect this PC…
          </WriteButton>
        ) : (
          <p className="text-[13px] text-fg-muted">A manager or a partner connects this PC.</p>
        ))}
      {p.place === 'ready' && (
        <GlassButton size="sm" variant="primary" icon={FolderSearch} loading={p.scanning} onClick={p.scan} data-testid="client-folders-scan-now">
          Scan now
        </GlassButton>
      )}
      {p.place === 'ready' &&
        (p.canOpen ? (
          <GlassButton size="sm" variant="ghost" icon={FolderOpen} loading={p.opening} onClick={p.openFolder} data-testid="client-folders-open">
            Open the folder
          </GlassButton>
        ) : (
          <p className="text-[13px] text-fg-muted">Managers and partners see where the folder is and can open it.</p>
        ))}
    </div>
  )
}

function LastScan({ scan }: { scan: FileScanSummary | null }): JSX.Element {
  if (!scan) return <p className="text-[13px] text-fg-muted">The folders haven’t been scanned yet.</p>
  return (
    <div className="flex flex-col gap-3" data-testid="client-folders-last-scan">
      <dl className="grid grid-cols-2 gap-x-6 gap-y-3 sm:grid-cols-4">
        <Fact label="When">{formatDateTime(scan.startedAt)}</Fact>
        <Fact label="Why">{FILE_SCAN_CAUSE_LABELS[scan.cause]}</Fact>
        <Fact label="Folders">{formatCount(scan.folders)}</Fact>
        <Fact label="Files">{formatCount(scan.files)}</Fact>
        <Fact label="Added">{formatCount(scan.added)}</Fact>
        <Fact label="Changed">{formatCount(scan.changed)}</Fact>
        <Fact label="Moved">{formatCount(scan.moved)}</Fact>
        <Fact label="Missing">{formatCount(scan.missing)}</Fact>
        <Fact label="Found again">{formatCount(scan.back)}</Fact>
      </dl>
      {!scan.complete && <p className="text-[13px] leading-5 text-fg">Not finished: it carries on at the next scan.</p>}
      {scan.problem && <p className="text-[13px] leading-5 text-fg-muted">{scan.problem}</p>}
    </div>
  )
}

export function ClientFoldersSectionView(p: ClientFoldersSectionReady): JSX.Element {
  const s = STATE[p.place]
  return (
    <div className="flex flex-col gap-6" data-testid="client-folders-section">
      <Block
        id="client-folders-place"
        title="Where client folders are kept"
        badge={
          <GlassBadge tone={s.tone} dot data-testid="client-folders-state">
            {s.badge}
          </GlassBadge>
        }
        description="Files in the client folders are plain files: anyone who can open the folder can read them, with or without AETERNA CRM. Identity documents, and any file you seal, stay encrypted in the app."
      >
        <div className="flex flex-col gap-3">
          {(p.canChoose || p.canConnect) && <ReadOnlyNote what={p.canChoose ? FILE_LOCATION_STEPS.choose : FILE_LOCATION_STEPS.connect} />}
          <p className="text-[13px] leading-5 text-fg" data-testid="client-folders-words">
            {s.words}
            {p.place === 'mismatch' && p.mismatch && ` ${MISMATCH[p.mismatch]}`}
            {p.place === 'unconnected' && p.newerFile && ' This PC’s own note of where they are was written by a newer version of AETERNA CRM: update this PC, then connect it.'}
          </p>
          {p.path && (
            <GlassPanel tone="sunken" padding="sm" className="flex flex-col gap-2">
              <p className="break-all font-mono text-[12.5px] leading-5 text-fg" translate="no" data-testid="client-folders-path">
                {p.path}
              </p>
              {p.place === 'ready' && p.chosenAt && <p className="text-[13px] leading-5 text-fg-muted">The place was chosen on {formatDateTime(p.chosenAt)}.</p>}
            </GlassPanel>
          )}
          <Steps {...p} />
          {p.place === 'ready' && p.scanning && <Loading inline size="sm" label="Looking through the client folders. You can carry on working; a first scan of many files takes a few minutes…" />}
          <FormProblem spaced={false}>{p.problem}</FormProblem>
        </div>
      </Block>

      {p.place === 'ready' && p.seesDetails && (
        <Block id="client-folders-scan" title="The last scan" description="AETERNA CRM looks through the client folders and notes what was added, changed, moved or is missing. It never moves or changes a file by itself.">
          <LastScan scan={p.lastScan} />
        </Block>
      )}
    </div>
  )
}
