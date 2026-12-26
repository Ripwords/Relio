import type { ReliefRule, RuleSet } from './schema'

export function flattenReliefs(reliefs: ReliefRule[]): ReliefRule[] {
  return reliefs.flatMap(r => [r, ...flattenReliefs(r.children ?? [])])
}

export function findRelief(rules: RuleSet, code: string): ReliefRule | null {
  return flattenReliefs(rules.reliefs).find(r => r.code === code) ?? null
}

/** Every relief that counts for nothing: those switched off, and everything inside them. */
export function offCodes(rules: RuleSet): Set<string> {
  return new Set(flattenReliefs(rules.reliefs).filter(r => r.off).flatMap(r => flattenReliefs([r])).map(r => r.code))
}

/** What changed in the rules after a revision, oldest first. */
export function changesSince(rules: RuleSet, revision: number): string[] {
  return [...rules.earlier ?? [], { revision: rules.revision, changes: rules.changes }]
    .filter(r => r.revision > revision)
    .sort((a, b) => a.revision - b.revision)
    .flatMap(r => r.changes)
}
