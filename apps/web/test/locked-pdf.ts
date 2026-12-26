import { createHash } from 'node:crypto'

const PAD = Buffer.from('28bf4e5e4e758a4164004e56fffa01082e2e00b6d0683e802f0ca9fe6453697a', 'hex')
const md5 = (...parts: Buffer[]): Buffer => createHash('md5').update(Buffer.concat(parts)).digest()

/** Node no longer offers RC4, which the oldest locked PDFs use. */
function rc4(key: Buffer, data: Buffer): Buffer {
  const s = Array.from({ length: 256 }, (_, i) => i)
  const swap = (a: number, b: number): void => { [s[a], s[b]] = [s[b]!, s[a]!] }
  for (let i = 0, j = 0; i < 256; i++) swap(i, j = (j + s[i]! + key[i % key.length]!) & 255)
  let i = 0
  let j = 0
  return data.map((byte) => {
    i = (i + 1) & 255
    j = (j + s[i]!) & 255
    swap(i, j)
    return byte ^ s[(s[i]! + s[j]!) & 255]!
  }) as Buffer
}

/** A one-page PDF that only opens with its password, like the payslips payroll systems send. */
export function lockedPdf(lines: string[], password: string): Buffer {
  const user = Buffer.concat([Buffer.from(password, 'latin1'), PAD]).subarray(0, 32)
  const id = md5(Buffer.from(lines.join('\n')))
  const allowed = Buffer.from([0xFC, 0xFF, 0xFF, 0xFF])
  const owner = rc4(md5(user).subarray(0, 5), user)
  const key = md5(user, owner, allowed, id).subarray(0, 5)
  const words = Buffer.from(`BT /F1 14 Tf 40 780 Td 20 TL ${lines.map(l => `(${l.replace(/[()\\]/g, '\\$&')}) Tj T*`).join(' ')} ET`, 'latin1')
  const stream = rc4(md5(key, Buffer.from([4, 0, 0, 0, 0])).subarray(0, 10), words)
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${stream.length} >>\nstream\n${stream.toString('latin1')}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    `<< /Filter /Standard /V 1 /R 2 /P -4 /O <${owner.toString('hex')}> /U <${rc4(key, PAD).toString('hex')}> >>`,
  ]
  let body = '%PDF-1.4\n'
  const at = objects.map((object, i) => {
    const start = body.length
    body += `${i + 1} 0 obj\n${object}\nendobj\n`
    return start
  })
  const table = at.map(n => `${String(n).padStart(10, '0')} 00000 n \n`).join('')
  const hex = id.toString('hex')
  return Buffer.from(`${body}xref\n0 ${at.length + 1}\n0000000000 65535 f \n${table}trailer\n<< /Size ${at.length + 1} /Root 1 0 R /Encrypt 6 0 R /ID [<${hex}> <${hex}>] >>\nstartxref\n${body.length}\n%%EOF\n`, 'latin1')
}
