// @vitest-environment jsdom
/** What changes while it is off the screen is read afresh when it is shown again (lib/live.ts), and nothing is read before that. */
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { afterEach, describe, expect, it } from 'vitest'
import { EVENTS, type EventName } from '@shared/ipc/events'
import { useApiQuery } from '@renderer/lib/api'
import { useStaleWhenChanged } from '@renderer/lib/live'
import { installBridge, ok } from './files/kit'

afterEach(() => {
  cleanup()
  delete window.aeterna
})

function app(): { say: (event: EventName) => void; reads: () => number; listening: () => number; show: (on: boolean) => void; leave: () => void } {
  let reads = 0
  const heard = new Map<string, Set<(payload: unknown) => void>>()
  const bridge = installBridge({ 'files.search': () => ok({ rows: ++reads }) })
  bridge.on = ((event: string, listener: (payload: unknown) => void) => {
    const set = heard.get(event) ?? new Set()
    heard.set(event, set.add(listener))
    return () => set.delete(listener)
  }) as typeof bridge.on
  // As App.tsx has it: what was read stays good for 15 seconds.
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 15_000 } } })
  const List = (): JSX.Element => <p>{`read ${(useApiQuery('files.search', {}).data as { rows: number } | undefined)?.rows ?? '…'}`}</p>
  const App = ({ on }: { on: boolean }): JSX.Element => {
    useStaleWhenChanged()
    return on ? <List /> : <p>elsewhere</p>
  }
  const page = (on: boolean): JSX.Element => (
    <QueryClientProvider client={client}>
      <App on={on} />
    </QueryClientProvider>
  )
  const { rerender, unmount } = render(page(true))
  return {
    say: (event) => heard.get(event)?.forEach((listener) => listener({})),
    reads: () => reads,
    listening: () => [...heard.values()].reduce((n, set) => n + set.size, 0),
    show: (on) => rerender(page(on)),
    leave: unmount
  }
}

describe('a list that isn’t on the screen', () => {
  it('is read again when it is shown, if anything changed meanwhile', async () => {
    const a = app()
    await screen.findByText('read 1')
    a.show(false)
    a.say('files.changed')
    expect(a.reads()).toBe(1)
    a.show(true)
    await screen.findByText('read 2')
  })

  it('is shown as it was within its 15 seconds when nothing did, or something only moved on', async () => {
    const a = app()
    await screen.findByText('read 1')
    a.show(false)
    a.say('backup.progressed')
    a.show(true)
    await screen.findByText('read 1')
    expect(a.reads()).toBe(1)
  })

  it('is left to its own screen while it is there, and read afresh when somebody comes back to it', async () => {
    const a = app()
    await screen.findByText('read 1')
    a.say('files.changed')
    await waitFor(() => expect(a.reads()).toBe(1))
    a.show(false)
    a.show(true)
    await screen.findByText('read 2')
  })

  it('listens for every change there is, once, and for none after it is gone', async () => {
    const a = app()
    await screen.findByText('read 1')
    expect(a.listening()).toBe(EVENTS.filter((e) => e.endsWith('.changed')).length)
    expect(a.listening()).toBeGreaterThan(8)
    a.leave()
    expect(a.listening()).toBe(0)
  })
})
