/**
 * The link dialog behind the Registers tab: the other client, how the two are
 * linked, which way round, and how we know. A link shows on both clients'
 * files. RegisterDialogs.tsx re-exports it, so importers are unchanged.
 */
import { useState } from 'react'
import type { ClientLink, LinkKind } from '@shared/contracts/clients'
import { LINK_KINDS, LINK_KIND_LABELS, SYMMETRIC_LINKS, linkStatement } from '@shared/domain/clients'
import { validateLinkInput } from '@shared/domain/registers'
import { Field, RadioCards, Select, TextInput } from '@renderer/components/ui'
import { ClientPicker } from '../kit/fields'
import { FormDialog } from '../kit/ui'
import { useRegisterDialog } from './useRegisterDialog'

const options = <K extends string>(keys: readonly K[], labels: Record<K, string>): Array<{ value: K; label: string }> => keys.map((k) => ({ value: k, label: labels[k] }))
const t = (s: string): string | null => s.trim() || null

// ── Links between clients ───────────────────────────────────────────────────

export function LinkDialog({ clientId, clientName, link, onClose }: { clientId: number; clientName: string; link: ClientLink | null; onClose: () => void }): JSX.Element {
  const [other, setOther] = useState<{ id: number; name: string; code: string } | null>(link ? { id: link.other.id, name: link.other.name ?? `Client ${link.other.code}`, code: link.other.code } : null)
  const [kind, setKind] = useState<LinkKind | ''>(link?.kind ?? '')
  const [direction, setDirection] = useState<'outgoing' | 'incoming'>(link?.direction ?? 'outgoing')
  const [basis, setBasis] = useState(link?.basis ?? '')
  const [local, setLocal] = useState<Record<string, string>>({})
  const { form, save, remove, saving, removing } = useRegisterDialog({ save: 'clients.saveLink', remove: 'clients.removeLink' }, onClose)
  const symmetric = kind !== '' && SYMMETRIC_LINKS.has(kind)

  const submit = (): void => {
    const problems: Record<string, string> = {}
    for (const p of validateLinkInput({ otherClientId: other?.id ?? null, kind })) problems[p.field] = p.message
    setLocal(problems)
    if (!other || !kind) return
    const values = { otherClientId: other.id, kind, direction: symmetric ? ('outgoing' as const) : direction, basis: t(basis) }
    save(link ? { clientId, id: link.id, values } : { clientId, values }, (l) => l.sentence)
  }
  const err = (k: string): string | null => local[k] ?? form.errors[k] ?? null
  const otherName = other?.name ?? 'the other client'

  return (
    <FormDialog
      open
      onClose={onClose}
      title={link ? 'Change the link' : 'Link to another client'}
      what="link clients or change their links"
      description="A link shows on both clients’ files."
      size="lg"
      saveLabel={link ? 'Save link' : 'Add link'}
      saving={saving}
      onSave={submit}
      onRemove={link ? () => void remove({ clientId, id: link.id }, { title: 'Remove this link?', body: `${link.sentence}. It goes from both clients’ files.`, confirmLabel: 'Remove link', done: 'Link removed' }) : undefined}
      removeLabel="Remove link"
      removing={removing}
      problem={form.problem}
    >
      <ClientPicker
        label="The other client"
        value={other}
        onChange={(c) => {
          setOther(c)
          setLocal({})
        }}
        excludeId={clientId}
        error={err('otherClientId')}
      />
      <Field label="How they are linked" error={err('kind')}>
        <Select
          value={kind}
          onChange={(k) => {
            setKind(k)
            setLocal({})
          }}
          options={options(LINK_KINDS, LINK_KIND_LABELS)}
          placeholder="Choose…"
        />
      </Field>
      {kind !== '' && !symmetric && (
        <div>
          <p id="link-direction" className="mb-2 text-[13px] font-medium text-fg">
            Which way round
          </p>
          <RadioCards
            labelledBy="link-direction"
            columns={2}
            value={direction}
            onChange={setDirection}
            options={[
              { value: 'outgoing', label: linkStatement(kind, clientName, otherName) },
              { value: 'incoming', label: linkStatement(kind, otherName, clientName) }
            ]}
          />
        </div>
      )}
      {kind !== '' && symmetric && <p className="text-[13px] text-fg-muted">{linkStatement(kind, clientName, otherName)}.</p>}
      <Field label="How we know" optional hint="A Companies House appointment, the share register, the client told us">
        <TextInput value={basis} onChange={(e) => setBasis(e.target.value)} autoComplete="off" />
      </Field>
    </FormDialog>
  )
}
