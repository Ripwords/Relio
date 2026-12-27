import type { Accepted, Choice, LeftReason } from '~~/server/services/transfers'
import { countOf, sumOf, UNKNOWN_PAYER, WHAT_LABEL, type PayerAnswer, type TransferGroup, type TransferItem } from '../../shared/transfers'
import { day, plural, rm } from './format'

type Named = { id: string, name: string }

/** "Contoso Sdn Bhd · 6 transfers · RM 2,784": the heading of one payer's transfers. */
export const groupHeading = (payer: string | null, count: number, sen: number): string => `${payer ?? UNKNOWN_PAYER} · ${countOf(count)} · ${rm(sen)}`

/** What the one button of a group does, in its own words. */
export function acceptLabel(choice: Pick<Choice, 'what'> | null, transfers: readonly Pick<TransferItem, 'amountSen'>[]): string {
  const count = countOf(transfers.length)
  if (!choice) return `Add ${count}`
  return choice.what === 'side' ? `Add ${count} as income · ${rm(sumOf(transfers))}` : choice.what === 'job' ? `Keep ${count} as proof of pay` : `Mark ${count} as not income`
}

/** What a remembered answer is, in a few words: "Income from side work, Contoso Sdn Bhd". */
export function answerWords(answer: Pick<PayerAnswer, 'what' | 'sourceId' | 'sourceName'>, sources: readonly Named[]): string {
  const name = sources.find(s => s.id === answer.sourceId)?.name ?? answer.sourceName
  return answer.what === 'none' || !name ? WHAT_LABEL[answer.what] : `${WHAT_LABEL[answer.what]}, ${name}`
}

const WHY: Record<LeftReason, (n: number) => string> = {
  unread: n => `${plural(n, 'transfer has', 'transfers have')} no amount or date read, so ${n === 1 ? 'it was' : 'they were'} left out. Open ${n === 1 ? 'it' : 'each'} to type them in.`,
  copy: n => `${plural(n, 'transfer looks', 'transfers look')} like a notice that is already counted, so ${n === 1 ? 'it was' : 'they were'} left out.`,
  noAnswer: n => `${plural(n, 'transfer was', 'transfers were')} left because nobody has said what ${n === 1 ? 'it is' : 'they are'}.`,
  noRules: n => `${plural(n, 'transfer is', 'transfers are')} dated in a year without tax rules, so ${n === 1 ? 'it was' : 'they were'} left out.`,
}

/** What accepting did, for the message that offers to undo it. */
export function acceptedWords({ accepted, left }: Pick<Accepted, 'accepted' | 'left'>, transfers: readonly TransferItem[], sources: readonly Named[], newName: string | null): { title: string, description: string | undefined } {
  const [first] = accepted
  const done = transfers.filter(t => accepted.some(a => a.documentId === t.documentId))
  const name = sources.find(s => s.id === first?.sourceId)?.name ?? newName
  const title = !first ? 'Nothing was added'
    : first.what === 'side' ? `${countOf(done.length)} added${name ? ` to ${name}` : ' as income'} · ${rm(sumOf(done))}`
      : first.what === 'job' ? `${countOf(done.length)} kept as proof of pay${name ? ` from ${name}` : ''}` : `${countOf(done.length)} marked as not income`
  const reasons = [...Map.groupBy(left, l => l.reason)].map(([reason, own]) => WHY[reason](own.length))
  return { title, description: reasons.join(' ') || undefined }
}

/** One line under a transfer: its reference, and anything that keeps it from being counted. The account it reached is shown once it is opened. */
export function transferDetail(t: Pick<TransferItem, 'reference' | 'amountSen' | 'date' | 'copyOf' | 'what'>): string {
  return [
    ...(t.amountSen ? [] : ['Amount not read']), ...(t.date ? [] : ['Date not read']),
    ...(t.what === null && t.copyOf.length ? ['May be a copy of another notice'] : []),
    ...(t.reference ? [t.reference] : []),
  ].join(' · ')
}

export const transferDay = (t: Pick<TransferItem, 'date'>): string => t.date ? day(t.date) : 'No date'

/** What the transfers already sorted were counted as, for one folded line: "6 income from side work, 1 not income". */
export function sortedWords(group: Pick<TransferGroup, 'transfers'>): string {
  const done = group.transfers.filter(t => t.what !== null)
  return (['side', 'job', 'none'] as const).flatMap((what) => {
    const n = done.filter(t => t.what === what).length
    return n ? [`${n} ${WHAT_LABEL[what].toLowerCase()}`] : []
  }).join(', ')
}
