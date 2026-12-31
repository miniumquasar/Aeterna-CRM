/**
 * New group reminder: state and actions for NewGroupDialogView.tsx, which
 * draws what this returns (03_UI_Spec §7.1, OD-2 strict). Owned by the
 * messages domain.
 *
 * Two steps. In the first a person chooses the group and writes the message:
 *  - `clients.filterOptions` for the services and the people, and
 *    `clients.list` for how many clients the group has;
 *  - `templates.list` for the templates, put in as they are, with their
 *    fields, since each client's are filled in for them.
 * In the second they see who gets it and who doesn't, before anything goes:
 *  - `groupMessages.preview`, worked out afresh each time the step is opened;
 *  - `templates.merge` for what one of them gets, word for word;
 *  - `groupMessages.start`, with the preview's key, so that it is refused when
 *    something has changed since; the list is then read again.
 */
import { useRef, useState, type RefObject } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import type { ClientFilterOptions } from '@shared/contracts/clients'
import type { GroupClient, GroupDraft, GroupFilter, GroupPreview } from '@shared/contracts/group-messages'
import { MOST_IN_A_GROUP } from '@shared/domain/group-messages'
import { useApiMutation, useApiQuery, type ApiCallError } from '@renderer/lib/api'
import { refusedField } from '@renderer/screens/clients/kit/ui'
import { COMMS_QUERIES, insertAt } from '@renderer/screens/comms/kit'
import { useConfirm } from '@renderer/stores/confirm'
import { toast } from '@renderer/stores/toast'
import { GROUP_QUERIES } from './useGroupReminder'

export interface NewGroupDialogState {
  step: 'write' | 'check'

  // Who it is for, and what it says.
  filter: GroupFilter
  setFilter: <K extends keyof GroupFilter>(key: K, value: GroupFilter[K] | null) => void
  options: Pick<ClientFilterOptions, 'services' | 'people'>
  /** How many clients the group has; undefined while they are counted. */
  size: number | undefined
  templateKey: string
  templates: Array<{ value: string; label: string }>
  chooseTemplate: (key: string) => void
  subject: string
  setSubject: (text: string) => void
  body: string
  setBody: (text: string) => void
  bodyRef: RefObject<HTMLTextAreaElement>
  insert: (text: string) => void
  errors: Readonly<Record<string, string>>
  /** Goes to the second step, once there is a group and a message. */
  check: () => void

  // Who gets it.
  back: () => void
  preview: GroupPreview | null
  previewProblem: { error: ApiCallError; retry: () => void; retrying: boolean } | null
  show: 'gets' | 'leftOut'
  setShow: (show: 'gets' | 'leftOut') => void
  /** Those who can get it, ticked or not; and those who can't. */
  able: GroupClient[]
  unable: GroupClient[]
  ticked: ReadonlySet<number>
  setTicked: (ids: ReadonlySet<number>) => void
  /** The client whose email is shown, and what it says. */
  reading: GroupClient | null
  read: (row: GroupClient) => void
  text: { subject: string; body: string } | null
  textProblem: string | null
  problem: string | null
  /** The list is up to date, somebody gets one, and email can be sent. */
  maySend: boolean
  send: () => void
  sending: boolean
}

const NO_OPTIONS = { services: [], people: [] }
const NOT_TICKED: ReadonlySet<number> = new Set()

export function useNewGroupDialog(started: (id: number) => void): NewGroupDialogState {
  const [step, setStep] = useState<'write' | 'check'>('write')
  const [filter, setFilter] = useState<GroupFilter>({})
  const [templateKey, setTemplateKey] = useState('')
  const [subject, setSubject] = useState('')
  const [body, setBody] = useState('')
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [leftOut, setLeftOut] = useState(NOT_TICKED)
  const [show, setShow] = useState<'gets' | 'leftOut'>('gets')
  const [readingId, setReadingId] = useState<number | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const bodyRef = useRef<HTMLTextAreaElement>(null)
  const confirm = useConfirm()
  const queryClient = useQueryClient()

  const options = useApiQuery('clients.filterOptions', undefined)
  const counted = useApiQuery('clients.list', { view: 'current', pageSize: 1, ...filter })
  const templates = useApiQuery('templates.list', undefined, { staleTime: 60_000 })
  const draft: GroupDraft = { filter, templateKey: templateKey || null, subject: subject.trim(), body }
  const checking = step === 'check'
  // Never one worked out before: a client may have been put right since.
  const preview = useApiQuery('groupMessages.preview', draft, { enabled: checking, staleTime: 0, gcTime: 0 })
  const found = checking ? (preview.data ?? null) : null
  const able = found?.clients.filter((c) => c.leftOutFor === null) ?? []
  const unable = found?.clients.filter((c) => c.leftOutFor !== null) ?? []
  const reading = able.find((c) => c.client.id === readingId) ?? able[0] ?? null
  const text = useApiQuery('templates.merge', { clientId: reading?.client.id ?? null, subject: draft.subject, body }, { enabled: reading !== null })
  const start = useApiMutation('groupMessages.start', { invalidates: [...GROUP_QUERIES, ...COMMS_QUERIES] })
  const ticked = new Set(able.map((c) => c.client.id).filter((id) => !leftOut.has(id)))
  const size = counted.data?.total

  const clear = (field: string): void => setErrors(({ [field]: _gone, ...rest }) => rest)

  return {
    step,
    filter,
    setFilter: (key, value) => {
      setFilter(({ [key]: _was, ...rest }) => (value === null ? rest : { ...rest, [key]: value }))
      clear('filter')
    },
    options: options.data ?? NO_OPTIONS,
    size,
    templateKey,
    templates: (templates.data ?? []).filter((t) => t.channel !== 'whatsapp').map((t) => ({ value: t.key, label: t.name })),
    chooseTemplate: (key) => {
      const template = templates.data?.find((t) => t.key === key)
      if (!template) return setTemplateKey('')
      void (async () => {
        if (body.trim() && !(await confirm({ title: 'Replace what you’ve written with this template?', confirmLabel: 'Use the template', cancelLabel: 'Keep my message' }))) return
        setTemplateKey(key)
        setSubject(template.subject)
        setBody(template.body)
        setErrors({})
      })()
    },
    subject,
    setSubject: (next) => {
      setSubject(next)
      clear('subject')
    },
    body,
    setBody: (next) => {
      setBody(next)
      clear('body')
    },
    bodyRef,
    insert: (field) => {
      const el = bodyRef.current
      const next = insertAt(body, el?.selectionStart ?? body.length, el?.selectionEnd ?? body.length, field)
      setBody(next.value)
      clear('body')
      requestAnimationFrame(() => {
        el?.focus()
        el?.setSelectionRange(next.cursor, next.cursor)
      })
    },
    errors,
    check: () => {
      const wrong: Record<string, string> = {}
      if (size === 0) wrong.filter = 'No client is in this group. Choose another.'
      else if (size !== undefined && size > MOST_IN_A_GROUP) wrong.filter = `A group reminder goes to at most ${MOST_IN_A_GROUP} clients. Narrow the group.`
      if (!draft.subject) wrong.subject = 'Give the email a subject.'
      if (!body.trim()) wrong.body = 'Write the message.'
      setErrors(wrong)
      if (Object.keys(wrong).length > 0) return
      setProblem(null)
      setShow('gets')
      setStep('check')
    },

    back: () => setStep('write'),
    preview: found,
    previewProblem: checking && preview.isError ? { error: preview.error, retry: () => void preview.refetch(), retrying: preview.isFetching } : null,
    show,
    setShow,
    able,
    unable,
    ticked,
    setTicked: (ids) => setLeftOut(new Set(able.map((c) => c.client.id).filter((id) => !ids.has(id)))),
    reading,
    read: (row) => setReadingId(row.client.id),
    text: text.data ? { subject: text.data.subject, body: text.data.body } : null,
    textProblem: text.isError ? text.error.message : null,
    problem: problem ?? found?.problem ?? null,
    maySend: found !== null && !preview.isFetching && found.problem === null && ticked.size > 0,
    send: () => {
      if (!found) return
      setProblem(null)
      start.mutate(
        { ...draft, key: found.key, leaveOut: [...leftOut] },
        {
          onSuccess: (reminder) => {
            toast.success('The group reminder has started', { description: 'It goes on while the app is open and somebody is signed in, whatever you do meanwhile.' })
            started(reminder.id)
          },
          onError: (err) => {
            setProblem(refusedField(err).message)
            // What it would be now, to be looked at again.
            void queryClient.invalidateQueries({ queryKey: ['groupMessages.preview'] })
            void queryClient.invalidateQueries({ queryKey: ['templates.merge'] })
          }
        }
      )
    },
    sending: start.isPending
  }
}
