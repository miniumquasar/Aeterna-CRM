/**
 * Tags for client files (block 11B; OD-147;
 * docs/08_Client_Files_Messages_Onboarding.md §5.3, §12.2; docs/05_Schema.md
 * §6.7.7 and §6.7.8). Tags live in the database, never in a file's name or
 * its folder, so a file renamed or moved outside the app keeps them with its
 * record, and removing a tag never touches a file.
 *
 *  - file_tags: the practice's tags, one list for every client. A tag has a
 *    name, a colour (one of the design system's six tones, so it reads in
 *    every palette, in Day and in Night) and an optional parent, such as
 *    `Tax year / 2025-26`. `kind` is `custom` for a tag a person made; any
 *    other kind is ready-made, and keeps its name, its kind and its parent.
 *  - client_file_tags: which file carries which tag, one row for each pair.
 *
 * The ready-made tags are seeded here, written out so that this migration
 * never changes once released (05_Schema.md §4.3 rule 7): `Category` with
 * the ten sub-folders a client's folder starts with (src/main/files/names.ts,
 * without `Incoming`, which is where a file waits and not what it is),
 * `Tax year` with nothing under it yet (a year's tag is made the first time
 * it is used), and `Source` with Email, WhatsApp and Scan.
 *
 * The CHECKs hold what a single row can hold. A name is 1 to 60 characters
 * with no space at either end, and a tag is never its own parent. Under one
 * parent a name is held once, whatever the case of its letters: the index
 * folds the letters SQLite folds (A to Z), and the files domain's code
 * compares the rest (src/main/files/tags.ts). Each ready-made kind has one
 * tag with no parent, so the code can find `Tax year` by its kind and never
 * by its name. What needs other rows (that a parent is not one of the tag's
 * own children, that a tag is at most three levels deep, that a ready-made
 * tag is never renamed, moved or removed) is that code's.
 *
 * Keys: `file_tags.parent_id` takes NO ACTION, so a tag with tags under it
 * can't be deleted. A link goes with its file's record and with its tag
 * (both CASCADE), and nothing is ever removed because of a link. The keys to
 * `users` are SET NULL. Every key has an index led by it. Each table makes
 * its own pair of instant triggers (instantTriggers(), OD-9). Nothing
 * existing is changed.
 */
import type { Migration } from '../../migrate'
import { NOW, TIMESTAMPS, instantTriggers } from '../../sql'

// Written out here, not imported, so this migration never changes once released.
const TAG_KINDS = ['custom', 'category', 'tax_year', 'source'] as const
const TAG_COLOURS = ['neutral', 'accent', 'success', 'warning', 'danger', 'info'] as const

type ReadyMadeKind = Exclude<(typeof TAG_KINDS)[number], 'custom'>

/** The ready-made tags: each kind's own tag, and the tags that start under it. */
const READY_MADE: ReadonlyArray<{ kind: ReadyMadeKind; name: string; under: readonly string[] }> = [
  {
    kind: 'category',
    name: 'Category',
    under: ['Accounts', 'Tax returns', 'VAT', 'Payroll', 'Companies House', 'Engagement and letters', 'Correspondence', 'Bank and finance', 'General', 'Other']
  },
  { kind: 'tax_year', name: 'Tax year', under: [] },
  { kind: 'source', name: 'Source', under: ['Email', 'WhatsApp', 'Scan'] }
]

const list = (values: readonly string[]): string => values.map((v) => `'${v}'`).join(', ')

/** Each table's instants, for its own pair of triggers. */
export const FILE_TAGS_INSTANTS = ['created_at', 'updated_at'] as const
export const CLIENT_FILE_TAGS_INSTANTS = ['created_at'] as const

export const migration1302FileTags: Migration = {
  id: '1302_file_tags',
  up(db) {
    db.exec(`
CREATE TABLE file_tags (
  id INTEGER PRIMARY KEY,
  -- What a person reads on the tag: 1 to 60 characters, with no space at either end.
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 60 AND name = trim(name)),
  -- One of the design system's six tones.
  colour TEXT NOT NULL DEFAULT 'neutral' CHECK (colour IN (${list(TAG_COLOURS)})),
  -- The tag it sits under. No CASCADE: a tag with tags under it can't be deleted.
  parent_id INTEGER REFERENCES file_tags(id) ON DELETE NO ACTION,
  -- Anything but custom is ready-made: it keeps its name, its kind and its parent.
  kind TEXT NOT NULL DEFAULT 'custom' CHECK (kind IN (${list(TAG_KINDS)})),
  ${TIMESTAMPS},
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  updated_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  CHECK (parent_id IS NULL OR parent_id <> id)
) STRICT;
-- Under one parent a name is held once, whatever the case of its letters; 0 stands for no parent (ids start at 1).
CREATE UNIQUE INDEX file_tags_name ON file_tags(coalesce(parent_id, 0), lower(name));
CREATE INDEX file_tags_parent ON file_tags(parent_id) WHERE parent_id IS NOT NULL;
-- Each ready-made kind has one tag with no parent, so it is found by its kind.
CREATE UNIQUE INDEX file_tags_ready_made ON file_tags(kind) WHERE parent_id IS NULL AND kind <> 'custom';
CREATE INDEX file_tags_created_by ON file_tags(created_by) WHERE created_by IS NOT NULL;
CREATE INDEX file_tags_updated_by ON file_tags(updated_by) WHERE updated_by IS NOT NULL;
${instantTriggers('file_tags', FILE_TAGS_INSTANTS)}
CREATE TABLE client_file_tags (
  -- A link goes with its file's record and with its tag. No file and no tag is removed because of a link.
  file_id INTEGER NOT NULL REFERENCES client_files(id) ON DELETE CASCADE,
  tag_id INTEGER NOT NULL REFERENCES file_tags(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL DEFAULT ${NOW},
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  PRIMARY KEY (file_id, tag_id)
) STRICT;
CREATE INDEX client_file_tags_tag ON client_file_tags(tag_id);
CREATE INDEX client_file_tags_created_by ON client_file_tags(created_by) WHERE created_by IS NOT NULL;
${instantTriggers('client_file_tags', CLIENT_FILE_TAGS_INSTANTS)}`)

    const add = db.prepare('INSERT INTO file_tags (name, kind, parent_id) VALUES (?, ?, ?)')
    for (const tag of READY_MADE) {
      const parent = add.run(tag.name, tag.kind, null).lastInsertRowid
      for (const name of tag.under) add.run(name, tag.kind, parent)
    }
  }
}
