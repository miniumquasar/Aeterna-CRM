/**
 * The switches of Phase 11 (src/shared/files-and-messages.ts): each stage's
 * behaviour merges switched off, and only its own switch-on task turns it on
 * (docs/06_Plan.md: P11.71 for `clientFolders`, block 11C's last for `enquiries`, block 11D's for `mailboxes`, block 11E's for `groupReminders`). Then the one
 * argument by which the main process tells the page's process which are on.
 */
import { describe, expect, it } from 'vitest'
import {
  CLIENT_FOLDERS_OVERRIDE,
  ENQUIRIES_OVERRIDE,
  MAILBOXES_OVERRIDE,
  readsMailboxes,
  readsMicrosoft,
  FILES_AND_MESSAGES,
  SWITCH_NAMES,
  SWITCH_OVERRIDES,
  SWITCHES_ARGUMENT,
  switchesArgument,
  switchesFromArguments,
  writesLetters,
  type FilesAndMessagesSwitches
} from '@shared/files-and-messages'

describe('the switches for client files, messages and onboarding', () => {
  it('keeps client folders off until their switch-on task', () => {
    expect(FILES_AND_MESSAGES.clientFolders).toBe(false)
  })

  it('keeps enquiries and the review list off until theirs', () => {
    expect(FILES_AND_MESSAGES.enquiries).toBe(false)
  })

  it('keeps the mailboxes off until theirs, and reads none without the review list', () => {
    expect(FILES_AND_MESSAGES.mailboxes).toBe(false)
    expect([[false, false], [true, false], [false, true], [true, true]].map(([enquiries, mailboxes]) => readsMailboxes({ enquiries, mailboxes }))).toEqual([false, false, false, true])
  })

  it('writes no letters without the client folders their files go to', () => {
    expect([[false, false], [true, false], [false, true], [true, true]].map(([clientFolders, letters]) => writesLetters({ clientFolders, letters }))).toEqual([false, false, false, true])
  })

  it('reads no Microsoft 365 mailbox unless it reads mailboxes', () => {
    const cases = [[true, true, false], [true, false, true], [false, true, true], [true, true, true]]
    expect(cases.map(([enquiries, mailboxes, microsoftMailboxes]) => readsMicrosoft({ enquiries, mailboxes, microsoftMailboxes }))).toEqual([false, false, false, true])
  })

  it('names every switch, and only those', () => {
    const expected: Record<keyof FilesAndMessagesSwitches, boolean> = { clientFolders: false, enquiries: false, mailboxes: false, groupReminders: false, onboarding: false, letters: false, microsoftMailboxes: false }
    expect(FILES_AND_MESSAGES).toEqual(expected)
  })

  it('cannot be changed while the app runs', () => {
    expect(Object.isFrozen(FILES_AND_MESSAGES)).toBe(true)
    expect(() => {
      ;(FILES_AND_MESSAGES as { clientFolders: boolean }).clientFolders = true
    }).toThrow(TypeError)
    expect(FILES_AND_MESSAGES.clientFolders).toBe(false)
  })
})

describe('the argument that tells the page which switches are on', () => {
  const OFF: FilesAndMessagesSwitches = { clientFolders: false, enquiries: false, mailboxes: false, groupReminders: false, onboarding: false, letters: false, microsoftMailboxes: false }
  const ON: FilesAndMessagesSwitches = { ...OFF, clientFolders: true }
  const ENQUIRIES: FilesAndMessagesSwitches = { ...OFF, enquiries: true }
  const ALL: FilesAndMessagesSwitches = { clientFolders: true, enquiries: true, mailboxes: true, groupReminders: true, onboarding: true, letters: true, microsoftMailboxes: true }
  /** What a page's process is started with, before the app's own argument. */
  const CHROMIUM = ['/opt/AETERNA CRM/aeterna-crm', '--type=renderer', '--enable-sandbox', '--lang=en-GB']

  it('names every switch once, and nothing else', () => {
    expect([...SWITCH_NAMES].sort()).toEqual(Object.keys(FILES_AND_MESSAGES).sort())
    expect(new Set(SWITCH_NAMES).size).toBe(SWITCH_NAMES.length)
  })

  it('holds the names that are on, and nothing after the = when none is', () => {
    expect(switchesArgument(ON)).toBe('--aeterna-switches=clientFolders')
    expect(switchesArgument(OFF)).toBe('--aeterna-switches=')
    expect(switchesArgument(ENQUIRIES)).toBe('--aeterna-switches=enquiries')
    expect(switchesArgument(ALL)).toBe('--aeterna-switches=clientFolders,enquiries,mailboxes,groupReminders,onboarding,letters,microsoftMailboxes')
    expect(switchesArgument(FILES_AND_MESSAGES)).toBe(SWITCHES_ARGUMENT)
  })

  it('is read back as the switches it was written from', () => {
    for (const switches of [ON, OFF, ENQUIRIES, ALL]) {
      expect(switchesFromArguments([...CHROMIUM, switchesArgument(switches)])).toEqual(switches)
    }
  })

  it('reads every switch off when the argument is not there', () => {
    expect(switchesFromArguments(CHROMIUM)).toEqual(OFF)
    expect(switchesFromArguments([])).toEqual(OFF)
  })

  it('goes by the last such argument, which is the one the app adds', () => {
    expect(switchesFromArguments([...CHROMIUM, '--aeterna-switches=clientFolders', '--aeterna-switches='])).toEqual(OFF)
    expect(switchesFromArguments([...CHROMIUM, '--aeterna-switches=', '--aeterna-switches=clientFolders'])).toEqual(ON)
  })

  it('ignores a name it does not know, a different case, and anything that only looks like the argument', () => {
    expect(switchesFromArguments(['--aeterna-switches=everything,clientfolders,CLIENTFOLDERS'])).toEqual(OFF)
    expect(switchesFromArguments(['--aeterna-switches=nothing, clientFolders ,'])).toEqual(ON)
    expect(switchesFromArguments(['--aeterna-switches', 'clientFolders', '-aeterna-switches=clientFolders', 'x--aeterna-switches=clientFolders'])).toEqual(OFF)
    expect(switchesFromArguments(['--aeterna-switches=__proto__,constructor,toString'])).toEqual(OFF)
  })

  it('gives switches that cannot be changed', () => {
    const read = switchesFromArguments(['--aeterna-switches=clientFolders'])
    expect(Object.isFrozen(read)).toBe(true)
    expect(Object.keys(read)).toEqual([...SWITCH_NAMES])
  })

  it('names the source-only overrides the main process and a registry under Node both read, one for each switch', () => {
    expect(CLIENT_FOLDERS_OVERRIDE).toBe('AETERNA_CLIENT_FOLDERS')
    expect(ENQUIRIES_OVERRIDE).toBe('AETERNA_ENQUIRIES')
    expect(MAILBOXES_OVERRIDE).toBe('AETERNA_MAILBOXES')
    expect(SWITCH_OVERRIDES).toEqual({
      clientFolders: 'AETERNA_CLIENT_FOLDERS', enquiries: 'AETERNA_ENQUIRIES', mailboxes: 'AETERNA_MAILBOXES', groupReminders: 'AETERNA_GROUP_REMINDERS', onboarding: 'AETERNA_ONBOARDING',
      letters: 'AETERNA_LETTERS', microsoftMailboxes: 'AETERNA_MICROSOFT_MAILBOXES'
    })
  })
})
