import { describe, expect, it } from 'vitest'
import { payFigures, payWhat } from '../app/utils/payslip'

const slip = { form: 'payslip', period: '2025-12', year: 2025, employer: 'Contoso Sdn Bhd', grossSen: 7000_00, pcbSen: 317_50, epfSen: 770_00, socsoSen: 41_65 } as const

describe('a payslip in words', () => {
  it('says which month it is for, with the year only when the date beside it is from another one', () => {
    expect(payWhat(slip, '2025-12-31')).toBe('Payslip for December')
    expect(payWhat(slip, '2026-01-05')).toBe('Payslip for December 2025')
    expect(payWhat(slip, null)).toBe('Payslip for December 2025')
    expect(payWhat({ ...slip, period: null }, '2025-12-31')).toBe('Payslip')
  })
  it('names a yearly statement by its year', () => {
    expect(payWhat({ ...slip, form: 'EA', period: null }, '2026-02-20')).toBe('EA form for 2025')
    expect(payWhat({ ...slip, form: 'other', period: null }, '2026-02-20')).toBe('Pay statement')
  })
  it('lists what was taken from the pay, each amount in one piece, and leaves out what is not known', () => {
    expect(payFigures(slip)).toEqual(['tax RM\u00A0317.50', 'EPF RM\u00A0770', 'SOCSO RM\u00A041.65'])
    expect(payFigures({ ...slip, pcbSen: 0, epfSen: null })).toEqual(['tax RM\u00A00', 'SOCSO RM\u00A041.65'])
  })
})
