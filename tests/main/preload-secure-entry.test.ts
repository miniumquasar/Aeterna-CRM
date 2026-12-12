// @vitest-environment jsdom
/**
 * P9.73o (M-032): on a Mac the preload turns Secure Keyboard Entry on while a
 * field marked `data-secure-entry` has the cursor, and off when the cursor
 * leaves it or the window loses focus. Anywhere else it adds no listener, so
 * Windows is exactly as it was.
 *
 * This file is type-checked without the DOM's types (tsconfig.node.json), so
 * the few page objects it touches are described here.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { INVOKE_CHANNEL } from '@shared/ipc/transport'

interface Field {
  setAttribute(name: string, value: string): void
  append(...children: Field[]): void
  focus(): void
  blur(): void
}
interface JsdomPage {
  document: { createElement(tag: string): Field; body: Field & { replaceChildren(): void } }
  window: { dispatchEvent(event: Event): boolean }
}

const page = globalThis as unknown as JsdomPage

const electron = vi.hoisted(() => ({
  invoke: vi.fn(),
  on: vi.fn(),
  expose: vi.fn()
}))

vi.mock('electron', () => ({
  contextBridge: { exposeInMainWorld: electron.expose },
  ipcRenderer: { invoke: electron.invoke, on: electron.on }
}))

const realPlatform = Object.getOwnPropertyDescriptor(process, 'platform')!

/** Listeners a load added to the document or the window, taken off again so each test starts with today's page. */
type Listener = Parameters<EventTarget['addEventListener']>[1]
const added: Array<[EventTarget, string, Listener]> = []
const realAdd = EventTarget.prototype.addEventListener

async function loadPreload(platform: NodeJS.Platform): Promise<void> {
  Object.defineProperty(process, 'platform', { value: platform, configurable: true })
  vi.resetModules()
  await import('../../src/preload/index')
}

/** The secure-typing calls the preload made, in order. */
function secureCalls(): boolean[] {
  return electron.invoke.mock.calls
    .filter(([transport, channel]) => transport === INVOKE_CHANNEL && channel === 'system.secureEntry')
    .map(([, , req]) => (req as { on: boolean }).on)
}

function field(secure: boolean): Field {
  const input = page.document.createElement('input')
  if (secure) input.setAttribute('data-secure-entry', '')
  page.document.body.append(input)
  return input
}

function windowBlur(): void {
  page.window.dispatchEvent(new Event('blur'))
}

describe('secure typing in marked fields (P9.73o)', () => {
  beforeEach(() => {
    vi.stubGlobal('__APP_VERSION__', '0.0.0-test')
    electron.invoke.mockReset().mockResolvedValue({ ok: true, data: { on: true } })
    electron.on.mockReset()
    electron.expose.mockReset()
    page.document.body.replaceChildren()
    vi.spyOn(EventTarget.prototype, 'addEventListener').mockImplementation(function (this: EventTarget, type, listener, options) {
      if (listener && ((this as unknown) === page.document || (this as unknown) === page.window)) added.push([this, type, listener])
      realAdd.call(this, type, listener, options)
    })
  })

  afterEach(() => {
    for (const [target, type, listener] of added.splice(0)) target.removeEventListener(type, listener)
    Object.defineProperty(process, 'platform', realPlatform)
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('on a Mac turns it on in a marked field and off when the cursor leaves', async () => {
    await loadPreload('darwin')
    const secret = field(true)
    const plain = field(false)

    secret.focus()
    expect(secureCalls()).toEqual([true])
    plain.focus()
    expect(secureCalls()).toEqual([true, false])
    // An unmarked field asks for nothing more.
    plain.blur()
    plain.focus()
    plain.blur()
    expect(secureCalls()).toEqual([true, false])
  })

  it('on a Mac turns it off when the window loses focus', async () => {
    await loadPreload('darwin')
    field(true).focus()
    windowBlur()
    expect(secureCalls()).toEqual([true, false])
  })

  it('counts a field inside a marked wrapper', async () => {
    await loadPreload('darwin')
    const wrapper = page.document.createElement('div')
    wrapper.setAttribute('data-secure-entry', '')
    const input = page.document.createElement('input')
    wrapper.append(input)
    page.document.body.append(wrapper)
    input.focus()
    input.blur()
    expect(secureCalls()).toEqual([true, false])
  })

  it('still exposes the same bridge on a Mac', async () => {
    await loadPreload('darwin')
    expect(electron.expose).toHaveBeenCalledWith('aeterna', expect.objectContaining({ info: expect.objectContaining({ platform: 'darwin' }) }))
  })

  it('on Windows adds no listener and never asks for secure typing', async () => {
    await loadPreload('win32')
    expect(added).toEqual([])

    const secret = field(true)
    secret.focus()
    secret.blur()
    windowBlur()
    expect(secureCalls()).toEqual([])
    // The bridge itself is today's.
    expect(electron.expose).toHaveBeenCalledWith('aeterna', expect.objectContaining({ info: expect.objectContaining({ platform: 'win32' }) }))
  })
})
