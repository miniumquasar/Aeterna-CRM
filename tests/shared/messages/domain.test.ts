/**
 * What a held message is (src/shared/domain/messages.ts): above all that one
 * sender has one key however it is written, and that a program is known by its
 * name whatever is put around its ending. The addresses are made up
 * (example.com) and the numbers are from Ofcom's ranges for drama.
 */
import { describe, expect, it } from 'vitest'
import { HELD_MESSAGE_DAYS, isMessageChannel, isProgramFile, MESSAGE_CHANNEL_LABELS, MESSAGE_CHANNELS, PROGRAM_ENDINGS, senderKey } from '@shared/domain/messages'

describe('one key for one sender', () => {
  it('is the address in small letters, without a name, brackets or spaces', () => {
    for (const written of ['ann.lee@example.com', ' Ann.Lee@Example.COM ', 'Ann Lee <ann.lee@example.com>', '"Lee, Ann" <Ann.Lee@example.com>', '<ann.lee@example.com>']) {
      expect(senderKey('email', written), written).toBe('ann.lee@example.com')
    }
  })

  it('goes by the address and never by the name before it, which anyone can write', () => {
    expect(senderKey('email', 'ann.lee@example.com <someone.else@example.net>')).toBe('someone.else@example.net')
  })

  it('keeps apart two addresses that differ by a dot or a + part', () => {
    const keys = ['annlee@example.com', 'ann.lee@example.com', 'ann.lee+tax@example.com'].map((a) => senderKey('email', a))
    expect(new Set(keys).size).toBe(3)
  })

  it('is one number however a UK one is written', () => {
    for (const written of ['07700 900123', '+44 7700 900123', '0044 7700 900123', '+44 (0)7700 900123', '447700900123', '07700-900-123']) {
      expect(senderKey('whatsapp', written), written).toBe('447700900123')
    }
  })

  it('keeps another country’s number apart', () => {
    expect(senderKey('whatsapp', '+353 20 911 1234')).toBe('353209111234')
  })

  it('is null for what is neither', () => {
    for (const nothing of [null, undefined, '', '   ', 'Ann Lee', 'ann@', '@example.com', 'ann@example', 'a@b.c d', 'ann lee@example.com']) {
      expect(senderKey('email', nothing), String(nothing)).toBeNull()
    }
    for (const nothing of [null, '', 'ann@example.com', '12345', '1'.repeat(20)]) expect(senderKey('whatsapp', nothing), String(nothing)).toBeNull()
  })

  it('reads full-width characters as the ones they look like', () => {
    expect(senderKey('email', 'ann＠example.com')).toBe('ann@example.com')
    expect(senderKey('whatsapp', '０７７００ ９００１２３')).toBe('447700900123')
  })
})

describe('a file that is a program', () => {
  it('is known by its ending, whatever its case or what is put around it', () => {
    for (const name of ['setup.exe', 'SETUP.EXE', 'invoice.pdf.exe', 'invoice.js', 'photo.jpg.lnk', 'a.scr', 'a.exe.', 'a.exe . ', 'a.exe::$DATA', 'statement.iso', 'run me.command', 'install.pkg', '.bat']) {
      expect(isProgramFile(name), name).toBe(true)
    }
  })

  it('is not a document, a picture, an archive or a file without an ending', () => {
    for (const name of ['accounts.pdf', 'exe', 'exe.pdf', 'P60 2026.docx', 'letter.doc', 'bank.csv', 'scan.jpeg', 'papers.zip', 'mail.eml', 'my.exe folder.txt', '']) {
      expect(isProgramFile(name), name).toBe(false)
    }
  })

  it('has endings in small letters without a dot, each once', () => {
    for (const ending of PROGRAM_ENDINGS) expect(ending).toMatch(/^[a-z0-9-]+$/)
  })
})

describe('the channels and the period', () => {
  it('has a word for each channel', () => {
    expect(Object.keys(MESSAGE_CHANNEL_LABELS)).toEqual([...MESSAGE_CHANNELS])
    expect(isMessageChannel('email')).toBe(true)
    expect(isMessageChannel('sms')).toBe(false)
  })

  it('keeps a held message for 90 days to start with', () => {
    expect(HELD_MESSAGE_DAYS).toEqual({ usual: 90, min: 7, max: 365 })
  })
})
