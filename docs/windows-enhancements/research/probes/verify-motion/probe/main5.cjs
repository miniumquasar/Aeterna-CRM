const { app, BrowserWindow } = require('electron')
const fs = require('fs'), path = require('path')
app.whenReady().then(async () => {
  const win = new BrowserWindow({ width: 800, height: 600, show: true })
  await win.loadFile(path.join(__dirname, 'page5.html'))
  const js = (c) => win.webContents.executeJavaScript(c)
  const r = {}
  r.autoToAutoContentChange = await js(`new Promise(res => { const l = document.getElementById('list'); const before = l.offsetHeight; for (let i = 0; i < 5; i++) { const p = document.createElement('p'); p.textContent = 'x'; l.appendChild(p) } requestAnimationFrame(() => requestAnimationFrame(() => res({ before, after: l.offsetHeight, anims: l.getAnimations().length }))) })`)
  r.trHeightTo0 = await js(`new Promise(res => { const tr = document.getElementById('r1'); const before = tr.offsetHeight; tr.style.height = '0px'; requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(() => res({ before, after400ms: tr.offsetHeight, anims: tr.getAnimations().length }), 400))) })`)
  fs.writeFileSync(path.join(__dirname, 'result5.json'), JSON.stringify(r, null, 1))
  app.quit()
})
