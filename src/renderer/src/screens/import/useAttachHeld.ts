/**
 * Attach to a client (07 §4.2, §7.3): state and the call for
 * AttachHeldDialog.tsx, which draws what this returns (03_UI_Spec §7.1,
 * OD-2 strict). Owned by the import domain. Partners only (OD-19 (a)): the
 * route asks for a partner, and main refuses everyone else.
 *
 * One held row, an email address or an orphan login, goes to the client
 * chosen with ClientPicker through `import.attributeHeld { id, clientId,
 * name? }`:
 *  - an email address becomes a contact on the client's file (or the
 *    client's contact that already holds it), named as typed here or, left
 *    empty, by the workbook's name on record; main refuses an address with
 *    neither (field 'name'), and the dialog asks for one under the field;
 *  - a login takes only the client (no name is sent), and the next passwords
 *    preview matches its CRED_ID to that client (07 §8).
 * Either way the row is no longer held and its value is deleted. Success
 * says the client's name in a toast and invalidates the held rows, the
 * tiles' summary and the client's records (the new contact), so the list
 * refreshes; the dialog then closes. Attaching is refused while AETERNA CRM
 * is read-only (P5.23), so the dialog's button is a WriteButton.
 *
 *   const a = useAttachHeld(row, onClose)
 *   a.setClient(client); a.attach()
 */
import { useState } from 'react'
import { CLIENT_LIMITS } from '@shared/domain/clients'
import type { HeldAttributeInput, HeldAttribution, HeldRow, HeldRowKind } from '@shared/contracts/import'
import type { Channel } from '@shared/ipc/contract'
import { toast } from '@renderer/components/ui'
import { useApiMutation } from '@renderer/lib/api'
import { CLIENT_QUERIES, refusedField } from '@renderer/screens/clients/kit/ui'

/** The client chosen, as ClientPicker gives it. */
export interface AttachClient {
  id: number
  name: string
  code: string
}

/** Every query an attachment changes: the held rows, the tiles, and the client's records (an email address becomes a contact). */
const ATTACH_QUERIES: readonly Channel[] = ['import.heldList', 'import.heldSummary', ...CLIENT_QUERIES]

/** What a missing client is called, by the row's kind. */
const CHOOSE_CLIENT: Record<HeldRowKind, string> = {
  email: 'Choose the client this email address belongs to.',
  login: 'Choose the client this login belongs to.'
}

export interface AttachHeldState {
  /** The row's kind: it decides the words and whether a contact's name is asked for. */
  kind: HeldRowKind
  /** Where in the workbook: "Email_Directory row 212 (EM-0457)". */
  sourceRef: string
  /** The client chosen, or null. */
  client: AttachClient | null
  setClient: (client: AttachClient | null) => void
  /** Asks for the new contact's name: an email address only (a login ignores it). */
  asksName: boolean
  /** The contact's name as typed; left empty, the workbook's name on record is used. */
  name: string
  setName: (value: string) => void
  /** The longest name a contact takes. */
  nameMax: number
  /** A problem under its field: no client chosen, or no name to give the contact. */
  errors: { client: string | null; name: string | null }
  /** A refusal that belongs to no field (the row is no longer held, or its value can't be opened). */
  problem: string | null
  /** Checks a client is chosen, then attaches the row. */
  attach: () => void
  attaching: boolean
  /** Closes the dialog, unless the attachment is on its way. */
  close: () => void
}

/** The toast's line under the client's name: what the attachment did. */
function attachedLine(kind: HeldRowKind, r: HeldAttribution): string {
  if (kind === 'login') return 'The login is matched to this client the next time the workbook’s passwords are previewed.'
  return r.contactReused
    ? 'The client already had a contact with this address, so none was added. It is no longer held here.'
    : 'The address is a contact on the client’s file now, and no longer held here.'
}

export function useAttachHeld(row: HeldRow, onClose: () => void): AttachHeldState {
  const [client, setClientState] = useState<AttachClient | null>(null)
  const [name, setNameState] = useState('')
  const [errors, setErrors] = useState<AttachHeldState['errors']>({ client: null, name: null })
  const [problem, setProblem] = useState<string | null>(null)
  const attribute = useApiMutation('import.attributeHeld', { invalidates: ATTACH_QUERIES })
  const asksName = row.kind === 'email'
  const attaching = attribute.isPending

  const setClient = (next: AttachClient | null): void => {
    setClientState(next)
    setErrors((e) => ({ ...e, client: null }))
  }
  const setName = (value: string): void => {
    setNameState(value)
    setErrors((e) => ({ ...e, name: null }))
  }

  const attach = (): void => {
    if (attaching) return
    setProblem(null)
    if (!client) {
      setErrors((e) => ({ ...e, client: CHOOSE_CLIENT[row.kind] }))
      return
    }
    const typed = name.trim()
    const req: HeldAttributeInput = asksName ? { id: row.id, clientId: client.id, name: typed || null } : { id: row.id, clientId: client.id }
    attribute.mutate(req, {
      onSuccess: (r) => {
        toast.success(`Attached to ${client.name}`, { description: attachedLine(row.kind, r) })
        onClose()
      },
      onError: (err) => {
        const f = refusedField(err)
        if (f.field === 'clientId') setErrors((e) => ({ ...e, client: f.message }))
        else if (f.field === 'name' && asksName)
          setErrors((e) => ({ ...e, name: typed ? f.message : 'The workbook gives no name on record for this address, so enter the contact’s name.' }))
        else setProblem(f.message)
      }
    })
  }

  return {
    kind: row.kind,
    sourceRef: row.sourceRef,
    client,
    setClient,
    asksName,
    name,
    setName,
    nameMax: CLIENT_LIMITS.name,
    errors,
    problem,
    attach,
    attaching,
    close: () => {
      if (!attaching) onClose()
    }
  }
}
