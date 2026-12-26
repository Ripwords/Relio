import { describe, expect, it } from 'vitest'
import { balanceText } from '../app/utils/balance'
import { RM } from './db'

const text = (low: number, high: number): string => balanceText({ lowSen: RM(low), highSen: RM(high) }).replaceAll('\u00A0', ' ')

describe('what is left after monthly tax deductions', () => {
  it('gives one figure when both ends agree', () => {
    expect(text(385, 385)).toBe('After your monthly tax deductions, about RM 385 is left to pay.')
    expect(text(-441, -441)).toBe('Your monthly tax deductions cover this. Refund of about RM 441.')
    expect(text(0, 0)).toBe('Your monthly tax deductions cover this exactly.')
  })
  it('gives both ends when the direction is the same', () => {
    expect(text(100, 385)).toBe('After your monthly tax deductions, about RM 100 to RM 385 is left to pay.')
    expect(text(-441, -20)).toBe('Your monthly tax deductions cover this. Refund of about RM 20 to RM 441.')
  })
  it('names what was paid', () => {
    const paid = (deducted: boolean, instalments: boolean) => balanceText({ lowSen: RM(385), highSen: RM(385) }, { deducted, instalments }).replaceAll('\u00A0', ' ')
    expect(paid(true, true)).toBe('After your monthly tax deductions and instalments, about RM 385 is left to pay.')
    expect(paid(false, true)).toBe('After your instalments, about RM 385 is left to pay.')
  })
  it('never picks a side when it could go either way', () => {
    expect(text(-441, 385)).toBe('After your monthly tax deductions, this could be a refund of about RM 441 or about RM 385 left to pay.')
  })
})
