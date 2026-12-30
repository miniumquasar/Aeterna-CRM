/** A person with enquiries, or who wrote on one, is kept (05_Schema.md §7.5), whichever way the switch stands. Everyone here is made up. */
import { afterEach, describe, expect, it } from 'vitest'
import { personLinks } from '@main/auth'
import { setFilesSwitches } from '@main/files/switch'
import { writeEntry } from '@main/intake/timeline'
import { clearHandlers } from '@main/ipc/registry'
import { clearJobs } from '@main/jobs'
import { actorFor, createTestDb } from '../../helpers/db'
import { registerAllForTest } from '../../helpers/ipc'

afterEach(() => {
  setFilesSwitches(null)
  clearHandlers()
  clearJobs()
})

describe('what an enquiry keeps of a person', () => {
  it.each([true, false])('is that they own it, or wrote on its timeline, with the switch on or off (%s)', (enquiries) => {
    setFilesSwitches({ enquiries })
    registerAllForTest()
    const { db } = createTestDb()
    const staff = actorFor('staff').id
    const manager = actorFor('manager').id
    const words = (id: number): string[] => personLinks(db, id).map((link) => link.label).filter((text) => text.includes('enquir'))
    expect(words(staff)).toEqual([])

    db.prepare("INSERT INTO enquiries (id, name, owner_id) VALUES (1, 'Harbour Test Ltd', ?)").run(staff)
    writeEntry(db, { enquiryId: 1, kind: 'note', body: 'Rang back', happenedAt: '2026-12-30T10:00:00.000Z', authorId: manager }, manager, new Date())
    expect(words(staff)).toEqual(['1 enquiry of theirs'])
    expect(words(manager)).toEqual(['1 entry they made on an enquiry'])

    db.prepare("INSERT INTO enquiries (id, name, owner_id) VALUES (2, 'Quay Test LLP', ?)").run(staff)
    writeEntry(db, { enquiryId: 2, kind: 'step', movedTo: 'contacted', happenedAt: '2026-12-30T11:00:00.000Z', authorId: manager }, manager, new Date())
    expect(words(staff)).toEqual(['2 enquiries of theirs'])
    expect(words(manager)).toEqual(['2 entries they made on enquiries'])
  })
})
