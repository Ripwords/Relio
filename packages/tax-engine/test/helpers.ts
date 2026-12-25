import { rulesFor, type RuleSet } from '@relio/tax-rules'
import { emptyFacts, type Claim, type Dependent, type ReliefResult, type YearInput, type Assessment } from '../src/index'

export const RM = (n: number): number => Math.round(n * 100)

export function rules(year: number): RuleSet {
  const found = rulesFor(year)
  if (!found) throw new Error(`no rules for ${year}`)
  return found
}

export function person(year: number, salary: number, over: Partial<YearInput> = {}): YearInput {
  return {
    year,
    income: { employmentSen: RM(salary), businessSen: 0, otherSen: 0 },
    maritalStatus: 'single',
    gender: 'female',
    joint: false,
    facts: { ...emptyFacts(), selfIsDisabled: false, isCitizen: true },
    property: { priceSen: null, agreementDate: null, firstInterestYear: null, sharePercent: 100 },
    dependents: [],
    history: {},
    claims: [],
    ...over,
  }
}

export function child(id: string, birthDate: string, over: Partial<Dependent> = {}): Dependent {
  return { id, birthDate, education: 'none', isDisabled: false, isMarried: false, incomeExceedsRelief: false, sharePercent: 100, ...over }
}

let next = 0
export function claim(code: string, amount: number, over: Partial<Claim> = {}): Claim {
  return { id: `c${next++}`, code, amountSen: RM(amount), claimant: 'self', dependentId: null, ...over }
}

export function relief(result: Assessment, code: string): ReliefResult {
  const walk = (list: ReliefResult[]): ReliefResult | undefined => {
    for (const r of list) {
      if (r.code === code) return r
      const inner = walk(r.children)
      if (inner) return inner
    }
    return undefined
  }
  const found = walk(result.reliefs)
  if (!found) throw new Error(`no relief ${code}`)
  return found
}
