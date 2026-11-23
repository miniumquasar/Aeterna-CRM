/**
 * About and help, owned by the release domain: this copy's version and
 * licence, how new versions arrive, the short guides, support (email, phone
 * and a form that writes the email for the PC's mail app), what's new, and
 * the notices for the fonts and other components the app ships with.
 */
import { useId, useState, type FormEvent } from 'react'
import { BookOpen, ChevronRight, Copy, Download, Info, Mail, Phone, ScrollText, Sparkles } from 'lucide-react'
import { PRODUCT, PRODUCT_NAME } from '@shared/product'
import { useLicenceStatus } from '@renderer/components/licence/useLicence'
import { headlineFor } from '@renderer/components/licence/words'
import { Checkbox, Field, GlassBadge, GlassButton, GlassCard, Loading, LoadProblem, PageHeader, Select, TextArea, toast } from '@renderer/components/ui'
import { useApiQuery } from '@renderer/lib/api'
import { useActor } from '@renderer/stores/session'
import { navigate } from '@renderer/stores/router'
import { GUIDES, WHATS_NEW } from './guides'
import { SUPPORT_TOPICS, copyDetails, platformName, supportEmail, type SupportTopic } from './support'
import interLicence from '@renderer/assets/fonts/Inter-OFL.txt?raw'
import sourceSerifLicence from '@renderer/assets/fonts/SourceSerif4-OFL.txt?raw'
import fontSources from '@renderer/assets/fonts/SOURCES.txt?raw'

const MAIL_LINK = `mailto:${PRODUCT.supportEmail}?subject=${encodeURIComponent(`${PRODUCT_NAME} support`)}`

export default function AboutScreen(): JSX.Element {
  const info = useApiQuery('system.info', undefined)
  const licence = useLicenceStatus()
  return (
    <>
      <PageHeader title="About and help" subtitle={`${PRODUCT.tagline}. Your data stays on this computer.`} icon={Info} />
      <div className="grid gap-5 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <div className="flex min-w-0 flex-col gap-5">
          <ThisCopy info={info} licence={licence.data ?? null} />
          <Guides />
          <WhatsNew />
          <Notices />
        </div>
        <div className="flex min-w-0 flex-col gap-5">
          <SupportCard info={info.data ?? null} licence={licence.data ?? null} />
          <NewVersions />
        </div>
      </div>
    </>
  )
}

// ── This copy ──────────────────────────────────────────────────────────────

function ThisCopy({ info, licence }: { info: ReturnType<typeof useApiQuery<'system.info'>>; licence: ReturnType<typeof useLicenceStatus>['data'] | null }): JSX.Element {
  const [copied, setCopied] = useState(false)
  const headline = licence ? headlineFor(licence) : null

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

  return (
    <GlassCard
      title={PRODUCT_NAME}
      subtitle={`Made by ${PRODUCT.vendor}`}
      eyebrow="This copy"
      actions={
        <GlassButton variant="secondary" size="sm" icon={Copy} onClick={() => void copy()} disabled={!info.data} data-testid="about-copy-details">
          {copied ? 'Copied' : 'Copy these details'}
        </GlassButton>
      }
      data-testid="about-this-copy"
    >
      {info.isPending ? (
        <Loading label="Reading this copy’s details" />
      ) : info.isError ? (
        <LoadProblem error={info.error} onRetry={() => void info.refetch()} />
      ) : (
        <div className="flex flex-col gap-5">
          <div className="flex flex-wrap items-end gap-x-6 gap-y-3">
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-fg-muted">Version</p>
              <p className="mt-1 font-display text-[40px] font-semibold leading-[1.1] tracking-[-0.02em] text-fg tabular-nums" data-testid="about-version">
                {info.data.version}
              </p>
            </div>
            {headline && licence && (
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-fg-muted">{headline.label}</p>
                  <GlassBadge tone={headline.badge.tone} dot size="sm">
                    {headline.badge.label}
                  </GlassBadge>
                </div>
                <p className="mt-1 text-lg font-semibold text-fg tabular-nums">{headline.date}</p>
                <p className="text-sm text-fg-muted" data-testid="about-licensed-to">
                  {licence.licensedTo ? `Licensed to ${licence.licensedTo}` : 'Not licensed yet: the free trial'}
                </p>
              </div>
            )}
          </div>
          <dl className="grid grid-cols-[9rem_minmax(0,1fr)] gap-y-2 text-sm">
            <dt className="text-fg-subtle">System</dt>
            <dd className="text-fg">
              {platformName(info.data.platform)} ({info.data.arch}){info.data.packaged ? '' : ' · run from source'}
            </dd>
            <dt className="text-fg-subtle">Built on</dt>
            <dd className="text-fg tabular-nums">
              Electron {info.data.electron} · Chromium {info.data.chrome} · Node {info.data.node}
            </dd>
            <dt className="text-fg-subtle">Data folder</dt>
            <dd className="break-all text-fg">{info.data.dataFolder || '—'}</dd>
          </dl>
          <div className="flex flex-wrap gap-2">
            <GlassButton variant="secondary" size="sm" onClick={() => navigate('licence')}>
              Open the licence
            </GlassButton>
          </div>
        </div>
      )}
    </GlassCard>
  )
}

// ── New versions ───────────────────────────────────────────────────────────

function NewVersions(): JSX.Element {
  return (
    <GlassCard title="New versions" subtitle="Manual updates, so nothing changes without you" eyebrow="Updates">
      <p className="text-sm leading-6 text-fg-muted">
        A new version comes as a full installer from the download page. Make a backup, close {PRODUCT_NAME}, then run the installer: it upgrades this copy in place and keeps the
        practice’s data, the licence and the settings. What’s new is listed on this screen afterwards.
      </p>
      <div className="mt-4">
        <a className="btn btn-secondary inline-flex h-8 items-center gap-1.5 rounded-[10px] px-3 text-[13px]" href={PRODUCT.downloadPage} data-testid="about-download-page">
          <Download size={14} aria-hidden />
          Open the download page
        </a>
      </div>
    </GlassCard>
  )
}

// ── Guides ─────────────────────────────────────────────────────────────────

function Guides(): JSX.Element {
  return (
    <GlassCard title="Guides" subtitle="The short version of each part. The full user and admin guides come with the installer." eyebrow="How it works" headingLevel={2}>
      <ul className="flex flex-col gap-2" data-testid="about-guides">
        {GUIDES.map((g) => (
          <li key={g.id}>
            <details className="hairline group rounded-xl border bg-surface-sunken/40 open:bg-surface-sunken/70" data-testid={`guide-${g.id}`}>
              <summary className="flex cursor-pointer list-none items-center gap-3 rounded-xl px-4 py-3 text-sm text-fg outline-none focus-visible:ring-2 focus-visible:ring-focus [&::-webkit-details-marker]:hidden">
                <ChevronRight aria-hidden size={14} className="shrink-0 text-fg-subtle transition-transform group-open:rotate-90" />
                <span className="font-medium">{g.title}</span>
                <span className="ml-auto hidden text-xs text-fg-subtle sm:inline">{g.where}</span>
              </summary>
              <div className="flex flex-col gap-3 px-4 pb-4 pl-11">
                <p className="text-xs text-fg-subtle sm:hidden">{g.where}</p>
                <ul className="list-disc space-y-1.5 pl-4 text-sm leading-6 text-fg-muted marker:text-fg-subtle">
                  {g.points.map((p) => (
                    <li key={p}>{p}</li>
                  ))}
                </ul>
                {g.open && (
                  <div>
                    <GlassButton variant="secondary" size="sm" icon={BookOpen} onClick={() => navigate(g.open!.route, g.open!.params)}>
                      {g.open.label}
                    </GlassButton>
                  </div>
                )}
              </div>
            </details>
          </li>
        ))}
      </ul>
    </GlassCard>
  )
}

// ── Support ────────────────────────────────────────────────────────────────

const TOPIC_OPTIONS = (Object.keys(SUPPORT_TOPICS) as SupportTopic[]).map((value) => ({ value, label: SUPPORT_TOPICS[value] }))

function SupportCard({ info, licence }: { info: ReturnType<typeof useApiQuery<'system.info'>>['data'] | null; licence: ReturnType<typeof useLicenceStatus>['data'] | null }): JSX.Element {
  const actor = useActor()
  const id = useId()
  const [topic, setTopic] = useState<SupportTopic>('problem')
  const [message, setMessage] = useState('')
  const [withDetails, setWithDetails] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [note, setNote] = useState<string | null>(null)

  // The number is shown as text with a Copy button: `tel:` links are not
  // allowed out of the app (OD-14 (b)).
  const copyPhone = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(PRODUCT.supportPhone)
      toast.success('The support number is on the clipboard.')
    } catch {
      toast.error('The number couldn’t be copied. Select it and copy it instead.')
    }
  }

  const write = async (event: FormEvent): Promise<void> => {
    event.preventDefault()
    if (!message.trim()) {
      setError('Say what happened, or what you’d like to know, first.')
      return
    }
    const email = supportEmail({ topic, message, from: { name: actor?.name, firm: licence?.licensedTo }, details: withDetails ? copyDetails(info, licence) : [] })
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

  return (
    <GlassCard title="Help and support" subtitle="We answer on working days" eyebrow="Support" headingLevel={2}>
      <ul className="flex flex-col gap-3 text-sm" data-testid="support-contacts">
        <li className="flex items-center gap-3">
          <Mail size={16} aria-hidden className="text-accent-text" />
          <a className="text-fg underline-offset-2 hover:underline" href={MAIL_LINK}>
            {PRODUCT.supportEmail}
          </a>
        </li>
        <li className="flex items-center gap-3">
          <Phone size={16} aria-hidden className="text-accent-text" />
          <span className="select-text text-fg tabular-nums" data-testid="support-phone">
            {PRODUCT.supportPhone}
          </span>
          <GlassButton variant="secondary" size="sm" icon={Copy} onClick={() => void copyPhone()} aria-label={`Copy the support number, ${PRODUCT.supportPhone}`} data-testid="support-copy-phone">
            Copy
          </GlassButton>
        </li>
      </ul>
      <form noValidate onSubmit={(e) => void write(e)} className="hairline mt-5 flex flex-col gap-4 border-t pt-5" aria-describedby={`${id}-about`} data-testid="support-form">
        <p id={`${id}-about`} className="text-sm leading-6 text-fg-muted">
          Or write it here: your mail app opens with the message ready to check and send. Leave out clients’ details — support doesn’t need them.
        </p>
        <Field label="What it’s about">
          <Select value={topic} onChange={setTopic} options={TOPIC_OPTIONS} data-testid="support-topic" />
        </Field>
        <Field label="What happened, or what you’d like to know" error={error}>
          <TextArea
            value={message}
            onChange={(e) => {
              setMessage(e.target.value)
              setError(null)
              setNote(null)
            }}
            rows={5}
            invalid={!!error}
            data-testid="support-message"
          />
        </Field>
        <Checkbox checked={withDetails} onChange={setWithDetails} label="Add this copy’s details" description="The version, the system and the licence. Never any client data." />
        {note && (
          <p role="status" className="rounded-xl bg-success-soft px-3 py-2 text-sm text-fg" data-testid="support-note">
            {note}
          </p>
        )}
        <div>
          <GlassButton type="submit" variant="primary" size="sm" icon={Mail} data-testid="support-write">
            Write the email
          </GlassButton>
        </div>
      </form>
    </GlassCard>
  )
}

// ── What's new ─────────────────────────────────────────────────────────────

function WhatsNew(): JSX.Element {
  return (
    <GlassCard title="What’s new" subtitle="What changed in each version, newest first" eyebrow="Releases" headingLevel={2}>
      <div className="flex flex-col gap-6" data-testid="whats-new">
        {WHATS_NEW.map((r, i) => (
          <section key={r.version} aria-labelledby={`new-${r.version}`}>
            <h3 id={`new-${r.version}`} className="flex flex-wrap items-center gap-2 text-sm font-semibold text-fg">
              <Sparkles size={14} aria-hidden className="text-accent-text" />
              <span>
                {r.version} — {r.title}
              </span>
              {i === 0 && (
                <GlassBadge tone="accent" size="sm">
                  This version
                </GlassBadge>
              )}
            </h3>
            <ul className="mt-2 list-disc space-y-1.5 pl-5 text-sm leading-6 text-fg-muted marker:text-fg-subtle">
              {r.items.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </GlassCard>
  )
}

// ── Notices ────────────────────────────────────────────────────────────────

const NOTICES = [
  { id: 'fonts', title: 'The fonts: where they come from', text: fontSources },
  { id: 'inter', title: 'Inter — SIL Open Font License 1.1', text: interLicence },
  { id: 'source-serif', title: 'Source Serif 4 — SIL Open Font License 1.1', text: sourceSerifLicence }
] as const

function Notices(): JSX.Element {
  return (
    <GlassCard title="Notices" subtitle="The open-source components this app ships with, and their licences" eyebrow="Legal" headingLevel={2}>
      <p className="text-sm leading-6 text-fg-muted">
        {PRODUCT_NAME} is built on Electron (Chromium and Node.js), React and other open-source components, each under its own licence; Chromium’s and Electron’s notices are in the
        installed app’s folder (LICENSE and LICENSES.chromium.html). The two typefaces it bundles are licensed as below. The app itself is licensed to your firm under its end-user
        licence agreement, which comes with the installer.
      </p>
      <ul className="mt-4 flex flex-col gap-2" data-testid="about-notices">
        {NOTICES.map((n) => (
          <li key={n.id}>
            <details className="hairline group rounded-xl border bg-surface-sunken/40 open:bg-surface-sunken/70">
              <summary className="flex cursor-pointer list-none items-center gap-3 rounded-xl px-4 py-3 text-sm text-fg outline-none focus-visible:ring-2 focus-visible:ring-focus [&::-webkit-details-marker]:hidden">
                <ScrollText aria-hidden size={14} className="shrink-0 text-fg-subtle" />
                <span className="font-medium">{n.title}</span>
              </summary>
              <pre className="hairline max-h-80 overflow-auto whitespace-pre-wrap break-words border-t px-4 py-3 font-mono text-[11px] leading-5 text-fg-muted" tabIndex={0} aria-label={n.title}>
                {n.text}
              </pre>
            </details>
          </li>
        ))}
      </ul>
    </GlassCard>
  )
}
