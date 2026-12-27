import { z } from 'zod'
import { confirmReveal, readBackupPassword } from '../../services/backup-control'
import { attempts, signInGuard } from '../../utils/sign-in'

const guess = signInGuard(attempts)
export default defineEventHandler(async event => {
  setResponseHeader(event, 'Cache-Control', 'private, no-store')
  const { password } = await bodyOf(event, z.object({ password: z.string().max(1000) }))
  const value = await confirmReveal(Boolean(event.context.session), password, getRequestIP(event) ?? 'unknown', guess,
    () => readBackupPassword(backupStateDir(), encryptionKey()))
  return { value }
})
