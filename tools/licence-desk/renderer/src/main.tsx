/**
 * The Licence Desk window's entry (docs/04_TRD.md §12.9). The Desk is
 * Bitopi's own tool for AETERNA CRM, so it wears the app's colours: the
 * default palette's tokens become CSS variables on <html>, as the app's
 * ThemeProvider sets them, in Day or Night as the system says and with
 * opaque surfaces (no glass). styles.css draws everything from those
 * variables.
 */
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { DEFAULT_PALETTE, tokensFor } from '@shared/theme/palettes'
import { themeVariables } from '@shared/theme/variables'
import { App } from './App'
import './styles.css'

const prefersNight = window.matchMedia('(prefers-color-scheme: dark)')

function wearPalette(): void {
  const mode = prefersNight.matches ? 'night' : 'day'
  const root = document.documentElement
  const variables = themeVariables(tokensFor(DEFAULT_PALETTE, mode), { effects: 'lite', reduceTransparency: true })
  for (const [name, value] of Object.entries(variables)) root.style.setProperty(name, value)
  root.dataset.scheme = mode === 'night' ? 'dark' : 'light'
}

wearPalette()
prefersNight.addEventListener('change', wearPalette)

createRoot(document.getElementById('root') as HTMLElement).render(
  <StrictMode>
    <App />
  </StrictMode>
)
