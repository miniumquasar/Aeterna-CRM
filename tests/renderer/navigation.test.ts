/**
 * The sidebar model (navigation/nav.ts) and the go-to palette's ranking
 * (navigation/search.ts): plain data and functions, no React.
 */
import { describe, expect, it } from 'vitest'
import { NAV_ROUTES } from '../../src/renderer/src/navigation/routes'
import { NAV_GROUPS, OUTSIDE_SIDEBAR, navTargets, placeOf, tabsFor } from '../../src/renderer/src/navigation/nav'
import { matchScore, rankClients, rankScreens } from '../../src/renderer/src/navigation/search'

describe('sidebar', () => {
  const places = NAV_GROUPS.flatMap((g) => g.entries.flatMap((e) => (e.tabs ? e.tabs.map((t) => t.route) : [e.route])))

  it('gives every screen exactly one place: an entry, a tab, or the footer or title bar', () => {
    for (const route of NAV_ROUTES) {
      const count = places.filter((r) => r === route).length + (OUTSIDE_SIDEBAR[route] ? 1 : 0)
      expect([route, count]).toEqual([route, 1])
    }
    expect(places.every((r) => (NAV_ROUTES as readonly string[]).includes(r))).toBe(true)
  })

  it('has about a dozen entries in the five groups, in plain words', () => {
    expect(NAV_GROUPS.map((g) => g.label)).toEqual(['Work', 'Clients', 'Compliance', 'Practice', 'System'])
    const entries = NAV_GROUPS.flatMap((g) => g.entries)
    expect(entries.length).toBeGreaterThanOrEqual(12)
    expect(entries.length).toBeLessThanOrEqual(15)
    // The module names stay as quiet second lines; the entries say what they are.
    expect(entries.find((e) => e.route === 'sentinel')).toMatchObject({ label: 'Risk', sublabel: 'Sentinel' })
    // Messages and calls are one conversation (4C); templates sit beside it.
    expect(entries.find((e) => e.route === 'communications')?.tabs?.map((t) => t.route)).toEqual(['communications', 'email-templates'])
    // Activity opens on today; the notifications are its second tab (4D).
    expect(entries.find((e) => e.route === 'pulse')).toMatchObject({ label: 'Activity', sublabel: 'Pulse', tabs: [{ route: 'pulse', label: 'Today' }, { route: 'notifications', label: 'Notifications' }] })
  })

  it('opens an entry on its first tab, and finds the entry from any of its tabs', () => {
    for (const e of NAV_GROUPS.flatMap((g) => g.entries)) if (e.tabs) expect(e.tabs[0].route).toBe(e.route)
    expect(placeOf('email-templates')).toMatchObject({ group: { id: 'clients' }, entry: { route: 'communications' }, tab: { label: 'Templates' } })
    expect(placeOf('client-file')?.entry.route).toBe('clients')
    expect(placeOf('tasks')).toMatchObject({ entry: { route: 'tasks' }, tab: null })
    expect(placeOf('about')).toBeNull()
  })

  it('shows Import and People to partners and managers only', () => {
    const settings = placeOf('settings')!.entry
    expect(tabsFor(settings, 'staff').map((t) => t.route)).toEqual(['settings', 'practice', 'data', 'licence'])
    expect(tabsFor(settings, 'manager').map((t) => t.route)).toEqual(['settings', 'people', 'practice', 'data', 'import', 'licence'])
    expect(navTargets('staff').map((t) => t.route)).not.toContain('import')
    expect(navTargets('staff').map((t) => t.route)).not.toContain('people')
    expect(navTargets('partner').map((t) => t.route)).toEqual(expect.arrayContaining(['import', 'people', 'ai', 'about']))
  })

  it('keeps the audit log beside the security overview, for partners and managers only', () => {
    const security = placeOf('audit')!.entry
    expect(security).toMatchObject({ route: 'fortress', label: 'Security', sublabel: 'Fortress' })
    expect(placeOf('audit')?.tab?.label).toBe('Audit log')
    expect(tabsFor(security, 'staff').map((t) => t.route)).toEqual(['fortress'])
    expect(tabsFor(security, 'manager').map((t) => t.route)).toEqual(['fortress', 'audit'])
    expect(navTargets('staff').map((t) => t.route)).not.toContain('audit')
    expect(rankScreens(navTargets('partner'), 'audit')[0].route).toBe('audit')
    expect(rankScreens(navTargets('partner'), 'sign-in history')[0].route).toBe('fortress')
    expect(rankScreens(navTargets('partner'), 'workload')[0].route).toBe('oracle')
  })

  it('opens Compliance on the deadline worklist, for everyone', () => {
    const compliance = placeOf('compliance')!.entry
    expect(compliance.route).toBe('deadlines')
    expect(tabsFor(compliance, 'staff').map((t) => t.route)).toEqual(['deadlines', 'compliance', 'onboarding-gaps', 'references'])
  })
})

describe('go-to palette', () => {
  it('scores whole, leading, word-start and inner matches in that order', () => {
    expect(matchScore('Templates', 'templates')).toBeGreaterThan(matchScore('Templates', 'temp'))
    expect(matchScore('Communications › Templates', 'temp')).toBeGreaterThan(matchScore('Contemporary', 'temp'))
    expect(matchScore('Alpha Ltd', 'beta')).toBe(0)
    expect(matchScore('Alpha Trading Ltd', 'alpha ltd')).toBeGreaterThan(0)
  })

  it('finds screens by name or by the words people use', () => {
    const targets = navTargets('partner')
    expect(rankScreens(targets, 'templates')[0].title).toBe('Communications › Templates')
    expect(rankScreens(targets, 'wip')[0].route).toBe('wip')
    expect(rankScreens(targets, 'workbook')[0].route).toBe('import')
    expect(rankScreens(targets, 'users')[0].route).toBe('people')
    expect(rankScreens(targets, 'invite')[0].route).toBe('people')
    expect(rankScreens(targets, 'overdue')[0].route).toBe('deadlines')
    expect(rankScreens(targets, 'notifications')[0].route).toBe('notifications')
    expect(rankScreens(targets, 'alerts')[0].route).toBe('notifications')
    expect(rankScreens(targets, 'strike-off')[0].route).toBe('sentinel')
    expect(rankScreens(targets, 'zzz')).toEqual([])
  })

  it('finds clients by code, name, trading name or company number, ignoring accents and case', () => {
    const clients = [
      { id: 1, ref: 'C10', client_name: 'Alpha Ltd', business_name: null, reg_no: '01234567' },
      { id: 2, ref: 'C1', client_name: 'Café Beta Ltd', business_name: 'Beta Coffee', reg_no: null },
      { id: 3, ref: null, client_name: 'Gamma Partners', business_name: null, reg_no: null }
    ]
    expect(rankClients(clients, 'c1').map((c) => c.id)).toEqual([2, 1])
    expect(rankClients(clients, 'cafe')[0].id).toBe(2)
    expect(rankClients(clients, 'coffee')[0].id).toBe(2)
    expect(rankClients(clients, '01234567')[0].id).toBe(1)
    expect(rankClients(clients, 'gam')[0].id).toBe(3)
    expect(rankClients(clients, '')).toEqual([])
  })

  it('finds a client by any of its other names from the Client file', () => {
    const clients = [
      { id: 1, ref: 'C1', client_name: 'Alpha Ltd', other_names: 'Alpha Bakeries | The Old Mill Tearoom' },
      { id: 2, ref: 'C2', client_name: 'Beta Ltd', other_names: null }
    ]
    expect(rankClients(clients, 'old mill').map((c) => c.id)).toEqual([1])
    expect(rankClients(clients, 'bakeries')[0].id).toBe(1)
    expect(rankClients(clients, 'tearoom alpha')).toEqual([]) // every word must match within one name
  })
})
