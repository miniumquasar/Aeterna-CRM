import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { expect, it } from 'vitest'
import { PRELOAD_INVOKE_CHANNELS } from '../../src/shared/ipc-channels'

it('the channel manifest matches the preload exactly', () => {
  const src = readFileSync(resolve(__dirname, '../../src/preload/index.ts'), 'utf8')
  const found = [...new Set([...src.matchAll(/ipcRenderer\.invoke\(\s*'([^']+)'/g)].map((m) => m[1]))].sort()
  expect([...PRELOAD_INVOKE_CHANNELS].sort()).toEqual(found)
})
