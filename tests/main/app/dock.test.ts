/**
 * P9.63c: on a Mac, a click on the Dock icon brings the main window back;
 * off a Mac nothing is listened for. A fake app (an EventEmitter) stands in
 * for Electron's.
 *
 * P9.71e: on a Mac the Dock icon's menu opens Home, Clients, Deadlines and
 * Calendar, each bringing the window back and sending 'menu.goTo'; off a Mac
 * the app's `dock` is never read (the stand-in throws if it is).
 */
import { EventEmitter } from 'node:events'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import type { Menu, MenuItemConstructorOptions } from 'electron'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'
import { DOCK_SCREENS, dockMenuTemplate, goToFromDock, installDockMenu, reopenFromDock, type DockMenuApp, type DockRoute, type DockWindow } from '@main/app/dock'
import { createMemoryLogger, log, setAppLogger } from '@main/app/logger'

function fakeWindow(o: { destroyed?: boolean; minimised?: boolean; loading?: boolean } = {}): DockWindow & { calls: string[] } {
  const calls: string[] = []
  return {
    calls,
    isDestroyed: () => o.destroyed ?? false,
    isMinimized: () => o.minimised ?? false,
    restore: () => void calls.push('restore'),
    show: () => void calls.push('show'),
    focus: () => void calls.push('focus'),
    webContents: { isLoading: () => o.loading ?? false }
  }
}

describe('the Dock icon (P9.63c)', () => {
  it('on a Mac does nothing with no window, a destroyed one, or one still loading', () => {
    const app = new EventEmitter()
    let current: (DockWindow & { calls: string[] }) | null = null
    reopenFromDock(app, () => current, 'darwin')
    expect(app.listenerCount('activate')).toBe(1)
    app.emit('activate')
    const destroyed = fakeWindow({ destroyed: true, minimised: true })
    current = destroyed
    app.emit('activate')
    expect(destroyed.calls).toEqual([])
    const loading = fakeWindow({ loading: true, minimised: true })
    current = loading
    app.emit('activate')
    expect(loading.calls).toEqual([])
  })

  it('on a Mac restores a minimised window, then shows and focuses it', () => {
    const app = new EventEmitter()
    const minimised = fakeWindow({ minimised: true })
    reopenFromDock(app, () => minimised, 'darwin')
    app.emit('activate')
    expect(minimised.calls).toEqual(['restore', 'show', 'focus'])
    const shown = fakeWindow()
    const again = new EventEmitter()
    reopenFromDock(again, () => shown, 'darwin')
    again.emit('activate')
    expect(shown.calls).toEqual(['show', 'focus'])
  })

  it('adds no listener on Windows or Linux', () => {
    for (const platform of ['win32', 'linux'] as const) {
      const app = new EventEmitter()
      const win = fakeWindow({ minimised: true })
      reopenFromDock(app, () => win, platform)
      expect(app.listenerCount('activate')).toBe(0)
      app.emit('activate')
      expect(win.calls).toEqual([])
    }
  })
})

/** An app whose Dock records the menu it is given, ready at once. */
function macApp(): DockMenuApp & { menus: MenuItemConstructorOptions[][] } {
  const menus: MenuItemConstructorOptions[][] = []
  return { menus, whenReady: () => Promise.resolve(), dock: { setMenu: (menu: Menu) => void menus.push(menu as unknown as MenuItemConstructorOptions[]) } }
}

/** Builds no real menu: the template itself stands in for it. */
const asMenu = (template: MenuItemConstructorOptions[]): Menu => template as unknown as Menu

describe('the Dock icon’s menu (P9.71e)', () => {
  it('lists Home, Clients, Deadlines and Calendar, each asking for its own screen', () => {
    const asked: DockRoute[] = []
    const menu = dockMenuTemplate((route) => asked.push(route))
    expect(menu.map((i) => i.label)).toEqual(['Home', 'Clients', 'Deadlines', 'Calendar'])
    expect(DOCK_SCREENS.map((s) => s.route)).toEqual(['home', 'clients', 'deadlines', 'calendar'])
    for (const item of menu) (item.click as unknown as () => void)()
    expect(asked).toEqual(['home', 'clients', 'deadlines', 'calendar'])
    // Plain items: no role, so nothing in it hands anything to another program.
    expect(menu.every((i) => i.role === undefined && i.submenu === undefined)).toBe(true)
  })

  it('on a Mac sets the menu on the Dock once the app is ready', async () => {
    const app = macApp()
    const asked: DockRoute[] = []
    installDockMenu(app, (route) => asked.push(route), 'darwin', asMenu)
    expect(app.menus).toEqual([])
    await Promise.resolve()
    expect(app.menus).toHaveLength(1)
    expect(app.menus[0].map((i) => i.label)).toEqual(['Home', 'Clients', 'Deadlines', 'Calendar'])
    ;(app.menus[0][2].click as unknown as () => void)()
    expect(asked).toEqual(['deadlines'])
  })

  it('on a Mac logs a menu the Dock refuses, and carries on', async () => {
    const before = log()
    const memory = createMemoryLogger()
    setAppLogger(memory)
    try {
      const app: DockMenuApp = {
        whenReady: () => Promise.resolve(),
        dock: {
          setMenu: () => {
            throw new Error('no Dock')
          }
        }
      }
      installDockMenu(app, () => undefined, 'darwin', asMenu)
      await new Promise((done) => setTimeout(done, 0))
      expect(memory.lines).toHaveLength(1)
      expect(memory.lines[0]).toMatch(/ WARN The Dock icon’s menu couldn’t be set\. Error: no Dock/)
    } finally {
      setAppLogger(before)
    }
  })

  it.each(['win32', 'linux'] as const)('on %s never reads the app’s dock, nor waits for the app', async (platform) => {
    const app = {
      get dock(): never {
        throw new Error('app.dock was read')
      },
      whenReady: (): never => {
        throw new Error('whenReady was called')
      }
    }
    expect(() => installDockMenu(app, () => undefined, platform, asMenu)).not.toThrow()
    await Promise.resolve()
  })

  it('brings the main window back, then sends the screen; with no window, or one still loading, sends nothing', () => {
    const sent: DockRoute[] = []
    let current: (DockWindow & { calls: string[] }) | null = null
    const goTo = goToFromDock(() => current, (route) => sent.push(route))
    goTo('home')
    current = fakeWindow({ loading: true })
    goTo('home')
    current = fakeWindow({ destroyed: true })
    goTo('home')
    expect(sent).toEqual([])
    const minimised = fakeWindow({ minimised: true })
    current = minimised
    goTo('clients')
    expect(minimised.calls).toEqual(['restore', 'show', 'focus'])
    expect(sent).toEqual(['clients'])
  })
})

describe('the Dock wiring in start-up step 1 (P9.63d)', () => {
  /** The body of `runner.run(1, …)` in the main process's start-up. */
  function stepOne(): ts.Block {
    const file = resolve('src/main/index.ts')
    const source = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TS)
    let body: ts.Block | undefined
    const visit = (node: ts.Node): void => {
      if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === 'run' && node.arguments.length >= 3) {
        const [n, , step] = node.arguments
        if (ts.isNumericLiteral(n) && n.text === '1' && (ts.isArrowFunction(step) || ts.isFunctionExpression(step)) && ts.isBlock(step.body)) body = step.body
      }
      ts.forEachChild(node, visit)
    }
    visit(source)
    if (!body) throw new Error('Start-up step 1 was not found in src/main/index.ts.')
    return body
  }

  /** Each call in the step, as its callee and its arguments' text, in the order the calls start. */
  function callsIn(body: ts.Block): { callee: string; args: string[] }[] {
    const calls: { callee: string; args: string[] }[] = []
    const visit = (node: ts.Node): void => {
      if (ts.isCallExpression(node)) calls.push({ callee: node.expression.getText(), args: node.arguments.map((a) => (ts.isStringLiteral(a) ? a.text : a.getText())) })
      ts.forEachChild(node, visit)
    }
    visit(body)
    return calls
  }

  it('calls reopenFromDock(app, getMainWindow) after the second-instance handler', () => {
    const calls = callsIn(stepOne())
    const secondInstance = calls.findIndex((c) => c.callee === 'app.on' && c.args[0] === 'second-instance')
    const dock = calls.findIndex((c) => c.callee === 'reopenFromDock')
    expect(secondInstance).toBeGreaterThanOrEqual(0)
    expect(dock).toBeGreaterThan(secondInstance)
    expect(calls[dock].args).toEqual(['app', 'getMainWindow'])
    expect(calls.filter((c) => c.callee === 'reopenFromDock')).toHaveLength(1)
  })

  it('calls installDockMenu once, beside reopenFromDock, with the window brought back and menu.goTo sent (P9.71e)', () => {
    const calls = callsIn(stepOne())
    const dock = calls.findIndex((c) => c.callee === 'reopenFromDock')
    const menu = calls.findIndex((c) => c.callee === 'installDockMenu')
    expect(menu).toBe(dock + 1)
    expect(calls.filter((c) => c.callee === 'installDockMenu')).toHaveLength(1)
    expect(calls[menu].args).toEqual(['app', "goToFromDock(getMainWindow, (route) => emit('menu.goTo', { route }))"])
  })
})
