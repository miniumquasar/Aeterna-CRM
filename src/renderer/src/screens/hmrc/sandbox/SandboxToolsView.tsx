/**
 * The HMRC sandbox tools, drawn (07 §26.5, §29.9, §29.10): the VAT scenario
 * picker, Create Test User with the dummy sign-in HMRC returns, and accepting
 * or rejecting an authorisation request as the client would. Development
 * builds only: in a packaged build useSandboxTools() is `hidden` and this
 * draws nothing. Visual only (CLAUDE.md, State Separation): everything it
 * shows and does comes from useSandboxTools().
 *
 * No container or mount point is named for it yet (07 lists none); it is
 * drawn where the HMRC section places it.
 */
import type { ReactNode } from 'react'
import { Check, FlaskConical, KeyRound, UserPlus, X } from 'lucide-react'
import type { HmrcInvitationAnswerInfo, HmrcTestUserInfo } from '@shared/contracts/hmrc'
import { Banner } from '@renderer/components/system/Banner'
import { WriteButton } from '@renderer/components/licence/WriteButton'
import { Checkbox, Field, GlassBadge, GlassCard, Loading, LoadProblem, Select, TextInput, type Tone } from '@renderer/components/ui'
import { HMRC_DEFAULT_TEST_USER_SERVICES, HMRC_TEST_USER_TYPE_LABELS, type SandboxInvitationState, type SandboxScenarioState, type SandboxTestUserState, type SandboxToolsState } from './useSandboxTools'

/** The picker's value for HMRC's default (no `Gov-Test-Scenario`). */
const DEFAULT_SCENARIO = 'DEFAULT'

const ANSWER_BADGE: Record<HmrcInvitationAnswerInfo['result'], { label: string; tone: Tone }> = {
  done: { label: 'Done', tone: 'success' },
  'not-found': { label: 'Not found', tone: 'warning' },
  conflict: { label: 'Already settled', tone: 'warning' },
  refused: { label: 'Refused', tone: 'danger' }
}

const IDENTIFIER_LABELS: Record<keyof HmrcTestUserInfo['identifiers'], string> = {
  arn: 'Agent reference number',
  vrn: 'VAT registration number',
  vatRegistrationDate: 'VAT registration date',
  nino: 'National Insurance number',
  mtdItId: 'MTD Income Tax ID',
  saUtr: 'Self Assessment UTR',
  ctUtr: 'Corporation Tax UTR',
  crn: 'Company registration number',
  empRef: 'Employer reference'
}

export function SandboxToolsView(props: SandboxToolsState): JSX.Element | null {
  if (props.state === 'hidden') return null
  return (
    <GlassCard title="Sandbox tools" subtitle="Development builds only, against HMRC’s sandbox. Nothing here touches real clients." eyebrow="HMRC" data-testid="hmrc-sandbox-tools">
      <Body {...props} />
    </GlassCard>
  )
}

function Body(props: Exclude<SandboxToolsState, { state: 'hidden' }>): JSX.Element {
  switch (props.state) {
    case 'loading':
      return <Loading label="Reading the sandbox tools…" />
    case 'error':
      return <LoadProblem size="sm" title="The sandbox tools couldn’t be read" error={props.error} onRetry={props.retry} retrying={props.retrying} />
    case 'not-partner':
      return <p className="text-[13px] text-fg-muted">A partner uses the sandbox tools.</p>
    case 'production':
      return <Banner tone="info" icon={FlaskConical} label="HMRC sandbox tools" title="On HMRC’s live service" body="The sandbox tools work only against HMRC’s sandbox. A partner can switch the environment in Settings → HMRC." />
    case 'ready':
      return (
        <div className="flex flex-col gap-6">
          <Scenario s={props.scenario} />
          <TestUser t={props.testUser} />
          <Invitation i={props.invitation} />
        </div>
      )
  }
}

function Section({ id, title, hint, children, first = false }: { id: string; title: string; hint: string; children: ReactNode; first?: boolean }): JSX.Element {
  return (
    <section aria-labelledby={id} className={first ? 'flex flex-col gap-3' : 'hairline flex flex-col gap-3 border-t pt-6'}>
      <div>
        <h4 id={id} className="font-display text-[15px] font-semibold text-fg">
          {title}
        </h4>
        <p className="mt-0.5 text-[13px] text-fg-muted">{hint}</p>
      </div>
      {children}
    </section>
  )
}

function ErrorLine({ text, testId }: { text: string | null; testId: string }): JSX.Element | null {
  if (!text) return null
  return (
    <p role="alert" className="text-[13px] text-danger" data-testid={testId}>
      {text}
    </p>
  )
}

function Scenario({ s }: { s: SandboxScenarioState }): JSX.Element {
  const options = [{ value: DEFAULT_SCENARIO, label: 'HMRC’s default (one period filed, the rest open)' }, ...s.options.map((o) => ({ value: o, label: o }))]
  return (
    <Section id="hmrc-sandbox-scenario-heading" title="VAT obligations scenario" hint="The Gov-Test-Scenario the next VAT obligations read sends. Held until AETERNA CRM restarts." first>
      <Field label="Scenario" className="w-full max-w-md">
        <Select
          value={s.value ?? DEFAULT_SCENARIO}
          onChange={(v) => s.set(v === DEFAULT_SCENARIO ? null : v)}
          options={options}
          disabled={s.loading || s.saving}
          data-testid="hmrc-sandbox-scenario"
        />
      </Field>
      <ErrorLine text={s.error} testId="hmrc-sandbox-scenario-error" />
    </Section>
  )
}

function TestUser({ t }: { t: SandboxTestUserState }): JSX.Element {
  return (
    <Section id="hmrc-sandbox-test-user-heading" title="Create a test user" hint="HMRC makes the user in its sandbox. Its sign-in is shown once here and never saved.">
      <div className="flex flex-wrap items-end gap-2">
        <Field label="Kind of user" className="w-48">
          <Select value={t.type} onChange={t.setType} options={t.types.map((v) => ({ value: v, label: HMRC_TEST_USER_TYPE_LABELS[v] }))} disabled={t.creating} data-testid="hmrc-sandbox-user-type" />
        </Field>
        <WriteButton variant="primary" size="sm" icon={UserPlus} onClick={t.create} loading={t.creating} disabled={t.creating} data-testid="hmrc-sandbox-create-user">
          Create test user
        </WriteButton>
      </div>
      {t.servicesLoading ? (
        <p className="text-[13px] text-fg-muted">Reading HMRC’s services…</p>
      ) : t.servicesError ? (
        <ErrorLine text={t.servicesError} testId="hmrc-sandbox-services-error" />
      ) : (
        <fieldset className="flex flex-col gap-2" data-testid="hmrc-sandbox-services">
          <legend className="mb-1 text-[13px] text-fg-muted">Services (none chosen: {HMRC_DEFAULT_TEST_USER_SERVICES[t.type]})</legend>
          {t.services.map((s) => (
            <Checkbox key={s.key} checked={t.chosen.includes(s.key)} onChange={() => t.toggleService(s.key)} label={s.name ?? s.key} description={s.key} disabled={t.creating} />
          ))}
        </fieldset>
      )}
      <ErrorLine text={t.error} testId="hmrc-sandbox-create-error" />
      {t.created && <CreatedUser u={t.created} />}
    </Section>
  )
}

function CreatedUser({ u }: { u: HmrcTestUserInfo }): JSX.Element {
  const ids = (Object.keys(IDENTIFIER_LABELS) as (keyof HmrcTestUserInfo['identifiers'])[]).filter((k) => u.identifiers[k] !== null)
  return (
    <div className="hairline flex flex-col gap-3 rounded-xl border p-4" data-testid="hmrc-sandbox-created-user">
      <p className="flex items-center gap-2 text-[13px] font-medium text-fg">
        <KeyRound size={14} aria-hidden className="text-fg-muted" />
        Test {HMRC_TEST_USER_TYPE_LABELS[u.type].toLowerCase()} {u.name ?? u.userFullName ?? ''}
      </p>
      <dl className="grid grid-cols-1 gap-x-6 gap-y-2 text-[13px] sm:grid-cols-2">
        <Item label="User ID" value={u.userId} />
        <Item label="Password" value={u.password} />
        {u.emailAddress && <Item label="Email" value={u.emailAddress} />}
        <Item label="Services" value={u.services.join(', ')} />
        {ids.map((k) => (
          <Item key={k} label={IDENTIFIER_LABELS[k]} value={u.identifiers[k] ?? ''} />
        ))}
      </dl>
    </div>
  )
}

function Item({ label, value }: { label: string; value: string }): JSX.Element {
  return (
    <div>
      <dt className="text-fg-muted">{label}</dt>
      <dd className="select-text font-mono text-fg">{value}</dd>
    </div>
  )
}

function Invitation({ i }: { i: SandboxInvitationState }): JSX.Element {
  const busy = i.answering !== null
  return (
    <Section id="hmrc-sandbox-invitation-heading" title="Answer an authorisation request" hint="Accept or reject a request as the client would, by HMRC’s id for it.">
      <div className="flex flex-wrap items-end gap-2">
        <Field label="Request id" hint="Letters and digits, such as CS5AK7O8FPC43." className="w-64">
          <TextInput value={i.id} onChange={(e) => i.setId(e.target.value)} autoComplete="off" spellCheck={false} disabled={busy} data-testid="hmrc-sandbox-invitation-id" />
        </Field>
        <WriteButton variant="primary" size="sm" icon={Check} onClick={() => i.send('accept')} loading={i.answering === 'accept'} disabled={busy || !i.valid} data-testid="hmrc-sandbox-accept">
          Accept
        </WriteButton>
        <WriteButton variant="secondary" size="sm" icon={X} onClick={() => i.send('reject')} loading={i.answering === 'reject'} disabled={busy || !i.valid} data-testid="hmrc-sandbox-reject">
          Reject
        </WriteButton>
      </div>
      <ErrorLine text={i.error} testId="hmrc-sandbox-invitation-error" />
      {i.answer && (
        <p className="flex flex-wrap items-center gap-2 text-[13px] text-fg" data-testid="hmrc-sandbox-invitation-answer">
          <GlassBadge tone={ANSWER_BADGE[i.answer.result].tone}>{ANSWER_BADGE[i.answer.result].label}</GlassBadge>
          <span>{i.answer.detail}</span>
        </p>
      )}
    </Section>
  )
}
