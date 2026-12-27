/** Everyday spending people forget to claim, commonest first. */
export const oftenPaid: { code: string, label: string }[] = [
  { code: 'INSURANCE_EDU_MEDICAL', label: 'Medical card or medical insurance' },
  { code: 'LIFESTYLE', label: 'Phone, computer, books or home internet' },
  { code: 'LIFESTYLE_SPORTS', label: 'Gym or sports' },
  { code: 'MEDICAL_CHECKUP', label: 'Medical check-up' },
  { code: 'MEDICAL_DENTAL', label: 'Dentist' },
  { code: 'PARENTS_MEDICAL', label: 'Medical costs for your parents' },
]
export const savings: { code: string, label: string, catch: string }[] = [
  { code: 'PRS_ANNUITY', label: 'Private retirement scheme', catch: 'Mostly locked until you are 55.' },
  { code: 'EPF_VOLUNTARY', label: 'Extra EPF', catch: 'Mostly locked until you are 55.' },
  { code: 'SSPN', label: 'SSPN education savings', catch: 'Money you take out in the same year is subtracted, unless it pays for a child’s diploma or degree.' },
]
