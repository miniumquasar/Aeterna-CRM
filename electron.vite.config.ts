import { resolve } from 'node:path'
import { defineConfig, externalizeDepsPlugin } from 'electron-vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  main: {
    resolve: {
      alias: {
        '@shared': resolve('src/shared'),
        '@main': resolve('src/main')
      }
    },
    plugins: [externalizeDepsPlugin()],
    build: {
      rollupOptions: {
        external: ['electron', 'better-sqlite3-multiple-ciphers'],
        // index.ts loads the rest of the app (app.ts) as a second file. It sits beside
        // index.js, so paths worked out from import.meta.dirname stay the same.
        output: { chunkFileNames: '[name]-[hash].js' }
      }
    }
  },
  preload: {
    resolve: {
      alias: {
        '@shared': resolve('src/shared'),
        '@preload': resolve('src/preload')
      }
    },
    plugins: [externalizeDepsPlugin()],
    build: {
      rollupOptions: {
        // A sandboxed window can only load a CommonJS preload.
        output: { format: 'cjs', entryFileNames: '[name].cjs' }
      }
    }
  },
  renderer: {
    resolve: {
      alias: {
        '@renderer': resolve('src/renderer/src'),
        '@aether': resolve('src/renderer/src/aether-theme'),
        '@shared': resolve('src/shared')
      }
    },
    plugins: [react()],
    build: {
      sourcemap: false,
      rollupOptions: {
        input: {
          index: resolve(import.meta.dirname, 'src/renderer/index.html')
        }
      }
    }
  }
})
