/**
 * docs/05_Schema.md §6 describes every table the migrations make, and no
 * other (D-10). Entries headed "(target, …)" describe what a later migration
 * adds and are skipped until it lands. The import dictionary keeps its own
 * completeness test (tests/main/import/explorer.test.ts).
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { SCHEMA } from '../../src/main/db/schema.generated'

interface DocTable {
  name: string
  target: boolean
  columns: string[]
}

/**
 * The column names in a row's first cell: one name, a list
 * (`added`, `closed`), or a numbered run (`box1_pence` … `box9_pence`).
 */
function columnNames(cell: string): string[] {
  const run = /^\s*`([a-z_]+)(\d+)([a-z_]*)`\s*…\s*`\1(\d+)\3`\s*$/.exec(cell)
  if (run) {
    const names: string[] = []
    for (let n = Number(run[2]); n <= Number(run[4]); n++) names.push(`${run[1]}${n}${run[3]}`)
    return names
  }
  return [...cell.matchAll(/`([a-z0-9_]+)`/g)].map((m) => m[1])
}

function documentedTables(): DocTable[] {
  const text = readFileSync(resolve(__dirname, '../../docs/05_Schema.md'), 'utf8')
  const start = text.indexOf('\n## 6. ')
  const end = text.indexOf('\n## 7. ', start)
  expect(start).toBeGreaterThan(-1)
  expect(end).toBeGreaterThan(start)
  const section = text.slice(start, end)
  const tables: DocTable[] = []
  for (const block of section.split(/\n(?=#### )/).slice(1)) {
    const heading = block.slice(0, block.indexOf('\n'))
    const name = /^#### [\d.]+ `([a-z0-9_]+)`/.exec(heading)?.[1]
    if (!name) throw new Error(`no table name in heading: ${heading}`)
    const target = /\(target\b/.test(heading)
    const columns: string[] = []
    const at = block.indexOf('\nColumns:')
    if (at >= 0) {
      for (const line of block.slice(at).split('\n').slice(2)) {
        if (line.trim() === '') {
          if (columns.length > 0) break
          continue
        }
        if (!line.startsWith('|')) break
        columns.push(...columnNames(line.split('|')[1] ?? ''))
      }
    }
    tables.push({ name, target, columns })
  }
  return tables
}

describe('05_Schema.md §6 and the generated schema', () => {
  const docs = documentedTables()
  const described = docs.filter((t) => !t.target)
  const byName = new Map(described.map((t) => [t.name, t]))

  it('describes each table once', () => {
    const names = docs.map((t) => t.name)
    expect(names.filter((n, i) => names.indexOf(n) !== i)).toEqual([])
  })

  it('describes every generated table', () => {
    const missing = SCHEMA.map((t) => t.name).filter((n) => !byName.has(n))
    expect(missing).toEqual([])
  })

  it('describes no table the migrations do not make, except targets', () => {
    const generated = new Set(SCHEMA.map((t) => t.name))
    expect(described.map((t) => t.name).filter((n) => !generated.has(n))).toEqual([])
  })

  it('a target entry names a table the migrations do not make yet', () => {
    const generated = new Set(SCHEMA.map((t) => t.name))
    expect(docs.filter((t) => t.target && generated.has(t.name)).map((t) => t.name)).toEqual([])
  })

  it('lists exactly the generated columns of each table', () => {
    const wrong: string[] = []
    for (const table of SCHEMA) {
      const doc = byName.get(table.name)
      if (!doc) continue
      const actual = table.columns.map((c) => c.name)
      for (const c of actual) if (!doc.columns.includes(c)) wrong.push(`${table.name}.${c} not described`)
      for (const c of doc.columns) if (!actual.includes(c)) wrong.push(`${table.name}.${c} described but not made`)
    }
    expect(wrong).toEqual([])
  })
})
