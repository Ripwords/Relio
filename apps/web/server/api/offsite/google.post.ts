export default defineEventHandler(() => jobs().add('backup-connect', null, { provider: 'google' }))
