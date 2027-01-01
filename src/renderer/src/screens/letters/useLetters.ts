/**
 * The proposals and letters of one client or one enquiry: state and actions
 * for LettersView.tsx, which draws what this returns (03_UI_Spec §7.1, OD-2
 * strict). Owned by the intake domain.
 *
 * The channels:
 *  - `letters.list`: theirs, the newest change first, read again when
 *    `letters.changed` names them;
 *  - `letters.make`: makes a draft into a PDF, which files it;
 *  - `letters.remove`: removes a draft, after asking;
 *  - `files.open`, or `enquiryFiles.open`: opens the PDF, or what came back.
 *
 * Also here: which dialog is open (writing one, sending one, or saying what
 * became of one), each drawn by the container from its own hook.
 */
import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import type { LetterPartyInput, LetterRow, MoveLetterInput } from '@shared/contracts/letters'
import { LETTER_KIND_LABELS, type LetterKind } from '@shared/domain/letters'
import { errorMessage, useApiEvent, useApiMutation, useApiQuery, type ApiCallError } from '@renderer/lib/api'
import { useConfirm } from '@renderer/stores/confirm'
import { toast } from '@renderer/stores/toast'
import { LETTER_QUERIES, aLetter } from './lettersKit'

export interface LettersProps {
  /** Whose they are. */
  party: { kind: 'client' | 'enquiry'; id: number; name: string }
  /** False for an enquiry nobody works on any more. */
  mayWrite: boolean
}

/** The dialog that is open: writing (one that is there, or a new one of a kind), sending, or saying what became of one. */
export type LetterAsk = { what: 'write'; kind: LetterKind; id: number | null } | { what: 'send'; id: number } | { what: 'move'; letter: LetterRow; to: MoveLetterInput['to'] }

export interface LettersState extends LettersProps {
  letters: readonly LetterRow[] | undefined
  problem: { error: ApiCallError; retry: () => void; retrying: boolean } | null
  /** The kinds that can be written for them: an enquiry gets proposals alone. */
  kinds: readonly LetterKind[]
  asked: LetterAsk | null
  ask: (what: LetterAsk) => void
  closeAsk: () => void
  make: (letter: LetterRow) => void
  remove: (letter: LetterRow) => void
  /** Opens the PDF, or what came back. */
  openFile: (id: number) => void
  /** Something is being made or removed. */
  busy: boolean
}

/** Naming whose they are, as the channels take it. */
export const partyInput = (party: LettersProps['party']): LetterPartyInput => (party.kind === 'client' ? { clientId: party.id } : { enquiryId: party.id })

export function useLetters({ party, mayWrite }: LettersProps): LettersState {
  const found = useApiQuery('letters.list', partyInput(party))
  const queryClient = useQueryClient()
  const confirm = useConfirm()
  const making = useApiMutation('letters.make', { invalidates: LETTER_QUERIES })
  const removing = useApiMutation('letters.remove', { invalidates: LETTER_QUERIES })
  const openClientFile = useApiMutation('files.open')
  const openEnquiryFile = useApiMutation('enquiryFiles.open')
  const [asked, setAsked] = useState<LetterAsk | null>(null)
  useApiEvent('letters.changed', (changed) => {
    if ((party.kind === 'client' ? changed.clientId : changed.enquiryId) === party.id) for (const channel of LETTER_QUERIES) void queryClient.invalidateQueries({ queryKey: [channel] })
  })

  return {
    party,
    mayWrite,
    letters: found.data,
    problem: found.isError && !found.data ? { error: found.error, retry: () => void found.refetch(), retrying: found.isFetching } : null,
    kinds: party.kind === 'client' ? ['proposal', 'engagement', 'clearance'] : ['proposal'],
    asked,
    ask: setAsked,
    closeAsk: () => setAsked(null),
    make: (letter) =>
      making.mutate(
        { id: letter.id },
        {
          onSuccess: (made) => toast.success(`${LETTER_KIND_LABELS[made.kind]} made`, { description: `${made.file?.name ?? 'The PDF'} is in their folder, under Engagement and letters.` }),
          onError: (err) => toast.error(`The ${LETTER_KIND_LABELS[letter.kind].toLowerCase()} wasn’t made`, { description: errorMessage(err) })
        }
      ),
    remove: (letter) => {
      void confirm({ title: `Remove this draft of ${aLetter(letter.kind)}?`, body: 'Nothing was made or sent from it. What was written in it goes.', confirmLabel: 'Remove it', tone: 'danger' }).then((yes) => {
        if (yes) removing.mutate({ id: letter.id }, { onError: (err) => toast.error('The draft wasn’t removed', { description: errorMessage(err) }) })
      })
    },
    openFile: (id) => (party.kind === 'client' ? openClientFile : openEnquiryFile).mutate({ id }, { onError: (err) => toast.error('The file couldn’t be opened', { description: errorMessage(err) }) }),
    busy: making.isPending || removing.isPending
  }
}
