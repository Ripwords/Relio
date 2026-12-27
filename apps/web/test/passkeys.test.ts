import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { Db } from '../db/client'
import { passkeys } from '../db/schema'
import { addPasskey, authenticationOptions, listPasskeys, registrationOptions, removePasskey, restorePasskey, usePasskey } from '../server/services/passkeys'
import { sessionStands, waysIn } from '../server/services/sign-in'
import { signSession, verifySession } from '../server/utils/session'
import { signInConfig } from '../server/utils/sign-in-config'
import type { PasskeysOn } from '../server/utils/sign-in-config'
import { authenticator } from './authenticator'
import { testDb } from './db'

const SITE = 'https://relio.example'
const config = signInConfig({ PUBLIC_URL: SITE })
const site = config.passkeys as PasskeysOn

let db: Db
beforeAll(async () => { db = await testDb() })
beforeEach(async () => { await db.delete(passkeys) })

async function added(name = 'Laptop') {
  const device = authenticator(SITE)
  const { options, ticket } = await registrationOptions(db, site)
  const passkey = await addPasskey(db, site, { name, response: device.create(options), ticket })
  return { device, passkey }
}
async function signIn(device: ReturnType<typeof authenticator>, o: Parameters<ReturnType<typeof authenticator>['get']>[1] = {}) {
  const { options, ticket } = await authenticationOptions(site)
  return usePasskey(db, site, { response: device.get(options, o), ticket })
}

describe('adding a passkey', () => {
  it('asks for one that signs in without a name, for this address', async () => {
    expect(site).toEqual({ state: 'on', rpId: 'relio.example', origin: SITE })
    const { options } = await registrationOptions(db, site)
    expect(options.rp).toEqual({ name: 'Relio', id: 'relio.example' })
    expect(options.authenticatorSelection).toMatchObject({ residentKey: 'required', userVerification: 'preferred' })
    expect(options.attestation).toBe('none')
  })
  it('keeps it under the name given, and lists it', async () => {
    const { passkey, device } = await added('  Aina’s laptop ')
    expect(passkey).toMatchObject({ name: 'Aina’s laptop', lastUsedOn: null })
    expect(passkey.addedOn).toMatch(/^\d{4}-\d\d-\d\d$/)
    expect(await listPasskeys(db)).toEqual([passkey])
    const [row] = await db.select().from(passkeys)
    expect(row).toMatchObject({ credentialId: device.id, counter: 0, transports: ['internal'] })
  })
  it('does not offer a device its own passkey again', async () => {
    const { device } = await added()
    const { options, ticket } = await registrationOptions(db, site)
    expect(options.excludeCredentials?.map(c => c.id)).toEqual([device.id])
    await expect(addPasskey(db, site, { name: 'Again', response: device.create(options), ticket })).rejects.toMatchObject({ statusCode: 422, statusMessage: 'This device already has a passkey here.' })
  })
  it('refuses another site, another address and a challenge used before', async () => {
    const device = authenticator(SITE)
    const wrong = async (o: Parameters<typeof device.create>[1]) => {
      const { options, ticket } = await registrationOptions(db, site)
      return addPasskey(db, site, { name: 'Laptop', response: device.create(options, o), ticket })
    }
    await expect(wrong({ origin: 'https://evil.example' })).rejects.toMatchObject({ statusCode: 422 })
    await expect(wrong({ origin: 'http://relio.example' })).rejects.toMatchObject({ statusCode: 422 })
    await expect(wrong({ rpId: 'evil.example' })).rejects.toMatchObject({ statusCode: 422 })

    const { options, ticket } = await registrationOptions(db, site)
    const other = await registrationOptions(db, site)
    await expect(addPasskey(db, site, { name: 'Laptop', response: device.create(other.options), ticket })).rejects.toMatchObject({ statusCode: 422 })
    // That used the ticket up, so the right answer is now too late.
    await expect(addPasskey(db, site, { name: 'Laptop', response: device.create(options), ticket })).rejects.toMatchObject({ statusCode: 422, statusMessage: 'That took too long. Try again.' })
    await expect(addPasskey(db, site, { name: 'Laptop', response: device.create(options), ticket: undefined })).rejects.toMatchObject({ statusCode: 422 })
    await expect(addPasskey(db, site, { name: 'Laptop', response: { nonsense: true }, ticket: other.ticket })).rejects.toMatchObject({ statusCode: 400 })
    expect(await listPasskeys(db)).toEqual([])
  })
  it('cannot be finished with a ticket for signing in', async () => {
    const device = authenticator(SITE)
    const { options } = await registrationOptions(db, site)
    const { ticket } = await authenticationOptions(site)
    await expect(addPasskey(db, site, { name: 'Laptop', response: device.create(options), ticket })).rejects.toMatchObject({ statusCode: 422 })
  })
})

describe('signing in with a passkey', () => {
  it('asks any passkey for this address to answer', async () => {
    const { options } = await authenticationOptions(site)
    expect(options).toMatchObject({ rpId: 'relio.example', userVerification: 'preferred' })
    expect(options.allowCredentials).toBeUndefined()
  })
  it('lets its owner in and notes the day', async () => {
    const { device, passkey } = await added()
    expect(await signIn(device, { counter: 1 })).toEqual({ ok: true, id: passkey.id })
    const [listed] = await listPasskeys(db)
    expect(listed?.lastUsedOn).toMatch(/^\d{4}-\d\d-\d\d$/)
    expect((await db.select().from(passkeys))[0]?.counter).toBe(1)
    // Most passkeys never count, and still work every time.
    const quiet = await added('Phone')
    expect(await signIn(quiet.device)).toMatchObject({ ok: true })
    expect(await signIn(quiet.device)).toMatchObject({ ok: true })
    // The fingerprint or PIN is asked for, not demanded.
    expect(await signIn(quiet.device, { verified: false })).toMatchObject({ ok: true })
  })
  it('refuses another site, another address and a passkey it has never seen', async () => {
    const { device } = await added()
    expect(await signIn(device, { origin: 'https://evil.example' })).toEqual({ ok: false, problem: 'failed' })
    expect(await signIn(device, { rpId: 'evil.example' })).toEqual({ ok: false, problem: 'failed' })
    expect(await signIn(authenticator(SITE))).toEqual({ ok: false, problem: 'unknown' })
    const { ticket } = await authenticationOptions(site)
    expect(await usePasskey(db, site, { response: { nonsense: true }, ticket })).toEqual({ ok: false, problem: 'failed' })
  })
  it('refuses an answer sent twice, and one for another challenge', async () => {
    const { device } = await added()
    const { options, ticket } = await authenticationOptions(site)
    const response = device.get(options)
    expect(await usePasskey(db, site, { response, ticket })).toMatchObject({ ok: true })
    expect(await usePasskey(db, site, { response, ticket })).toEqual({ ok: false, problem: 'expired' })
    expect(await usePasskey(db, site, { response, ticket: undefined })).toEqual({ ok: false, problem: 'expired' })
    const other = await authenticationOptions(site)
    expect(await usePasskey(db, site, { response, ticket: other.ticket })).toEqual({ ok: false, problem: 'failed' })
    const adding = await registrationOptions(db, site)
    expect(await usePasskey(db, site, { response: device.get(adding.options), ticket: adding.ticket })).toEqual({ ok: false, problem: 'expired' })
  })
  it('refuses a count that goes backwards, the sign of a copied passkey', async () => {
    const { device } = await added()
    expect(await signIn(device, { counter: 5 })).toMatchObject({ ok: true })
    expect(await signIn(device, { counter: 5 })).toEqual({ ok: false, problem: 'failed' })
    expect(await signIn(device, { counter: 3 })).toEqual({ ok: false, problem: 'failed' })
    expect(await signIn(device, { counter: 6 })).toMatchObject({ ok: true })
  })
})

describe('removing a passkey', () => {
  it('stops it signing in, ends its sessions, and can be undone', async () => {
    const laptop = await added('Laptop')
    const phone = await added('Phone')
    const session = (who: string) => {
      const s = verifySession(signSession({ user: 'owner', how: 'passkey', who }, 'k'), 'k')
      if (!s) throw new Error('no session')
      return s
    }
    expect(await waysIn(db, config)).toEqual({ google: null, passkeys: SITE })

    await removePasskey(db, laptop.passkey.id)
    expect((await listPasskeys(db)).map(p => p.name)).toEqual(['Phone'])
    expect(await signIn(laptop.device)).toEqual({ ok: false, problem: 'unknown' })
    expect(await sessionStands(db, config, session(laptop.passkey.id))).toBe(false)
    expect(await sessionStands(db, config, session(phone.passkey.id))).toBe(true)
    expect(await signIn(phone.device)).toMatchObject({ ok: true })

    await restorePasskey(db, laptop.passkey.id)
    expect((await listPasskeys(db)).map(p => p.name).sort()).toEqual(['Laptop', 'Phone'])
    expect(await signIn(laptop.device)).toMatchObject({ ok: true })
    expect(await sessionStands(db, config, session(laptop.passkey.id))).toBe(true)
  })
  it('says so when it is already gone, and forgets a removed one after a day', async () => {
    const { passkey, device } = await added()
    await removePasskey(db, passkey.id)
    await expect(removePasskey(db, passkey.id)).rejects.toMatchObject({ statusCode: 404 })
    await expect(restorePasskey(db, '00000000-0000-4000-8000-000000000000')).rejects.toMatchObject({ statusCode: 404 })
    // The same device can be added again while the old one waits to be forgotten.
    const { options, ticket } = await registrationOptions(db, site)
    expect(options.excludeCredentials).toEqual([])
    await addPasskey(db, site, { name: 'Laptop again', response: device.create(options), ticket })
    await expect(restorePasskey(db, passkey.id)).rejects.toMatchObject({ statusCode: 404 })

    const old = await added('Old')
    await removePasskey(db, old.passkey.id)
    await db.update(passkeys).set({ removedAt: new Date(Date.now() - 25 * 60 * 60 * 1000) })
    await listPasskeys(db)
    expect(await db.select().from(passkeys)).toEqual([])
  })
})
