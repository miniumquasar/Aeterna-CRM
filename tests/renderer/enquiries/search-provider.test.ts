// @vitest-environment jsdom
/** Enquiries in Go to… (src/renderer/src/screens/enquiries/searchProvider.ts). Everyone is made up. */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { FILES_AND_MESSAGES } from '@shared/files-and-messages'
import { SearchFailed } from '@renderer/navigation/searchFailed'
import { searchProvidersFor, type SearchContext } from '@renderer/navigation/searchProviders'
import { enquiriesSearchProvider as provider } from '@renderer/screens/enquiries/searchProvider'
import { callsTo, installBridge, ok, page, refuse, row } from './kit'

afterEach(() => delete window.aeterna)

const context = () => ({ role: 'staff' as const, dev: false, navigate: vi.fn<SearchContext['navigate']>() })

describe('enquiries in Go to…', () => {
  it('are asked for only while enquiries are switched on', () => {
    const ids = (enquiries: boolean): string[] => searchProvidersFor({ ...FILES_AND_MESSAGES, enquiries }).map((p) => p.id)
    expect(ids(false)).not.toContain('enquiries')
    expect(ids(true).slice(0, 2)).toEqual(['clients', 'enquiries'])
  })

  it('are found as the list finds them, whatever became of them, and open', async () => {
    const bridge = installBridge({ 'enquiries.list': () => ok(page([row(), row({ id: 6, name: 'Quay Test LLP', contactName: null, wants: null, status: 'lost' })])) })
    const ctx = context()
    const found = await provider.search(' test ', ctx)
    expect(callsTo(bridge, 'enquiries.list')).toEqual([{ status: 'all', text: 'test', page: 1 }])
    expect(found.map((r) => [r.id, r.title, r.subtitle])).toEqual([['enquiries:5', 'Harbour Test Ltd', 'New · Ann Lee'], ['enquiries:6', 'Quay Test LLP', 'Lost']])
    found[1].perform(ctx)
    expect(ctx.navigate).toHaveBeenCalledWith('enquiry', { enquiryId: 6 })
    expect(await provider.search('  ', ctx)).toEqual([])
  })

  it('come after the way to the list, which its own words find, also when the search fails', async () => {
    installBridge({ 'enquiries.list': () => ok(page([])) })
    const ctx = context()
    for (const typed of ['enq', 'Prospects', 'lead']) {
      const [list] = await provider.search(typed, ctx)
      list.perform(ctx)
      expect(ctx.navigate, typed).toHaveBeenLastCalledWith('clients', { tab: 'enquiries' })
    }
    installBridge({ 'enquiries.list': () => refuse('internal', 'The database couldn’t be read.') })
    const failed: unknown = await Promise.resolve(provider.search('enq', ctx)).catch((err: unknown) => err)
    expect(failed).toBeInstanceOf(SearchFailed)
    expect((failed as SearchFailed).partial.map((r) => r.id)).toEqual(['enquiries:list'])
  })
})
