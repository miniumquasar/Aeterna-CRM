/**
 * P2.25 (R-07): hold the sentences written out in both main and the screens at their count.
 *
 * A validation message (or any other user-facing sentence) written as a literal in
 * both `src/main` and `src/renderer` can drift: main says one thing, the screen
 * another. Shared rules live in `src/shared/domain/` and are imported by both.
 *
 * The method is the gap analysis's: single-quoted string literals longer than 25
 * characters present in both trees, leaving out import paths and channel names
 * (dotted or colon-separated identifiers such as `clients.saveSaRegistration`).
 * Literals are read with the TypeScript parser, so code between two quotes is never
 * mistaken for a string. A task that removes some lowers BASELINE in the same commit
 * (plan rule 8); nothing may raise it.
 */
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'

/** 30 when P2.25 landed (the gap analysis counted 18 before the HMRC screens). Lower it, never raise it. */
const BASELINE = 30

const ROOT = join(__dirname, '..', '..')
const MIN_LENGTH = 26
const CHANNEL_NAME = /^[A-Za-z][\w-]*([.:][\w-]+)+$/

function sourceFiles(dir: string): string[] {
  const out: string[] = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) out.push(...sourceFiles(path))
    else if (/\.(ts|tsx)$/.test(entry.name)) out.push(path)
  }
  return out
}

/** True when the literal names a module: an import or export path, `import('…')` or `require('…')`. */
function isModulePath(node: ts.StringLiteral): boolean {
  const parent = node.parent
  if (ts.isImportDeclaration(parent) || ts.isExportDeclaration(parent) || ts.isExternalModuleReference(parent)) return true
  if (ts.isLiteralTypeNode(parent) && ts.isImportTypeNode(parent.parent)) return true
  if (ts.isCallExpression(parent)) {
    const callee = parent.expression
    return callee.kind === ts.SyntaxKind.ImportKeyword || (ts.isIdentifier(callee) && callee.text === 'require')
  }
  return false
}

/** The single-quoted literals of one file that the method counts. */
function sentencesIn(fileName: string, text: string): Set<string> {
  const found = new Set<string>()
  const kind = fileName.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS
  const source = ts.createSourceFile(fileName, text, ts.ScriptTarget.Latest, true, kind)
  const visit = (node: ts.Node): void => {
    if (
      ts.isStringLiteral(node) &&
      text[node.getStart(source)] === "'" &&
      node.text.length >= MIN_LENGTH &&
      !isModulePath(node) &&
      !CHANNEL_NAME.test(node.text)
    ) {
      found.add(node.text)
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
  return found
}

function sentencesInTree(dir: string): Set<string> {
  const all = new Set<string>()
  for (const path of sourceFiles(dir)) for (const s of sentencesIn(path, readFileSync(path, 'utf8'))) all.add(s)
  return all
}

describe('sentences duplicated between main and the screens (P2.25)', () => {
  it('counts long single-quoted literals and leaves out imports, channels, short and double-quoted strings', () => {
    const text = [
      "import { x } from '../../some/long/module/path/here'",
      "const lazy = () => import('../../another/long/module/path')",
      "const ch = 'references.revealAuthorisationCode'",
      "const short = 'Too short to count.'",
      'const dq = "Double-quoted sentences are not counted."',
      "const msg = 'The due date can\\'t be before the invoice date.'",
      "const code = [cond ? 'a' : null].filter(Boolean).join(', ')",
    ].join('\n')
    expect([...sentencesIn('a.ts', text)]).toEqual(["The due date can't be before the invoice date."])
  })

  it(`stays at or below ${BASELINE}`, () => {
    const main = sentencesInTree(join(ROOT, 'src', 'main'))
    const renderer = sentencesInTree(join(ROOT, 'src', 'renderer'))
    const both = [...main].filter((s) => renderer.has(s)).sort()
    const listing = both.map((s) => `  ${JSON.stringify(s)}`).join('\n')
    console.info(`${both.length} sentences written in both src/main and src/renderer:\n${listing}`)
    expect(both.length, `duplicated sentences rose above ${BASELINE}; move the rule into src/shared/domain/ and import it in both:\n${listing}`).toBeLessThanOrEqual(BASELINE)
    expect(both.length, `the count fell to ${both.length}; lower BASELINE to match in this commit`).toBe(BASELINE)
  })
})
