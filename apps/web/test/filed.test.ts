import { expect, it } from 'vitest'
import { filedElsewhere } from '../shared/filed'

it('says which year files went to', () => {
  expect(filedElsewhere([])).toBeNull()
  expect(filedElsewhere([2025])).toBe('1 file is from 2025, so it is in your 2025 records.')
  expect(filedElsewhere([2025, 2025])).toBe('2 files are from 2025, so they are in your 2025 records.')
  expect(filedElsewhere([2025, 2024, 2025])).toBe('3 files are from 2024 and 2025. Each is in the records for its own year.')
})
