/**
 * The Files list in Go to… (Ctrl+K). The list of every client's files is a
 * tab of the Clients screen, not a route of its own, so the screens' own
 * provider can't offer it (02_AppFlow §8.4, §11.4): this one does. It is one
 * of Go to…'s providers only while the `clientFolders` switch is on
 * (searchProvidersFor(), navigation/searchProviders.ts); with the switch off
 * it is not asked, and Go to… is as it was. It calls no channel. Owned by
 * the files domain.
 */
import { Files } from 'lucide-react'
import type { SearchProvider, SearchResult } from '@renderer/navigation/searchProviders'

/** What the list is found by: its name, and the other words a person might type for it. */
const WORDS = ['files', 'every client’s files', 'client files', 'documents', 'folders']

const THE_LIST: SearchResult = {
  id: 'files:list',
  title: 'Files: every client’s files',
  subtitle: 'Searchable by name, note, tag, type and date',
  icon: Files,
  hint: 'Screen',
  perform: (ctx) => ctx.navigate('clients', { tab: 'files' })
}

/** True when what was typed starts one of the words, or one of the words inside them ("doc", "client fi", "fold"). */
function asksForTheList(query: string): boolean {
  const typed = query.trim().toLowerCase().replace(/'/g, '’')
  if (!typed) return false
  return WORDS.some((words) => words.startsWith(typed) || words.split(' ').some((word) => word.startsWith(typed)))
}

export const filesSearchProvider: SearchProvider = {
  id: 'files',
  heading: 'Files',
  minQueryLength: 1,
  search(query): readonly SearchResult[] {
    return asksForTheList(query) ? [THE_LIST] : []
  }
}
