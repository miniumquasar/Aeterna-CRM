/**
 * Tests run under Electron's own Node (npm test → scripts/electron-node.mjs),
 * so the native SQLite build serves both the app and the tests.
 *
 * The default environment is Node. A renderer test that needs the DOM opts in
 * with a first-line comment: // @vitest-environment jsdom
 */
import { resolve } from 'node:path'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  resolve: {
    alias: {
      '@shared': resolve('src/shared'),
      '@main': resolve('src/main'),
      '@renderer': resolve('src/renderer/src')
    }
  },
  esbuild: {
    jsx: 'automatic'
  },
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts', 'tests/**/*.test.tsx'],
    setupFiles: ['tests/helpers/renderer-setup.ts'],
    restoreMocks: true,
    // vitest gives an empty module for a style sheet. The app's own sheets asked for as text (`?raw`) are let
    // through, so a test can hold a rule about what they say (tests/renderer/design/mac-guard.test.ts).
    css: { include: [/\/src\/renderer\/src\/styles\/[\w-]+\.css\?raw$/] },
    testTimeout: 20_000,
    hookTimeout: 20_000,
    // Measured only when asked: `npm test -- --coverage` (the checks job runs it so, P4.3a). A
    // partial run (the gate, the pre-commit hook, one file) would fall below the floors, so they
    // leave it off. Every source file counts, loaded by a test or not; the generated schema is data.
    coverage: {
      provider: 'v8',
      include: ['src/**/*.{ts,tsx}'],
      exclude: ['src/**/*.d.ts', 'src/main/db/schema.generated.ts'],
      reporter: ['text-summary', 'json-summary'],
      // Floors for the security-critical folders (P4.3, R-13): the whole suite's figures on
      // 2 Dec 2026, rounded down to whole percent (docs/04_TRD.md §12.2). Raise one when its
      // folder's figure rises; never lower one to let a change through.
      thresholds: {
        'src/main/access/**': { statements: 96, branches: 94, functions: 100, lines: 97 },
        'src/main/security/**': { statements: 95, branches: 87, functions: 100, lines: 100 },
        'src/main/db/**': { statements: 96, branches: 85, functions: 99, lines: 97 },
        'src/shared/domain/**': { statements: 96, branches: 92, functions: 96, lines: 98 }
      }
    }
  }
})
