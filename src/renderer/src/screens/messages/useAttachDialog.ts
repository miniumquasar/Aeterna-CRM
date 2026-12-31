/**
 * Attaching a held message to a client or an open enquiry: state and actions
 * for AttachDialogView.tsx, which draws what this returns (03_UI_Spec §7.1,
 * OD-2 strict). Owned by the messages domain.
 *
 * The channels are `messages.fileToClient` and `messages.fileToEnquiry`:
 * the message, and each of its files where it was chosen to go, in one step.
 * Whoever the message may be from is offered first; anybody else is found by
 * the client's and the enquiry's pickers.
 *
 *   <AttachDialogView {...useAttachDialog(props)} />
 */
import { useState } from 'react'
import type { EnquiryMatch } from '@shared/contracts/intake'
import type { HeldMessageDetail, MessageCandidate } from '@shared/contracts/messages'
import { useApiMutation } from '@renderer/lib/api'
import { currentSwitches } from '@renderer/lib/switches'
import { useFormErrors } from '@renderer/screens/clients/kit/form'
import { COMMS_QUERIES } from '@renderer/screens/comms/kit'
import { ENQUIRY_QUERIES } from '@renderer/screens/enquiries/enquiriesKit'
import type { ChosenEnquiry } from '@renderer/screens/enquiries/EnquiryPicker'
import { FILES_QUERIES } from '@renderer/screens/files/useAddingFiles'
import { navigate } from '@renderer/stores/router'
import { toast } from '@renderer/stores/toast'
import { choicesOf, likely, MESSAGE_QUERIES, usualPlaces, type Places, type PlaceValue } from './messagesKit'
import { sayKeptInstead } from './useNewEnquiryDialog'

export interface AttachDialogProps {
  message: HeldMessageDetail
  /** Whoever it may be from, the likeliest first. */
  candidates: readonly MessageCandidate[]
  /** Somebody chosen before the dialog was opened. */
  chosen: EnquiryMatch | null
  /** It is attached now. */
  done: () => void
  onClose: () => void
}

/** Who is chosen: a candidate (`client-41`, `enquiry-5`), or somebody else, who is then looked for. */
export type Whom = `client-${number}` | `enquiry-${number}` | 'client' | 'enquiry'
export interface PickedClient {
  id: number
  name: string
  code: string
}

export interface AttachDialogState {
  candidates: readonly MessageCandidate[]
  whom: Whom
  setWhom: (whom: Whom) => void
  client: PickedClient | null
  setClient: (client: PickedClient | null) => void
  enquiry: ChosenEnquiry | null
  setEnquiry: (enquiry: ChosenEnquiry | null) => void
  /** Nobody was chosen, in words. */
  whomError: string | null
  /** A client is chosen whom the sender isn't remembered for yet: whether to. */
  remember: boolean | null
  setRemember: (remember: boolean) => void
  message: HeldMessageDetail
  places: Places
  setPlace: (id: number, place: PlaceValue) => void
  withFolders: boolean
  problem: string | null
  saving: boolean
  save: () => void
  onClose: () => void
}

const TO_CLIENT = [...MESSAGE_QUERIES, ...COMMS_QUERIES, ...FILES_QUERIES]
const TO_ENQUIRY = [...MESSAGE_QUERIES, ...ENQUIRY_QUERIES]
const keyOf = (match: Pick<EnquiryMatch, 'kind' | 'id'>): Whom => `${match.kind}-${match.id}`

export function useAttachDialog({ message, candidates, chosen, done, onClose }: AttachDialogProps): AttachDialogState {
  const withFolders = currentSwitches().clientFolders
  const [offered] = useState<readonly MessageCandidate[]>(() => (chosen && !candidates.some((c) => keyOf(c) === keyOf(chosen)) ? [{ ...chosen, remembered: false }, ...candidates] : candidates))
  const [whom, setWhom] = useState<Whom>(() => (chosen ? keyOf(chosen) : offered.length > 0 ? keyOf(offered[0]) : 'client'))
  const [client, setClient] = useState<PickedClient | null>(null)
  const [enquiry, setEnquiry] = useState<ChosenEnquiry | null>(null)
  const [asked, setAsked] = useState(false)
  const [ticked, setTicked] = useState<boolean | null>(null)
  const [places, setPlaces] = useState(() => usualPlaces(message.files, withFolders))
  const refusals = useFormErrors()
  const toClient = useApiMutation('messages.fileToClient', { invalidates: TO_CLIENT })
  const toEnquiry = useApiMutation('messages.fileToEnquiry', { invalidates: TO_ENQUIRY })

  const candidate = offered.find((c) => keyOf(c) === whom)
  const target = candidate ?? (whom === 'client' ? client && { kind: 'client' as const, ...client } : whom === 'enquiry' ? enquiry && { kind: 'enquiry' as const, ...enquiry } : null)
  // Somebody the app would find again by the address or the number needs no remembering, so that isn't ticked for them.
  // Nor does anybody the practice wrote to: that is no sender.
  const remember = target?.kind !== 'client' || candidate?.remembered || message.sent ? null : (ticked ?? !(candidate && likely(candidate)))

  const save = (): void => {
    setAsked(true)
    if (!target) return
    refusals.reset()
    const files = choicesOf(places)
    if (target.kind === 'client') {
      const { id: clientId, name } = target
      toClient.mutate(
        { id: message.id, clientId, files, ...(remember === null ? {} : { remember }) },
        {
          onSuccess: ({ emailNotKept }) => {
            if (emailNotKept) toast.warning('The email itself isn’t in the client’s folder', { description: `${emailNotKept} What it says is in the conversation.` })
            toast.success(`Attached to ${name}`, { action: { label: 'Open', onClick: () => navigate('clientFile', { clientId, tab: 'communications' }) } })
            done()
          },
          onError: refusals.fail
        }
      )
      return
    }
    const { id: enquiryId, name } = target
    toEnquiry.mutate(
      { id: message.id, enquiryId, files },
      {
        onSuccess: ({ keptInstead }) => {
          toast.success(`Attached to ${name}’s enquiry`, { action: { label: 'Open', onClick: () => navigate('enquiry', { enquiryId }) } })
          sayKeptInstead(keptInstead)
          done()
        },
        onError: refusals.fail
      }
    )
  }

  return {
    candidates: offered,
    whom,
    setWhom: (next) => {
      setWhom(next)
      setAsked(false)
    },
    client,
    setClient,
    enquiry,
    setEnquiry,
    whomError: asked && !target ? (whom === 'client' ? 'Choose the client.' : 'Choose the enquiry.') : null,
    remember,
    setRemember: setTicked,
    message,
    places,
    setPlace: (id, place) => setPlaces((now) => ({ ...now, [id]: place })),
    withFolders,
    // The one box the main process can name here is the files', and its sentence says all there is to do.
    problem: refusals.problem ?? Object.values(refusals.errors)[0] ?? null,
    saving: toClient.isPending || toEnquiry.isPending,
    save,
    onClose
  }
}
