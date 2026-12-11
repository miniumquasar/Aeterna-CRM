// @vitest-environment jsdom
/**
 * Design-system behaviour beyond the core tests: choice cards and tabs by
 * keyboard, the room a tab strip and a segmented track keep for the focus ring and its fade under the arrows, the stat
 * tile's once-per-session count-up (and none under reduced motion) and the
 * subgrid that keeps a row of tiles in line, a card's actions on its title's line, money and
 * references for screen readers, the table's Space to tick, a hint that stays open while the
 * pointer is on it and hides on Escape, on a Mac a hint placed by CSS anchor positioning in the
 * top layer and off a Mac the hint exactly as before (P9.74i), and
 * the clear-search and toast-dismiss buttons' 24 px targets.
 */
import { useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Amount, GlassButton, GlassCard, GlassTable, RadioCards, Reference, SearchInput, Segmented, StatTile, Tabs, Tooltip, type Column } from '@renderer/components/ui'
import { ToastStack } from '@renderer/components/ui/Toast'
import { figureAt, readFigure, resetCounted } from '@renderer/lib/design/countUp'
import { stripMask } from '@renderer/components/ui/Tabs'

afterEach(() => {
  cleanup()
  delete document.documentElement.dataset.motion
})

describe('RadioCards', () => {
  function Harness(): JSX.Element {
    const [v, setV] = useState<'day' | 'night' | 'auto'>('night')
    return (
      <RadioCards
        label="Mode"
        value={v}
        onChange={setV}
        choiceAttribute="data-mode-choice"
        options={[
          { value: 'day', label: 'Day', description: 'Bright and crisp' },
          { value: 'night', label: 'Night', description: 'Easy on the eyes' },
          { value: 'auto', label: 'Auto', description: 'Follows Windows', disabled: true }
        ]}
      />
    )
  }

  it('is one radio group: arrows move and choose, skipping what is unavailable, and only the chosen card is in the Tab order', async () => {
    const user = userEvent.setup()
    render(<Harness />)
    expect(screen.getByRole('radiogroup', { name: 'Mode' })).toBeTruthy()
    const night = screen.getByRole('radio', { name: /Night/ })
    expect(night.getAttribute('aria-checked')).toBe('true')
    expect(night.tabIndex).toBe(0)
    expect(screen.getByRole('radio', { name: /Day/ }).tabIndex).toBe(-1)
    expect(night.getAttribute('data-mode-choice')).toBe('night')
    night.focus()
    await user.keyboard('{ArrowRight}')
    // Auto is unavailable, so → wraps to Day.
    expect(screen.getByRole('radio', { name: /Day/ }).getAttribute('aria-checked')).toBe('true')
    expect(document.activeElement).toBe(screen.getByRole('radio', { name: /Day/ }))
    await user.keyboard('{End}')
    expect(screen.getByRole('radio', { name: /Night/ }).getAttribute('aria-checked')).toBe('true')
    await user.click(screen.getByRole('radio', { name: /Day/ }))
    expect(screen.getByRole('radio', { name: /Day/ }).getAttribute('aria-checked')).toBe('true')
  })
})

describe('Tabs', () => {
  it('move with the arrow keys and Home and End, showing the chosen panel', async () => {
    const user = userEvent.setup()
    function Harness(): JSX.Element {
      const [tab, setTab] = useState('a')
      return (
        <Tabs label="Client file" value={tab} onChange={setTab} tabs={[{ id: 'a', label: 'Overview' }, { id: 'b', label: 'Deadlines', badge: 3 }, { id: 'c', label: 'Billing' }]}>
          <p>Panel {tab}</p>
        </Tabs>
      )
    }
    render(<Harness />)
    screen.getByRole('tab', { name: 'Overview' }).focus()
    await user.keyboard('{ArrowRight}')
    expect(screen.getByRole('tab', { name: /Deadlines/ }).getAttribute('aria-selected')).toBe('true')
    expect(screen.getByRole('tabpanel').textContent).toBe('Panel b')
    await user.keyboard('{End}')
    expect(document.activeElement).toBe(screen.getByRole('tab', { name: 'Billing' }))
    await user.keyboard('{Home}')
    expect(screen.getByRole('tabpanel').textContent).toBe('Panel a')
  })

  it('show the focus ring on the panel, which takes focus from the chosen tab (GAP-UI-08)', async () => {
    const user = userEvent.setup()
    render(
      <Tabs label="Client file" value="a" onChange={() => undefined} tabs={[{ id: 'a', label: 'Overview' }, { id: 'b', label: 'Deadlines' }]}>
        <p>Panel a</p>
      </Tabs>
    )
    const panel = screen.getByRole('tabpanel')
    screen.getByRole('tab', { name: 'Overview' }).focus()
    await user.tab()
    expect(document.activeElement).toBe(panel)
    // The ring comes from :focus-visible; the panel must not switch it off.
    expect(panel.className.split(' ')).not.toContain('outline-none')
    expect(panel.className).not.toMatch(/(^|\s)(focus(-visible)?:)?outline-(none|0)(\s|$)/)
    expect(panel.className).toContain('focus-visible:outline-offset-2')
  })

  it('keep room for the whole focus ring: the line strip scrolls, so it would clip a ring drawn outside a tab', () => {
    const tabs = [{ id: 'a', label: 'Overview' }, { id: 'b', label: 'Deadlines' }]
    render(<Tabs label="Client file" value="a" onChange={() => undefined} tabs={tabs} />)
    const strip = screen.getByRole('tablist')
    // 4px each side for a 2px ring with its 2px gap (5px below, where a tab hangs 1px onto the hairline), taken back by the margins.
    expect(strip.className).toEqual(expect.stringContaining('-m-1 -mb-[5px] p-1 pb-[5px]'))
    // The hairline is drawn by the wrapper, so the room below doesn't lift the tabs off it.
    expect(strip.className).not.toContain('border-b')
    expect(strip.parentElement?.className).toContain('border-b')
    expect(screen.getByRole('tab', { name: 'Overview' }).className).toContain('focus-visible:outline-offset-2')
    cleanup()
    // The pill track's 4px padding holds the whole ring with its 2px gap, at either end of the strip.
    render(<Tabs label="View" value="a" onChange={() => undefined} tabs={tabs} variant="pill" />)
    expect(screen.getByRole('tablist').className.split(' ')).toEqual(expect.arrayContaining(['glass-sunken', 'p-1']))
    expect(screen.getByRole('tablist').className).not.toContain('p-[3px]')
    for (const tab of screen.getAllByRole('tab')) {
      expect(tab.className).toContain('focus-visible:outline-offset-2')
      expect(tab.className).not.toContain('outline-offset-1')
    }
  })

  it('give a segment the same room: the track holds the whole ring with its 2px gap', () => {
    render(<Segmented label="Theme mode" value="day" onChange={() => undefined} options={[{ value: 'day', label: 'Day' }, { value: 'night', label: 'Night' }]} />)
    expect(screen.getByRole('radiogroup').className.split(' ')).toEqual(expect.arrayContaining(['glass-sunken', 'p-1']))
    expect(screen.getByRole('radiogroup').className).not.toContain('p-[3px]')
    for (const segment of screen.getAllByRole('radio')) {
      expect(segment.className).toContain('focus-visible:outline-offset-2')
      expect(segment.className).not.toContain('outline-offset-1')
    }
  })
  it('keep the chosen tab clear of the fade when the strip is made narrower, but not when it is scrolled', () => {
    const resized: Array<() => void> = []
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(callback: () => void) {
          resized.push(callback)
        }
        observe(): void {}
        disconnect(): void {}
      }
    )
    try {
      const tabs = Array.from({ length: 8 }, (_, i) => ({ id: `t${i}`, label: `Tab ${i}` }))
      render(<Tabs label="Parts" tabs={tabs} value="t6" onChange={() => {}} />)
      // Eight 100px tabs in a strip as wide as `width`, scrolled by `scroll`.
      const strip = screen.getByRole('tablist')
      let width = 1000
      let scroll = 0
      Object.defineProperties(strip, {
        clientWidth: { get: () => width },
        scrollWidth: { get: () => 800 },
        scrollLeft: { get: () => scroll, set: (v: number) => (scroll = Math.max(0, Math.min(v, Math.max(0, 800 - width)))) },
        getBoundingClientRect: { value: () => ({ left: 0, right: width }) }
      })
      screen.getAllByRole('tab').forEach((tab, i) => Object.defineProperty(tab, 'getBoundingClientRect', { value: () => ({ left: i * 100 - scroll, right: i * 100 + 100 - scroll }) }))
      // The window narrows: the strip is 500px, so tab 6 (600-700) would be off its end.
      width = 500
      act(() => resized.forEach((r) => r()))
      expect(scroll).toBe(700 - (500 - 72))
      // A scroll (the arrows, or a wheel) leaves it be.
      scroll = 0
      act(() => strip.dispatchEvent(new Event('scroll')))
      expect(scroll).toBe(0)
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('clear the strip under each arrow and fade it in beyond, so a cut-off label never shows through the button', () => {
    // The arrow is a 28px button 4px in from the line strip's edge: clear to 2.25rem (36px), opaque by 4.5rem.
    expect(stripMask({ start: false, end: false })).toBeUndefined()
    expect(stripMask({ start: true, end: false })?.maskImage).toBe('linear-gradient(to right, transparent, transparent 2.25rem, #000 4.5rem, #000)')
    expect(stripMask({ start: false, end: true })?.maskImage).toBe('linear-gradient(to right, #000, #000 calc(100% - 4.5rem), transparent calc(100% - 2.25rem), transparent)')
    expect(stripMask({ start: true, end: true })?.maskImage).toBe('linear-gradient(to right, transparent, transparent 2.25rem, #000 4.5rem, #000 calc(100% - 4.5rem), transparent calc(100% - 2.25rem), transparent)')
  })
})

describe('StatTile', () => {
  beforeEach(() => resetCounted())

  it('reads a formatted figure and counts it in the same format', () => {
    const f = readFigure('£12,400.00')
    expect(f).toEqual({ prefix: '£', value: 12400, decimals: 2, grouped: true, suffix: '' })
    expect(figureAt(f!, 0)).toBe('£0.00')
    expect(figureAt(f!, 1)).toBe('£12,400.00')
    expect(readFigure('42%')).toMatchObject({ value: 42, suffix: '%' })
    expect(readFigure('7')).toMatchObject({ value: 7, decimals: 0 })
    expect(readFigure('Not yet')).toBeNull()
    expect(readFigure('3 of 4')).toBeNull()
  })

  it('counts up once per session, while screen readers hear only the figure', async () => {
    const { unmount } = render(<StatTile label="Unbilled work" value="£48,210.00" />)
    // While counting, the moving number is hidden and the real one is read.
    expect(document.querySelector('.sr-only')?.textContent).toBe('£48,210.00')
    expect(document.querySelector('[aria-hidden="true"].tabular')).not.toBeNull()
    await act(() => new Promise<void>((r) => setTimeout(r, 800)))
    expect(screen.getByText('£48,210.00')).toBeTruthy()
    expect(document.querySelector('.sr-only')).toBeNull()
    unmount()
    // The same tile again in this session: no count-up.
    render(<StatTile label="Unbilled work" value="£48,210.00" />)
    expect(document.querySelector('.sr-only')).toBeNull()
    expect(screen.getByText('£48,210.00')).toBeTruthy()
  })

  it('never counts under reduced motion, nor when told not to', () => {
    document.documentElement.dataset.motion = 'reduce'
    render(<StatTile label="Overdue" value="12" />)
    expect(screen.getByText('12')).toBeTruthy()
    expect(document.querySelector('.sr-only')).toBeNull()
    cleanup()
    delete document.documentElement.dataset.motion
    render(<StatTile label="Owed" value="£9,840.00" countUp={false} />)
    expect(screen.getByText('£9,840.00')).toBeTruthy()
  })

  it('is a button that opens the detail when given onClick, and shows a labelled placeholder while loading', async () => {
    const user = userEvent.setup()
    const open = vi.fn()
    render(<StatTile label="Overdue deadlines" value="7" countUp={false} onClick={open} />)
    await user.click(screen.getByRole('button', { name: /Overdue deadlines/ }))
    expect(open).toHaveBeenCalledTimes(1)
    cleanup()
    render(<StatTile label="Overdue deadlines" value="7" loading />)
    expect(screen.getByRole('status', { name: 'Loading Overdue deadlines' })).toBeTruthy()
  })

  it('spans three rows of its grid as a subgrid laid out from the top, so a wrapped label or hint keeps the row in line', () => {
    render(
      <div className="grid grid-cols-2">
        <StatTile label="Engagement letters missing" value="1" hint="1 live client with none on file" countUp={false} onClick={() => undefined} />
        <StatTile label="AML gaps" value="1" countUp={false} />
      </div>
    )
    for (const tile of [screen.getByRole('button', { name: /Engagement letters missing/ }), screen.getByText('AML gaps').closest('.glass')!]) {
      // Label, figure and hint each take a row the tiles share; a button lays out from the top like a plain tile.
      expect(tile.className).toEqual(expect.stringContaining('row-span-3 grid'))
      expect(tile.className).toContain('grid-rows-subgrid')
      expect(tile.className).toContain('content-start')
      expect(tile.className).not.toContain('block')
    }
    // A one-line hint starts at the top of the row a two-line hint made taller.
    expect(screen.getByText('1 live client with none on file').parentElement?.className).toContain('self-start')
  })
})

describe('GlassCard', () => {
  it("sets its actions on the title's line, under an eyebrow too, and centres them whatever their height", () => {
    render(
      <GlassCard eyebrow="This copy" title="AETERNA CRM" subtitle="Made by the vendor" actions={<GlassButton size="sm">Copy these details</GlassButton>}>
        Body
      </GlassCard>
    )
    const header = screen.getByRole('heading', { name: 'AETERNA CRM' }).closest('header') as HTMLElement
    // The eyebrow sits above the row, so the row starts at the title.
    expect(header.firstElementChild?.textContent).toBe('This copy')
    const actions = header.querySelector('[data-card-actions]') as HTMLElement
    const row = actions.parentElement as HTMLElement
    expect(row.parentElement).toBe(header)
    expect(row.contains(screen.getByRole('heading', { name: 'AETERNA CRM' }))).toBe(true)
    expect(row.contains(screen.getByText('Made by the vendor'))).toBe(true)
    // As tall as the title's 24px line (leading-6), centring what it holds: a 32px button overhangs it evenly.
    expect(screen.getByRole('heading', { name: 'AETERNA CRM' }).className).toContain('leading-6')
    expect(actions.className.split(' ')).toEqual(expect.arrayContaining(['h-6', 'items-center', 'shrink-0']))
    expect(actions.contains(screen.getByRole('button', { name: 'Copy these details' }))).toBe(true)
    // The row keeps the button's 4px below the line, so the body stays 16px from it.
    expect(row.className.split(' ')).toContain('pb-1')
    // A card with small padding also keeps the 4px above, so the button stays clear of its edge.
    expect(header.className.split(' ')).not.toContain('pt-1')
    cleanup()
    render(<GlassCard padding="sm" title="How the score works" actions={<GlassButton size="sm">Show</GlassButton>} />)
    expect((screen.getByRole('heading', { name: 'How the score works' }).closest('header') as HTMLElement).className.split(' ')).toContain('pt-1')
  })

  it('keeps no room under a header that has nothing beneath it, and the usual 16px when it has', () => {
    const header = (name: string): HTMLElement => screen.getByRole('heading', { name }).closest('header') as HTMLElement
    const row = (name: string): HTMLElement => header(name).querySelector('[data-card-actions]')?.parentElement as HTMLElement
    render(
      <GlassCard title="Choose the workbook" subtitle="Nothing is imported until you say so." actions={<GlassButton size="sm">Choose…</GlassButton>}>
        {false}
        {null}
      </GlassCard>
    )
    expect(header('Choose the workbook').className.split(' ')).not.toContain('mb-4')
    expect(row('Choose the workbook').className.split(' ')).not.toContain('pb-1')
    cleanup()
    render(
      <GlassCard title="Notes" actions={<GlassButton size="sm">Edit</GlassButton>}>
        Body
      </GlassCard>
    )
    expect(header('Notes').className.split(' ')).toContain('mb-4')
    expect(row('Notes').className.split(' ')).toContain('pb-1')
    cleanup()
    render(<GlassCard title="Totals" footer={<span>Footer</span>} />)
    expect(header('Totals').className.split(' ')).toContain('mb-4')
    // A body that renders but is hidden still counts (Risk's collapsed card handles its own margin).
    cleanup()
    render(
      <GlassCard padding="sm" title="How the score works" actions={<GlassButton size="sm">Show</GlassButton>}>
        <div hidden>The score</div>
      </GlassCard>
    )
    expect(header('How the score works').className.split(' ')).toContain('mb-4')
    expect(row('How the score works').className.split(' ')).toContain('pb-1')
  })

  it('draws no actions box without actions, and no row for an eyebrow alone', () => {
    const { container } = render(<GlassCard eyebrow="Legal">Body</GlassCard>)
    const header = container.querySelector('header') as HTMLElement
    expect(header.children).toHaveLength(1)
    expect(container.querySelector('[data-card-actions]')).toBeNull()
  })
})

describe('Amount and Reference', () => {
  it('sets money the accountant’s way, and says it plainly to screen readers', () => {
    const { container, rerender } = render(<Amount pence={125000} />)
    expect(container.querySelector('[aria-hidden]')?.textContent).toBe('£1,250.00')
    expect(container.querySelector('.sr-only')?.textContent).toBe('£1,250.00')
    rerender(<Amount pence={-124050} />)
    expect(container.querySelector('[aria-hidden]')?.textContent).toBe('(£1,240.50)')
    expect(container.querySelector('.sr-only')?.textContent).toBe('minus £1,240.50')
    rerender(<Amount pence={-1250} negative="minus" />)
    expect(container.querySelector('[aria-hidden]')?.textContent).toBe('−£12.50')
    rerender(<Amount pence={4821049} whole />)
    expect(container.querySelector('[aria-hidden]')?.textContent).toBe('£48,210')
    rerender(<Amount pence={500} symbol={false} />)
    expect(container.querySelector('[aria-hidden]')?.textContent).toBe('5.00')
    rerender(<Amount pence={null} />)
    expect(container.textContent).toBe('—')
  })

  it('keeps a reference on one line, untranslated, with its name for screen readers', () => {
    const { container } = render(<Reference label="UTR">10203 04050</Reference>)
    const el = container.firstElementChild as HTMLElement
    expect(el.getAttribute('translate')).toBe('no')
    expect(el.className).toContain('ref-figures')
    expect(el.textContent).toBe('UTR: 10203 04050')
  })
})

describe('GlassTable', () => {
  it('ticks the focused row with Space and opens it with Enter', async () => {
    const user = userEvent.setup()
    const rows = [
      { id: 1, name: 'Alder Ltd' },
      { id: 2, name: 'Beech LLP' }
    ]
    const columns: Column<(typeof rows)[number]>[] = [{ id: 'name', header: 'Name', cell: (r) => r.name }]
    const changed = vi.fn()
    const open = vi.fn()
    render(<GlassTable caption="Clients" columns={columns} rows={rows} rowKey={(r) => r.id} selectedKeys={new Set()} onSelectionChange={changed} onRowClick={open} rowLabel={(r) => `Open ${r.name}`} />)
    screen.getByRole('row', { name: 'Open Alder Ltd' }).focus()
    await user.keyboard(' ')
    expect([...changed.mock.calls[0][0]]).toEqual([1])
    await user.keyboard('{ArrowDown}{Enter}')
    expect(open).toHaveBeenCalledWith(rows[1])
  })
})

describe('Tooltip', () => {
  it('shows on focus at once, describes its button, and hides on Escape', async () => {
    const user = userEvent.setup()
    render(
      <Tooltip content="Opens the client file">
        <GlassButton>Open</GlassButton>
      </Tooltip>
    )
    await user.tab()
    const tip = screen.getByRole('tooltip')
    expect(tip.textContent).toBe('Opens the client file')
    expect(screen.getByRole('button', { name: 'Open' }).getAttribute('aria-describedby')).toBe(tip.id)
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('tooltip')).toBeNull()
  })

  it('stays open while the pointer moves onto it, and hides on Escape (WCAG 1.4.13)', async () => {
    const user = userEvent.setup()
    render(
      <Tooltip content="Opens the client file" delayMs={0}>
        <GlassButton>Open</GlassButton>
      </Tooltip>
    )
    await user.hover(screen.getByRole('button', { name: 'Open' }))
    const tip = await screen.findByRole('tooltip')
    // The hint takes the pointer, and its gap from the button is its own padding, not margin.
    for (const el of [tip, ...tip.querySelectorAll('*')]) expect(el.className).not.toMatch(/pointer-events-none/)
    expect(tip.className).not.toMatch(/(^|\s)m[tblr]-/)
    expect(tip.className).toMatch(/(^|\s)pt-2(\s|$)/)
    await user.hover(tip)
    // Past the wait a pointer that left would close it after.
    await act(() => new Promise((resolve) => setTimeout(resolve, 200)))
    expect(screen.getByRole('tooltip')).toBe(tip)
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('tooltip')).toBeNull()
  })

  it('closes a moment after the pointer leaves both the button and the hint', async () => {
    const user = userEvent.setup()
    render(
      <Tooltip content="Opens the client file" delayMs={0}>
        <GlassButton>Open</GlassButton>
      </Tooltip>
    )
    await user.hover(screen.getByRole('button', { name: 'Open' }))
    await screen.findByRole('tooltip')
    await user.unhover(screen.getByRole('button', { name: 'Open' }))
    await act(() => new Promise((resolve) => setTimeout(resolve, 200)))
    expect(screen.queryByRole('tooltip')).toBeNull()
  })
})

describe('Tooltip on a Mac and off it (P9.74i)', () => {
  type Side = 'top' | 'bottom' | 'left' | 'right'
  const SIDES: Side[] = ['top', 'bottom', 'left', 'right']
  /**
   * Each element the page asked the browser to show as a popover; jsdom has no popover API, so this stands in for it. It
   * can't make :popover-open match, so jsdom's own [popover]:not(:popover-open) rule (the browser's too) keeps a Mac's
   * hint display: none here, and the Mac's cases find it with `hidden: true`; that it is shown is what `shown` records.
   */
  const shown: HTMLElement[] = []
  beforeEach(() => {
    shown.length = 0
    HTMLElement.prototype.showPopover = function showPopover(this: HTMLElement) {
      shown.push(this)
    }
  })
  afterEach(() => {
    Reflect.deleteProperty(HTMLElement.prototype, 'showPopover')
    delete document.documentElement.dataset.platform
  })

  /** Draws a hint on `side` around a plain button, on `platform` (undefined: a page main.tsx has not run on), and opens it by focus. */
  async function opened(platform: string | undefined, side: Side): Promise<{ wrapper: HTMLElement; tip: HTMLElement; button: HTMLElement }> {
    if (platform) document.documentElement.dataset.platform = platform
    const user = userEvent.setup()
    const { container } = render(
      <Tooltip content="Opens the client file" side={side}>
        <button type="button">Open</button>
      </Tooltip>
    )
    await user.tab()
    const tip = screen.getByRole('tooltip', { hidden: platform === 'darwin' })
    return { wrapper: container.firstElementChild as HTMLElement, tip, button: screen.getByRole('button', { name: 'Open' }) }
  }

  /** The hint as drawn at 3fe6939, before P9.74i, for each side (Tooltip.tsx's SIDE), with its id written as ID. */
  const BEFORE: Record<Side, string> = {
    top: 'absolute z-[80] block w-max animate-fade-in bottom-full left-1/2 pb-2 -translate-x-1/2',
    bottom: 'absolute z-[80] block w-max animate-fade-in top-full left-1/2 pt-2 -translate-x-1/2',
    left: 'absolute z-[80] block w-max animate-fade-in right-full top-1/2 pr-2 -translate-y-1/2',
    right: 'absolute z-[80] block w-max animate-fade-in left-full top-1/2 pl-2 -translate-y-1/2'
  }
  const BUBBLE = '<span class="glass-raised block max-w-xs rounded-[10px] px-2.5 py-1.5 text-xs font-medium leading-4 text-fg">Opens the client file</span>'

  describe.each([['win32'], ['linux'], [undefined]])('off a Mac (%s), as before', (platform) => {
    it.each(SIDES)('draws the %s hint and its wrapper exactly as before, placed by its classes, with no popover', async (side) => {
      const { wrapper, tip, button } = await opened(platform, side)
      expect(wrapper.outerHTML.replaceAll(tip.id, 'ID')).toBe(
        `<span class="relative inline-flex"><button type="button" aria-describedby="ID">Open</button><span id="ID" role="tooltip" class="${BEFORE[side]}">${BUBBLE}</span></span>`
      )
      expect(button.getAttribute('aria-describedby')).toBe(tip.id)
      expect(document.querySelector('[popover]')).toBeNull()
      expect(shown).toEqual([])
    })
  })

  describe('on a Mac', () => {
    const PLACED: Record<Side, string> = {
      top: '[position-area:top] [position-try-fallbacks:flip-block] py-2',
      bottom: '[position-area:bottom] [position-try-fallbacks:flip-block] py-2',
      left: '[position-area:left] [position-try-fallbacks:flip-inline] px-2',
      right: '[position-area:right] [position-try-fallbacks:flip-inline] px-2'
    }

    it.each(SIDES)('anchors the %s hint to its wrapper and shows it as a popover="hint", flipping to the other side when there is no room', async (side) => {
      const { wrapper, tip, button } = await opened('darwin', side)
      expect(wrapper.className).toBe('relative inline-flex [anchor-name:--tooltip] [anchor-scope:--tooltip]')
      expect(tip.getAttribute('popover')).toBe('hint')
      expect(tip.className).toBe(`inset-auto m-0 w-max overflow-visible border-0 bg-transparent p-0 text-inherit [position-anchor:--tooltip] animate-fade-in ${PLACED[side]}`)
      // Not placed by classes: no absolute position, offset, centring transform or stacking of its own.
      expect(tip.className).not.toMatch(/(^|\s)(absolute|fixed|z-|-?translate-|top-|bottom-|left-|right-)/)
      expect(shown).toEqual([tip])
      // The same hint inside, the same description and the same element as off a Mac.
      expect(tip.innerHTML).toBe(BUBBLE)
      expect(button.getAttribute('aria-describedby')).toBe(tip.id)
      expect([...wrapper.children]).toEqual([button, tip])
    })

    it('shows it once while it stays open, and again when it opens again', async () => {
      const user = userEvent.setup()
      document.documentElement.dataset.platform = 'darwin'
      render(
        <Tooltip content="Opens the client file" delayMs={0}>
          <button type="button">Open</button>
        </Tooltip>
      )
      await user.hover(screen.getByRole('button', { name: 'Open' }))
      const first = await screen.findByRole('tooltip', { hidden: true })
      await user.hover(first)
      expect(shown).toEqual([first])
      await user.keyboard('{Escape}')
      expect(screen.queryByRole('tooltip', { hidden: true })).toBeNull()
      await user.unhover(first)
      await user.hover(screen.getByRole('button', { name: 'Open' }))
      const second = await screen.findByRole('tooltip', { hidden: true })
      expect(shown).toEqual([first, second])
    })

    it('closes when the browser closes the popover itself, and forgets its description', async () => {
      const { tip, button } = await opened('darwin', 'bottom')
      const closing = new Event('toggle')
      Object.defineProperty(closing, 'newState', { value: 'closed' })
      act(() => {
        tip.dispatchEvent(closing)
      })
      expect(screen.queryByRole('tooltip', { hidden: true })).toBeNull()
      expect(button.getAttribute('aria-describedby')).toBeNull()
    })

    it('stays open for a popover that opens', async () => {
      const { tip } = await opened('darwin', 'top')
      const opening = new Event('toggle')
      Object.defineProperty(opening, 'newState', { value: 'open' })
      act(() => {
        tip.dispatchEvent(opening)
      })
      expect(screen.getByRole('tooltip', { hidden: true })).toBe(tip)
    })

    it('leaves the hint an ordinary element, shown, where the browser has no popover API', async () => {
      Reflect.deleteProperty(HTMLElement.prototype, 'showPopover')
      document.documentElement.dataset.platform = 'darwin'
      const user = userEvent.setup()
      render(
        <Tooltip content="Opens the client file" side="right">
          <button type="button">Open</button>
        </Tooltip>
      )
      await user.tab()
      // A popover that is never shown would stay hidden: without the API it is no popover, and is shown as any element is.
      const tip = screen.getByRole('tooltip')
      expect(tip.hasAttribute('popover')).toBe(false)
      expect(tip.textContent).toBe('Opens the client file')
      expect(shown).toEqual([])
    })
  })
})

describe('Small icon buttons', () => {
  // jsdom has no layout, so the sizes are read from the classes: Tailwind's
  // h-6 and w-6 are 1.5rem, 24 CSS px, the WCAG 2.2 (2.5.8) minimum (GAP-UI-09).
  function expectTarget(button: HTMLElement, iconSize: string): void {
    const classes = button.className.split(' ')
    expect(classes).toEqual(expect.arrayContaining(['h-6', 'w-6', 'items-center', 'justify-center']))
    // No padding that would shrink the box back round the icon.
    expect(button.className).not.toMatch(/(^|\s)p-/)
    const icon = button.querySelector('svg')
    expect(icon?.getAttribute('width')).toBe(iconSize)
    expect(icon?.getAttribute('height')).toBe(iconSize)
  }

  it('give the search box a clear button with a 24 px target round its unchanged 14 px icon', async () => {
    const user = userEvent.setup()
    const onChange = vi.fn()
    render(<SearchInput label="Search clients" value="acme" onChange={onChange} />)
    const clear = screen.getByRole('button', { name: 'Clear the search' })
    expectTarget(clear, '14')
    await user.click(clear)
    expect(onChange).toHaveBeenCalledWith('')
  })

  it('give a toast a dismiss button with a 24 px target round its unchanged 15 px icon', async () => {
    const user = userEvent.setup()
    const onDismiss = vi.fn()
    render(<ToastStack items={[{ id: 7, tone: 'info', message: 'Client saved' }]} onDismiss={onDismiss} />)
    const dismiss = screen.getByRole('button', { name: 'Dismiss' })
    expectTarget(dismiss, '15')
    await user.click(dismiss)
    expect(onDismiss).toHaveBeenCalledWith(7)
  })
})
