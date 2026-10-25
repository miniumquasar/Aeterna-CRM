import type { ClientAssignmentResult } from '@shared/types'

const count = (n: number, one: string, many: string): string => (n ? `${n} ${n === 1 ? one : many}` : '')

/** "a, b and c". */
export const listWords = (parts: readonly string[]): string =>
  parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}` : parts.join('')

/**
 * What an assignment did, in a sentence: "Assigned 3 clients to Sam Staff. 4
 * services and 7 open deadlines moved too. 1 was already with them."
 */
export function assignmentSummary(r: ClientAssignmentResult): string {
  const who = r.assignedTo ?? 'nobody'
  if (!r.clients) return r.unchanged === 1 ? `No change: that client is already with ${who}.` : `No change: those clients are already with ${who}.`
  const moved = listWords(
    [
      count(r.services, 'service', 'services'),
      count(r.deadlines, 'open deadline', 'open deadlines'),
      count(r.tasks, 'open task', 'open tasks'),
      count(r.wip, 'work-in-progress item', 'work-in-progress items')
    ].filter(Boolean)
  )
  const what = r.clients === 1 ? '1 client' : `${r.clients} clients`
  return [
    r.assignedTo ? `Assigned ${what} to ${who}.` : `${what[0].toUpperCase()}${what.slice(1)} now with nobody.`,
    moved ? `${moved[0].toUpperCase()}${moved.slice(1)} moved too.` : '',
    r.unchanged ? `${r.unchanged} ${r.unchanged === 1 ? 'was' : 'were'} already with ${r.assignedTo ? 'them' : 'nobody'}.` : ''
  ]
    .filter(Boolean)
    .join(' ')
}
