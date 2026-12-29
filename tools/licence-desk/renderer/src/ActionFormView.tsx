/**
 * One action of the Licence Desk as a page (docs/04_TRD.md §12.9): its
 * heading, what it does, a labelled box for each of its fields, the secret it
 * needs, one button that says what will happen, and the last result. A
 * presenter: everything comes in as props, and every change goes out through
 * a callback. It draws any action from contract.ts's data, so a new action
 * needs no new markup.
 */
import { MIN_PASSPHRASE, type Action, type Field, type RunRequest, type RunResult } from '../../contract'

/** What is typed into the action's fields, and the secrets while they are typed: the request's own shapes. */
type Values = RunRequest['values']
type Secrets = Required<Pick<RunRequest, 'passphrase' | 'passphraseAgain' | 'hmrcSecret' | 'hmrcSecretAgain'>>
type SecretName = keyof Secrets

export interface ActionFormProps {
  action: Action
  values: Values
  secrets: Secrets
  result: RunResult | null
  busy: boolean
  copied: 'message' | 'key' | null
  onValue(name: string, value: string | boolean): void
  onSecret(name: SecretName, value: string): void
  onSubmit(): void
  onCopy(what: 'message' | 'key'): void
}

interface SecretBox {
  name: SecretName
  label: string
  help?: string
}

/** The boxes for what must be typed and is never kept, by the action's need. */
function secretBoxes(action: Action): SecretBox[] {
  const passphrase: SecretBox = { name: 'passphrase', label: 'Passphrase', help: 'The signing key’s passphrase. It is used for this one action and not kept.' }
  if (action.secret === 'none') return []
  if (action.secret === 'passphrase') return [passphrase]
  if (action.secret === 'new-passphrase') {
    return [
      { name: 'passphrase', label: 'New passphrase', help: `${MIN_PASSPHRASE} or more characters. Keep it apart from the folder: without both, no key can be issued; with both, anyone can issue one.` },
      { name: 'passphraseAgain', label: 'The same passphrase again' }
    ]
  }
  return [
    passphrase,
    { name: 'hmrcSecret', label: 'Production client secret', help: 'From the HMRC Developer Hub. It is sealed into the block and not kept.' },
    { name: 'hmrcSecretAgain', label: 'The same secret again' }
  ]
}

function FieldBox({ action, field, value, onValue }: { action: Action; field: Field; value: string | boolean | undefined; onValue: ActionFormProps['onValue'] }): JSX.Element {
  const id = `${action.id}-${field.name}`
  const helpId = field.help ? `${id}-help` : undefined
  if (field.kind === 'tick') {
    return (
      <div className="field tick">
        <input id={id} type="checkbox" checked={value === true} onChange={(event) => onValue(field.name, event.target.checked)} />
        <label htmlFor={id}>{field.label}</label>
      </div>
    )
  }
  const text = typeof value === 'string' ? value : ''
  const shared = { id, value: text, 'aria-required': field.required, 'aria-describedby': helpId, spellCheck: false, autoComplete: 'off' }
  return (
    <div className="field">
      <label htmlFor={id}>
        {field.label}
        {field.required ? null : <span className="optional"> (optional)</span>}
      </label>
      {field.kind === 'key' ? (
        <textarea {...shared} className="mono" rows={6} onChange={(event) => onValue(field.name, event.target.value)} />
      ) : (
        <input {...shared} type={field.kind === 'date' ? 'date' : 'text'} onChange={(event) => onValue(field.name, event.target.value)} />
      )}
      {field.help ? (
        <p id={helpId} className="help">
          {field.help}
        </p>
      ) : null}
    </div>
  )
}

/** The result panel's id: App.tsx brings the panel into view when a new result arrives. */
export const RESULT_ID = 'action-result'

function ResultPanel({ result, copied, onCopy }: Pick<ActionFormProps, 'copied' | 'onCopy'> & { result: RunResult }): JSX.Element {
  if (!result.ok) {
    return (
      <div id={RESULT_ID} className="result refused" role="alert">
        <h2>Not done</h2>
        <p className="lines">{result.error}</p>
      </div>
    )
  }
  return (
    <div id={RESULT_ID} className="result done" role="status">
      <h2>Result</h2>
      <p className="lines">{result.summary}</p>
      {result.message ? (
        <div className="message">
          <h3>Message for the firm</h3>
          <p className="lines mono">{result.message}</p>
          <div className="actions">
            <button type="button" className="button" onClick={() => onCopy('message')}>
              Copy message
            </button>
            {result.key ? (
              <button type="button" className="button" onClick={() => onCopy('key')}>
                Copy key
              </button>
            ) : null}
            {copied ? <span className="copied">{copied === 'key' ? 'Key copied.' : 'Message copied.'}</span> : null}
          </div>
        </div>
      ) : null}
    </div>
  )
}

export function ActionFormView({ action, values, secrets, result, busy, copied, onValue, onSecret, onSubmit, onCopy }: ActionFormProps): JSX.Element {
  return (
    <section className="page" aria-labelledby="page-title">
      <h1 id="page-title">{action.title}</h1>
      <p className="lead">{action.intro}</p>
      <form
        className="form"
        noValidate
        onSubmit={(event) => {
          event.preventDefault()
          onSubmit()
        }}
      >
        {action.fields.map((field) => (
          <FieldBox key={field.name} action={action} field={field} value={values[field.name]} onValue={onValue} />
        ))}
        {secretBoxes(action).map((box) => {
          const id = `${action.id}-${box.name}`
          const helpId = box.help ? `${id}-help` : undefined
          return (
            <div className="field" key={box.name}>
              <label htmlFor={id}>{box.label}</label>
              <input id={id} type="password" value={secrets[box.name]} aria-required aria-describedby={helpId} autoComplete="off" onChange={(event) => onSecret(box.name, event.target.value)} />
              {box.help ? (
                <p id={helpId} className="help">
                  {box.help}
                </p>
              ) : null}
            </div>
          )
        })}
        <div className="actions">
          <button type="submit" className={action.id === 'withdraw' ? 'button danger' : 'button primary'} disabled={busy}>
            {busy ? 'Working…' : action.submit}
          </button>
        </div>
      </form>
      {result ? <ResultPanel result={result} copied={copied} onCopy={onCopy} /> : null}
    </section>
  )
}
