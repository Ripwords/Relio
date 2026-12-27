#!/usr/bin/env node
// What the backup scripts cannot do in shell: open the settings the app stored, and sign in to
// Google Drive or Dropbox on a server that has no app yet.
//   offsite.mjs decrypt            the app's encrypted text on stdin, the plain text on stdout
//   offsite.mjs sign-in PROVIDER   asks the person to sign in, then prints settings for rclone
//   offsite.mjs reason             what restic or rclone said on stdin, one short line of it on stdout
import { createDecipheriv, hkdfSync } from 'node:crypto'
import { createInterface } from 'node:readline/promises'
import { fileURLToPath } from 'node:url'

const SALT = 16
const IV = 12
const TAG = 16

/** The other half of encryptText in apps/web/server/utils/encryption.ts. Layout: salt, IV, tag, ciphertext. */
export function decryptText(payload, secret) {
  const bytes = Buffer.from(payload, 'base64')
  if (bytes.length < SALT + IV + TAG) throw new Error('truncated')
  const key = Buffer.from(hkdfSync('sha256', secret, bytes.subarray(0, SALT), 'relio', 32))
  const decipher = createDecipheriv('aes-256-gcm', key, bytes.subarray(SALT, SALT + IV))
  decipher.setAuthTag(bytes.subarray(SALT + IV, SALT + IV + TAG))
  return Buffer.concat([decipher.update(bytes.subarray(SALT + IV + TAG)), decipher.final()]).toString('utf8')
}

/**
 * One short line of what restic or rclone said about a failure, for the log, the status file and
 * the screen. Google's own short reason follows in brackets. Addresses, long numbers and anything
 * shaped like a token are left out, and so is every character that would need escaping in JSON or SQL.
 */
export function reason(said) {
  const lines = said.split('\n').map(line => line.trim()).filter(line => /^[A-Za-z0-9]/.test(line) && /[A-Za-z]{3}/.test(line))
  let text = lines.find(line => /error|fail|fatal|denied|refused|unable|cannot/i.test(line)) ?? lines.find(line => !/^details:?$/i.test(line)) ?? ''
  text = text.replace(/^\d{4}\/\d\d\/\d\d \d\d:\d\d:\d\d /, '').replace(/^(ERROR|NOTICE|CRITICAL|Fatal error|Fatal)\s*:\s*/i, '').replace(/^.*googleapi: /, '')
  // Google ends such a line with its short reason, alone or after its details.
  const code = /, ([A-Za-z][A-Za-z_]{3,40})\s*$/.exec(text)?.[1] ?? /^, ([A-Za-z][A-Za-z_]{3,40})\s*$/m.exec(said)?.[1]
  if (code) text = text.replace(/[.,]*, [A-Za-z_]+\s*$/, '')
  // A sentence with a link in it tells the reader to open the link, which is not shown.
  const link = text.search(/https?:\/\//)
  if (link >= 0) text = text.slice(0, link).replace(/(^|\. )[^.]*$/, (_, before) => before.trim())
  text = text
    .replace(/\S*@\S*/g, ' ')
    .replace(/[A-Za-z0-9_+=/.-]{24,}/g, '***')
    .replace(/\d{6,}/g, '***')
    .replace(/[^A-Za-z0-9 .,:;()_*/-]/g, ' ')
    .replace(/\s+/g, ' ').trim()
  if (!text) return ''
  const tail = code ? ` (${code})` : ''
  return `${text.slice(0, 160 - tail.length).trim()}${tail}`
}

const stop = (message) => { process.stderr.write(`offsite: ${message}\n`); process.exit(1) }
const need = name => process.env[name] || stop(`${name} is not set in .env`)

async function post(url, form, basic) {
  const headers = { accept: 'application/json' }
  if (basic) headers.authorization = `Basic ${Buffer.from(basic).toString('base64')}`
  const response = await fetch(url, { method: 'POST', headers, body: new URLSearchParams(form), signal: AbortSignal.timeout(20_000) })
  return { status: response.status, body: await response.json().catch(() => ({})) }
}

/** The same settings the app writes: see apps/web/server/services/offsite.ts. */
export function settings(type, id, secret, granted, folder, now = Date.now()) {
  const token = JSON.stringify({
    access_token: granted.access_token, token_type: 'Bearer', refresh_token: granted.refresh_token, expiry: new Date(now + (granted.expires_in ?? 3600) * 1000).toISOString(),
  })
  const scope = type === 'drive' ? ['scope = drive.file'] : []
  // Google Drive alone keeps deleted files in a trash that counts against the storage.
  const forGood = type === 'drive' ? ['use_trash = false'] : []
  return ['[offsite]', `type = ${type}`, `client_id = ${id}`, `client_secret = ${secret}`, ...scope, `token = ${token}`, ...forGood, '', '[relio]', 'type = alias', `remote = offsite:${folder}`, ''].join('\n')
}

/** Google's sign-in for devices. `say` shows the person what to do, `wait` pauses between questions. */
export async function googleSignIn({ id, secret, ask = post, say, wait }) {
  const codes = await ask('https://oauth2.googleapis.com/device/code', { client_id: id, scope: 'https://www.googleapis.com/auth/drive.file' })
  if (codes.status !== 200) throw new Error('Google did not start the sign-in. Check GOOGLE_BACKUP_CLIENT_ID.')
  let interval = codes.body.interval ?? 5
  say(`Open ${codes.body.verification_url} on any device and enter this code: ${codes.body.user_code}`)
  for (let waited = 0; waited < codes.body.expires_in; waited += interval) {
    await wait(interval)
    const answer = await ask('https://oauth2.googleapis.com/token', {
      client_id: id, client_secret: secret, device_code: codes.body.device_code, grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
    })
    if (answer.status === 200 && answer.body.refresh_token) return settings('drive', id, secret, answer.body, 'Relio backup')
    if (answer.body.error === 'slow_down') interval += 5
    else if (answer.body.error !== 'authorization_pending') throw new Error(answer.body.error === 'access_denied' ? 'The sign-in was refused.' : 'The code ran out. Start again.')
  }
  throw new Error('The code ran out. Start again.')
}

export async function dropboxSignIn({ id, secret, ask = post, say, read }) {
  say(`Open https://www.dropbox.com/oauth2/authorize?${new URLSearchParams({ client_id: id, response_type: 'code', token_access_type: 'offline' })}`)
  const code = (await read('Press Allow, then paste the code here: ')).trim()
  const answer = await ask('https://api.dropboxapi.com/oauth2/token', { code, grant_type: 'authorization_code' }, `${id}:${secret}`)
  if (answer.status !== 200 || !answer.body.refresh_token) throw new Error('Dropbox did not accept that code. Start again for a new one.')
  return settings('dropbox', id, secret, answer.body, 'backup')
}

async function main([command, provider]) {
  if (command === 'decrypt') {
    const key = need('ENCRYPTION_KEY')
    let text = ''
    for await (const chunk of process.stdin) text += chunk
    // The reason is left out: it can only be the key or the stored text, and neither belongs in a log.
    try { process.stdout.write(decryptText(text.trim(), key)) }
    catch { stop('the stored settings cannot be opened. Check that ENCRYPTION_KEY is the one the app uses.') }
    return
  }
  if (command === 'reason') {
    let text = ''
    for await (const chunk of process.stdin) text += chunk
    process.stdout.write(reason(text))
    return
  }
  if (command !== 'sign-in' || !['google', 'dropbox'].includes(provider)) stop('usage: offsite.mjs decrypt | reason | sign-in google|dropbox')
  // Everything for the person goes to the terminal, so that stdout holds the settings alone.
  const say = text => process.stderr.write(`${text}\n`)
  try {
    if (provider === 'google') {
      const wait = seconds => new Promise(done => setTimeout(done, seconds * 1000))
      process.stdout.write(await googleSignIn({ id: need('GOOGLE_BACKUP_CLIENT_ID'), secret: need('GOOGLE_BACKUP_CLIENT_SECRET'), say, wait }))
    }
    else {
      const lines = createInterface({ input: process.stdin, output: process.stderr })
      const read = question => lines.question(question).finally(() => lines.close())
      process.stdout.write(await dropboxSignIn({ id: need('DROPBOX_APP_KEY'), secret: need('DROPBOX_APP_SECRET'), say, read }))
    }
  }
  catch (error) { stop(error instanceof TypeError ? 'the provider could not be reached' : error.message) }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main(process.argv.slice(2))
