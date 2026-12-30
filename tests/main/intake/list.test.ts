/** The Enquiries list (src/main/intake/list.ts): who sees which, what is asked, the order, the pages and the counts. Everyone here is made up. */
import { beforeEach, describe, expect, it } from 'vitest'
import { ENQUIRY_PAGE_SIZE } from '@shared/contracts/intake'
import type { Actor } from '@shared/domain/roles'
import { openMemoryDatabase, type Db } from '@main/db/connection'
import { migrate } from '@main/db/migrate'
import { MIGRATIONS } from '@main/db/migrations'
import { listEnquiries } from '@main/intake/list'

const PARTNER = { id: 1, name: 'Pat Partner', role: 'partner' } as Actor
const SAM = { id: 3, name: 'Sam Staff', role: 'staff' } as Actor
const SKY = { id: 4, name: 'Sky Staff', role: 'staff' } as Actor

let db: Db
/** Adds an enquiry whose last change was on that day of December 2026. */
function add(id: number, name: string, day: number, row: Record<string, unknown> = {}): void {
  const all: Record<string, unknown> = { id, name, updated_at: `2026-12-${String(day).padStart(2, '0')}T09:00:00.000Z`, ...row }
  db.prepare(`INSERT INTO enquiries (${Object.keys(all).join(', ')}) VALUES (${Object.keys(all).map((k) => `@${k}`).join(', ')})`).run(all)
}

beforeEach(() => {
  db = openMemoryDatabase()
  migrate(db, MIGRATIONS)
  for (const a of [PARTNER, SAM, SKY]) db.prepare('INSERT INTO users (id, username, name, role) VALUES (?, ?, ?, ?)').run(a.id, a.name.toLowerCase().replace(' ', '.'), a.name, a.role)
  db.prepare("INSERT INTO clients (id, code, name, type, status) VALUES (7, 'CL0007', 'Pier Test Ltd', 'company', 'onboarding')").run()
  add(1, 'Harbour Test Ltd', 10, { owner_id: SAM.id, source: 'email', contact_name: 'Ann Lee', email: 'ann.lee@example.com', wants: 'Payroll for six' })
  add(2, 'quay Test LLP', 12, { owner_id: SKY.id, source: 'phone', phone: '07700 900123', status: 'contacted' })
  add(3, 'Anchor Test', 11, { source: 'email', status: 'proposal_sent', company_number: '01234567', source_detail: 'Met at the harbour fair' })
  add(4, 'Pier Test Ltd', 9, { owner_id: SAM.id, status: 'won', client_id: 7, won_at: '2026-12-09T09:00:00.000Z' })
  add(5, 'Dock Test', 8, { owner_id: SAM.id, status: 'lost', lost_reason: 'price', lost_on: '2026-12-08', erase_on: '2027-03-08' })
})

const ids = (actor: Actor, query?: unknown): number[] => listEnquiries(db, actor, query).rows.map((r) => r.id)

describe('the Enquiries list', () => {
  it('is the open ones, what was last touched first, with what a row shows', () => {
    const page = listEnquiries(db, PARTNER, undefined)
    expect(page.rows.map((r) => r.id)).toEqual([2, 3, 1])
    expect(page).toMatchObject({ total: 3, page: 1, pages: 1, pageSize: ENQUIRY_PAGE_SIZE, sort: { by: 'updated', dir: 'desc' } })
    expect(page.rows[2]).toEqual({
      id: 1, name: 'Harbour Test Ltd', contactName: 'Ann Lee', type: null, source: 'email', wants: 'Payroll for six', status: 'new', owner: { id: SAM.id, name: SAM.name }, eraseOn: null, updatedAt: '2026-12-10T09:00:00.000Z'
    })
    expect(page.rows[1]?.owner).toBeNull()
  })

  it('is a member of staff’s own, in the counts as in the rows', () => {
    const sam = listEnquiries(db, SAM, { status: 'all' })
    expect(sam.rows.map((r) => r.id)).toEqual([1, 4, 5])
    expect(sam.counts).toEqual({ new: 1, contacted: 0, proposal_sent: 0, won: 1, lost: 1 })
    expect(ids(SKY, { status: 'all' })).toEqual([2])
    expect(ids(SAM, { owner: SKY.id })).toEqual([])
    expect(ids(SAM, { owner: 'none' })).toEqual([])
    expect(listEnquiries(db, PARTNER, undefined).counts).toEqual({ new: 1, contacted: 1, proposal_sent: 1, won: 1, lost: 1 })
  })

  it('takes one status, every one, a source, an owner or none, and all of them together', () => {
    expect(ids(PARTNER, { status: 'lost' })).toEqual([5])
    expect(ids(PARTNER, { status: 'all' })).toEqual([2, 3, 1, 4, 5])
    expect(ids(PARTNER, { source: 'email' })).toEqual([3, 1])
    expect(ids(PARTNER, { owner: SAM.id })).toEqual([1])
    expect(ids(PARTNER, { owner: 'none' })).toEqual([3])
    expect(ids(PARTNER, { status: 'all', source: 'other', owner: SAM.id })).toEqual([4, 5])
    expect(listEnquiries(db, PARTNER, { status: 'lost' }).rows[0]?.eraseOn).toBe('2027-03-08')
  })

  it('looks for words in the name, the contact, the address, the numbers, where it came from and what they want', () => {
    for (const [text, found] of [['harbour', [3, 1]], ['LEE ann', [1]], ['fair met', [3]], ['example.com', [1]], ['900123', [2]], ['01234567', [3]], ['payroll', [1]], ['test', [2, 3, 1]], ['harbour quay', []]] as const) {
      expect(ids(PARTNER, { text }), text).toEqual(found)
    }
  })

  it('is put in order by each column, whatever the case, those that are nobody’s last', () => {
    expect(ids(PARTNER, { sort: { by: 'name', dir: 'asc' } })).toEqual([3, 1, 2])
    expect(ids(PARTNER, { sort: { by: 'name', dir: 'desc' } })).toEqual([2, 1, 3])
    expect(ids(PARTNER, { status: 'all', sort: { by: 'status', dir: 'asc' } })).toEqual([1, 2, 3, 4, 5])
    expect(ids(PARTNER, { sort: { by: 'owner', dir: 'asc' } })).toEqual([1, 2, 3])
    expect(ids(PARTNER, { sort: { by: 'owner', dir: 'desc' } })).toEqual([2, 1, 3])
    expect(ids(PARTNER, { sort: { by: 'source', dir: 'desc' } })).toEqual([2, 3, 1])
    expect(ids(PARTNER, { sort: { by: 'updated', dir: 'asc' } })).toEqual([1, 3, 2])
    // A column named without a way runs up, and the time runs down.
    expect(listEnquiries(db, PARTNER, { sort: { by: 'name' } }).sort).toEqual({ by: 'name', dir: 'asc' })
    expect(listEnquiries(db, PARTNER, { sort: { by: 'updated' } }).sort).toEqual({ by: 'updated', dir: 'desc' })
  })

  it('comes in pages, each the same page each time, and answers the last for one past it', () => {
    for (let id = 10; id < 10 + ENQUIRY_PAGE_SIZE; id++) add(id, 'Same Name', 1)
    const first = listEnquiries(db, PARTNER, {})
    const last = listEnquiries(db, PARTNER, { page: 99 })
    expect([first.total, first.pages, first.rows.length, last.page, last.rows.length]).toEqual([53, 2, 50, 2, 3])
    expect(new Set([...first.rows, ...last.rows].map((r) => r.id)).size).toBe(53)
    expect(ids(PARTNER, { page: 2 })).toEqual(last.rows.map((r) => r.id))
  })

  it('refuses what it can’t read, beside its field', () => {
    const wrong = [
      [{ status: 'asleep' }, 'status'], [{ source: 'fax' }, 'source'], [{ owner: 'me' }, 'owner'], [{ page: 0 }, 'page'], [{ sort: 'name' }, 'sort'], [{ sort: { by: 'wants' } }, 'sort'], [{ text: 'x'.repeat(201) }, 'text']
    ] as const
    for (const [query, field] of wrong) {
      expect(() => listEnquiries(db, PARTNER, query), JSON.stringify(query).slice(0, 40)).toThrow(expect.objectContaining({ code: 'invalid', field }))
    }
  })
})
