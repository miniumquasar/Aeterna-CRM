const { app, BrowserWindow } = require('electron')
const fs = require('fs'); const path = require('path')
const OUT = path.join(__dirname, 'out')
app.setPath('userData', path.join(OUT, 'profile-p4'))
const HTML = `<!doctype html><html><head><style>
@page { size: A4; margin: 16mm; @bottom-center { content: "Page " counter(page) " of " counter(pages); } }
@page wide { size: A4 landscape; }
.wide { page: wide; }
</style></head><body><section><h1>Portrait summary</h1></section>
<section class="wide"><table border=1><tr>${'<td>col</td>'.repeat(30)}</tr></table></section>
<section><h2>Back to portrait</h2></section></body></html>`
app.whenReady().then(async () => {
  const w = new BrowserWindow({ show: false, webPreferences: { sandbox: true } })
  await w.loadURL('data:text/html,' + encodeURIComponent(HTML))
  const pdf = await w.webContents.printToPDF({ preferCSSPageSize: true, printBackground: true })
  fs.writeFileSync(path.join(OUT, 'named.pdf'), pdf)
  app.quit()
})
