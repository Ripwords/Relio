import { day } from './format'

/** What one press confirmed, and how many it left for the person. With some left, the list under it names them. */
export function confirmedLine(confirmed: number, left: number): string {
  const done = confirmed ? `Confirmed ${confirmed}` : 'Nothing confirmed'
  return left ? `${done}. ${left} ${left === 1 ? 'needs' : 'need'} you:` : done
}

/** What Undo put back, and what it left because it was changed after the press. */
export function undoneLine(undone: number, changed: number): string {
  const back = undone ? `${undone} back to suggested` : 'Nothing undone'
  return changed ? `${back}. ${changed} ${changed === 1 ? 'was changed since, so it stays' : 'were changed since, so they stay'} confirmed.` : back
}

/** The reasons a row prints. A row that asks who it was for says so with the question, so the same words are not printed above it. */
export function reasonsShown({ hold, reasons, answers }: { hold: string | null, reasons: readonly string[], answers: readonly unknown[] }): string[] {
  return hold === 'who' && answers.length ? reasons.filter(r => r !== 'Needs who it was for') : [...reasons]
}

/** Whether the one button stays at the bottom of the screen: a list of more than five rows is taller than a phone, and the button above it scrolls away. */
export const stickyConfirm = (rows: number, compact: boolean): boolean => !compact && rows > 5

/** Confirmed claims answered “Me” before the year had a spouse or a first child. One line, said once. */
export function couldBeLine(count: number, who: readonly ('spouse' | 'child')[]): string {
  return `${count} ${count === 1 ? 'claim' : 'claims'} could be for your ${who.join(' or ')}`
}

/** A missing date is never replaced by an upload date. The position disambiguates same-day receipts. */
export const billLabel = (date: string | null | undefined, index: number): string =>
  `${date ? day(date) : 'Undated'} · Bill ${index + 1}`
