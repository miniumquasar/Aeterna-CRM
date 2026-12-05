// @vitest-environment jsdom
/**
 * The toast when a Companies House check finishes (C2.7, 07 §16.3 item 2):
 * Settings → Companies House and Activity → Today say "The check finished"
 * with the status line's counts once the check's progress goes from running
 * to nothing, and say nothing when no check was seen running. The fake bridge
 * hands each listener the progress events; made-up data only, and never a
 * call to Companies House.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { act, cleanup, screen, waitFor } from '@testing-library/react'
import type { ChSettings, ChWatchStatus } from '@shared/contracts/integrations'
import type { AeternaBridge } from '@shared/ipc/bridge'
import CompaniesHouseSection from '@renderer/screens/settings/CompaniesHouseSection'
import TodayTab from '@renderer/screens/activity/TodayTab'
import { Toaster } from '@renderer/components/layout/Toaster'
import { installBridge, ok, renderWithApp } from '../clients/kit'

const FINISHED_TEXT = 'Checked 42 client companies; 3 changes found; 1 client status updated; 1 not found.'

function status(over: Partial<ChWatchStatus> = {}): ChWatchStatus {
  return {
    tone: 'attention',
    text: FINISHED_TEXT,
    apiKey: true,
    dailyCheck: true,
    running: null,
    lastRun: { finishedAt: '2026-11-02T06:10:00.000Z', checked: 42, changes: 3, problems: 0, clientsUpdated: 1, notFound: 1, stoppedBecause: null },
    companies: 42,
    notFound: 1,
    redFlags: 0,
    stream: { on: false, key: false, connected: 0, streams: [], problem: null },
    ...over
  }
}

const STOPPED = 'The app went read-only, so the check stopped.'

const SETTINGS: ChSettings = { apiKey: { set: true, hint: '…abcd' }, dailyCheck: true, streaming: { enabled: false, key: { set: false, hint: null }, streams: [] }, canChange: true }

type Progress = { done: number; total: number } | null

/** A bridge whose status follows `state`, and a way to send the check's progress event. */
function bridgeWithProgress(stoppedBecause: string | null = null): { state: { running: Progress }; send: (p: Progress) => void } {
  const state: { running: Progress } = { running: null }
  const lastRun = { ...status().lastRun!, stoppedBecause }
  const bridge = installBridge({
    'companiesHouse.settings': () => ok(SETTINGS),
    'companiesHouse.status': () => ok(status(state.running ? { running: state.running, lastRun, text: `Checking ${state.running.done} of ${state.running.total} companies…` } : { lastRun })),
    'companiesHouse.changes': () => ok([]),
    'licence.status': () => ok({ readOnly: false })
  })
  const listeners = new Map<string, Set<(payload: unknown) => void>>()
  bridge.on = ((event: string, listener: (payload: unknown) => void) => {
    const set = listeners.get(event) ?? new Set()
    set.add(listener)
    listeners.set(event, set)
    return () => set.delete(listener)
  }) as AeternaBridge['on']
  const send = (p: Progress): void => {
    state.running = p
    act(() => {
      for (const l of listeners.get('companiesHouse.checkProgressed') ?? []) l(p)
    })
  }
  return { state, send }
}

// Toasts outlive a render, so each test dismisses its own before the next starts.
afterEach(() => {
  act(() => {
    for (const b of screen.queryAllByRole('button', { name: 'Dismiss' })) b.click()
  })
  cleanup()
})

describe('the toast when the Companies House check finishes', () => {
  it('Settings → Companies House says the check finished, with the status line’s counts', async () => {
    const { send } = bridgeWithProgress()
    renderWithApp(
      <>
        <CompaniesHouseSection />
        <Toaster />
      </>
    )
    await screen.findByTestId('ch-status-text')
    send({ done: 0, total: 42 })
    send({ done: 40, total: 42 })
    await screen.findByText('Checking 40 of 42 companies…')
    expect(screen.queryByText('The check finished')).toBeNull()
    send(null)
    await screen.findByText('The check finished')
    expect(screen.getAllByText(FINISHED_TEXT).length).toBeGreaterThanOrEqual(2)
  })

  it('Settings → Companies House says nothing when no check was seen running', async () => {
    const { send } = bridgeWithProgress()
    renderWithApp(
      <>
        <CompaniesHouseSection />
        <Toaster />
      </>
    )
    await screen.findByTestId('ch-status-text')
    send(null)
    await waitFor(() => expect(screen.getByTestId('ch-status-text').textContent).toBe(FINISHED_TEXT))
    expect(screen.queryByText('The check finished')).toBeNull()
  })

  it('Activity → Today says the check finished, and nothing for a check never seen running', async () => {
    const { send } = bridgeWithProgress()
    renderWithApp(
      <>
        <TodayTab />
        <Toaster />
      </>
    )
    await screen.findByText(FINISHED_TEXT)
    send(null)
    await screen.findByText(FINISHED_TEXT)
    expect(screen.queryByText('The check finished')).toBeNull()
    send({ done: 10, total: 42 })
    await screen.findByText('Checking 10 of 42 companies…')
    send(null)
    await screen.findByText('The check finished')
  })

  it('Settings → Companies House warns, with why, when the check stopped', async () => {
    const { send } = bridgeWithProgress(STOPPED)
    renderWithApp(
      <>
        <CompaniesHouseSection />
        <Toaster />
      </>
    )
    await screen.findByTestId('ch-status-text')
    send({ done: 5, total: 42 })
    await screen.findByText('Checking 5 of 42 companies…')
    send(null)
    await screen.findByText('The check stopped')
    expect(screen.getByText(STOPPED)).toBeTruthy()
    expect(screen.queryByText('The check finished')).toBeNull()
  })

  it('Activity → Today warns, with why, when the check stopped', async () => {
    const { send } = bridgeWithProgress(STOPPED)
    renderWithApp(
      <>
        <TodayTab />
        <Toaster />
      </>
    )
    await screen.findByText(FINISHED_TEXT)
    send({ done: 5, total: 42 })
    await screen.findByText('Checking 5 of 42 companies…')
    send(null)
    await screen.findByText('The check stopped')
    expect(screen.getByText(STOPPED)).toBeTruthy()
    expect(screen.queryByText('The check finished')).toBeNull()
  })
})
