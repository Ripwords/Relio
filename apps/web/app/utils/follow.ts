/** Where the last question and its reply start, measured from the top of the window. */
export interface Exchange { question: number, reply: number }

const MARGIN = 16

/**
 * How far down to scroll for the latest reply: to the end of the page, but not past the question it answers.
 * A question that would fill much of the window gives way to its reply.
 */
export function followTo({ question, reply }: Exchange, scrollY: number, windowHeight: number, end: number): number {
  const start = Math.max(question - MARGIN, reply - windowHeight * 0.4)
  return Math.max(0, Math.min(end, scrollY + start))
}
