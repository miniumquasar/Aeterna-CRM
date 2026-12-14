/**
 * About and help, drawn: this copy's version and licence, how new versions
 * arrive, the short guides, support (email, phone and a form that writes the
 * email for the PC's mail app), what's new, and the notices for the fonts and
 * other components the app ships with. Visual only (CLAUDE.md, State
 * Separation; 03_UI_Spec §7.1): everything it shows and does comes from
 * useAboutScreen(), beside the product's own words, the guides, What's new and
 * the notices, which are fixed text. Owned by the release domain.
 */
import { BookOpen, ChevronRight, Copy, Download, Info, Mail, Phone, ScrollText, Sparkles } from 'lucide-react'
import { PRODUCT, PRODUCT_NAME } from '@shared/product'
import { Checkbox, Field, GlassBadge, GlassButton, GlassCard, Loading, LoadProblem, PageHeader, Select, TextArea } from '@renderer/components/ui'
import { GUIDES, WHATS_NEW, type Guide } from './guides'
import type { AboutScreenState, SupportState, ThisCopyState } from './useAboutScreen'
import interLicence from '@renderer/assets/fonts/Inter-OFL.txt?raw'
import sourceSerifLicence from '@renderer/assets/fonts/SourceSerif4-OFL.txt?raw'
import fontSources from '@renderer/assets/fonts/SOURCES.txt?raw'

export type AboutScreenViewProps = AboutScreenState

const MAIL_LINK = `mailto:${PRODUCT.supportEmail}?subject=${encodeURIComponent(`${PRODUCT_NAME} support`)}`

export function AboutScreenView({ thisCopy, support, openGuide }: AboutScreenViewProps): JSX.Element {
  return (
    <>
      <PageHeader title="About and help" subtitle={`${PRODUCT.tagline}. Your data stays on this computer.`} icon={Info} />
      <div className="grid gap-5 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <div className="flex min-w-0 flex-col gap-5">
          <ThisCopy {...thisCopy} />
          <Guides openGuide={openGuide} />
          <WhatsNew />
          <Notices />
        </div>
        <div className="flex min-w-0 flex-col gap-5">
          <SupportCard {...support} />
          <NewVersions />
        </div>
      </div>
    </>
  )
}

// ── This copy ──────────────────────────────────────────────────────────────

function ThisCopy({ details, canCopy, copied, copy, openLicence }: ThisCopyState): JSX.Element {
  return (
    <GlassCard
      title={PRODUCT_NAME}
      subtitle={`Made by ${PRODUCT.vendor}`}
      eyebrow="This copy"
      actions={
        <GlassButton variant="secondary" size="sm" icon={Copy} onClick={copy} disabled={!canCopy} data-testid="about-copy-details">
          {copied ? 'Copied' : 'Copy these details'}
        </GlassButton>
      }
      data-testid="about-this-copy"
    >
      {details.state === 'loading' ? (
        <Loading label="Reading this copy’s details" />
      ) : details.state === 'error' ? (
        <LoadProblem error={details.error} onRetry={details.retry} />
      ) : (
        <div className="flex flex-col gap-5">
          <div className="flex flex-wrap items-end gap-x-6 gap-y-3">
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-fg-muted">Version</p>
              <p className="mt-1 font-display text-[40px] font-semibold leading-[1.1] tracking-[-0.02em] text-fg tabular-nums" data-testid="about-version">
                {details.version}
              </p>
            </div>
            {details.licence && (
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-fg-muted">{details.licence.headline.label}</p>
                  <GlassBadge tone={details.licence.headline.badge.tone} dot size="sm">
                    {details.licence.headline.badge.label}
                  </GlassBadge>
                </div>
                <p className="mt-1 text-lg font-semibold text-fg tabular-nums">{details.licence.headline.date}</p>
                <p className="text-sm text-fg-muted" data-testid="about-licensed-to">
                  {details.licence.licensedTo ? `Licensed to ${details.licence.licensedTo}` : 'Not licensed yet: the free trial'}
                </p>
              </div>
            )}
          </div>
          <dl className="grid grid-cols-[9rem_minmax(0,1fr)] gap-y-2 text-sm">
            <dt className="text-fg-subtle">System</dt>
            <dd className="text-fg">{details.system}</dd>
            <dt className="text-fg-subtle">Built on</dt>
            <dd className="text-fg tabular-nums">{details.builtOn}</dd>
            <dt className="text-fg-subtle">Data folder</dt>
            <dd className="break-all text-fg">{details.dataFolder}</dd>
          </dl>
          <div className="flex flex-wrap gap-2">
            <GlassButton variant="secondary" size="sm" onClick={openLicence}>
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

function Guides({ openGuide }: { openGuide: (guide: Guide) => void }): JSX.Element {
  return (
    <GlassCard title="Guides" subtitle="The short version of each part. The full user and admin guides come with the installer." eyebrow="How it works" headingLevel={2}>
      <ul className="flex flex-col gap-2" data-testid="about-guides">
        {GUIDES.map((g) => (
          <li key={g.id}>
            <details className="hairline group rounded-xl border bg-surface-sunken/40 open:bg-surface-sunken/70" data-testid={`guide-${g.id}`}>
              <summary className="flex cursor-pointer list-none items-center gap-3 rounded-xl px-4 py-3 text-sm text-fg [&::-webkit-details-marker]:hidden">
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
                    <GlassButton variant="secondary" size="sm" icon={BookOpen} onClick={() => openGuide(g)}>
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

function SupportCard({ formId, copyPhone, topic, topicOptions, setTopic, message, setMessage, withDetails, setWithDetails, error, note, write }: SupportState): JSX.Element {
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
          <GlassButton variant="secondary" size="sm" icon={Copy} onClick={copyPhone} aria-label={`Copy the support number, ${PRODUCT.supportPhone}`} data-testid="support-copy-phone">
            Copy
          </GlassButton>
        </li>
      </ul>
      <form
        noValidate
        onSubmit={(e) => {
          e.preventDefault()
          write()
        }}
        className="hairline mt-5 flex flex-col gap-4 border-t pt-5"
        aria-describedby={`${formId}-about`}
        data-testid="support-form"
      >
        <p id={`${formId}-about`} className="text-sm leading-6 text-fg-muted">
          Or write it here: your mail app opens with the message ready to check and send. Leave out clients’ details — support doesn’t need them.
        </p>
        <Field label="What it’s about">
          <Select value={topic} onChange={setTopic} options={topicOptions} data-testid="support-topic" />
        </Field>
        <Field label="What happened, or what you’d like to know" error={error}>
          <TextArea value={message} onChange={(e) => setMessage(e.target.value)} rows={5} invalid={!!error} data-testid="support-message" />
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
      <p className="text-sm leading-6 text-fg-muted" data-testid="about-notices-where">
        {PRODUCT_NAME} is built on Electron (Chromium and Node.js), React and other open-source components, each under its own licence. The full list, with each one’s licence, is
        in THIRD-PARTY-NOTICES.txt in the folder the app is installed in, beside Electron’s licence (LICENSE.electron.txt) and Chromium’s notices (LICENSES.chromium.html). The
        two typefaces it bundles are licensed as below. The app itself is licensed to your firm under its end-user licence agreement, which comes with the installer.
      </p>
      <ul className="mt-4 flex flex-col gap-2" data-testid="about-notices">
        {NOTICES.map((n) => (
          <li key={n.id}>
            <details className="hairline group rounded-xl border bg-surface-sunken/40 open:bg-surface-sunken/70">
              <summary className="flex cursor-pointer list-none items-center gap-3 rounded-xl px-4 py-3 text-sm text-fg [&::-webkit-details-marker]:hidden">
                <ScrollText aria-hidden size={14} className="shrink-0 text-fg-subtle" />
                <span className="font-medium">{n.title}</span>
              </summary>
              {/* Takes focus so the keyboard can scroll the notice, as axe's scrollable-region-focusable asks of a scrolling region. */}
              {/* eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex */}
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
