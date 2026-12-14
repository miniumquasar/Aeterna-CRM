// Probe of the repository's own Electron (Linux build) for web-platform API presence.
// Mirrors the app: aeterna://app/ privileged scheme, the same CSP header, sandbox, contextIsolation.
// Run: xvfb-run -a <electron> --no-sandbox probe.js [deny|allow]
const { app, BrowserWindow, protocol, session } = require('electron')
const mode = process.argv.find((a) => a === 'allow' || a === 'deny') || 'deny'

const CSP =
  "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; media-src 'self' blob:; object-src 'none'; base-uri 'none'; form-action 'none'; frame-src 'none'; worker-src 'self' blob:"

app.commandLine.appendSwitch('lang', 'en-GB')
protocol.registerSchemesAsPrivileged([{ scheme: 'aeterna', privileges: { standard: true, secure: true, supportFetchAPI: true, codeCache: true } }])

const PAGE = `<!doctype html><html lang="en-GB"><head><meta charset="utf-8"><title>probe</title></head><body><div id="t"></div><input id="i"><dialog id="d"></dialog><button id="b"></button><script src="probe-page.js"></script></body></html>`

const PAGE_JS = String.raw`
window.__probe = async function () {
  const out = {}
  const sup = (p, v) => { try { return CSS.supports(p, v) } catch (e) { return 'err' } }
  const supSel = (s) => { try { return CSS.supports('selector(' + s + ')') } catch (e) { return 'err' } }
  const mm = (q) => { try { const m = matchMedia(q); return m.media === 'not all' ? 'unknown-query' : m.matches } catch (e) { return 'err' } }
  out.ua = navigator.userAgent
  out.isSecureContext = isSecureContext
  out.crossOriginIsolated = crossOriginIsolated
  out.origin = location.origin
  out.css = {
    'color(display-p3)': sup('color', 'color(display-p3 1 0 0)'),
    'oklch': sup('color', 'oklch(60% 0.2 20)'),
    'color-mix': sup('color', 'color-mix(in oklch, red 50%, blue)'),
    'relative colour': sup('color', 'oklch(from red l c h / 0.5)'),
    'light-dark()': sup('color', 'light-dark(white, black)'),
    'color(rec2100-pq)': sup('color', 'color(rec2100-pq 0.5 0.5 0.5)'),
    'color(rec2100-linear)': sup('color', 'color(rec2100-linear 0.5 0.5 0.5)'),
    'color-hdr()': sup('color', 'color-hdr(red 0%, blue 100%)'),
    'dynamic-range-limit': sup('dynamic-range-limit', 'standard'),
    'dynamic-range-limit constrained': sup('dynamic-range-limit', 'constrained'),
    'AccentColor': sup('color', 'AccentColor'),
    'AccentColorText': sup('color', 'AccentColorText'),
    'accent-color': sup('accent-color', 'red'),
    'forced-color-adjust: preserve-parent-color': sup('forced-color-adjust', 'preserve-parent-color'),
    'SelectedItem': sup('color', 'SelectedItem'),
    'scrollbar-width': sup('scrollbar-width', 'thin'),
    'scrollbar-color': sup('scrollbar-color', 'red blue'),
    'scrollbar-gutter': sup('scrollbar-gutter', 'stable both-edges'),
    'overscroll-behavior': sup('overscroll-behavior', 'contain'),
    'scroll-snap-type': sup('scroll-snap-type', 'y mandatory'),
    'field-sizing': sup('field-sizing', 'content'),
    'text-wrap: balance': sup('text-wrap', 'balance'),
    'text-wrap: pretty': sup('text-wrap', 'pretty'),
    'text-box-trim': sup('text-box-trim', 'trim-both'),
    'text-box-edge': sup('text-box-edge', 'cap alphabetic'),
    'anchor-name': sup('anchor-name', '--a'),
    'position-area': sup('position-area', 'top'),
    'position-try-fallbacks': sup('position-try-fallbacks', 'flip-block'),
    'anchor-scope': sup('anchor-scope', 'all'),
    'container-type: inline-size': sup('container-type', 'inline-size'),
    'container-type: scroll-state': sup('container-type', 'scroll-state'),
    'content-visibility': sup('content-visibility', 'auto'),
    'contain-intrinsic-size auto': sup('contain-intrinsic-size', 'auto 44px'),
    'corner-shape': sup('corner-shape', 'squircle'),
    'interpolate-size': sup('interpolate-size', 'allow-keywords'),
    'caret-color': sup('caret-color', 'red'),
    'caret-shape': sup('caret-shape', 'block'),
    'caret-animation': sup('caret-animation', 'manual'),
    'appearance: base-select': sup('appearance', 'base-select'),
    'reading-flow': sup('reading-flow', 'flex-visual'),
    'text-size-adjust': sup('text-size-adjust', '100%'),
    'font-size-adjust': sup('font-size-adjust', 'ex-height 0.5'),
    'font-variant-numeric tabular': sup('font-variant-numeric', 'tabular-nums slashed-zero'),
    'font-optical-sizing': sup('font-optical-sizing', 'auto'),
    'font-variant-emoji': sup('font-variant-emoji', 'emoji'),
    'hanging-punctuation': sup('hanging-punctuation', 'first'),
    'text-spacing-trim': sup('text-spacing-trim', 'space-all'),
    'zoom': sup('zoom', '1.5'),
    'view-transition-name': sup('view-transition-name', 'x'),
    'view-transition-class': sup('view-transition-class', 'x'),
    'transition-behavior': sup('transition-behavior', 'allow-discrete'),
    'animation-timeline: scroll()': sup('animation-timeline', 'scroll()'),
    'animation-timeline: view()': sup('animation-timeline', 'view()'),
    'timeline-trigger': sup('timeline-trigger', '--t view()'),
    'scroll-marker-group': sup('scroll-marker-group', 'after'),
    'scroll-initial-target': sup('scroll-initial-target', 'nearest'),
    'overflow: clip': sup('overflow', 'clip'),
    'touch-action: pan-x pinch-zoom': sup('touch-action', 'pan-x pinch-zoom'),
    'touch-action: handwriting?': sup('touch-action', 'handwriting'),
    'app-region': sup('app-region', 'drag'),
    '-webkit-app-region': sup('-webkit-app-region', 'drag'),
    'backdrop-filter': sup('backdrop-filter', 'blur(2px)'),
    'text-decoration-skip-ink': sup('text-decoration-skip-ink', 'auto'),
    'print-color-adjust': sup('print-color-adjust', 'exact'),
    'page: named': sup('page', 'wide'),
    'break-inside': sup('break-inside', 'avoid-page'),
    'field-sizing selects': sup('field-sizing', 'fixed'),
    'user-select: contain?': sup('user-select', 'contain'),
    'overlay': sup('overlay', 'auto'),
    'sibling-index()': sup('width', 'calc(sibling-index() * 1px)'),
    'if()': sup('width', 'if(style(--a: 1): 1px; else: 2px)'),
    'attr() typed': sup('width', 'attr(data-w px, 3px)'),
    'shape()': sup('clip-path', 'shape(from 0 0, line to 10px 10px)'),
    'progress()': sup('width', 'calc(progress(5px, 0px, 10px) * 1px)'),
    'calc-size()': sup('height', 'calc-size(auto, size)'),
    'text-autospace': sup('text-autospace', 'normal'),
    'dynamic viewport': sup('height', '100dvh'),
    'linear() easing': sup('transition-timing-function', 'linear(0, 0.5 50%, 1)'),
    'scrollbar-width none': sup('scrollbar-width', 'none'),
    'overscroll-behavior none': sup('overscroll-behavior', 'none'),
    'scroll-timeline': sup('scroll-timeline-name', '--x'),
    'font-palette': sup('font-palette', 'dark'),
    'font-synthesis-weight': sup('font-synthesis-weight', 'none'),
    'text-rendering': sup('text-rendering', 'optimizeLegibility'),
    'font-smooth': sup('font-smooth', 'always'),
    '-webkit-font-smoothing': sup('-webkit-font-smoothing', 'antialiased'),
    'ruby-align': sup('ruby-align', 'center'),
    'box-decoration-break': sup('box-decoration-break', 'clone'),
    'margin-trim': sup('margin-trim', 'block'),
    'align-content block': sup('align-content', 'center'),
    'gap decorations column-rule-break': sup('column-rule-break', 'intersection'),
    'scroll-target-group': sup('scroll-target-group', 'auto'),
    'interactivity': sup('interactivity', 'inert'),
  }
  out.selectors = {
    ':has()': supSel(':has(a)'),
    ':user-invalid': supSel(':user-invalid'),
    ':popover-open': supSel(':popover-open'),
    '::backdrop': supSel('::backdrop'),
    '::highlight(x)': supSel('::highlight(x)'),
    '::spelling-error': supSel('::spelling-error'),
    '::search-text': supSel('::search-text'),
    '::target-text': supSel('::target-text'),
    '::picker(select)': supSel('::picker(select)'),
    '::details-content': supSel('::details-content'),
    '::scroll-button(up)': supSel('::scroll-button(up)'),
    '::scroll-marker': supSel('::scroll-marker'),
    ':open': supSel(':open'),
    ':focus-visible': supSel(':focus-visible'),
    '::view-transition-group(*)': supSel('::view-transition-group(*)'),
    ':has-slotted': supSel(':has-slotted'),
    ':interest-source': supSel(':interest-source'),
    '::checkmark': supSel('::checkmark'),
    '::picker-icon': supSel('::picker-icon'),
    ':state(x)': supSel(':state(x)'),
    '::column': supSel('::column'),
    ':target-current': supSel(':target-current'),
  }
  out.cssRules = {
    CSSScopeRule: typeof CSSScopeRule,
    CSSContainerRule: typeof CSSContainerRule,
    CSSPropertyRule: typeof CSSPropertyRule,
    CSSLayerBlockRule: typeof CSSLayerBlockRule,
    CSSStartingStyleRule: typeof CSSStartingStyleRule,
    CSSPositionTryRule: typeof CSSPositionTryRule,
    CSSViewTransitionRule: typeof CSSViewTransitionRule,
    CSSMarginRule: typeof CSSMarginRule,
    CSSPageRule: typeof CSSPageRule,
    CSSFunctionRule: typeof CSSFunctionRule,
    CSSNestedDeclarations: typeof CSSNestedDeclarations,
    'CSS.registerProperty': typeof CSS.registerProperty,
    'CSS.highlights': typeof CSS.highlights,
    Highlight: typeof Highlight,
    'CSS.paintWorklet': typeof CSS.paintWorklet,
  }
  // env() variables: an unknown env() uses the fallback.
  const envProbe = (name, fallback, unit) => {
    const el = document.getElementById('t')
    el.style.width = unit ? 'env(' + name + ', ' + fallback + ')' : 'calc(env(' + name + ', ' + fallback + ') * 1px)'
    const w = getComputedStyle(el).width
    el.style.width = ''
    return w
  }
  out.env = {
    'titlebar-area-x (fallback 77px)': envProbe('titlebar-area-x', '77px', true),
    'titlebar-area-width (fallback 77px)': envProbe('titlebar-area-width', '77px', true),
    'titlebar-area-height (fallback 77px)': envProbe('titlebar-area-height', '77px', true),
    'keyboard-inset-height (fallback 77px)': envProbe('keyboard-inset-height', '77px', true),
    'preferred-text-scale (fallback 77)': envProbe('preferred-text-scale', '77', false),
    'safe-area-inset-top (fallback 77px)': envProbe('safe-area-inset-top', '77px', true),
    'safe-area-max-inset-bottom (fallback 77px)': envProbe('safe-area-max-inset-bottom', '77px', true),
    'viewport-segment-width 0 0 (fallback 77px)': envProbe('viewport-segment-width 0 0', '77px', true),
    'bogus-name (fallback 77px)': envProbe('bogus-name-xyz', '77px', true),
  }
  out.media = {}
  for (const q of ['(color-gamut: srgb)', '(color-gamut: p3)', '(color-gamut: rec2020)', '(dynamic-range: high)', '(dynamic-range: standard)', '(video-dynamic-range: high)',
    '(forced-colors: active)', '(forced-colors: none)', '(prefers-contrast: more)', '(prefers-contrast: less)', '(prefers-contrast: custom)', '(prefers-contrast: no-preference)',
    '(prefers-reduced-transparency: reduce)', '(prefers-reduced-motion: reduce)', '(prefers-reduced-data: reduce)', '(inverted-colors: inverted)', '(inverted-colors: none)',
    '(hover: hover)', '(hover: none)', '(pointer: fine)', '(pointer: coarse)', '(pointer: none)', '(any-hover: hover)', '(any-pointer: coarse)', '(any-pointer: fine)',
    '(display-mode: window-controls-overlay)', '(display-mode: standalone)', '(display-mode: browser)', '(display-mode: picture-in-picture)',
    '(prefers-color-scheme: dark)', '(update: fast)', '(scripting: enabled)', '(overflow-block: scroll)', '(resolution >= 2dppx)', '(color: 8)', '(color >= 10)', '(monochrome)',
    '(device-posture: continuous)', '(horizontal-viewport-segments: 1)', '(prefers-reduced-motion: no-preference)', '(scan: progressive)', '(grid: 0)', '(nav-controls: back)',
    '(prefers-online: online)', '(environment-blending: opaque)', '(shape: rect)']) out.media[q] = mm(q)
  const has = (o, k) => { try { return k in o } catch (e) { return 'err' } }
  out.globals = {
    'navigator.windowControlsOverlay': has(navigator, 'windowControlsOverlay'),
    'windowControlsOverlay.visible': navigator.windowControlsOverlay ? navigator.windowControlsOverlay.visible : null,
    'windowControlsOverlay.rect': navigator.windowControlsOverlay ? JSON.stringify(navigator.windowControlsOverlay.getTitlebarAreaRect()) : null,
    'navigator.keyboard': has(navigator, 'keyboard'),
    'keyboard.getLayoutMap': navigator.keyboard ? typeof navigator.keyboard.getLayoutMap : null,
    'keyboard.lock': navigator.keyboard ? typeof navigator.keyboard.lock : null,
    'navigator.virtualKeyboard': has(navigator, 'virtualKeyboard'),
    'EditContext': typeof EditContext,
    'navigator.ink': has(navigator, 'ink'),
    'ink.requestPresenter': navigator.ink ? typeof navigator.ink.requestPresenter : null,
    'getCoalescedEvents': typeof PointerEvent.prototype.getCoalescedEvents,
    'getPredictedEvents': typeof PointerEvent.prototype.getPredictedEvents,
    'PointerEvent.altitudeAngle': has(PointerEvent.prototype, 'altitudeAngle'),
    'PointerEvent.twist': has(PointerEvent.prototype, 'twist'),
    'PointerEvent.persistentDeviceId': has(PointerEvent.prototype, 'persistentDeviceId'),
    'pointerrawupdate': has(window, 'onpointerrawupdate'),
    'navigator.maxTouchPoints': navigator.maxTouchPoints,
    'ontouchstart': has(window, 'ontouchstart'),
    'TouchEvent': typeof TouchEvent,
    'HTMLElement.handwriting': has(HTMLElement.prototype, 'handwriting'),
    'navigator.gpu': has(navigator, 'gpu'),
    'navigator.ml': has(navigator, 'ml'),
    'WebAssembly': typeof WebAssembly,
    'SharedArrayBuffer': typeof SharedArrayBuffer,
    'Atomics.waitAsync': typeof Atomics.waitAsync,
    'OffscreenCanvas': typeof OffscreenCanvas,
    'VideoDecoder': typeof VideoDecoder,
    'ImageDecoder': typeof ImageDecoder,
    'VideoEncoder': typeof VideoEncoder,
    'PressureObserver': typeof PressureObserver,
    'PressureObserver.knownSources': typeof PressureObserver !== 'undefined' ? JSON.stringify(PressureObserver.knownSources) : null,
    'navigator.getBattery': typeof navigator.getBattery,
    'scheduler': typeof scheduler,
    'scheduler.postTask': typeof scheduler !== 'undefined' ? typeof scheduler.postTask : null,
    'scheduler.yield': typeof scheduler !== 'undefined' ? typeof scheduler.yield : null,
    'navigator.scheduling.isInputPending': navigator.scheduling ? typeof navigator.scheduling.isInputPending : null,
    'PerformanceLongAnimationFrameTiming': typeof PerformanceLongAnimationFrameTiming,
    'PerformanceObserver.supportedEntryTypes': JSON.stringify(PerformanceObserver.supportedEntryTypes),
    'hardwareConcurrency': navigator.hardwareConcurrency,
    'deviceMemory': navigator.deviceMemory,
    'LanguageModel': typeof LanguageModel,
    'Summarizer': typeof Summarizer,
    'Translator': typeof Translator,
    'LanguageDetector': typeof LanguageDetector,
    'Writer': typeof Writer,
    'Rewriter': typeof Rewriter,
    'Proofreader': typeof Proofreader,
    'navigator.storage.getDirectory': navigator.storage ? typeof navigator.storage.getDirectory : null,
    'showOpenFilePicker': typeof showOpenFilePicker,
    'showSaveFilePicker': typeof showSaveFilePicker,
    'showDirectoryPicker': typeof showDirectoryPicker,
    'CompressionStream': typeof CompressionStream,
    'Temporal': typeof Temporal,
    'Intl.DurationFormat': typeof Intl.DurationFormat,
    'Intl.Segmenter': typeof Intl.Segmenter,
    'Intl.ListFormat': typeof Intl.ListFormat,
    'Intl.RelativeTimeFormat': typeof Intl.RelativeTimeFormat,
    'Intl.NumberFormat.formatRange': typeof Intl.NumberFormat.prototype.formatRange,
    'Intl.Locale.getWeekInfo': typeof Intl.Locale.prototype.getWeekInfo,
    'document.startViewTransition': typeof document.startViewTransition,
    'Element.startViewTransition': typeof Element.prototype.startViewTransition,
    'popover': has(HTMLElement.prototype, 'popover'),
    'dialog.closedBy': has(HTMLDialogElement.prototype, 'closedBy'),
    'dialog.requestClose': typeof HTMLDialogElement.prototype.requestClose,
    'button.commandForElement': has(HTMLButtonElement.prototype, 'commandForElement'),
    'button.interestForElement': has(HTMLButtonElement.prototype, 'interestForElement'),
    'a.interestForElement': has(HTMLAnchorElement.prototype, 'interestForElement'),
    'details.name': has(HTMLDetailsElement.prototype, 'name'),
    'onbeforematch (hidden=until-found)': has(HTMLElement.prototype, 'onbeforematch'),
    'CloseWatcher': typeof CloseWatcher,
    'Element.moveBefore': typeof Element.prototype.moveBefore,
    'input.showPicker': typeof HTMLInputElement.prototype.showPicker,
    'select.showPicker': typeof HTMLSelectElement.prototype.showPicker,
    'HTMLSelectedContentElement': typeof HTMLSelectedContentElement,
    'speechSynthesis': has(window, 'speechSynthesis'),
    'SpeechRecognition': typeof SpeechRecognition,
    'webkitSpeechRecognition': typeof webkitSpeechRecognition,
    'SpeechRecognition.available': typeof SpeechRecognition !== 'undefined' ? typeof SpeechRecognition.available : (typeof webkitSpeechRecognition !== 'undefined' ? typeof webkitSpeechRecognition.available : null),
    'PublicKeyCredential': typeof PublicKeyCredential,
    'navigator.credentials': has(navigator, 'credentials'),
    'navigator.share': typeof navigator.share,
    'navigator.canShare': typeof navigator.canShare,
    'navigator.setAppBadge': typeof navigator.setAppBadge,
    'Notification': typeof Notification,
    'Notification.permission': typeof Notification !== 'undefined' ? Notification.permission : null,
    'navigator.clipboard.read': navigator.clipboard ? typeof navigator.clipboard.read : null,
    'navigator.clipboard.write': navigator.clipboard ? typeof navigator.clipboard.write : null,
    'ClipboardItem.supports': typeof ClipboardItem !== 'undefined' ? typeof ClipboardItem.supports : null,
    'ClipboardItem.supports(text/html)': typeof ClipboardItem !== 'undefined' && ClipboardItem.supports ? ClipboardItem.supports('text/html') : null,
    'ClipboardItem.supports(image/png)': typeof ClipboardItem !== 'undefined' && ClipboardItem.supports ? ClipboardItem.supports('image/png') : null,
    'ClipboardItem.supports(image/svg+xml)': typeof ClipboardItem !== 'undefined' && ClipboardItem.supports ? ClipboardItem.supports('image/svg+xml') : null,
    'ClipboardItem.supports(web text/csv)': typeof ClipboardItem !== 'undefined' && ClipboardItem.supports ? ClipboardItem.supports('web text/csv') : null,
    'ClipboardItem.supports(text/csv)': typeof ClipboardItem !== 'undefined' && ClipboardItem.supports ? ClipboardItem.supports('text/csv') : null,
    'onclipboardchange': has(navigator.clipboard || {}, 'onclipboardchange'),
    'navigator.wakeLock': has(navigator, 'wakeLock'),
    'IdleDetector': typeof IdleDetector,
    'getScreenDetails': typeof getScreenDetails,
    'screen.isExtended': screen.isExtended,
    'queryLocalFonts': typeof queryLocalFonts,
    'documentPictureInPicture': has(window, 'documentPictureInPicture'),
    'navigator.mediaDevices': has(navigator, 'mediaDevices'),
    'navigator.hid': has(navigator, 'hid'),
    'navigator.serial': has(navigator, 'serial'),
    'navigator.usb': has(navigator, 'usb'),
    'navigator.bluetooth': has(navigator, 'bluetooth'),
    'EyeDropper': typeof EyeDropper,
    'navigator.pdfViewerEnabled': navigator.pdfViewerEnabled,
    'navigator.plugins.length': navigator.plugins.length,
    'navigator.userAgentData': has(navigator, 'userAgentData'),
    'navigator.locks': has(navigator, 'locks'),
    'navigator.devicePosture': has(navigator, 'devicePosture'),
    'navigator.language': navigator.language,
    'navigator.languages': JSON.stringify(navigator.languages),
    'devicePixelRatio': devicePixelRatio,
    'screen.colorDepth': screen.colorDepth,
    'document.caretPositionFromPoint': typeof document.caretPositionFromPoint,
    'Element.checkVisibility': typeof Element.prototype.checkVisibility,
    'navigator.login': has(navigator, 'login'),
    'IdentityCredential': typeof IdentityCredential,
    'DigitalCredential': typeof DigitalCredential,
    'launchQueue': has(window, 'launchQueue'),
    'navigator.getInstalledRelatedApps': typeof navigator.getInstalledRelatedApps,
    'HIDDevice': typeof HIDDevice,
    'BarcodeDetector': typeof BarcodeDetector,
    'TextDetector': typeof TextDetector,
    'FaceDetector': typeof FaceDetector,
    'navigator.mediaSession': has(navigator, 'mediaSession'),
    'navigator.vibrate': typeof navigator.vibrate,
    'Gamepad haptics': typeof GamepadHapticActuator,
    'navigator.contacts': has(navigator, 'contacts'),
    'ContentIndex': typeof ContentIndex,
    'PaymentRequest': typeof PaymentRequest,
    'structuredClone': typeof structuredClone,
    'Sanitizer': typeof Sanitizer,
    'Element.setHTML': typeof Element.prototype.setHTML,
    'trustedTypes': has(window, 'trustedTypes'),
    'navigation': has(window, 'navigation'),
    'URLPattern': typeof URLPattern,
    'Observable': typeof Observable,
    'ViewTransition': typeof ViewTransition,
    'ScrollTimeline': typeof ScrollTimeline,
    'navigator.windowControlsOverlay.ongeometrychange': navigator.windowControlsOverlay ? has(navigator.windowControlsOverlay, 'ongeometrychange') : null,
    'HTMLInputElement.webkitdirectory': has(HTMLInputElement.prototype, 'webkitdirectory'),
    'DataTransferItem.getAsFileSystemHandle': typeof DataTransferItem !== 'undefined' ? typeof DataTransferItem.prototype.getAsFileSystemHandle : null,
    'FileSystemObserver': typeof FileSystemObserver,
    'FileSystemSyncAccessHandle': typeof FileSystemSyncAccessHandle,
    'document.requestStorageAccess': typeof document.requestStorageAccess,
    'navigator.storage.persist': navigator.storage ? typeof navigator.storage.persist : null,
    'Performance.measureUserAgentSpecificMemory': typeof performance.measureUserAgentSpecificMemory,
    'ReportingObserver': typeof ReportingObserver,
    'crashReport': has(window, 'crashReport'),
    'AudioContext': typeof AudioContext,
    'MediaRecorder': typeof MediaRecorder,
    'ImageCapture': typeof ImageCapture,
    'MediaStreamTrackProcessor': typeof MediaStreamTrackProcessor,
    'HTMLCanvasElement.configureHighDynamicRange': typeof HTMLCanvasElement.prototype.configureHighDynamicRange,
    'navigator.epubReadingSystem': has(navigator, 'epubReadingSystem'),
    'SpeechSynthesisUtterance': typeof SpeechSynthesisUtterance,
    'WebTransport': typeof WebTransport,
    'RTCPeerConnection': typeof RTCPeerConnection,
    'USB': typeof USB,
    'Serial': typeof Serial,
    'HID': typeof HID,
    'XRSystem': typeof XRSystem,
    'Sensor Accelerometer': typeof Accelerometer,
    'AmbientLightSensor': typeof AmbientLightSensor,
    'DeviceOrientationEvent': typeof DeviceOrientationEvent,
    'Geolocation': has(navigator, 'geolocation'),
    'NDEFReader': typeof NDEFReader,
    'navigator.presentation': has(navigator, 'presentation'),
    'RemotePlayback': typeof RemotePlayback,
    'PictureInPictureWindow': typeof PictureInPictureWindow,
    'navigator.connection': has(navigator, 'connection'),
    'navigator.onLine': navigator.onLine,
    'Web Locks': has(navigator, 'locks'),
    'BroadcastChannel': typeof BroadcastChannel,
    'Worker': typeof Worker,
    'SharedWorker': typeof SharedWorker,
    'ServiceWorker': has(navigator, 'serviceWorker'),
    'indexedDB': has(window, 'indexedDB'),
    'crypto.subtle': typeof crypto.subtle,
    'crypto.randomUUID': typeof crypto.randomUUID,
    'Ed25519? (subtle)': 'see async',
    'Iterator helpers': typeof Iterator !== 'undefined' && typeof Iterator.prototype.map,
    'Set.prototype.union': typeof Set.prototype.union,
    'Promise.try': typeof Promise.try,
    'RegExp.escape': typeof RegExp.escape,
    'Array.fromAsync': typeof Array.fromAsync,
    'Math.sumPrecise': typeof Math.sumPrecise,
    'Uint8Array.fromBase64': typeof Uint8Array.fromBase64,
    'Error.isError': typeof Error.isError,
    'Float16Array': typeof Float16Array,
    'using (DisposableStack)': typeof DisposableStack,
    'Intl.supportedValuesOf': typeof Intl.supportedValuesOf,
  }
  // en-GB formatting
  try {
    out.intl = {
      money: new Intl.NumberFormat('en-GB', { style: 'currency', currency: 'GBP' }).format(1234567.5),
      moneyAccounting: new Intl.NumberFormat('en-GB', { style: 'currency', currency: 'GBP', currencySign: 'accounting' }).format(-1234.5),
      compact: new Intl.NumberFormat('en-GB', { notation: 'compact' }).format(1234567),
      date: new Intl.DateTimeFormat('en-GB', { dateStyle: 'long' }).format(new Date(Date.UTC(2026, 11, 13))),
      dateShort: new Intl.DateTimeFormat('en-GB').format(new Date(Date.UTC(2026, 11, 13))),
      range: new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium' }).formatRange(new Date(Date.UTC(2026, 3, 6)), new Date(Date.UTC(2027, 3, 5))),
      relative: new Intl.RelativeTimeFormat('en-GB', { numeric: 'auto' }).format(-1, 'day'),
      list: new Intl.ListFormat('en-GB', { type: 'conjunction' }).format(['VAT', 'PAYE', 'Self Assessment']),
      duration: typeof Intl.DurationFormat === 'function' ? new Intl.DurationFormat('en-GB', { style: 'long' }).format({ days: 3, hours: 4 }) : null,
      plural: new Intl.PluralRules('en-GB', { type: 'ordinal' }).select(31),
      collatorNumeric: ['Client 10', 'Client 9', 'client 1'].sort(new Intl.Collator('en-GB', { numeric: true, sensitivity: 'base' }).compare).join(' | '),
      weekInfo: typeof Intl.Locale.prototype.getWeekInfo === 'function' ? JSON.stringify(new Intl.Locale('en-GB').getWeekInfo()) : null,
      resolved: JSON.stringify(new Intl.DateTimeFormat().resolvedOptions().locale),
      temporal: typeof Temporal !== 'undefined' ? Temporal.PlainDate.from('2026-04-05').add({ months: 9, days: 1 }).toString() : null,
    }
  } catch (e) { out.intl = 'err ' + e }
  // canvas
  try {
    const c = document.createElement('canvas')
    const p3 = c.getContext('2d', { colorSpace: 'display-p3', desynchronized: true })
    const attrs = p3 && p3.getContextAttributes ? p3.getContextAttributes() : null
    out.canvas2d = JSON.stringify(attrs)
    const c3 = document.createElement('canvas')
    const f16 = c3.getContext('2d', { colorType: 'float16' })
    out.canvas2dFloat16 = f16 && f16.getContextAttributes ? JSON.stringify(f16.getContextAttributes()) : null
    const c2 = document.createElement('canvas')
    const gl = c2.getContext('webgl2')
    out.webgl2 = !!gl
    if (gl) {
      const ext = gl.getExtension('WEBGL_debug_renderer_info')
      out.webglRenderer = ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER)
      out.webglDrawingBufferColorSpace = gl.drawingBufferColorSpace
      out.webglDrawingBufferStorage = typeof gl.drawingBufferStorage
    }
  } catch (e) { out.canvas = 'err ' + e }
  // WebGPU
  try {
    if (navigator.gpu) {
      const ad = await Promise.race([navigator.gpu.requestAdapter(), new Promise((r) => setTimeout(() => r('timeout'), 4000))])
      out.webgpuAdapter = ad === 'timeout' ? 'timeout' : ad ? JSON.stringify({ vendor: ad.info && ad.info.vendor, architecture: ad.info && ad.info.architecture, description: ad.info && ad.info.description, fallback: ad.info && ad.info.isFallbackAdapter }) : null
      out.webgpuPreferredFormat = navigator.gpu.getPreferredCanvasFormat()
    }
  } catch (e) { out.webgpu = 'err ' + e }
  // WebAssembly under the page's CSP
  try {
    const bytes = new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0])
    await WebAssembly.compile(bytes)
    out.wasmCompile = 'ok'
  } catch (e) { out.wasmCompile = 'refused: ' + String(e).slice(0, 160) }
  // Worker under the page's CSP (blob:)
  try {
    const w = new Worker(URL.createObjectURL(new Blob(['postMessage([typeof SharedArrayBuffer, self.crossOriginIsolated, typeof OffscreenCanvas])'], { type: 'text/javascript' })))
    out.workerBlob = await new Promise((res) => { w.onmessage = (e) => res(JSON.stringify(e.data)); w.onerror = (e) => res('error ' + e.message); setTimeout(() => res('timeout'), 3000) })
  } catch (e) { out.workerBlob = 'err ' + e }
  // Async capability reads
  const t = async (name, fn) => { try { out[name] = await Promise.race([fn(), new Promise((r) => setTimeout(() => r('timeout(4s)'), 4000))]) } catch (e) { out[name] = 'rejected: ' + (e && e.name) + ': ' + String(e && e.message).slice(0, 220) } }
  await t('battery', async () => { const b = await navigator.getBattery(); return JSON.stringify({ charging: b.charging, level: b.level }) })
  await t('keyboardLayoutMap', async () => { const m = await navigator.keyboard.getLayoutMap(); return 'size ' + m.size + ' KeyQ=' + m.get('KeyQ') })
  await t('uvpaa', async () => PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable())
  await t('webauthnClientCapabilities', async () => PublicKeyCredential.getClientCapabilities ? JSON.stringify(await PublicKeyCredential.getClientCapabilities()) : 'no getClientCapabilities')
  await t('webauthnCreate', async () => {
    const cred = await navigator.credentials.create({ publicKey: { challenge: new Uint8Array(32), rp: { name: 'probe' }, user: { id: new Uint8Array(16), name: 'probe', displayName: 'probe' }, pubKeyCredParams: [{ type: 'public-key', alg: -7 }], authenticatorSelection: { authenticatorAttachment: 'platform', userVerification: 'required' }, timeout: 2500 } })
    return 'created ' + (cred && cred.type)
  })
  await t('webauthnCreateRpIdApp', async () => {
    const cred = await navigator.credentials.create({ publicKey: { challenge: new Uint8Array(32), rp: { name: 'probe', id: 'app' }, user: { id: new Uint8Array(16), name: 'probe', displayName: 'probe' }, pubKeyCredParams: [{ type: 'public-key', alg: -7 }], timeout: 2500 } })
    return 'created ' + (cred && cred.type)
  })
  await t('permissions', async () => {
    const names = ['notifications', 'camera', 'microphone', 'clipboard-read', 'clipboard-write', 'idle-detection', 'window-management', 'local-fonts', 'screen-wake-lock', 'geolocation', 'persistent-storage', 'storage-access', 'midi', 'keyboard-lock', 'pointer-lock', 'fullscreen', 'captured-surface-control', 'speaker-selection', 'display-capture', 'handwriting', 'background-sync', 'accelerometer', 'payment-handler', 'web-app-installation', 'local-network-access']
    const r = {}
    for (const n of names) { try { r[n] = (await navigator.permissions.query({ name: n })).state } catch (e) { r[n] = 'x: ' + String(e.message).slice(0, 60) } }
    return JSON.stringify(r)
  })
  await t('wakeLock', async () => { const s = await navigator.wakeLock.request('screen'); const ok = !s.released; await s.release(); return 'granted ' + ok })
  await t('idleDetectorPermission', async () => IdleDetector.requestPermission())
  await t('getScreenDetails', async () => { const d = await getScreenDetails(); return 'screens ' + d.screens.length })
  await t('queryLocalFonts', async () => { const f = await queryLocalFonts(); return 'fonts ' + f.length })
  await t('clipboardWriteHtml', async () => { await navigator.clipboard.write([new ClipboardItem({ 'text/html': new Blob(['<table><tr><td>1</td></tr></table>'], { type: 'text/html' }), 'text/plain': new Blob(['1'], { type: 'text/plain' }) })]); return 'written' })
  await t('clipboardWriteCustom', async () => { await navigator.clipboard.write([new ClipboardItem({ 'web text/csv': new Blob(['a,b'], { type: 'web text/csv' }) })]); return 'written' })
  await t('clipboardWritePng', async () => { const c = document.createElement('canvas'); c.width = c.height = 2; const blob = await new Promise((r) => c.toBlob(r, 'image/png')); await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]); return 'written' })
  await t('clipboardReadText', async () => 'read ' + (await navigator.clipboard.readText()).length)
  await t('clipboardRead', async () => { const items = await navigator.clipboard.read(); return 'items ' + items.length + ' types ' + JSON.stringify(items.map((i) => i.types)) })
  await t('share', async () => { await navigator.share({ title: 'x', text: 'y' }); return 'shared' })
  await t('canShareFiles', async () => navigator.canShare ? navigator.canShare({ files: [new File(['x'], 'x.pdf', { type: 'application/pdf' })] }) : 'no canShare')
  await t('setAppBadge', async () => { await navigator.setAppBadge(3); return 'resolved' })
  await t('notificationRequest', async () => Notification.requestPermission())
  await t('eyeDropper', async () => { const r = await new EyeDropper().open({ signal: AbortSignal.timeout(1500) }); return JSON.stringify(r) })
  await t('documentPiP', async () => { const w = await documentPictureInPicture.requestWindow({ width: 200, height: 200 }); w.close(); return 'opened' })
  await t('getUserMediaVideo', async () => { const s = await navigator.mediaDevices.getUserMedia({ video: true }); s.getTracks().forEach((x) => x.stop()); return 'stream' })
  await t('enumerateDevices', async () => JSON.stringify((await navigator.mediaDevices.enumerateDevices()).map((d) => d.kind)))
  await t('hidGetDevices', async () => 'devices ' + (await navigator.hid.getDevices()).length)
  await t('hidRequest', async () => 'devices ' + (await navigator.hid.requestDevice({ filters: [] })).length)
  await t('serialGetPorts', async () => 'ports ' + (await navigator.serial.getPorts()).length)
  await t('serialRequest', async () => { await navigator.serial.requestPort(); return 'port' })
  await t('usbGetDevices', async () => 'devices ' + (await navigator.usb.getDevices()).length)
  await t('usbRequest', async () => { await navigator.usb.requestDevice({ filters: [] }); return 'device' })
  await t('opfs', async () => { const d = await navigator.storage.getDirectory(); const f = await d.getFileHandle('p.txt', { create: true }); const w = await f.createWritable(); await w.write('x'); await w.close(); return 'wrote ' + (await (await f.getFile()).text()) })
  await t('storageEstimate', async () => JSON.stringify(await navigator.storage.estimate()))
  await t('languageModelAvailability', async () => typeof LanguageModel !== 'undefined' ? LanguageModel.availability() : 'absent')
  await t('summarizerAvailability', async () => typeof Summarizer !== 'undefined' ? Summarizer.availability() : 'absent')
  await t('translatorAvailability', async () => typeof Translator !== 'undefined' ? Translator.availability({ sourceLanguage: 'en', targetLanguage: 'fr' }) : 'absent')
  await t('languageDetectorAvailability', async () => typeof LanguageDetector !== 'undefined' ? LanguageDetector.availability() : 'absent')
  await t('speechVoices', async () => { let v = speechSynthesis.getVoices(); if (!v.length) await new Promise((r) => { speechSynthesis.onvoiceschanged = r; setTimeout(r, 1500) }); v = speechSynthesis.getVoices(); return 'voices ' + v.length + ' ' + JSON.stringify(v.slice(0, 6).map((x) => x.name + '|' + x.lang + '|local=' + x.localService)) })
  await t('speechRecognitionAvailable', async () => { const SR = window.SpeechRecognition || window.webkitSpeechRecognition; return SR && SR.available ? SR.available({ langs: ['en-GB'], processLocally: true }) : 'no available()' })
  await t('pressureObserver', async () => { const o = new PressureObserver(() => {}); await o.observe('cpu', { sampleInterval: 1000 }); o.disconnect(); return 'observing cpu' })
  await t('measureMemory', async () => performance.measureUserAgentSpecificMemory ? 'present' : 'absent')
  await t('uaData', async () => navigator.userAgentData ? JSON.stringify(await navigator.userAgentData.getHighEntropyValues(['platform', 'platformVersion', 'architecture', 'bitness', 'formFactors', 'wow64'])) : 'absent')
  await t('loaf', async () => new Promise((res) => { try { const o = new PerformanceObserver((l) => { res('loaf entries ' + l.getEntries().length); o.disconnect() }); o.observe({ type: 'long-animation-frame', buffered: true }); const s = performance.now(); while (performance.now() - s < 120) {} ; requestAnimationFrame(() => setTimeout(() => res('no entry'), 600)) } catch (e) { res('err ' + e) } }))
  await t('rafRate', async () => new Promise((res) => { let n = 0; const s = performance.now(); const f = (ts) => { n++; if (ts - s < 1000) requestAnimationFrame(f); else res('frames in 1s: ' + n) }; requestAnimationFrame(f) }))
  await t('showOpenFilePickerCall', async () => { const h = await showOpenFilePicker({ signal: undefined }); return 'handles ' + h.length })
  return out
}
`

app.whenReady().then(async () => {
  protocol.handle('aeterna', (request) => {
    const url = new URL(request.url)
    if (url.pathname === '/index.html') return new Response(PAGE, { headers: { 'content-type': 'text/html; charset=utf-8', 'content-security-policy': CSP } })
    if (url.pathname === '/probe-page.js') return new Response(PAGE_JS, { headers: { 'content-type': 'text/javascript; charset=utf-8', 'content-security-policy': CSP } })
    return new Response('Not found', { status: 404, headers: { 'content-security-policy': CSP } })
  })
  const seen = []
  if (mode === 'deny') {
    const deny = (_wc, permission) => permission === 'clipboard-sanitized-write'
    session.defaultSession.setPermissionRequestHandler((wc, permission, callback, details) => { seen.push('request:' + permission); callback(deny(wc, permission)) })
    session.defaultSession.setPermissionCheckHandler((wc, permission) => { seen.push('check:' + permission); return deny(wc, permission) })
  } else {
    session.defaultSession.setPermissionRequestHandler((wc, permission, callback) => { seen.push('request:' + permission); callback(true) })
    session.defaultSession.setPermissionCheckHandler((wc, permission) => { seen.push('check:' + permission); return true })
    session.defaultSession.setDevicePermissionHandler(() => true)
    session.defaultSession.on('select-hid-device', (e, d, cb) => { e.preventDefault(); seen.push('select-hid-device'); cb(undefined) })
    session.defaultSession.on('select-serial-port', (e, l, wc, cb) => { e.preventDefault(); seen.push('select-serial-port'); cb('') })
    session.defaultSession.on('select-usb-device', (e, d, cb) => { e.preventDefault(); seen.push('select-usb-device'); cb(undefined) })
  }
  const win = new BrowserWindow({
    width: 1360, height: 860, show: true, titleBarStyle: 'hidden', titleBarOverlay: { color: '#00000000', symbolColor: '#ffffff', height: 40 },
    webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false, webSecurity: true, spellcheck: true }
  })
  win.webContents.on('console-message', (e) => { if (process.env.PROBE_VERBOSE) console.error('[page]', e.message) })
  await win.loadURL('aeterna://app/index.html')
  let result
  try {
    result = await win.webContents.executeJavaScript('window.__probe()', true)
  } catch (e) {
    result = { error: String(e) }
  }
  result.__mode = mode
  result.__permissionsSeen = [...new Set(seen)]
  result.__versions = { electron: process.versions.electron, chrome: process.versions.chrome, node: process.versions.node, v8: process.versions.v8, platform: process.platform, arch: process.arch }
  result.__gpuFeatureStatus = app.getGPUFeatureStatus()
  process.stdout.write('PROBE_JSON_START' + JSON.stringify(result, null, 1) + 'PROBE_JSON_END\n')
  app.exit(0)
})
