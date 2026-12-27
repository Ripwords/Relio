/** What side work is, as the person chose it. Relio never works this out for them. */
export type SideWork = 'oneOff' | 'ongoing' | 'business'

/** How the choice is kept: whether the work goes on, and, only when it does, whether it is a business. */
export interface SideFlags { isRegular: boolean | null, isBusiness: boolean | null }
type Side = SideFlags & { kind: string }

/** How the person is paid for it. `job` is not side work at all: the entry becomes a job. */
export type PaidHow = SideWork | 'job'

/** Asked by how the money is paid, not by how often. The last one is there because the choice is the person's. */
export const PAID_HOW: { value: PaidHow, label: string, description: string }[] = [
  { value: 'job', label: 'On a payroll', description: 'The payer gives me payslips or an EA form. This is a job: employment income, Form BE.' },
  { value: 'business', label: 'As a freelancer, gig worker, seller or agent', description: 'I invoice, or get paid per job or commission. Business income, Form B. A loss comes off other income.' },
  { value: 'oneOff', label: 'A one-off or occasional payment', description: 'Not work I carry on. Other income, Form BE.' },
  { value: 'ongoing', label: 'Ongoing work that I do not treat as a business', description: 'Other income, Form BE.' },
]
export const PAID_HOW_HELP = 'LHDN’s guidance puts freelance, gig and commission work on Form B, and payroll work with an EA form on Form BE. Relio follows your answer. Ask LHDN or a tax agent if unsure.'
/** What an entry is called once its kind is chosen. */
export const SIDE_WORK_NAME: Record<SideWork, string> = { oneOff: 'One-off work', ongoing: 'Ongoing work, not a business', business: 'Business' }

/** Null until the person has chosen. Work recorded as regular before the choice existed was never asked whether it is a business. */
export const sideWorkOf = ({ isRegular, isBusiness }: SideFlags): SideWork | null =>
  isRegular === false ? 'oneOff' : isRegular === null || isBusiness === null ? null : isBusiness ? 'business' : 'ongoing'

export const sideFlags = (work: SideWork): { isRegular: boolean, isBusiness: boolean | null } =>
  work === 'oneOff' ? { isRegular: false, isBusiness: null } : { isRegular: true, isBusiness: work === 'business' }

/** Side work the person marked as a business. Only this puts a year on Form B. */
export const isBusiness = (s: Side): boolean => s.kind === 'side' && sideWorkOf(s) === 'business'

/** Side work whose kind was never chosen, so the form of its year is open. */
export const isUnsorted = (s: Side): boolean => s.kind === 'side' && sideWorkOf(s) === null

/**
 * Whose total is business income and whose loss comes off other income: a business, and ongoing work recorded before
 * the choice existed, which keeps the figures it had until its question is answered.
 */
export const countsAsBusiness = (s: Side): boolean => s.kind === 'side' && s.isRegular === true && s.isBusiness !== false

/** The form as it can be named: both while an entry leaves it open. */
export const formWords = ({ form, formOpen }: { form: 'BE' | 'B', formOpen: unknown }): string => formOpen ? 'Form BE or Form B' : `Form ${form}`
