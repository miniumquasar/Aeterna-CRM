/**
 * P9.71: the right-click menu on a Mac, with local entries only (OD-142, M-144 and M-174;
 * OD-137 (a)). contextMenuTemplate is plain data, checked for each kind of right-click;
 * installContextMenu is driven with a stand-in page (an EventEmitter) and with Electron's Menu
 * and BrowserWindow mocked, so the popup's options can be read. Off a Mac nothing is listened to,
 * so Windows keeps having no right-click menu.
 */
import { EventEmitter } from 'node:events'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import type { MenuItemConstructorOptions } from 'electron'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { contextMenuTemplate, installContextMenu, MAX_SUGGESTIONS, type ContextMenuInput, type ContextMenuPage, type SpellingActions } from '@main/app/context-menu'

const electron = vi.hoisted(() => ({
  window: { id: 'main window' },
  built: [] as MenuItemConstructorOptions[][],
  popups: [] as unknown[],
  fromWebContents: [] as unknown[]
}))

vi.mock('electron', () => ({
  BrowserWindow: { fromWebContents: (wc: unknown) => (electron.fromWebContents.push(wc), electron.window) },
  Menu: {
    buildFromTemplate: (template: MenuItemConstructorOptions[]) => {
      electron.built.push(template)
      return { popup: (options: unknown) => electron.popups.push(options) }
    }
  }
}))

afterEach(() => {
  electron.built.length = 0
  electron.popups.length = 0
  electron.fromWebContents.length = 0
})

const ALL_ON = { canCut: true, canCopy: true, canPaste: true, canSelectAll: true }

/** A right-click as Electron describes it, with the fields the menu reads. */
function click(o: Partial<ContextMenuInput> = {}): ContextMenuInput {
  return { isEditable: false, selectionText: '', misspelledWord: '', dictionarySuggestions: [], editFlags: ALL_ON, ...o }
}

/** Spelling actions that only record what they were asked to do. */
function spelling(): SpellingActions & { done: string[] } {
  const done: string[] = []
  return { done, replace: (w) => void done.push(`replace ${w}`), learn: (w) => void done.push(`learn ${w}`) }
}

/** Each item as its role, its label, or 'separator'. */
const shape = (items: MenuItemConstructorOptions[]): string[] => items.map((i) => (i.type === 'separator' ? 'separator' : (i.role ?? i.label ?? '?')))

/** Roles that would hand client text to something outside the app (OD-137 (a)). */
const OUTSIDE = ['lookUp', 'services', 'shareMenu', 'startSpeaking', 'stopSpeaking']

describe('the right-click menu’s items (contextMenuTemplate)', () => {
  it('in a text box gives Cut, Copy, Paste and Select All, each enabled as the page says', () => {
    const items = contextMenuTemplate(click({ isEditable: true, editFlags: { canCut: false, canCopy: false, canPaste: true, canSelectAll: true } }), spelling())
    expect(shape(items)).toEqual(['cut', 'copy', 'paste', 'separator', 'selectAll'])
    expect(items.map((i) => i.enabled)).toEqual([false, false, true, undefined, true])
  })

  it('over a misspelt word gives at most five suggestions and Learn Spelling first, and each does what it says', () => {
    const done = spelling()
    const items = contextMenuTemplate(
      click({ isEditable: true, misspelledWord: 'recieve', dictionarySuggestions: ['receive', 'relieve', 'reprieve', 'recife', 'recipe', 'recite', 'receiver'] }),
      done
    )
    expect(MAX_SUGGESTIONS).toBe(5)
    expect(shape(items)).toEqual(['receive', 'relieve', 'reprieve', 'recife', 'recipe', 'Learn Spelling', 'separator', 'cut', 'copy', 'paste', 'separator', 'selectAll'])
    ;(items[1].click as unknown as () => void)()
    ;(items[5].click as unknown as () => void)()
    expect(done.done).toEqual(['replace relieve', 'learn recieve'])
  })

  it('over a misspelt word with no suggestion still offers Learn Spelling', () => {
    expect(shape(contextMenuTemplate(click({ isEditable: true, misspelledWord: 'Aeterna' }), spelling()))).toEqual(['Learn Spelling', 'separator', 'cut', 'copy', 'paste', 'separator', 'selectAll'])
  })

  it('over selected text that can’t be edited gives Copy alone', () => {
    const items = contextMenuTemplate(click({ selectionText: 'Acme Ltd', misspelledWord: 'Acme', dictionarySuggestions: ['Acne'] }), spelling())
    expect(shape(items)).toEqual(['copy'])
    expect(items[0].enabled).toBe(true)
  })

  it('gives nothing at all outside a text box with nothing selected', () => {
    expect(contextMenuTemplate(click(), spelling())).toEqual([])
  })

  it('never has an item that hands text outside the app: no Look Up, Services, Share or Speech', () => {
    const cases = [
      click({ isEditable: true }),
      click({ isEditable: true, misspelledWord: 'teh', dictionarySuggestions: ['the', 'ten', 'tea', 'tech', 'tel', 'Ted'] }),
      click({ selectionText: 'a note' }),
      click()
    ]
    for (const c of cases) {
      const items = contextMenuTemplate(c, spelling())
      for (const item of items) {
        expect(OUTSIDE).not.toContain(item.role)
        expect(item.submenu).toBeUndefined()
      }
      expect(shape(items).every((s) => ['cut', 'copy', 'paste', 'selectAll', 'separator', 'Learn Spelling'].includes(s) || (c.dictionarySuggestions.includes(s) && !!c.misspelledWord))).toBe(true)
    }
  })
})

/** A page as installContextMenu sees it: its events (what it listens to is read back with eventNames), and the two spelling calls it can be asked for. */
class FakePage extends EventEmitter implements ContextMenuPage {
  readonly calls: string[] = []
  readonly session = { addWordToSpellCheckerDictionary: (word: string): boolean => (this.calls.push(`learn ${word}`), true) }
  replaceMisspelling(text: string): void {
    this.calls.push(`replace ${text}`)
  }
}

describe('showing the right-click menu (installContextMenu)', () => {
  it('on a Mac pops the menu up over the main window, given the window alone and never a frame', () => {
    const page = new FakePage()
    installContextMenu(page, 'darwin')
    expect(page.eventNames()).toEqual(['context-menu'])
    expect(page.listenerCount('context-menu')).toBe(1)
    page.emit('context-menu', {}, { ...click({ isEditable: true }), frame: { name: 'the page’s frame' } })
    expect(electron.fromWebContents).toEqual([page])
    expect(electron.popups).toEqual([{ window: electron.window }])
    expect(Object.keys(electron.popups[0] as object)).toEqual(['window'])
    expect(shape(electron.built[0])).toEqual(['cut', 'copy', 'paste', 'separator', 'selectAll'])
  })

  it('on a Mac shows no menu where there is nothing to offer', () => {
    const page = new FakePage()
    installContextMenu(page, 'darwin')
    page.emit('context-menu', {}, click())
    expect(electron.built).toEqual([])
    expect(electron.popups).toEqual([])
  })

  it('on a Mac replaces a misspelt word on the page, and learns a word into the page’s dictionary', () => {
    const page = new FakePage()
    const shown: MenuItemConstructorOptions[][] = []
    installContextMenu(page, 'darwin', (template) => shown.push(template))
    page.emit('context-menu', {}, click({ isEditable: true, misspelledWord: 'adress', dictionarySuggestions: ['address'] }))
    ;(shown[0][0].click as unknown as () => void)()
    ;(shown[0][1].click as unknown as () => void)()
    expect(page.calls).toEqual(['replace address', 'learn adress'])
  })

  it.each(['win32', 'linux'] as const)('on %s registers no listener, so a right-click shows nothing, as before', (platform) => {
    const page = new FakePage()
    const show = vi.fn()
    installContextMenu(page, platform, show)
    expect(page.eventNames()).toEqual([])
    page.emit('context-menu', {}, click({ isEditable: true }))
    expect(show).not.toHaveBeenCalled()
    expect(electron.popups).toEqual([])
  })
})

describe('the main window installs it (window.ts)', () => {
  const source = readFileSync(resolve('src/main/app/window.ts'), 'utf8')

  it('once, in createMainWindow, straight after followFullScreen(win), on the window’s own page', () => {
    expect(source.match(/installContextMenu\(/g)).toHaveLength(1)
    expect(source).toMatch(/followFullScreen\(win\)\n {2}installContextMenu\(win\.webContents\)\n/)
    expect(source).toContain("import { installContextMenu } from './context-menu'")
  })
})
