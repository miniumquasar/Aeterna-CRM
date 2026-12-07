/**
 * The release domain: every step of .github/workflows/build.yml runs where it is meant to, and can fail the run
 * (docs/06_Plan.md P4.27b). packaging.test.ts and sbom.test.ts hold what each step runs; this holds that it runs.
 *
 * A step with `continue-on-error`, or a command ended with `|| true`, can't fail the run, so the file has none. A step
 * or job with an `if:` runs only when it holds, so the file has these alone, each held with the line after it: the
 * xvfb install, on Linux only (Windows has a desktop, P4.24); the download of a failed smoke test's pictures, on each
 * leg of the checks (P4.23) and in the installer job (P4.25); the installer job, for a version tag, a push to ci/build or
 * a run started by hand with the installers (P1.5, P1.4a); and the Mac job, switched off. So the smoke test, the flows, the packaged smoke test
 * and the SBOM run on every leg and every run they belong to.
 *
 * P1.15g (OD-131, the owner, 6 Dec 2026: "GitHub's automatic runs are switched to manual-only"): no workflow starts on its
 * own. .github/workflows holds build.yml, hmrc-sandbox.yml and windows-acceptance.yml alone (CodeQL's is removed, P1.15f);
 * each `on:` is a block of workflow_dispatch, push and, in hmrc-sandbox.yml alone, its schedule, which GitHub fires only
 * from the default branch, main, where the file is not; and each push names that file's own ci/ branch alone, with the
 * release tags in build.yml. So no pull request and no push of an ordinary branch starts a run.
 */
import { readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const WORKFLOWS = join(resolve(__dirname, '../../..'), '.github/workflows')
const wf = readFileSync(join(WORKFLOWS, 'build.yml'), 'utf8')
const UPLOAD = 'uses: actions/upload-artifact@ea165f8d65b6e75b540449e92b4886f43607fa02 # v4.6.2'

/** Each `if:` in the file, a step's or a job's, with the line after it. */
function conditions(text: string): [string, string][] {
  const lines = text.split('\n')
  return lines.flatMap((line, i): [string, string][] => (/^\s+(?:- )?if:/.test(line) ? [[line.trim().replace(/^- /, ''), (lines[i + 1] ?? '').trim()]] : []))
}

describe('the steps of the release workflow', () => {
  it('can each fail the run: none goes on past an error', () => {
    expect(wf).not.toMatch(/continue-on-error/)
    expect(wf).not.toMatch(/\|\|\s*(?:true|:|exit 0)\s*$|\bset \+e\b/m)
  })

  it('each run on every leg and every run they belong to, but the xvfb install on Linux, the downloads on a failure and the jobs that wait', () => {
    expect(conditions(wf)).toEqual([
      ["if: ${{ runner.os == 'Linux' }}", 'run: command -v xvfb-run || (sudo apt-get update && sudo apt-get install -y xvfb)'],
      ['if: ${{ failure() }}', UPLOAD],
      ["if: ${{ startsWith(github.ref, 'refs/tags/v') || (github.event_name == 'push' && github.ref == 'refs/heads/ci/build') || (github.event_name == 'workflow_dispatch' && inputs.installers) }}", 'runs-on: windows-latest'],
      ['if: ${{ failure() }}', UPLOAD],
      ['if: ${{ false }}', 'runs-on: macos-15']
    ])
  })
})

/** The value of a YAML key or list item as written: a flow list's items, or one scalar, quotes taken off. */
function values(text: string): string[] {
  const t = text.replace(/\s+#.*$/, '').trim()
  const items = t.startsWith('[') && t.endsWith(']') ? t.slice(1, -1).split(',') : [t]
  return items.map((v) => v.trim().replace(/^(['"])(.*)\1$/, '$2')).filter((v) => v !== '')
}

/**
 * A workflow's `on:` as written: the text after `on:` on its own line (empty for a block), each event in the block, and
 * each filter under `push` with its values, from a flow list or the `- item` lines under it.
 */
function triggers(text: string): { inline: string[]; events: string[]; push: Record<string, string[]> } {
  const lines = text.split('\n')
  const at = lines.flatMap((l, i) => (/^(['"]?)on\1\s*:/.test(l) ? [i] : []))
  expect(at).toHaveLength(1)
  const block: string[] = []
  for (const line of lines.slice(at[0] + 1)) {
    if (/^\S/.test(line) && !line.startsWith('#')) break
    if (line.trim() !== '' && !line.trim().startsWith('#')) block.push(line)
  }
  const events: string[] = []
  const push: Record<string, string[]> = {}
  let event = ''
  let filter = ''
  for (const line of block) {
    const indent = line.length - line.trimStart().length
    const key = /^\s*([A-Za-z_-]+)\s*:\s*(.*)$/.exec(line)
    if (indent === 2 && key) {
      event = key[1]
      events.push(event)
    } else if (event === 'push' && indent === 4 && key) {
      filter = key[1]
      push[filter] = values(key[2])
    } else if (event === 'push' && indent > 4 && /^\s*- /.test(line)) {
      push[filter].push(...values(line.trim().slice(2)))
    }
  }
  return { inline: values(lines[at[0]].replace(/^(['"]?)on\1\s*:/, '')), events, push }
}

describe('when the workflows start (P1.15g, OD-131)', () => {
  /** Each workflow and its own branch, the only branch whose push starts it. */
  const OWN: Record<string, string> = { 'build.yml': 'ci/build', 'hmrc-sandbox.yml': 'ci/hmrc-sandbox-regression', 'windows-acceptance.yml': 'ci/windows-acceptance' }

  it('are build.yml, hmrc-sandbox.yml and windows-acceptance.yml alone: CodeQL’s is removed (P1.15f) and none is added', () => {
    expect(readdirSync(WORKFLOWS).sort()).toEqual(Object.keys(OWN))
  })

  it('each start only by hand, by a push to its own ci/ branch or, for build.yml, a release tag: never on a pull request or an ordinary push', () => {
    for (const [file, branch] of Object.entries(OWN)) {
      const on = triggers(readFileSync(join(WORKFLOWS, file), 'utf8'))
      expect(on.inline, file).toEqual([])
      expect([...on.events].sort(), file).toEqual(file === 'hmrc-sandbox.yml' ? ['push', 'schedule', 'workflow_dispatch'] : ['push', 'workflow_dispatch'])
      expect(on.push, file).toEqual(file === 'build.yml' ? { branches: [branch], tags: ['v*'] } : { branches: [branch] })
    }
  })

  it('reads an `on:` that would start by itself as such, as CodeQL’s removed workflow did', () => {
    const codeql = "on:\n  pull_request:\n  push:\n    branches: [main, claude/aeterna-crm-build]\n  schedule:\n    - cron: '17 3 * * 1'\n  workflow_dispatch:\n\npermissions:\n"
    expect(triggers(codeql)).toEqual({ inline: [], events: ['pull_request', 'push', 'schedule', 'workflow_dispatch'], push: { branches: ['main', 'claude/aeterna-crm-build'] } })
    expect(triggers('on: [push, pull_request]\njobs:\n').inline).toEqual(['push', 'pull_request'])
    expect(triggers('on:\n  push:\n    branches:\n      - ci/x\n      - "**"\n').push).toEqual({ branches: ['ci/x', '**'] })
  })
})
