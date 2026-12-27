import type { EducationLevel, FactKey, MaritalStatus } from '@relio/tax-rules'
import type { Condition } from '../../shared/rules'
import { day } from './format'
import { educationItems, maritalItems } from './labels'

export type ConditionPart = Condition[number]
export type ConditionKind = Exclude<ConditionPart['op'], 'claimant'>
export type ChildFact = Extract<ConditionPart, { op: 'dependentFact' }>['key']

export const conditionLabels: Record<ConditionKind, string> = {
  onceEveryYears: 'Once every few years',
  onceBetween: 'Once in a period',
  maritalStatus: 'Marital status',
  gender: 'Women or men only',
  fact: 'Something about you',
  jointAssessment: 'Filing together',
  housingInterest: 'When the home was bought',
  dependentAge: 'The child’s age',
  dependentUnderAgeInYear: 'A child under an age',
  dependentEducation: 'What the child is studying',
  dependentFact: 'Something about the child',
}
const conditionKinds = Object.keys(conditionLabels) as ConditionKind[]
const aboutChild = (kind: ConditionKind): boolean => kind.startsWith('dependent')
export const generalConditions = conditionKinds.filter(k => !aboutChild(k))
export const childConditions = conditionKinds.filter(aboutChild)

const factNames: Record<FactKey, string> = {
  isCitizen: 'You are a Malaysian citizen',
  selfIsDisabled: 'You are registered as disabled',
  spouseIsDisabled: 'Your spouse is registered as disabled',
  spouseHasIncome: 'Your spouse had income',
  livedWithSpouseAllYear: 'You lived with your spouse all year',
  propertyIsFirstHome: 'It is your first home',
  propertyIsRentedOut: 'You rented the home out',
}
const childFactNames: Record<ChildFact, string> = {
  isDisabled: 'Registered as disabled', isMarried: 'Married', incomeExceedsRelief: 'Earns more than the relief',
}
const items = <T extends string>(names: Record<T, string>): { label: string, value: T }[] =>
  (Object.keys(names) as T[]).map(value => ({ label: names[value], value }))
export const factItems = items(factNames)
export const childFactItems = items(childFactNames)
export const mustBeItems = [{ label: 'Must be true', value: 'yes' }, { label: 'Must not be true', value: 'no' }]

/** A new condition starts complete, so it can be saved as it is or changed. */
export function newCondition(kind: ConditionKind, year: number): ConditionPart {
  switch (kind) {
    case 'onceEveryYears': return { op: kind, years: 2 }
    case 'onceBetween': return { op: kind, from: year, to: year + 1 }
    case 'maritalStatus': return { op: kind, in: ['married'] }
    case 'gender': return { op: kind, is: 'female' }
    case 'fact': return { op: kind, key: 'isCitizen', is: true }
    case 'jointAssessment': return { op: kind }
    case 'housingInterest': return { op: kind, signedFrom: `${year}-01-01`, signedTo: `${year}-12-31`, years: 3 }
    case 'dependentAge': return { op: kind, max: 18 }
    case 'dependentUnderAgeInYear': return { op: kind, age: 18 }
    case 'dependentEducation': return { op: kind, in: ['preTertiary'] }
    case 'dependentFact': return { op: kind, key: 'isMarried', is: false }
  }
}

/** Why a condition cannot be saved yet, or null. */
export function conditionGap(condition: Condition): string | null {
  const [part] = condition
  if (!part || condition.length > 1) return null
  if ('in' in part && !part.in.length) return 'Tick at least one.'
  if (part.op === 'dependentAge' && part.min === undefined && part.max === undefined) return 'Enter at least one age.'
  return null
}

const inOrder = <T extends string>(all: { value: T }[], chosen: readonly string[]): T[] => all.map(i => i.value).filter(v => chosen.includes(v))
export const maritalChoice = (chosen: readonly string[]): MaritalStatus[] => inOrder(maritalItems, chosen)
export const educationChoice = (chosen: readonly string[]): EducationLevel[] => inOrder(educationItems, chosen)

export const sentence = (words: string): string => `${words.charAt(0).toUpperCase()}${words.slice(1)}`

/** Keeps RM on the same line as its amount. */
export const keepAmounts = (words: string): string => words.replaceAll('RM ', 'RM\u00A0')

/** Why a page of rules could not be shown. A failure inside the server has nothing useful to say. */
export const loadProblem = ({ statusCode, statusMessage }: { statusCode?: number, statusMessage?: string }): string =>
  statusCode !== 500 && statusMessage ? statusMessage : 'Something went wrong. Try again.'

/**
 * The line under News for a year whose rules are not law yet, as the words before and after the link to LHDN's Budget page.
 * Once the page has gone unread for a month, Relio can no longer be relied on to see the Act, so the line asks the person to look.
 */
export function lawWaiting(year: number, act: string, watch: { state: 'ok' | 'refused' | 'failed' | null, checkedOn: string | null, blind: boolean } | null): { before: string, after: string } {
  const lead = `The ${year} rules are not law yet.`
  if (watch?.blind) {
    return {
      before: `${lead} Relio has not been able to read `,
      after: ` ${watch.checkedOn ? `since ${day(watch.checkedOn)}` : 'for a month'}. Look for ${act} there yourself. If it is listed, update Relio to get the confirmed rules.`,
    }
  }
  const status = !watch?.state ? ''
    : watch.state === 'ok' ? watch.checkedOn ? ` Last checked ${day(watch.checkedOn)}.` : ''
      : ` The last check did not work.${watch.checkedOn ? ` It last worked on ${day(watch.checkedOn)}.` : ''}`
  return { before: `${lead} Every week, Relio looks for ${act} on `, after: ` and treats the rules as law by itself once the Act is there.${status}` }
}
