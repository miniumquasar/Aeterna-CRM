/**
 * Adding an enquiry, or changing one: state and actions for
 * EnquiryDialogView.tsx, which draws what this returns (03_UI_Spec §7.1, OD-2
 * strict). Owned by the intake domain.
 *
 * The channels:
 *  - `enquiries.duplicates`: whom this may be already, by what is typed, a
 *    moment after the last key;
 *  - `clients.filterOptions`: the people who can own an enquiry, read only for
 *    a manager or a partner (one that a member of staff adds is theirs);
 *  - `enquiries.save`: the enquiry. A new one is then opened.
 *
 * A new one can also be made of something: started with what that says
 * (`startWith`) and saved its own way (`saveWith`), as a held message is
 * (screens/messages/useNewEnquiryDialog.ts).
 *
 *   <EnquiryDialogView {...useEnquiryDialog({ enquiry, onClose })} />
 */
import { useState } from 'react'
import { keepPreviousData } from '@tanstack/react-query'
import type { PersonRef } from '@shared/contracts/clients'
import type { Enquiry, EnquiryDuplicates, EnquiryInput, EnquiryMatch } from '@shared/contracts/intake'
import { emailProblem, hasCompanyRecord, phoneProblem, typeFromName, type ClientType } from '@shared/domain/clients'
import type { EnquirySource } from '@shared/domain/intake'
import { roleAtLeast } from '@shared/domain/roles'
import { useApiMutation, useApiQuery } from '@renderer/lib/api'
import { useDebounced } from '@renderer/lib/hooks'
import { useFormErrors } from '@renderer/screens/clients/kit/form'
import { navigate } from '@renderer/stores/router'
import { useActor } from '@renderer/stores/session'
import { toast } from '@renderer/stores/toast'
import type { ChosenCompany } from './CompanyLookup'
import { ENQUIRY_QUERIES } from './enquiriesKit'

export interface EnquiryDialogProps {
  /** The enquiry to change, or null for a new one. */
  enquiry: Enquiry | null
  /** What a new one starts with. */
  startWith?: Partial<EnquiryForm>
  /** How a new one is saved, where that isn't `enquiries.save`; `refused` shows what was wrong. */
  saveWith?: { save: (values: EnquiryInput, refused: (error: unknown) => void) => void; saving: boolean }
  onClose: () => void
}

/** The boxes, as typed. */
export interface EnquiryForm {
  name: string
  type: ClientType | null
  contactName: string
  email: string
  phone: string
  companyNumber: string
  source: EnquirySource
  sourceDetail: string
  wants: string
  ownerId: number | null
}

export interface EnquiryDialogState {
  /** Changing one, not adding one. */
  changing: boolean
  form: EnquiryForm
  /** The type shown came from the name, as nobody has chosen one yet. */
  typeFromName: boolean
  /** Changes one box, and clears what was said under it. */
  change: <K extends keyof EnquiryForm>(box: K, value: EnquiryForm[K]) => void
  /** Companies House is of use: the type isn't a person's. */
  offerLookup: boolean
  takeCompany: (company: ChosenCompany) => void
  found: EnquiryDuplicates | undefined
  openMatch: (match: EnquiryMatch) => void
  /** A manager or a partner chooses the owner. */
  manager: boolean
  people: PersonRef[]
  /** What to say under a box, or null. */
  error: (box: keyof EnquiryForm) => string | null
  /** A refusal that names no box. */
  problem: string | null
  saving: boolean
  save: () => void
  onClose: () => void
}

/** How long after the last key duplicates are looked for (milliseconds). */
export const LOOK_AFTER_MS = 300

const started = (e: Enquiry | null, startWith: Partial<EnquiryForm> = {}): EnquiryForm => ({
  name: e?.name ?? '',
  type: e?.type ?? null,
  contactName: e?.contactName ?? '',
  email: e?.email ?? '',
  phone: e?.phone ?? '',
  companyNumber: e?.companyNumber ?? '',
  source: e?.source ?? 'phone',
  sourceDetail: e?.sourceDetail ?? '',
  wants: e?.wants ?? '',
  ownerId: e?.owner?.id ?? null,
  ...startWith
})

const filled = (text: string): string | null => text.trim() || null

export function useEnquiryDialog({ enquiry, startWith, saveWith, onClose }: EnquiryDialogProps): EnquiryDialogState {
  const manager = roleAtLeast(useActor()?.role, 'manager')
  const [form, setForm] = useState(() => started(enquiry, startWith))
  const [typeChosen, setTypeChosen] = useState(enquiry !== null)
  const [local, setLocal] = useState<Partial<Record<keyof EnquiryForm, string>>>({})
  const refusals = useFormErrors()
  const save = useApiMutation('enquiries.save', { invalidates: ENQUIRY_QUERIES })
  const options = useApiQuery('clients.filterOptions', undefined, { enabled: manager })

  // Until a type is chosen, the name says it where it can ('Harbour Test Ltd', 'Quay Test LLP').
  const guessed = typeFromName(form.name)
  const type = typeChosen ? form.type : guessed

  const typed = useDebounced(JSON.stringify([form.name, form.email, form.phone, form.companyNumber].map((text) => text.trim())), LOOK_AFTER_MS)
  const [name, email, phone, companyNumber] = JSON.parse(typed) as string[]
  const duplicates = useApiQuery(
    'enquiries.duplicates',
    { id: enquiry?.id ?? null, values: { name, email: email || null, phone: phone || null, companyNumber: companyNumber || null } },
    { enabled: name.length > 2, placeholderData: keepPreviousData, retry: false }
  )

  const change = <K extends keyof EnquiryForm>(box: K, value: EnquiryForm[K]): void => {
    setForm((f) => ({ ...f, [box]: value }))
    if (box === 'type') setTypeChosen(true)
    setLocal(({ [box]: _gone, ...rest }) => rest as typeof local)
    refusals.clear(box)
  }

  const submit = (): void => {
    const wrong: typeof local = {}
    if (!form.name.trim()) wrong.name = 'Enter a name: the person’s, or the business’s.'
    const badEmail = emailProblem(form.email)
    if (badEmail) wrong.email = badEmail
    const badPhone = phoneProblem(form.phone)
    if (badPhone) wrong.phone = badPhone
    setLocal(wrong)
    if (Object.keys(wrong).length > 0) return
    refusals.reset()
    const values = {
      name: form.name.trim(), type, contactName: filled(form.contactName), email: filled(form.email), phone: filled(form.phone), companyNumber: filled(form.companyNumber),
      source: form.source, sourceDetail: filled(form.sourceDetail), wants: filled(form.wants), ...(manager ? { ownerId: form.ownerId } : {})
    }
    if (saveWith) return saveWith.save(values, refusals.fail)
    save.mutate(
      { id: enquiry?.id ?? null, values },
      {
        onSuccess: (saved) => {
          toast.success(enquiry ? 'Saved' : `${saved.name} added to the enquiries`)
          onClose()
          if (!enquiry) navigate('enquiry', { enquiryId: saved.id })
        },
        onError: refusals.fail
      }
    )
  }

  return {
    changing: enquiry !== null,
    form: { ...form, type },
    typeFromName: !typeChosen && guessed !== null,
    change,
    offerLookup: type === null || hasCompanyRecord(type),
    takeCompany: (company) => {
      change('name', company.name)
      change('companyNumber', company.companyNumber)
      change('type', company.type)
    },
    found: name.length > 2 ? duplicates.data : undefined,
    openMatch: (match) => {
      onClose()
      if (match.kind === 'client') navigate('clientFile', { clientId: match.id })
      else navigate('enquiry', { enquiryId: match.id })
    },
    manager,
    people: options.data?.people ?? [],
    error: (box) => local[box] ?? refusals.errors[box] ?? null,
    // What is wrong with the files of a message names a box this form doesn't have.
    problem: refusals.problem ?? refusals.errors.files ?? null,
    saving: saveWith?.saving ?? save.isPending,
    save: submit,
    onClose
  }
}
