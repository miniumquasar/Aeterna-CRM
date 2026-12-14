// Scratch probe (research only): what Electron 42 / Chromium 148 report on this machine. Writes result.json beside itself.
const { app, BrowserWindow, ipcMain, screen, systemPreferences, nativeTheme, powerMonitor } = require('electron')
const { writeFileSync } = require('node:fs')
const { join } = require('node:path')
app.setPath('userData', join(__dirname, '..', 'probe-data'))
const out = { versions: { electron: process.versions.electron, chrome: process.versions.chrome, node: process.versions.node, v8: process.versions.v8 }, platform: process.platform }
const done = (extra) => {
  Object.assign(out, extra)
  writeFileSync(join(__dirname, process.env.PROBE_OUT || 'result.json'), JSON.stringify(out, null, 1))
  app.quit()
}
let winRef = null
setTimeout(async () => { let partial = null; try { partial = JSON.parse(await winRef.webContents.executeJavaScript('JSON.stringify(R)')) } catch (e) { partial = String(e) } done({ timedOut: true, renderer: partial }) }, 240000)
app.whenReady().then(async () => {
  out.animationSettings = systemPreferences.getAnimationSettings()
  out.nativeTheme = { prefersReducedTransparency: nativeTheme.prefersReducedTransparency, shouldUseDarkColors: nativeTheme.shouldUseDarkColors }
  out.power = { isOnBatteryPower: powerMonitor.isOnBatteryPower() }
  const d = screen.getPrimaryDisplay()
  out.display = { displayFrequency: d.displayFrequency, colorDepth: d.colorDepth, depthPerComponent: d.depthPerComponent, scaleFactor: d.scaleFactor, size: d.size }
  out.sessionEnv = { SESSIONNAME: process.env.SESSIONNAME ?? null }
  const gpuReady = new Promise((r) => { app.once('gpu-info-update', r); setTimeout(r, 8000) })
  const win = new BrowserWindow({ width: 1360, height: 860, show: false, webPreferences: { preload: join(__dirname, 'preload.cjs'), contextIsolation: true, sandbox: true } })
  winRef = win
  win.webContents.on('console-message', (e) => { try { console.log('[page]', e.message ?? '') } catch {} })
  ipcMain.handle('hide', async () => { win.hide(); return true })
  ipcMain.handle('show', async () => { win.show(); return true })
  ipcMain.handle('minimize', async () => { win.minimize(); return win.isMinimized() })
  ipcMain.handle('restore', async () => { win.restore(); return !win.isMinimized() })
  ipcMain.handle('resize', async (_e, w, h) => { win.setContentSize(w, h); return win.getContentSize() })
  ipcMain.handle('done', async (_e, r) => {
    await gpuReady
    out.gpuFeatureStatus = app.getGPUFeatureStatus()
    out.hardwareAcceleration = typeof app.isHardwareAccelerationEnabled === 'function' ? app.isHardwareAccelerationEnabled() : 'n/a'
    try {
      const info = await app.getGPUInfo('basic')
      out.gpuInfoBasic = { gpuDevice: info.gpuDevice, auxAttributes: info.auxAttributes && { softwareRendering: info.auxAttributes.softwareRendering, glRenderer: info.auxAttributes.glRenderer, displayType: info.auxAttributes.displayType } }
    } catch (e) { out.gpuInfoBasic = `rejected: ${e.message}` }
    done({ renderer: r })
  })
  win.once('ready-to-show', () => win.show())
  await win.loadFile(join(__dirname, process.env.PROBE_PAGE || 'index.html'))
})
