/**
 * Two small pieces the files dialogs share (block 11B; 03_UI_Spec §7.6): a
 * list of files by name, each over a sentence (why it stays where it is,
 * what it is now called), and the one button of a dialog that only has
 * something to say. Visual only: they draw what they are given.
 */
import { GlassButton } from '@renderer/components/ui'

/** A file in such a list: its record's id, its name, and the sentence under it. */
export interface NamedFile {
  id: number
  name: string
  words: string
}

/**
 * Files by name, each with a sentence under it. A long name is cut short and
 * whole in its hint; past a few files the list scrolls in its own box.
 *
 * @prop label  What the list holds, for a screen reader ('Files that can’t be moved').
 * @prop rows   The files.
 */
export function NamedFiles({ label, rows }: { label: string; rows: readonly NamedFile[] }): JSX.Element {
  return (
    <ul className="flex max-h-56 flex-col gap-2 overflow-y-auto pr-1" aria-label={label}>
      {rows.map((row) => (
        <li key={row.id} className="min-w-0">
          <span className="block truncate text-sm font-medium text-fg" title={row.name}>
            {row.name}
          </span>
          <span className="block text-[13px] leading-5 text-fg-muted">{row.words}</span>
        </li>
      ))}
    </ul>
  )
}

/** The button of a dialog that has only something to say: it closes the dialog, and has the focus when the dialog opens. */
export function DoneButton({ onClose }: { onClose: () => void }): JSX.Element {
  return (
    <GlassButton variant="primary" onClick={onClose} data-autofocus>
      Done
    </GlassButton>
  )
}
