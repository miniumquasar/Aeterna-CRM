/**
 * The tag picker: state and actions for TagPickerView.tsx, which draws what
 * this returns (03_UI_Spec §7.1, OD-2 strict). Owned by the files domain
 * (block 11B, 08 §5.3; 02_AppFlow §13.12).
 *
 * For one file or many. It reads the practice's tags (`fileTags.list`) and
 * shows them as the list groups them: Category, Tax year and Source, which
 * are headings and are never put on a file, with the tags under each, then
 * the practice's own. A tag is ticked when every chosen file carries it,
 * mixed when only some do, and unticked when none does; a mixed one goes
 * round mixed, ticked, unticked, mixed, so "leave it as it is" can be had
 * back. The tax year in progress and the six before it are offered whether
 * or not the list has a tag for them yet (taxYearsOffered()): `files.tag`
 * makes a year's tag the first time it is put on a file.
 *
 * Apply sends `files.tag` once, with only what changed: the tags to put on,
 * the tags to take off and the tax years. Nothing changed closes the dialog
 * and sends nothing. New tag adds one to the practice's list
 * (`fileTags.save`) and ticks it; it is put on the files at Apply, like any
 * other.
 *
 * A screen never sends a path: files go by their records and tags by their
 * ids. Every change invalidates FILES_QUERIES.
 *
 *   <TagPickerView {...useTagPicker({ files, onClose })} />
 */
import { useState } from 'react'
import type { FileTag } from '@shared/contracts/files'
import { todayInLondon } from '@shared/domain/dates'
import { FILE_TAG_COLOURS, taxYearsOffered, type FileTagColour } from '@shared/domain/files'
import { useApiMutation, useApiQuery } from '@renderer/lib/api'
import { plural } from '@renderer/lib/format'
import { refusedField } from '@renderer/screens/clients/kit/ui'
import { toast } from '@renderer/stores/toast'
import { FILES_QUERIES, type FileRow } from './useClientFilesTab'

export interface TagPickerProps {
  /** The files the tags are for: one, or the many that are ticked. */
  files: readonly FileRow[]
  onClose: () => void
}

/** A tick box as it stands: on every chosen file, on none, or on only some. */
export type Tick = 'on' | 'off' | 'mixed'

/** A line of the tree: a tag, or a tax year the list has no tag for yet. */
export interface TagLine {
  /** `tag:12`, or `year:2026-27` for a year with no tag yet. */
  key: string
  name: string
  colour: FileTagColour
  tick: Tick
  /** Said under a mixed one: on how many of the chosen files it is. */
  hint: string | null
  /** True for the tag just made with New tag: the list is brought to it, since the practice's own tags come last. */
  fresh: boolean
  children: TagLine[]
}

/** A heading with the tags under it: Category, Tax year, Source, then the practice's own. */
export interface TagGroup {
  key: string
  name: string
  lines: TagLine[]
}

/** The group the practice's own tags at the top of its list are drawn under. */
export const OWN_TAGS = 'The practice’s own tags'
/** The parent list's entry for the top of the practice's list. */
export const TOP_OF_LIST = ''
/** A tag sits at most three levels deep (the tags store's rule), so a tag on the third holds none. */
const DEEPEST_PARENT = 2

export type NewTagField = 'name' | 'colour' | 'parentId'

/** The New tag form, while it is open. */
export interface NewTagForm {
  name: string
  setName: (name: string) => void
  colour: FileTagColour
  setColour: (colour: FileTagColour) => void
  /** The tag to put it under, as a select holds one: its id in text, or TOP_OF_LIST. */
  parent: string
  setParent: (parent: string) => void
  /** Where a new tag may go: the top of the list, or under a tag that has room below it. */
  parents: Array<{ value: string; label: string }>
  errors: Partial<Record<NewTagField, string>>
  add: () => void
  adding: boolean
  cancel: () => void
}

export interface TagPickerReady {
  state: 'ready'
  /** The file's name, or "3 files". */
  what: string
  onClose: () => void
  search: string
  setSearch: (search: string) => void
  /** The groups left by the search, each with the lines left in it. */
  groups: TagGroup[]
  /** True when the practice's list holds no tag at all that could be shown (never so: the ready-made ones are always there). */
  nothingMatches: boolean
  toggle: (key: string) => void
  /** Null while the New tag form is closed. */
  newTag: NewTagForm | null
  openNewTag: () => void
  /** True once a New tag form has been shut, by adding the tag or not: the button that opened it then takes the focus back. */
  newTagShut: boolean
  /** A refusal of Apply, above the buttons, in the main process's words. */
  problem: string | null
  apply: () => void
  applying: boolean
}

export type TagPickerState = { state: 'loading'; what: string; onClose: () => void } | { state: 'error'; what: string; onClose: () => void; error: unknown; retry: () => void; retrying: boolean } | TagPickerReady

/** Text as a search compares it: without regard to case or accents. */
export const foldText = (text: string): string =>
  text
    .normalize('NFKD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase()

const tagKey = (id: number): string => `tag:${id}`
const yearKey = (label: string): string => `year:${label}`

/** How a tag stands on the chosen files before anything is changed here. */
function standing(files: readonly FileRow[], id: number): { tick: Tick; on: number } {
  const on = files.filter((file) => file.tags.includes(id)).length
  return { tick: on === 0 ? 'off' : on === files.length ? 'on' : 'mixed', on }
}

/** The next state of a tick box that is clicked: a mixed one goes round mixed, on, off; any other between on and off. */
export function nextTick(now: Tick, first: Tick): Tick {
  if (now === 'mixed') return 'on'
  if (now === 'on') return 'off'
  return first === 'mixed' ? 'mixed' : 'on'
}

/** The lines the search leaves: one whose name holds what was typed stays with everything under it; one above such a line stays for it. */
function matching(lines: TagLine[], typed: string): TagLine[] {
  if (!typed) return lines
  return lines.flatMap((line) => {
    if (foldText(line.name).includes(typed)) return [line]
    const children = matching(line.children, typed)
    return children.length ? [{ ...line, children }] : []
  })
}

/** Every tag of the tree, each with how deep it sits (1 at the top) and the names above it. */
function flat(tree: readonly FileTag[], level = 1, above: readonly string[] = []): Array<{ tag: FileTag; level: number; path: string }> {
  return tree.flatMap((tag) => [{ tag, level, path: [...above, tag.name].join(' / ') }, ...flat(tag.children, level + 1, [...above, tag.name])])
}

export function useTagPicker({ files, onClose }: TagPickerProps): TagPickerState {
  const list = useApiQuery('fileTags.list', undefined)
  const [search, setSearch] = useState('')
  /** What was changed here, by tag id: true to put it on every chosen file, false to take it off them all. */
  const [changes, setChanges] = useState<Record<number, boolean>>({})
  /** The tax years ticked that the list has no tag for yet. */
  const [years, setYears] = useState<readonly string[]>([])
  const [problem, setProblem] = useState<string | null>(null)
  const [form, setForm] = useState<{ name: string; colour: FileTagColour; parent: string; errors: Partial<Record<NewTagField, string>> } | null>(null)
  const [newTagShut, setNewTagShut] = useState(false)
  /** The tag made here last, by id. */
  const [fresh, setFresh] = useState<number | null>(null)
  const tag = useApiMutation('files.tag', { invalidates: FILES_QUERIES })
  const saveTag = useApiMutation('fileTags.save', { invalidates: FILES_QUERIES })

  const what = files.length === 1 ? files[0].fileName : plural(files.length, 'file')
  if (list.isLoading) return { state: 'loading', what, onClose }
  if (list.isError || !list.data) return { state: 'error', what, onClose, error: list.error, retry: () => void list.refetch(), retrying: list.isFetching }
  const tree = list.data

  const tickOf = (id: number): Tick => (id in changes ? (changes[id] ? 'on' : 'off') : standing(files, id).tick)
  const lineOf = (node: FileTag): TagLine => {
    const first = standing(files, node.id)
    const tick = tickOf(node.id)
    return {
      key: tagKey(node.id),
      name: node.name,
      colour: node.colour,
      tick,
      hint: tick === 'mixed' ? `On ${first.on} of the ${files.length} files` : null,
      fresh: node.id === fresh,
      children: node.children.map(lineOf)
    }
  }
  /** Tax year's own lines: the years the list has, and the years offered that it has none for yet, newest first. */
  const yearLines = (heading: FileTag): TagLine[] => {
    const have = heading.children.map(lineOf)
    const offered = taxYearsOffered(todayInLondon())
      .filter((label) => !heading.children.some((child) => child.name === label))
      .map((label): TagLine => ({ key: yearKey(label), name: label, colour: heading.colour, tick: years.includes(label) ? 'on' : 'off', hint: null, fresh: false, children: [] }))
    return [...have, ...offered].sort((a, b) => b.name.localeCompare(a.name))
  }
  const headings: TagGroup[] = tree.filter((node) => node.heading).map((node) => ({ key: tagKey(node.id), name: node.name, lines: node.kind === 'tax_year' ? yearLines(node) : node.children.map(lineOf) }))
  const own = tree.filter((node) => !node.heading).map(lineOf)
  const typed = foldText(search.trim())
  const groups = [...headings, ...(own.length ? [{ key: 'own', name: OWN_TAGS, lines: own }] : [])]
    .map((group) => (typed && foldText(group.name).includes(typed) ? group : { ...group, lines: matching(group.lines, typed) }))
    .filter((group) => group.lines.length > 0)

  const toggle = (key: string): void => {
    setProblem(null)
    if (key.startsWith('year:')) {
      const label = key.slice('year:'.length)
      return setYears((now) => (now.includes(label) ? now.filter((year) => year !== label) : [...now, label]))
    }
    const id = Number(key.slice('tag:'.length))
    const first = standing(files, id).tick
    const next = nextTick(tickOf(id), first)
    setChanges(({ [id]: _was, ...rest }) => (next === first ? rest : { ...rest, [id]: next === 'on' }))
  }

  const apply = (): void => {
    setProblem(null)
    const known = new Set(flat(tree).map(({ tag: node }) => node.id))
    const changed = Object.entries(changes).map(([id, on]) => ({ id: Number(id), on }))
    const add = changed.filter(({ id, on }) => on && known.has(id)).map(({ id }) => id)
    const remove = changed.filter(({ id, on }) => !on && known.has(id)).map(({ id }) => id)
    if (!add.length && !remove.length && !years.length) return onClose()
    tag.mutate(
      { ids: files.map((file) => file.id), ...(add.length ? { add } : {}), ...(remove.length ? { remove } : {}), ...(years.length ? { taxYears: [...years] } : {}) },
      {
        onSuccess: () => {
          toast.success('Tags saved', { description: what })
          onClose()
        },
        onError: (err) => setProblem(refusedField(err).message)
      }
    )
  }

  const parents = [
    { value: TOP_OF_LIST, label: 'The top of the list' },
    ...flat(tree)
      // Only tax years go under Tax year, and a year is added the first time it is chosen for a file.
      .filter(({ tag: node, level }) => level <= DEEPEST_PARENT && !(node.heading && node.kind === 'tax_year'))
      .map(({ tag: node, path }) => ({ value: String(node.id), label: path }))
  ]
  const shutForm = (): void => {
    setForm(null)
    setNewTagShut(true)
  }
  const addTag = (): void => {
    if (!form) return
    const name = form.name.trim()
    if (!name) return setForm({ ...form, errors: { name: 'Give the tag a name.' } })
    setForm({ ...form, errors: {} })
    saveTag.mutate(
      { name, colour: form.colour, parentId: form.parent === TOP_OF_LIST ? null : Number(form.parent) },
      {
        onSuccess: (made) => {
          // Ticked from the start: it is put on the files at Apply, like any other.
          setChanges((now) => ({ ...now, [made.id]: true }))
          setFresh(made.id)
          shutForm()
          setSearch('')
        },
        onError: (err) => {
          const refused = refusedField(err)
          const field: NewTagField = refused.field === 'colour' || refused.field === 'parentId' ? refused.field : 'name'
          setForm((now) => now && { ...now, errors: { [field]: refused.message } })
        }
      }
    )
  }
  const newTag: NewTagForm | null = form && {
    name: form.name,
    setName: (name) => setForm({ ...form, name, errors: {} }),
    colour: form.colour,
    setColour: (colour) => setForm({ ...form, colour }),
    parent: parents.some((option) => option.value === form.parent) ? form.parent : TOP_OF_LIST,
    setParent: (parent) => setForm({ ...form, parent, errors: {} }),
    parents,
    errors: form.errors,
    add: addTag,
    adding: saveTag.isPending,
    cancel: shutForm
  }

  return {
    state: 'ready',
    what,
    onClose,
    search,
    setSearch,
    groups,
    nothingMatches: groups.length === 0,
    toggle,
    newTag,
    newTagShut,
    // The name starts as what was searched for and not found, so a tag that isn't there is two steps away.
    openNewTag: () => setForm({ name: groups.length === 0 ? search.trim() : '', colour: FILE_TAG_COLOURS[0], parent: TOP_OF_LIST, errors: {} }),
    problem,
    apply,
    applying: tag.isPending
  }
}
