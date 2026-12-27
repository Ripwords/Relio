import type { KeepResult, KeptReading } from '~~/server/services/mailboxes'
import { filedByYear, filedElsewhere } from '~~/shared/filed'

const AT_ONCE = 10

/** Keeps and sets aside emails, says how it went, and offers to undo it. */
export function useEmailDecisions() {
  const toast = useToast()
  const { act, busy } = useAct()
  const progress = ref<string>()

  async function undo(ids: string[]): Promise<void> {
    await act(() => send('/api/emails/restore', 'POST', { ids }), 'Back on the list')
  }

  async function keepAll(ids: string[]): Promise<KeepResult & { problem?: string }> {
    const all: KeepResult & { problem?: string } = { kept: [], gone: 0, locked: 0, toRead: [], elsewhere: [], years: [], received: [] }
    for (let i = 0; i < ids.length; i += AT_ONCE) {
      if (ids.length > AT_ONCE) progress.value = `Keeping ${i} of ${ids.length}`
      try {
        const part = await send<KeepResult>('/api/emails/keep', 'POST', { ids: ids.slice(i, i + AT_ONCE) })
        all.kept.push(...part.kept)
        all.gone += part.gone
        all.locked += part.locked
        all.toRead.push(...part.toRead)
        all.elsewhere.push(...part.elsewhere)
        all.years.push(...part.years)
        all.received.push(...part.received)
      }
      // What was kept so far still has to be read, and can still be undone.
      catch (error) { return { ...all, problem: problemOf(error) } }
    }
    return all
  }

  /** With thisYear given, the message says how many files went to each year when some went to another. */
  async function decide(keep: string[], aside: string[], thisYear?: number): Promise<void> {
    let result: Awaited<ReturnType<typeof keepAll>> = { kept: [], gone: 0, locked: 0, toRead: [], elsewhere: [], years: [], received: [] }
    let dismissed: string[] = []
    const ok = await act(async () => {
      if (aside.length) dismissed = (await send<{ ids: string[] }>('/api/emails/dismiss', 'POST', { ids: aside, skipSender: false })).ids
      if (keep.length) result = await keepAll(keep)
    })
    progress.value = undefined
    if (ok) await report(result, dismissed, thisYear)
  }

  async function report({ kept, gone, locked, toRead, elsewhere, years, received, problem }: Awaited<ReturnType<typeof keepAll>>, dismissed: string[], thisYear?: number): Promise<void> {
    const where = (all: number[], other: number[]): string | null => (thisYear === undefined ? null : filedByYear(all, thisYear)) ?? filedElsewhere(other)
    const handled = [...kept, ...dismissed]
    if (problem) toast.add({ title: problem, color: 'error', icon: 'i-lucide-circle-alert' })
    const left = gone ? `${plural(gone, 'email is', 'emails are')} no longer in the mailbox. If you have the file, add it in Records.` : ''
    const shut = locked ? `${plural(locked, 'locked file was', 'locked files were')} not read. Open ${locked === 1 ? 'it' : 'them'} in Records to enter the password.` : ''
    if (!handled.length) {
      if (left) toast.add({ title: left, color: 'warning', icon: 'i-lucide-circle-alert' })
      return
    }
    let undone = false
    const id = `emails-${handled[0]}`
    const undoIt = { label: 'Undo', size: 'md' as const, color: 'neutral' as const, variant: 'outline' as const, onClick: () => {
      undone = true
      void undo(handled)
    } }
    const title = [kept.length ? `${kept.length} kept in Records` : '', dismissed.length ? `${dismissed.length} set aside` : ''].filter(Boolean).join(', ')
    // Money received counts for nothing by being kept: what it is still has to be said, once for each payer.
    const money = received.length ? `${plural(received.length, 'transfer')} of money received ${received.length === 1 ? 'waits' : 'wait'} for you to say what ${received.length === 1 ? 'it is' : 'they are'}.` : ''
    const sayWhat = received.length ? [{ label: 'Say what they are', size: 'md' as const, color: 'primary' as const, onClick: () => { void navigateTo('/income#received') } }] : []
    const reading = (n: number): string => `Reading ${n} of ${toRead.length} for reliefs. You can leave this page.`
    toast.add({ id, title, description: toRead.length ? reading(1) : [money, where(years, elsewhere), shut, left].filter(Boolean).join(' ') || undefined, color: 'success', icon: 'i-lucide-check', duration: toRead.length ? 0 : received.length ? 20_000 : 10_000, actions: toRead.length ? [undoIt] : [...sayWhat, undoIt] })
    if (!toRead.length) return

    let claims = 0
    let unread = 0
    const filed = [...years]
    const moved = [...elsewhere]
    for (const [i, find] of toRead.entries()) {
      if (undone) return
      // An update without a duration goes back to closing after a few seconds.
      if (i) toast.update(id, { description: reading(i + 1), duration: 0 })
      try {
        const read = await send<KeptReading>(`/api/emails/${find}/read`, 'POST')
        claims += read.claims
        unread += read.unread
        filed.push(...read.years)
        moved.push(...read.elsewhere)
      }
      catch { unread++ }
    }
    if (undone) return
    await refreshNuxtData()
    const found = claims ? `${plural(claims, 'claim')} to confirm on Home.` : 'No new claims to confirm.'
    const failed = unread ? `${plural(unread, 'file')} could not be read. Open ${unread === 1 ? 'it' : 'them'} in Records.` : ''
    toast.update(id, {
      description: [found, money, where(filed, moved), failed, shut, left].filter(Boolean).join(' '), duration: 15_000,
      actions: [...(claims ? [{ label: 'Confirm claims', size: 'md' as const, color: 'primary' as const, onClick: () => { void navigateTo('/') } }, ...sayWhat.map(b => ({ ...b, color: 'neutral' as const, variant: 'outline' as const }))] : sayWhat), undoIt],
    })
  }

  return { decide, undo, act, busy, progress }
}
