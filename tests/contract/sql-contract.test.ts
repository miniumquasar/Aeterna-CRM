/**
 * Compiles every static SQL statement in the main process against the real
 * schema (database.ts base + versioned migrations). A statement that does not
 * compile is a runtime error waiting for someone to press the button that
 * runs it — this is how the timeline, task-update and Companies House sync
 * failures were found.
 *
 *   CRM_SQL_ROOT  directory to scan (default src/main)
 */
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import ts from 'typescript'
import { expect, it } from 'vitest'
import { freshDb } from '../import/helpers'

const ROOT = resolve(process.env.CRM_SQL_ROOT ?? resolve(__dirname, '../../src/main'))
/** database.ts re-runs two guarded ALTERs on every start; once applied they fail by design. */
const EXPECTED = /duplicate column name/

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name)
    if (statSync(p).isDirectory()) return name === 'node_modules' ? [] : walk(p)
    return p.endsWith('.ts') && !p.endsWith('.d.ts') ? [p] : []
  })
}

it('every static SQL statement in the main process compiles against the live schema', () => {
  const db = freshDb()
  const failures: string[] = []
  let checked = 0
  for (const file of walk(ROOT)) {
    const sf = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.ES2022, true)
    const visit = (n: ts.Node): void => {
      if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression) && ['prepare', 'exec'].includes(n.expression.name.text)) {
        const a = n.arguments[0]
        if (a && (ts.isStringLiteral(a) || ts.isNoSubstitutionTemplateLiteral(a)) && /\b(select|insert|update|delete|create|alter|with|replace)\b/i.test(a.text)) {
          checked += 1
          try {
            if (n.expression.name.text === 'prepare') db.prepare(a.text)
            else {
              db.exec('SAVEPOINT contract')
              try {
                db.exec(a.text)
              } finally {
                db.exec('ROLLBACK TO contract; RELEASE contract')
              }
            }
          } catch (err) {
            const msg = (err as Error).message
            if (!EXPECTED.test(msg)) failures.push(`${relative(ROOT, file)}:${sf.getLineAndCharacterOfPosition(n.getStart()).line + 1}  ${msg}`)
          }
        }
      }
      ts.forEachChild(n, visit)
    }
    visit(sf)
  }
  expect(checked).toBeGreaterThan(0)
  expect(failures).toEqual([])
})
