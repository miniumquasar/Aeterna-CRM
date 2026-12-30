/**
 * Settings → Client folders: state and actions for
 * ClientFoldersSectionView.tsx, which draws what this returns (03_UI_Spec
 * §7.1, OD-2 strict). Owned by the files domain.
 *
 * The channels:
 *  - `fileLocation.get`: where the practice's client folders stand on this
 *    PC. A member of staff is told the state alone; a manager or a partner
 *    is also told this PC's path, when the place was chosen, why a folder is
 *    the wrong one, and the last scan. Read again through
 *    FILE_LOCATION_QUERIES;
 *  - `fileLocation.choose` (partners) and `fileLocation.connect` (managers
 *    and partners): each shows the folder window from the main process, so
 *    nothing here ever names a folder. A folder that needs the person's word
 *    first comes back as a question with a token: the question is asked
 *    (useConfirm), and on a yes the same call is made again with the token,
 *    without the window. A refusal is kept in the main process's own words
 *    and shown under the buttons until the next try;
 *  - `fileLocation.open`: Open the folder;
 *  - `files.scanNow`: Scan now, for everyone while the place is ready. A scan
 *    can read for ten minutes, so "busy" is read from the window's running
 *    calls: someone who leaves the section and comes back still sees it
 *    busy. When it ends a toast says what it found, in the words The last
 *    scan uses, and the place is read again; a refusal is kept like any
 *    other step's;
 *  - the event `files.changed`: a scan wrote something (the hourly one, one
 *    after a change, or one asked for here), so the place is read again.
 *
 * While AETERNA CRM is read-only the section is still shown; choosing and
 * connecting are WriteButtons, which say why they can't be used. Scan now
 * stays open: a scan records what the disk holds.
 *
 *   const f = useClientFoldersSection()
 *   if (f.state === 'ready') <ClientFoldersSectionView {...f} />
 */
import { useState } from 'react'
import { useIsMutating } from '@tanstack/react-query'
import type { FileLocationMismatch, FileLocationState, FileScanSummary } from '@shared/contracts/files'
import { roleAtLeast } from '@shared/domain/roles'
import type { Channel } from '@shared/ipc/contract'
import { useConfirm } from '@renderer/stores/confirm'
import { toast } from '@renderer/stores/toast'
import { errorMessage, useApiEvent, useApiMutation, useApiQuery, type ApiCallError } from '@renderer/lib/api'
import { formatCount, plural } from '@renderer/lib/format'
import { useActor } from '@renderer/stores/session'

/**
 * What choosing or connecting the place, or a scan asked for here, makes
 * stale: where the place stands, and every client's list of files, which
 * says where the place stands too (a Files tab opened straight afterwards
 * would otherwise go on saying "no place yet" from the read it kept).
 */
export const FILE_LOCATION_QUERIES: readonly Channel[] = ['fileLocation.get', 'files.list']

/** The two steps that take a folder from the main process's window. */
type Step = 'choose' | 'connect'

/** The question a step asks about a folder (the body is the main process's own words), and what it says once done. */
const WORDS: Record<Step, { question: string; confirmLabel: string; done: string; doneDetail?: string }> = {
  choose: {
    question: 'Use this folder for the practice’s client folders?',
    confirmLabel: 'Use this folder',
    done: 'Client folders now have a place',
    doneDetail: 'This PC is connected to it. Connect each other PC from its own Settings.'
  },
  connect: { question: 'Connect this PC to this folder?', confirmLabel: 'Connect this PC', done: 'This PC is connected to the client folders' }
}

/** What a scan found, in a line: each count that isn't nought, in the words The last scan uses. */
function foundWords(scan: FileScanSummary): string {
  const counts: Array<[number, string]> = [
    [scan.added, 'added'],
    [scan.changed, 'changed'],
    [scan.moved, 'moved'],
    [scan.missing, 'missing'],
    [scan.back, 'found again']
  ]
  const parts = counts.filter(([n]) => n > 0).map(([n, word]) => `${formatCount(n)} ${word}`)
  return parts.length > 0 ? `${parts.join(', ')}.` : 'Nothing new, changed, moved or missing.'
}

/** Says how a scan asked for here ended: what it found, that files are left to read, or the problem in the scan's own words. */
function sayScanEnded(scan: FileScanSummary): void {
  const found = foundWords(scan)
  if (scan.problem) toast.warning('The scan finished with a problem', { description: `${scan.problem} ${found}` })
  else if (!scan.complete) {
    const left = scan.leftOver > 0 ? `${plural(scan.leftOver, 'file is', 'files are')} still to be read: scan again, or leave it to the next scan.` : 'It carries on at the next scan.'
    toast.info('The scan isn’t finished', { description: `${found} ${left}` })
  } else toast.success('The scan finished', { description: found })
}

export interface ClientFoldersSectionReady {
  state: 'ready'
  /** Where the place stands on this PC. */
  place: Exclude<FileLocationState, 'off'>
  /** Whether this person is told the path and the last scan: a manager or a partner. */
  seesDetails: boolean
  /** This PC's path to the place, when it has one and this person is told it. */
  path: string | null
  /** When the place was chosen (an instant), for those who are told. */
  chosenAt: string | null
  /** For `mismatch`: why the folder there isn't the practice's, for those who are told. */
  mismatch: FileLocationMismatch | null
  /** For `unconnected`: this PC's own note of the path was written by a newer version of AETERNA CRM. */
  newerFile: boolean
  /** The last scan as its record holds it; null when there has been none, and for staff, who aren't told. */
  lastScan: FileScanSummary | null
  /** Choose where client folders are kept: a partner's, while no place is chosen. */
  canChoose: boolean
  choose: () => void
  choosing: boolean
  /** Connect this PC: a manager's or a partner's, while this PC isn't at the place. */
  canConnect: boolean
  connect: () => void
  connecting: boolean
  /** Open the folder: a manager's or a partner's, while the place is ready. */
  canOpen: boolean
  openFolder: () => void
  opening: boolean
  /** Scan now: anyone's, while the place is ready. */
  scan: () => void
  /** A scan asked for from this window is running, whichever screen was open when it was asked for. */
  scanning: boolean
  /** Reads where the place stands again. */
  tryAgain: () => void
  checking: boolean
  /** The main process's own words for the last refusal, until the next try; null when there is none. */
  problem: string | null
}

export type ClientFoldersSectionState =
  | { state: 'loading' }
  | { state: 'error'; error: ApiCallError; retry: () => void; retrying: boolean }
  /** Client folders are switched off in this version. */
  | { state: 'off' }
  | ClientFoldersSectionReady

export function useClientFoldersSection(): ClientFoldersSectionState {
  const role = useActor()?.role
  const confirm = useConfirm()
  const location = useApiQuery('fileLocation.get', undefined, { staleTime: 10_000 })
  const [problem, setProblem] = useState<string | null>(null)
  const choose = useApiMutation('fileLocation.choose', { invalidates: FILE_LOCATION_QUERIES })
  const connect = useApiMutation('fileLocation.connect', { invalidates: FILE_LOCATION_QUERIES })
  /** A step on a place that was ready: a refusal can mean it has gone since, so where it stands is read again beside the reason. */
  const refused = (err: unknown): void => {
    setProblem(errorMessage(err))
    void location.refetch()
  }
  const open = useApiMutation('fileLocation.open', { onError: refused })
  const scan = useApiMutation('files.scanNow', { invalidates: FILE_LOCATION_QUERIES, onSuccess: sayScanEnded, onError: refused })
  const scanning = useIsMutating({ mutationKey: ['files.scanNow'] }) > 0
  useApiEvent('files.changed', () => void location.refetch())

  /** One step from the folder window to its end: the window, the question when there is one, then the same call again with its token. */
  const run = async (step: Step, token?: string): Promise<void> => {
    setProblem(null)
    try {
      const call = step === 'choose' ? choose.mutateAsync : connect.mutateAsync
      const answer = await call(token ? { token } : undefined)
      // Null: the person closed the folder window, and nothing changed.
      if (!answer) return
      if ('confirm' in answer) {
        const yes = await confirm({ title: WORDS[step].question, body: answer.message, confirmLabel: WORDS[step].confirmLabel })
        if (yes) await run(step, answer.token)
        return
      }
      toast.success(WORDS[step].done, WORDS[step].doneDetail ? { description: WORDS[step].doneDetail } : undefined)
    } catch (err) {
      setProblem(errorMessage(err))
    }
  }

  if (location.isPending) return { state: 'loading' }
  if (location.isError) return { state: 'error', error: location.error, retry: () => void location.refetch(), retrying: location.isFetching }
  const l = location.data
  if (l.state === 'off') return { state: 'off' }

  const manager = roleAtLeast(role, 'manager')
  const away = l.state === 'unconnected' || l.state === 'unreachable' || l.state === 'mismatch'
  return {
    state: 'ready',
    place: l.state,
    seesDetails: manager,
    path: l.path ?? null,
    chosenAt: l.chosenAt ?? null,
    mismatch: l.mismatch ?? null,
    newerFile: l.newerFile === true,
    lastScan: l.lastScan ?? null,
    canChoose: l.state === 'unset' && roleAtLeast(role, 'partner'),
    choose: () => void run('choose'),
    choosing: choose.isPending,
    canConnect: away && manager,
    connect: () => void run('connect'),
    connecting: connect.isPending,
    canOpen: l.state === 'ready' && manager,
    openFolder: () => {
      setProblem(null)
      open.mutate(undefined)
    },
    opening: open.isPending,
    scan: () => {
      setProblem(null)
      scan.mutate(undefined)
    },
    scanning,
    tryAgain: () => {
      setProblem(null)
      void location.refetch()
    },
    checking: location.isFetching,
    problem
  }
}
