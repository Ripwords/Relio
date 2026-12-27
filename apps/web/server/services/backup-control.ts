import { createHmac } from 'node:crypto'
import { request } from 'node:http'
import { join } from 'node:path'
import { z } from 'zod'
import type { signInGuard } from '../utils/sign-in'
import { refuse } from './common'
import { JobFailed } from './jobs'

export async function confirmReveal(session: boolean, password: string, from: string, guess: ReturnType<typeof signInGuard>, read: () => Promise<string>) {
  if (!session) throw refuse('Sign in first.', 401)
  const result = guess(from, password)
  if (result.state === 'blocked') throw refuse('Too many attempts. Try again in 15 minutes.', 429)
  if (result.state !== 'ok') throw refuse('Enter your Relio sign-in password.', 403)
  return read()
}

// Only the web and backup containers share this socket. No network listener or secret in state files.
function command(dir: string, key: string, mode: 'backup' | 'read' | 'password'): Promise<unknown> {
  const path = '/' + mode
  const authorization = createHmac('sha256', key).update('control:' + path).digest('hex')
  return new Promise((resolve, reject) => {
    const fail = () => reject(new JobFailed('service', 'Check that the backup service is running and up to date.'))
    const req = request({ socketPath: join(dir, 'control.sock'), method: 'POST', path, headers: { authorization }, agent: false }, res => {
      let body = ''
      res.setEncoding('utf8')
      res.on('data', chunk => { body += chunk })
      res.on('error', fail)
      res.on('end', () => {
        if (res.statusCode !== 200) return fail()
        try { resolve(JSON.parse(body)) } catch { fail() }
      })
    })
    req.on('error', fail)
    req.setTimeout(mode === 'password' ? 2000 : 6 * 3600000, () => req.destroy())
    req.end()
  })
}

export async function readBackupPassword(dir: string, key: string) {
  try { return z.object({ password: z.string().min(1) }).parse(await command(dir, key, 'password')).password }
  catch { throw refuse('Check the backup service or find BACKUP_PASSWORD in the server’s .env file.', 409) }
}

export async function runBackup(dir: string, key: string, mode: 'backup' | 'read') {
  const { code } = z.object({ code: z.number().int() }).parse(await command(dir, key, mode))
  if (code === 75) throw new JobFailed('busy', 'A backup or restore is running. Try again when it finishes.')
  if (code === 3) throw new JobFailed('empty', 'Add a person before making the first backup.')
  if (code !== 0) throw new JobFailed('failed', mode === 'read' ? 'Restore test failed. Check Backup for the reason.' : 'Backup failed. Check Backup for the reason.')
}
