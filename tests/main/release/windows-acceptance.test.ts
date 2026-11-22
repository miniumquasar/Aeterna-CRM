/**
 * The pure helpers of A11's single-PC checks (scripts/release/windows-acceptance.mjs, P9.9a).
 * The checks themselves run on GitHub's Windows machine; these run anywhere.
 */
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  FAIL,
  NA,
  PASS,
  appUninstallEntry,
  applicability,
  backupTimeAhead,
  compareSnapshots,
  controllerInBuild,
  controllerInSource,
  exitCodeFor,
  findInstalledExe,
  formatReport,
  hasGuardChoices,
  installCandidates,
  judgeDefender,
  parseDialog,
  parseSeveralPcsSwitches,
  parseUninstallEntries,
  uninstallerFrom
  // @ts-expect-error — a plain .mjs script, used here for its helpers
} from '../../../scripts/release/windows-acceptance.mjs'

const root = resolve(__dirname, '../../..')

describe('finding the installed app', () => {
  const env = { LOCALAPPDATA: 'C:\\Users\\r\\AppData\\Local', ProgramFiles: 'C:\\Program Files' }

  it('looks first where a per-user install of electron-builder.yml puts it', () => {
    const c = installCandidates(env) as string[]
    expect(c[0]).toBe(join('C:\\Users\\r\\AppData\\Local', 'Programs', 'AETERNA CRM', 'AETERNA CRM.exe'))
    expect(c).toContain(join('C:\\Program Files', 'AETERNA CRM', 'AETERNA CRM.exe'))
  })

  it('reads the uninstall entry and prefers its InstallLocation', () => {
    const text = [
      'HKEY_CURRENT_USER\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\Other',
      '    DisplayName    REG_SZ    Something else',
      '',
      'HKEY_CURRENT_USER\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\5d3c-guid',
      '    DisplayName    REG_SZ    AETERNA CRM 5.1.0',
      '    InstallLocation    REG_SZ    D:\\Apps\\AETERNA CRM',
      '    UninstallString    REG_SZ    "D:\\Apps\\AETERNA CRM\\Uninstall AETERNA CRM.exe" /currentuser',
      ''
    ].join('\r\n')
    const entry = appUninstallEntry(parseUninstallEntries(text))
    expect(entry.DisplayName).toBe('AETERNA CRM 5.1.0')
    expect(uninstallerFrom(entry.UninstallString)).toBe('D:\\Apps\\AETERNA CRM\\Uninstall AETERNA CRM.exe')
    const located = join('D:\\Apps\\AETERNA CRM', 'AETERNA CRM.exe')
    const everything = () => true
    expect(findInstalledExe(installCandidates(env), everything, entry)).toBe(located)
    const onlyCandidates = (p: string) => p === installCandidates(env)[1]
    expect(findInstalledExe(installCandidates(env), onlyCandidates, entry)).toBe(installCandidates(env)[1])
    expect(findInstalledExe(installCandidates(env), () => false, null)).toBeNull()
    expect(appUninstallEntry(parseUninstallEntries(''))).toBeNull()
    expect(uninstallerFrom('C:\\x\\Uninstall AETERNA CRM.exe /S')).toBe('C:\\x\\Uninstall AETERNA CRM.exe')
    expect(uninstallerFrom(undefined)).toBeNull()
  })
})

describe('Defender', () => {
  it('passes only with real-time protection on', () => {
    expect(judgeDefender('{"RealTimeProtectionEnabled":true,"AntivirusEnabled":true,"AMServiceEnabled":true,"AMRunningMode":"Normal"}').status).toBe(PASS)
    const off = judgeDefender('{"RealTimeProtectionEnabled":false,"AntivirusEnabled":true}')
    expect(off.status).toBe(FAIL)
    expect(off.reason).toMatch(/off/)
    expect(judgeDefender('Get-MpComputerStatus : not recognised').status).toBe(FAIL)
  })
})

describe('which checks apply', () => {
  it("reads today's switches from src/shared/several-pcs.ts", () => {
    const today = parseSeveralPcsSwitches(readFileSync(join(root, 'src/shared/several-pcs.ts'), 'utf8'))
    expect(today).toEqual({ syncFolderGuard: expect.any(Boolean), firstRunChoice: expect.any(Boolean) })
    const on = 'export const SEVERAL_PCS: SeveralPcsSwitches = Object.freeze({\n  syncFolderGuard: true,\n  firstRunChoice: true\n})'
    expect(parseSeveralPcsSwitches(on)).toEqual({ syncFolderGuard: true, firstRunChoice: true })
    expect(parseSeveralPcsSwitches('nothing here')).toBeNull()
  })

  it('sees the closing controller in start-up and in the packaged archive', () => {
    expect(controllerInSource("import { buildAutoClose } from './startup/auto-close'")).toBe(true)
    expect(controllerInSource("import { x } from './app/auto-close'")).toBe(false)
    const asar = Buffer.from('…log.info(`${keepOpen} is there, so the practice’s data stays open after the last sign-out, as before.`)…', 'utf8')
    expect(controllerInBuild(asar)).toBe(true)
    expect(controllerInBuild(Buffer.from('no controller'))).toBe(false)
    expect(controllerInBuild(null)).toBe(false)
  })

  it('applies P9.32 by the build and P9.10 only with both switches on', () => {
    const off = applicability({ switches: { syncFolderGuard: false, firstRunChoice: false }, inSource: false, inBuild: false })
    expect(off.p932.applies).toBe(false)
    expect(off.p910.applies).toBe(false)
    expect(off.p910.reason).toMatch(/syncFolderGuard is false/)
    const on = applicability({ switches: { syncFolderGuard: true, firstRunChoice: true }, inSource: true, inBuild: true })
    expect(on.p932.applies).toBe(true)
    expect(on.p910.applies).toBe(true)
    expect(applicability({ switches: { syncFolderGuard: true, firstRunChoice: false }, inSource: false, inBuild: true }).p910.applies).toBe(false)
    expect(applicability({ switches: null, inSource: true, inBuild: null }).p932.applies).toBe(true)
    expect(applicability({ switches: null, inSource: true, inBuild: null }).p910.applies).toBe(false)
  })
})

describe('the other helpers', () => {
  it('sets a backup time minutes ahead, never across midnight', () => {
    expect(backupTimeAhead(new Date(2026, 10, 22, 9, 58), 3)).toBe('10:01')
    expect(backupTimeAhead(new Date(2026, 10, 22, 23, 58), 3)).toBeNull()
  })

  it('compares folder snapshots', () => {
    const a = { 'aeterna.db': { size: 1, sha256: 'x' }, 'logs/app.log': { size: 2, sha256: 'y' } }
    expect(compareSnapshots(a, { ...a })).toEqual([])
    expect(compareSnapshots(a, { 'aeterna.db': { size: 1, sha256: 'z' }, new: { size: 0, sha256: '' } })).toEqual(['added new', 'changed aeterna.db', 'removed logs/app.log'])
  })

  it("reads the UI Automation script's answer and the guard's two choices", () => {
    const d = parseDialog('noise\n{"found":true,"title":"AETERNA CRM","buttons":["Use this PC’s own folder","Quit"],"texts":"One line","clicked":"Quit"}')
    expect(d).toEqual({ found: true, title: 'AETERNA CRM', buttons: ['Use this PC’s own folder', 'Quit'], texts: ['One line'], clicked: 'Quit' })
    expect(hasGuardChoices(d.buttons)).toBe(true)
    expect(hasGuardChoices(['Quit'])).toBe(false)
    expect(parseDialog('{"found":false}')).toEqual({ found: false })
    expect(parseDialog('')).toEqual({ found: false })
  })

  it('writes the report and fails only on an applicable failure', () => {
    const results = [
      { group: 'base', title: 'Sign | in', status: PASS, reason: 'ok' },
      { group: 'P9.10', title: 'Pointer', status: NA, reason: 'switch off' }
    ]
    const text = formatReport({ Run: 'here' }, results) as string
    expect(text).toContain('| Sign \\| in | base | PASS | ok |')
    expect(text).toContain('| Pointer | P9.10 | NOT APPLICABLE | switch off |')
    expect(text).toContain('**simulated**')
    expect(text).toContain('- Run: here')
    expect(exitCodeFor(results)).toBe(0)
    expect(exitCodeFor([...results, { group: 'base', title: 'x', status: FAIL, reason: 'no' }])).toBe(1)
  })
})
