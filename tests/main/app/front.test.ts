/**
 * P9.71g (OD-142, the catalogue's M-089): on a Mac a second launch brings the main window to the front with
 * app.focus({ steal: true }) before the window is shown and focused; off a Mac a minimised window is restored and
 * focused only, exactly as index.ts's second-instance handler did, and app.focus is never called. bringMainToFront
 * loads Electron's app and the main window lazily on a Mac and loads nothing elsewhere. The window and the app are
 * stand-ins that record each call, in one list, so the order shows.
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'
import { bringMainToFront, bringToFront, type FrontApp, type FrontParts, type FrontWindow } from '@main/app/front'

/** A window and an app that write every call into one list. */
function stand(o: { minimised?: boolean } = {}): { win: FrontWindow; app: FrontApp; calls: string[] } {
  const calls: string[] = []
  const win: FrontWindow = {
    isMinimized: () => o.minimised ?? false,
    restore: () => void calls.push('restore'),
    show: () => void calls.push('show'),
    focus: () => void calls.push('focus')
  }
  const app: FrontApp = { focus: (options) => void calls.push(`app.focus ${JSON.stringify(options)}`) }
  return { win, app, calls }
}

describe('bringing a window to the front (bringToFront)', () => {
  it('on a Mac restores a minimised window, makes the app active even with another app in front, then shows and focuses it', () => {
    const { win, app, calls } = stand({ minimised: true })
    bringToFront(win, app, 'darwin')
    expect(calls).toEqual(['restore', 'app.focus {"steal":true}', 'show', 'focus'])
  })

  it('on a Mac doesn’t restore a window that isn’t minimised', () => {
    const { win, app, calls } = stand()
    bringToFront(win, app, 'darwin')
    expect(calls).toEqual(['app.focus {"steal":true}', 'show', 'focus'])
  })

  it.each(['win32', 'linux'] as const)('on %s restores (if minimised) and focuses only, as before, and never calls app.focus', (platform) => {
    const minimised = stand({ minimised: true })
    bringToFront(minimised.win, minimised.app, platform)
    expect(minimised.calls).toEqual(['restore', 'focus'])
    const shown = stand()
    bringToFront(shown.win, shown.app, platform)
    expect(shown.calls).toEqual(['focus'])
  })
})

describe('bringing the main window to the front from anywhere (bringMainToFront)', () => {
  it('on a Mac loads the app and the main window, and brings it to the front', async () => {
    const { win, app, calls } = stand({ minimised: true })
    let loads = 0
    const load = (): Promise<FrontParts> => {
      loads += 1
      return Promise.resolve({ app, getMainWindow: () => win })
    }
    await expect(bringMainToFront('darwin', load)).resolves.toBe(true)
    expect(loads).toBe(1)
    expect(calls).toEqual(['restore', 'app.focus {"steal":true}', 'show', 'focus'])
  })

  it('on a Mac with no main window does nothing', async () => {
    const { app, calls } = stand()
    await expect(bringMainToFront('darwin', () => Promise.resolve({ app, getMainWindow: () => null }))).resolves.toBe(false)
    expect(calls).toEqual([])
  })

  it.each(['win32', 'linux'] as const)('on %s loads nothing and does nothing', async (platform) => {
    let loads = 0
    const load = (): Promise<FrontParts> => {
      loads += 1
      return Promise.reject(new Error('loaded'))
    }
    await expect(bringMainToFront(platform, load)).resolves.toBe(false)
    expect(loads).toBe(0)
  })
})

describe('front.ts and the import-cycle rule', () => {
  it('is never imported by window.ts, so its lazy import of ./window closes no cycle', () => {
    const window = readFileSync(resolve('src/main/app/window.ts'), 'utf8')
    expect(window).not.toMatch(/['"]\.\/front['"]/)
    const front = readFileSync(resolve('src/main/app/front.ts'), 'utf8')
    expect(front).toMatch(/import\('\.\/window'\)/)
    expect(front).not.toMatch(/^import .* from '\.\/window'/m)
  })
})

describe('the second-instance handler in start-up step 1', () => {
  /** The listener index.ts gives `app.on('second-instance', …)`. */
  function secondInstance(): ts.ArrowFunction | ts.FunctionExpression {
    const file = resolve('src/main/index.ts')
    const source = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TS)
    const found: Array<ts.ArrowFunction | ts.FunctionExpression> = []
    const visit = (node: ts.Node): void => {
      if (ts.isCallExpression(node) && node.expression.getText() === 'app.on' && node.arguments.length === 2) {
        const [name, listener] = node.arguments
        if (ts.isStringLiteral(name) && name.text === 'second-instance' && (ts.isArrowFunction(listener) || ts.isFunctionExpression(listener))) found.push(listener)
      }
      ts.forEachChild(node, visit)
    }
    visit(source)
    if (found.length !== 1) throw new Error(`Expected one second-instance handler in src/main/index.ts, found ${found.length}.`)
    return found[0]
  }

  it('brings the main window to the front with bringToFront(win, app), and nothing else of its own', () => {
    const body = secondInstance().body
    if (!ts.isBlock(body)) throw new Error('The second-instance handler has no block body.')
    expect(body.statements.map((s) => s.getText())).toEqual(['const win = getMainWindow()', 'if (!win) return', 'bringToFront(win, app)'])
  })
})
