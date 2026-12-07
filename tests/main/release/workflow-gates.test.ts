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
 */
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const wf = readFileSync(join(resolve(__dirname, '../../..'), '.github/workflows/build.yml'), 'utf8')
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
