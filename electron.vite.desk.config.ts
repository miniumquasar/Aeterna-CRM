/**
 * Builds the Licence Desk (tools/licence-desk) into out-desk/, apart from the
 * app. `npm run desk:dev` runs it; `npm run desk:build` builds it, and
 * licence-desk.yml packages it.
 */
import { resolve } from 'node:path'
import { defineConfig, externalizeDepsPlugin } from 'electron-vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  main: {
    plugins: [externalizeDepsPlugin()],
    build: {
      outDir: 'out-desk/main',
      rollupOptions: {
        input: { index: resolve(import.meta.dirname, 'tools/licence-desk/main.ts') },
        external: ['electron']
      }
    }
  },
  preload: {
    plugins: [externalizeDepsPlugin()],
    build: {
      outDir: 'out-desk/preload',
      rollupOptions: {
        input: { index: resolve(import.meta.dirname, 'tools/licence-desk/preload.ts') },
        // A sandboxed window can only load a CommonJS preload.
        output: { format: 'cjs', entryFileNames: '[name].cjs' }
      }
    }
  },
  renderer: {
    root: resolve(import.meta.dirname, 'tools/licence-desk/renderer'),
    plugins: [react()],
    build: {
      outDir: resolve(import.meta.dirname, 'out-desk/renderer'),
      emptyOutDir: true,
      sourcemap: false,
      rollupOptions: {
        input: { index: resolve(import.meta.dirname, 'tools/licence-desk/renderer/index.html') }
      }
    }
  }
})
