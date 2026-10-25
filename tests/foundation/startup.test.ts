import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createServer } from 'node:http'
import { describe, expect, it } from 'vitest'
import { runStartup } from '../../src/main/startup/run-startup'
import { bringDataFromEarlierBuilds } from '../../src/main/startup/data-folder'
import { saveCrashReport } from '../../src/main/system/crash-reports'
import { analyzeLocally, OLLAMA_MISSING } from '../../src/main/system/local-ai'

describe('start-up', () => {
  it('runs steps in order, stops at a critical failure, carries on past others', async () => {
    const order: string[] = []
    const lines: string[] = []
    const report = await runStartup(
      [
        { name: 'A', critical: true, run: () => void order.push('A') },
        { name: 'B', critical: false, run: () => { throw new Error('backup folder busy') } },
        { name: 'C', critical: true, run: async () => void order.push('C') },
        { name: 'D', critical: true, run: () => { throw new Error('database locked') } },
        { name: 'E', critical: true, run: () => void order.push('E') }
      ],
      (l) => lines.push(l)
    )
    expect(order).toEqual(['A', 'C'])
    expect(report).toMatchObject({ ok: false, completed: ['A', 'C'], warnings: [{ step: 'B', error: 'backup folder busy' }], failed: { step: 'D', error: 'database locked' } })
    expect(lines.map((l) => l.split(' — ')[0])).toEqual(['[start 1/5] A', '[start 2/5] B', '[start 3/5] C', '[start 4/5] D'])
  })

  it('copies data from an earlier build’s folder, never over existing data', () => {
    const base = mkdtempSync(join(tmpdir(), 'folders-'))
    const old = join(base, 'companies-house-crm')
    const now = join(base, 'AETERNA CRM')
    for (const d of [old, now]) mkdirSync(d, { recursive: true })
    writeFileSync(join(old, 'aeterna.db'), 'old-db')
    writeFileSync(join(old, 'database-key.json'), '{"version":1}')
    expect(bringDataFromEarlierBuilds(now, [join(base, 'missing'), old])).toEqual({ from: old })
    expect(readFileSync(join(now, 'aeterna.db'), 'utf8')).toBe('old-db')
    expect(existsSync(join(old, 'aeterna.db'))).toBe(true)
    writeFileSync(join(old, 'aeterna.db'), 'newer-old-db')
    expect(bringDataFromEarlierBuilds(now, [old])).toEqual({ from: null })
    expect(readFileSync(join(now, 'aeterna.db'), 'utf8')).toBe('old-db')
  })
})

describe('crash reports and the local AI', () => {
  it('keeps crash reports on the PC, the newest 50, with system details only when asked', () => {
    const dir = mkdtempSync(join(tmpdir(), 'crash-'))
    for (let i = 0; i < 53; i++) saveCrashReport(dir, { message: `boom ${i}`, includeSystemInfo: i % 2 === 0 }, { platform: 'win32' }, new Date(Date.UTC(2026, 9, 6, 0, 0, i)))
    const files = readdirSync(dir).sort()
    expect(files).toHaveLength(50)
    const last = JSON.parse(readFileSync(join(dir, files[49]), 'utf8'))
    expect(last).toMatchObject({ message: 'boom 52', system: { platform: 'win32' } })
    expect(JSON.parse(readFileSync(join(dir, files[48]), 'utf8')).system).toBeUndefined()
  })

  it('explains when Ollama isn’t running, and returns its answer when it is', async () => {
    expect(await analyzeLocally('llama3.1:8b', 'context', 2000)).toEqual({ success: false, error: OLLAMA_MISSING })
    const server = createServer((req, res) => {
      let body = ''
      req.on('data', (c) => (body += c))
      req.on('end', () => {
        const { model } = JSON.parse(body)
        res.end(JSON.stringify(model === 'missing' ? { error: 'model "missing" not found' } : { response: ' Three VAT returns are due this week. ' }))
      })
    })
    await new Promise<void>((r) => server.listen(11434, '127.0.0.1', () => r()))
    try {
      expect(await analyzeLocally('llama3.1:8b', 'context')).toEqual({ success: true, result: 'Three VAT returns are due this week.' })
      expect((await analyzeLocally('missing', 'context')).error).toMatch(/ollama pull missing/)
    } finally {
      server.close()
    }
  })
})
