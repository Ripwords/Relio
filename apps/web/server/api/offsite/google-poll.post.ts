import { googleSettings } from '../../services/offsite'

/** Asked by the page while the person signs in. The sign-in itself never leaves the server. */
export default defineEventHandler(async () => {
  const answer = await googleSignIn.poll()
  if (answer.state !== 'approved') return answer
  await connectOffsite({ provider: 'google', detail: null, settings: googleSettings(answer.client, answer.token, new Date()) })
  return { state: 'approved' as const }
})
