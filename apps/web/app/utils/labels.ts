import type { Claimant, DocumentKind, EducationLevel, FactKey, MaritalStatus } from '@relio/tax-rules'

const items = <T extends string>(labels: Record<T, string>): { label: string, value: T }[] =>
  (Object.keys(labels) as T[]).map(value => ({ label: labels[value], value }))

export const maritalLabels: Record<MaritalStatus, string> = { single: 'Single', married: 'Married', divorced: 'Divorced', widowed: 'Widowed' }
export const claimantLabels: Record<Claimant, string> = { self: 'Me', spouse: 'My spouse', child: 'My child', parent: 'My parent', grandparent: 'My grandparent' }
export const educationLabels: Record<EducationLevel, string> = {
  none: 'Not studying', preTertiary: 'School, matriculation or A-levels', tertiaryLocal: 'Diploma or degree in Malaysia', tertiaryOverseas: 'Degree outside Malaysia',
}
export const documentLabels: Record<DocumentKind, string> = {
  officialReceipt: 'Official receipt', medicalCertificate: 'Doctor’s certificate or letter', bankStatement: 'Bank statement', epfStatement: 'EPF statement',
  insuranceStatement: 'Insurance statement for the year', birthDocument: 'Birth certificate', courtOrder: 'Court order or agreement', loanAgreement: 'Loan agreement',
}
export const factQuestions: Record<FactKey, string> = {
  selfIsDisabled: 'Are you registered as disabled with the Welfare Department?',
  spouseIsDisabled: 'Is your spouse registered as disabled with the Welfare Department?',
  spouseHasIncome: 'Did your spouse have any income this year?',
  isCitizen: 'Are you a Malaysian citizen?',
  livedWithSpouseAllYear: 'Did you live with your spouse all year?',
  propertyIsFirstHome: 'Is this the first home you have owned?',
  propertyIsRentedOut: 'Did you rent it out this year?',
}
export const maritalItems = items(maritalLabels)
export const claimantItems = (allowed: readonly Claimant[]) => items(claimantLabels).filter(i => allowed.includes(i.value))
export const educationItems = items(educationLabels)
export const genderItems = [{ label: 'Female', value: 'female' as const }, { label: 'Male', value: 'male' as const }]
