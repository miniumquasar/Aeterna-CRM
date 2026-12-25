/**
 * P11.8ab: `fileLocation.get`, the files domain's first channel, through the
 * registry, as the page calls it. It says whether client folders can be used
 * on this PC: `off` while the `clientFolders` switch is off, `unset` while it
 * is on and no place has been chosen (P11.14 adds a chosen place's states).
 * It reads nothing about a client and changes nothing.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { setFilesSwitches } from '@main/files/switch'
import { ROLES } from '@shared/domain/roles'
import { createTestDb } from '../../helpers/db'
import { createTestIpc, type TestIpc } from '../../helpers/ipc'

describe('fileLocation.get', () => {
  let ipc: TestIpc

  beforeEach(() => {
    ipc = createTestIpc(createTestDb().db)
  })
  afterEach(() => setFilesSwitches(null))

  it('is refused to someone who has not signed in, with the switch on or off', async () => {
    for (const clientFolders of [false, true]) {
      setFilesSwitches({ clientFolders })
      expect(await ipc.call('fileLocation.get', undefined)).toMatchObject({ ok: false, error: { code: 'unauthenticated' } })
    }
  })

  it.each(ROLES)('answers off for a %s while the switch is off', async (role) => {
    setFilesSwitches({ clientFolders: false })
    ipc.signInAs(role)
    expect(await ipc.ok('fileLocation.get', undefined)).toEqual({ state: 'off' })
  })

  it.each(ROLES)('answers unset for a %s with the switch on and no place chosen', async (role) => {
    setFilesSwitches({ clientFolders: true })
    ipc.signInAs(role)
    expect(await ipc.ok('fileLocation.get', undefined)).toEqual({ state: 'unset' })
  })

  it('changes nothing: no audit entry and no event', async () => {
    setFilesSwitches({ clientFolders: true })
    ipc.signInAs('partner')
    const entries = ipc.auditCount()
    await ipc.ok('fileLocation.get', undefined)
    await ipc.ok('fileLocation.get', undefined)
    expect(ipc.auditCount()).toBe(entries)
    expect(ipc.events).toEqual([])
  })
})
