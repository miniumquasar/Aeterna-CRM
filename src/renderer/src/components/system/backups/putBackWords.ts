/**
 * What putting a backup's client folders back came to, in words for its
 * notice. Owned by the backup domain (block 11B; 08 §5.6).
 */
import type { ClientFoldersPutBack } from '@shared/contracts/backup'
import { plural } from '@renderer/lib/format'

export interface PutBackWords {
  tone: 'success' | 'warning' | 'error'
  title: string
  description: string
}

const isOrAre = (n: number): string => (n === 1 ? 'is' : 'are')

/** Why it stopped before the end, and what to do. A second time leaves the files the first put back as they are. */
const STOPPED: Record<NonNullable<ClientFoldersPutBack['stopped']>, string> = {
  full: 'The client folders’ drive is full. Free some space, then put them back again: the files already there are left as they are.',
  gone: 'The client folders can’t be reached any more. Check the drive or the network, then put them back again: the files already there are left as they are.'
}

export function putBackWords({ expected, putBack, numbered, alreadyThere, notInFolder, damaged, refused, leftOut = 0, stopped }: ClientFoldersPutBack): PutBackWords {
  const lost = notInFolder + damaged + refused
  const sentences = [
    putBack === 0 ? (alreadyThere > 0 ? `${plural(alreadyThere, 'file')} already there.` : 'No file was put back.') : `${plural(putBack, 'file')} put back${alreadyThere > 0 ? `, and ${alreadyThere.toLocaleString('en-GB')} already there` : ''}.`,
    ...(numbered > 0 ? [`${plural(numbered, 'file')} got a number in the name, because a different file has the name.`] : []),
    ...(notInFolder > 0 ? [`${plural(notInFolder, 'file')} ${isOrAre(notInFolder)} missing from the documents folder beside the backup.`] : []),
    ...(damaged > 0 ? [`${plural(damaged, 'file')} ${isOrAre(damaged)} damaged in the backup.`] : []),
    ...(refused > 0 ? [`${plural(refused, 'file')} couldn’t be saved there: the name can’t be used, or something is in the way.`] : []),
    ...(leftOut > 0 ? [`${plural(leftOut, 'file')} ${isOrAre(leftOut)} left out, because the enquiry ${leftOut === 1 ? 'it was' : 'they were'} for has been erased or is a client now.`] : []),
    ...(stopped ? [`${plural(expected - putBack - alreadyThere - leftOut - lost, 'file')} not reached. ${STOPPED[stopped]}`] : [])
  ]
  const description = sentences.join(' ')
  if (stopped) return { tone: 'error', title: 'The client folders weren’t all put back', description }
  if (lost > 0) return { tone: 'warning', title: 'The client folders are back, but not every file', description }
  return { tone: 'success', title: putBack > 0 ? 'The client folders are back' : 'Nothing was missing from the client folders', description }
}
