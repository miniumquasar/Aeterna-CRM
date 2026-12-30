/**
 * What an enquiry is (src/shared/domain/intake.ts): its statuses and the
 * steps between them, its sources, why one is lost and when it is erased, and
 * what its timeline holds.
 */
import { describe, expect, it } from 'vitest'
import { COMM_CHANNELS } from '@shared/domain/comms'
import {
  canMoveEnquiry,
  ENQUIRY_ENTRY_KINDS,
  ENQUIRY_SOURCE_LABELS,
  ENQUIRY_SOURCES,
  ENQUIRY_STATUS_LABELS,
  ENQUIRY_STATUS_TONES,
  ENQUIRY_STATUSES,
  enquiryEraseDate,
  isEnquirySource,
  isEnquiryStatus,
  isLoggedEntryKind,
  isLostReason,
  isOpenEnquiry,
  LOGGED_ENTRY_KINDS,
  LOST_ENQUIRY_DAYS,
  LOST_REASON_LABELS,
  LOST_REASONS,
  nextEnquiryStatus,
  OPEN_ENQUIRY_STATUSES
} from '@shared/domain/intake'

describe('an enquiry’s status', () => {
  it('has a word and a tone for each, and no two share a word', () => {
    for (const status of ENQUIRY_STATUSES) {
      expect(ENQUIRY_STATUS_LABELS[status]).toMatch(/^[A-Z][a-z]+( [a-z]+)?$/)
      expect(ENQUIRY_STATUS_TONES[status]).toBeTruthy()
    }
    expect(new Set(Object.values(ENQUIRY_STATUS_LABELS)).size).toBe(ENQUIRY_STATUSES.length)
  })

  it('is open until it is won or lost', () => {
    expect(ENQUIRY_STATUSES.filter(isOpenEnquiry)).toEqual([...OPEN_ENQUIRY_STATUSES])
    expect(OPEN_ENQUIRY_STATUSES).not.toContain('won')
    expect(OPEN_ENQUIRY_STATUSES).not.toContain('lost')
  })

  it('moves between the open ones either way, to lost, and back from it', () => {
    expect(canMoveEnquiry('new', 'contacted')).toBe(true)
    expect(canMoveEnquiry('proposal_sent', 'new')).toBe(true)
    for (const open of OPEN_ENQUIRY_STATUSES) {
      expect(canMoveEnquiry(open, 'lost')).toBe(true)
      expect(canMoveEnquiry('lost', open)).toBe(true)
    }
  })

  it('is never moved to won, or from it, by hand, nor to where it is', () => {
    for (const status of ENQUIRY_STATUSES) {
      expect(canMoveEnquiry(status, 'won')).toBe(false)
      expect(canMoveEnquiry('won', status)).toBe(false)
      expect(canMoveEnquiry(status, status)).toBe(false)
    }
  })

  it('has a usual next step that can be taken, until converting is the next one', () => {
    for (const status of ENQUIRY_STATUSES) {
      const next = nextEnquiryStatus(status)
      if (next) expect(canMoveEnquiry(status, next)).toBe(true)
    }
    expect(ENQUIRY_STATUSES.map(nextEnquiryStatus)).toEqual(['contacted', 'proposal_sent', null, null, null])
  })

  it('is recognised only by its own name', () => {
    expect(isEnquiryStatus('proposal_sent')).toBe(true)
    for (const other of ['Won', 'prospect', '', null, 3]) expect(isEnquiryStatus(other)).toBe(false)
  })
})

describe('where an enquiry came from, and why one is lost', () => {
  it('has a word for each', () => {
    expect(Object.keys(ENQUIRY_SOURCE_LABELS)).toEqual([...ENQUIRY_SOURCES])
    expect(Object.keys(LOST_REASON_LABELS)).toEqual([...LOST_REASONS])
    expect(isEnquirySource('in_person')).toBe(true)
    expect(isEnquirySource('fax')).toBe(false)
    expect(isLostReason('no_reply')).toBe(true)
    expect(isLostReason('won')).toBe(false)
  })
})

describe('when a lost enquiry is erased', () => {
  it('is that many days after it was lost, across a month, a year and a clock change', () => {
    expect(enquiryEraseDate('2026-12-30', LOST_ENQUIRY_DAYS.usual)).toBe('2027-03-30')
    expect(enquiryEraseDate('2027-03-01', 30)).toBe('2027-03-31')
    expect(enquiryEraseDate('2028-02-28', 1)).toBe('2028-02-29')
  })

  it('is 90 days to start with, inside what a partner may choose', () => {
    expect(LOST_ENQUIRY_DAYS).toEqual({ usual: 90, min: 30, max: 365 })
  })
})

describe('an enquiry’s timeline', () => {
  it('holds every channel of a client’s communications, which its entries become, and its steps', () => {
    expect([...ENQUIRY_ENTRY_KINDS]).toEqual([...COMM_CHANNELS, 'step'])
  })

  it('takes notes, calls and meetings by hand, and neither a message nor a step', () => {
    expect(ENQUIRY_ENTRY_KINDS.filter(isLoggedEntryKind).sort()).toEqual([...LOGGED_ENTRY_KINDS].sort())
    for (const kind of ['email', 'whatsapp', 'step', 'letter', null]) expect(isLoggedEntryKind(kind)).toBe(false)
  })
})
