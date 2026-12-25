import { createHash } from 'node:crypto'

/** Pins a rule file's content to its revision. Spacing does not count. Not exported from the package: it needs Node. */
export const ruleHash = (raw: unknown): string => createHash('sha256').update(JSON.stringify(raw)).digest('hex')
