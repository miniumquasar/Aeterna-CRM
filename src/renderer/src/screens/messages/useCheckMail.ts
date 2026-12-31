/**
 * Where the practice's mail stands, and checking it now (block 11D,
 * 08 §7.2): what Settings → Mailboxes and the review list both show. Owned by
 * the messages domain.
 *
 * `mailboxes.status` is read again when a check begins or ends, whoever
 * started it. `mailboxes.check` answers once the check is over, and what it
 * brought is said here, so it is said once and in the same words.
 */
import { useQueryClient } from '@tanstack/react-query'
import type { MailCheck, MailStatus } from '@shared/contracts/mailboxes'
import { errorMessage, useApiEvent, useApiMutation, useApiQuery } from '@renderer/lib/api'
import { plural } from '@renderer/lib/format'
import { toast } from '@renderer/stores/toast'

/** What a check came to, in one line. */
export function checkWords({ read, filed, waiting, returned = 0 }: MailCheck): string {
  if (read === 0) return 'Nothing new.'
  const parts = [filed > 0 ? `${plural(filed, 'email')} went on a record` : null, waiting > 0 ? `${plural(waiting, 'email')} ${waiting === 1 ? 'waits' : 'wait'} on the review list` : null].filter(Boolean)
  const words = parts.length > 0 ? `${parts.join(' and ')}.` : returned > 0 ? '' : 'Nothing new for a client or the review list.'
  return [words, returned > 0 ? `${plural(returned, 'email')} you sent came back; the conversation says why.` : ''].filter(Boolean).join(' ')
}

export interface MailNow {
  /** Undefined while it is being read, and where it isn't asked for. */
  status: MailStatus | undefined
  checking: boolean
  checkNow: () => void
}

/** `wanted` is false where the mailboxes are switched off, or for a person they aren't shown to. */
export function useCheckMail(wanted = true): MailNow {
  const status = useApiQuery('mailboxes.status', undefined, { enabled: wanted })
  const queryClient = useQueryClient()
  useApiEvent('mailboxes.changed', () => void queryClient.invalidateQueries({ queryKey: ['mailboxes.status'] }))
  const check = useApiMutation('mailboxes.check', { invalidates: ['mailboxes.status', 'mailboxes.list', 'messages.held'] })
  return {
    status: status.data,
    checking: check.isPending || status.data?.checking === true,
    checkNow: () =>
      check.mutate(undefined, {
        onSuccess: (found) => {
          if (found.problems.length === 0) toast.success('The mailboxes were checked', { description: checkWords(found) })
          else toast.warning(`${found.problems.map((p) => p.mailbox).join(' and ')} couldn’t be read to the end`, { description: `${found.problems[0].problem}${found.read > 0 ? ` ${checkWords(found)}` : ''}` })
        },
        onError: (err) => toast.error('The mailboxes weren’t checked', { description: errorMessage(err) })
      })
  }
}
