/**
 * The tag picker, drawn: a search box, the practice's tags under their
 * headings with a tick box each (a dash when only some of the chosen files
 * carry the tag), the tax years, and New tag (a name, one of six colours,
 * the tag it goes under), which takes the list's place while it is open so
 * the dialog stays within the window. Manage tags takes its place too: every
 * tag with how many files carry it and Change, which opens the same form on
 * that tag, with Remove where the person may. A tag is a badge in its colour
 * with its name in words, never the colour alone. ↑ and ↓ move between the search
 * box and the tick boxes, Space ticks, Enter applies. Visual only (CLAUDE.md,
 * State Separation; 03_UI_Spec §7.1): everything it shows and does comes
 * from useTagPicker(). Owned by the files domain.
 */
import { useId, type KeyboardEvent } from 'react'
import { Pencil, Plus, Settings2 } from 'lucide-react'
import { WriteButton } from '@renderer/components/licence/WriteButton'
import { Checkbox, Field, GlassBadge, GlassButton, GlassModal, GlassPanel, Loading, LoadProblem, RadioCards, SearchInput, Select, TextInput } from '@renderer/components/ui'
import { FILE_TAG_COLOUR_LABELS, FILE_TAG_COLOURS } from '@shared/domain/files'
import { FormDialog } from '@renderer/screens/clients/kit/ui'
import type { ManageTags, TagForm, TagLine, TagPickerReady, TagPickerState } from './useTagPicker'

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

/** The tag form: a new tag, or one of the list's being changed. */
function TagFormPanel({ form }: { form: TagForm }): JSX.Element {
  const headingId = useId()
  const fixed = form.fixed !== null
  return (
    <GlassPanel tone="sunken" padding="md" className="flex flex-col gap-4" role="group" aria-labelledby={headingId}>
      <p id={headingId} className="text-[13px] font-medium text-fg">
        {form.title}
      </p>
      <Field label="Name" required={!fixed} hint={form.fixed ?? undefined} error={form.errors.name ?? null}>
        <TextInput
          value={form.name}
          maxLength={60}
          disabled={fixed}
          onChange={(e) => form.setName(e.target.value)}
          // Enter saves the tag; it doesn't apply the whole dialog from here.
          onKeyDown={(e) => {
            if (e.key !== 'Enter') return
            e.preventDefault()
            form.save()
          }}
          data-autofocus
        />
      </Field>
      <Field label="Colour" hint="The tag always shows its name too, so the colour is never the only way to tell it." error={form.errors.colour ?? null}>
        <RadioCards value={form.colour} onChange={form.setColour} options={COLOURS} label="Colour" columns={3} />
      </Field>
      <Field label="Goes under" error={form.errors.parentId ?? null}>
        <Select value={form.parent} options={form.parents} onChange={form.setParent} disabled={fixed} />
      </Field>
      <div className="flex items-center justify-end gap-2">
        {form.remove && (
          <WriteButton size="sm" variant="ghost" className="mr-auto text-danger" onClick={form.remove} loading={form.removing} disabled={form.saving}>
            Remove the tag
          </WriteButton>
        )}
        <GlassButton size="sm" variant="ghost" onClick={form.cancel} disabled={form.saving || form.removing}>
          {form.cancelLabel}
        </GlassButton>
        <WriteButton size="sm" onClick={form.save} loading={form.saving} disabled={form.removing}>
          {form.saveLabel}
        </WriteButton>
      </div>
    </GlassPanel>
  )
}

const INDENT = ['', 'pl-7', 'pl-14'] as const

/** Manage tags: every tag of the practice's list, with how many files carry it, and Change. */
function Manage({ manage }: { manage: ManageTags }): JSX.Element {
  const headingId = useId()
  return (
    <>
      <div>
        <p id={headingId} className="text-[13px] font-medium text-fg">
          Manage tags
        </p>
        <p className="text-[13px] leading-5 text-fg-muted">A change here is for every file that carries the tag, for every client.</p>
      </div>
      <ul className="flex max-h-72 flex-col gap-1 overflow-y-auto overflow-x-hidden pr-1" aria-labelledby={headingId}>
        {manage.tags.map((tag) => (
          <li key={tag.id} className={`flex items-center gap-2 ${INDENT[tag.level - 1] ?? INDENT[2]}`}>
            <GlassBadge tone={tag.colour} size="sm">
              {tag.name}
            </GlassBadge>
            {tag.files && <span className="shrink-0 text-xs text-fg-muted">{tag.files}</span>}
            {/* In words, not an icon with a hint: a hint is cut off by the edge of a list that scrolls in its own box. */}
            <GlassButton size="sm" variant="ghost" icon={Pencil} className="ml-auto shrink-0" aria-label={`Change the tag ${tag.path}`} onClick={() => manage.change(tag.id)} data-autofocus={tag.focus ? true : undefined}>
              Change
            </GlassButton>
          </li>
        ))}
      </ul>
      <div>
        <GlassButton size="sm" variant="ghost" onClick={manage.done} data-autofocus={manage.focusDone ? true : undefined}>
          Done
        </GlassButton>
      </div>
    </>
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
      {p.form ? <TagFormPanel form={p.form} /> : p.managing ? <Manage manage={p.managing} /> : <Tree {...p} />}
    </FormDialog>
  )
}

/** The search box, the tags under their headings, and the two buttons under them: New tag and Manage tags. */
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
      {/* Once what one of these opened has been shut, that button takes the focus back. */}
      <div className="flex flex-wrap gap-2">
        <GlassButton size="sm" variant="ghost" icon={Plus} onClick={p.openNewTag} data-autofocus={p.focusBack === 'newTag' ? true : undefined}>
          New tag
        </GlassButton>
        <GlassButton size="sm" variant="ghost" icon={Settings2} onClick={p.openManage} data-autofocus={p.focusBack === 'manage' ? true : undefined}>
          Manage tags
        </GlassButton>
      </div>
    </>
  )
}
