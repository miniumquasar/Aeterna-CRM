/**
 * The tag picker, drawn: a search box, the practice's tags under their
 * headings with a tick box each (a dash when only some of the chosen files
 * carry the tag), the tax years, and New tag (a name, one of six colours,
 * the tag it goes under), which takes the list's place while it is open so
 * the dialog stays within the window. A tag is a badge in its colour with
 * its name in words, never the colour alone. ↑ and ↓ move between the search
 * box and the tick boxes, Space ticks, Enter applies. Visual only (CLAUDE.md,
 * State Separation; 03_UI_Spec §7.1): everything it shows and does comes
 * from useTagPicker(). Owned by the files domain.
 */
import { useId, type KeyboardEvent } from 'react'
import { Plus } from 'lucide-react'
import { WriteButton } from '@renderer/components/licence/WriteButton'
import { Checkbox, Field, GlassBadge, GlassButton, GlassModal, GlassPanel, Loading, LoadProblem, RadioCards, SearchInput, Select, TextInput } from '@renderer/components/ui'
import { FILE_TAG_COLOUR_LABELS, FILE_TAG_COLOURS } from '@shared/domain/files'
import { FormDialog } from '@renderer/screens/clients/kit/ui'
import type { NewTagForm, TagLine, TagPickerReady, TagPickerState } from './useTagPicker'

export type TagPickerViewProps = TagPickerState

const TITLE = 'Tags'
const COLOURS = FILE_TAG_COLOURS.map((colour) => ({
  value: colour,
  label: FILE_TAG_COLOUR_LABELS[colour],
  preview: (
    <GlassBadge tone={colour} size="sm">
      Tag
    </GlassBadge>
  )
}))

/** ↑ and ↓ move between the search box and the tick boxes; Home and End jump to the first and the last tick box. */
function moveFocus(event: KeyboardEvent<HTMLDivElement>): void {
  const steps: Record<string, number> = { ArrowDown: 1, ArrowUp: -1 }
  const from = event.target as HTMLElement
  const onTick = from.matches('input[type="checkbox"]')
  if (!onTick && !(from.matches('input[type="search"]') && event.key === 'ArrowDown')) return
  if (!(event.key in steps) && !(onTick && (event.key === 'Home' || event.key === 'End'))) return
  const stops = [...event.currentTarget.querySelectorAll<HTMLElement>('input[type="search"], input[type="checkbox"]')]
  const at = stops.indexOf(from)
  const to = event.key === 'Home' ? 1 : event.key === 'End' ? stops.length - 1 : at + steps[event.key]
  const next = stops[to]
  if (!next) return
  event.preventDefault()
  next.focus()
}

/** Brings the tag just made into view. The same function on every render, so React calls it only as the line is drawn. */
function bringIntoView(line: HTMLLIElement | null): void {
  line?.scrollIntoView?.({ block: 'nearest' })
}

function Lines({ lines, toggle, nested = false }: { lines: TagLine[]; toggle: (key: string) => void; nested?: boolean }): JSX.Element {
  return (
    <ul className={nested ? 'mt-2 flex flex-col gap-2 pl-7' : 'grid grid-cols-1 gap-2 sm:grid-cols-2'}>
      {lines.map((line) => (
        <li key={line.key} ref={line.fresh ? bringIntoView : undefined}>
          <Checkbox
            checked={line.tick === 'on'}
            indeterminate={line.tick === 'mixed'}
            onChange={() => toggle(line.key)}
            label={
              <GlassBadge tone={line.colour} size="sm" className="align-middle">
                {line.name}
              </GlassBadge>
            }
            description={line.hint ?? undefined}
          />
          {line.children.length > 0 && <Lines lines={line.children} toggle={toggle} nested />}
        </li>
      ))}
    </ul>
  )
}

function NewTag({ form }: { form: NewTagForm }): JSX.Element {
  const headingId = useId()
  return (
    <GlassPanel tone="sunken" padding="md" className="flex flex-col gap-4" role="group" aria-labelledby={headingId}>
      <p id={headingId} className="text-[13px] font-medium text-fg">
        New tag
      </p>
      <Field label="Name" required error={form.errors.name ?? null}>
        <TextInput
          value={form.name}
          maxLength={60}
          onChange={(e) => form.setName(e.target.value)}
          // Enter adds the tag; it doesn't apply the whole dialog from here.
          onKeyDown={(e) => {
            if (e.key !== 'Enter') return
            e.preventDefault()
            form.add()
          }}
          data-autofocus
        />
      </Field>
      <Field label="Colour" hint="The tag always shows its name too, so the colour is never the only way to tell it." error={form.errors.colour ?? null}>
        <RadioCards value={form.colour} onChange={form.setColour} options={COLOURS} label="Colour" columns={3} />
      </Field>
      <Field label="Goes under" error={form.errors.parentId ?? null}>
        <Select value={form.parent} options={form.parents} onChange={form.setParent} />
      </Field>
      <div className="flex justify-end gap-2">
        <GlassButton size="sm" variant="ghost" onClick={form.cancel} disabled={form.adding}>
          Don’t add it
        </GlassButton>
        <WriteButton size="sm" onClick={form.add} loading={form.adding}>
          Add the tag
        </WriteButton>
      </div>
    </GlassPanel>
  )
}

export function TagPickerView(p: TagPickerViewProps): JSX.Element {
  if (p.state !== 'ready') {
    return (
      <GlassModal open onClose={p.onClose} title={TITLE} description={p.what}>
        {p.state === 'error' ? <LoadProblem size="sm" title="The tags couldn’t be read" error={p.error} onRetry={p.retry} retrying={p.retrying} /> : <Loading label="Reading the tags…" />}
      </GlassModal>
    )
  }
  return (
    <FormDialog open onClose={p.onClose} title={TITLE} description={p.what} saveLabel="Apply" saving={p.applying} onSave={p.apply} problem={p.problem} what="change tags">
      {p.newTag ? (
        <NewTag form={p.newTag} />
      ) : (
        <Tree {...p} />
      )}
    </FormDialog>
  )
}

/** The search box, the tags under their headings, and New tag. */
function Tree(p: TagPickerReady): JSX.Element {
  return (
    <>
      {/* The wrapper only hears the arrow keys of the boxes inside it, as the Clients list's search does. */}
      <div className="flex flex-col gap-4" role="presentation" onKeyDown={moveFocus}>
        <SearchInput value={p.search} onChange={p.setSearch} label="Search the tags" placeholder="Search the tags" size="sm" />
        {p.nothingMatches ? (
          <p className="text-[13px] leading-5 text-fg-muted" data-testid="tag-picker-none">
            No tag has “{p.search.trim()}” in its name.
          </p>
        ) : (
          <div className="flex max-h-72 flex-col gap-4 overflow-y-auto pr-1" data-testid="tag-picker-tree">
            {p.groups.map((group) => (
              <fieldset key={group.key} className="flex min-w-0 flex-col gap-2">
                <legend className="mb-1 text-[13px] font-medium text-fg">{group.name}</legend>
                <Lines lines={group.lines} toggle={p.toggle} />
              </fieldset>
            ))}
          </div>
        )}
      </div>
      <div>
        {/* Once a New tag form has been shut, the button that opened it takes the focus back. */}
        <GlassButton size="sm" variant="ghost" icon={Plus} onClick={p.openNewTag} data-autofocus={p.newTagShut ? true : undefined}>
          New tag
        </GlassButton>
      </div>
    </>
  )
}
