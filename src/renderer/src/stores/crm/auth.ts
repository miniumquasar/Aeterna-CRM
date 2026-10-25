import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import type { SessionUserInfo } from '@shared/types'

/**
 * Auth Store — the currently-signed-in user + session token.
 *
 * Passkey / password / TOTP flows dispatch here by calling `setSession`.
 * Logout calls `clear`. The `session_token` is opaque to the renderer; it's
 * the main process's responsibility to redeem it against the `sessions`
 * table on every IPC call that gates on identity.
 *
 * The phase-9 DID / VC entanglement is gone — it lived in the old
 * `../../../shared/types` import that no longer resolves.
 */

interface AuthState {
  user: SessionUserInfo | null
  sessionToken: string | null
  setSession: (user: SessionUserInfo, token: string) => void
  setUser: (user: SessionUserInfo | null) => void
  clear: () => void
}

export const useAuthStore = create<AuthState>()(
  persist(
    (set) => ({
      user: null,
      sessionToken: null,
      setSession: (user, token) => set({ user, sessionToken: token }),
      setUser: (user) => set({ user }),
      clear: () => set({ user: null, sessionToken: null })
    }),
    {
      name: 'companies-house-crm.auth',
      // Session token is kept in memory only. The persisted blob carries
      // the user profile so reloads don't flash the login screen, but a
      // cold start always re-validates the token against the main process.
      partialize: (s) => ({ user: s.user })
    }
  )
)
