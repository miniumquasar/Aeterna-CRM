/** An email's HTML as plain text (block 11D; src/main/messages/mail/html-text.ts). */
import { describe, expect, it } from 'vitest'
import { decodeEntities, htmlToText } from '@main/messages/mail/html-text'

describe('HTML as text', () => {
  it('keeps what a person reads, on the lines they read it', () => {
    expect(htmlToText('<html><head><title>No</title><style>p{color:red}</style></head><body><p>Dear all,</p><p>We are <b>six</b>\n   people.<br>What would it cost?</p><div>Ann</div><div>Lee</div></body></html>')).toBe(
      'Dear all,\n\nWe are six people.\nWhat would it cost?\n\nAnn\nLee'
    )
    expect(htmlToText('<ul><li>Accounts</li><li>Payroll</li></ul>After')).toBe('- Accounts\n- Payroll\n\nAfter')
    expect(htmlToText('<table><tr><td>Fee</td><td>&pound;500</td></tr><tr><td>VAT</td><td>£100</td></tr></table>')).toBe('Fee £500\nVAT £100')
    expect(htmlToText('One<br><br><br><br>Two')).toBe('One\n\nTwo')
    expect(htmlToText('No tags at all')).toBe('No tags at all')
    expect(htmlToText('')).toBe('')
  })

  it('keeps nothing that isn’t read: scripts, styles, comments, a tag’s own words', () => {
    expect(htmlToText('A<script>alert("<p>no</p>")</script>B<!-- <p>no</p> -->C<img alt="no" src="https://spy.example/x.png">D')).toBe('ABCD')
    expect(htmlToText('Yes<style>unclosed { }')).toBe('Yes')
    expect(htmlToText('<head><meta charset="utf-8"><body>The body</body>')).toBe('The body')
    expect(htmlToText('Yes<!-- unclosed')).toBe('Yes')
    expect(htmlToText('Yes<a href="unclosed')).toBe('Yes')
    expect(htmlToText('<style/>Text')).toBe('Text')
  })

  it('takes a lone < for what it is', () => {
    expect(htmlToText('5 < 6 and <3')).toBe('5 < 6 and <3')
  })

  it('knows the usual entities, numbers as well, and leaves the others as they are', () => {
    expect(decodeEntities('&amp;&lt;&gt;&quot;&nbsp;&#163;&#xA3;&Eacute;&eacute;&hellip;')).toBe('&<>" ££Éé…')
    expect(decodeEntities('&made; &amp &; &#;')).toBe('&made; &amp &; &#;')
    // A number that is no character, or one that isn't text, is nothing.
    expect(decodeEntities('a&#0;b&#x110000;c&#xD800;d&#133;e&#10;f')).toBe('abcde\nf')
    // What was written as text comes out as text, never as a tag.
    expect(htmlToText('&lt;script&gt;x&lt;/script&gt;')).toBe('<script>x</script>')
  })

  it('takes no longer for what is made to be slow', () => {
    const makes = [
      () => '<'.repeat(400_000),
      () => '<p>'.repeat(200_000),
      () => '<br> '.repeat(200_000),
      () => '<head><body>'.repeat(60_000),
      () => '<style>'.repeat(100_000),
      () => '<!--'.repeat(200_000),
      () => ' '.repeat(1_000_000) + 'x',
      () => `${'a \n'.repeat(300_000)}<p>`,
      () => '&'.repeat(600_000),
      () => '&#'.repeat(300_000)
    ]
    for (const make of makes) {
      const html = make()
      const start = performance.now()
      htmlToText(html)
      expect(performance.now() - start).toBeLessThan(1_500)
    }
  })
})
