/**
 * Making a new enquiry of a held message (block 11C, 08 §6; 02_AppFlow
 * §13.13): what the enquiry form starts with, where each file goes, and the
 * one call that does it all, for NewEnquiryDialog.tsx. Owned by the messages
 * domain.
 *
 * The channel is `messages.fileToEnquiry` with no enquiry: the new one, the
 * message on its timeline and its files in one step. The form itself, with
 * whoever this may be already, is the enquiry form's (useEnquiryDialog.ts).
 */
import { useState } from 'react'
import type { HeldMessageDetail } from '@shared/contracts/messages'
import type { EnquiryInput } from '@shared/contracts/intake'
import { ENQUIRY_LIMITS } from '@shared/domain/intake'
import { useApiMutation } from '@renderer/lib/api'
import { currentSwitches } from '@renderer/lib/switches'
import { ENQUIRY_QUERIES } from '@renderer/screens/enquiries/enquiriesKit'
import type { EnquiryForm } from '@renderer/screens/enquiries/useEnquiryDialog'
import { navigate } from '@renderer/stores/router'
import { toast } from '@renderer/stores/toast'
import { choicesOf, MESSAGE_QUERIES, usualPlaces, type Places, type PlaceValue } from './messagesKit'

const CHANGED = [...MESSAGE_QUERIES, ...ENQUIRY_QUERIES]

/** What the form starts with, so that it can be accepted as it stands: who wrote, how to answer, and what about. */
export function startFrom(message: HeldMessageDetail): Partial<EnquiryForm> {
  const about = message.subject ?? message.body.split('\n').find((line) => line.trim() !== '') ?? ''
  return {
    name: message.senderName ?? message.senderAddress,
    ...(message.channel === 'email' ? { email: message.senderAddress, source: 'email' } : { phone: message.senderAddress, source: 'whatsapp' }),
    wants: about.trim().slice(0, ENQUIRY_LIMITS.wants)
  }
}

/** Says which files an enquiry's folder didn't take, and that they are kept all the same. */
export function sayKeptInstead(kept: ReadonlyArray<{ name: string; reason: string }>): void {
  for (const file of kept) toast.warning(`${file.name} is kept encrypted with the enquiry instead`, { description: file.reason })
}

export interface NewEnquiryDialogState {
  startWith: Partial<EnquiryForm>
  saveWith: { save: (values: EnquiryInput, refused: (error: unknown) => void) => void; saving: boolean }
  places: Places
  setPlace: (id: number, place: PlaceValue) => void
  /** Client folders are on, so the enquiry has a folder. */
  withFolders: boolean
}

export function useNewEnquiryDialog(message: HeldMessageDetail, done: () => void): NewEnquiryDialogState {
  const withFolders = currentSwitches().clientFolders
  const [startWith] = useState(() => startFrom(message))
  const [places, setPlaces] = useState(() => usualPlaces(message.files, withFolders))
  const file = useApiMutation('messages.fileToEnquiry', { invalidates: CHANGED })

  return {
    startWith,
    saveWith: {
      saving: file.isPending,
      save: (values, refused) =>
        file.mutate(
          { id: message.id, enquiryId: null, values, files: choicesOf(places) },
          {
            onSuccess: ({ enquiryId, keptInstead }) => {
              toast.success(`${values.name} added to the enquiries`, { action: { label: 'Open', onClick: () => navigate('enquiry', { enquiryId }) } })
              sayKeptInstead(keptInstead)
              done()
            },
            onError: refused
          }
        )
    },
    places,
    setPlace: (id, place) => setPlaces((now) => ({ ...now, [id]: place })),
    withFolders
  }
}
