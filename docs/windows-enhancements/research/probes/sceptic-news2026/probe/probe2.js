const { app, BrowserWindow, protocol } = require('electron');
const path = require('path'); const os = require('os'); const fs = require('fs');
app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'probe-profile-')));
protocol.registerSchemesAsPrivileged([{ scheme: 'aeterna', privileges: { standard: true, secure: true, supportFetchAPI: true } }]);
const out = {};
const done = (code) => { console.log('PROBE_RESULT ' + JSON.stringify(out, null, 1)); app.exit(code); };
setTimeout(() => { out.timeout = true; done(2); }, 40000);
app.whenReady().then(async () => {
  out.versions = process.versions;
  out.fmt = { date: new Intl.DateTimeFormat('en-GB', { dateStyle: 'long' }).format(new Date(Date.UTC(2026, 11, 13))), money: new Intl.NumberFormat('en-GB', { style: 'currency', currency: 'GBP' }).format(1234.5), short: new Date(Date.UTC(2026, 8, 5, 12)).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }), time: new Date(Date.UTC(2026, 8, 5, 15, 4)).toLocaleTimeString('en-GB', { hour: 'numeric', minute: '2-digit', hour12: true, timeZone: 'UTC' }) };
  protocol.handle('aeterna', () => new Response('<!doctype html><html><head><meta charset="utf-8"><title>p</title></head><body><table id="t" border="1"><tr><td>x</td></tr></table></body></html>', { headers: { 'content-type': 'text/html' } }));
  const win = new BrowserWindow({ show: false, webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false } });
  await win.loadURL('aeterna://app/index.html');
  const js = `(async () => {
    const r = {};
    const t = async (name, f) => { try { r[name] = await Promise.race([f(), new Promise(res => setTimeout(() => res('timed out'), 5000))]); } catch (e) { r[name] = 'threw ' + e.name + ': ' + e.message; } };
    await t('LanguageModel.availability', () => LanguageModel.availability());
    await t('Summarizer.availability', () => Summarizer.availability());
    await t('Translator.availability', () => Translator.availability({ sourceLanguage: 'en', targetLanguage: 'fr' }));
    await t('LanguageDetector', async () => typeof LanguageDetector === 'undefined' ? 'undefined' : await LanguageDetector.availability());
    await t('Writer', async () => typeof Writer);
    await t('Proofreader', async () => typeof Proofreader);
    r.tableBorderColor = getComputedStyle(document.getElementById('t')).borderTopColor;
    r.bodyColor = getComputedStyle(document.body).color;
    r.ml = 'ml' in navigator; r.gpu = 'gpu' in navigator; r.xr = 'xr' in navigator;
    r.fmtDate = new Intl.DateTimeFormat('en-GB', { dateStyle: 'long' }).format(new Date(Date.UTC(2026, 11, 13)));
    r.fmtTime = new Date(Date.UTC(2026, 8, 5, 15, 4)).toLocaleTimeString('en-GB', { hour: 'numeric', minute: '2-digit', hour12: true, timeZone: 'UTC' });
    return r;
  })()`;
  try { out.renderer = await win.webContents.executeJavaScript(js, true); } catch (e) { out.rendererError = String(e); }
  done(0);
});
