import { TRAVEL_LEVY, claimants, findRelief, type Claimant, type Predicate, type RuleSet } from '@relio/tax-rules'
import type { Dependent, Missing, YearInput } from './types'

/** `value` null means it cannot be decided until `missing` is answered. */
export interface Verdict { value: boolean | null, missing: Missing[] }

export interface Subject {
  code: string
  claimant: Claimant | null
  /** `unspecified`: a claim that has not said which child. `none`: there is no such child. */
  dependent: Dependent | 'unspecified' | 'none'
}

const yes: Verdict = { value: true, missing: [] }
const no: Verdict = { value: false, missing: [] }
const ask = (...missing: Missing[]): Verdict => ({ value: null, missing })
const known = (value: boolean): Verdict => (value ? yes : no)

export function ageAtYearEnd(birthDate: string, year: number): number {
  return year - Number(birthDate.slice(0, 4))
}

export function isUnderAgeInYear(birthDate: string, age: number, year: number): boolean {
  const birthday = `${Number(birthDate.slice(0, 4)) + age}${birthDate.slice(4)}`
  return birthday > `${year}-01-01`
}

function onDependent(subject: Subject, test: (d: Dependent) => Verdict): Verdict {
  if (subject.dependent === 'none') return no
  if (subject.dependent === 'unspecified') return ask({ key: 'dependent' })
  return test(subject.dependent)
}

export function evaluate(p: Predicate, input: YearInput, subject: Subject): Verdict {
  const { year } = input
  switch (p.op) {
    case 'all':
    case 'any': {
      const decisive = p.op === 'any'
      const parts = p.of.map(q => evaluate(q, input, subject))
      if (parts.some(v => v.value === decisive)) return known(decisive)
      const open = parts.filter(v => v.value === null)
      return open.length ? ask(...uniqueMissing(open.flatMap(v => v.missing))) : known(!decisive)
    }
    case 'fact': {
      const answer = input.facts[p.key]
      return answer === null ? ask({ key: p.key }) : known(answer === p.is)
    }
    case 'maritalStatus':
      return input.maritalStatus === null ? ask({ key: 'maritalStatus' }) : known(p.in.includes(input.maritalStatus))
    case 'jointAssessment':
      return known(input.joint)
    case 'gender':
      return input.gender === null ? ask({ key: 'gender' }) : known(input.gender === p.is)
    case 'claimant':
      if (subject.claimant === null) return ask({ key: 'claimant' })
      if (!p.in.includes(subject.claimant)) return no
      if (subject.claimant !== 'spouse') return yes
      return input.maritalStatus === null ? ask({ key: 'maritalStatus' }) : known(input.maritalStatus === 'married')
    case 'dependentAge':
      return onDependent(subject, (d) => {
        if (d.birthDate === null) return ask({ key: 'birthDate', dependentId: d.id })
        const age = ageAtYearEnd(d.birthDate, year)
        return known(age >= (p.min ?? 0) && age <= (p.max ?? Infinity))
      })
    case 'dependentUnderAgeInYear':
      return onDependent(subject, (d) => {
        if (d.birthDate === null) return ask({ key: 'birthDate', dependentId: d.id })
        return known(ageAtYearEnd(d.birthDate, year) >= 0 && isUnderAgeInYear(d.birthDate, p.age, year))
      })
    case 'dependentEducation':
      return onDependent(subject, d => d.education === null
        ? ask({ key: 'education', dependentId: d.id })
        : known(p.in.includes(d.education)))
    case 'dependentFact':
      return onDependent(subject, (d) => {
        const answer = d[p.key]
        return answer === null ? ask({ key: p.key, dependentId: d.id }) : known(answer === p.is)
      })
    case 'onceEveryYears': {
      const claimed = input.history[subject.code]
      if (!claimed) return ask({ key: 'history', code: subject.code })
      return known(!claimed.some(y => y < year && y > year - p.years))
    }
    case 'onceBetween': {
      if (year < p.from || year > p.to) return no
      const claimed = input.history[subject.code]
      if (!claimed) return year === p.from ? yes : ask({ key: 'history', code: subject.code })
      return known(!claimed.some(y => y < year && y >= p.from))
    }
    case 'housingInterest': {
      const { agreementDate: signed, firstInterestYear: first } = input.property
      if (signed !== null && (signed < p.signedFrom || signed > p.signedTo)) return no
      if (first !== null && (year < first || year >= first + p.years)) return no
      const missing: Missing[] = []
      if (signed === null) missing.push({ key: 'agreementDate' })
      if (first === null) missing.push({ key: 'firstInterestYear' })
      return missing.length ? ask(...missing) : yes
    }
  }
}

/** Whether claims in earlier years can stop this one from counting. */
export function dependsOnHistory(rules: RuleSet, code: string): boolean {
  const limited = (p: Predicate): boolean =>
    p.op === 'all' || p.op === 'any' ? p.of.some(limited) : p.op === 'onceEveryYears' || p.op === 'onceBetween'
  const eligibility = findRelief(rules, code)?.eligibility
  return code === TRAVEL_LEVY || (eligibility !== undefined && limited(eligibility))
}

/** Whether anyone in this household could qualify, before any claim is made. */
export function couldQualify(p: Predicate | undefined, input: YearInput, code: string): Verdict {
  if (!p) return yes
  const subjects = claimants.flatMap((claimant): Subject[] =>
    claimant === 'child' && input.dependents.length
      ? input.dependents.map(dependent => ({ code, claimant, dependent }))
      : [{ code, claimant, dependent: 'none' }])
  const verdicts = subjects.map(s => evaluate(p, input, s))
  if (verdicts.some(v => v.value === true)) return yes
  const open = verdicts.filter(v => v.value === null)
  return open.length ? ask(...uniqueMissing(open.flatMap(v => v.missing))) : no
}

export function uniqueMissing(list: Missing[]): Missing[] {
  const seen = new Set<string>()
  return list.filter((m) => {
    const key = `${m.key}|${m.dependentId ?? ''}|${m.code ?? ''}`
    return seen.has(key) ? false : (seen.add(key), true)
  })
}
