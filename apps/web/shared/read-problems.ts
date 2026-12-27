/**
 * Why the last reading of a document kept nothing, as a kind and never as anything the document says.
 * `locked`: it needs a password nobody has given. `scan`: it has no text, and the service read with takes text only.
 * `service`: the AI service did not answer. `unreadable`: it answered with nothing usable. `notPayslip`: it read the document and found no pay on it.
 * `missing`: it found pay, but not the figure or the month a payslip is counted by. `left`: not a payslip, and the person said to leave it.
 */
export const READ_PROBLEMS = ['locked', 'scan', 'service', 'unreadable', 'notPayslip', 'missing', 'left'] as const
export type ReadProblem = typeof READ_PROBLEMS[number]

/** How the AI service failed. */
export type ServiceDetail = 'busy' | 'unreachable' | 'credit' | 'key' | 'model' | 'refused'
/** What a payslip is counted by, and was not found. */
export const MISSING = ['gross', 'month'] as const
export type MissingFigure = typeof MISSING[number]

export interface Reading {
  problem: ReadProblem
  /** For `service`, how it failed. For `missing`, what was not found, joined by a comma. */
  detail: string | null
  triedOn: string
}

export const missingIn = (detail: string | null): MissingFigure[] => MISSING.filter(m => (detail ?? '').split(',').includes(m))

/** Whether sending it to the AI service again, as it is, can end differently. A locked file, a scan sent to a text-only service and a document with no pay on it end the same way every time. */
export const retryHelps = (reading: Pick<Reading, 'problem'> | null, readsPhotos: boolean): boolean =>
  !reading || reading.problem === 'service' || reading.problem === 'unreadable' || (reading.problem === 'scan' && readsPhotos)

const SERVICE_LINE: Record<ServiceDetail, string> = {
  busy: 'The AI service was busy and did not answer.',
  unreachable: 'The AI service did not answer in time.',
  credit: 'The AI service says this account has no credit left.',
  key: 'The AI service refused your API key.',
  model: 'The AI service does not offer the model you chose.',
  refused: 'The AI service refused to read this.',
}
const isServiceDetail = (detail: string | null): detail is ServiceDetail => detail !== null && detail in SERVICE_LINE
const MISSING_NAME: Record<MissingFigure, string> = { gross: 'gross pay', month: 'the month' }

/** One short line saying what went wrong. `reader` is the service in use now, by name, and whether it can read pictures. */
export function problemLine({ problem, detail }: Pick<Reading, 'problem' | 'detail'>, reader: { name: string, readsPhotos: boolean } | null): string {
  switch (problem) {
    case 'locked': return 'This PDF is locked. Enter its password.'
    case 'scan': return reader && !reader.readsPhotos ? `This is a scan with no text. ${reader.name} cannot read pictures.` : 'This is a scan with no text, and the service it was sent to cannot read pictures.'
    case 'service': return isServiceDetail(detail) ? SERVICE_LINE[detail] : 'The AI service did not answer.'
    case 'unreadable': return 'The AI service could not make sense of this file.'
    case 'notPayslip':
    case 'left': return 'This does not look like a payslip.'
    case 'missing': return `Could not find ${missingIn(detail).map(m => MISSING_NAME[m]).join(' or ') || 'the pay figures'} on it.`
  }
}

/** The same, for a count of documents: "1 is locked". */
export function problemCount(problem: ReadProblem | 'untried', n: number): string {
  const [one, many] = {
    untried: ['has not been read yet', 'have not been read yet'],
    locked: ['is locked and needs its password', 'are locked and need their passwords'],
    scan: ['is a scan the AI service cannot read', 'are scans the AI service cannot read'],
    service: ['got no answer from the AI service', 'got no answer from the AI service'],
    unreadable: ['could not be made sense of', 'could not be made sense of'],
    notPayslip: ['does not look like a payslip', 'do not look like payslips'],
    left: ['is not a payslip', 'are not payslips'],
    missing: ['has no gross pay or month found on it', 'have no gross pay or month found on them'],
  }[problem]
  return `${n} ${n === 1 ? one : many}`
}
