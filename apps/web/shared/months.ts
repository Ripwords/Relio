/** "March", for 3. Empty for anything that is not a month. */
const NAMES = Array.from({ length: 12 }, (_, i) => new Intl.DateTimeFormat('en-MY', { month: 'long', timeZone: 'UTC' }).format(new Date(Date.UTC(2000, i, 1))))
export const monthName = (month: number): string => NAMES[month - 1] ?? ''
