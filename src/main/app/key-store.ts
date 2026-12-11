/**
 * The operating system's key store, for the database key file
 * (src/main/db/key-file.ts; OD-11): Electron safeStorage, which is DPAPI on
 * Windows and the Keychain on macOS. What it seals opens only for the same
 * account on the same PC.
 *
 * On Linux, safeStorage falls back to `basic_text` when there is no secret
 * service: a fixed password, which protects nothing. That counts as no key
 * store, and the key file stays plain there.
 *
 * The key store names its platform (OD-141): on Windows and a Mac, a key is
 * never written without it (key-file.ts refuses with a message for that
 * platform); Linux, which no buyer runs, keeps the plain file.
 *
 * safeStorage works only once the app is ready; start-up reads the key in
 * step 3, after that.
 */
import { safeStorage } from 'electron'
import type { KeyProtector } from '../db/key-file'

export function osKeyProtector(): KeyProtector {
  return {
    platform: process.platform,
    available: () =>
      safeStorage.isEncryptionAvailable() && !(process.platform === 'linux' && safeStorage.getSelectedStorageBackend() === 'basic_text'),
    protect: (plain) => safeStorage.encryptString(plain),
    unprotect: (sealed) => safeStorage.decryptString(sealed)
  }
}
