import { X509Certificate } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { selfSignedCertificate } from './test-cert'

describe('the SMTP tests’ self-signed certificate', () => {
  it('always has a minimal, positive DER serial and parses', () => {
    for (let i = 0; i < 2_000; i++) {
      const { cert } = selfSignedCertificate()
      const x509 = new X509Certificate(cert)
      // Eight bytes, first byte 0x01-0x7f: no leading zero, no sign padding.
      expect(x509.serialNumber).toMatch(/^(0[1-9A-F]|[1-7][0-9A-F])[0-9A-F]{14}$/i)
      expect(x509.checkHost('localhost')).toBe('localhost')
      expect(x509.checkIP('127.0.0.1')).toBe('127.0.0.1')
    }
  }, 60_000)
})
