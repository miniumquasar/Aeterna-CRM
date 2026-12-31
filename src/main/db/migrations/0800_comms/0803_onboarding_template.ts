/**
 * Seeds the built-in template that reminds a new client of what the practice
 * still needs from them (block 11G; 08 §9). Its wording matches
 * ONBOARDING_REMINDER_TEMPLATE in @shared/domain/comms, which templates.reset
 * puts back, but is written out here rather than imported, so this migration
 * never changes once released (05_Schema.md §4.3 rule 7).
 * tests/main/intake/onboarding/template.test.ts pins what it seeds and holds
 * it to that wording.
 *
 * A database that already has a template with this key keeps it as it is.
 * Nothing else is changed.
 */
import type { Migration } from '../../migrate'

const TEMPLATE = {
  key: 'onboarding_reminder',
  name: 'Onboarding reminder',
  channel: 'both',
  subject: '{firm_name}: what we still need from you',
  body: `{greeting}

Thank you for choosing {firm_name}. Before we can start, we still need the following from you:

{onboarding_items}

Photos or scans are fine: just reply to this message with them. If something isn't clear, or you have sent it already, please let us know or call us on {firm_phone}.

Kind regards

{your_name}
{firm_name}
{firm_phone}`
} as const

export const migration0803OnboardingTemplate: Migration = {
  id: '0803_onboarding_template',
  up(db) {
    db.prepare(
      `INSERT INTO email_templates (key, name, channel, subject, body, built_in) VALUES (?, ?, ?, ?, ?, 1)
       ON CONFLICT(key) DO NOTHING`
    ).run(TEMPLATE.key, TEMPLATE.name, TEMPLATE.channel, TEMPLATE.subject, TEMPLATE.body)
  }
}
