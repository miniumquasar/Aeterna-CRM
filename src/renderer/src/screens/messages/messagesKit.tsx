/**
 * What the review list's screens draw alike (block 11C; 03_UI_Spec §7.7): who
 * a message is from, when it is deleted, why someone is offered for it, and
 * where each of its files is to go. Visual only (CLAUDE.md, State
 * Separation): nothing here calls anything. Owned by the messages domain.
 */
import type { HeldFileChoice, HeldFileSummary, HeldMessage, HeldMessageDetail, MessageCandidate } from '@shared/contracts/messages'
import { DOCUMENT_CATEGORIES, DOCUMENT_CATEGORY_LABELS, type DocumentCategory } from '@shared/domain/comms'
import { formatInstant, type CivilDate } from '@shared/domain/dates'
import type { MessageWait } from '@shared/domain/messages'
import type { Channel } from '@shared/ipc/contract'
import { formatBytes } from '@renderer/components/system/format'
import { GlassBadge, Select, type SelectOption } from '@renderer/components/ui'
import { formatDate } from '@renderer/lib/format'

/** Every query a change to the review list can affect, so the screens read them again. */
export const MESSAGE_QUERIES: readonly Channel[] = ['messages.held', 'messages.get', 'messages.candidates', 'messages.senders']

/** 'Ann Lee (ann.lee@example.com)': anyone can write any name, so what it came from is always there. */
export const fromWords = (message: Pick<HeldMessage, 'senderName' | 'senderAddress'>): string => (message.senderName ? `${message.senderName} (${message.senderAddress})` : message.senderAddress)

/** Why the app didn't file a message by itself, for whoever is asked to (block 11D). */
export const WAITS_WORDS: Record<MessageWait, string> = {
  unknown: 'Nobody the practice knows has this address.',
  several: 'More than one client or enquiry has this address, so you say whose it is.',
  folder: 'It is plainly theirs, but it couldn’t be put in their folder. Attach it again, or choose the encrypted store for its files.',
  too_large: 'It is too large to bring in, so only its heading is here. The whole of it is in the mailbox.',
  unreadable: 'Not all of it could be read. The whole of it is in the mailbox.'
}

/** What it answers: 'It answers “Your return”, sent on 3 Dec 2026 to Harbour Test Ltd.' */
export const answersWords = ({ subject, sentAt, clientName }: NonNullable<HeldMessageDetail['answers']>): string =>
  `It answers ${subject ? `“${subject}”, sent` : 'an email sent'} on ${formatInstant(sentAt, { time: false })} to ${clientName}.`

/** When a message goes if nobody acts: 'Deleted on 30 Mar 2027 if nobody acts', or, once that day has come, that it is due. */
export const deletedWords = (deleteOn: CivilDate, today: CivilDate): string => (deleteOn > today ? `Deleted on ${formatDate(deleteOn)} if nobody acts` : 'Due to be deleted today')

const SAME: Record<MessageCandidate['by'][number], string> = { companyNumber: 'company number', email: 'email address', phone: 'phone number', name: 'name' }

/** Why someone is offered: 'the same email address and name', 'chosen for this sender before'. */
export function offeredWords(candidate: MessageCandidate): string {
  const same = candidate.by.map((reason) => SAME[reason]).join(' and ')
  return [candidate.answered ? 'it answers an email of theirs' : null, candidate.remembered ? 'chosen for this sender before' : null, same ? `the same ${same}` : null].filter(Boolean).join('; ')
}

/** Whether more than a name says so: someone chosen before, whose email it answers, or with the same address or number. */
export const likely = (candidate: MessageCandidate): boolean => candidate.remembered || candidate.answered === true || candidate.by.some((reason) => reason !== 'name')

// ── Where each file goes ────────────────────────────────────────────────────

/** A place as the list has it: 'folder', 'none', or 'encrypted:' and the category. */
export type PlaceValue = 'folder' | 'none' | `encrypted:${DocumentCategory}`
export type Places = Readonly<Record<number, PlaceValue>>

/** The files somebody has to say something about: a program or a script isn't kept, so nobody does. */
export const toPlace = (files: readonly HeldFileSummary[]): HeldFileSummary[] => files.filter((file) => file.can !== 'refused')

/** Where the files go until somebody says otherwise: the folder, or the encrypted store where there are no folders. */
export const usualPlaces = (files: readonly HeldFileSummary[], withFolders: boolean): Places =>
  Object.fromEntries(toPlace(files).map((file) => [file.id, withFolders ? 'folder' : 'encrypted:general'])) as Places

/** The places as the main process is told them. */
export const choicesOf = (places: Places): HeldFileChoice[] =>
  Object.entries(places).map(([id, place]) => {
    if (place === 'folder' || place === 'none') return { id: Number(id), to: place }
    return { id: Number(id), to: 'encrypted', category: place.slice('encrypted:'.length) as DocumentCategory }
  })

const ENCRYPTED: readonly SelectOption<PlaceValue>[] = DOCUMENT_CATEGORIES.map((category) => ({ value: `encrypted:${category}` as const, label: `Encrypted: ${DOCUMENT_CATEGORY_LABELS[category]}` }))

/** One line for each file: its name, its size, and where it goes. */
export function FilePlaces({ files, places, setPlace, withFolders }: { files: readonly HeldFileSummary[]; places: Places; setPlace: (id: number, place: PlaceValue) => void; withFolders: boolean }): JSX.Element | null {
  if (files.length === 0) return null
  const options: SelectOption<PlaceValue>[] = [...(withFolders ? [{ value: 'folder' as const, label: 'The Incoming folder' }] : []), ...ENCRYPTED, { value: 'none', label: 'Don’t keep it' }]
  return (
    <div className="flex flex-col gap-2" role="group" aria-label="Where each file goes">
      <p className="text-sm font-medium text-fg">Where each file goes</p>
      <ul className="hairline flex flex-col divide-y">
        {files.map((file) => (
          <li key={file.id} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 py-2">
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm text-fg">{file.fileName}</span>
              <span className="text-xs text-fg-muted">{formatBytes(file.sizeBytes)}</span>
            </span>
            {file.can === 'refused' ? <NotKept /> : <Select size="sm" className="w-64" aria-label={`Where ${file.fileName} goes`} value={places[file.id]} options={options} onChange={(place) => setPlace(file.id, place)} />}
          </li>
        ))}
      </ul>
    </div>
  )
}

/** The mark of a program or a script. */
export function NotKept(): JSX.Element {
  return (
    <GlassBadge tone="danger" size="sm">
      Not kept: a program
    </GlassBadge>
  )
}
