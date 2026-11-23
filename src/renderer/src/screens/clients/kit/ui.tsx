/**
 * Small pieces the client list, the client file and its tabs share: the
 * status pill, a person, a reference with its copy button (sealed ones
 * masked until asked for), the client's error states, a definition list
 * and the form dialog every register uses. Owned by the clients domain.
 *
 * The drawn pieces are in ClientKitUiView.tsx and the state and actions in
 * useClientKitUi.ts (03_UI_Spec §7.1, OD-2 strict). This file keeps every
 * name and its props, so importers do not change: the pieces with state
 * take it from the hook and draw the presenter; the rest are re-exported.
 */
import type { ReferenceNote } from '@shared/contracts/clients'
import { ClientProblemView, CopyButtonView, FormDialogView, KeyReferenceView, SealedReferenceView, type FormDialogProps } from './ClientKitUiView'
import { clientProblem, useCopyButton, useFormDialog, useSealedReference, type SealedFieldRef } from './useClientKitUi'

export { Facts, NoteMark, PersonChip, QuietEmpty, StatusBadge, typeLabel, type Fact, type FormDialogProps } from './ClientKitUiView'
export { CLIENT_QUERIES, copyText, refusedField } from './useClientKitUi'

// ── Copying ─────────────────────────────────────────────────────────────────

export function CopyButton({ value, what, size = 'sm' }: { value: string; what: string; size?: 'sm' | 'md' }): JSX.Element {
  const s = useCopyButton(value, what)
  return <CopyButtonView what={what} size={size} {...s} />
}

/** A reference with its label, a note when it doesn't pass, and a copy button. */
export function KeyReference({ label, value, display, note, className }: { label: string; value: string; display?: string; note?: ReferenceNote; className?: string }): JSX.Element {
  const s = useCopyButton(value, label)
  return <KeyReferenceView label={label} value={value} display={display} note={note} className={className} {...s} />
}

/**
 * A sealed value (an NI number, an authentication code): dots until asked
 * for, drawn by the design system's sealed value (D-05). Showing or copying
 * it is recorded in the audit log. An NI number is
 * shown only to a manager or a partner who entered their password lately: a
 * refusal for want of it asks for the password and tries once more.
 */
export function SealedReference({
  label,
  set,
  reveal,
  note,
  bare = false,
  className
}: {
  label: string
  set: boolean
  reveal: SealedFieldRef
  note?: ReferenceNote
  /** Just the value and its buttons (in a table cell), without the label above it. */
  bare?: boolean
  className?: string
}): JSX.Element {
  const s = useSealedReference(label, reveal)
  return <SealedReferenceView label={label} set={set} note={note} bare={bare} className={className} {...s} />
}

// ── When a client can't be read ─────────────────────────────────────────────

/** Not found and not yours get calm explanations; anything else, the problem and Try again. */
export function ClientProblem({ error, onRetry, retrying, size = 'md', what = 'This' }: { error: unknown; onRetry: () => void; retrying?: boolean; size?: 'sm' | 'md'; what?: string }): JSX.Element {
  return <ClientProblemView {...clientProblem(error)} error={error} onRetry={onRetry} retrying={retrying} size={size} what={what} />
}

// ── The form dialog every register uses ─────────────────────────────────────

export function FormDialog({ onSave, ...props }: FormDialogProps): JSX.Element {
  const s = useFormDialog(onSave)
  return <FormDialogView {...props} {...s} />
}

/** The design system's field pair, under the name this kit's screens use (D-05). */
export { FieldPair as Pair } from '@renderer/components/ui'
