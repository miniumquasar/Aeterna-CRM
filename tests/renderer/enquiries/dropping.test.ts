// @vitest-environment jsdom
/** Handing files dropped on an enquiry to the bridge (src/renderer/src/lib/api.ts): what it is given, and what is thrown when it can't or won't. */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { addDropped, addDroppedToEnquiry } from '@renderer/lib/api'
import { installBridge, ok, refuse } from './kit'

afterEach(() => delete window.aeterna)

const FILE = new File(['made up'], 'P60 2026.pdf')
const DONE = { added: [], skipped: [], cancelled: false }

describe('files dropped on an enquiry', () => {
  it('go to the bridge’s method for an enquiry, as files, and the answer comes back', async () => {
    const bridge = installBridge({})
    bridge.addDroppedToEnquiry = vi.fn(async () => ok(DONE) as never)
    bridge.addDropped = vi.fn()
    expect(await addDroppedToEnquiry({ req: { enquiryId: 5, subFolder: 'Incoming' }, files: [FILE] })).toEqual(DONE)
    expect(bridge.addDroppedToEnquiry).toHaveBeenCalledWith({ enquiryId: 5, subFolder: 'Incoming' }, [FILE])
    expect(bridge.addDropped).not.toHaveBeenCalled()
  })

  it('throw the refusal, or that the app couldn’t be reached, naming the channel', async () => {
    const bridge = installBridge({})
    await expect(addDroppedToEnquiry({ req: { enquiryId: 5 }, files: [FILE] })).rejects.toMatchObject({ code: 'unavailable', channel: 'enquiryFiles.addDropped' })
    bridge.addDroppedToEnquiry = async () => refuse('conflict', 'This enquiry is marked as lost. Open it again first.') as never
    await expect(addDroppedToEnquiry({ req: { enquiryId: 5 }, files: [FILE] })).rejects.toMatchObject({ code: 'conflict' })
    bridge.addDroppedToEnquiry = () => Promise.reject(new Error('gone'))
    await expect(addDroppedToEnquiry({ req: { enquiryId: 5 }, files: [FILE] })).rejects.toMatchObject({ code: 'unavailable' })
    await expect(addDropped({ req: { clientId: 1 }, files: [FILE] })).rejects.toMatchObject({ code: 'unavailable', channel: 'files.addDropped' })
  })
})
