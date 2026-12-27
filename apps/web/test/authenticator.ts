import { createHash, createSign, generateKeyPairSync, randomBytes } from 'node:crypto'
import type { KeyObject } from 'node:crypto'
import { isoCBOR } from '@simplewebauthn/server/helpers'

const sha256 = (data: Buffer | string): Buffer => createHash('sha256').update(data).digest()
const b64 = (data: Uint8Array): string => Buffer.from(data).toString('base64url')

interface Asked { challenge: string, rp?: { id?: string }, rpId?: string }
interface Options { origin?: string, rpId?: string, counter?: number, verified?: boolean }

/** A passkey kept in memory, answering as a browser and its authenticator would. */
export function authenticator(origin: string) {
  const { privateKey, publicKey }: { privateKey: KeyObject, publicKey: KeyObject } = generateKeyPairSync('ec', { namedCurve: 'P-256' })
  const id = randomBytes(16)
  const jwk = publicKey.export({ format: 'jwk' })
  const cose = isoCBOR.encode(new Map<number, number | Uint8Array>([[1, 2], [3, -7], [-1, 1], [-2, Buffer.from(jwk.x ?? '', 'base64url')], [-3, Buffer.from(jwk.y ?? '', 'base64url')]]))
  const clientData = (type: string, challenge: string, from: string): Buffer => Buffer.from(JSON.stringify({ type, challenge, origin: from, crossOrigin: false }))
  const head = (rpId: string, flags: number, counter: number): Buffer => {
    const count = Buffer.alloc(4)
    count.writeUInt32BE(counter)
    return Buffer.concat([sha256(rpId), Buffer.from([flags]), count])
  }
  const flags = (verified: boolean, attested: boolean): number => 0x01 | (verified ? 0x04 : 0) | (attested ? 0x40 : 0)

  return {
    id: b64(id),
    create(asked: Asked, o: Options = {}) {
      const length = Buffer.alloc(2)
      length.writeUInt16BE(id.length)
      const authData = Buffer.concat([head(o.rpId ?? asked.rp?.id ?? '', flags(o.verified ?? true, true), o.counter ?? 0), Buffer.alloc(16), length, id, cose])
      const attestationObject = isoCBOR.encode(new Map<string, string | Uint8Array | Map<string, never>>([['fmt', 'none'], ['attStmt', new Map()], ['authData', authData]]))
      return {
        id: b64(id), rawId: b64(id), type: 'public-key', clientExtensionResults: {}, authenticatorAttachment: 'platform',
        response: { clientDataJSON: b64(clientData('webauthn.create', asked.challenge, o.origin ?? origin)), attestationObject: b64(attestationObject), transports: ['internal'] },
      }
    },
    get(asked: Asked, o: Options = {}) {
      const authData = head(o.rpId ?? asked.rpId ?? '', flags(o.verified ?? true, false), o.counter ?? 0)
      const client = clientData('webauthn.get', asked.challenge, o.origin ?? origin)
      const signature = createSign('sha256').update(Buffer.concat([authData, sha256(client)])).sign(privateKey)
      return {
        id: b64(id), rawId: b64(id), type: 'public-key', clientExtensionResults: {}, authenticatorAttachment: 'platform',
        response: { clientDataJSON: b64(client), authenticatorData: b64(authData), signature: b64(signature) },
      }
    },
  }
}
