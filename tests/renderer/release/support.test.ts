/**
 * About and help's helpers: the support email, this copy's details, the
 * guides' "Open" buttons and What's new.
 */
import { describe, expect, it } from 'vitest'
import { ROUTE_IDS } from '@renderer/navigation/routes'
import { GUIDES, WHATS_NEW } from '@renderer/screens/about/guides'
import { MAILTO_LIMIT, copyDetails, licenceLine, platformName, supportEmail } from '@renderer/screens/about/support'
import { SUPPORT_EMAIL } from '@shared/product'
import type { SystemInfo } from '@shared/contracts/system'
import { licenceStatus } from '../licence/fixtures'
import pkg from '../../../package.json'

const info: SystemInfo = {
  productName: 'AETERNA CRM',
  version: '1.0.0',
  electron: '41.2.1',
  chrome: '144.0.0.0',
  node: '22.22.0',
  platform: 'win32',
  arch: 'x64',
  packaged: true,
  dataFolder: 'C:\\Users\\pat\\AppData\\Roaming\\AETERNA CRM',
  licenceHolder: null
}

describe('this copy’s details', () => {
  it('say the version, the system and the licence, and never the data folder or a client', () => {
    const lines = copyDetails(info, licenceStatus({ state: 'trial', licensedTo: null, validUntil: '2026-12-26' }))
    expect(lines).toEqual(['AETERNA CRM 1.0.0', 'Windows (x64) · Electron 41.2.1 · Chromium 144.0.0.0 · Node 22.22.0', 'Licence: free trial (trial, until 2026-12-26)'])
    expect(lines.join('\n')).not.toContain('Users')
    expect(copyDetails({ ...info, packaged: false }, null)[0]).toBe('AETERNA CRM 1.0.0 (run from source)')
    expect(copyDetails(null, null)).toEqual([])
    expect(platformName('darwin')).toBe('macOS')
    expect(licenceLine(licenceStatus({ state: 'expired', readOnly: true, licensedTo: 'Alder & Co', validUntil: '2026-10-01' }))).toBe('Licence: licensed to Alder & Co (read-only, until 2026-10-01)')
  })
})

describe('the support email', () => {
  it('writes the subject, the message, who it is from and the details, for the mail app', () => {
    const email = supportEmail({ topic: 'problem', message: 'Saving a pension shows an error.\r\nTwice.', from: { name: 'Pat', firm: 'Alder & Co' }, details: ['AETERNA CRM 1.0.0'] })
    expect(email.subject).toBe('AETERNA CRM support: Something isn’t working')
    expect(email.body).toBe('Saving a pension shows an error.\nTwice.\n\nFrom: Pat, Alder & Co\n\nThis copy:\n  AETERNA CRM 1.0.0')
    expect(email.url.startsWith(`mailto:${SUPPORT_EMAIL}?subject=`)).toBe(true)
    expect(email.url).toContain('%0D%0A')
    expect(email.tooLong).toBe(false)
  })

  it('leaves out what is not known', () => {
    const email = supportEmail({ topic: 'question', message: 'How do I…', details: [] })
    expect(email.body).toBe('How do I…')
  })

  it('keeps a long message off the link and says it is on the clipboard', () => {
    const email = supportEmail({ topic: 'other', message: 'x'.repeat(MAILTO_LIMIT), details: [] })
    expect(email.tooLong).toBe(true)
    expect(email.url.length).toBeLessThanOrEqual(MAILTO_LIMIT)
    expect(decodeURIComponent(email.url)).toContain('on the clipboard')
    expect(email.body).toBe('x'.repeat(MAILTO_LIMIT))
  })
})

describe('the guides and What’s new', () => {
  it('open real screens', () => {
    for (const g of GUIDES) {
      if (g.open) expect([g.id, (ROUTE_IDS as readonly string[]).includes(g.open.route)]).toEqual([g.id, true])
      expect(g.points.length).toBeGreaterThan(0)
    }
    expect(new Set(GUIDES.map((g) => g.id)).size).toBe(GUIDES.length)
  })

  it('start with this version', () => {
    expect(WHATS_NEW[0].version).toBe(pkg.version)
    expect(WHATS_NEW[0].items.length).toBeGreaterThan(0)
  })
})
