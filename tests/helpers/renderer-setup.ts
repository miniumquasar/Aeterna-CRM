/**
 * Runs before every test file (vitest.config.ts, setupFiles). In a test with a
 * DOM it empties the module-level toast store after each test, so a later
 * test's <Toaster /> never draws an earlier test's toasts. Node-environment
 * tests (tests/main) never load the renderer.
 *
 * This file is type-checked with the Node project (no DOM, no JSX), so the
 * renderer module is named by a string and typed here rather than imported.
 */
import { afterEach } from 'vitest'

const TOAST_MODULE = '@renderer/components/ui/Toast'

if ('document' in globalThis) {
  afterEach(async () => {
    const toast = (await import(/* @vite-ignore */ TOAST_MODULE)) as { resetToastsForTests(): void }
    toast.resetToastsForTests()
  })
}
