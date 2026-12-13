// @vitest-environment jsdom
/**
 * P9.72fa: on a Mac a link aeterna-crm://client/<n> or aeterna-crm://deadline/<n> opens its screen after
 * sign-in. The main process sends 'app.openRequested' (P9.72f); the shell, mounted only while someone is
 * signed in, opens the route it names. Signed out nothing listens, so the event is dropped. Off a Mac the
 * shell subscribes to nothing new and navigates nowhere.
 *
 * P9.72p: while a dialog is open the request is dropped, as the menu's 'menu.goTo' is (P9.71o), so the
 * screen never changes under a form being filled in.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, renderHook } from '@testing-library/react'
import type { AeternaBridge } from '@shared/ipc/bridge'
import type * as DialogModule from '@renderer/lib/design/dialog'

type Listener = (payload: unknown) => void

/** Whether a dialog is open, as the shell's dialogOpen() answers it in these tests. */
const dialog = vi.hoisted(() => ({ open: false }))

/** A stand-in bridge on the given platform, recording what is subscribed to. */
function bridge(platform: 'darwin' | 'win32' | 'linux') {
  const listeners = new Map<string, Listener[]>()
  const on = vi.fn((event: string, listener: Listener) => {
    listeners.set(event, [...(listeners.get(event) ?? []), listener])
    return () => listeners.set(event, (listeners.get(event) ?? []).filter((l) => l !== listener))
  })
  const fake = {
    invoke: vi.fn(async () => ({ ok: false, error: { code: 'NOT_FOUND', message: 'not in this test' } })),
    on,
    info: { platform, versions: { app: '0.0.0-test', electron: '0' } }
  } as unknown as AeternaBridge
  const send = (event: string, payload: unknown): void => {
    for (const l of listeners.get(event) ?? []) l(payload)
  }
  const count = (event: string): number => (listeners.get(event) ?? []).length
  return { fake, on, send, count }
}

/** Loads the shell's modules afresh with `platform`'s bridge in place, as the app does at start-up. */
async function load(platform: 'darwin' | 'win32' | 'linux') {
  vi.resetModules()
  vi.doMock('@renderer/lib/design/dialog', async (real) => ({
    ...(await real<typeof DialogModule>()),
    dialogOpen: () => dialog.open
  }))
  const b = bridge(platform)
  ;(window as unknown as { aeterna?: AeternaBridge }).aeterna = b.fake
  document.documentElement.dataset.platform = platform
  const shell = await import('@renderer/components/layout/useAppShell')
  const { useRouter } = await import('@renderer/stores/router')
  return { ...b, shell, useRouter }
}

const actor = { id: 7, username: 'pat', name: 'Pat Partner', role: 'partner' as const }

afterEach(() => {
  cleanup()
  delete (window as unknown as { aeterna?: AeternaBridge }).aeterna
  delete document.documentElement.dataset.platform
  window.location.hash = ''
  // The shell remembers each person's last screen; each test starts from none.
  window.localStorage.clear()
  dialog.open = false
  vi.doUnmock('@renderer/lib/design/dialog')
  vi.restoreAllMocks()
})

describe('links open the client or deadline after sign-in on a Mac (P9.72fa)', () => {
  it('opens the client’s file for a client link and the Deadlines screen with the deadline for a deadline link', async () => {
    const t = await load('darwin')
    renderHook(() => t.shell.useAppShell(actor))
    expect(t.count('app.openRequested')).toBe(1)
    act(() => t.send('app.openRequested', { route: 'clientFile', params: { clientId: 12 } }))
    expect(t.useRouter.getState().location).toEqual({ id: 'clientFile', params: { clientId: 12 } })
    act(() => t.send('app.openRequested', { route: 'deadlines', params: { deadlineId: 34 } }))
    expect(t.useRouter.getState().location).toEqual({ id: 'deadlines', params: { deadlineId: 34 } })
    act(() => t.send('app.openRequested', { route: 'settings', params: null }))
    expect(t.useRouter.getState().location).toEqual({ id: 'settings', params: {} })
  })

  it('drops a link while nobody is signed in: the shell unmounts at sign-out and stops listening', async () => {
    const t = await load('darwin')
    const hook = renderHook(() => t.shell.useAppShell(actor))
    act(() => t.send('app.openRequested', { route: 'clientFile', params: { clientId: 12 } }))
    hook.unmount()
    expect(t.count('app.openRequested')).toBe(0)
    act(() => t.send('app.openRequested', { route: 'deadlines', params: { deadlineId: 34 } }))
    expect(t.useRouter.getState().location).toEqual({ id: 'clientFile', params: { clientId: 12 } })
    // No one on record (an actor without an id) subscribes to nothing either.
    renderHook(() => t.shell.useAppShell({ ...actor, id: 0 }))
    expect(t.count('app.openRequested')).toBe(0)
  })

  it('drops a link while a dialog is open, as the Go menu does, and opens the next one once it is closed (P9.72p)', async () => {
    const t = await load('darwin')
    renderHook(() => t.shell.useAppShell(actor))
    const before = t.useRouter.getState().location
    dialog.open = true
    act(() => t.send('app.openRequested', { route: 'clientFile', params: { clientId: 12 } }))
    act(() => t.send('app.openRequested', { route: 'deadlines', params: { deadlineId: 34 } }))
    act(() => t.send('app.openRequested', { route: 'settings', params: { section: 'backups' } }))
    expect(t.useRouter.getState().location).toEqual(before)
    // The Go menu's 'menu.goTo' stands aside the same way (P9.71o).
    act(() => t.send('menu.goTo', { route: 'clients' }))
    expect(t.useRouter.getState().location).toEqual(before)
    dialog.open = false
    act(() => t.send('app.openRequested', { route: 'clientFile', params: { clientId: 12 } }))
    expect(t.useRouter.getState().location).toEqual({ id: 'clientFile', params: { clientId: 12 } })
  })

  it('on Windows and Linux subscribes to no new event and navigates nowhere', async () => {
    for (const platform of ['win32', 'linux'] as const) {
      const t = await load(platform)
      const hook = renderHook(() => t.shell.useAppShell(actor))
      const before = t.useRouter.getState().location
      expect(t.on.mock.calls.map(([event]) => event)).not.toContain('app.openRequested')
      act(() => t.send('app.openRequested', { route: 'clientFile', params: { clientId: 12 } }))
      expect(t.useRouter.getState().location).toEqual(before)
      hook.unmount()
      cleanup()
    }
  })
})
