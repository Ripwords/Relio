import type { DocumentItem } from '~~/server/services/documents'
import { whatOf, type RecordRole } from '../../shared/records'
import { rm } from './format'
import { payFigures, payWhat } from './payslip'

type Named = Pick<DocumentItem, 'kind' | 'totalSen'> & { issuer: { name: string } | null, pay: { form: string } | null }

/** What to call a document: who it is from, or else what it is and how much it is for. */
export function recordTitle({ issuer, totalSen, ...facts }: Named): string {
  return issuer?.name ?? [whatOf(facts), ...(totalSen === null ? [] : [rm(totalSen)])].join(', ')
}

const icons: Record<RecordRole, string> = {
  payslip: 'i-lucide-banknote', ea: 'i-lucide-file-badge', taxPayment: 'i-lucide-landmark', claimed: 'i-lucide-receipt', toConfirm: 'i-lucide-receipt',
  unusedReceipt: 'i-lucide-receipt', other: 'i-lucide-file', unsorted: 'i-lucide-file-question-mark', damaged: 'i-lucide-file-warning',
}
/** What the person is asked to do. Settled documents say nothing. */
const asks: Partial<Record<RecordRole, string>> = { unsorted: 'Sort this', toConfirm: 'Confirm claim', unusedReceipt: 'No relief yet', damaged: 'File damaged' }

export interface RecordLine {
  title: string
  /** What it is used for. The file name is here only when nobody is named on the document. */
  detail: string
  badge: string | null
  icon: string
  amountSen: number | null
  /** What the amount is, when it is not simply the total on the document. */
  amountOf?: string
}

/** A row on Records. The amount has a column of its own there, so the title leaves it out. */
export function recordLine(d: DocumentItem): RecordLine {
  // The total on a payslip is what reached the bank, so the amount shown is the pay before anything was taken off.
  const gross = d.pay?.grossSen ?? null
  const used = [...d.reliefs.map(r => r.name), ...d.sources.map(s => s.name)]
  const about = d.damaged ? [] : d.pay ? [payWhat(d.pay, d.documentDate ?? d.receivedOn), ...payFigures(d.pay), ...used] : used
  return {
    title: d.issuer?.name ?? whatOf(d),
    detail: [...about, ...(d.issuer ? [] : [d.fileName])].join(' · '),
    badge: d.binnedAt ? null : asks[d.role] ?? null,
    icon: icons[d.role],
    ...(gross === null ? { amountSen: d.totalSen } : { amountSen: gross, amountOf: 'gross pay' }),
  }
}
