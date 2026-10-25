import { useState } from 'react'
import { todayIso } from '@renderer/lib/dates'
import { FormDialog } from '@renderer/components/forms/FormDialog'
import { Field, inputClass } from '../references/ui'

/**
 * "Mark filed": the date it was filed (today unless changed) and the
 * reference HMRC or Companies House gave. `save` does the closing and returns
 * an error message, or null when it worked.
 */
export function MarkFiledDialog({
  title,
  description,
  onClose,
  save
}: {
  title: string
  description?: string
  onClose: () => void
  save: (filedDate: string, reference: string | null) => Promise<string | null>
}): JSX.Element {
  const [date, setDate] = useState(todayIso())
  const [reference, setReference] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  return (
    <FormDialog
      open
      title={title}
      description={description}
      onClose={onClose}
      submitLabel="Mark filed"
      busy={busy}
      error={error}
      width="max-w-md"
      testid="mark-filed-dialog"
      onSubmit={async () => {
        setError(null)
        if (!date) return setError('Choose the date it was filed.')
        setBusy(true)
        const failed = await save(date, reference.trim() || null)
        setBusy(false)
        if (failed) setError(failed)
      }}
    >
      <Field label="Filed on">
        <input type="date" className={inputClass} value={date} max={todayIso()} onChange={(e) => setDate(e.target.value)} />
      </Field>
      <Field label="Reference" hint="HMRC’s receipt reference or the Companies House filing reference, if there is one.">
        <input className={`${inputClass} font-mono`} value={reference} onChange={(e) => setReference(e.target.value)} data-testid="mark-filed-reference" />
      </Field>
    </FormDialog>
  )
}
