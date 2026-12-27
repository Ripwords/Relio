import { assess, compareHousehold, type Assessment, type Claim, type ReliefResult, type YearInput } from '@relio/tax-engine'
import { findRelief, offCodes, type Claimant } from '@relio/tax-rules'
import type { Db } from '../../db/client'
import { counted, dayWords, ringgit } from '../../shared/checks'
import { claimantsFor } from '../../shared/claimants'
import { datedElsewhere, habitFor } from '../../shared/repeat-bills'
import { MIN_SAVING_SEN, MOST_IDEAS, type Idea, type Savings } from '../../shared/savings'
import { oftenPaid, savings as topUps } from '../../shared/year-end'
import { claimantsIn } from './claims'
import { documentsIn } from './documents'
import { getTaxpayer } from './people'
import { repeatHabits } from './repeat-bills'
import { rulesOrRefuse } from './rules'
import { prepare, yearView } from './year'
import { nameInside, overLimits, places } from './year-checks'

const flat = (list: readonly ReliefResult[]): ReliefResult[] => list.flatMap(r => [r, ...flat(r.children)])
const sum = (amounts: readonly (number | null)[]): number => amounts.reduce<number>((n, a) => n + (a ?? 0), 0)
const NOTHING = 'Nothing to spend'

/** An idea, with the claim it would add when it is one, so that several can be worked out together. */
interface Worked { idea: Idea, adds: Claim | null }

/**
 * Lawful ways for one person to pay less tax in one year, most tax saved first. Every saving is the estimate as it stands less the
 * estimate with that one thing done, both from the tax engine: nothing is worked out by a model, and nothing is changed.
 * The estimate it starts from counts the claims still waiting, so room is never offered that a waiting claim will use.
 * A year that is over is never told to spend more: only what the person may already have a document for.
 * A filed year gets nothing, because its figures are with LHDN and only an amended return changes them.
 */
export async function savingsFor(db: Db, personId: string, year: number, today: string): Promise<Savings> {
  const view = await yearView(db, personId, year, today)
  if (view.filed) return { year, ideas: [], togetherSen: null, overlap: false, notes: [`${year} is filed, so nothing is suggested for it. If something was left out, you can amend the return on MyTax.`] }
  const rules = await rulesOrRefuse(db, year)
  const prepared = await prepare(db, personId, year)
  const base = prepared.withSuggested
  const before = assess(rules, base)
  const off = offCodes(rules)
  const over = today > `${year}-12-31`
  const yearEnd = `${year}-12-31`
  const due = view.due
  const reliefs = new Map(flat(before.reliefs).map(r => [r.code, r]))
  const room = (code: string): ReliefResult | null => {
    const relief = reliefs.get(code)
    return relief && !off.has(code) && relief.status !== 'notEligible' && relief.leftSen > 0 ? relief : null
  }

  const placed = places(before.reliefs)
  /** A relief as the room in it is named: a part with the relief it is inside, and a relief with parts as the whole of it. */
  const named = (relief: ReliefResult): string => {
    const place = placed.get(relief.code)
    return place?.limitsInside && !place.inside ? `${relief.name} overall, with limits inside` : nameInside(relief, place)
  }
  /** A sentence that goes on after the name: one that has a comma in it is closed with another. */
  const under = (relief: ReliefResult): string => named(relief).includes(',') ? `${named(relief)},` : named(relief)

  let made = 0
  /** A claim nobody has made, for whoever the relief allows in this household. Null when it allows nobody. */
  const whatIf = (code: string, amountSen: number, who?: { claimant: Claimant | null, childId: string | null }): Claim | null => {
    const rule = claimantsIn(findRelief(rules, code)?.eligibility)
    const { options } = claimantsFor(rule, prepared.household)
    const claimant = who?.claimant ?? (rule ? options.includes('self') ? 'self' : options[0] : 'self')
    if (!claimant) return null
    return { id: `what-if:${made++}`, code, amountSen, claimant, dependentId: claimant === 'child' ? who?.childId ?? prepared.household.children[0]?.id ?? null : null }
  }
  /** What adding these claims takes off the tax. Null when one of them would not count. */
  const saved = (input: YearInput, from: Assessment, adds: Claim[]): number | null => {
    const after = assess(rules, { ...input, claims: [...input.claims, ...adds] })
    return adds.every(add => after.claims.find(c => c.id === add.id)?.status === 'counted') ? from.taxSen - after.taxSen : null
  }
  const worked: Worked[] = []
  /** What is worth saying though it saves nothing. */
  const said: string[] = []
  const claimIdea = (adds: Claim | null, idea: Omit<Idea, 'savesSen'>): void => {
    const savesSen = adds && saved(base, before, [adds])
    if (adds && savesSen) worked.push({ adds, idea: { ...idea, savesSen } })
  }

  const waiting = prepared.claims.filter(c => c.status === 'suggested')
  if (waiting.length) {
    const ids = new Set(waiting.map(c => c.id))
    const savesSen = assess(rules, { ...base, claims: base.claims.filter(c => !ids.has(c.id)) }).taxSen - before.taxSen
    worked.push({ adds: null, idea: {
      kind: 'confirmSuggestions', title: 'Confirm your suggested claims', savesSen,
      detail: `${counted(waiting.length, 'suggested claim')}, ${ringgit(sum(waiting.map(c => c.amountSen)))}${waiting.length > 1 ? ' in all' : ''}, ${waiting.length === 1 ? 'does' : 'do'} not count until you confirm ${waiting.length === 1 ? 'it' : 'them'}.`,
      needs: NOTHING, needsSen: 0, by: due, action: { label: 'Confirm on Home', to: '/' },
    } })
  }

  const kept = await documentsIn(db, personId, year)
  for (const habit of await repeatHabits(db, personId, year)) {
    const relief = room(habit.code)
    const bills = kept.filter(d => habitFor(d, [habit]) && d.totalSen && datedElsewhere(d) === null)
    const [first] = bills
    if (!relief || !first) continue
    const amountSen = sum(bills.map(d => d.totalSen))
    claimIdea(whatIf(habit.code, amountSen, habit.claimant ? habit : undefined), {
      kind: 'unclaimedBills', title: 'Claim bills already in Records',
      // Bills that come to more than the room are not all worth claiming.
      detail: `${bills.length} ${first.issuer?.name ?? ''} ${bills.length === 1 ? 'bill' : 'bills'}, ${ringgit(amountSen)}${bills.length > 1 ? ' in all' : ''}, ${bills.length === 1 ? 'fits' : 'fit'} ${named(relief)}${amountSen > relief.leftSen ? `, which has ${ringgit(relief.leftSen)} left` : ''}.`,
      needs: NOTHING, needsSen: 0, by: due, action: { label: 'Claim them in Records', to: '/records?show=needs' },
    })
  }

  for (const { code, label } of oftenPaid) {
    const relief = room(code)
    if (!relief) continue
    const action = { label: 'Add it as a claim', to: `/add?change=claim&relief=${code}` }
    if (over) {
      claimIdea(whatIf(code, relief.leftSen), {
        kind: 'mayHave', title: label, detail: `If you paid for this in ${year} and kept the receipt, up to ${ringgit(relief.leftSen)} counts under ${named(relief)}.`,
        needs: `A receipt dated ${year} that is not in Records yet`, needsSen: null, by: due, action,
      })
    }
    else {
      claimIdea(whatIf(code, relief.leftSen), {
        kind: 'roomLeft', title: label, detail: `${ringgit(relief.leftSen)} more counts under ${under(relief)} if you pay it by ${dayWords(yearEnd)}.`,
        needs: `Spend up to ${ringgit(relief.leftSen)} and keep the receipt`, needsSen: relief.leftSen, by: yearEnd, action,
      })
    }
  }
  // Money put away after the year ended belongs to the next year.
  for (const { code, label, catch: lock } of over ? [] : topUps) {
    const relief = room(code)
    if (!relief || (code === 'SSPN' && !view.children.length)) continue
    claimIdea(whatIf(code, relief.leftSen), {
      kind: 'topUp', title: label, detail: `${ringgit(relief.leftSen)} more counts if you put it in by ${dayWords(yearEnd)}. ${lock}`,
      needs: `Put in up to ${ringgit(relief.leftSen)}`, needsSen: relief.leftSen, by: yearEnd, action: { label: 'Add it as a claim', to: `/add?change=claim&relief=${code}` },
    })
  }

  const person = await getTaxpayer(db, personId)
  if (person.spouseId && prepared.answers.maritalStatus === 'married') {
    const spouse = await getTaxpayer(db, person.spouseId)
    const other = await prepare(db, spouse.id, year)
    // Compared in the same order as the Year page, so the two never disagree.
    const mineIsA = personId < spouse.id
    const result = mineIsA ? compareHousehold(rules, prepared.input, other.input) : compareHousehold(rules, other.input, prepared.input)
    const me = mineIsA ? 'a' : 'b'
    const nameOf = (who: 'a' | 'b'): string => who === me ? person.name : spouse.name
    const household = (idea: Omit<Idea, 'needsSen' | 'by'>): void => { worked.push({ adds: null, idea: { ...idea, needsSen: null, by: due } }) }

    if (result.best.kind === 'joint' && result.joint.available === true) {
      const jointSen = Math.min(result.joint.underASen, result.joint.underBSen)
      household({
        kind: 'jointReturn', title: 'File one joint return', savesSen: result.separate.totalSen - jointSen,
        detail: `One return under ${nameOf(result.best.under)} comes to ${ringgit(jointSen)} for you both. Two returns come to ${ringgit(result.separate.totalSen)}.`,
        needs: 'Choose joint assessment when you both file', action: { label: 'See the figures', to: '/year#file' },
      })
    }
    else if (result.joint.available === true) {
      // Asked "joint or separate?", the answer is on the list even when nothing changes.
      said.push(`Two separate returns come to ${ringgit(result.separate.totalSen)} for you both, and one joint return to ${ringgit(Math.min(result.joint.underASen, result.joint.underBSen))}, so separate is lower.`)
    }
    const moves = Object.entries(result.moves)
    const [move] = moves
    if (move) {
      const child = view.children.find(c => c.id === move[0])?.name ?? 'A child'
      household({
        kind: 'childClaim', title: 'Change who claims a child', savesSen: result.currentSen - result.separate.totalSen,
        detail: `${child} claimed in full by ${nameOf(move[1])}${moves.length > 1 ? `, and ${counted(moves.length - 1, 'more change')} like it,` : ''} gives the lowest tax for you both.`,
        needs: 'Change the share on Year', action: { label: 'Open your details', to: '/year#details' },
      })
    }
    for (const better of result.betterClaims) {
      const name = findRelief(rules, better.code)?.name ?? better.code
      const mine = better.to === me
      household({
        kind: 'spouseClaims', title: mine ? 'Claim a relief your spouse claims' : 'Let your spouse claim a relief', savesSen: better.savingSen,
        detail: mine ? `${name} takes more tax off your return than off ${spouse.name}’s.` : `${name} takes more tax off ${spouse.name}’s return than off yours.`,
        needs: mine ? 'Only if you paid for it' : `Only if ${spouse.name} paid for it`, action: { label: 'See it on Year', to: '/year' },
      })
    }
    // What is over a limit here counts for nothing, and may count on the other return, for whoever it was for.
    const theirs = assess(rules, other.withSuggested)
    for (const { relief, excessSen } of overLimits(assess(rules, prepared.input))) {
      const paid = prepared.claims.find(c => c.status === 'confirmed' && c.code === relief.code)
      if (!paid) continue
      const claimant = paid.claimant === 'self' ? 'spouse' : paid.claimant === 'spouse' ? 'self' : paid.claimant
      const add: Claim = { id: `what-if:${made++}`, code: relief.code, amountSen: excessSen, claimant, dependentId: paid.childId }
      const savesSen = saved(other.withSuggested, theirs, [add])
      if (!savesSen) continue
      household({
        kind: 'excessToSpouse', title: 'Move what is over a limit', savesSen,
        detail: `${ringgit(excessSen)} of ${relief.name} is over your limit and would count on ${spouse.name}’s return.`,
        needs: `Only if ${spouse.name} paid for that part`, action: { label: 'See it on Year', to: '/year' },
      })
    }
  }

  const worth = worked.filter(w => w.idea.savesSen >= MIN_SAVING_SEN).sort((a, b) => b.idea.savesSen - a.idea.savesSen)
  // What costs nothing is never cut to make room for something to buy.
  const buys = (w: Worked): boolean => w.idea.kind === 'roomLeft' || w.idea.kind === 'topUp' || w.idea.kind === 'mayHave'
  const free = worth.filter(w => !buys(w))
  const rest = worth.filter(buys).slice(0, Math.max(0, MOST_IDEAS - free.length))
  const shown = worth.filter(w => free.includes(w) || rest.includes(w))
  const ideas = shown.map(w => w.idea)
  // Different ways to split one household cannot be done together, so they have no total.
  const apart = shown.some(w => !w.adds && w.idea.kind !== 'confirmSuggestions')
  const adds = shown.flatMap(w => w.adds ?? [])
  const all = sum(shown.filter(w => w.idea.kind === 'confirmSuggestions').map(w => w.idea.savesSen)) + (adds.length ? saved(base, before, adds) ?? 0 : 0)
  const togetherSen = !ideas.length || apart ? null : all
  const notes = [...said]
  if (!over && view.asideSen >= MIN_SAVING_SEN) notes.push(`About ${ringgit(Math.round(view.asideSen / 100) * 100)} of your estimated tax is on income no tax is taken from. Keep it aside.`)
  return { year, ideas, togetherSen, overlap: ideas.length > 1 && (apart || togetherSen !== sum(ideas.map(i => i.savesSen))), notes }
}
