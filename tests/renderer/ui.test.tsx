// @vitest-environment jsdom
import { useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { ConfirmDialog } from '@renderer/components/ui/Confirm'
import { Fact, FieldPair, FormProblem, GlassButton, GlassModal, GlassTable, SEALED_MASK, SealedValue, Segmented, type Column } from '@renderer/components/ui'
import { ConfirmHost } from '@renderer/components/layout/ConfirmHost'
import { confirmAction } from '@renderer/stores/confirm'
import { focusMarked } from '@renderer/lib/focus'

afterEach(() => cleanup())

function ModalHarness({ onClose = () => undefined }: { onClose?: () => void }): JSX.Element {
  const [open, setOpen] = useState(false)
  return (
    <>
      <GlassButton onClick={() => setOpen(true)}>Open</GlassButton>
      <GlassModal
        open={open}
        onClose={() => {
          setOpen(false)
          onClose()
        }}
        title="Edit client"
        footer={<GlassButton variant="primary">Save</GlassButton>}
      >
        <input aria-label="Name" />
      </GlassModal>
    </>
  )
}

describe('GlassModal', () => {
  it('is labelled, focuses its first field, keeps Tab inside and returns focus on Escape', async () => {
    const user = userEvent.setup()
    const onClose = vi.fn()
    render(<ModalHarness onClose={onClose} />)
    const opener = screen.getByRole('button', { name: 'Open' })
    await user.click(opener)
    const dialog = screen.getByRole('dialog', { name: 'Edit client' })
    expect(dialog).toHaveProperty('ariaModal', 'true')
    expect(document.activeElement).toBe(screen.getByRole('textbox', { name: 'Name' }))
    // The page behind is inert while the dialog is open.
    expect(opener.closest('[inert]')).not.toBeNull()
    await user.tab() // Save
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Save' }))
    await user.tab() // wraps to the first control (the close button sits before the field)
    expect(dialog.contains(document.activeElement)).toBe(true)
    await user.tab({ shift: true })
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Save' }))
    await user.keyboard('{Escape}')
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(opener.closest('[inert]')).toBeNull()
    expect(document.activeElement).toBe(opener)
  })

  it('closes only the top dialog of a stack on Escape', async () => {
    const user = userEvent.setup()
    function Nested(): JSX.Element {
      const [inner, setInner] = useState(true)
      const [outer, setOuter] = useState(true)
      return (
        <>
          <GlassModal open={outer} onClose={() => setOuter(false)} title="Outer">
            <span>outer body</span>
          </GlassModal>
          <GlassModal open={inner} onClose={() => setInner(false)} title="Inner">
            <span>inner body</span>
          </GlassModal>
        </>
      )
    }
    render(<Nested />)
    expect(screen.getAllByRole('dialog')).toHaveLength(2)
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('dialog', { name: 'Inner' })).toBeNull()
    expect(screen.getByRole('dialog', { name: 'Outer' })).toBeTruthy()
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).toBeNull()
  })
})

// P4.12a: jsx-a11y refuses autoFocus, so a surface puts its first focus on the control marked data-autofocus.
describe('First focus', () => {
  it('goes to the control a dialog marks, even when it is not the first, and not to one marked false', () => {
    render(
      <GlassModal open onClose={() => undefined} title="Edit reference">
        <input aria-label="Category" data-autofocus={false} />
        <input aria-label="Value" data-autofocus />
      </GlassModal>
    )
    expect(document.activeElement).toBe(screen.getByRole('textbox', { name: 'Value' }))
  })

  it('stays on a read-only note that heads the dialog, and does not move to a field marked below it', () => {
    render(
      <GlassModal open onClose={() => undefined} title="Edit contact">
        <div data-read-only-note>
          <GlassButton>See the licence</GlassButton>
        </div>
        <input aria-label="Name" data-autofocus />
      </GlassModal>
    )
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'See the licence' }))
  })

  it('moves to a marked control that arrives after the dialog opened, as the next step does', async () => {
    const user = userEvent.setup()
    function Steps(): JSX.Element {
      const [step, setStep] = useState(1)
      return (
        <GlassModal open onClose={() => undefined} title="Restore">
          {step === 1 ? <GlassButton onClick={() => setStep(2)}>Next</GlassButton> : <input aria-label="Key" data-autofocus />}
        </GlassModal>
      )
    }
    render(<Steps />)
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Next' }))
    await user.click(screen.getByRole('button', { name: 'Next' }))
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('textbox', { name: 'Key' })))
  })

  it('goes to the marked control of a card that mounts with focusMarked as its ref, and nowhere when none is marked', () => {
    const { unmount } = render(
      <form ref={focusMarked}>
        <input aria-label="Username" />
        <input aria-label="Password" data-autofocus />
      </form>
    )
    expect(document.activeElement).toBe(screen.getByRole('textbox', { name: 'Password' }))
    unmount()
    render(
      <form ref={focusMarked}>
        <input aria-label="Username" />
      </form>
    )
    expect(document.activeElement).toBe(document.body)
  })
})

describe('useConfirm', () => {
  it('resolves true for the button that goes ahead, false for Escape', async () => {
    const user = userEvent.setup()
    render(<ConfirmHost />)
    let answer: Promise<boolean> = Promise.resolve(false)
    act(() => {
      answer = confirmAction({ title: 'Remove this contact?', body: 'Ann Alder is removed from Alder Ltd.', confirmLabel: 'Remove contact', tone: 'danger' })
    })
    const dialog = await screen.findByRole('alertdialog', { name: 'Remove this contact?' })
    // A danger question starts on the safe choice.
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Cancel' }))
    expect(dialog.textContent).toContain('Ann Alder')
    await user.click(screen.getByRole('button', { name: 'Remove contact' }))
    await expect(answer).resolves.toBe(true)
    act(() => {
      answer = confirmAction({ title: 'Mark filed?', confirmLabel: 'Mark filed' })
    })
    await screen.findByRole('alertdialog')
    await user.keyboard('{Escape}')
    await expect(answer).resolves.toBe(false)
  })
})

describe('ConfirmDialog', () => {
  it('draws the question it is given and reports the answer, with no store', async () => {
    const user = userEvent.setup()
    const onAnswer = vi.fn()
    render(<ConfirmDialog options={{ title: 'Archive Alder Ltd?', confirmLabel: 'Archive', cancelLabel: 'Keep' }} onAnswer={onAnswer} />)
    await screen.findByRole('alertdialog', { name: 'Archive Alder Ltd?' })
    // A default question starts on the button that goes ahead.
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Archive' }))
    await user.click(screen.getByRole('button', { name: 'Keep' }))
    expect(onAnswer).toHaveBeenCalledWith(false)
  })
})

describe('Segmented', () => {
  it('moves and chooses with the arrow keys', async () => {
    const user = userEvent.setup()
    function Harness(): JSX.Element {
      const [v, setV] = useState<'day' | 'night' | 'auto'>('day')
      return (
        <Segmented
          label="Theme mode"
          value={v}
          onChange={setV}
          options={[
            { value: 'day', label: 'Day' },
            { value: 'night', label: 'Night' },
            { value: 'auto', label: 'Auto' }
          ]}
        />
      )
    }
    render(<Harness />)
    const day = screen.getByRole('radio', { name: 'Day' })
    expect(day.getAttribute('aria-checked')).toBe('true')
    expect(screen.getByRole('radio', { name: 'Night' }).tabIndex).toBe(-1)
    day.focus()
    await user.keyboard('{ArrowRight}')
    expect(screen.getByRole('radio', { name: 'Night' }).getAttribute('aria-checked')).toBe('true')
    expect(document.activeElement).toBe(screen.getByRole('radio', { name: 'Night' }))
    await user.keyboard('{ArrowLeft}{ArrowLeft}')
    expect(screen.getByRole('radio', { name: 'Auto' }).getAttribute('aria-checked')).toBe('true')
  })
})

describe('GlassTable', () => {
  interface Row {
    id: number
    name: string
    fee: number | null
  }
  const rows: Row[] = [
    { id: 1, name: 'beech & co', fee: 120000 },
    { id: 2, name: 'Alder Ltd', fee: null },
    { id: 3, name: 'Cedar LLP', fee: 50000 }
  ]
  const columns: Column<Row>[] = [
    { id: 'name', header: 'Name', cell: (r) => r.name, sortValue: (r) => r.name },
    { id: 'fee', header: 'Fee', cell: (r) => String(r.fee ?? ''), sortValue: (r) => r.fee, align: 'end' }
  ]
  const names = (): string[] => screen.getAllByRole('row').slice(1).map((r) => r.querySelector('td')?.textContent ?? '')

  it('sorts by a column, ascending then descending then as given, with empties last', async () => {
    const user = userEvent.setup()
    render(<GlassTable caption="Clients" columns={columns} rows={rows} rowKey={(r) => r.id} />)
    await user.click(screen.getByRole('button', { name: /Name/ }))
    expect(names()).toEqual(['Alder Ltd', 'beech & co', 'Cedar LLP'])
    expect(screen.getByRole('columnheader', { name: /Name/ }).getAttribute('aria-sort')).toBe('ascending')
    await user.click(screen.getByRole('button', { name: /Name/ }))
    expect(names()).toEqual(['Cedar LLP', 'beech & co', 'Alder Ltd'])
    await user.click(screen.getByRole('button', { name: /Name/ }))
    expect(names()).toEqual(['beech & co', 'Alder Ltd', 'Cedar LLP'])
    await user.click(screen.getByRole('button', { name: /Fee/ }))
    expect(names()).toEqual(['Cedar LLP', 'beech & co', 'Alder Ltd'])
  })

  it('says on each row which it is, by its key, however the rows are sorted', async () => {
    render(<GlassTable caption="Clients" columns={columns} rows={rows} rowKey={(r) => r.id} initialSort={{ columnId: 'name', direction: 'asc' }} />)
    const said = screen.getAllByRole('row').map((r) => [r.getAttribute('data-row-key'), r.querySelector('td')?.textContent])
    expect(said).toEqual([[null, undefined], ['2', 'Alder Ltd'], ['1', 'beech & co'], ['3', 'Cedar LLP']])
  })

  it('moves between rows with the arrow keys and opens one with Enter', async () => {
    const user = userEvent.setup()
    const open = vi.fn()
    render(<GlassTable caption="Clients" columns={columns} rows={rows} rowKey={(r) => r.id} onRowClick={open} rowLabel={(r) => `Open ${r.name}`} />)
    const first = screen.getByRole('row', { name: 'Open beech & co' })
    expect(first.tabIndex).toBe(0)
    first.focus()
    await user.keyboard('{ArrowDown}')
    expect(document.activeElement).toBe(screen.getByRole('row', { name: 'Open Alder Ltd' }))
    await user.keyboard('{End}{Enter}')
    expect(open).toHaveBeenCalledWith(rows[2])
  })

  it('shows its empty state when there are no rows', () => {
    render(<GlassTable caption="Clients" columns={columns} rows={[]} rowKey={(r) => r.id} empty={<p>No clients yet</p>} />)
    expect(screen.getByText('No clients yet')).toBeTruthy()
  })

  it('ticks rows for bulk actions', async () => {
    const user = userEvent.setup()
    const changed = vi.fn()
    render(<GlassTable caption="Clients" columns={columns} rows={rows} rowKey={(r) => r.id} selectedKeys={new Set([2])} onSelectionChange={changed} rowLabel={(r) => r.name} />)
    await user.click(screen.getByRole('checkbox', { name: 'Tick every row' }))
    expect([...changed.mock.calls[0][0]].sort()).toEqual([1, 2, 3])
    await user.click(screen.getByRole('checkbox', { name: 'Tick: Alder Ltd' }))
    expect([...changed.mock.calls[1][0]]).toEqual([])
  })
})

describe('FieldPair', () => {
  it('lays its fields out one above the other, side by side from the small breakpoint', () => {
    render(
      <FieldPair className="extra">
        <input aria-label="First" />
        <input aria-label="Second" />
      </FieldPair>
    )
    const grid = screen.getByRole('textbox', { name: 'First' }).parentElement
    expect(grid?.className).toBe('grid grid-cols-1 gap-4 sm:grid-cols-2 extra')
    expect(grid?.children).toHaveLength(2)
  })
})

describe('FormProblem', () => {
  it('shows children as an alert, with the warning mark and a gap above', () => {
    render(<FormProblem id="p1">That code is <strong>taken</strong>.</FormProblem>)
    const alert = screen.getByRole('alert')
    expect(alert.id).toBe('p1')
    expect(alert.textContent).toBe('That code is taken.')
    expect(alert.querySelector('svg')).not.toBeNull()
    expect(alert.className).toContain('mt-4')
  })

  it('takes a message instead, and can leave out the mark and the gap', () => {
    render(<FormProblem id="p2" message="The passphrase is wrong." icon={false} spaced={false} />)
    const alert = screen.getByRole('alert')
    expect(alert.textContent).toBe('The passphrase is wrong.')
    expect(alert.querySelector('svg')).toBeNull()
    expect(alert.className).not.toContain('mt-4')
  })

  it('draws nothing when it has nothing to say', () => {
    const { container, rerender } = render(<FormProblem id="p3" message={null} />)
    expect(container.innerHTML).toBe('')
    rerender(<FormProblem id="p3" message="" />)
    expect(container.innerHTML).toBe('')
    rerender(<FormProblem id="p3" />)
    expect(container.innerHTML).toBe('')
  })
})

describe('Fact', () => {
  it('draws a label above its value as a description-list pair', () => {
    render(
      <dl>
        <Fact label="UTR" className="col-span-2">
          12345 67890
        </Fact>
      </dl>
    )
    const term = screen.getByRole('term')
    expect(term.textContent).toBe('UTR')
    expect(screen.getByRole('definition').textContent).toBe('12345 67890')
    expect(term.parentElement?.className).toBe('min-w-0 col-span-2')
  })
})

describe('SealedValue', () => {
  function Harness({ value = '12345 67890', error = null }: { value?: string; error?: string | null }): JSX.Element {
    const [shown, setShown] = useState<string | null>(null)
    return <SealedValue label="NI number" revealed={shown} error={error} onReveal={() => setShown(value)} onHide={() => setShown(null)} onCopy={() => undefined} />
  }

  it('shows dots until revealed, then the value, and hides it again', async () => {
    const user = userEvent.setup()
    render(<Harness />)
    expect(screen.getByText(SEALED_MASK)).not.toBeNull()
    await user.click(screen.getByRole('button', { name: 'Show the ni number' }))
    expect(screen.getByText('12345 67890')).not.toBeNull()
    expect(screen.queryByText(SEALED_MASK)).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Hide the ni number' }))
    expect(screen.getByText(SEALED_MASK)).not.toBeNull()
  })

  it('reports its presses out and keeps them from reaching the row behind', async () => {
    const user = userEvent.setup()
    const onReveal = vi.fn()
    const onHide = vi.fn()
    const onCopy = vi.fn()
    const row = vi.fn()
    const { rerender } = render(
      <div onClick={row}>
        <SealedValue label="ID document number" masked="••••" revealed={null} onReveal={onReveal} onHide={onHide} onCopy={onCopy} />
      </div>
    )
    expect(screen.getByText('••••')).not.toBeNull()
    await user.click(screen.getByRole('button', { name: 'Show the id document number' }))
    await user.click(screen.getByRole('button', { name: 'Copy the id document number' }))
    expect(onReveal).toHaveBeenCalledTimes(1)
    expect(onCopy).toHaveBeenCalledTimes(1)
    rerender(
      <div onClick={row}>
        <SealedValue label="ID document number" revealed="AB123" onReveal={onReveal} onHide={onHide} onCopy={onCopy} />
      </div>
    )
    await user.click(screen.getByRole('button', { name: 'Hide the id document number' }))
    expect(onHide).toHaveBeenCalledTimes(1)
    expect(row).not.toHaveBeenCalled()
  })

  it('spins while busy, reads out an error, and has no copy button without onCopy', () => {
    render(<SealedValue label="Code" revealed={null} busy error="The code couldn’t be shown." onReveal={() => undefined} onHide={() => undefined} after={<span>note</span>} />)
    const eye = screen.getByRole('button', { name: 'Show the code' })
    expect(eye.getAttribute('aria-busy')).toBe('true')
    expect((eye as HTMLButtonElement).disabled).toBe(true)
    expect(screen.getByRole('alert').textContent).toBe('The code couldn’t be shown.')
    expect(screen.queryByRole('button', { name: 'Copy the code' })).toBeNull()
    expect(screen.getByText('note')).not.toBeNull()
  })

  it('says Not held, with no buttons, when nothing is held', () => {
    render(<SealedValue label="NI number" held={false} revealed={null} onReveal={() => undefined} onHide={() => undefined} onCopy={() => undefined} />)
    expect(screen.getByText('Not held')).not.toBeNull()
    expect(screen.queryAllByRole('button')).toHaveLength(0)
  })

  it('reads nothing: the component imports no API', () => {
    const source = Object.values(import.meta.glob<string>('/src/renderer/src/components/ui/SealedValue.tsx', { query: '?raw', import: 'default', eager: true }))[0]
    expect(source).toContain('export function SealedValue')
    expect(source).not.toMatch(/useApi|window\.api|lib\/api|ipc/)
  })
})
