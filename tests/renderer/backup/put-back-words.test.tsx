// @vitest-environment jsdom
/**
 * What the Backups list and its progress say of the client folders (block
 * 11B; 08 §5.6): what each backup holds of them, the job while it goes file
 * by file, and what putting them back came to. Made-up data only.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { BackupActivity, BackupRecord, ClientFoldersPutBack } from '@shared/contracts/backup'
import { activityWords, BackupProgress } from '@renderer/components/system/backups/BackupProgress'
import { BackupTable, type BackupTableProps } from '@renderer/components/system/backups/BackupTable'
import { putBackWords } from '@renderer/components/system/backups/putBackWords'
import { backup, renderWithApp } from './kit'

afterEach(cleanup)

describe('the list of backups', () => {
  const HELD: Array<BackupRecord['clientFolders']> = [
    { state: 'included', files: 1_240, missing: 0 },
    { state: 'included', files: 1, missing: 2 },
    { state: 'unreachable', files: 0, missing: 0 },
    { state: 'no_room', files: 0, missing: 0 },
    { state: 'none', files: 0, missing: 0 }
  ]
  const nothing = (): void => undefined
  const table = (over: Partial<BackupTableProps> = {}, rows = HELD.map((clientFolders, n) => backup(9 - n, { clientFolders }))) =>
    renderWithApp(<BackupTable rows={rows} canRestore busy={false} automaticTime={null} onTest={nothing} onRestore={nothing} onDelete={nothing} {...over} />)
  const rowOf = (n: number): HTMLElement => screen.getAllByRole('row')[n + 1]

  it('says what each holds of the client folders, and nothing of one made without them', () => {
    table({ clientFolders: true })
    expect(within(rowOf(0)).getByText('Client folders: 1,240 files')).toBeTruthy()
    expect(within(rowOf(1)).getByText('Client folders: 1 file')).toBeTruthy()
    expect(within(rowOf(1)).getByText('2 files in them couldn’t be read')).toBeTruthy()
    expect(within(rowOf(2)).getByText('Client folders: not reached')).toBeTruthy()
    expect(within(rowOf(3)).getByText('Client folders: no room for them')).toBeTruthy()
    expect(rowOf(4).textContent).not.toContain('Client folders')
    expect(rowOf(0).textContent).not.toContain('couldn’t be read')
    expect(screen.queryByRole('button', { name: /client folders/i })).toBeNull()
  })

  it('says nothing of them while they are switched off', () => {
    table()
    expect(screen.queryByText(/client folders/i)).toBeNull()
  })

  it('offers to put back only what a backup holds, that is there, and that this key opens', async () => {
    const onPutFoldersBack = vi.fn()
    const rows = [
      backup(9, { clientFolders: HELD[0] }),
      backup(8, { clientFolders: HELD[0], present: false }),
      backup(7, { clientFolders: HELD[0], otherKey: true }),
      backup(6, { clientFolders: HELD[2] }),
      backup(5)
    ]
    table({ clientFolders: true, onPutFoldersBack }, rows)
    const buttons = screen.getAllByRole('button', { name: /^Put the client folders back from the backup made / }) as HTMLButtonElement[]
    expect(buttons.map((b) => b.disabled)).toEqual([false, true, true])
    await userEvent.setup().click(buttons[0])
    expect(onPutFoldersBack).toHaveBeenCalledExactlyOnceWith(rows[0])
    // The size gives way to the fourth button until there is room for both.
    expect(screen.getByRole('columnheader', { name: /Size/ }).className).toContain('2xl:table-cell')
    cleanup()
    table({ clientFolders: true, onPutFoldersBack, busy: true }, rows)
    expect((screen.getAllByRole('button', { name: /^Put the client folders back/ })[0] as HTMLButtonElement).disabled).toBe(true)
  })
})

describe('the job’s progress', () => {
  const at = (activity: BackupActivity['activity'], stage: string, done = 4, total = 1_240): BackupActivity => ({ activity, stage, done, total })

  it('counts the client folders’ files, whatever the job', () => {
    expect(activityWords(at('backup', 'clientFolders'))).toBe('Storing client-folder files: 5 of 1,240')
    expect(activityWords(at('test', 'clientFolders'))).toBe('Reading back every client-folder file: 5 of 1,240')
    expect(activityWords(at('putBack', 'clientFolders', 1_240))).toBe('Putting files back: 1,240 of 1,240')
    expect(activityWords(at('putBack', 'starting', 0, 0))).toBe('Starting')
    // The documents are counted as before, and a stage that isn't file by file is not.
    expect(activityWords(at('backup', 'documents', 0, 3))).toBe('Storing documents: 1 of 3')
    expect(activityWords(at('backup', 'database', 0, 1))).toBe('Copying the database')
  })

  it('names the job', () => {
    renderWithApp(<BackupProgress activity={at('putBack', 'clientFolders', 620)} />)
    expect(screen.getByRole('progressbar', { name: 'Putting the client folders back' }).getAttribute('aria-valuenow')).toBe('50')
  })
})

describe('what putting them back came to', () => {
  const came = (over: Partial<ClientFoldersPutBack>): ReturnType<typeof putBackWords> =>
    putBackWords({ expected: 0, putBack: 0, numbered: 0, alreadyThere: 0, notInFolder: 0, damaged: 0, refused: 0, stopped: null, ...over })

  it('is said when all is well', () => {
    expect(came({ expected: 1_240, putBack: 1_240 })).toEqual({ tone: 'success', title: 'The client folders are back', description: '1,240 files put back.' })
    expect(came({ expected: 4, putBack: 1, alreadyThere: 3 }).description).toBe('1 file put back, and 3 already there.')
    expect(came({ expected: 3, alreadyThere: 3 })).toEqual({ tone: 'success', title: 'Nothing was missing from the client folders', description: '3 files already there.' })
    expect(came({ expected: 4, putBack: 4, numbered: 1 })).toMatchObject({ tone: 'success', description: '4 files put back. 1 file got a number in the name, because a different file has the name.' })
  })

  it('names every file that isn’t back, and why', () => {
    expect(came({ expected: 9, putBack: 2, notInFolder: 1, damaged: 2, refused: 4 })).toEqual({
      tone: 'warning',
      title: 'The client folders are back, but not every file',
      description:
        '2 files put back. 1 file is missing from the documents folder beside the backup. 2 files are damaged in the backup. 4 files couldn’t be saved there: the name can’t be used, or something is in the way.'
    })
    for (const one of ['notInFolder', 'damaged', 'refused']) expect(came({ expected: 5, putBack: 4, [one]: 1 }).tone, one).toBe('warning')
    expect(came({ expected: 1, damaged: 1 }).description).toBe('No file was put back. 1 file is damaged in the backup.')
  })

  it('says what was left out on purpose, which is no fault and is not counted as not reached', () => {
    expect(came({ expected: 5, putBack: 3, leftOut: 2 })).toEqual({
      tone: 'success',
      title: 'The client folders are back',
      description: '3 files put back. 2 files are left out, because the enquiry they were for has been erased or is a client now.'
    })
    expect(came({ expected: 6, putBack: 3, leftOut: 1, stopped: 'gone' }).description).toMatch(/1 file is left out, because the enquiry it was for has been erased or is a client now\. 2 files not reached\./)
  })

  it('says how many it didn’t get to when it stopped, and what to do', () => {
    expect(came({ expected: 10, putBack: 3, alreadyThere: 1, damaged: 1, stopped: 'full' })).toEqual({
      tone: 'error',
      title: 'The client folders weren’t all put back',
      description: '3 files put back, and 1 already there. 1 file is damaged in the backup. 5 files not reached. The client folders’ drive is full. Free some space, then put them back again: the files already there are left as they are.'
    })
    expect(came({ expected: 1, stopped: 'gone' }).description).toMatch(/^No file was put back\. 1 file not reached\. The client folders can’t be reached any more\./)
  })
})
