// @vitest-environment jsdom
/**
 * P9.73p (M-032): the password box and the recovery key's thirteen boxes are
 * marked data-secure-entry on a Mac, so the preload (P9.73o) turns Secure
 * Keyboard Entry on while one has the cursor. The mark does nothing in the
 * page. On Windows, on Linux and before the platform is set the boxes carry
 * no new attribute: the Windows page is exactly as it was.
 *
 * The components are imported before any platform is set, as in the app
 * (main.tsx sets it after its imports have run).
 */
import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import { PasswordField } from '@renderer/components/session/PasswordField'
import { RecoveryKeyInput, emptyRecoveryGroups } from '@renderer/components/recovery/RecoveryKeyInput'

type Platform = 'darwin' | 'win32' | 'linux' | undefined

function setPlatform(platform: Platform): void {
  if (platform) document.documentElement.dataset.platform = platform
  else delete document.documentElement.dataset.platform
}

function attributes(el: Element): string[] {
  return Array.from(el.attributes, (a) => a.name).sort()
}

function renderPassword(shown = false): HTMLInputElement {
  render(<PasswordField label="Password" value="" onChange={() => undefined} autoComplete="current-password" initiallyShown={shown} testId="pw" />)
  return screen.getByTestId('pw') as HTMLInputElement
}

function renderRecovery(): HTMLInputElement[] {
  render(<RecoveryKeyInput groups={emptyRecoveryGroups()} onChange={() => undefined} />)
  return Array.from({ length: 13 }, (_, i) => screen.getByTestId(`recovery-group-${i + 1}`) as HTMLInputElement)
}

afterEach(() => {
  cleanup()
  setPlatform(undefined)
})

describe('secret fields are marked for secure typing on a Mac (P9.73p)', () => {
  it('marks the password box, hidden or shown', () => {
    setPlatform('darwin')
    expect(renderPassword().hasAttribute('data-secure-entry')).toBe(true)
    cleanup()
    const shown = renderPassword(true)
    expect(shown.type).toBe('text')
    expect(shown.hasAttribute('data-secure-entry')).toBe(true)
  })

  it('marks every one of the recovery key’s thirteen boxes', () => {
    setPlatform('darwin')
    const boxes = renderRecovery()
    expect(boxes.filter((b) => b.hasAttribute('data-secure-entry'))).toHaveLength(13)
  })

  it.each<Platform>(['win32', 'linux', undefined])('adds no attribute with data-platform %s', (platform) => {
    setPlatform(platform)
    const password = renderPassword()
    const boxes = renderRecovery()
    expect(password.hasAttribute('data-secure-entry')).toBe(false)
    expect(boxes.some((b) => b.hasAttribute('data-secure-entry'))).toBe(false)
    expect(document.querySelectorAll('[data-secure-entry]')).toHaveLength(0)
  })

  it('on Windows the boxes keep exactly today’s attributes, and a Mac adds only the mark', () => {
    // Today's attributes, written out, so any change to what Windows draws fails here.
    const PASSWORD = ['autocapitalize', 'autocomplete', 'class', 'data-testid', 'id', 'spellcheck', 'type', 'value']
    const GROUP = ['aria-label', 'autocapitalize', 'autocomplete', 'autocorrect', 'class', 'data-testid', 'spellcheck', 'translate', 'value']

    setPlatform('win32')
    expect(attributes(renderPassword())).toEqual(PASSWORD)
    expect(attributes(renderRecovery()[0])).toEqual(GROUP)
    cleanup()

    setPlatform('darwin')
    expect(attributes(renderPassword())).toEqual([...PASSWORD, 'data-secure-entry'].sort())
    expect(attributes(renderRecovery()[0])).toEqual([...GROUP, 'data-secure-entry'].sort())
  })
})
