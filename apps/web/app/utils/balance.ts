import { rmAbout } from './format'

/** What monthly tax deductions leave to pay or get back, without picking a side the figures do not settle. */
export function balanceText({ lowSen, highSen }: { lowSen: number, highSen: number }): string {
  const between = (a: number, b: number): string => rmAbout(a) === rmAbout(b) ? rmAbout(b) : `${rmAbout(a)} to ${rmAbout(b)}`
  if (lowSen < 0 && highSen > 0) return `After your monthly tax deductions, this could be a refund of about ${rmAbout(-lowSen)} or about ${rmAbout(highSen)} left to pay.`
  if (lowSen < 0) return `Your monthly tax deductions cover this. Refund of about ${between(-highSen, -lowSen)}.`
  if (highSen > 0) return `After your monthly tax deductions, about ${between(lowSen, highSen)} is left to pay.`
  return 'Your monthly tax deductions cover this exactly.'
}
