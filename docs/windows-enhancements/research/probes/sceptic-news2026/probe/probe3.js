const { app, BrowserWindow, protocol } = require('electron');
const path = require('path'); const os = require('os'); const fs = require('fs');
app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'probe-profile-')));
protocol.registerSchemesAsPrivileged([{ scheme: 'aeterna', privileges: { standard: true, secure: true, supportFetchAPI: true } }]);
const out = {};
const done = (code) => { console.log('PROBE_RESULT ' + JSON.stringify(out, null, 1)); app.exit(code); };
setTimeout(() => { out.timeout = true; done(2); }, 60000);
const html = '<!doctype html><html><head><meta charset="utf-8"><title>p</title></head><body>x</body></html>';
const POLICY = 'language-model=(), summarizer=(), translator=(), language-detector=(), writer=(), rewriter=(), proofreader=()';
app.on('window-all-closed', () => {});
app.whenReady().then(async () => {
  out.versions = { electron: process.versions.electron, chrome: process.versions.chrome };
  protocol.handle('aeterna', (req) => {
    const u = new URL(req.url);
    const headers = { 'content-type': 'text/html' };
    if (u.pathname.startsWith('/locked')) headers['Permissions-Policy'] = POLICY;
    return new Response(html, { headers });
  });
  const js = `(async () => {
    const r = {};
    const t = async (name, f) => { try { r[name] = await Promise.race([f(), new Promise(res => setTimeout(() => res('timed out'), 5000))]); } catch (e) { r[name] = 'threw ' + e.name + ': ' + e.message; } };
    r.typeofLanguageModel = typeof LanguageModel; r.typeofSummarizer = typeof Summarizer; r.typeofTranslator = typeof Translator; r.typeofLanguageDetector = typeof LanguageDetector;
    await t('LanguageModel.availability', () => LanguageModel.availability());
    await t('Summarizer.availability', () => Summarizer.availability());
    await t('LanguageDetector.availability', () => LanguageDetector.availability());
    const fp = document.featurePolicy || document.permissionsPolicy;
    r.hasFeaturePolicy = !!fp;
    if (fp) { r.allows = {}; for (const f of ['language-model','summarizer','translator','language-detector','writer','rewriter','proofreader']) { try { r.allows[f] = fp.allowsFeature(f); } catch (e) { r.allows[f] = 'threw ' + e.message; } } try { r.knownAiFeatures = fp.features().filter(x => /language|summar|translat|writer|rewriter|proofread/.test(x)); } catch (e) { r.knownAiFeatures = 'threw ' + e.message; } }
    return r;
  })()`;
  for (const p of ['open', 'locked']) {
    const win = new BrowserWindow({ show: false, webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false } });
    await win.loadURL('aeterna://app/' + p + '/index.html');
    try { out[p] = await win.webContents.executeJavaScript(js, true); } catch (e) { out[p] = 'error ' + String(e); }
  }
  done(0);
});
