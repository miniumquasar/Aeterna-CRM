/**
 * The in-use page's hook (03_UI_Spec §7.1, OD-2): what the window's address
 * says, followed as the main process loads it again, and the three choices.
 *
 * The window declares no channel (src/main/startup/in-use-window.ts): the
 * address carries what the page shows, and a choice is a move to its route
 * (src/shared/in-use.ts), which the main process answers by loading the
 * address again (the lease as now read) or by closing the window. While a
 * choice is being answered the address is its route, so the page keeps
 * showing the lease the person chose from, with the buttons off.
 *
 * On a network folder (P6.3c) the main process also changes the address in
 * place while it watches the holder's lock: `checking`, which offers no Take
 * over, then `stale` or `fresh`. The page follows each change; a Take over
 * agreed to goes ahead only while the address still shows that same holder's
 * lock as one that may be taken over.
 */
import { useState, useSyncExternalStore } from 'react'
import { inUseChoiceHash, mayTakeOver, readInUseChoice, readInUseHash, type InUseChoice, type InUseView } from '@shared/in-use'
import { PRODUCT_NAME } from '@shared/product'
import { formatDateTime } from '../../lib/format'
import { useConfirm } from '../../stores/confirm'

const subscribe = (onChange: () => void): (() => void) => {
  window.addEventListener('hashchange', onChange)
  return () => window.removeEventListener('hashchange', onChange)
}
const currentHash = (): string => window.location.hash
const noHash = (): string => ''

export interface InUsePage {
  /** The lease as last read, or null when the address can't be read. */
  view: InUseView | null
  /** The choice the main process is answering, if any. */
  pending: InUseChoice | null
  /** Take over is offered: the lease is stale or can't be read (never fresh, nor still being checked). */
  canTakeOver: boolean
  tryAgain: () => void
  /** Asks first, naming the PC, the person and the last heartbeat. */
  takeOver: () => void
  quit: () => void
}

/** The question asked before a lease that isn't fresh is taken over. */
function takeOverQuestion(view: InUseView): { title: string; body: string; confirmLabel: string; tone: 'danger' } {
  const who = view.pc ? `${view.pc}${view.user ? ` (${view.user})` : ''}` : null
  const lastHeard = view.heartbeat ? `, last heard from at ${formatDateTime(view.heartbeat)}` : ''
  const body = who
    ? `The data folder was last open on ${who}${lastHeard}. One PC at a time can use it. Take it over only if ${PRODUCT_NAME} is closed on that PC.`
    : `The data folder’s lease file can’t be read, so the PC that last had it open isn’t known. One PC at a time can use it. Take it over only if ${PRODUCT_NAME} is closed on every other PC.`
  return { title: 'Take over the data folder?', body, confirmLabel: 'Take over', tone: 'danger' }
}

export function useInUse(): InUsePage {
  const hash = useSyncExternalStore(subscribe, currentHash, noHash)
  const confirm = useConfirm()
  // The lease the person chose from, kept while the address is a choice's route.
  const [chosenFrom, setChosenFrom] = useState<InUseView | null>(null)
  const pending = readInUseChoice(hash)
  const view = readInUseHash(hash) ?? (pending ? chosenFrom : null)

  const choose = (choice: InUseChoice, from: InUseView | null = view): void => {
    if (!from || pending) return
    setChosenFrom(from)
    window.location.hash = inUseChoiceHash(choice)
  }

  return {
    view,
    pending,
    canTakeOver: view !== null && mayTakeOver(view),
    tryAgain: () => choose('try-again'),
    takeOver: () => {
      if (!view || pending || !mayTakeOver(view)) return
      const asked = view
      void confirm(takeOverQuestion(asked)).then((yes) => {
        // The address may have changed in place while the question was open (back to fresh, say): read it again.
        const now = readInUseHash(window.location.hash)
        if (yes && now && mayTakeOver(now) && now.pc === asked.pc && now.since === asked.since) choose('take-over', now)
      })
    },
    quit: () => choose('quit')
  }
}
