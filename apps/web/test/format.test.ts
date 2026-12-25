import { describe, expect, it } from 'vitest'
import { day, rm, rmAbout, senFromInput } from '../app/utils/format'

describe('amounts people type', () => {
  it.each([['1,250.50', 125050], ['RM 90', 9000], ['0', 0], ['12.5', 1250], ['1.', 100], ['0.07', 7], ['', null], [' ', null]])('reads %j', (text, sen) => {
    expect(senFromInput(text)).toBe(sen)
  })
  it.each(['abc', '-5', '1.234', '1.2.3', '12e3'])('refuses %j', text => expect(senFromInput(text)).toBeUndefined())
})

describe('amounts shown', () => {
  it('shows cents only when there are some', () => {
    expect([rm(125000), rm(125050), rm(-900), rmAbout(125050)]).toEqual(['RM 1,250', 'RM 1,250.50', '−RM 9', 'RM 1,251'])
  })
  it('keeps the date whatever the time zone', () => expect(day('2026-01-01')).toBe('1 Jan 2026'))
})
