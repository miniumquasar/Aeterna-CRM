/**
 * The right-click menu, on a Mac only (P9.71; OD-142, the catalogue's M-144
 * and M-174).
 *
 * Electron shows no menu of its own when the page is right-clicked, so until
 * now the app had none on any platform. A Mac user expects one in a text box,
 * so the Mac gets one with local entries only: the spelling checker's
 * suggestions (at most five) and Learn Spelling, then Cut, Copy, Paste and
 * Select All, each enabled as the page says it may be (params.editFlags).
 * Text that can't be edited gets Copy alone, and a right-click on nothing
 * selected outside a text box shows no menu at all.
 *
 * Nothing in it hands client text to anything outside the app (OD-137 (a)):
 * there is no Look Up, Services, Share or Speech item, and Menu.popup is
 * given the window only, never the page's frame, which macOS needs before it
 * adds Writing Tools to a menu. A force click may still open Look Up from
 * macOS itself; stopping that would need native code (OD-135), so P9.69
 * records what it does.
 *
 * Windows and Linux are left exactly as they were: installContextMenu adds
 * no listener there, so a right-click shows nothing, as before.
 */
import { BrowserWindow, Menu, type MenuItemConstructorOptions } from 'electron'

/** At most this many of the spelling checker's suggestions are offered. */
export const MAX_SUGGESTIONS = 5

/** What contextMenuTemplate reads of Electron's context-menu params. */
export interface ContextMenuInput {
  isEditable: boolean
  selectionText: string
  misspelledWord: string
  dictionarySuggestions: string[]
  editFlags: { canCut: boolean; canCopy: boolean; canPaste: boolean; canSelectAll: boolean }
}

/** The two spelling actions the menu offers, done on the page the menu was opened on. */
export interface SpellingActions {
  /** Puts `word` in place of the misspelt word under the pointer. */
  replace: (word: string) => void
  /** Adds `word` to the spelling dictionary, so it is no longer marked. */
  learn: (word: string) => void
}

/**
 * The right-click menu for what was clicked, as plain data: the spelling
 * suggestions and Learn Spelling over a misspelt word in a text box, then
 * Cut, Copy, Paste and Select All in a text box; Copy alone over selected
 * text that can't be edited; and nothing (an empty list, so no menu) for
 * anything else. Each item is a role the app's own menu already uses, or a
 * spelling action; none reaches outside the app.
 */
export function contextMenuTemplate(p: ContextMenuInput, spelling: SpellingActions): MenuItemConstructorOptions[] {
  if (!p.isEditable) return p.selectionText ? [{ role: 'copy', enabled: p.editFlags.canCopy }] : []
  const items: MenuItemConstructorOptions[] = []
  if (p.misspelledWord) {
    const word = p.misspelledWord
    for (const suggestion of p.dictionarySuggestions.slice(0, MAX_SUGGESTIONS)) items.push({ label: suggestion, click: () => spelling.replace(suggestion) })
    items.push({ label: 'Learn Spelling', click: () => spelling.learn(word) }, { type: 'separator' })
  }
  items.push(
    { role: 'cut', enabled: p.editFlags.canCut },
    { role: 'copy', enabled: p.editFlags.canCopy },
    { role: 'paste', enabled: p.editFlags.canPaste },
    { type: 'separator' },
    { role: 'selectAll', enabled: p.editFlags.canSelectAll }
  )
  return items
}

/** What installContextMenu needs of the page: a webContents, or a test's stand-in. */
export interface ContextMenuPage {
  on(event: 'context-menu', listener: (event: unknown, params: ContextMenuInput) => void): unknown
  replaceMisspelling(text: string): void
  session: { addWordToSpellCheckerDictionary(word: string): boolean }
}

/** Shows a menu built from `template` over the window, given the window alone (never a frame: OD-137 (a)). */
export type ShowContextMenu = (template: MenuItemConstructorOptions[], page: ContextMenuPage) => void

function showOverWindow(template: MenuItemConstructorOptions[], page: ContextMenuPage): void {
  const window = BrowserWindow.fromWebContents(page as Electron.WebContents)
  Menu.buildFromTemplate(template).popup(window ? { window } : {})
}

/**
 * On a Mac, shows the right-click menu over the page each time it is
 * right-clicked (and nothing when the menu would be empty). Off a Mac it adds
 * no listener, so Windows keeps having no right-click menu.
 */
export function installContextMenu(page: ContextMenuPage, platform: string = process.platform, show: ShowContextMenu = showOverWindow): void {
  if (platform !== 'darwin') return
  page.on('context-menu', (_event, params) => {
    const template = contextMenuTemplate(params, {
      replace: (word) => page.replaceMisspelling(word),
      learn: (word) => void page.session.addWordToSpellCheckerDictionary(word)
    })
    if (template.length) show(template, page)
  })
}
