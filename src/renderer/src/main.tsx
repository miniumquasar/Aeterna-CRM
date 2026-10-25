import React from 'react'
import ReactDOM from 'react-dom/client'
import './index.css'
import { showStartFailure, watchWindowErrors } from './start-guard'

// Errors nothing else catches are saved on this computer, for problem reports.
watchWindowErrors()

// Disable right-click context menu in production to reinforce the "kiosk" feel.
if (import.meta.env.PROD) {
  document.addEventListener('contextmenu', (e) => e.preventDefault())
}

// The screens load after the safety net: if any part of them can't, the window says so,
// and offers a problem report, instead of staying blank.
import('./App')
  .then(({ default: App }) => {
    ReactDOM.createRoot(document.getElementById('root')!).render(
      <React.StrictMode>
        <App />
      </React.StrictMode>
    )
  })
  .catch(showStartFailure)
