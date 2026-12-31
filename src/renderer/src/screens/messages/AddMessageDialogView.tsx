/**
 * Adding a message by hand, drawn: how it came, who from and when, the
 * subject of an email, what it says, and its files. Visual only (CLAUDE.md,
 * State Separation; 03_UI_Spec §7.1): everything it shows and does comes from
 * useAddMessageDialog(). Owned by the messages domain.
 */
import { Paperclip, X } from 'lucide-react'
import { MESSAGE_CHANNELS, MESSAGE_CHANNEL_LABELS, MESSAGE_LIMITS } from '@shared/domain/messages'
import { formatBytes } from '@renderer/components/system/format'
import { DateInput, Field, GlassButton, Segmented, TextArea, TextInput } from '@renderer/components/ui'
import { FormDialog, Pair } from '@renderer/screens/clients/kit/ui'
import type { AddMessageDialogState } from './useAddMessageDialog'

const CHANNELS = MESSAGE_CHANNELS.map((channel) => ({ value: channel, label: MESSAGE_CHANNEL_LABELS[channel] }))

export function AddMessageDialogView({ form, change, today, files, chooseFiles, choosing, leaveOut, error, problem, saving, save, onClose }: AddMessageDialogState): JSX.Element {
  const email = form.channel === 'email'
  return (
    <FormDialog
      open
      onClose={onClose}
      title="Add a message"
      description="One that came another way, from someone the practice doesn’t know yet. It waits on the review list, encrypted, until you decide what to do with it."
      size="lg"
      what="add messages"
      saveLabel="Add it"
      saving={saving}
      onSave={save}
      problem={problem}
    >
      <Field label="How it came">
        <Segmented size="sm" label="How it came" value={form.channel} onChange={(channel) => change('channel', channel)} options={CHANNELS} />
      </Field>
      <Pair>
        <Field label={email ? 'Email address' : 'Number'} error={error('senderAddress')}>
          <TextInput
            type={email ? 'email' : 'tel'}
            value={form.senderAddress}
            maxLength={MESSAGE_LIMITS.senderAddress}
            onChange={(e) => change('senderAddress', e.target.value)}
            data-autofocus
            data-testid="message-from"
            autoComplete="off"
          />
        </Field>
        <Field label="Name" optional error={error('senderName')}>
          <TextInput value={form.senderName} maxLength={MESSAGE_LIMITS.senderName} onChange={(e) => change('senderName', e.target.value)} autoComplete="off" />
        </Field>
      </Pair>
      <Pair>
        <Field label="When it was sent" error={error('sentAt')}>
          <div className="flex gap-2">
            <DateInput className="flex-1" value={form.date} max={today} onChange={(date) => change('date', date)} />
            <TextInput type="time" className="w-28" aria-label="Time" value={form.time} onChange={(e) => change('time', e.target.value)} />
          </div>
        </Field>
        {email && (
          <Field label="Subject" optional error={error('subject')}>
            <TextInput value={form.subject} maxLength={MESSAGE_LIMITS.subject} onChange={(e) => change('subject', e.target.value)} autoComplete="off" />
          </Field>
        )}
      </Pair>
      <Field label="What it says" error={error('body')}>
        <TextArea value={form.body} rows={6} maxLength={MESSAGE_LIMITS.body} onChange={(e) => change('body', e.target.value)} data-testid="message-text" />
      </Field>
      <div className="flex flex-col gap-2" role="group" aria-label="Files that came with it">
        <div>
          <GlassButton size="sm" icon={Paperclip} loading={choosing} onClick={chooseFiles}>
            {files.length > 0 ? 'Choose more files' : 'Choose files'}
          </GlassButton>
        </div>
        {files.length > 0 && (
          <ul className="hairline flex flex-col divide-y">
            {files.map((file) => (
              <li key={file.token} className="flex items-center justify-between gap-2 py-1.5">
                <span className="min-w-0 flex-1 truncate text-sm text-fg">{file.name}</span>
                <span className="text-xs text-fg-muted">{formatBytes(file.sizeBytes)}</span>
                <GlassButton size="sm" variant="ghost" iconOnly icon={X} aria-label={`Leave out ${file.name}`} onClick={() => leaveOut(file)} />
              </li>
            ))}
          </ul>
        )}
      </div>
    </FormDialog>
  )
}
