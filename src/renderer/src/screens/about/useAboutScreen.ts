/**
 * About and help: state and actions for AboutScreenView.tsx, which draws what
 * this returns (03_UI_Spec §7.1, OD-2 strict). Owned by the release domain.
 *
 * What it holds:
 *  - `system.info`: this copy's version, the system it runs on, what it is
 *    built on and its data folder, read for This copy (reading, a problem
 *    with Try again, or the details);
 *  - the licence status, through the licence kit's useLicenceStatus(): the
 *    headline beside the version and whose licence it is, and the licence's
 *    line in the details copied and sent to support;
 *  - Copy these details: this copy's details on the clipboard (copyDetails()),
 *    with its toasts, and Copied for two seconds;
 *  - the support number's Copy, with its toasts (the number is shown as text:
 *    `tel:` links are not allowed out of the app, OD-14 (b));
 *  - the support form: the topic, the message, whether this copy's details
 *    go with it, the check before anything opens, the email supportEmail()
 *    writes (on the clipboard when it is too long for the mail app's link),
 *    and the note once the mail app should open;
 *  - the way to the Licence screen and to each guide's screen.
 *
 *   const a = useAboutScreen()
 *   <AboutScreenView {...a} />
 */
import { useId, useState } from 'react'
import { PRODUCT } from '@shared/product'
import { useLicenceStatus } from '@renderer/components/licence/useLicence'
import { headlineFor, type Headline } from '@renderer/components/licence/words'
import type { SelectOption } from '@renderer/components/ui'
import { toast } from '@renderer/stores/toast'
import { useApiQuery } from '@renderer/lib/api'
import { navigate } from '@renderer/stores/router'
import { useActor } from '@renderer/stores/session'
import type { Guide } from './guides'
import { SUPPORT_TOPICS, copyDetails, platformName, supportEmail, type SupportTopic } from './support'

/** What it's about: the support form's topics. */
export const TOPIC_OPTIONS: readonly SelectOption<SupportTopic>[] = (Object.keys(SUPPORT_TOPICS) as SupportTopic[]).map((value) => ({ value, label: SUPPORT_TOPICS[value] }))

/** This copy's details as shown, once `system.info` has come. */
export interface ThisCopyDetails {
  version: string
  /** The system and processor, with " · run from source" when this copy isn't installed. */
  system: string
  /** Electron, Chromium and Node, with their versions. */
  builtOn: string
  /** Where the practice's data is kept, or a dash when there is no folder. */
  dataFolder: string
  /** The licence beside the version, once its status has come. */
  licence: { headline: Headline; licensedTo: string | null } | null
}

export type ThisCopyDetailsState = { state: 'loading' } | { state: 'error'; error: unknown; retry: () => void } | ({ state: 'ready' } & ThisCopyDetails)

/** This copy: the card's details and its buttons. */
export interface ThisCopyState {
  details: ThisCopyDetailsState
  /** Whether Copy these details can be pressed: once `system.info` has come. */
  canCopy: boolean
  /** True for two seconds after the details are copied. */
  copied: boolean
  copy: () => void
  openLicence: () => void
}

/** Help and support: the number's Copy and the form that writes the email. */
export interface SupportState {
  /** The base of the form's ids (its description). */
  formId: string
  copyPhone: () => void
  topic: SupportTopic
  topicOptions: readonly SelectOption<SupportTopic>[]
  setTopic: (topic: SupportTopic) => void
  message: string
  /** A change clears the check's sentence and the note. */
  setMessage: (message: string) => void
  withDetails: boolean
  setWithDetails: (on: boolean) => void
  /** The check's sentence, or why the email couldn't be passed on. */
  error: string | null
  /** What to do next, once the mail app should have opened. */
  note: string | null
  /** Write the email; the view stops the form's own submit first. */
  write: () => void
}

export interface AboutScreenState {
  thisCopy: ThisCopyState
  support: SupportState
  /** Open the screen a guide's button names. */
  openGuide: (guide: Guide) => void
}

export function useAboutScreen(): AboutScreenState {
  const info = useApiQuery('system.info', undefined)
  const licenceStatus = useLicenceStatus()
  const licence = licenceStatus.data ?? null
  const actor = useActor()
  const formId = useId()

  const [copied, setCopied] = useState(false)
  const [topic, setTopic] = useState<SupportTopic>('problem')
  const [message, setMessage] = useState('')
  const [withDetails, setWithDetails] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [note, setNote] = useState<string | null>(null)

  const copy = async (): Promise<void> => {
    const lines = copyDetails(info.data, licence)
    if (!lines.length) return
    try {
      await navigator.clipboard.writeText(lines.join('\n'))
      setCopied(true)
      toast.success('The details are on the clipboard.')
      setTimeout(() => setCopied(false), 2000)
    } catch {
      toast.error('The details couldn’t be copied. Select them and copy them instead.')
    }
  }

  const copyPhone = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(PRODUCT.supportPhone)
      toast.success('The support number is on the clipboard.')
    } catch {
      toast.error('The number couldn’t be copied. Select it and copy it instead.')
    }
  }

  const write = async (): Promise<void> => {
    if (!message.trim()) {
      setError('Say what happened, or what you’d like to know, first.')
      return
    }
    const email = supportEmail({ topic, message, from: { name: actor?.name, firm: licence?.licensedTo }, details: withDetails ? copyDetails(info.data ?? null, licence) : [] })
    if (email.tooLong) {
      try {
        await navigator.clipboard.writeText(email.body)
      } catch {
        setError('The message is too long for the mail app and couldn’t be copied. Shorten it, or email it yourself.')
        return
      }
    }
    window.open(email.url)
    setNote(
      email.tooLong
        ? 'Your mail app should open now. The message was too long to pass across, so it is on the clipboard: paste it into the email, check it, then send.'
        : 'Your mail app should open now with the message ready. Check it, then send.'
    )
  }

  const details: ThisCopyDetailsState = info.isPending
    ? { state: 'loading' }
    : info.isError
      ? { state: 'error', error: info.error, retry: () => void info.refetch() }
      : {
          state: 'ready',
          version: info.data.version,
          system: `${platformName(info.data.platform)} (${info.data.arch})${info.data.packaged ? '' : ' · run from source'}`,
          builtOn: `Electron ${info.data.electron} · Chromium ${info.data.chrome} · Node ${info.data.node}`,
          dataFolder: info.data.dataFolder || '—',
          licence: licence ? { headline: headlineFor(licence), licensedTo: licence.licensedTo } : null
        }

  return {
    thisCopy: {
      details,
      canCopy: !!info.data,
      copied,
      copy: () => void copy(),
      openLicence: () => navigate('licence')
    },
    support: {
      formId,
      copyPhone: () => void copyPhone(),
      topic,
      topicOptions: TOPIC_OPTIONS,
      setTopic,
      message,
      setMessage: (value) => {
        setMessage(value)
        setError(null)
        setNote(null)
      },
      withDetails,
      setWithDetails,
      error,
      note,
      write: () => void write()
    },
    openGuide: (guide) => {
      if (guide.open) navigate(guide.open.route, guide.open.params)
    }
  }
}
