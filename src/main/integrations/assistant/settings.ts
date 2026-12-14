/**
 * Settings → Assistant, as stored: the model chosen for this practice (the
 * settings table, group 'assistant'). Every PC runs the same model name;
 * each downloads it once.
 */
import { DEFAULT_MODEL, MODEL_NAME, type AssistantSettings } from '@shared/contracts/integrations'
import { roleAtLeast, type Actor } from '@shared/domain/roles'
import { recordChange } from '../../access/audit'
import type { Db } from '../../db/connection'
import { getSetting, setSetting } from '../../db/settings'
import { invalid } from '../../ipc/errors'

export const GROUP = 'assistant'
const MODEL_KEY = 'model'

/** The model chosen in Settings, or the default. */
export function chosenModel(db: Db): string {
  const v = getSetting<unknown>(db, GROUP, MODEL_KEY)
  return typeof v === 'string' && v.trim() && MODEL_NAME.test(v.trim()) ? v.trim() : DEFAULT_MODEL
}

export function cleanModelName(value: unknown): string {
  if (typeof value !== 'string' || !value.trim()) throw invalid('Enter a model name, such as “llama3.1:8b”.', 'model')
  const name = value.trim()
  if (!MODEL_NAME.test(name)) throw invalid('That isn’t a model name. Names look like “llama3.1:8b” or “mistral:7b”.', 'model')
  return name
}

export function readSettings(db: Db, actor: Actor | null, models: string[], running: boolean): AssistantSettings {
  return { model: chosenModel(db), defaultModel: DEFAULT_MODEL, models, running, canChange: !!actor && roleAtLeast(actor.role, 'manager') }
}

/** Saves the chosen model (managers and partners), recorded in the audit log. */
export function saveModel(db: Db, actor: Actor, input: unknown, now: Date): string {
  if (!roleAtLeast(actor.role, 'manager')) throw invalid('Only a manager or a partner can choose the assistant’s model.')
  const body = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>
  const model = cleanModelName(body.model)
  const before = chosenModel(db)
  if (before !== model) {
    db.transaction(() => {
      setSetting(db, GROUP, MODEL_KEY, model, actor.id)
      recordChange(db, actor, { action: 'assistant.settings', entity: 'settings', entityId: GROUP, summary: `Chose the assistant’s model: ${model}`, before: { model: before }, after: { model } }, now)
    })()
  }
  return model
}
