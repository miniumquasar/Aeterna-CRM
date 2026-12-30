/**
 * What the backup job's progress says of the client folders (block 11B; 08
 * §5.6): their files are counted as the documents are. Made-up data only.
 */
import { describe, expect, it } from 'vitest'
import type { BackupActivity } from '@shared/contracts/backup'
import { activityWords } from '@renderer/components/system/backups/BackupProgress'

describe('the job’s progress', () => {
  const at = (activity: BackupActivity['activity'], stage: string, done = 4, total = 1_240): BackupActivity => ({ activity, stage, done, total })

  it('counts the client folders’ files, whatever the job', () => {
    expect(activityWords(at('backup', 'clientFolders'))).toBe('Storing client-folder files: 5 of 1,240')
    expect(activityWords(at('test', 'clientFolders'))).toBe('Reading back every client-folder file: 5 of 1,240')
    // The documents are counted as before, and a stage that isn't file by file is not.
    expect(activityWords(at('backup', 'documents', 0, 3))).toBe('Storing documents: 1 of 3')
    expect(activityWords(at('backup', 'database', 0, 1))).toBe('Copying the database')
  })
})
