/**
 * Converting an enquiry to a client: state and actions for ConvertDialogView.tsx,
 * which draws what this returns (03_UI_Spec §7.1, OD-2 strict). Owned by the
 * intake domain.
 *
 * The channels:
 *  - `clients.nextCode`: the code it is given when none is typed;
 *  - `enquiries.timeline` and `enquiryFiles.list` (while client folders are
 *    on): how much goes with it;
 *  - `enquiries.duplicates`: whom it may be already, looked for once more;
 *  - `enquiries.convert`: all of it, or none of it and why.
 *
 *   <ConvertDialogView {...useConvertDialog({ enquiry, onClose })} />
 */
import { useState } from 'react'
import type { Enquiry, EnquiryDuplicates, EnquiryMatch } from '@shared/contracts/intake'
import type { ClientType } from '@shared/domain/clients'
import { useApiMutation, useApiQuery } from '@renderer/lib/api'
import { plural } from '@renderer/lib/format'
import { currentSwitches } from '@renderer/lib/switches'
import { useFormErrors } from '@renderer/screens/clients/kit/form'
import { CLIENT_QUERIES } from '@renderer/screens/clients/kit/ui'
import { navigate } from '@renderer/stores/router'
import { toast } from '@renderer/stores/toast'
import { ENQUIRY_QUERIES } from './enquiriesKit'

export interface ConvertDialogProps {
  enquiry: Enquiry
  onClose: () => void
}

export interface ConvertDialogState {
  name: string
  type: ClientType | null
  setType: (type: ClientType | null) => void
  code: string
  setCode: (code: string) => void
  nextCode: string | undefined
  /** Who looks after the client: the enquiry's owner. */
  carer: string | null
  /** What goes with it, in words: '4 timeline entries and 6 files'; null while that is being counted. */
  goesWithIt: string | null
  /** Client folders are on, so the enquiry has one. */
  withFolder: boolean
  found: EnquiryDuplicates | undefined
  openMatch: (match: EnquiryMatch) => void
  typeError: string | null
  codeError: string | null
  problem: string | null
  saving: boolean
  save: () => void
  onClose: () => void
}

const CHANGED = [...ENQUIRY_QUERIES, ...CLIENT_QUERIES]

export function useConvertDialog({ enquiry, onClose }: ConvertDialogProps): ConvertDialogState {
  const [type, setType] = useState<ClientType | null>(enquiry.type)
  const [code, setCode] = useState('')
  const refusals = useFormErrors()
  const withFolders = currentSwitches().clientFolders
  const next = useApiQuery('clients.nextCode', undefined)
  const timeline = useApiQuery('enquiries.timeline', { id: enquiry.id })
  const files = useApiQuery('enquiryFiles.list', { enquiryId: enquiry.id }, { enabled: withFolders })
  const duplicates = useApiQuery('enquiries.duplicates', { id: enquiry.id, values: { name: enquiry.name, email: enquiry.email, phone: enquiry.phone, companyNumber: enquiry.companyNumber } }, { retry: false })
  const convert = useApiMutation('enquiries.convert', { invalidates: CHANGED })

  // The steps stay with the enquiry; the rest becomes the client's.
  const entries = timeline.data?.filter((entry) => entry.kind !== 'step').length
  const parts = entries === undefined || (withFolders && files.data === undefined) ? null : [plural(entries, 'timeline entry', 'timeline entries'), ...(files.data ? [plural(files.data.files.length, 'file')] : [])]

  return {
    name: enquiry.name,
    type,
    setType: (next) => {
      setType(next)
      refusals.clear('type')
    },
    code,
    setCode: (text) => {
      setCode(text.toUpperCase())
      refusals.clear('code')
    },
    nextCode: next.data?.code,
    carer: enquiry.owner?.name ?? null,
    goesWithIt: parts?.join(' and ') ?? null,
    withFolder: withFolders,
    found: duplicates.data,
    openMatch: (match) => {
      onClose()
      if (match.kind === 'client') navigate('clientFile', { clientId: match.id })
      else navigate('enquiry', { enquiryId: match.id })
    },
    typeError: refusals.errors.type ?? null,
    codeError: refusals.errors.code ?? null,
    // A company number another client has names a box this dialog doesn't have: its sentence says all there is to do.
    problem: refusals.problem ?? refusals.errors.companyNumber ?? refusals.errors.email ?? refusals.errors.phone ?? null,
    saving: convert.isPending,
    save: () => {
      refusals.reset()
      convert.mutate(
        { id: enquiry.id, type, code: code.trim() || null },
        {
          onSuccess: ({ client, notes }) => {
            toast.success(`${client.name} is a client now, ${client.code}`, { description: notes.join(' ') || undefined })
            onClose()
            navigate('clientFile', { clientId: client.id })
          },
          onError: refusals.fail
        }
      )
    },
    onClose
  }
}
