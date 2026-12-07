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
  uninstallerFrom,
  DIALOG_PS1
  // @ts-expect-error — a plain .mjs script, used here for its helpers
} from '../../../scripts/release/windows-acceptance.mjs'
// @ts-expect-error — a plain .mjs module, used here for its PowerShell
import { BUTTONS_PS1 } from '../../../scripts/release/windows-dialog-buttons.mjs'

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

describe('the workflow (P9.9c)', () => {
  it('starts only by hand or by a push to ci/windows-acceptance, so a push to a merged feature branch queues nothing (OD-131)', () => {
    const wf = readFileSync(join(root, '.github/workflows/windows-acceptance.yml'), 'utf8')
    expect(wf).toContain('\non:\n  workflow_dispatch:\n  push:\n    branches:\n      - ci/windows-acceptance\n\npermissions:\n')
    expect(wf.match(/^on:/gm)).toHaveLength(1)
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

describe("the guard's message box (P9.9b)", () => {
  const script = readFileSync(join(root, 'scripts/release/windows-acceptance.mjs'), 'utf8')
  const ps = BUTTONS_PS1 as string

  it('reads the title before anything is pressed, and reports that title', () => {
    expect(DIALOG_PS1).toContain(ps)
    expect(DIALOG_PS1.indexOf('title = $title;')).toBeGreaterThan(DIALOG_PS1.indexOf(ps))
    expect(DIALOG_PS1.slice(DIALOG_PS1.indexOf(ps) + ps.length)).not.toMatch(/\$found\.Current\.Name/)
    const title = ps.indexOf('$title = $found.Current.Name')
    expect(title).toBeGreaterThan(-1)
    expect(title).toBeLessThan(ps.indexOf('.Invoke()'))
    expect(title).toBeLessThan(ps.indexOf('[AeternaDialogButtons]::Press('))
  })

  it("reads and presses the dialog's Win32 buttons when UI Automation finds none", () => {
    const win32 = ps.slice(ps.indexOf('if ($names.Count -eq 0) {'))
    expect(ps.indexOf('if ($names.Count -eq 0) {')).toBeGreaterThan(ps.indexOf('$names = @($buttons'))
    expect(win32).toMatch(/EnumChildWindows/)
    expect(win32).toMatch(/Read\(h, true\) == "Button" && IsWindowVisible\(h\)/)
    expect(win32).toMatch(/Read\(h, false\)\.Replace\("&", ""\)/)
    expect(win32).toMatch(/BM_CLICK = 0x00F5, TDM_CLICK_BUTTON = 0x0466/)
    expect(win32).toMatch(/SendMessageTimeout\(button, BM_CLICK,[^\n]*\n {4}for \(int i = 0; i < 20 && IsWindow\(dialog\); i\+\+\) Thread\.Sleep\(250\);/)
    expect(win32).toMatch(/Thread\.Sleep\(250\);\n {4}if \(IsWindow\(dialog\)\) SendMessageTimeout\(dialog, TDM_CLICK_BUTTON, \(IntPtr\)GetDlgCtrlID\(button\)/)
    expect(win32).toMatch(/\n'@\n/)
    expect(win32).toMatch(/if \(\$names\.Count -eq 0\) \{ \[Console\]::Error\.WriteLine\([^\n]*\[AeternaDialogButtons\]::Children\(\$hwnd\)/)
    expect(ps).toMatch(/foreach \(\$b in \$win32\) \{\n {4}if \(-not \$clicked -and \$b\.Value\.StartsWith\(\$Click\)\) \{\n {6}\$clicked = \$b\.Value\n {6}\[AeternaDialogButtons\]::Press\(\$hwnd, \$b\.Key\)/)
    expect(script).toMatch(/if \(\(!d\.found \|\| !d\.buttons\.length\) && r\.err\.trim\(\)\) say\(/)
  })

  it('starts the app as a user does for the checks that only look at the stop', () => {
    expect(script).toMatch(/spawn\(exe, debugPort \? \[`--remote-debugging-port=\$\{PORT\}`\] : \[\],/)
    for (const label of ['p910-practice', 'p910-junction', 'p910-sharepoint']) expect(script).toContain(`launch('${label}', false)`)
    expect(script).toContain("launch('p910-empty')\n")
  })
})
