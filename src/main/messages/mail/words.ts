/**
 * What a stranger's text loses before it is shown or kept, and the ids an
 * email's headers name (blocks 11D and 11E; docs/04_TRD.md §9.22). Owned by
 * the messages domain.
 */

// eslint-disable-next-line no-control-regex -- what a text can't hold is what is looked for
export const NOT_TEXT = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u200b\u2028-\u202e\u2060\u2066-\u2069\ufeff]/g

/** One line of plain text, or null: no new line, nothing invisible, nothing that turns the reading order round. */
export const oneLine = (text: string | null | undefined, max: number): string | null => {
  const clean = Array.from((text ?? '').replace(/\s+/g, ' ').replace(NOT_TEXT, '').trim()).slice(0, max).join('').trim()
  return clean === '' ? null : clean
}

/** The ids in a header, without their angle brackets. */
export const idsIn = (header: string | undefined): string[] => [...(header ?? '').matchAll(/<([^<>\s]{1,500})>/g)].map((m) => m[1])
