/**
 * The Phase 11 switches as the main process reads them
 * (src/main/files/switch.ts): the constants; AETERNA_CLIENT_FOLDERS=1,
 * AETERNA_ENQUIRIES=1, AETERNA_MAILBOXES=1 or AETERNA_GROUP_REMINDERS=1 in a
 * copy run from source; a variable ignored, with a warning, in an installed
 * copy; a test's stand-in; and the refusal every channel of the files domain
 * starts with while the switch is off.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { ENQUIRIES_OVERRIDE, FILES_AND_MESSAGES, GROUP_REMINDERS_OVERRIDE, MAILBOXES_OVERRIDE } from '@shared/files-and-messages'
import {
  CLIENT_FOLDERS_IGNORED_WARNING,
  CLIENT_FOLDERS_OFF,
  CLIENT_FOLDERS_OVERRIDE,
  ENQUIRIES_IGNORED_WARNING,
  ENQUIRIES_OFF,
  GROUP_REMINDERS_IGNORED_WARNING,
  GROUP_REMINDERS_OFF,
  MAILBOXES_IGNORED_WARNING,
  MAILBOXES_OFF,
  filesSwitches,
  requireClientFolders,
  requireEnquiries,
  requireGroupReminders,
  requireMailboxes,
  setFilesSwitches,
  switchesFor
} from '@main/files/switch'
import { UserFacingError } from '@main/ipc/errors'

afterEach(() => {
  setFilesSwitches(null)
  delete process.env[CLIENT_FOLDERS_OVERRIDE]
})

describe('the switches a copy goes by', () => {
  it('are the constants when the variable is not set', () => {
    expect(switchesFor({}, false)).toEqual({ switches: FILES_AND_MESSAGES, warnings: [] })
    expect(switchesFor({}, true)).toEqual({ switches: FILES_AND_MESSAGES, warnings: [] })
    expect(switchesFor({ [CLIENT_FOLDERS_OVERRIDE]: '  ' }, false)).toEqual({ switches: FILES_AND_MESSAGES, warnings: [] })
  })

  it('turn client folders on for a copy run from source that asks with 1', () => {
    const { switches, warnings } = switchesFor({ [CLIENT_FOLDERS_OVERRIDE]: '1' }, false)
    expect(switches.clientFolders).toBe(true)
    expect(Object.isFrozen(switches)).toBe(true)
    expect(warnings).toEqual([])
    expect(FILES_AND_MESSAGES.clientFolders).toBe(false)
  })

  it('ignore the variable in an installed copy, and say so', () => {
    expect(switchesFor({ [CLIENT_FOLDERS_OVERRIDE]: '1' }, true)).toEqual({ switches: FILES_AND_MESSAGES, warnings: [CLIENT_FOLDERS_IGNORED_WARNING] })
  })

  it('ignore a value that is not 1, and say which', () => {
    const { switches, warnings } = switchesFor({ [CLIENT_FOLDERS_OVERRIDE]: 'yes' }, false)
    expect(switches).toBe(FILES_AND_MESSAGES)
    expect(warnings).toEqual(['AETERNA_CLIENT_FOLDERS is "yes", which is not 1, so it is ignored.'])
  })

  it('keep a switch that is already on, whatever the variable says', () => {
    const built = Object.freeze({ ...FILES_AND_MESSAGES, clientFolders: true })
    expect(switchesFor({}, true, built).switches.clientFolders).toBe(true)
    expect(switchesFor({ [CLIENT_FOLDERS_OVERRIDE]: '0' }, false, built).switches.clientFolders).toBe(true)
  })

  it('turn enquiries on by their own variable, and neither switch turns the other on', () => {
    expect(switchesFor({ [ENQUIRIES_OVERRIDE]: ' 1 ' }, false)).toEqual({ switches: { ...FILES_AND_MESSAGES, enquiries: true }, warnings: [] })
    expect(switchesFor({ [CLIENT_FOLDERS_OVERRIDE]: '1' }, false).switches).toEqual({ ...FILES_AND_MESSAGES, clientFolders: true })
    expect(switchesFor({ [CLIENT_FOLDERS_OVERRIDE]: '1', [ENQUIRIES_OVERRIDE]: '1' }, false).switches).toEqual({ ...FILES_AND_MESSAGES, clientFolders: true, enquiries: true })
  })

  it('say each variable that is ignored', () => {
    expect(switchesFor({ [CLIENT_FOLDERS_OVERRIDE]: '1', [ENQUIRIES_OVERRIDE]: '1' }, true)).toEqual({
      switches: FILES_AND_MESSAGES,
      warnings: [CLIENT_FOLDERS_IGNORED_WARNING, ENQUIRIES_IGNORED_WARNING]
    })
    expect(switchesFor({ [CLIENT_FOLDERS_OVERRIDE]: '1', [ENQUIRIES_OVERRIDE]: 'true' }, false)).toEqual({
      switches: { ...FILES_AND_MESSAGES, clientFolders: true },
      warnings: ['AETERNA_ENQUIRIES is "true", which is not 1, so it is ignored.']
    })
  })
})

describe('the switches the handlers read', () => {
  it('are off in a test run, where the variable is not set', () => {
    expect(filesSwitches().clientFolders).toBe(false)
  })

  it('read the variable once, and again after a stand-in is taken away', () => {
    expect(filesSwitches().clientFolders).toBe(false)
    process.env[CLIENT_FOLDERS_OVERRIDE] = '1'
    expect(filesSwitches().clientFolders).toBe(false)
    setFilesSwitches(null)
    expect(filesSwitches().clientFolders).toBe(true)
  })

  it('are a test’s stand-in while one is set', () => {
    setFilesSwitches({ clientFolders: true })
    expect(filesSwitches().clientFolders).toBe(true)
    setFilesSwitches(null)
    expect(filesSwitches().clientFolders).toBe(false)
  })

  it('leave a switch the stand-in doesn’t name as it is built, and can’t be changed', () => {
    setFilesSwitches({})
    expect(filesSwitches()).toEqual(FILES_AND_MESSAGES)
    setFilesSwitches({ clientFolders: true })
    expect(filesSwitches()).toEqual({ ...FILES_AND_MESSAGES, clientFolders: true })
    expect(Object.isFrozen(filesSwitches())).toBe(true)
  })
})

describe('the refusal while client folders are off', () => {
  it('is unavailable, in words a person can read', () => {
    let thrown: unknown
    try {
      requireClientFolders()
    } catch (err) {
      thrown = err
    }
    expect(thrown).toBeInstanceOf(UserFacingError)
    expect((thrown as UserFacingError).code).toBe('unavailable')
    expect((thrown as UserFacingError).message).toBe(CLIENT_FOLDERS_OFF)
  })

  it('lets a call through with the switch on', () => {
    expect(() => requireClientFolders({ clientFolders: true })).not.toThrow()
    setFilesSwitches({ clientFolders: true })
    expect(() => requireClientFolders()).not.toThrow()
  })
})

describe('the refusal while enquiries are off', () => {
  it('is unavailable, in words of its own, whatever client folders are', () => {
    setFilesSwitches({ clientFolders: true })
    expect(() => requireEnquiries()).toThrow(new UserFacingError('unavailable', ENQUIRIES_OFF))
    expect(ENQUIRIES_OFF).not.toBe(CLIENT_FOLDERS_OFF)
  })

  it('lets a call through with the switch on, with client folders off too', () => {
    setFilesSwitches({ enquiries: true })
    expect(() => requireEnquiries()).not.toThrow()
    expect(() => requireClientFolders()).toThrow(CLIENT_FOLDERS_OFF)
  })
})

describe('the refusal while no mailbox is read', () => {
  it('is unavailable, in words of its own, until the review list is on too', () => {
    setFilesSwitches({ clientFolders: true, enquiries: true })
    expect(() => requireMailboxes()).toThrow(new UserFacingError('unavailable', MAILBOXES_OFF))
    setFilesSwitches({ mailboxes: true })
    expect(() => requireMailboxes()).toThrow(MAILBOXES_OFF)
    setFilesSwitches({ enquiries: true, mailboxes: true })
    expect(() => requireMailboxes()).not.toThrow()
  })

  it('is lifted from source by a variable of its own, which an installed copy ignores', () => {
    expect(switchesFor({ [MAILBOXES_OVERRIDE]: '1' }, false)).toEqual({ switches: { ...FILES_AND_MESSAGES, mailboxes: true }, warnings: [] })
    expect(switchesFor({ [MAILBOXES_OVERRIDE]: '1' }, true)).toEqual({ switches: FILES_AND_MESSAGES, warnings: [MAILBOXES_IGNORED_WARNING] })
  })
})

describe('the refusal while group reminders are off', () => {
  it('is unavailable, in words of its own, whatever the other switches are', () => {
    setFilesSwitches({ clientFolders: true, enquiries: true, mailboxes: true })
    expect(() => requireGroupReminders()).toThrow(new UserFacingError('unavailable', GROUP_REMINDERS_OFF))
    setFilesSwitches({ groupReminders: true })
    expect(() => requireGroupReminders()).not.toThrow()
  })

  it('is lifted from source by a variable of its own, which an installed copy ignores', () => {
    expect(switchesFor({ [GROUP_REMINDERS_OVERRIDE]: '1' }, false)).toEqual({ switches: { ...FILES_AND_MESSAGES, groupReminders: true }, warnings: [] })
    expect(switchesFor({ [GROUP_REMINDERS_OVERRIDE]: '1' }, true)).toEqual({ switches: FILES_AND_MESSAGES, warnings: [GROUP_REMINDERS_IGNORED_WARNING] })
  })
})
