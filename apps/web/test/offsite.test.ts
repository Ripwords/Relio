import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Db } from '../db/client'
import { backupDestination } from '../db/schema'
import { notSetUp, OFFSITE_GUIDE, offsiteKept, offsiteLine, s3Problems, size, type OffsiteProblem, type OffsiteView } from '../shared/offsite'
import { createGoogleSignIn, dropboxAddress, exchangeDropboxCode, type Http, type HttpAnswer } from '../server/lib/offsite-sign-in'
import { backupState, offsiteRun } from '../server/services/backup-status'
import {
  connect, disconnect, dropboxSettings, googleSettings, offsiteProviders, offsiteView, requestTest, S3Input, s3Region, s3Settings,
} from '../server/services/offsite'
import { decryptText, encryptText } from '../server/utils/encryption'
import { emptyTables, testDb } from './db'

const KEY = 'k'.repeat(44)
const GOOGLE = { id: 'client-id.apps.example', secret: 'client-secret-value' }
const DROPBOX = { id: 'app-key-value', secret: 'app-secret-value' }
const TOKEN = { accessToken: 'access-token-value', refreshToken: 'refresh-token-value', expiresIn: 3600 }
const NOW = new Date('2026-12-27T03:00:00Z')

let db: Db
beforeAll(async () => { db = await testDb() })
beforeEach(() => emptyTables(db))

/** Answers in order, and remembers what was asked. */
function fakeHttp(...answers: (HttpAnswer | Error)[]) {
  const asked: { url: string, form: Record<string, string>, basic?: { user: string, pass: string } }[] = []
  const http: Http = async (url, form, basic) => {
    asked.push({ url, form, basic })
    const next = answers.shift()
    if (!next) throw new Error('nothing more was expected')
    if (next instanceof Error) throw next
    return next
  }
  return { http, asked }
}
const CODES = { status: 200, body: { device_code: 'device-code-value', user_code: 'ABCD-EFGH', verification_url: 'https://www.google.com/device', expires_in: 1800, interval: 5 } }
const GRANTED = { status: 200, body: { access_token: TOKEN.accessToken, refresh_token: TOKEN.refreshToken, expires_in: 3600, token_type: 'Bearer' } }
const waiting = (error: string, status = 403): HttpAnswer => ({ status, body: { error } })

describe('which providers this server can use', () => {
  it('needs both halves of a key, and gives the Dropbox address only then', () => {
    expect(offsiteProviders({})).toEqual({ google: null, dropbox: null })
    expect(offsiteProviders({ GOOGLE_BACKUP_CLIENT_ID: 'a' }).google).toBeNull()
    expect(offsiteProviders({ GOOGLE_BACKUP_CLIENT_ID: 'a', GOOGLE_BACKUP_CLIENT_SECRET: 'b', DROPBOX_APP_KEY: 'c', DROPBOX_APP_SECRET: 'd' }))
      .toEqual({ google: { id: 'a', secret: 'b' }, dropbox: { id: 'c', secret: 'd' } })
    expect(dropboxAddress('app key')).toBe('https://www.dropbox.com/oauth2/authorize?client_id=app+key&response_type=code&token_access_type=offline')
  })
})

describe('Google sign-in with a code', () => {
  it('shows the code and address, and waits no faster than Google asked', async () => {
    let now = NOW.getTime()
    const { http, asked } = fakeHttp(CODES, waiting('authorization_pending', 428), GRANTED)
    const signIn = createGoogleSignIn(http, () => now)
    expect(await signIn.start(GOOGLE)).toEqual({ userCode: 'ABCD-EFGH', address: 'https://www.google.com/device', expiresAt: '2026-12-27T03:30:00.000Z', interval: 5 })
    expect(asked[0]).toMatchObject({ url: 'https://oauth2.googleapis.com/device/code', form: { client_id: GOOGLE.id, scope: 'https://www.googleapis.com/auth/drive.file' } })

    expect(await signIn.poll()).toEqual({ state: 'pending', interval: 5 })
    expect(asked).toHaveLength(1)
    now += 5000
    expect(await signIn.poll()).toEqual({ state: 'pending', interval: 5 })
    expect(asked[1]).toMatchObject({
      url: 'https://oauth2.googleapis.com/token',
      form: { client_id: GOOGLE.id, client_secret: GOOGLE.secret, device_code: 'device-code-value', grant_type: 'urn:ietf:params:oauth:grant-type:device_code' },
    })
    now += 5000
    expect(await signIn.poll()).toEqual({ state: 'approved', client: GOOGLE, token: TOKEN })
    expect(await signIn.poll()).toEqual({ state: 'none' })
  })

  it('slows down when told to', async () => {
    let now = NOW.getTime()
    const { http, asked } = fakeHttp(CODES, waiting('slow_down'), GRANTED)
    const signIn = createGoogleSignIn(http, () => now)
    await signIn.start(GOOGLE)
    now += 5000
    expect(await signIn.poll()).toEqual({ state: 'pending', interval: 10 })
    now += 5000
    expect(await signIn.poll()).toEqual({ state: 'pending', interval: 10 })
    expect(asked).toHaveLength(2)
    now += 5000
    expect((await signIn.poll()).state).toBe('approved')
  })

  it('stops when the person says no, and when the code runs out', async () => {
    let now = NOW.getTime()
    const denied = createGoogleSignIn(fakeHttp(CODES, waiting('access_denied')).http, () => now)
    await denied.start(GOOGLE)
    now += 5000
    expect(await denied.poll()).toEqual({ state: 'denied' })
    expect(await denied.poll()).toEqual({ state: 'none' })

    const expired = createGoogleSignIn(fakeHttp(CODES, waiting('expired_token', 400)).http, () => now)
    await expired.start(GOOGLE)
    now += 5000
    expect(await expired.poll()).toEqual({ state: 'expired' })

    const late = fakeHttp(CODES)
    const forgotten = createGoogleSignIn(late.http, () => now)
    await forgotten.start(GOOGLE)
    now += 1801_000
    expect(await forgotten.poll()).toEqual({ state: 'expired' })
    expect(late.asked).toHaveLength(1)
  })

  it('says so when the client ID is wrong or Google cannot be reached, without repeating a secret', async () => {
    const wrong = createGoogleSignIn(fakeHttp({ status: 401, body: { error: 'invalid_client' } }).http, () => NOW.getTime())
    await expect(wrong.start(GOOGLE)).rejects.toMatchObject({ statusCode: 422, statusMessage: expect.stringContaining('GOOGLE_BACKUP_CLIENT_ID') })
    const down = createGoogleSignIn(fakeHttp(new Error(`connect failed for ${GOOGLE.secret}`)).http, () => NOW.getTime())
    const error: unknown = await down.start(GOOGLE).catch((e: unknown) => e)
    expect(error).toMatchObject({ statusCode: 422, statusMessage: 'Google could not be reached. Try again.' })
    expect(JSON.stringify(error)).not.toContain(GOOGLE.secret)
  })
})

describe('Dropbox sign-in with a pasted code', () => {
  it('exchanges the code for a lasting sign-in', async () => {
    const { http, asked } = fakeHttp(GRANTED)
    expect(await exchangeDropboxCode(http, DROPBOX, ' pasted-code \n')).toEqual(TOKEN)
    expect(asked[0]).toEqual({ url: 'https://api.dropboxapi.com/oauth2/token', form: { code: 'pasted-code', grant_type: 'authorization_code' }, basic: { user: DROPBOX.id, pass: DROPBOX.secret } })
  })

  it('refuses a code Dropbox turns away, a wrong app key, and an answer with no lasting sign-in', async () => {
    await expect(exchangeDropboxCode(fakeHttp({ status: 400, body: { error: 'invalid_grant', error_description: 'code has expired' } }).http, DROPBOX, 'old'))
      .rejects.toMatchObject({ statusMessage: 'Dropbox did not accept that code. Open Dropbox again for a new one.' })
    await expect(exchangeDropboxCode(fakeHttp({ status: 401, body: { error: 'invalid_client' } }).http, DROPBOX, 'code'))
      .rejects.toMatchObject({ statusMessage: expect.stringContaining('DROPBOX_APP_KEY') })
    await expect(exchangeDropboxCode(fakeHttp({ status: 200, body: { access_token: 'short-lived' } }).http, DROPBOX, 'code')).rejects.toMatchObject({ statusCode: 422 })
    await expect(exchangeDropboxCode(fakeHttp(new Error('offline')).http, DROPBOX, 'code')).rejects.toMatchObject({ statusMessage: 'Dropbox could not be reached. Try again.' })
  })
})

describe('other storage', () => {
  const good = { endpoint: 'https://s3.us-west-004.backblazeb2.com/', bucket: 'my-relio-copy', keyId: '004abcdef', secretKey: 'K004secretsecret' }

  it('accepts an address, a bucket and two keys, and nothing that could add a line of its own', () => {
    expect(S3Input.parse(good)).toEqual({ ...good, endpoint: 'https://s3.us-west-004.backblazeb2.com', region: null })
    expect(S3Input.parse({ ...good, endpoint: ' http://192.168.1.20:9000 ', region: 'eu-central-1' })).toMatchObject({ endpoint: 'http://192.168.1.20:9000', region: 'eu-central-1' })
    for (const wrong of [
      { endpoint: 's3.example.com' }, { endpoint: 'ftp://s3.example.com' }, { endpoint: 'https://user:pass@s3.example.com' }, { endpoint: 'https://s3.example.com/bucket' },
      { endpoint: 'https://s3.example.com?x=1' }, { bucket: 'My Bucket' }, { bucket: 'ab' }, { bucket: 'a/b' }, { keyId: '' }, { keyId: 'has space' },
      { secretKey: 'two\nlines' }, { secretKey: '' }, { region: 'us east' },
    ]) expect(S3Input.safeParse({ ...good, ...wrong }).success, JSON.stringify(wrong)).toBe(false)
  })

  it('tells the person which field is wrong and what it should look like', () => {
    const typed = { ...good, region: '' }
    expect(s3Problems(typed)).toEqual({})
    expect(s3Problems({ ...typed, endpoint: 's3.us-west-004.backblazeb2.com/relio' })).toEqual({ endpoint: 'Type the whole address, such as https://s3.example.com, with nothing after it.' })
    expect(s3Problems({ ...typed, bucket: 'My Bucket!' })).toEqual({ bucket: 'Use the bucket\'s name: lowercase letters, digits, dots and hyphens.' })
    expect(s3Problems({ ...typed, keyId: 'has a space' })).toEqual({ keyId: 'Paste the key ID with no spaces in it.' })
    expect(s3Problems({ ...typed, secretKey: 'two words' })).toEqual({ secretKey: 'Paste the secret key with no spaces in it.' })
    expect(s3Problems({ ...typed, region: 'US West' })).toEqual({ region: 'A region looks like eu-central-1. Leave it empty if you are not sure.' })
    expect(Object.keys(s3Problems({ endpoint: '', bucket: '', keyId: '', secretKey: '', region: '' }))).toEqual(['endpoint', 'bucket', 'keyId', 'secretKey'])
  })

  it('agrees with what the server accepts, and forgives spaces around a pasted key', () => {
    for (const change of [
      {}, { endpoint: ' http://192.168.1.20:9000 ' }, { region: 'eu-central-1' }, { keyId: ' 004abcdef ' }, { secretKey: 'K004secretsecret ' }, { bucket: ' my-relio-copy ' },
      { endpoint: 's3.example.com' }, { endpoint: 'ftp://s3.example.com' }, { endpoint: 'https://user:pass@s3.example.com' }, { endpoint: 'https://s3.example.com/bucket' },
      { endpoint: 'https://s3.example.com?x=1' }, { bucket: 'My Bucket' }, { bucket: 'ab' }, { bucket: 'a/b' }, { keyId: '' }, { keyId: 'has space' }, { secretKey: '' }, { region: 'us east' },
    ]) {
      const typed = { ...good, region: '', ...change }
      const accepted = S3Input.safeParse({ ...typed, region: typed.region.trim() || null }).success
      expect(Object.keys(s3Problems(typed)).length === 0, JSON.stringify(change)).toBe(accepted)
    }
    expect(S3Input.parse({ ...good, keyId: ' 004abcdef ', secretKey: 'K004secretsecret\n' })).toMatchObject({ keyId: '004abcdef', secretKey: 'K004secretsecret' })
  })

  it('works out the region from the address', () => {
    expect(s3Region('https://s3.us-west-004.backblazeb2.com')).toBe('us-west-004')
    expect(s3Region('https://0123456789abcdef.r2.cloudflarestorage.com')).toBe('auto')
    expect(s3Region('https://0123456789abcdef.eu.r2.cloudflarestorage.com')).toBe('auto')
    expect(s3Region('https://s3.eu-central-1.amazonaws.com')).toBe('eu-central-1')
    expect(s3Region('https://s3.amazonaws.com')).toBe('us-east-1')
    expect(s3Region('http://192.168.1.20:9000')).toBe('us-east-1')
  })

  it('writes settings limited to the one bucket', () => {
    expect(s3Settings(S3Input.parse(good))).toBe([
      '[offsite]', 'type = s3', 'provider = Other', 'endpoint = https://s3.us-west-004.backblazeb2.com', 'region = us-west-004',
      'access_key_id = 004abcdef', 'secret_access_key = K004secretsecret', 'no_check_bucket = true', '',
      '[relio]', 'type = alias', 'remote = offsite:my-relio-copy/relio', '',
    ].join('\n'))
    expect(s3Settings(S3Input.parse({ ...good, endpoint: 'https://abc.r2.cloudflarestorage.com' }))).toContain('provider = Cloudflare\nendpoint = https://abc.r2.cloudflarestorage.com\nregion = auto')
    expect(s3Settings(S3Input.parse({ ...good, region: 'ap-southeast-1' }))).toContain('region = ap-southeast-1')
  })
})

describe('settings for the backup service', () => {
  it('limit Google to files Relio made and keep both sign-ins lasting', () => {
    const google = googleSettings(GOOGLE, TOKEN, NOW)
    expect(google).toContain('type = drive\nclient_id = client-id.apps.example\nclient_secret = client-secret-value\nscope = drive.file\n')
    expect(google).toContain('token = {"access_token":"access-token-value","token_type":"Bearer","refresh_token":"refresh-token-value","expiry":"2026-12-27T04:00:00.000Z"}')
    expect(google).toContain('remote = offsite:Relio backup\n')
    // What Relio prunes is deleted for good. In Google's trash it would count against the storage for 30 days more.
    expect(google.split('\n')).toContain('use_trash = false')
    expect(dropboxSettings(DROPBOX, TOKEN, NOW)).not.toContain('use_trash')
    const dropbox = dropboxSettings(DROPBOX, TOKEN, NOW)
    expect(dropbox).toContain('type = dropbox\nclient_id = app-key-value\nclient_secret = app-secret-value\n')
    expect(dropbox).toContain('remote = offsite:backup\n')
    expect(google).toContain(googleSettings(GOOGLE, { ...TOKEN, refreshToken: 'a\n[other]' }, NOW).split('\n')[5]!.slice(0, 20))
    expect(googleSettings(GOOGLE, { ...TOKEN, refreshToken: 'a\n[other]' }, NOW).split('\n')).toHaveLength(google.split('\n').length)
    expect(() => googleSettings({ ...GOOGLE, secret: 'a\n[other]' }, TOKEN, NOW)).toThrow()
  })
})

describe('the destination', () => {
  const settings = googleSettings(GOOGLE, TOKEN, NOW)
  const row = async () => (await db.select().from(backupDestination))[0]

  it('is stored encrypted and asks for a test file at once', async () => {
    await connect(db, KEY, { provider: 'google', detail: null, settings }, NOW)
    const stored = await row()
    expect(stored).toMatchObject({ provider: 'google', connectedAt: NOW, testRequestedAt: NOW, testedAt: null, testProblem: null, testReason: null })
    expect(stored!.encryptedSettings).not.toContain('refresh-token-value')
    expect(decryptText(stored!.encryptedSettings, KEY)).toBe(settings)
  })

  it('is one at a time: a new one replaces the old', async () => {
    await connect(db, KEY, { provider: 'google', detail: null, settings }, NOW)
    await connect(db, KEY, { provider: 's3', detail: 'my-relio-copy', settings: 'other' }, new Date(NOW.getTime() + 1000))
    expect(await db.select().from(backupDestination)).toHaveLength(1)
    expect(await row()).toMatchObject({ provider: 's3', detail: 'my-relio-copy' })
  })

  it('a new one starts without the old one\'s failed test', async () => {
    await connect(db, KEY, { provider: 'google', detail: null, settings }, NOW)
    await db.update(backupDestination).set({ testedAt: NOW, testProblem: 'other', testReason: 'Error 500: backend' })
    await connect(db, KEY, { provider: 'google', detail: null, settings }, new Date(NOW.getTime() + 1000))
    expect(await row()).toMatchObject({ testedAt: null, testProblem: null, testReason: null })
  })

  it('shows where and how the test went, and never a token, key or the settings', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'relio-state-'))
    try {
      expect(await offsiteView(db, dir, {})).toEqual({ inEnv: false, destination: null, run: null, last: null })
      await connect(db, KEY, { provider: 'google', detail: null, settings }, NOW)
      const view = await offsiteView(db, dir, {})
      expect(view.destination).toEqual({ provider: 'google', detail: null, connectedAt: NOW.toISOString(), test: { state: 'waiting', since: NOW.toISOString() } })
      const sent = JSON.stringify(view)
      for (const secret of [TOKEN.accessToken, TOKEN.refreshToken, GOOGLE.secret, GOOGLE.id, (await row())!.encryptedSettings]) expect(sent).not.toContain(secret)

      await db.update(backupDestination).set({ testedAt: new Date(NOW.getTime() + 4000), testProblem: 'signIn' })
      expect((await offsiteView(db, dir, {})).destination?.test).toEqual({ state: 'failed', problem: 'signIn', reason: null })
      // What Google said comes along, so that a failure nobody foresaw can be read on the screen.
      await db.update(backupDestination).set({ testProblem: 'apiOff', testReason: 'Error 403: Google Drive API has not been used in project *** before or it is disabled. (accessNotConfigured)' })
      expect((await offsiteView(db, dir, {})).destination?.test).toEqual({ state: 'failed', problem: 'apiOff', reason: 'Error 403: Google Drive API has not been used in project *** before or it is disabled. (accessNotConfigured)' })
      await db.update(backupDestination).set({ testReason: null })
      await db.update(backupDestination).set({ testProblem: null })
      expect((await offsiteView(db, dir, {})).destination?.test).toEqual({ state: 'ok', at: new Date(NOW.getTime() + 4000).toISOString() })
      await requestTest(db, new Date(NOW.getTime() + 9000))
      expect((await offsiteView(db, dir, {})).destination?.test.state).toBe('waiting')

      await writeFile(join(dir, 'status.json'), JSON.stringify({ finishedAt: '2026-12-27T03:10:00Z', ok: true, offsite: 'failed', offsiteProblem: 'full' }))
      await writeFile(join(dir, 'offsite.json'), JSON.stringify({ at: '2026-12-26T18:41:00Z', bytes: 1234567 }))
      expect(await offsiteView(db, dir, { BACKUP_OFFSITE_IN_ENV: 'yes' })).toMatchObject({
        inEnv: true, run: { finishedAt: '2026-12-27T03:10:00Z', offsite: 'failed', problem: 'full' }, last: { at: '2026-12-26T18:41:00Z', bytes: 1234567, copies: null },
      })
    }
    finally { await rm(dir, { recursive: true, force: true }) }
  })

  it('asking for a test with nothing connected is refused', async () => {
    await expect(requestTest(db, NOW)).rejects.toMatchObject({ statusCode: 404 })
  })

  it('disconnecting forgets the sign-in', async () => {
    await connect(db, KEY, { provider: 'google', detail: null, settings }, NOW)
    await disconnect(db)
    expect(await db.select().from(backupDestination)).toEqual([])
    await disconnect(db)
  })
})

describe('what the backup service reports', () => {
  let dir: string
  beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'relio-state-')) })
  afterEach(() => rm(dir, { recursive: true, force: true }))

  it('reads the reason and the last good copy, and ignores anything unreadable', async () => {
    expect(await offsiteRun(dir)).toEqual({ run: null, last: null })
    await writeFile(join(dir, 'status.json'), '{"finishedAt":"2026-12-27T03:10:00Z","ok":true,"offsite":"failed","offsiteProblem":"something new"}')
    await writeFile(join(dir, 'offsite.json'), '{"at":"yesterday"}')
    expect(await offsiteRun(dir)).toEqual({ run: { finishedAt: '2026-12-27T03:10:00Z', offsite: 'failed', problem: 'other', reason: null }, last: null })
    await writeFile(join(dir, 'status.json'), '{"finishedAt":"2026-12-27T03:10:00Z","ok":true,"offsite":"failed","offsiteProblem":"apiOff","offsiteReason":"Error 403: Google Drive API has not been used in project *** before or it is disabled. (accessNotConfigured)"}')
    expect((await offsiteRun(dir)).run).toEqual({ finishedAt: '2026-12-27T03:10:00Z', offsite: 'failed', problem: 'apiOff', reason: 'Error 403: Google Drive API has not been used in project *** before or it is disabled. (accessNotConfigured)' })
    // A reason that is not one short line is left out, and the failure still counts.
    await writeFile(join(dir, 'status.json'), JSON.stringify({ finishedAt: '2026-12-27T03:10:00Z', ok: true, offsite: 'failed', offsiteProblem: 'other', offsiteReason: 'x'.repeat(400) }))
    expect((await offsiteRun(dir)).run).toMatchObject({ problem: 'other', reason: null })
    await writeFile(join(dir, 'status.json'), JSON.stringify({ finishedAt: '2026-12-27T03:10:00Z', ok: true, offsite: 'ok', offsiteReason: 'left over' }))
    expect((await offsiteRun(dir)).run).toMatchObject({ problem: null, reason: null })
    await writeFile(join(dir, 'offsite.json'), '{"at":"2026-12-26T18:41:00Z","bytes":null}')
    expect((await offsiteRun(dir)).last).toEqual({ at: '2026-12-26T18:41:00Z', bytes: null, copies: null })
    await writeFile(join(dir, 'offsite.json'), '{"at":"2026-12-26T18:41:00Z","bytes":212000000,"copies":34}')
    expect((await offsiteRun(dir)).last).toEqual({ at: '2026-12-26T18:41:00Z', bytes: 212000000, copies: 34 })
    await writeFile(join(dir, 'offsite.json'), '{"at":"2026-12-26T18:41:00Z","bytes":212000000,"copies":"many"}')
    expect((await offsiteRun(dir)).last).toEqual({ at: '2026-12-26T18:41:00Z', bytes: 212000000, copies: null })
  })

  it('a failed copy to a destination since disconnected is not a failed backup', async () => {
    await writeFile(join(dir, 'status.json'), '{"finishedAt":"2026-12-27T02:10:00Z","ok":true,"offsite":"failed","offsiteProblem":"signIn"}')
    expect((await backupState(dir, NOW)).state).toBe('failed')
    expect(await backupState(dir, NOW, false)).toEqual({ state: 'ok', finishedAt: '2026-12-27T02:10:00Z', offsite: 'off', local: true })
  })
})

describe('places this server is not registered with', () => {
  it('are named in one sentence, with one guide to open', () => {
    expect(notSetUp([])).toBeNull()
    expect(notSetUp(['google'])).toEqual({ text: 'Google Drive is not set up on this server.', link: 'How to set it up', anchor: '#google-drive' })
    expect(notSetUp(['dropbox'])).toEqual({ text: 'Dropbox is not set up on this server.', link: 'How to set it up', anchor: '#dropbox' })
    expect(notSetUp(['google', 'dropbox'])).toEqual({ text: 'Google Drive and Dropbox are not set up on this server.', link: 'How to set them up', anchor: '' })
  })
})

describe('the line about the copy away from this server', () => {
  const at = (date: Date): string => date.toISOString().slice(0, 16)
  const line = (view: Partial<OffsiteView>, now = NOW) => offsiteLine({ inEnv: false, destination: null, run: null, last: null, ...view }, now, at)
  const google = (test: NonNullable<OffsiteView['destination']>['test'] = { state: 'ok', at: '2026-12-27T02:00:30Z' }): OffsiteView['destination'] =>
    ({ provider: 'google', detail: null, connectedAt: '2026-12-27T02:00:00Z', test })
  const failed = (problem: OffsiteProblem | null, reason: string | null = null) => ({ finishedAt: '2026-12-27T02:30:00Z', offsite: 'failed' as const, problem, reason })

  it('is absent when nothing is set up', () => {
    expect(line({})).toBeNull()
  })

  it('follows the test file', () => {
    expect(line({ destination: google({ state: 'waiting', since: '2026-12-27T02:59:50Z' }) })).toEqual({ tone: 'waiting', text: 'Sending a test file to Google Drive…', action: null })
    expect(line({ destination: google({ state: 'waiting', since: '2026-12-27T02:58:00Z' }) })).toEqual({ tone: 'problem', text: 'The backup service has not answered. Check that it is running.', action: { kind: 'retry' } })
    expect(line({ destination: google({ state: 'failed', problem: 'unreachable', reason: null }) })).toEqual({ tone: 'problem', text: 'Could not reach Google Drive. Relio tries again every hour.', action: { kind: 'retry' } })
    expect(line({ destination: google() })).toEqual({ tone: 'waiting', text: 'Connected to Google Drive. The first copy is on its way.', action: null })
  })

  it('says where, when and how large the last copy is', () => {
    const last = { at: '2026-12-27T02:41:00Z', bytes: 1_234_000_000, copies: null }
    // The size has its own line under this one, with how many copies are kept.
    expect(line({ destination: google(), run: { finishedAt: '2026-12-27T02:41:05Z', offsite: 'ok', problem: null, reason: null }, last }))
      .toEqual({ tone: 'ok', text: 'Copy in Google Drive: 2026-12-27T02:41.', action: null })
    expect(line({ destination: { provider: 's3', detail: 'my-relio-copy', connectedAt: '2026-12-27T02:00:00Z', test: { state: 'ok', at: '2026-12-27T02:00:30Z' } }, last: { ...last, bytes: null } })?.text)
      .toBe('Copy in my-relio-copy: 2026-12-27T02:41.')
    expect(line({ inEnv: true, last })?.text).toBe('Copy in the storage set in .env: 2026-12-27T02:41, 1.2 GB.')
    expect(line({ inEnv: true })?.text).toBe('A copy goes to the storage set in .env with the next backup.')
  })

  it('gives each failure its reason and the action that fixes it', () => {
    expect(line({ destination: google(), run: failed('signIn') })).toEqual({
      tone: 'problem', text: 'Google sign-in expired. If this happens every week, the Google project is still in Testing: publish it.', action: { kind: 'signIn' },
    })
    expect(line({ destination: { ...google()!, provider: 'dropbox' }, run: failed('signIn') })).toMatchObject({ text: 'Dropbox sign-in expired.', action: { kind: 'signIn' } })
    expect(line({ destination: { ...google()!, provider: 's3', detail: 'b' }, run: failed('signIn') })).toMatchObject({ text: 'The storage did not accept the keys.', action: { kind: 'signIn' } })
    expect(line({ destination: google(), run: failed('full') })).toEqual({ tone: 'problem', text: 'Storage is full.', action: { kind: 'space', url: 'https://one.google.com/storage' } })
    expect(line({ destination: { ...google()!, provider: 's3', detail: 'b' }, run: failed('full') })).toMatchObject({ text: 'Storage is full. Free up space where it is kept.', action: null })
    expect(line({ destination: { ...google()!, provider: 's3', detail: 'b' }, run: failed('notFound') })).toMatchObject({ text: 'The bucket was not found. Check its name and the address.', action: { kind: 'signIn' } })
    // A damaged copy is started again: the person deletes it where it is kept, and Relio sends a fresh one.
    expect(line({ destination: google(), run: failed('damaged') })).toEqual({ tone: 'problem', text: 'The copy in Google Drive did not pass its check. Delete the folder "Relio backup" there, then press Try now.', action: { kind: 'retry' } })
    expect(line({ destination: { ...google()!, provider: 'dropbox' }, run: failed('damaged') })).toMatchObject({ text: 'The copy in Dropbox did not pass its check. Delete the folder "backup" in Relio\'s app folder there, then press Try now.', action: { kind: 'retry' } })
    expect(line({ destination: { ...google()!, provider: 's3', detail: 'b' }, run: failed('damaged') })).toMatchObject({ text: 'The copy in b did not pass its check. Delete the folder "relio" in that bucket, then press Try now.', action: { kind: 'retry' } })
    expect(line({ destination: google(), run: failed(null), last: { at: '2026-12-27T02:10:00Z', bytes: 5, copies: null } }))
      .toEqual({ tone: 'problem', text: 'The copy to Google Drive failed. Relio tries again every hour. Last copy: 2026-12-27T02:10.', action: { kind: 'retry' } })
    expect(line({ inEnv: true, run: failed('signIn') })).toMatchObject({ text: 'The storage set in .env did not accept its sign-in. Check it there.', action: null })
  })

  it('names the Google Drive API when it is switched off, with the guide and a way to test again', () => {
    const said = 'Error 403: Google Drive API has not been used in project *** before or it is disabled. (accessNotConfigured)'
    const off = { tone: 'problem', text: 'Google Drive is switched off for your Google project. Turn on the Google Drive API, then press Try now.', action: { kind: 'retry' }, guide: { label: 'How to turn it on', url: `${OFFSITE_GUIDE}#when-relio-says-google-drive-is-switched-off` } }
    // Straight after connecting: the test file is what finds it.
    expect(line({ destination: google({ state: 'failed', problem: 'apiOff', reason: said }) })).toEqual(off)
    expect(line({ destination: google(), run: failed('apiOff', said) })).toEqual(off)
    expect(line({ destination: google(), run: failed('apiOff', said), last: { at: '2026-12-27T02:10:00Z', bytes: 5, copies: null } })).toEqual({ ...off, text: `${off.text} Last copy: 2026-12-27T02:10.` })
    // Waiting an hour mends nothing here, so it is not promised.
    expect(off.text).not.toMatch(/every hour/)
    // Whoever set the storage in .env mends it there.
    expect(line({ inEnv: true, run: failed('apiOff', said) })).toEqual({ tone: 'problem', text: 'The Google Drive API is switched off for the Google project behind the storage set in .env. Turn it on there.', action: null, guide: off.guide })
  })

  it('keeps what the provider said about a failure it has no name for', () => {
    expect(line({ destination: google({ state: 'failed', problem: 'other', reason: 'Error 500: Internal Error (backendError)' }) }))
      .toEqual({ tone: 'problem', text: 'The copy to Google Drive failed. Relio tries again every hour.', action: { kind: 'retry' }, detail: 'Error 500: Internal Error (backendError)' })
    expect(line({ destination: google(), run: failed(null, 'Error 500: Internal Error (backendError)') })?.detail).toBe('Error 500: Internal Error (backendError)')
    expect(line({ destination: google(), run: failed('other') })).not.toHaveProperty('detail')
    // A failure with a name has its own sentence and needs no more.
    expect(line({ destination: google(), run: failed('full', 'Error 403: storageQuotaExceeded') })).not.toHaveProperty('detail')
  })

  it('waits again once Try now got a test file through, until the copy that follows has run', () => {
    // The run failed at 02:30. A test file that arrived after it has asked the backup service for the copy again.
    const tested = (at: string) => google({ state: 'ok', at })
    expect(line({ destination: tested('2026-12-27T02:59:00Z'), run: failed('unreachable') })).toEqual({ tone: 'waiting', text: 'Sending the copy to Google Drive again…', action: null })
    expect(line({ destination: tested('2026-12-27T02:59:00Z'), run: failed('damaged'), last: { at: '2026-12-27T02:10:00Z', bytes: 5, copies: null } })?.tone).toBe('waiting')
    // A test from before the failure asked for nothing, and one with no copy after an hour has not been answered.
    expect(line({ destination: tested('2026-12-27T02:20:00Z'), run: failed('unreachable') })?.tone).toBe('problem')
    expect(line({ destination: tested('2026-12-27T02:59:00Z'), run: failed('unreachable') }, new Date('2026-12-27T04:00:00Z'))?.tone).toBe('problem')
    // A target in .env has no test file.
    expect(line({ inEnv: true, destination: tested('2026-12-27T02:59:00Z'), run: failed('unreachable') })?.tone).toBe('problem')
  })

  it('ignores a run and a copy from before this destination was connected', () => {
    const earlier = { finishedAt: '2026-12-27T01:00:00Z', offsite: 'failed' as const, problem: 'full' as const, reason: null }
    expect(line({ destination: google(), run: earlier, last: { at: '2026-12-26T02:41:00Z', bytes: 9, copies: null } })?.text).toBe('Connected to Google Drive. The first copy is on its way.')
  })

  it('says how much is kept there once it has been measured', () => {
    const kept = (view: Partial<OffsiteView>) => offsiteKept({ inEnv: false, destination: null, run: null, last: null, ...view })
    const last = { at: '2026-12-27T02:41:00Z', bytes: 212_000_000, copies: 34 }
    expect(kept({ destination: google(), last })).toBe('Google Drive · 212 MB · 34 copies kept')
    expect(kept({ destination: google(), last: { ...last, copies: 1 } })).toBe('Google Drive · 212 MB · 1 copy kept')
    expect(kept({ destination: { ...google()!, provider: 's3', detail: 'my-relio-copy' }, last })).toBe('my-relio-copy · 212 MB · 34 copies kept')
    // A copy made by an earlier version was not counted, and one that could not be measured has no size.
    expect(kept({ destination: google(), last: { ...last, copies: null } })).toBe('Google Drive · 212 MB')
    expect(kept({ destination: google(), last: { ...last, bytes: null } })).toBe('Google Drive · 34 copies kept')
    expect(kept({ destination: google(), last: { ...last, bytes: null, copies: null } })).toBeNull()
    // Nothing yet, a copy from before this place was connected, and storage in .env, which Relio never prunes.
    expect(kept({ destination: google() })).toBeNull()
    expect(kept({ destination: google(), last: { ...last, at: '2026-12-26T02:41:00Z' } })).toBeNull()
    expect(kept({ inEnv: true, last })).toBeNull()
    // It stays in view while a later copy fails.
    expect(kept({ destination: google(), run: failed('apiOff'), last })).toBe('Google Drive · 212 MB · 34 copies kept')
  })

  it('writes sizes in the nearest unit', () => {
    expect([0, 999, 1000, 15_300, 2_000_000, 123_456_789, 1_234_000_000].map(size)).toEqual(['0 bytes', '999 bytes', '1.0 KB', '15.3 KB', '2.0 MB', '123 MB', '1.2 GB'])
  })
})

describe('the routine the backup service uses to read the settings', () => {
  const script = join(import.meta.dirname, '../../backup/offsite.mjs')
  const run = (input: string, key: string | undefined) =>
    execFileSync(process.execPath, [script, 'decrypt'], { input, env: { ...(key === undefined ? {} : { ENCRYPTION_KEY: key }) }, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] })

  it('opens what the app stored, with the same key only', () => {
    const settings = `${s3Settings(S3Input.parse({ endpoint: 'https://s3.example.com', bucket: 'bucket-one', keyId: 'id', secretKey: 'secret' }))}# sécret-陈\n`
    expect(run(`${encryptText(settings, KEY)}\n`, KEY)).toBe(settings)
    expect(() => run(encryptText(settings, KEY), 'x'.repeat(44))).toThrow()
    expect(() => run(encryptText(settings, KEY), undefined)).toThrow(/ENCRYPTION_KEY/)
  })

  it('says nothing of the settings or the key when it fails', () => {
    const error = vi.fn()
    try { run('not-encrypted', KEY) }
    catch (e) { error(String(e)) }
    expect(error).toHaveBeenCalledOnce()
    expect(error.mock.calls[0]![0]).not.toContain(KEY)
  })
})

describe('what the backup service makes of a failure', () => {
  const backup = join(import.meta.dirname, '../../backup')
  /** What rclone prints when the Google Drive API is not enabled in the project that owns the client. */
  const API_OFF = [
    '2026/12/27 07:44:05 ERROR : relio-test-1798357445.txt: Post request put error: googleapi: Error 403: Google Drive API has not been used in project 123456789012 before or it is disabled. Enable it by visiting https://console.developers.google.com/apis/api/drive.googleapis.com/overview?project=123456789012 then retry. If you enabled this API recently, wait a few minutes for the action to propagate to our systems and retry.',
    'Details:', '[', '  {', '    "@type": "type.googleapis.com/google.rpc.ErrorInfo",', '    "domain": "googleapis.com",', '    "metadata": {', '      "consumer": "projects/123456789012",', '      "service": "drive.googleapis.com"', '    },', '    "reason": "SERVICE_DISABLED"', '  },',
    '  {', '    "@type": "type.googleapis.com/google.rpc.Help",', '    "links": [', '      {', '        "description": "Google developers console API activation",', '        "url": "https://console.developers.google.com/apis/api/drive.googleapis.com/overview?project=123456789012"', '      }', '    ]', '  }', ']', ', accessNotConfigured', '',
  ].join('\n')
  const SHORT = 'Error 403: Google Drive API has not been used in project *** before or it is disabled. (accessNotConfigured)'
  let dir: string
  beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'relio-said-')) })
  afterEach(() => rm(dir, { recursive: true, force: true }))
  /** Runs one routine of offsite-lib.sh on what was said, as backup.sh and offsite-test.sh do. */
  const lib = async (call: string, said: string): Promise<{ out: string, log: string }> => {
    await writeFile(join(dir, 'said'), said)
    const result = spawnSync('sh', ['-c', `. ./offsite-lib.sh; ${call} "$1"`, 'sh', join(dir, 'said')], { cwd: backup, env: { PATH: `${backup}:${process.env.PATH}` }, encoding: 'utf8' })
    return { out: result.stdout.trim(), log: result.stderr.trim() }
  }
  const kind = async (said: string): Promise<string> => (await lib('offsite_problem', said)).out
  const load = (): Promise<{ reason: (said: string) => string }> => import(/* @vite-ignore */ join(backup, 'offsite.mjs'))

  it('knows a switched-off Google Drive API in each way Google words it', async () => {
    expect(await kind(API_OFF)).toBe('apiOff')
    expect(await kind('googleapi: Error 403: Access Not Configured. Drive API has not been used in project 1 before or it is disabled., accessNotConfigured')).toBe('apiOff')
    expect(await kind('  "reason": "SERVICE_DISABLED"')).toBe('apiOff')
    expect(await kind('Google Drive API has not been used in project 1 before or it is disabled.')).toBe('apiOff')
    // The kinds it knew before are as they were.
    expect(await kind('googleapi: Error 403: The user\'s Drive storage quota has been exceeded., storageQuotaExceeded')).toBe('full')
    expect(await kind('oauth2: "invalid_grant" "Token has been expired or revoked."')).toBe('signIn')
    expect(await kind('dial tcp: lookup www.googleapis.com: no such host')).toBe('unreachable')
    expect(await kind('')).toBe('unreachable')
    expect(await kind('googleapi: Error 500: Internal Error, backendError')).toBe('other')
  })

  it('keeps one short line of what was said, with nothing that names an account', async () => {
    const { reason } = await load()
    expect(reason(API_OFF)).toBe(SHORT)
    expect(reason(API_OFF)).not.toMatch(/123456789012|https?:|[{}"\n]/)
    expect(reason('2026/12/27 07:44:05 ERROR : x.txt: Failed to copy: googleapi: Error 500: Internal Error, backendError\n')).toBe('Error 500: Internal Error (backendError)')
    expect(reason('Fatal: unable to open repository at rclone:relio:: error talking HTTP to rclone: exit status 1\n')).toBe('unable to open repository at rclone:relio:: error talking HTTP to rclone: exit status 1')
    // A token, an address or a long number never gets through, whatever a tool prints.
    const leaky = reason('2026/12/27 07:44:05 ERROR : Failed for someone@example.com with token ya29.a0AfH6SMBx-abcdefghijklmnopqrstuvwxyz0123456789 and "refresh_token":"1//0gabcdefghijklmnopqrstuvwxyz0123456789" in project 987654321098\n')
    expect(leaky).not.toMatch(/someone|example\.com|ya29|abcdefghij|0gabc|987654321098|["'\\]/)
    expect(leaky).toContain('Failed for')
    expect(reason('x'.repeat(10) + ' failed: ' + 'word '.repeat(100)).length).toBeLessThanOrEqual(160)
    expect(reason('')).toBe('')
    expect(reason('\n  }\n]\n')).toBe('')
  })

  it('has Google Drive delete for good, also for a place connected before that was in its settings', async () => {
    const result = spawnSync('sh', ['-c', '. ./offsite-lib.sh; sh -c \'printf %s "$RCLONE_DRIVE_USE_TRASH"\''], { cwd: backup, env: { PATH: process.env.PATH }, encoding: 'utf8' })
    expect(result.stdout).toBe('false')
    const { settings } = await import(/* @vite-ignore */ join(backup, 'offsite.mjs')) as { settings: (type: string, id: string, secret: string, granted: Record<string, unknown>, folder: string) => string }
    expect(settings('drive', 'id', 'secret', { access_token: 'a', refresh_token: 'r' }, 'Relio backup').split('\n')).toContain('use_trash = false')
    expect(settings('dropbox', 'id', 'secret', { access_token: 'a', refresh_token: 'r' }, 'backup')).not.toContain('use_trash')
  })

  it('writes one readable line to the log, not pieces of what Google sent', async () => {
    expect((await lib('offsite_said apiOff', API_OFF)).log).toBe(`backup: off-site: apiOff: ${SHORT}`)
    expect((await lib('offsite_said unreachable', '')).log).toBe('backup: off-site: unreachable')
    expect((await lib('offsite_reason', API_OFF)).out).toBe(SHORT)
  })
})

describe('signing in while restoring on a server with no app yet', () => {
  const script = join(import.meta.dirname, '../../backup/offsite.mjs')
  type Ask = (url: string, form: Record<string, string>, basic?: string) => Promise<{ status: number, body: Record<string, unknown> }>
  interface SignIns {
    googleSignIn: (o: { id: string, secret: string, ask: Ask, say: (text: string) => void, wait: (seconds: number) => Promise<void> }) => Promise<string>
    dropboxSignIn: (o: { id: string, secret: string, ask: Ask, say: (text: string) => void, read: (question: string) => Promise<string> }) => Promise<string>
  }
  const load = (): Promise<SignIns> => import(/* @vite-ignore */ script)
  const answers = (...list: { status: number, body: Record<string, unknown> }[]) => {
    const asked: Parameters<Ask>[] = []
    const ask: Ask = async (...args) => { asked.push(args); return list.shift()! }
    return { ask, asked }
  }
  /** Without the time the short-lived half runs out, which follows the clock. */
  const steady = (text: string): string => text.replace(/"expiry":"[^"]+"/, '"expiry":""')

  it('Google: shows the code, waits as told, and writes the settings the app would', async () => {
    const { googleSignIn } = await load()
    const said: string[] = []
    const waits: number[] = []
    const { ask, asked } = answers(CODES, { status: 428, body: { error: 'authorization_pending' } }, { status: 403, body: { error: 'slow_down' } }, GRANTED)
    const written = await googleSignIn({ ...GOOGLE, ask, say: t => said.push(t), wait: async (s) => { waits.push(s) } })
    expect(said).toEqual(['Open https://www.google.com/device on any device and enter this code: ABCD-EFGH'])
    expect(waits).toEqual([5, 5, 10])
    expect(asked[1]![1]).toMatchObject({ client_id: GOOGLE.id, client_secret: GOOGLE.secret, device_code: 'device-code-value' })
    expect(steady(written)).toBe(steady(googleSettings(GOOGLE, TOKEN, NOW)))
    await expect(googleSignIn({ ...GOOGLE, ask: answers(CODES, { status: 403, body: { error: 'access_denied' } }).ask, say: () => {}, wait: async () => {} })).rejects.toThrow('refused')
  })

  it('Dropbox: asks for the pasted code and writes the settings the app would', async () => {
    const { dropboxSignIn } = await load()
    const said: string[] = []
    const { ask, asked } = answers(GRANTED)
    const written = await dropboxSignIn({ ...DROPBOX, ask, say: t => said.push(t), read: async () => ' pasted-code\n' })
    expect(said).toEqual([`Open ${dropboxAddress(DROPBOX.id)}`])
    expect(asked[0]).toEqual(['https://api.dropboxapi.com/oauth2/token', { code: 'pasted-code', grant_type: 'authorization_code' }, `${DROPBOX.id}:${DROPBOX.secret}`])
    expect(steady(written)).toBe(steady(dropboxSettings(DROPBOX, TOKEN, NOW)))
    await expect(dropboxSignIn({ ...DROPBOX, ask: answers({ status: 400, body: { error: 'invalid_grant' } }).ask, say: () => {}, read: async () => 'x' })).rejects.toThrow('did not accept')
  })
})

afterAll(() => vi.restoreAllMocks())
