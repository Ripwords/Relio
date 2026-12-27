import type { Looked } from '~~/server/services/mail-search'
import MailLookup from '~/components/MailLookup.vue'

export interface MailLookupAsk {
  personId: string
  /** The months of a job that have no payslip, as YYYY-MM. Without it, the person types what to look for. */
  job?: { id: string, name?: string, months: string[] }
  text?: string
  month?: string | null
  /** A search that already ran while the person was elsewhere: what it found is shown at once. */
  found?: { looked: Looked, months: string[] | null }
}

/** Opens the search of the person's own mailboxes, for something Relio did not pick up. */
export function useMailLookup() {
  const overlay = useOverlay()
  return (ask: MailLookupAsk): void => { void overlay.create(MailLookup, { destroyOnClose: true }).open(ask) }
}
