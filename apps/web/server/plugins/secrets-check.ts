import { secretProblems } from '../utils/secrets'
import { signInConfig } from '../utils/sign-in-config'

export default defineNitroPlugin(() => {
  const problems = secretProblems(process.env)
  if (problems.length) throw new Error(`Refusing to start. ${problems.join(' ')} Generate secrets with: openssl rand -base64 32`)
  // The password still works, so a half-finished setup is said here and in Settings, and does not stop the app.
  const { google, problem } = signInConfig()
  if (google.state === 'problem') console.warn(`Sign in with Google is off. ${google.problem}`)
  else if (problem) console.warn(problem)
})
