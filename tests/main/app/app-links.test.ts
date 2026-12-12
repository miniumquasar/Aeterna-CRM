/**
 * Links that open a client or a deadline on a Mac (P9.72e; OD-142, M-109).
 */
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { APP_LINK_SCHEME, parseAppLink } from '../../../src/main/app/app-links'
import { createMemoryLogger } from '../../../src/main/app/logger'
import { EVENTS, isEventName } from '@shared/ipc/events'

const ROOT = resolve(__dirname, '../../..')
const read = (f: string): string => readFileSync(join(ROOT, f), 'utf8')

describe('parseAppLink (P9.72e)', () => {
  it('follows a client link and a deadline link, with record numbers of one to nine digits', () => {
    const logger = createMemoryLogger()
    expect(parseAppLink('aeterna-crm://client/12', logger)).toEqual({ kind: 'client', id: 12 })
    expect(parseAppLink('aeterna-crm://deadline/34', logger)).toEqual({ kind: 'deadline', id: 34 })
    expect(parseAppLink('aeterna-crm://client/1', logger)).toEqual({ kind: 'client', id: 1 })
    expect(parseAppLink('aeterna-crm://deadline/999999999', logger)).toEqual({ kind: 'deadline', id: 999999999 })
    expect(logger.lines).toEqual([])
  })

  it('refuses anything else, and logs each refusal by its length alone', () => {
    const refused = [
      'aeterna-crm://client/12?x=1',
      'aeterna-crm://client/12#top',
      'aeterna-crm://user@client/12',
      'aeterna-crm://user:pw@client/12',
      'aeterna-crm://client:80/12',
      'aeterna-crm://client/12/',
      'aeterna-crm://client/12/notes',
      'aeterna-crm://client/',
      'aeterna-crm://client/0',
      'aeterna-crm://client/012',
      'aeterna-crm://client/-1',
      'aeterna-crm://client/1.5',
      'aeterna-crm://client/1e3',
      'aeterna-crm://client/1234567890',
      'aeterna-crm://client/ 12',
      'aeterna-crm://client/12 ',
      ' aeterna-crm://client/12',
      'aeterna-crm://client/12\n',
      'aeterna-crm://Client/12',
      'aeterna-crm://clients/12',
      'aeterna-crm://task/12',
      'aeterna-crm://settings/backups',
      'aeterna-crm:client/12',
      'aeterna-crm:///client/12',
      'aeterna://app/client/12',
      'https://client/12',
      'file:///client/12',
      'aeterna-crm://client/%31%32',
      'aeterna-crm://client/１２',
      `aeterna-crm://client/${'1'.repeat(200)}`,
      ''
    ]
    for (const url of refused) {
      const logger = createMemoryLogger()
      expect(parseAppLink(url, logger), url).toBeNull()
      expect(logger.lines, url).toHaveLength(1)
      expect(logger.lines[0]).toContain(`An app link was refused`)
      expect(logger.lines[0]).toContain(`(${url.length} characters)`)
    }
    // What a stranger wrote never reaches the log.
    const logger = createMemoryLogger()
    parseAppLink('aeterna-crm://client/12?secret=hunter2', logger)
    expect(logger.lines.join('\n')).not.toContain('hunter2')
  })

  it('refuses what is not text', () => {
    for (const value of [undefined, null, 12, { kind: 'client', id: 12 }, ['aeterna-crm://client/12']]) {
      const logger = createMemoryLogger()
      expect(parseAppLink(value, logger)).toBeNull()
      expect(logger.lines).toHaveLength(1)
    }
  })

  it('is pure: it imports no Electron and registers nothing, so nothing runs on Windows', () => {
    const code = read('src/main/app/app-links.ts')
    expect(code).not.toMatch(/from 'electron'/)
    expect(code).not.toMatch(/setAsDefaultProtocolClient|registerSchemesAsPrivileged|protocol\./)
    expect(APP_LINK_SCHEME).toBe('aeterna-crm')
    // The link name is registered for the Mac build alone (electron-builder.yml's mac section, P9.72b).
    const yml = read('electron-builder.yml')
    expect(yml.match(/^ {8}- aeterna-crm$/gm)).toHaveLength(1)
    const win = /^win:\n([\s\S]*?)^\S/m.exec(yml)?.[1] ?? ''
    expect(win).not.toContain('aeterna-crm')
  })
})

describe("the 'app.openRequested' event (P9.72e)", () => {
  it('is declared once', () => {
    expect(isEventName('app.openRequested')).toBe(true)
    expect(EVENTS.filter((name) => name === 'app.openRequested')).toHaveLength(1)
  })
})
