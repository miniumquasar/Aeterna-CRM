/**
 * Quick add: a client from just a name and a type, with the next code given
 * (or the practice's own). Everything else is filled in on the client file.
 * Says so if the practice already has a client of that name.
 */
import { useState } from 'react'
import { ArrowUpRight } from 'lucide-react'
import type { ClientType } from '@shared/contracts/clients'
import { CLIENT_TYPES, CLIENT_TYPE_LABELS, codeProblem, emailProblem, phoneProblem, typeFromName } from '@shared/domain/clients'
import { CLIENT_STATUSES, CLIENT_STATUS_LABELS, type ClientStatus } from '@shared/domain/client-status'
import { Field, GlassButton, Select, TextInput, toast } from '@renderer/components/ui'
import { WriteButton } from '@renderer/components/licence/WriteButton'
import { useApiMutation, useApiQuery } from '@renderer/lib/api'
import { useDebounced } from '@renderer/lib/hooks'
import { navigate } from '@renderer/stores/router'
import { useActor } from '@renderer/stores/session'
import { roleAtLeast } from '@shared/domain/roles'
import { PersonSelect } from './kit/fields'
import { useFormErrors } from './kit/form'
import { CLIENT_QUERIES, FormDialog, Pair } from './kit/ui'

const TYPE_OPTIONS = CLIENT_TYPES.map((t) => ({ value: t, label: CLIENT_TYPE_LABELS[t] }))
const STATUS_OPTIONS = CLIENT_STATUSES.map((s) => ({ value: s, label: CLIENT_STATUS_LABELS[s] }))

export function QuickAddDialog({ onClose }: { onClose: () => void }): JSX.Element {
  const actor = useActor()
  const manager = roleAtLeast(actor?.role, 'manager')
  const [name, setName] = useState('')
  const [type, setType] = useState<ClientType>('company')
  const [typeChosen, setTypeChosen] = useState(false)
  const [status, setStatus] = useState<ClientStatus>('active')
  const [code, setCode] = useState('')
  const [email, setEmail] = useState('')
  const [phone, setPhone] = useState('')
  const [assignedToId, setAssignedToId] = useState<number | null>(null)
  const [andAnother, setAndAnother] = useState(false)
  const [localErrors, setLocalErrors] = useState<Record<string, string>>({})
  const form = useFormErrors()
  const next = useApiQuery('clients.nextCode', undefined)
  const options = useApiQuery('clients.filterOptions', undefined, { enabled: manager })
  const typed = useDebounced(name.trim(), 250)
  const twins = useApiQuery('clients.search', { query: typed, limit: 3 }, { enabled: typed.length >= 3 })
  const twin = typed.length >= 3 ? twins.data?.find((r) => r.sameName) : undefined
  const add = useApiMutation('clients.quickAdd', { invalidates: CLIENT_QUERIES })

  // Until a type is chosen, the name decides it ('Alder Ltd', 'Birch LLP').
  const shownType = typeChosen ? type : (typeFromName(name) ?? type)

  const save = (another: boolean): void => {
    const problems: Record<string, string> = {}
    if (!name.trim()) problems.name = 'Enter the client’s name.'
    const codeIssue = code.trim() ? codeProblem(code) : null
    if (codeIssue) problems.code = codeIssue
    const emailIssue = emailProblem(email)
    if (emailIssue) problems.email = emailIssue
    const phoneIssue = phoneProblem(phone)
    if (phoneIssue) problems.phone = phoneIssue
    setLocalErrors(problems)
    if (Object.keys(problems).length) return
    form.reset()
    setAndAnother(another)
    add.mutate(
      { name: name.trim(), type: shownType, status, code: code.trim() || null, email: email.trim() || null, phone: phone.trim() || null, ...(manager ? { assignedToId } : {}) },
      {
        onSuccess: (r) => {
          toast.success(`${r.name} added as ${r.code}`)
          if (another) {
            setName('')
            setCode('')
            setEmail('')
            setPhone('')
            setTypeChosen(false)
            setAndAnother(false)
            return
          }
          onClose()
          navigate('clientFile', { clientId: r.id })
        },
        onError: (err) => {
          setAndAnother(false)
          form.fail(err)
        }
      }
    )
  }
  const error = (field: string): string | null => localErrors[field] ?? form.errors[field] ?? null
  const change = (field: string): void => {
    form.clear(field)
    if (localErrors[field]) setLocalErrors(({ [field]: _gone, ...rest }) => rest)
  }

  return (
    <FormDialog
      open
      onClose={onClose}
      title="Add a client"
      what="add clients"
      description="The name and type are enough to start; fill in the rest on the client file."
      saveLabel="Add and open"
      saving={add.isPending && !andAnother}
      onSave={() => save(false)}
      problem={form.problem}
      secondary={
        <WriteButton loading={add.isPending && andAnother} disabled={add.isPending && !andAnother} onClick={() => save(true)}>
          Add and start another
        </WriteButton>
      }
    >
      <Field label="Client name" error={error('name')} warning={twin ? `Already a client: ${twin.name} (${twin.code}).` : null}>
        <TextInput
          value={name}
          onChange={(e) => {
            setName(e.target.value)
            change('name')
          }}
          autoFocus
          data-testid="quick-add-name"
          autoComplete="off"
        />
      </Field>
      {twin && (
        <div className="-mt-2">
          <GlassButton
            size="sm"
            variant="ghost"
            icon={ArrowUpRight}
            onClick={() => {
              onClose()
              navigate('clientFile', { clientId: twin.id })
            }}
          >
            Open {twin.name}
          </GlassButton>
        </div>
      )}
      <Pair>
        <Field label="Type of client" hint={!typeChosen && typeFromName(name) ? 'From the name; change it if that’s wrong' : undefined} error={error('type')}>
          <Select
            value={shownType}
            onChange={(v) => {
              setType(v)
              setTypeChosen(true)
              change('type')
            }}
            options={TYPE_OPTIONS}
          />
        </Field>
        <Field label="Status" error={error('status')}>
          <Select value={status} onChange={(v) => setStatus(v)} options={STATUS_OPTIONS} />
        </Field>
      </Pair>
      <Pair>
        <Field label="Client code" optional hint={next.data ? `Leave empty for the next code, ${next.data.code}` : 'Leave empty for the next code'} error={error('code')}>
          <TextInput
            value={code}
            onChange={(e) => {
              setCode(e.target.value.toUpperCase())
              change('code')
            }}
            placeholder={next.data?.code}
            className="ref-figures"
            autoComplete="off"
          />
        </Field>
        {manager ? (
          <PersonSelect label="Looked after by" value={assignedToId} onChange={setAssignedToId} people={options.data?.people ?? []} error={error('assignedToId')} />
        ) : (
          <Field label="Looked after by" hint="Clients you add are yours">
            <TextInput value={actor?.name ?? ''} readOnly aria-readonly />
          </Field>
        )}
      </Pair>
      <Pair>
        <Field label="Email" optional error={error('email')}>
          <TextInput
            type="email"
            value={email}
            onChange={(e) => {
              setEmail(e.target.value)
              change('email')
            }}
            autoComplete="off"
          />
        </Field>
        <Field label="Phone" optional error={error('phone')}>
          <TextInput
            type="tel"
            value={phone}
            onChange={(e) => {
              setPhone(e.target.value)
              change('phone')
            }}
            autoComplete="off"
          />
        </Field>
      </Pair>
    </FormDialog>
  )
}
