import { rmAbout } from './format'

/** What tax already paid leaves to pay or get back, without picking a side the figures do not settle. */
export function balanceText({ lowSen, highSen }: { lowSen: number, highSen: number }, paid = { deducted: true, instalments: false }): string {
  const between = (a: number, b: number): string => rmAbout(a) === rmAbout(b) ? rmAbout(b) : `${rmAbout(a)} to ${rmAbout(b)}`
  const what = [...(paid.deducted ? ['monthly tax deductions'] : []), ...(paid.instalments ? ['instalments'] : [])].join(' and ')
  if (lowSen < 0 && highSen > 0) return `After your ${what}, this could be a refund of about ${rmAbout(-lowSen)} or about ${rmAbout(highSen)} left to pay.`
  if (lowSen < 0) return `Your ${what} cover this. Refund of about ${between(-highSen, -lowSen)}.`
  if (highSen > 0) return `After your ${what}, about ${between(lowSen, highSen)} is left to pay.`
  return `Your ${what} cover this exactly.`
}
