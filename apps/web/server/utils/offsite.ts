import { getDb } from '../../db/client'
import { createGoogleSignIn, postForm } from '../lib/offsite-sign-in'
import { connect, offsiteInEnv, type NewDestination } from '../services/offsite'
import { refuse } from '../services/common'

/** One Google sign-in at a time, for the one destination there can be. */
export const googleSignIn = createGoogleSignIn(postForm)

export async function connectOffsite(destination: NewDestination): Promise<void> {
  if (offsiteInEnv(process.env)) throw refuse('The copy away from this server is set in .env. Remove BACKUP_OFFSITE_REPOSITORY there to choose one here.', 409)
  await connect(getDb(), encryptionKey(), destination)
}
