/** Says where files went that are not from the year they were added to. Null when there are none. */
export function filedElsewhere(years: number[]): string | null {
  const [first] = years
  if (first === undefined) return null
  const names = [...new Set(years)].sort((a, b) => a - b)
  if (years.length === 1) return `1 file is from ${first}, so it is in your ${first} records.`
  return names.length === 1 ? `${years.length} files are from ${first}, so they are in your ${first} records.` : `${years.length} files are from ${new Intl.ListFormat('en').format(names.map(String))}. Each is in the records for its own year.`
}

/** Says how many files went to each year's records. Null when all are in this year, where nobody needs telling. */
export function filedByYear(years: number[], thisYear: number): string | null {
  if (years.every(year => year === thisYear)) return null
  const counts = [...Map.groupBy(years, year => year)].sort(([a], [b]) => a - b).map(([year, own]) => [own.length, year] as const)
  return `${counts.map(([n, year], i) => `${i ? n : `${n} ${n === 1 ? 'file' : 'files'}`} to ${year}`).join(', ')}.`
}
