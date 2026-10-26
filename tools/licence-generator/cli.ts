/**
 * The vendor's licence key tool: npm run licence -- <command>. For Bitopi
 * only; it never ships in the app (electron-builder packs only out/). The
 * commands are in commands.ts and the runbook in README.md beside this file.
 */
import { ToolError, runLicenceTool } from './commands'

/** Reads a line from the terminal without echoing it (the passphrase). */
function askHidden(question: string): Promise<string> {
  const stdin = process.stdin
  if (!stdin.isTTY) return Promise.reject(new ToolError('There is no terminal to ask for the passphrase. Set LICENCE_PASSPHRASE.'))
  process.stdout.write(question)
  stdin.setRawMode(true)
  stdin.resume()
  stdin.setEncoding('utf8')
  return new Promise((resolve) => {
    let value = ''
    const onData = (chunk: string): void => {
      for (const ch of chunk) {
        if (ch === '\r' || ch === '\n') {
          stdin.setRawMode(false)
          stdin.pause()
          stdin.off('data', onData)
          process.stdout.write('\n')
          resolve(value)
          return
        }
        if (ch === '\u0003') {
          stdin.setRawMode(false)
          process.stdout.write('\n')
          process.exit(130)
        }
        value = ch === '\u007f' || ch === '\b' ? value.slice(0, -1) : value + ch
      }
    }
    stdin.on('data', onData)
  })
}

runLicenceTool(process.argv.slice(2), { env: process.env, out: (text) => console.log(text), ask: askHidden })
  .then((code) => {
    process.exitCode = code
  })
  .catch((err: unknown) => {
    if (err instanceof ToolError) console.error(`✖ ${err.message}`)
    else console.error('✖ The licence tool stopped unexpectedly:', err)
    process.exitCode = 1
  })
