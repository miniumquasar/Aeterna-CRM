/**
 * Seeds the built-in email template that sends a client the link to
 * authorise the practice with HMRC (07 §30.4; C8.9). Its wording matches
 * HMRC_AUTHORISATION_TEMPLATE in @shared/contracts/comms, which
 * templates.reset puts back, but is written out here rather than imported,
 * so this migration never changes once released (05_Schema.md §4.3 rule 7).
 * tests/main/schema.test.ts pins what it seeds and holds it to the
 * contract's wording.
 *
 * A database that already has a template with this key keeps it as it is.
 * Nothing else is changed.
 */
import type { Migration } from '../../migrate'

const TEMPLATE = {
  key: 'hmrc_authorisation_request',
  name: 'HMRC authorisation request',
  channel: 'email',
  subject: 'Please authorise {firm_name} with HMRC',
  body: `{greeting}

So that we can deal with HMRC on your behalf through our software, HMRC needs you to authorise us as your agent. Please open the link below and sign in with your HMRC (Government Gateway) user ID:

{hmrc_authorisation_link}

Once you have authorised us, we can see what HMRC holds for you for that tax, such as your obligations, returns and payments, and send your returns to HMRC for you. You can remove our authorisation at any time in your HMRC online account.

The link works until {hmrc_authorisation_expires_on}. If you have any questions, just reply to this email or call us on {firm_phone}.

Kind regards

{your_name}
{firm_name}
{firm_phone}`
} as const

export const migration0802HmrcAuthorisationTemplate: Migration = {
  id: '0802_hmrc_authorisation_template',
  up(db) {
    db.prepare(
      `INSERT INTO email_templates (key, name, channel, subject, body, built_in) VALUES (?, ?, ?, ?, ?, 1)
       ON CONFLICT(key) DO NOTHING`
    ).run(TEMPLATE.key, TEMPLATE.name, TEMPLATE.channel, TEMPLATE.subject, TEMPLATE.body)
  }
}
