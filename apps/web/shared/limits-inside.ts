import type { ReliefResult } from '@relio/tax-engine'

type Limited = Pick<ReliefResult, 'capSen' | 'claimedSen' | 'automatic' | 'status'>

/**
 * The parts of a relief that have a lower limit of their own, as the rules of the year give them: dental inside medical expenses, say.
 * Room in the relief is open to such a part only up to its own limit. A part that is not for this person is left out.
 */
export function limitsInside<T extends Limited>(relief: Pick<ReliefResult, 'capSen'> & { children: readonly T[] }): T[] {
  const capSen = relief.capSen
  if (capSen === null) return []
  return relief.children.filter(c => !c.automatic && c.status !== 'notEligible' && c.capSen !== null && c.capSen < capSen && (c.capSen > 0 || c.claimedSen > 0))
}

/** Claimed and allowed, and still left out because the limit was reached. A relief below its limit leaves nothing out itself. */
export const overLimitSen = ({ capSen, claimedSen, allowedSen }: Pick<ReliefResult, 'capSen' | 'claimedSen' | 'allowedSen'>): number =>
  capSen !== null && allowedSen >= capSen ? Math.max(0, claimedSen - allowedSen) : 0
