/**
 * The clients kit's state and actions (03_UI_Spec §7.1, OD-2 strict): the
 * queries a change to a client makes stale, copying with its toasts, the
 * copy button's tick, showing a sealed value, which calm words a client's
 * error gets, the field a refusal names, and the form dialog's save. The
 * kit's drawn pieces are in ClientKitUiView.tsx, which draws what these
 * return; ui.tsx joins the two under the names the client list, the client
 * file and its tabs import. Owned by the clients domain.
 *
 * The channel: `clients.reveal`, through withReauth (an NI number asks for
 * the password again when it wasn't given lately, OD-7); showing or copying
 * a sealed value is recorded in the audit log. It changes nothing, so it
 * makes no query stale.
 *
 *   const s = useSealedReference(label, reveal)
 *   <SealedReferenceView label={label} set={set} {...s} />
 */
import { useState } from 'react'
import type { RevealResult } from '@shared/contracts/clients'
import type { Channel } from '@shared/ipc/contract'
import { toast } from '@renderer/stores/toast'
import { useReadOnly } from '@renderer/components/licence/useLicence'
import { ReauthCancelled, withReauth } from '@renderer/components/session/reauth'
import { ApiCallError, useApiMutation } from '@renderer/lib/api'
import { navigate } from '@renderer/stores/router'

/** Every query a change to a client can affect, so the screens read them again. */
export const CLIENT_QUERIES: readonly Channel[] = [
  'clients.list',
  'clients.get',
  'clients.search',
  'clients.matchingIds',
  'clients.filterOptions',
  'clients.contacts',
  'clients.services',
  'clients.registers',
  'clients.deleteCheck',
  // Their status starts and ends the checklist, and the letter's date settles a step of it.
  'clientOnboarding.get'
]

// ── Copying ─────────────────────────────────────────────────────────────────

/** Copies text, saying so; if the clipboard can't be reached, says what to do instead. */
export async function copyText(text: string, what: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text)
    toast.success(`${what} copied`)
    return true
  } catch {
    toast.error(`The ${what.charAt(0).toLowerCase()}${what.slice(1)} couldn’t be copied`, { description: 'Select it and copy it with Ctrl+C instead.' })
    return false
  }
}

export interface CopyButtonState {
  /** Just copied: the button shows a tick for a second and a half. */
  done: boolean
  /** Copy the value, with the toast that says so (or what to do instead). */
  onCopy: () => void
}

/** A copy button's state: copying `value`, named `what` in the toasts, and the tick once it has worked. */
export function useCopyButton(value: string, what: string): CopyButtonState {
  const [done, setDone] = useState(false)
  return {
    done,
    onCopy: () => {
      void copyText(value, what).then((ok) => {
        if (!ok) return
        setDone(true)
        setTimeout(() => setDone(false), 1500)
      })
    }
  }
}

// ── A sealed value ──────────────────────────────────────────────────────────

/** Which sealed value to show: a client's or a member's NI number, or a company's authentication code. */
export interface SealedFieldRef {
  kind: 'client' | 'member'
  id: number
  field: 'nino' | 'chAuthCode'
}

export interface SealedReferenceState {
  /** The value as shown once asked for; null while it is dots. */
  revealed: string | null
  /** The value is being fetched. */
  busy: boolean
  /** Show the value (asking for the password first when an NI number needs it). */
  onReveal: () => void
  /** Back to dots. */
  onHide: () => void
  /** Copy the value, fetching it first if it isn't shown. */
  onCopy: () => void
}

/**
 * A sealed value's state: dots until asked for. An NI number is shown only
 * to a manager or a partner who entered their password lately: a refusal
 * for want of it asks for the password and tries once more; cancelling the
 * question is not an error. Once fetched, the value is kept until hidden.
 */
export function useSealedReference(label: string, reveal: SealedFieldRef): SealedReferenceState {
  const [shown, setShown] = useState<{ value: string; display: string } | null>(null)
  const look = useApiMutation('clients.reveal')
  const open = async (): Promise<{ value: string; display: string } | null> => {
    if (shown) return shown
    let r: RevealResult
    try {
      // An NI number asks for the password again when it wasn't given lately (OD-7); the question is answered here, not as an error.
      r = await withReauth(() => look.mutateAsync(reveal), { action: reveal.field === 'nino' ? 'show the NI number' : `show the ${label.toLowerCase()}` })
    } catch (err) {
      if (!(err instanceof ReauthCancelled)) toast.error(`The ${label.toLowerCase()} couldn’t be shown`, { description: err instanceof Error ? err.message : String(err) })
      return null
    }
    if (!r.value) return null
    const v = { value: r.value, display: r.display ?? r.value }
    setShown(v)
    return v
  }
  return {
    revealed: shown ? shown.display : null,
    busy: look.isPending,
    onReveal: () => void open(),
    onHide: () => setShown(null),
    onCopy: () => {
      void open().then((v) => v && copyText(v.value, label))
    }
  }
}

// ── When a client can't be read ─────────────────────────────────────────────

export interface ClientProblemState {
  /** Not found and not yours get calm explanations; anything else, the problem and Try again. */
  kind: 'not_found' | 'forbidden' | 'other'
  /** The refusal's own sentence (shown when the client isn't one of yours). */
  message: string
  /** Open the client list (the client isn't in the practice). */
  onOpenList: () => void
  /** Show the person's own clients (the client isn't one of theirs). */
  onShowMine: () => void
}

/** Which calm words a client's error gets, and where its buttons go. */
export function clientProblem(error: unknown): ClientProblemState {
  const code = error instanceof ApiCallError ? error.code : null
  return {
    kind: code === 'not_found' ? 'not_found' : code === 'forbidden' ? 'forbidden' : 'other',
    message: error instanceof Error ? error.message : String(error),
    onOpenList: () => navigate('clients'),
    onShowMine: () => navigate('clients', { assignee: 'me' })
  }
}

// ── The form dialog every register uses ─────────────────────────────────────

/** The field a refusal names, so the dialog can show it under the right box. */
export function refusedField(error: unknown): { field: string | null; message: string } {
  if (error instanceof ApiCallError) return { field: error.field ?? null, message: error.message }
  return { field: null, message: 'Something went wrong, so that wasn’t saved. Try again, and if it keeps happening, restart AETERNA CRM.' }
}

export interface FormDialogState {
  /** The form was submitted (the save button, or Enter in a box). */
  onSubmit: () => void
}

/** The form dialog's save: Enter in a box can still submit the form, so while read-only nothing is saved (the note in the dialog says why). */
export function useFormDialog(onSave: () => void): FormDialogState {
  const { readOnly } = useReadOnly()
  return {
    onSubmit: () => {
      if (!readOnly) onSave()
    }
  }
}
