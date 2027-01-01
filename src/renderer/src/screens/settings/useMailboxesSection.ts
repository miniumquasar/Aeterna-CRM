/**
 * Settings → Mailboxes: state and actions for MailboxesSectionView.tsx, which
 * draws what this returns (03_UI_Spec §7.1, OD-2 strict). Owned by the
 * messages domain.
 *
 * The channels:
 *  - `mailboxes.list` and `mailboxes.status`: the mailboxes, and whether a
 *    check is running, both read again when a mailbox changes and when a
 *    check begins or ends;
 *  - `mailboxes.check`: checks them now, and says what came of it.
 * Adding and changing one is the dialog's (useMailboxDialog.ts, and
 * useMicrosoftMailboxDialog.ts for one at Microsoft 365).
 */
import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import type { Mailbox, MailStatus } from '@shared/contracts/mailboxes'
import type { MailService } from '@shared/domain/mailboxes'
import { roleAtLeast } from '@shared/domain/roles'
import { readsMicrosoft } from '@shared/files-and-messages'
import { useApiEvent, useApiQuery, type ApiCallError } from '@renderer/lib/api'
import { currentSwitches } from '@renderer/lib/switches'
import { useCheckMail } from '@renderer/screens/messages/useCheckMail'
import { useActor } from '@renderer/stores/session'

export interface MailboxesSectionReady {
  state: 'ready'
  mailboxes: Mailbox[]
  /** Whether this person may add and change them: a partner. */
  mayChange: boolean
  /** Undefined while it is being read. */
  status: MailStatus | undefined
  checking: boolean
  checkNow: () => void
  add: () => void
  /** Adds one at Microsoft 365; null while those aren't read. */
  addMicrosoft: (() => void) | null
  open: (mailbox: Mailbox) => void
  /** The dialog that is open: for a mailbox, or for a new one. */
  dialog: { service: MailService; mailbox: Mailbox | null } | null
  closeDialog: () => void
}

export type MailboxesSectionState = { state: 'loading' } | { state: 'error'; error: ApiCallError; retry: () => void; retrying: boolean } | MailboxesSectionReady

export function useMailboxesSection(): MailboxesSectionState {
  const mayChange = roleAtLeast(useActor()?.role, 'partner')
  const mailboxes = useApiQuery('mailboxes.list', undefined)
  const mail = useCheckMail()
  const queryClient = useQueryClient()
  useApiEvent('mailboxes.changed', () => void queryClient.invalidateQueries({ queryKey: ['mailboxes.list'] }))
  const [dialog, setDialog] = useState<MailboxesSectionReady['dialog']>(null)

  if (mailboxes.isError) return { state: 'error', error: mailboxes.error, retry: () => void mailboxes.refetch(), retrying: mailboxes.isFetching }
  if (!mailboxes.data) return { state: 'loading' }
  return {
    state: 'ready',
    mailboxes: mailboxes.data,
    mayChange,
    status: mail.status,
    checking: mail.checking,
    checkNow: mail.checkNow,
    add: () => setDialog({ service: 'imap', mailbox: null }),
    addMicrosoft: readsMicrosoft(currentSwitches()) ? () => setDialog({ service: 'microsoft365', mailbox: null }) : null,
    open: (mailbox) => setDialog({ service: mailbox.service, mailbox }),
    dialog,
    closeDialog: () => setDialog(null)
  }
}
