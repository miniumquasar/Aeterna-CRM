(async () => {
  const P = {}
  const sup = (s) => { try { return CSS.supports(s) } catch (e) { return 'err' } }
  P.css = {
    'anchor-name': sup('anchor-name: --a'),
    'position-try-fallbacks': sup('position-try-fallbacks: flip-block'),
    'position-area': sup('position-area: top'),
    'field-sizing': sup('field-sizing: content'),
    'appearance: base-select': sup('appearance: base-select'),
    'container-type: scroll-state': sup('container-type: scroll-state'),
    'text-wrap: pretty': sup('text-wrap: pretty'),
    'text-box-trim': sup('text-box-trim: trim-both'),
    'text-box-edge': sup('text-box-edge: cap alphabetic'),
    'content-visibility': sup('content-visibility: auto'),
    'contain-intrinsic-size auto': sup('contain-intrinsic-size: auto 40px'),
    'dynamic-range-limit standard': sup('dynamic-range-limit: standard'),
    'color(rec2100-pq)': sup('color: color(rec2100-pq 0.5 0.5 0.5)'),
    'color(rec2100-linear)': sup('color: color(rec2100-linear 0.5 0.5 0.5)'),
    'color-hdr()': sup('color: color-hdr(white, color(rec2100-linear 2 2 2), 2)'),
    'color(display-p3)': sup('color: color(display-p3 1 0 0)'),
    'oklch': sup('color: oklch(0.6 0.2 30)'),
    'scrollbar-color': sup('scrollbar-color: red blue'),
    'scrollbar-width thin': sup('scrollbar-width: thin'),
    'AccentColor': sup('color: AccentColor'),
    'forced-color-adjust': sup('forced-color-adjust: none'),
    'touch-action: handwriting': sup('touch-action: handwriting'),
    'touch-action: manipulation': sup('touch-action: manipulation'),
    'font-smooth': sup('font-smooth: always'),
    'overscroll-behavior': sup('overscroll-behavior: contain'),
    'interpolate-size': sup('interpolate-size: allow-keywords'),
    'view-transition-name': sup('view-transition-name: a'),
    '@page margin box (selector)': sup('selector(::picker(select))'),
    'text-size-adjust': sup('text-size-adjust: 100%'),
    'zoom': sup('zoom: 1.2')
  }
  const mq = (q) => { const m = matchMedia(q); return { media: m.media, matches: m.matches } }
  P.media = {
    forcedColors: mq('(forced-colors: active)'),
    prefersContrastMore: mq('(prefers-contrast: more)'),
    prefersContrastCustom: mq('(prefers-contrast: custom)'),
    invertedColors: mq('(inverted-colors: none)'),
    dynamicRangeHigh: mq('(dynamic-range: high)'),
    videoDynamicRange: mq('(video-dynamic-range: high)'),
    colorGamutP3: mq('(color-gamut: p3)'),
    anyPointerCoarse: mq('(any-pointer: coarse)'),
    hover: mq('(hover: hover)'),
    wco: mq('(display-mode: window-controls-overlay)'),
    reducedTransparency: mq('(prefers-reduced-transparency: reduce)'),
    reducedData: mq('(prefers-reduced-data: reduce)'),
    update: mq('(update: fast)')
  }
  const has = (o, k) => { try { return k in o } catch (e) { return 'err' } }
  P.globals = {
    share: has(navigator, 'share'), canShare: has(navigator, 'canShare'),
    ml: has(navigator, 'ml'),
    LanguageModel: typeof self.LanguageModel, Summarizer: typeof self.Summarizer, Translator: typeof self.Translator,
    LanguageDetector: typeof self.LanguageDetector, Writer: typeof self.Writer, Rewriter: typeof self.Rewriter, Proofreader: typeof self.Proofreader,
    PressureObserver: typeof self.PressureObserver, deviceMemory: navigator.deviceMemory, hardwareConcurrency: navigator.hardwareConcurrency,
    getBattery: typeof navigator.getBattery, schedulerYield: typeof (self.scheduler && scheduler.yield), postTask: typeof (self.scheduler && scheduler.postTask),
    entryTypes: PerformanceObserver.supportedEntryTypes,
    highlights: !!(self.CSS && CSS.highlights), Highlight: typeof self.Highlight,
    closedBy: has(HTMLDialogElement.prototype, 'closedBy'), requestClose: has(HTMLDialogElement.prototype, 'requestClose'),
    commandForElement: has(HTMLButtonElement.prototype, 'commandForElement'), interestForElement: has(HTMLButtonElement.prototype, 'interestForElement'),
    CloseWatcher: typeof self.CloseWatcher, popover: has(HTMLElement.prototype, 'popover'),
    virtualKeyboard: has(navigator, 'virtualKeyboard'), setAppBadge: has(navigator, 'setAppBadge'),
    speechSynthesis: typeof self.speechSynthesis, SpeechRecognition: typeof (self.SpeechRecognition || self.webkitSpeechRecognition),
    pdfViewerEnabled: navigator.pdfViewerEnabled, EyeDropper: typeof self.EyeDropper, documentPictureInPicture: has(self, 'documentPictureInPicture'),
    BarcodeDetector: typeof self.BarcodeDetector, Temporal: typeof self.Temporal,
    handwritingAttr: has(HTMLElement.prototype, 'handwriting'), windowControlsOverlay: has(navigator, 'windowControlsOverlay'),
    wcoVisible: navigator.windowControlsOverlay ? navigator.windowControlsOverlay.visible : null,
    EditContext: typeof self.EditContext, showOpenFilePicker: typeof self.showOpenFilePicker, showSaveFilePicker: typeof self.showSaveFilePicker,
    getScreenDetails: typeof self.getScreenDetails, isSecureContext, crossOriginIsolated, origin: location.origin,
    uaDataPlatform: navigator.userAgentData && navigator.userAgentData.platform,
    devicePosture: has(navigator, 'devicePosture'), viewportSegments: has(self, 'viewport') ? 'yes' : 'no',
    connection: has(navigator, 'connection'), onLine: navigator.onLine,
    getInstalledRelatedApps: has(navigator, 'getInstalledRelatedApps'), launchQueue: has(self, 'launchQueue')
  }
  P.textScaleWidth = getComputedStyle(document.getElementById('ts')).width
  P.titlebarAreaWidth = getComputedStyle(document.getElementById('tb')).width
  try { P.lmAvail = self.LanguageModel ? await LanguageModel.availability() : null } catch (e) { P.lmAvail = 'err:' + e }
  try { P.sumAvail = self.Summarizer ? await Summarizer.availability() : null } catch (e) { P.sumAvail = 'err:' + e }
  try { P.voices = speechSynthesis.getVoices().length } catch (e) { P.voices = 'err' }
  try {
    await navigator.credentials.create({ publicKey: { challenge: new Uint8Array(16), rp: { name: 'x' }, user: { id: new Uint8Array(8), name: 'u', displayName: 'u' }, pubKeyCredParams: [{ type: 'public-key', alg: -7 }], timeout: 2000 } })
    P.webauthn = 'resolved'
  } catch (e) { P.webauthn = e.name + ': ' + e.message }
  try { P.uvpaa = await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable() } catch (e) { P.uvpaa = 'err:' + e }
  try { await WebAssembly.compile(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0])); P.wasm = 'compiled' } catch (e) { P.wasm = e.name + ': ' + e.message }
  try { const b = await navigator.getBattery(); P.battery = { charging: b.charging, level: b.level } } catch (e) { P.battery = 'err:' + e }
  try {
    const po = new PressureObserver(() => {})
    await po.observe('cpu'); P.pressure = 'observing'; po.disconnect()
  } catch (e) { P.pressure = e.name + ': ' + e.message }
  try { await navigator.share({ text: 'x' }); P.shareCall = 'ok' } catch (e) { P.shareCall = e.name + ': ' + e.message }
  try { await navigator.setAppBadge(3); P.badge = 'resolved' } catch (e) { P.badge = e.name + ': ' + e.message }
  try { P.wcoRect = navigator.windowControlsOverlay && JSON.stringify(navigator.windowControlsOverlay.getTitlebarAreaRect()) } catch (e) { P.wcoRect = 'err' }
  document.getElementById('pastebox').addEventListener('paste', (e) => {
    const dt = e.clipboardData
    window.__paste = { types: Array.from(dt.types), files: Array.from(dt.files).map((f) => f.type + ':' + f.size), html: dt.getData('text/html').slice(0, 80) }
  })
  window.__probe = P
})()
