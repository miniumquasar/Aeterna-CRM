/**
 * The files chosen for a message being added (block 11C; src/main/messages/
 * chosen.ts): a screen has a name and a token, and only the token leads back
 * to where the file lies, for a while and until the message is saved.
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { CHOOSE_AGAIN, chosenFiles } from '@main/messages/chosen'
import { TOO_MANY } from '@main/messages/messages'

const NOW = Date.UTC(2026, 11, 30, 10)
const HOUR = 60 * 60_000
let dir = ''
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'aeterna-chosen-'))
  writeFileSync(join(dir, 'Letter.pdf'), 'made up')
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

it('gives a screen the name and the size, and never where the file lies', () => {
  const chosen = chosenFiles()
  const file = chosen.remember(join(dir, 'Letter.pdf'), NOW)
  expect(file).toEqual({ token: expect.stringMatching(/^[0-9a-f-]{36}$/), name: 'Letter.pdf', sizeBytes: 7 })
  expect(JSON.stringify(file)).not.toContain(dir)
  expect(chosen.remember(join(dir, 'gone.pdf'), NOW)).toMatchObject({ name: 'gone.pdf', sizeBytes: 0 })
})

it('finds them again by their tokens, in the order asked, until the message is saved', () => {
  const chosen = chosenFiles()
  const [a, b] = ['Letter.pdf', 'Card.jpg'].map((name) => chosen.remember(join(dir, name), NOW).token)
  expect(chosen.pathsOf([b, a], NOW)).toEqual([join(dir, 'Card.jpg'), join(dir, 'Letter.pdf')])
  chosen.forget([a])
  expect(() => chosen.pathsOf([a], NOW)).toThrow(CHOOSE_AGAIN)
  expect(chosen.pathsOf([b], NOW)).toHaveLength(1)
  for (const none of [undefined, null, []]) expect(chosen.pathsOf(none, NOW)).toEqual([])
})

it('forgets one after four hours, and takes nothing that isn’t a token', () => {
  const chosen = chosenFiles()
  const { token } = chosen.remember(join(dir, 'Letter.pdf'), NOW)
  expect(chosen.pathsOf([token], NOW + 4 * HOUR)).toHaveLength(1)
  expect(() => chosen.pathsOf([token], NOW + 4 * HOUR + 1)).toThrow(expect.objectContaining({ code: 'conflict', field: 'files' }))
  for (const wrong of ['Letter.pdf', [join(dir, 'Letter.pdf')], [7], [null]]) expect(() => chosen.pathsOf(wrong, NOW)).toThrow(CHOOSE_AGAIN)
  expect(() => chosen.pathsOf(Array.from({ length: 51 }, () => token), NOW)).toThrow(TOO_MANY)
})
