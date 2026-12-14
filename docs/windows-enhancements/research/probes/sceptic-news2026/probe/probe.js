// Read-only probe of web-platform features in the repo's Electron (Linux build). Writes nothing outside its own temp profile.
const { app, BrowserWindow, protocol, safeStorage, Notification, session, autoUpdater, systemPreferences, nativeTheme } = require('electron');
const path = require('path');
const os = require('os');
const fs = require('fs');
app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'probe-profile-')));
protocol.registerSchemesAsPrivileged([{ scheme: 'aeterna', privileges: { standard: true, secure: true, supportFetchAPI: true } }]);
const out = {};
const done = (code) => { console.log('PROBE_RESULT ' + JSON.stringify(out, null, 1)); app.exit(code); };
setTimeout(() => { out.timeout = true; done(2); }, 40000);
app.whenReady().then(async () => {
  out.versions = { electron: process.versions.electron, chrome: process.versions.chrome, node: process.versions.node, v8: process.versions.v8, modules: process.versions.modules };
  out.mainApis = {
    'Notification.handleActivation': typeof Notification.handleActivation,
    'app.setToastActivatorCLSID': typeof app.setToastActivatorCLSID,
    'app.isHardwareAccelerationEnabled': typeof app.isHardwareAccelerationEnabled,
    'safeStorage.encryptStringAsync': typeof safeStorage.encryptStringAsync,
    'safeStorage.decryptStringAsync': typeof safeStorage.decryptStringAsync,
    'safeStorage.isAsyncEncryptionAvailable': typeof safeStorage.isAsyncEncryptionAvailable,
    'protocol.registerSource': typeof protocol.registerSource,
    'session.registerLocalAIHandler': typeof session.defaultSession.registerLocalAIHandler,
    'systemPreferences.getAccentColor': typeof systemPreferences.getAccentColor,
    'BrowserWindow.prototype.setContentProtection': typeof BrowserWindow.prototype.setContentProtection,
    'BrowserWindow.prototype.setAccentColor': typeof BrowserWindow.prototype.setAccentColor,
    'webContents.setZoomMode': 'see below',
    'clipboard.readText returns': (() => { try { const r = require('electron').clipboard.readText(); return (r && typeof r.then === 'function') ? 'Promise' : typeof r; } catch (e) { return 'threw ' + e.message; } })(),
    'app.isHardwareAccelerationEnabled()': (() => { try { return app.isHardwareAccelerationEnabled(); } catch (e) { return 'threw ' + e.message; } })()
  };
  protocol.handle('aeterna', () => new Response('<!doctype html><html><head><meta charset="utf-8"><meta name="text-scale" content="scale"><title>p</title></head><body><div id="a">probe</div></body></html>', { headers: { 'content-type': 'text/html' } }));
  const win = new BrowserWindow({ show: false, webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false } });
  out.mainApis['webContents.setZoomMode'] = typeof win.webContents.setZoomMode;
  out.mainApis['webContents.findInPage'] = typeof win.webContents.findInPage;
  await win.loadURL('aeterna://app/index.html');
  const js = `(async () => {
    const r = {};
    const sup = (p, v) => { try { return CSS.supports(p, v); } catch (e) { return 'threw'; } };
    const sel = (s) => { try { return CSS.supports('selector(' + s + ')'); } catch (e) { return 'threw'; } };
    const rule = (t) => { try { const st = document.createElement('style'); document.head.appendChild(st); st.sheet.insertRule(t); const x = st.sheet.cssRules[0]; const res = x.constructor.name + ' :: ' + x.cssText; st.remove(); return res; } catch (e) { return 'rejected: ' + e.message; } };
    r.origin = location.origin; r.isSecureContext = isSecureContext;
    r.searchText = sel('::search-text'); r.searchTextCurrent = sel('::search-text:current');
    r.elementStartViewTransition = 'startViewTransition' in Element.prototype;
    r.documentStartViewTransition = 'startViewTransition' in Document.prototype;
    r.activeViewTransition = 'activeViewTransition' in Document.prototype;
    r.viewTransitionWaitUntil = typeof ViewTransition !== 'undefined' && 'waitUntil' in ViewTransition.prototype;
    r.viewTransitionGroupNearest = sup('view-transition-group', 'nearest');
    r.popoverAttr = 'popover' in HTMLElement.prototype;
    r.interestFor = 'interestForElement' in HTMLButtonElement.prototype;
    r.anchorName = sup('anchor-name', '--a'); r.positionArea = sup('position-area', 'top'); r.positionTryFallbacks = sup('position-try-fallbacks', 'flip-block');
    r.anchoredContainer = rule('@container anchored(fallback: flip-block) { div { color: red } }');
    r.containerType = sup('container-type', 'inline-size');
    r.nameOnlyContainer = rule('@container sidebar { div { color: red } }');
    r.styleRangeQuery = rule('@container style(--x > 1) { div { color: red } }');
    r.cssIf = sup('width', 'if(style(--x: 1): 1px; else: 2px)');
    r.ariaNotifyElement = 'ariaNotify' in Element.prototype; r.ariaNotifyDocument = 'ariaNotify' in Document.prototype;
    r.contrastColor = sup('color', 'contrast-color(red)');
    r.envPreferredTextScale = (() => { const d = document.createElement('div'); d.style.width = 'calc(env(preferred-text-scale, 0) * 100px)'; document.body.appendChild(d); const w = getComputedStyle(d).width; d.remove(); return w; })();
    r.rootFontSize = getComputedStyle(document.documentElement).fontSize;
    r.accentColorKeyword = sup('color', 'AccentColor'); r.accentColorTextKeyword = sup('color', 'AccentColorText');
    r.accentColorResolved = (() => { const d = document.createElement('div'); d.style.color = 'AccentColor'; document.body.appendChild(d); const c = getComputedStyle(d).color; d.remove(); return c; })();
    r.animationTrigger = sup('animation-trigger', 'none'); r.timelineTriggerName = sup('timeline-trigger-name', '--t'); r.triggerScope = sup('trigger-scope', 'all');
    r.baseSelect = sup('appearance', 'base-select'); r.pickerSelect = sel('::picker(select)');
    r.caretShape = sup('caret-shape', 'block'); r.caretAnimation = sup('caret-animation', 'manual');
    r.focusgroupProp = 'focusgroup' in HTMLElement.prototype;
    r.rowRule = sup('row-rule', '1px solid red'); r.columnRuleInset = sup('column-rule-inset', '2px'); r.gapRulePaintOrder = sup('gap-rule-paint-order', 'row-over-column') || sup('rule-paint-order', 'row-over-column');
    r.autocorrectProp = 'autocorrect' in HTMLElement.prototype;
    r.windowDrag = sup('window-drag', 'move'); r.appRegion = sup('app-region', 'drag'); r.webkitAppRegion = sup('-webkit-app-region', 'drag');
    r.temporal = typeof Temporal; r.sanitizer = typeof Sanitizer; r.setHTML = 'setHTML' in Element.prototype;
    r.languageModel = typeof LanguageModel; r.summarizer = typeof Summarizer; r.translator = typeof Translator;
    r.cpuPerformance = 'cpuPerformance' in navigator; r.deviceMemory = navigator.deviceMemory; r.hardwareConcurrency = navigator.hardwareConcurrency;
    r.publicKeyCredential = typeof PublicKeyCredential;
    try { r.uvpaa = await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable(); } catch (e) { r.uvpaa = 'threw ' + e.name + ': ' + e.message; }
    try {
      const ac = new AbortController(); setTimeout(() => ac.abort(), 4000);
      await navigator.credentials.create({ signal: ac.signal, publicKey: { rp: { name: 'probe' }, user: { id: new Uint8Array([1,2,3,4]), name: 'probe', displayName: 'probe' }, challenge: new Uint8Array(32), pubKeyCredParams: [{ type: 'public-key', alg: -7 }], authenticatorSelection: { authenticatorAttachment: 'platform', userVerification: 'required' }, timeout: 3000 } });
      r.webauthnCreate = 'resolved';
    } catch (e) { r.webauthnCreate = e.name + ': ' + e.message; }
    r.wakeLock = 'wakeLock' in navigator; r.scheduler = typeof scheduler; r.navigatorClipboard = typeof navigator.clipboard;
    r.reducedTransparency = matchMedia('(prefers-reduced-transparency: reduce)').media; r.forcedColors = matchMedia('(forced-colors: active)').media;
    r.scrollTimeline = typeof ScrollTimeline; r.viewTimeline = typeof ViewTimeline; r.animationTimelineView = sup('animation-timeline', 'view()');
    r.textWrapPretty = sup('text-wrap', 'pretty'); r.fieldSizing = sup('field-sizing', 'content'); r.interpolateSize = sup('interpolate-size', 'allow-keywords'); r.startingStyle = rule('@starting-style { div { opacity: 0 } }');
    r.scrollStateContainer = sup('container-type', 'scroll-state'); r.readingFlow = sup('reading-flow', 'grid-rows'); r.cornerShape = sup('corner-shape', 'squircle');
    r.sibIndex = sup('width', 'calc(sibling-index() * 1px)'); r.scrollMarker = sel('::scroll-marker'); r.dialogClosedby = 'closedBy' in HTMLDialogElement.prototype; r.commandfor = 'commandForElement' in HTMLButtonElement.prototype;
    r.highlightAPI = typeof Highlight; r.closeWatcher = typeof CloseWatcher; r.moveBefore = 'moveBefore' in Element.prototype;
    r.dynamicRangeLimit = sup('dynamic-range-limit', 'standard'); r.dynamicRangeHigh = matchMedia('(dynamic-range: high)').matches; r.videoDynamicRange = matchMedia('(video-dynamic-range: high)').media;
    r.eyeDropper = typeof EyeDropper; r.launchQueue = typeof launchQueue; r.fileSystemAccess = typeof showOpenFilePicker; r.webShare = typeof navigator.share; r.inkEnhancement = 'ink' in navigator; r.virtualKeyboard = 'virtualKeyboard' in navigator; r.handwriting = 'createHandwritingRecognizer' in navigator; r.editContext = typeof EditContext; r.windowControlsOverlay = 'windowControlsOverlay' in navigator; r.getScreenDetails = typeof getScreenDetails; r.idleDetector = typeof IdleDetector; r.documentPiP = typeof documentPictureInPicture; r.webLocks = 'locks' in navigator; r.userActivation = 'userActivation' in navigator; r.keyboardLock = 'keyboard' in navigator; r.badging = 'setAppBadge' in navigator; r.contactPicker = 'contacts' in navigator; r.serial = 'serial' in navigator; r.hid = 'hid' in navigator; r.usb = 'usb' in navigator; r.bluetooth = 'bluetooth' in navigator; r.barcodeDetector = typeof BarcodeDetector; r.textDetector = typeof TextDetector; r.speechRecognition = typeof webkitSpeechRecognition; r.speechSynthesis = typeof speechSynthesis; r.mediaSession = 'mediaSession' in navigator;
    return r;
  })()`;
  try { out.renderer = await win.webContents.executeJavaScript(js, true); } catch (e) { out.rendererError = String(e); }
  done(0);
});
