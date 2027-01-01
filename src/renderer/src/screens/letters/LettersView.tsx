/**
 * The proposals and letters of one client or one enquiry, drawn: each with how
 * far it has got, and what can be done with it next; and a button for each
 * kind that can be written. Visual only (CLAUDE.md, State Separation;
 * 03_UI_Spec §7.1): everything it shows and does comes from useLetters().
 * Owned by the intake domain.
 */
import type { ReactNode } from 'react'
import { Ban, Check, FileCheck2, FilePen, FileText, Plus, Send, Trash2, X } from 'lucide-react'
import type { LetterRow } from '@shared/contracts/letters'
import { LETTER_KIND_LABELS } from '@shared/domain/letters'
import { WriteButton } from '@renderer/components/licence/WriteButton'
import { GlassButton, GlassCard, LoadProblem, Loading } from '@renderer/components/ui'
import { plural } from '@renderer/lib/format'
import { QuietEmpty } from '@renderer/screens/clients/kit/ui'
import { LetterStateBadge, letterWords } from './lettersKit'
import type { LettersState } from './useLetters'

export interface LettersViewProps extends LettersState {
  /** The dialog that is open, drawn. */
  dialog?: ReactNode
}

const ANSWERED = { proposal: 'Accepted…', engagement: 'Signed…', clearance: 'Answered…' } as const

export function LettersView({ dialog, ...s }: LettersViewProps): JSX.Element {
  const { letters, problem, kinds, party, mayWrite } = s
  const title = party.kind === 'client' ? 'Proposals and letters' : 'Proposals'
  return (
    <GlassCard
      title={title}
      subtitle={letters && letters.length > 0 ? plural(letters.length, party.kind === 'client' ? 'letter' : 'proposal') : 'Written from the practice’s own wording, and filed as PDFs'}
      padding="sm"
      actions={
        mayWrite &&
        kinds.map((kind) => (
          <WriteButton key={kind} size="sm" icon={Plus} onClick={() => s.ask({ what: 'write', kind, id: null })} data-testid={`letter-new-${kind}`}>
            {LETTER_KIND_LABELS[kind]}
          </WriteButton>
        ))
      }
    >
      {problem ? (
        <LoadProblem size="sm" title={`The ${title.toLowerCase()} couldn’t be loaded`} error={problem.error} onRetry={problem.retry} retrying={problem.retrying} />
      ) : !letters ? (
        <Loading size="sm" label={`Loading the ${title.toLowerCase()}…`} />
      ) : letters.length === 0 ? (
        <QuietEmpty icon={FileText} title="None yet" body={mayWrite ? 'What you write is a draft until you make it into a PDF. You send each one yourself.' : 'None was written.'} />
      ) : (
        <ul className="hairline flex flex-col divide-y" aria-label={title} data-testid="letters">
          {letters.map((letter) => (
            <li key={letter.id} className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2 py-2.5">
              <span className="min-w-0 flex-1 basis-64">
                <span className="flex flex-wrap items-center gap-2 text-sm font-medium text-fg">
                  {LETTER_KIND_LABELS[letter.kind]}
                  <LetterStateBadge letter={letter} />
                </span>
                <span className="block text-xs leading-5 text-fg-muted">{letterWords(letter)}</span>
                {letter.answerNote && <span className="block text-xs leading-5 text-fg-muted">{letter.answerNote}</span>}
              </span>
              <Steps letter={letter} s={s} />
            </li>
          ))}
        </ul>
      )}
      {dialog}
    </GlassCard>
  )
}

/** What can be done with one now, the step that comes next first. */
function Steps({ letter, s }: { letter: LetterRow; s: LettersState }): JSX.Element {
  const name = LETTER_KIND_LABELS[letter.kind].toLowerCase()
  const { fileId, answerFileId, state } = letter
  return (
    <span className="flex flex-wrap items-center gap-1" data-print="hide">
      {state === 'draft' && s.mayWrite && (
        <>
          <WriteButton size="sm" icon={FileCheck2} disabled={s.busy} onClick={() => s.make(letter)} data-testid="letter-make">
            Make the PDF
          </WriteButton>
          <WriteButton size="sm" variant="ghost" icon={FilePen} disabled={s.busy} onClick={() => s.ask({ what: 'write', kind: letter.kind, id: letter.id })} data-testid="letter-change">
            Change
          </WriteButton>
          <WriteButton size="sm" variant="ghost" iconOnly icon={Trash2} aria-label={`Remove this draft ${name}`} disabled={s.busy} onClick={() => s.remove(letter)} />
        </>
      )}
      {(state === 'ready' || state === 'sent') && s.mayWrite && (
        <>
          {state === 'sent' && (
            <WriteButton size="sm" icon={Check} onClick={() => s.ask({ what: 'move', letter, to: 'accepted' })} data-testid="letter-accepted">
              {ANSWERED[letter.kind]}
            </WriteButton>
          )}
          {fileId !== null && (
            <WriteButton size="sm" variant={state === 'ready' ? 'secondary' : 'ghost'} icon={Send} onClick={() => s.ask({ what: 'send', id: letter.id })} data-testid="letter-send">
              {state === 'ready' ? 'Send…' : 'Send again…'}
            </WriteButton>
          )}
          {state === 'ready' && (
            <WriteButton size="sm" variant="ghost" icon={Check} onClick={() => s.ask({ what: 'move', letter, to: 'sent' })} data-testid="letter-sent">
              Mark as sent…
            </WriteButton>
          )}
          {state === 'sent' && letter.kind === 'proposal' && (
            <WriteButton size="sm" variant="ghost" icon={X} onClick={() => s.ask({ what: 'move', letter, to: 'declined' })} data-testid="letter-declined">
              Declined…
            </WriteButton>
          )}
        </>
      )}
      {(state === 'ready' || state === 'sent') && (
        <WriteButton size="sm" variant="ghost" icon={Ban} onClick={() => s.ask({ what: 'move', letter, to: 'withdrawn' })} data-testid="letter-withdrawn">
          Withdraw…
        </WriteButton>
      )}
      {answerFileId !== null && (
        <GlassButton size="sm" variant="ghost" icon={FileCheck2} onClick={() => s.openFile(answerFileId)} data-testid="letter-open-answer">
          {letter.kind === 'engagement' ? 'Signed copy' : 'Answer'}
        </GlassButton>
      )}
      {fileId !== null && (
        <GlassButton size="sm" variant="ghost" icon={FileText} aria-label={`Open the ${name} as a PDF`} onClick={() => s.openFile(fileId)} data-testid="letter-open">
          Open
        </GlassButton>
      )}
    </span>
  )
}
