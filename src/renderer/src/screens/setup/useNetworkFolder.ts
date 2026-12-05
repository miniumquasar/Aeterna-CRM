/**
 * Question 2 of the first run, "Where will the practice's data live?"
 * (07 §56.1, §60.3), and the first-run question's *From the practice's
 * network folder* (way 2, 07 §56.3): every call behind them, for
 * DataPlaceChoice.tsx and FirstRunChoice.tsx, which draw what this returns,
 * and for the wizard (SetupWizard.tsx), which asks neither first-run question
 * once the data folder is a shared network folder. Owned by the auth domain;
 * the channels are the backup domain's (src/shared/contracts/system.ts). Read
 * only with the networkFolders switch on (`enabled`); with it off nothing is
 * called, and the wizard offers neither.
 *
 * The channels:
 *  - `data.location`: where the data folder is, and whether it is already a
 *    shared network folder (the place is then chosen);
 *  - `data.chooseNetworkFolder`: after the question "Make the practice's data
 *    in this folder? AETERNA CRM restarts.", the system's folder chooser, with
 *    `purpose: 'new'`. A folder that holds a practice asks "A practice's data
 *    is already in this folder. Open it instead?" and, on yes, calls again
 *    with the answer's token and `purpose: 'open'` (no chooser). A refusal
 *    keeps its words for **Choose another folder**. `restarting` keeps the
 *    buttons off until the app restarts, which the main process does soon
 *    after the answer (src/main/ipc/system.ts).
 *  - `opening.open`, for *Yes* → **From the practice's network folder**: the
 *    system's folder chooser, with `purpose: 'open'` and no question first
 *    (the folder chosen is the answer). A folder with no practice's data in
 *    it says so; that and a refusal keep their words for **Choose another
 *    folder**. Its state is its own, so question 2 never shows its words.
 *    At the next start the key is asked for from the recovery sheet if this
 *    PC doesn't hold it (P9.46), and then the sign-in screen opens.
 *
 *   const place = useNetworkFolder({ enabled: networkFolders && status.setupNeeded })
 *   <FirstRunChoice … networkFolder={place.opening} />
 *   <DataPlaceChoice {...place} onThisPc={…} />
 */
import { useState } from 'react'
import type { NetworkFolderChoice, NetworkFolderPurpose } from '@shared/contracts/system'
import { PRODUCT_NAME } from '@shared/product'
import { useConfirm } from '@renderer/stores/confirm'
import { errorMessage, useApiMutation, useApiQuery, type ApiCallError } from '@renderer/lib/api'

export interface NetworkFolderRestart {
  /** "AETERNA CRM restarts to make the practice's data in the folder." */
  message: string
  /** The folder, as the pointer names it (a mapped drive as the share's path). */
  root: string
}

export interface NetworkFolder {
  /** `data.location` is being read. */
  locating: boolean
  /** `data.location` couldn't be read. */
  locationProblem: { error: ApiCallError; retry: () => void; retrying: boolean } | null
  /** The data folder is already a shared network folder: the place is chosen, so neither question is asked. */
  onNetworkRoot: boolean
  /** This PC's own data folder, for the *On this PC* card; null until read, or on a network root. */
  thisPcFolder: string | null
  /** A call is running (or its questions are open): the buttons are off. */
  working: boolean
  /** The folder was refused, or the call failed: the sentence to show. */
  refusal: string | null
  /** The app is about to restart into the folder. */
  restarting: NetworkFolderRestart | null
  /** **Choose the folder…** (or **Choose another folder**): asks first, then calls. */
  choose: () => void
  /** The first-run question's **From the practice's network folder** (07 §56.3, way 2). */
  opening: NetworkFolderOpening
}

/** *Yes* → **From the practice's network folder**: open the practice whose data is already in the folder. */
export interface NetworkFolderOpening {
  /** The call is running: every button of the first-run question is off. */
  working: boolean
  /** The folder was refused, holds no practice's data, or the call failed: the sentence to show. */
  refusal: string | null
  /** The app is about to restart into the folder: "AETERNA CRM restarts to open the practice's data." */
  restarting: NetworkFolderRestart | null
  /** **From the practice's network folder** (or **Choose another folder**): the folder chooser, with `purpose: 'open'`. */
  open: () => void
}

const FOR_A_NEW_PRACTICE = 'That folder already holds other files. Choose an empty folder on the practice’s network share for a new practice.'
const NO_PRACTICE_THERE = 'The practice’s data is no longer in that folder. Check the network is connected, then choose the folder again.'
const NO_PRACTICE_IN_IT = 'There is no practice’s data in this folder. Choose the folder that holds it, or start a new practice.'
const RESTARTS_TO_OPEN = `${PRODUCT_NAME} restarts to open the practice’s data.`

const restartMessage = (purpose: NetworkFolderPurpose): string =>
  purpose === 'new' ? `${PRODUCT_NAME} restarts to make the practice’s data in the folder.` : `${PRODUCT_NAME} restarts to open the practice’s data in the folder.`

export function useNetworkFolder({ enabled }: { enabled: boolean }): NetworkFolder {
  const confirm = useConfirm()
  const location = useApiQuery('data.location', undefined, { enabled })
  const call = useApiMutation('data.chooseNetworkFolder')
  const [working, setWorking] = useState(false)
  const [refusal, setRefusal] = useState<string | null>(null)
  const [restarting, setRestarting] = useState<NetworkFolderRestart | null>(null)
  const [opening, setOpening] = useState(false)
  const [openRefusal, setOpenRefusal] = useState<string | null>(null)
  const [openRestarting, setOpenRestarting] = useState<NetworkFolderRestart | null>(null)

  /** What an answer means for the page; null (the chooser cancelled) leaves it as it was. */
  const settle = (answer: NetworkFolderChoice | null, purpose: NetworkFolderPurpose): void => {
    if (!answer) return
    if (answer.outcome === 'restarting') setRestarting({ message: restartMessage(purpose), root: answer.root })
    else if (answer.outcome === 'refused') setRefusal(answer.message)
    else setRefusal(purpose === 'new' ? FOR_A_NEW_PRACTICE : NO_PRACTICE_THERE)
  }

  const choose = async (): Promise<void> => {
    if (working || restarting || opening || openRestarting) return
    setWorking(true)
    try {
      const make = await confirm({
        title: 'Make the practice’s data in this folder?',
        body: `${PRODUCT_NAME} restarts. Next, choose an empty folder on the practice’s network share; the key stays on this PC.`,
        confirmLabel: 'Choose the folder…'
      })
      if (!make) return
      setRefusal(null)
      const answer = await call.mutateAsync({ purpose: 'new' })
      if (answer?.outcome === 'mismatch' && answer.holdsPractice) {
        const open = await confirm({
          title: 'A practice’s data is already in this folder. Open it instead?',
          body: `${answer.root}\n\n${PRODUCT_NAME} restarts to open it. If this PC doesn’t hold the practice’s key, you type it from the recovery sheet.`,
          confirmLabel: 'Open it'
        })
        if (!open) return
        settle(await call.mutateAsync({ purpose: 'open', token: answer.token }), 'open')
        return
      }
      settle(answer, 'new')
    } catch (err) {
      setRefusal(errorMessage(err))
    } finally {
      setWorking(false)
    }
  }

  /** *Yes* → **From the practice's network folder**: no question first; the folder chosen is the answer. */
  const open = async (): Promise<void> => {
    if (opening || openRestarting || working || restarting) return
    setOpening(true)
    try {
      setOpenRefusal(null)
      const answer = await call.mutateAsync({ purpose: 'open' })
      if (!answer) return
      if (answer.outcome === 'restarting') setOpenRestarting({ message: RESTARTS_TO_OPEN, root: answer.root })
      else if (answer.outcome === 'refused') setOpenRefusal(answer.message)
      else setOpenRefusal(NO_PRACTICE_IN_IT)
    } catch (err) {
      setOpenRefusal(errorMessage(err))
    } finally {
      setOpening(false)
    }
  }

  const located = enabled ? location.data : undefined
  return {
    locating: enabled && location.isPending,
    locationProblem: enabled && location.isError ? { error: location.error, retry: () => void location.refetch(), retrying: location.isFetching } : null,
    onNetworkRoot: located?.kind === 'network',
    thisPcFolder: located?.kind === 'local' ? located.root : null,
    working,
    refusal,
    restarting,
    choose: () => void choose(),
    opening: { working: opening, refusal: openRefusal, restarting: openRestarting, open: () => void open() }
  }
}
