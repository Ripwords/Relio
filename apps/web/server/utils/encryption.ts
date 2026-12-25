import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto'

const ALGORITHM = 'aes-256-gcm'
const SALT_LENGTH = 16
const IV_LENGTH = 12
const TAG_LENGTH = 16
const HEADER = SALT_LENGTH + IV_LENGTH + TAG_LENGTH

function deriveKey(secret: string, salt: Buffer): Buffer {
  return Buffer.from(hkdfSync('sha256', secret, salt, 'relio', 32))
}

/** AES-256-GCM with a fresh key per value. Layout: salt, IV, tag, ciphertext. */
export function encryptBytes(value: Uint8Array, secret: string): Buffer {
  const salt = randomBytes(SALT_LENGTH)
  const iv = randomBytes(IV_LENGTH)
  const cipher = createCipheriv(ALGORITHM, deriveKey(secret, salt), iv)
  const ciphertext = Buffer.concat([cipher.update(value), cipher.final()])
  return Buffer.concat([salt, iv, cipher.getAuthTag(), ciphertext])
}

/** Throws when the bytes were changed or the key is wrong. */
export function decryptBytes(payload: Buffer, secret: string): Buffer {
  if (payload.length < HEADER) throw new Error('Encrypted payload is truncated')
  const salt = payload.subarray(0, SALT_LENGTH)
  const iv = payload.subarray(SALT_LENGTH, SALT_LENGTH + IV_LENGTH)
  const decipher = createDecipheriv(ALGORITHM, deriveKey(secret, salt), iv)
  decipher.setAuthTag(payload.subarray(SALT_LENGTH + IV_LENGTH, HEADER))
  return Buffer.concat([decipher.update(payload.subarray(HEADER)), decipher.final()])
}

export function encryptText(value: string, secret: string): string {
  return encryptBytes(Buffer.from(value, 'utf8'), secret).toString('base64')
}

export function decryptText(payload: string, secret: string): string {
  return decryptBytes(Buffer.from(payload, 'base64'), secret).toString('utf8')
}
