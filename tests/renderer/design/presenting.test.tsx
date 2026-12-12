// @vitest-environment jsdom
/**
 * P9.74k (M-031): presenting mode's state and its offer on a Mac, and the styles that blur other clients while it is
 * on. Off a Mac nothing changes: the attribute is never set and no display listener is added.
 *
 * P9.74l: the title bar's toggle (and ⇧⌘P) on a Mac, and the bell, whose count carries data-private. Off a Mac the
 * title bar renders exactly as it did before (the inline snapshot below was taken from the base's code, 3fe6939).
 *
 * P9.74m: Go to…'s results (but a screen's) and GlassTable's rows carry data-private on a Mac; off a Mac nothing does.
 *
 * P9.74n: on a Mac the client file sits inside data-presenting-show, so its own table rows stay readable; off a Mac
 * nothing wraps it.
 */
import { act, cleanup, fireEvent, render, renderHook, screen, within } from '@testing-library/react'
import postcss, { type AtRule, type Rule } from 'postcss'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PRESENTING_OFFER, isPresenting, setPresenting, togglePresenting, usePresenting, watchDisplays } from '@renderer/lib/presenting'
import { useToasts } from '@renderer/stores/toast'
import { TitleBar } from '@renderer/components/layout/TitleBar'
import { CommandPalette } from '@renderer/components/layout/CommandPalette'
import { GlassTable } from '@renderer/components/ui/GlassTable'
import { ClientFileScreenView, type ClientFileScreenViewProps } from '@renderer/screens/clients/ClientFileScreenView'
import { FolderOpen } from 'lucide-react'

// The title bar's own reads: the licence holder from system.info, and the bell, a container of its own (drawn as a stub).
vi.mock('@renderer/lib/api', () => ({ useApiQuery: () => ({ data: { licenceHolder: 'Holder & Co' } }) }))
// Go to…'s search: a client and a screen.
vi.mock('@renderer/navigation/searchProviders', () => {
  class SearchFailed extends Error {
    partial = []
  }
  const provider = (id: string, heading: string, title: string) => ({
    id,
    heading,
    minQueryLength: 0,
    search: async () => [{ id: `${id}:1`, title, perform: () => undefined }]
  })
  return { SearchFailed, SEARCH_PROVIDERS: [provider('clients', 'Clients', 'Acme Trading Ltd'), provider('screens', 'Screens', 'Settings')] }
})
vi.mock('@renderer/components/notifications/NotificationBell', () => ({
  NotificationBell: (): JSX.Element => (
    <button type="button" data-testid="notification-bell" aria-label="Notifications">
      <span data-testid="notification-count">3</span>
    </button>
  )
}))

const root = document.documentElement

/** A display set as Chromium reports it: window.screen, an event target that says whether the desktop spans displays. */
class Displays extends EventTarget {
  constructor(public isExtended?: boolean) {
    super()
  }
  /** Plugs a display in or takes it out, as macOS does, and tells the page. */
  change(isExtended: boolean): void {
    this.isExtended = isExtended
    this.dispatchEvent(new Event('change'))
  }
}

let displays: Displays
let added: ReturnType<typeof vi.spyOn>
let removed: ReturnType<typeof vi.spyOn>

function useDisplays(next: Displays): void {
  displays = next
  added = vi.spyOn(displays, 'addEventListener')
  removed = vi.spyOn(displays, 'removeEventListener')
  Object.defineProperty(window, 'screen', { value: displays, configurable: true })
}

/** The toasts on show now. */
function toasts(): ReturnType<typeof useToasts> {
  const { result, unmount } = renderHook(() => useToasts())
  const items = result.current
  unmount()
  return items
}

beforeEach(() => useDisplays(new Displays(false)))

afterEach(() => {
  cleanup()
  // Back to off for the next test, on a Mac so the attribute goes too.
  root.dataset.platform = 'darwin'
  setPresenting(false)
  delete root.dataset.platform
  Reflect.deleteProperty(window, 'screen')
})

describe('presenting mode off a Mac (P9.74k)', () => {
  it.each([['win32'], ['linux'], [undefined]])('never sets the attribute or turns on, and adds no display listener (%s)', (platform) => {
    if (platform) root.dataset.platform = platform
    // Each on its own, so a missing guard in either can't be hidden by the other undoing it (P9.74y).
    setPresenting(true)
    expect(root.hasAttribute('data-presenting')).toBe(false)
    expect(isPresenting()).toBe(false)
    togglePresenting()
    expect(root.hasAttribute('data-presenting')).toBe(false)
    expect(isPresenting()).toBe(false)
    const stop = watchDisplays()
    const { result, unmount } = renderHook(() => usePresenting())
    expect(result.current).toBe(false)
    displays.change(true)
    unmount()
    stop()
    expect(added).not.toHaveBeenCalled()
    expect(removed).not.toHaveBeenCalled()
    expect(toasts()).toEqual([])
    expect(root.hasAttribute('data-presenting')).toBe(false)
  })
})

describe('presenting mode on a Mac (P9.74k)', () => {
  beforeEach(() => {
    root.dataset.platform = 'darwin'
  })

  it('sets html[data-presenting] while it is on, for this session only', async () => {
    expect(isPresenting()).toBe(false)
    setPresenting(true)
    expect(root.getAttribute('data-presenting')).toBe('')
    expect(isPresenting()).toBe(true)
    togglePresenting()
    expect(root.hasAttribute('data-presenting')).toBe(false)
    expect(isPresenting()).toBe(false)
    togglePresenting()
    expect(root.hasAttribute('data-presenting')).toBe(true)
    // Never saved: nothing in the page's storage, and a fresh start is off.
    expect(window.localStorage.length).toBe(0)
    expect(window.sessionStorage.length).toBe(0)
    vi.resetModules()
    const fresh = await import('@renderer/lib/presenting')
    expect(fresh.isPresenting()).toBe(false)
  })

  it('offers presenting mode when a display is plugged in, and turns it on from the offer', () => {
    const stop = watchDisplays()
    expect(added).toHaveBeenCalledWith('change', expect.any(Function))
    displays.change(true)
    const [offer, ...more] = toasts()
    expect(more).toEqual([])
    expect(offer).toMatchObject({ tone: 'info', message: PRESENTING_OFFER, action: { label: 'Turn on' } })
    expect(PRESENTING_OFFER).toBe('Hide other clients while presenting')
    // It says what it does and what it doesn't.
    expect(offer.description).toMatch(/blurred on screen/)
    expect(offer.description).toMatch(/It hides them; it doesn’t protect them\./)
    act(() => offer.action?.onClick())
    expect(isPresenting()).toBe(true)
    expect(root.hasAttribute('data-presenting')).toBe(true)
    // The offer goes once it is taken up.
    expect(toasts()).toEqual([])
    stop()
  })

  it('offers it only when the desktop goes from one display to more, and not while it is on', () => {
    useDisplays(new Displays(true))
    const stop = watchDisplays()
    // Already on two displays at the start, still on two, or down to one: no offer.
    displays.change(true)
    displays.change(false)
    expect(toasts()).toEqual([])
    displays.change(true)
    expect(toasts().map((t) => t.message)).toEqual([PRESENTING_OFFER])
    // Unplugged and plugged in again: the newer offer takes the older one's place.
    displays.change(false)
    displays.change(true)
    expect(toasts().map((t) => t.message)).toEqual([PRESENTING_OFFER])
    // Turned on by hand: the offer goes, and none comes while it is on.
    setPresenting(true)
    expect(toasts()).toEqual([])
    displays.change(false)
    displays.change(true)
    expect(toasts()).toEqual([])
    stop()
  })

  it('stops watching when asked', () => {
    const stop = watchDisplays()
    stop()
    expect(removed).toHaveBeenCalledWith('change', added.mock.calls[0][1])
    displays.change(true)
    expect(toasts()).toEqual([])
  })

  it('adds no listener where the browser can’t tell whether there is a second display', () => {
    useDisplays(new Displays(undefined))
    const stop = watchDisplays()
    displays.change(true)
    stop()
    expect(added).not.toHaveBeenCalled()
    expect(toasts()).toEqual([])
  })

  it('watches while a view uses it, and follows the state', () => {
    const first = renderHook(() => usePresenting())
    const second = renderHook(() => usePresenting())
    expect(added).toHaveBeenCalledTimes(1)
    expect(first.result.current).toBe(false)
    act(() => setPresenting(true))
    expect(first.result.current).toBe(true)
    expect(second.result.current).toBe(true)
    first.unmount()
    expect(removed).not.toHaveBeenCalled()
    second.unmount()
    expect(removed).toHaveBeenCalledTimes(1)
  })
})

describe('the presenting styles (P9.74k)', () => {
  const RAW = import.meta.glob<string>('/src/renderer/src/styles/mac.css', { query: '?raw', import: 'default', eager: true })
  const mac = postcss.parse(Object.values(RAW)[0] ?? '', { from: 'mac.css' })
  const presenting: Rule[] = []
  mac.walkRules((rule) => {
    if (/data-presenting|data-private/.test(rule.selector)) presenting.push(rule)
  })
  const decls = (rule: Rule): Record<string, string> =>
    Object.fromEntries(rule.nodes.flatMap((node) => (node.type === 'decl' ? [[node.prop, node.value]] : [])))
  const around = (rule: Rule): string[] => {
    const found: string[] = []
    for (let p = rule.parent; p && p.type !== 'root'; p = p.parent as typeof p) if (p.type === 'atrule') found.push(`@${(p as AtRule).name} ${(p as AtRule).params}`)
    return found
  }

  it('blur data-private on a Mac’s screen while presenting, and leave what is presented readable', () => {
    expect(presenting.map((rule) => rule.selectors)).toEqual([
      ["html[data-platform='darwin'][data-presenting] [data-private]"],
      [
        "html[data-platform='darwin'][data-presenting] [data-presenting-show] [data-private]",
        "html[data-platform='darwin'][data-presenting] [data-private][data-presenting-show]"
      ]
    ])
    expect(decls(presenting[0])).toEqual({ filter: 'blur(8px)', 'user-select': 'none' })
    expect(decls(presenting[1])).toEqual({ filter: 'none', 'user-select': 'auto' })
    // On screen only: a page printed while presenting prints as it is.
    for (const rule of presenting) expect(around(rule)).toEqual(['@media screen'])
  })

  it('match nothing off a Mac or while not presenting, and change no colour, so every contrast stays as it was', () => {
    for (const rule of presenting) {
      for (const selector of rule.selectors) expect(selector.startsWith("html[data-platform='darwin'][data-presenting] ")).toBe(true)
      // A blur and whether the words can be selected: no colour, no opacity, no movement (the reduced-motion guard's count is unchanged).
      for (const prop of Object.keys(decls(rule))) expect(['filter', 'user-select']).toContain(prop)
    }
    // The presented client's rule wins over the blur: it comes after it and its selectors are more specific.
    const attributes = (selector: string): number => (selector.match(/\[/g) ?? []).length
    for (const selector of presenting[1].selectors) expect(attributes(selector)).toBeGreaterThan(attributes(presenting[0].selectors[0]))
    expect(presenting[1].source?.start?.line ?? 0).toBeGreaterThan(presenting[0].source?.start?.line ?? 0)
  })
})

describe('the title bar off a Mac (P9.74l)', () => {
  it.each([['win32'], ['linux'], [undefined]])('renders exactly as before, with no toggle and nothing marked private (%s)', (platform) => {
    if (platform) root.dataset.platform = platform
    const { container } = render(<TitleBar firmName="Firm" onOpenPalette={() => undefined} />)
    expect(container.innerHTML).toMatchInlineSnapshot(`"<header class="titlebar relative z-20 flex shrink-0 items-center gap-3 pl-5" data-testid="title-bar"><div class="flex min-w-0 shrink items-center gap-2.5"><span aria-hidden="true" class="inline-flex shrink-0 items-center justify-center font-serif font-semibold text-accent-fg shadow-[inset_0_1px_0_0_rgb(255_255_255/0.28),0_4px_12px_-6px_rgb(var(--accent)/0.8)]" style="width: 22px; height: 22px; border-radius: 7px; font-size: 12.32px; line-height: 1; background: linear-gradient(140deg, rgb(var(--accent-gradient-from)) 0%, rgb(var(--accent)) 55%, rgb(var(--accent-gradient-to)) 100%);">Æ</span><span class="whitespace-nowrap text-[12.5px] font-semibold tracking-[0.18em] text-fg">AETERNA CRM</span><span class="h-3.5 w-px bg-[color:var(--hairline)]" aria-hidden="true"></span><span class="truncate text-[13px] text-fg-muted" data-testid="firm-name" title="Holder &amp; Co">Holder &amp; Co</span></div><div class="flex min-w-0 flex-1 justify-center px-4"><div class="no-drag relative w-full max-w-[26rem]"><button type="button" class="glass-sunken group inline-flex h-[30px] w-full items-center gap-2 rounded-[10px] pl-3 pr-[4.75rem] text-[13px] text-fg-muted transition-colors hover:text-fg" aria-label="Go to a client or a screen" aria-keyshortcuts="Control+K"><svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="lucide lucide-search text-fg-subtle group-hover:text-fg-muted" aria-hidden="true"><path d="m21 21-4.34-4.34"></path><circle cx="11" cy="11" r="8"></circle></svg><span class="flex-1 truncate text-left">Go to…</span></button><span aria-hidden="true" class="pointer-events-none absolute inset-y-0 right-[13px] flex items-center"><span class="inline-flex items-center gap-0.5"><kbd class="inline-flex h-5 min-w-5 items-center justify-center rounded-md border border-b-2 border-line/20 bg-fg/[0.05] px-1.5 font-sans text-[11px] font-medium leading-none text-fg-muted">Ctrl</kbd><kbd class="inline-flex h-5 min-w-5 items-center justify-center rounded-md border border-b-2 border-line/20 bg-fg/[0.05] px-1.5 font-sans text-[11px] font-medium leading-none text-fg-muted">K</kbd></span></span></div></div><div class="flex shrink-0 items-center gap-1 pr-3"><span class="relative inline-flex"><button type="button" class="inline-flex select-none items-center justify-center whitespace-nowrap font-medium tracking-[-0.005em] [&amp;>svg]:shrink-0 disabled:cursor-not-allowed disabled:opacity-50 btn btn-ghost h-8 w-8 rounded-[10px]" aria-label="Assistant"><svg xmlns="http://www.w3.org/2000/svg" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" class="lucide lucide-sparkles lucide-stars" aria-hidden="true"><path d="M11.017 2.814a1 1 0 0 1 1.966 0l1.051 5.558a2 2 0 0 0 1.594 1.594l5.558 1.051a1 1 0 0 1 0 1.966l-5.558 1.051a2 2 0 0 0-1.594 1.594l-1.051 5.558a1 1 0 0 1-1.966 0l-1.051-5.558a2 2 0 0 0-1.594-1.594l-5.558-1.051a1 1 0 0 1 0-1.966l5.558-1.051a2 2 0 0 0 1.594-1.594z"></path><path d="M20 2v4"></path><path d="M22 4h-4"></path><circle cx="4" cy="20" r="2"></circle></svg></button></span><button type="button" data-testid="notification-bell" aria-label="Notifications"><span data-testid="notification-count">3</span></button></div></header>"`)
    // ⇧⌘P and ⇧Ctrl+P do nothing.
    fireEvent.keyDown(window, { key: 'P', metaKey: true, shiftKey: true })
    fireEvent.keyDown(window, { key: 'P', ctrlKey: true, shiftKey: true })
    expect(isPresenting()).toBe(false)
    expect(root.hasAttribute('data-presenting')).toBe(false)
    // The bar starts no display watch, so a second display brings no offer (P9.74y).
    act(() => displays.change(true))
    expect(added).not.toHaveBeenCalled()
    expect(toasts()).toEqual([])
  })
})

describe('the title bar on a Mac (P9.74l)', () => {
  beforeEach(() => {
    root.dataset.platform = 'darwin'
  })

  const toggle = (): HTMLElement => within(screen.getByTestId('title-bar')).getByRole('button', { name: 'Presenting mode' })

  it('has a presenting toggle that turns the mode on and off, and says which it is', () => {
    render(<TitleBar firmName="Firm" onOpenPalette={() => undefined} />)
    expect(toggle().getAttribute('aria-pressed')).toBe('false')
    expect(toggle().getAttribute('aria-keyshortcuts')).toBe('Meta+Shift+P')
    fireEvent.click(toggle())
    expect(isPresenting()).toBe(true)
    expect(root.getAttribute('data-presenting')).toBe('')
    expect(toggle().getAttribute('aria-pressed')).toBe('true')
    // On, the button is raised (the secondary variant's glass), so the state shows without a new colour.
    expect(toggle().className).toContain('btn-secondary')
    fireEvent.click(toggle())
    expect(isPresenting()).toBe(false)
    expect(root.hasAttribute('data-presenting')).toBe(false)
    expect(toggle().getAttribute('aria-pressed')).toBe('false')
    expect(toggle().className).toContain('btn-ghost')
  })

  it('turns it on and off with ⇧⌘P, even while typing, and not with ⌘P, ⇧P or ⇧Ctrl+P', () => {
    render(<TitleBar firmName="Firm" onOpenPalette={() => undefined} />)
    fireEvent.keyDown(window, { key: 'p', metaKey: true })
    fireEvent.keyDown(window, { key: 'P', shiftKey: true })
    fireEvent.keyDown(window, { key: 'P', ctrlKey: true, shiftKey: true })
    expect(isPresenting()).toBe(false)
    fireEvent.keyDown(window, { key: 'P', metaKey: true, shiftKey: true })
    expect(isPresenting()).toBe(true)
    expect(toggle().getAttribute('aria-pressed')).toBe('true')
    const field = document.createElement('input')
    document.body.append(field)
    fireEvent.keyDown(field, { key: 'P', metaKey: true, shiftKey: true })
    field.remove()
    expect(isPresenting()).toBe(false)
  })

  it('marks the bell and its count private, so the count is blurred while presenting', () => {
    render(<TitleBar firmName="Firm" onOpenPalette={() => undefined} />)
    const count = screen.getByTestId('notification-count')
    expect(count.closest('[data-private]')).not.toBeNull()
    expect(screen.getByTestId('notification-bell').closest('[data-private]')).not.toBeNull()
    // Nothing else in the bar is private: the firm's own name, Go to… and the toggle stay readable.
    expect(screen.getByTestId('firm-name').closest('[data-private]')).toBeNull()
    expect(toggle().closest('[data-private]')).toBeNull()
  })

  it('starts the display watch while the bar is drawn, so a second display brings the offer', () => {
    const { unmount } = render(<TitleBar firmName="Firm" onOpenPalette={() => undefined} />)
    expect(added).toHaveBeenCalledWith('change', expect.any(Function))
    act(() => displays.change(true))
    expect(toasts().map((t) => t.message)).toEqual([PRESENTING_OFFER])
    unmount()
    expect(removed).toHaveBeenCalledTimes(1)
  })
})

/** Go to… open, once its results have come. */
async function palette(): Promise<{ client: HTMLElement; screenResult: HTMLElement }> {
  render(<CommandPalette open onClose={() => undefined} role="partner" />)
  const client = (await screen.findByText('Acme Trading Ltd')).closest<HTMLElement>('[role="option"]')
  const screenResult = (await screen.findByText('Settings')).closest<HTMLElement>('[role="option"]')
  if (!client || !screenResult) throw new Error('no results')
  return { client, screenResult }
}

interface Row {
  id: number
  name: string
}

/** A two-row table of clients. */
function TwoRows(): JSX.Element {
  return (
    <GlassTable<Row>
      caption="Clients"
      columns={[{ id: 'name', header: 'Name', cell: (r: Row) => r.name }]}
      rows={[
        { id: 1, name: 'Acme Trading Ltd' },
        { id: 2, name: 'Birch & Sons' }
      ]}
      rowKey={(r) => r.id}
    />
  )
}

function table(): HTMLElement {
  return render(<TwoRows />).container
}

describe('Go to… and table rows off a Mac (P9.74m)', () => {
  it.each([['win32'], ['linux'], [undefined]])('carry no data-private (%s)', async (platform) => {
    if (platform) root.dataset.platform = platform
    await palette()
    expect(document.querySelector('[data-private]')).toBeNull()
    cleanup()
    expect(table().querySelector('[data-private]')).toBeNull()
  })
})

describe('Go to… and table rows on a Mac (P9.74m)', () => {
  beforeEach(() => {
    root.dataset.platform = 'darwin'
  })

  it('marks a client’s result private, and leaves a screen’s readable', async () => {
    const { client, screenResult } = await palette()
    expect(client.getAttribute('data-private')).toBe('')
    expect(screenResult.hasAttribute('data-private')).toBe(false)
    // The search box and the keys' hints are not private.
    expect(screen.getByTestId('palette-input').closest('[data-private]')).toBeNull()
  })

  it('marks every body row of a table private, and not its headings', () => {
    const container = table()
    const rows = [...container.querySelectorAll('tbody tr')]
    expect(rows).toHaveLength(2)
    for (const row of rows) expect(row.getAttribute('data-private')).toBe('')
    expect(container.querySelector('thead [data-private], thead[data-private]')).toBeNull()
  })
})

/** The client file, with a tab that draws one of the client's own tables. */
function clientFile(): HTMLElement {
  const props: ClientFileScreenViewProps = {
    clientId: 7,
    tab: { id: 'overview', title: 'Overview', icon: FolderOpen, minRole: 'staff', component: TwoRows as never },
    tabs: [{ id: 'overview', label: 'Overview' }],
    chooseTab: () => undefined,
    header: null,
    problem: 'other',
    openClients: () => undefined,
    email: () => undefined,
    logCall: () => undefined,
    newTask: () => undefined,
    edit: () => undefined,
    editAt: null,
    closeEdit: () => undefined
  }
  return render(<ClientFileScreenView {...props} />).container
}

describe('the client file off a Mac (P9.74n)', () => {
  it.each([['win32'], ['linux'], [undefined]])('is not wrapped and carries no data-presenting-show (%s)', (platform) => {
    if (platform) root.dataset.platform = platform
    const container = clientFile()
    expect(container.querySelector('[data-presenting-show]')).toBeNull()
    expect(screen.queryByTestId('client-file-presented')).toBeNull()
    expect(container.querySelector('[data-private]')).toBeNull()
  })
})

describe('the client file on a Mac (P9.74n)', () => {
  beforeEach(() => {
    root.dataset.platform = 'darwin'
  })

  it('sits inside data-presenting-show with no box of its own, so its own rows stay readable while presenting', () => {
    const container = clientFile()
    const shown = screen.getByTestId('client-file-presented')
    expect(shown.getAttribute('data-presenting-show')).toBe('')
    expect(shown.className).toBe('contents')
    expect(container.firstElementChild).toBe(shown)
    // The header and the tab are inside it, and so are the table's private rows, which mac.css leaves unblurred there.
    const rows = [...container.querySelectorAll('tbody tr[data-private]')]
    expect(rows).toHaveLength(2)
    for (const row of rows) expect(row.closest('[data-presenting-show]')).toBe(shown)
    expect(within(shown).getByRole('tablist')).toBeTruthy()
  })
})
