import { clientFor } from '../../services/offsite'

/** Starts the sign-in: the page shows the code and the address to open. */
export default defineEventHandler(() => googleSignIn.start(clientFor(process.env, 'google')))
