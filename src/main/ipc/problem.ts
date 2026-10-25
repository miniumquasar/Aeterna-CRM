/**
 * problem.ts — Report a problem: make a detailed report for debug support,
 * and send it, copy it or show its file. Works signed out too (the sign-in
 * screen may be where it goes wrong) and in a read-only licence state.
 *
 * Sending goes by the practice's own email when one is set up (SMTP,
 * Microsoft 365 or Resend) and someone is signed in; otherwise the mail app
 * opens with the email ready. Nothing goes without the person choosing Send.
 */
import { clipboard, ipcMain, shell } from 'electron'
import { DEBUG_SUPPORT_EMAIL } from '@shared/product'
import type { IpcResult, ProblemReport, ProblemSendResult } from '@shared/types'
import { EmailError } from '../email/service'
import { UserFacingError } from '../access/policy'
import { checkProblemInput } from '../system/problem-report'
import { makeProblemReport, openInMailApp, openReport, type StoredReport } from '../system/problems'
import { getCurrentUser } from './auth'
import { emailService } from './email'

/** How Send will send: by the practice's own email when it is set up and ready and someone is signed in. */
function route(): 'direct' | 'mail-app' {
  try {
    if (!getCurrentUser()) return 'mail-app'
    const s = emailService().status()
    return s.sendsDirectly && s.ready ? 'direct' : 'mail-app'
  } catch {
    return 'mail-app'
  }
}

const shown = (r: StoredReport): ProblemReport => ({ id: r.id, subject: r.subject, text: r.text, file: r.file, findings: r.findings, to: DEBUG_SUPPORT_EMAIL, route: route() })

function find(id: unknown): StoredReport {
  const r = typeof id === 'string' ? openReport(id) : null
  if (!r) throw new UserFacingError('That report is no longer open. Make it again.')
  return r
}

async function attempt<T>(fn: () => T | Promise<T>): Promise<IpcResult<T>> {
  try {
    return { ok: true, data: await fn() }
  } catch (err) {
    if (err instanceof UserFacingError || err instanceof EmailError) return { ok: false, error: err.message }
    console.error('[problem]', err)
    return { ok: false, error: 'That couldn’t be done. The report is still saved on this computer.' }
  }
}

export function registerProblemHandlers(): void {
  ipcMain.handle('problem:make', (_e, input: unknown) => attempt(() => shown(makeProblemReport(checkProblemInput(input)))))

  ipcMain.handle('problem:send', (_e, id: unknown, via: unknown) =>
    attempt(async (): Promise<ProblemSendResult> => {
      const r = find(id)
      if (via !== 'mail-app' && route() === 'direct') {
        const user = getCurrentUser()
        try {
          await emailService().sendProblemReport(user ? { id: user.id, name: user.name } : null, { to: DEBUG_SUPPORT_EMAIL, subject: r.subject, body: r.text })
        } catch (err) {
          throw new UserFacingError(`The practice’s email couldn’t send it: ${err instanceof Error ? err.message : String(err)} Open it in the mail app instead.`)
        }
        return { via: 'direct', onClipboard: false }
      }
      try {
        const { onClipboard } = await openInMailApp(r)
        return { via: 'mail-app', onClipboard }
      } catch {
        clipboard.writeText(r.text)
        throw new UserFacingError(`No mail app opened. The report is on the clipboard: paste it into an email to ${DEBUG_SUPPORT_EMAIL}, or attach the saved file.`)
      }
    })
  )

  ipcMain.handle('problem:copy', (_e, id: unknown) =>
    attempt(() => {
      clipboard.writeText(find(id).text)
      return null
    })
  )

  ipcMain.handle('problem:show-file', (_e, id: unknown) =>
    attempt(() => {
      const r = find(id)
      if (!r.file) throw new UserFacingError('The report couldn’t be saved as a file on this computer. Copy it instead.')
      shell.showItemInFolder(r.file)
      return null
    })
  )
}
