/**
 * Build configuration for the Licence Desk (tools/licence-desk; docs/04_TRD.md
 * §12.9), apart from the app's (electron.vite.config.ts):
 *
 *   main      tools/licence-desk/main.ts             → dist/desk/main/index.js      (Node, CommonJS)
 *   preload   tools/licence-desk/preload.ts          → dist/desk/preload/index.cjs  (sandboxed, CommonJS)
 *   renderer  tools/licence-desk/renderer/index.html → dist/desk/renderer/          (the Desk's window)
 *
 * dist/ is a folder git and lint already leave out, and the app's packaging
 * (electron-builder.yml, `files: out/**`) never reads it, so the Desk can't
 * ship inside AETERNA CRM. The packed Desk carries no node_modules
 * (licence-desk.yml), so nothing is left external but Electron and Node's own
 * modules: the licence tool's code is bundled in.
 */
import { resolve } from 'node:path'
import { defineConfig } from 'electron-vite'
import react from '@vitejs/plugin-react'

const desk = resolve('tools/licence-desk')
const out = resolve('dist/desk')

const alias = {
  '@shared': resolve('src/shared'),
  '@main': resolve('src/main')
}

export default defineConfig({
  main: {
    resolve: { alias },
    build: {
      outDir: resolve(out, 'main'),
      externalizeDeps: false,
      rollupOptions: {
        input: { index: resolve(desk, 'main.ts') },
        output: { format: 'cjs', entryFileNames: '[name].js' }
      }
    }
  },
  preload: {
    resolve: { alias },
    build: {
      outDir: resolve(out, 'preload'),
      externalizeDeps: false,
      rollupOptions: {
        input: { index: resolve(desk, 'preload.ts') },
        // A sandboxed window can load only a CommonJS preload.
        output: { format: 'cjs', entryFileNames: '[name].cjs' }
      }
    }
  },
  renderer: {
    root: resolve(desk, 'renderer'),
    resolve: { alias },
    plugins: [react()],
    build: {
      outDir: resolve(out, 'renderer'),
      emptyOutDir: true,
      rollupOptions: {
        input: { index: resolve(desk, 'renderer/index.html') }
      }
    }
  }
})
