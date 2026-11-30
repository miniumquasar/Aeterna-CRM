/**
 * The aml kit's state and actions: the queries a change to an AML check or a
 * data issue makes stale, and the sealed ID document number's Show, Hide and
 * Copy (03_UI_Spec §7.1, OD-2 strict). The kit's drawn pieces are in
 * AmlKitView.tsx; kit.tsx re-exports both, so the AML tab, the client file's
 * AML tab, the AML check dialog, the Data issues table and dialog and the
 * import's sweep import from it unchanged. Owned by the aml domain.
 *
 * The channel: `aml.reveal`, which the main process records in the audit
 * log. It shows the number only to a manager or a partner who entered their
 * password lately: a refusal for want of it asks for the password and tries
 * once more (OD-7). The kit changes no record, so it invalidates nothing;
 * the screens that change checks and issues invalidate through AML_QUERIES
 * and ISSUE_QUERIES.
 *
 *   const number = useSealedIdNumber(checkId, 'ID document number')
 *   <SealedIdNumberView label="ID document number" held={set} {...number} />
 */
import { useState } from 'react'
import type { AmlRevealResult } from '@shared/contracts/aml'
import { REAUTH_ACTIONS } from '@shared/contracts/auth'
import type { Channel } from '@shared/ipc/contract'
import { toast } from '@renderer/components/ui'
import { ReauthCancelled, withReauth } from '@renderer/components/session/reauth'
import { useApiMutation } from '@renderer/lib/api'
import { copyText } from '@renderer/screens/clients/kit/ui'

/** Every query a change to an AML check can affect. */
export const AML_QUERIES: readonly Channel[] = ['aml.list', 'aml.summary', 'aml.forClient', 'aml.get', 'onboarding.gaps', 'onboarding.forClient', 'clients.deleteCheck']

/** Every query a change to an issue can affect. */
export const ISSUE_QUERIES: readonly Channel[] = ['issues.list', 'issues.summary', 'issues.get']

/** What SealedIdNumberView draws the number from, besides its label and whether one is held. */
export interface SealedIdNumberState {
  /** The number while it is shown; null while hidden. */
  shown: string | null
  /** True while the number is being read. */
  busy: boolean
  onReveal: () => void
  onHide: () => void
  /** Copies the number, reading it first while it is hidden. */
  onCopy: () => void
}

/**
 * The sealed ID document number of a check: read through `aml.reveal` when
 * shown or copied (asking for the password again when it wasn't given
 * lately), kept until hidden, and copied with a toast.
 */
export function useSealedIdNumber(checkId: number, label: string): SealedIdNumberState {
  const [shown, setShown] = useState<string | null>(null)
  const look = useApiMutation('aml.reveal')
  const open = async (): Promise<string | null> => {
    if (shown) return shown
    let r: AmlRevealResult
    try {
      // The number asks for the password again when it wasn't given lately (OD-7); the question is answered here, not as an error.
      r = await withReauth(() => look.mutateAsync({ id: checkId }), { action: REAUTH_ACTIONS.idNumber })
    } catch (err) {
      if (!(err instanceof ReauthCancelled)) toast.error(`The ${label.toLowerCase()} couldn’t be shown`, { description: err instanceof Error ? err.message : String(err) })
      return null
    }
    if (!r.value) return null
    setShown(r.value)
    return r.value
  }
  return {
    shown,
    busy: look.isPending,
    onReveal: () => void open(),
    onHide: () => setShown(null),
    onCopy: () => {
      void open().then((v) => {
        if (v) void copyText(v, label)
      })
    }
  }
}
