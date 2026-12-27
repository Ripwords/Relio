import { expect, it } from 'vitest'
import { filedByYear, filedElsewhere } from '../shared/filed'

it('says which year files went to', () => {
  expect(filedElsewhere([])).toBeNull()
  expect(filedElsewhere([2025])).toBe('1 file is from 2025, so it is in your 2025 records.')
  expect(filedElsewhere([2025, 2025])).toBe('2 files are from 2025, so they are in your 2025 records.')
  expect(filedElsewhere([2025, 2024, 2025])).toBe('3 files are from 2024 and 2025. Each is in the records for its own year.')
})

it('says how many files went to each year, unless all are in this year', () => {
  expect(filedByYear([], 2026)).toBeNull()
  expect(filedByYear([2026, 2026], 2026)).toBeNull()
  expect(filedByYear([2025], 2026)).toBe('1 file to 2025.')
  expect(filedByYear([2025, 2025], 2026)).toBe('2 files to 2025.')
  expect(filedByYear([2026, 2025, 2026, 2024, 2026], 2026)).toBe('1 file to 2024, 1 to 2025, 3 to 2026.')
  expect(filedByYear([...Array<number>(12).fill(2025), ...Array<number>(30).fill(2026)], 2026)).toBe('12 files to 2025, 30 to 2026.')
})
