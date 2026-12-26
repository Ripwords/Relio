/** Says where files went that are not from the year they were added to. Null when there are none. */
export function filedElsewhere(years: number[]): string | null {
  const [first] = years
  if (first === undefined) return null
  const names = [...new Set(years)].sort((a, b) => a - b)
  if (years.length === 1) return `1 file is from ${first}, so it is in your ${first} records.`
  return names.length === 1 ? `${years.length} files are from ${first}, so they are in your ${first} records.` : `${years.length} files are from ${new Intl.ListFormat('en').format(names.map(String))}. Each is in the records for its own year.`
}
