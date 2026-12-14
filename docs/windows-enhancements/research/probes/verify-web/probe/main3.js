// Third probe: forced-colors emulation and SVG fills (recharts draws with fill attributes).
const { app, BrowserWindow } = require('electron')
const fs = require('fs')
const path = require('path')
const OUT = path.join(__dirname, 'out')
app.setPath('userData', path.join(OUT, 'profile-p3'))
const HTML = '<!doctype html><html><body style="color:#123456;background:#fafafa">' +
  '<div id="d" style="border:1px solid #c00;background:#0c0">text</div>' +
  '<svg width="200" height="60"><rect id="a" x="0" y="0" width="50" height="50" fill="#cc0000"/>' +
  '<rect id="b" x="60" y="0" width="50" height="50" style="fill:#00cc00;stroke:#0000cc"/>' +
  '<text id="t" x="120" y="30" fill="#cc00cc">T</text></svg></body></html>'
app.whenReady().then(async () => {
  const R = {}
  const win = new BrowserWindow({ width: 400, height: 200, webPreferences: { sandbox: true } })
  await win.loadURL('data:text/html,' + encodeURIComponent(HTML))
  const read = () => win.webContents.executeJavaScript(`(() => { const g = (id, p) => getComputedStyle(document.getElementById(id))[p]; return { forced: matchMedia('(forced-colors: active)').matches, divBg: g('d','backgroundColor'), divBorder: g('d','borderTopColor'), divColor: g('d','color'), rectAttrFill: g('a','fill'), rectStyleFill: g('b','fill'), rectStroke: g('b','stroke'), textFill: g('t','fill') } })()`)
  R.before = await read()
  win.webContents.debugger.attach('1.3')
  await win.webContents.debugger.sendCommand('Emulation.setEmulatedMedia', { features: [{ name: 'forced-colors', value: 'active' }] })
  await new Promise((r) => setTimeout(r, 500))
  R.after = await read()
  fs.writeFileSync(path.join(OUT, 'result-p3.json'), JSON.stringify(R, null, 1))
  app.quit()
}).catch((e) => { fs.writeFileSync(path.join(OUT, 'result-p3.json'), String(e && e.stack || e)); app.quit() })
