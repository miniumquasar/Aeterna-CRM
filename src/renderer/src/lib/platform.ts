/**
 * Which operating system the app runs on, as the renderer needs it: the Mac's
 * shortcut key (⌘) and its name (macOS), where a label or a key differs
 * (block 9G, OD-132).
 *
 * main.tsx writes the platform to <html data-platform="…"> ('darwin', 'win32'
 * or 'linux') before it draws anything, and each function here reads it from
 * there when it is called. So this file imports nothing, not even lib/api,
 * and a hook, a container or an event handler can use it.
 *
 * Never call one of these at module scope (a constant at the top of a file,
 * an entry of a module-level table): every import runs before main.tsx sets
 * data-platform, so the answer would be "not a Mac" on a Mac. Call them in a
 * component's or a hook's body, or in a handler.
 *
 * Everything that is not darwin gets the answer the app gave before the Mac
 * build: 'Ctrl', 'Control+K', 'Windows'.
 */

/** True on a Mac: <html data-platform="darwin">. */
export function isMac(root: HTMLElement = document.documentElement): boolean {
  return root.dataset.platform === 'darwin'
}

/** The operating system's name in a sentence: 'macOS' on a Mac, 'Windows' everywhere else. */
export function osName(): 'macOS' | 'Windows' {
  return isMac() ? 'macOS' : 'Windows'
}

/** A shortcut's keys for <Kbd keys={…} />: ['⌘', 'K'] on a Mac, ['Ctrl', 'K'] everywhere else. */
export function shortcutKeys(key: string): readonly string[] {
  return isMac() ? ['⌘', key] : ['Ctrl', key]
}

/** A shortcut in a sentence: '⌘K' on a Mac, 'Ctrl+K' everywhere else. */
export function shortcutText(key: string): string {
  return isMac() ? `⌘${key}` : `Ctrl+${key}`
}

/** A shortcut for aria-keyshortcuts: 'Meta+K' on a Mac, 'Control+K' everywhere else. */
export function ariaShortcut(key: string): string {
  return isMac() ? `Meta+${key}` : `Control+${key}`
}
