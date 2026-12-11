import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './styles/index.css'
import { App } from './App'
import { appInfo } from './lib/api'
import { installErrorReporting } from './lib/reportError'
import { useRouter } from './stores/router'
import { applyTheme, initialMode, readCachedAppearance, systemPreference } from './theme'
import { markFullScreen } from './theme/full-screen'

// The saved theme before the first paint, so there is no flash of the wrong one,
// with the computer's own reduced-motion and reduced-transparency settings.
const prefs = readCachedAppearance()
applyTheme(document.documentElement, prefs, initialMode(prefs), systemPreference('motion'), systemPreference('transparency'))
document.documentElement.dataset.platform = appInfo().platform
markFullScreen()

// Uncaught errors and unhandled rejections are saved as crash reports on this
// PC, with the screen's route id only (never its params).
installErrorReporting(window, () => `/${useRouter.getState().location.id}`)

// Long frames on a Mac, in development only (P9.74p): left out of a packaged build.
if (import.meta.env.DEV) void import('./lib/long-frames').then((frames) => frames.watchLongFrames())

const root = document.getElementById('root')
if (root) {
  createRoot(root).render(
    <StrictMode>
      <App />
    </StrictMode>
  )
}
