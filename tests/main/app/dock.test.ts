/**
 * P9.63c: on a Mac, a click on the Dock icon brings the main window back;
 * off a Mac nothing is listened for. A fake app (an EventEmitter) stands in
 * for Electron's.
 */
import { EventEmitter } from 'node:events'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'
import { reopenFromDock, type DockWindow } from '@main/app/dock'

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
})
