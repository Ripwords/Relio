/** Several photos come in one request, so all of them have a limit as well as each one. */
export const MAX_SHARE_BYTES = 100 * 1024 * 1024
export const MAX_SHARE_FILES = 50

const files = (n: number): string => n === 1 ? 'One file' : `${n} files`

/** Why files from a share are not in Relio, in the words shown for each. */
export const notSaved = {
  type: n => `${files(n)} could not be kept. Relio takes photos (JPEG, PNG or HEIC) and PDFs.`,
  large: n => `${files(n)} could not be kept. Each must be 25 MB or smaller.`,
  many: n => `${files(n)} did not fit. Share up to ${MAX_SHARE_FILES} at a time.`,
  together: () => 'The files are too large to send together. Share fewer at a time.',
  failed: n => `${files(n)} could not be saved. Share again.`,
  nobody: () => 'Relio is not set up yet. Open Home to start, then share again.',
} satisfies Record<string, (n: number) => string>

export type NotSaved = keyof typeof notSaved
export const NOT_SAVED = Object.keys(notSaved) as NotSaved[]

/** What came of a share. The page's address carries it, without file names, so a reload does not send the files again. */
export interface Shared { saved: string[], had: string[], refused: Partial<Record<NotSaved, number>> }

export function sharePath({ saved, had, refused }: Shared): string {
  const query = new URLSearchParams()
  if (saved.length) query.set('saved', saved.join(','))
  if (had.length) query.set('had', had.join(','))
  for (const reason of NOT_SAVED) if (refused[reason]) query.set(reason, String(refused[reason]))
  return `/share?${query.toString().replaceAll('%2C', ',')}`
}

const ID = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/
const idsIn = (value: unknown): string[] => typeof value === 'string' ? value.split(',').filter(id => ID.test(id)).slice(0, MAX_SHARE_FILES) : []

export function sharedFrom(query: Record<string, unknown>): Shared {
  const refused: Shared['refused'] = {}
  for (const reason of NOT_SAVED) {
    const count = query[reason]
    if (typeof count === 'string' && /^[1-9]\d{0,3}$/.test(count)) refused[reason] = Number(count)
  }
  return { saved: idsIn(query.saved), had: idsIn(query.had), refused }
}
