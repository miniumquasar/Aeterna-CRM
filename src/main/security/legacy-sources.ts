/**
 * Electron's safeStorage and the old electron-store file, for the one-time
 * conversion only (see legacy-keychain.ts). Nothing else imports this.
 */
import { safeStorage } from 'electron'
import Store from 'electron-store'
import type { LegacySources } from './legacy-keychain'

export function legacySources(): LegacySources {
  const store = new Store()
  return {
    keychain: { available: () => safeStorage.isEncryptionAvailable(), decryptString: (b) => safeStorage.decryptString(b) },
    store: { get: (k) => store.get(k) }
  }
}
