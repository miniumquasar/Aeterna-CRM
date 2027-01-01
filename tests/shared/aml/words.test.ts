import { readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  actionWords,
  amlStateFor,
  auditWho,
  entityWords,
  fieldWords,
  fingerprintOf,
  idExpiredOn,
  retentionEndsOn,
  reviewDateFor,
  reviewDueWords,
  wordsFromKey
} from '@shared/domain/aml'

describe('AML rules', () => {
  it('give the review date by risk level', () => {
    expect(reviewDateFor('2026-10-20', 'high')).toBe('2027-10-20')
    expect(reviewDateFor('2026-10-20', 'medium')).toBe('2028-10-20')
    expect(reviewDateFor('2026-10-20', 'low')).toBe('2029-10-20')
    expect(reviewDateFor('2024-02-29', 'high')).toBe('2025-02-28')
  })

  it('keep records five years after the relationship ends', () => {
    expect(retentionEndsOn('2026-01-10')).toBe('2031-01-10')
    expect(retentionEndsOn('2024-02-29')).toBe('2029-02-28')
  })

  it('give a standing from the latest check on the day', () => {
    const today = '2026-10-27'
    expect(amlStateFor(null, today)).toBe('none')
    expect(amlStateFor(null, today, true)).toBe('retained')
    expect(amlStateFor({ outcome: 'pending', reviewDueOn: '2029-01-01' }, today)).toBe('pending')
    expect(amlStateFor({ outcome: 'not_verified', reviewDueOn: '2029-01-01' }, today)).toBe('not_verified')
    expect(amlStateFor({ outcome: 'verified', reviewDueOn: '2026-10-26' }, today)).toBe('overdue')
    expect(amlStateFor({ outcome: 'verified', reviewDueOn: '2026-10-27' }, today)).toBe('due_soon')
    expect(amlStateFor({ outcome: 'conditions', reviewDueOn: '2026-11-26' }, today)).toBe('due_soon')
    expect(amlStateFor({ outcome: 'verified', reviewDueOn: '2026-11-27' }, today)).toBe('in_date')
  })

  it('say when the review falls due', () => {
    const today = '2026-10-27'
    expect(reviewDueWords('2026-10-27', today)).toBe('Due today')
    expect(reviewDueWords('2026-10-28', today)).toBe('Due tomorrow')
    expect(reviewDueWords('2026-11-10', today)).toBe('Due in 14 days')
    expect(reviewDueWords('2027-10-27', today)).toBe('Due in 12 months')
    expect(reviewDueWords('2026-10-26', today)).toBe('Overdue by 1 day')
    expect(reviewDueWords('2025-10-27', today)).toBe('Overdue by 365 days')
    expect(idExpiredOn('2026-10-26', today)).toBe(true)
    expect(idExpiredOn('2026-10-27', today)).toBe(false)
    expect(idExpiredOn(null, today)).toBe(false)
  })
})

describe('audit words', () => {
  it('turn stored names into words, keeping abbreviations', () => {
    expect(fieldWords('vat_number')).toBe('VAT number')
    expect(fieldWords('amount_pence')).toBe('amount')
    expect(fieldWords('nino_enc')).toBe('NI number')
    expect(fieldWords('id_number_enc')).toBe('ID document number')
    expect(fieldWords('reviewDueOn')).toBe('review date')
    expect(fieldWords('year_end_month')).toBe('year end month')
    expect(fieldWords('relationship_ended_on')).toBe('date the relationship ended')
    expect(fieldWords('some_new_thing')).toBe('some new thing')
    expect(fieldWords('ct_utr')).toBe('Corporation Tax UTR')
    expect(wordsFromKey('hmrc_submission', true)).toBe('HMRC submission')
    expect(entityWords('client_contact')).toBe('Client contact')
    expect(entityWords('aml_check')).toBe('AML check')
    expect(entityWords(null)).toBe('')
  })

  it('turn actions into words', () => {
    expect(actionWords('clients.update')).toBe('Clients · changed')
    expect(actionWords('deadlines.markFiled')).toBe('Deadlines · marked filed')
    expect(actionWords('aml.reveal')).toBe('AML · looked at')
    expect(actionWords('audit.exportCsv')).toBe('Audit log · exported as CSV')
    expect(actionWords('people.setRole')).toBe('People · role changed')
    expect(actionWords('something.doThing')).toBe('Something · do thing')
    expect(actionWords('restart')).toBe('Restart')
  })

  it('have words of their own for everything the files domain records', () => {
    // Read from the source, so that an action added later can't be left to its key.
    const root = resolve(__dirname, '../../..')
    const sources = [join(root, 'src/main/ipc/files.ts'), ...readdirSync(join(root, 'src/main/files')).map((name) => join(root, 'src/main/files', name))]
    const written = sources.flatMap((path) => [...readFileSync(path, 'utf8').matchAll(/action: ['`](files?[A-Za-z]*\.[^'`]+)['`]/g)].map((match) => match[1]))
    // One is put together where it is written: `files.folder.${how}`.
    const found = [...new Set(written)].flatMap((action) => (action === 'files.folder.${how}' ? ['files.folder.adopt', 'files.folder.follow', 'files.folder.find'] : [action]))
    expect(found.length).toBeGreaterThan(18)
    for (const action of found) {
      expect(action).toMatch(/^files\.[A-Za-z.]+$/)
      const words = actionWords(action)
      const verb = action.slice('files.'.length)
      expect(words, action).toMatch(/^Client files · [a-zPC ]+$/)
      expect(words, `${action} is read from its key`).not.toBe(`Client files · ${wordsFromKey(verb)}`)
    }
    expect(actionWords('files.location.startAgain')).toBe('Client files · started again in a new place')
    expect(actionWords('files.folder.follow')).toBe('Client files · folder renamed outside the app')
    expect(actionWords('files.add')).toBe('Client files · added')
    expect(actionWords('backup.restoreClientFolders')).toBe('Backups · client folders put back')
    expect(actionWords('documents.generate')).toBe('Documents · made by the app')
    expect(['client_file', 'file_folder', 'file_location', 'file_tag'].map(entityWords)).toEqual(['Client file', 'Client folder', 'Client folders’ place', 'Tag for client files'])
    expect(['pc', 'subFolder', 'sizeBytes', 'folderName'].map(fieldWords)).toEqual(['PC', 'folder', 'size in bytes', 'folder name'])
  })

  it('have words of their own for everything the intake and the messages domains record', () => {
    const root = resolve(__dirname, '../../..')
    const sources = ['src/main/intake', 'src/main/messages'].flatMap((dir) => readdirSync(join(root, dir), { recursive: true }).map(String).filter((name) => name.endsWith('.ts')).map((name) => join(root, dir, name)))
    const written = sources.flatMap((path) => [...readFileSync(path, 'utf8').matchAll(/action: '([^']+)'/g)].map((match) => match[1]))
    // The letters' actions are put together where they are written: `letters.${action}`.
    const found = [...new Set([...written, ...['write', 'change', 'remove', 'make', 'mark'].map((verb) => `letters.${verb}`)])]
    expect(found.length).toBeGreaterThan(5)
    for (const action of found) {
      const [area = '', verb = ''] = action.split('.')
      expect(['clientOnboarding', 'enquiries', 'groupMessages', 'intake', 'letters', 'mailboxes', 'messages'], action).toContain(area)
      // 'settings' reads the same from its key; every other has words of its own.
      if (verb !== 'settings') expect(actionWords(action).split(' · ')[1], `${action} is read from its key`).not.toBe(wordsFromKey(verb))
    }
    expect(['enquiries.create', 'enquiries.setStatus', 'enquiries.log', 'enquiries.removeEntry', 'intake.settings'].map(actionWords)).toEqual([
      'Enquiries · added', 'Enquiries · status changed', 'Enquiries · logged on', 'Enquiries · entry removed', 'Enquiries and messages · settings'
    ])
    expect(['messages.fileToClient', 'messages.deleteOverdue', 'messages.dismiss'].map(actionWords)).toEqual(['Review list · attached to a client', 'Review list · deleted when their time was up', 'Review list · dismissed'])
    expect(['mailboxes.save', 'groupMessages.start', 'groupMessages.setTakes'].map(actionWords)).toEqual(['Mailboxes · saved', 'Group reminders · started', 'Group reminders · changed for a client'])
    expect(['clientOnboarding.start', 'clientOnboarding.asked', 'clientOnboarding.saveSettings'].map(actionWords)).toEqual(['Onboarding · started', 'Onboarding · client asked', 'Onboarding · settings changed'])
    expect(['letters.make', 'letters.mark', 'letters.saveSettings'].map(actionWords)).toEqual(['Proposals and letters · made', 'Proposals and letters · marked', 'Proposals and letters · settings changed'])
    expect(['enquiry', 'message', 'message_sender'].map(entityWords)).toEqual(['Enquiry', 'Message', 'Message sender'])
    expect(['inFolder', 'notKept', 'messagesDeleted', 'keptFiles'].map(fieldWords)).toEqual(['in folder', 'not kept', 'messages deleted', 'kept files'])
  })

  it('say who, and give a fingerprint to write down', () => {
    expect(auditWho({ kind: 'user', name: 'Pat Partner' })).toBe('Pat Partner')
    expect(auditWho({ kind: 'user', name: '' })).toBe('Nobody signed in')
    expect(auditWho({ kind: 'system', name: 'Companies House check' })).toBe('Companies House check')
    expect(auditWho({ kind: 'system', name: null })).toBe('The app')
    expect(fingerprintOf('a1b2c3d4e5f6a7b8' + 'f'.repeat(48))).toBe('A1B2 C3D4 E5F6 A7B8')
  })
})
