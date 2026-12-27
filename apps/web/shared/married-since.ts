/** What is wrong with the year of a marriage as typed, in words for the person, or null. It can be long before the first year with tax rules. */
export function marriedSinceProblem(typed: string, thisYear: number): string | null {
  if (!/^(19|20)\d{2}$/.test(typed)) return 'Enter the year as four digits, such as 2019.'
  return Number(typed) > thisYear ? `${typed} has not come yet.` : null
}

/** “Single” means never married, so it cannot be the answer for a year since the marriage. */
export const singleSinceMarriage = (status: string | null | undefined, year: number, marriedSince: number | null): boolean =>
  status === 'single' && marriedSince !== null && year >= marriedSince
