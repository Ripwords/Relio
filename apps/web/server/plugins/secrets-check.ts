import { secretProblems } from '../utils/secrets'

export default defineNitroPlugin(() => {
  const problems = secretProblems(process.env)
  if (problems.length) throw new Error(`Refusing to start. ${problems.join(' ')} Generate secrets with: openssl rand -base64 32`)
})
