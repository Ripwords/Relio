/** What Settings knows about the ways in besides the password. */
export interface WaysInFacts {
  google: 'on' | 'off' | 'problem'
  /** The address passkeys work at, or null when this install cannot have them. */
  address: string | null
  /** What is wrong with PUBLIC_URL itself. */
  problem: string | null
  /** How many passkeys exist. */
  passkeys: number
}

/** True when the password is the only way in and nothing else is half set up, so Settings needs one line, not a list. */
export const passwordOnly = (f: WaysInFacts): boolean => f.google === 'off' && f.address === null && f.problem === null && f.passkeys === 0

/** Why a passkey cannot be added on this page, or null when it can. `here` is null until the page knows its own address. */
export function passkeyHint(f: { address: string | null, problem: string | null, here: string | null, supported: boolean }): string | null {
  if (f.problem) return f.problem
  if (f.address === null) return 'Passkeys need PUBLIC_URL set to an https address.'
  if (f.here !== null && f.address !== f.here) return `Passkeys work when Relio is opened at ${f.address}.`
  return f.supported ? null : 'This browser cannot use passkeys.'
}
