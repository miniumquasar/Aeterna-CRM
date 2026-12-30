/** Who may see and work on an enquiry (src/main/intake/access.ts). Everyone here is made up. */
import { beforeEach, describe, expect, it } from 'vitest'
import type { Actor } from '@shared/domain/roles'
import { openMemoryDatabase, type Db } from '@main/db/connection'
import { migrate } from '@main/db/migrate'
import { MIGRATIONS } from '@main/db/migrations'
import { assertEnquiryAccess, enquiryFor, enquiryScopeSql, seesAllEnquiries } from '@main/intake/access'

const PARTNER = { id: 1, name: 'Pat Partner', role: 'partner' } as Actor
const MANAGER = { id: 2, name: 'Mo Manager', role: 'manager' } as Actor
const SAM = { id: 3, name: 'Sam Staff', role: 'staff' } as Actor
const SKY = { id: 4, name: 'Sky Staff', role: 'staff' } as Actor

let db: Db
beforeEach(() => {
  db = openMemoryDatabase()
  migrate(db, MIGRATIONS)
  for (const a of [PARTNER, MANAGER, SAM, SKY]) db.prepare('INSERT INTO users (id, username, name, role) VALUES (?, ?, ?, ?)').run(a.id, a.name.toLowerCase().replace(' ', '.'), a.name, a.role)
  db.prepare("INSERT INTO enquiries (id, name, owner_id) VALUES (1, 'Harbour Test Ltd', 3), (2, 'Quay Test LLP', 4), (3, 'Nobody’s Yet', NULL)").run()
})

/** The enquiries a list limited by the scope would hold. */
function seenBy(actor: Actor): number[] {
  const scope = enquiryScopeSql(actor, 'e')
  return db.prepare(`SELECT e.id FROM enquiries e WHERE ${scope.sql} ORDER BY e.id`).pluck().all(...scope.params) as number[]
}

describe('who may see an enquiry', () => {
  it('is everyone’s who sees every client: managers and partners, nobody’s included', () => {
    for (const actor of [PARTNER, MANAGER]) {
      expect(seesAllEnquiries(actor)).toBe(true)
      expect(seenBy(actor)).toEqual([1, 2, 3])
      for (const id of [1, 2, 3]) expect(enquiryFor(db, actor, id).id).toBe(id)
    }
  })

  it('is its owner’s, and no other member of staff’s; one that is nobody’s is no staff member’s', () => {
    expect(seenBy(SAM)).toEqual([1])
    expect(seenBy(SKY)).toEqual([2])
    expect(enquiryFor(db, SAM, 1).name).toBe('Harbour Test Ltd')
    for (const id of [2, 3]) expect(() => assertEnquiryAccess(db, SAM, id)).toThrow(expect.objectContaining({ code: 'forbidden', message: expect.stringContaining('isn’t yours') }))
  })

  it('says one is gone, to anyone, when it is, and asks for a sign-in before anything else', () => {
    for (const actor of [PARTNER, SAM]) expect(() => assertEnquiryAccess(db, actor, 99)).toThrow(expect.objectContaining({ code: 'not_found' }))
    expect(() => assertEnquiryAccess(db, null, 1)).toThrow(expect.objectContaining({ code: 'unauthenticated' }))
  })

  it('never takes an alias that is not a plain name into its SQL', () => {
    expect(() => enquiryScopeSql(SAM, 'e; DROP TABLE enquiries')).toThrow(/Unsafe table alias/)
  })
})
