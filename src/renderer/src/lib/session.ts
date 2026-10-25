import { useAuthStore } from '@renderer/stores/crm/auth'

/** Set before a reload that should not show the launch splash again. */
export const SKIP_SPLASH = 'aeterna:skip-splash'

/**
 * Signs out and starts the window afresh. Reloading is what guarantees the
 * next person sees nothing of the last one's: every list, search box and
 * cached client goes with the page, not just the screens someone remembered
 * to clear. When the app signed out by itself (nobody had used it), the main
 * process remembers why, and the sign-in screen says so.
 */
export async function signOut(): Promise<void> {
  try {
    await window.api.logout()
  } finally {
    useAuthStore.getState().clear()
    try {
      sessionStorage.clear()
      sessionStorage.setItem(SKIP_SPLASH, '1')
    } catch {
      /* storage unavailable: the reload still clears the page */
    }
    window.location.reload()
  }
}
