import { describe, expect, it } from 'vitest'
import { jobSays } from '../app/utils/jobs'
import type { JobAbout, JobView, KeptAbout } from '../shared/jobs'

const kept: KeptAbout = { asked: 20, kept: 0, gone: 0, already: 0, failed: 0, reason: null, locked: 0, received: 0, claims: 0, unread: 0, years: [], elsewhere: [], thisYear: 2026 }
const job = (about: JobAbout, over: Partial<JobView> = {}): JobView => ({
  id: 'j1', kind: about.kind, personId: 'p1', state: 'running', stage: null, done: 0, total: 0, stopping: false, canStop: true,
  createdAt: '2026-12-27T00:00:00.000Z', finishedAt: null, error: null, about, ...over,
})

describe('what the activity line says', () => {
  it('says what is being done and how far it is, with a way to stop it', () => {
    expect(jobSays(job({ kind: 'keep-emails', ...kept }, { stage: 'keep', done: 12, total: 20 }))).toMatchObject({ tone: 'busy', text: 'Keeping 20 emails · 12 of 20', stop: true })
    expect(jobSays(job({ kind: 'keep-emails', ...kept }, { stage: 'read', done: 3, total: 8 })).text).toBe('Reading the kept files · 3 of 8')
    expect(jobSays(job({ kind: 'keep-emails', ...kept }, { state: 'queued' })).text).toBe('Keeping 20 emails · waiting its turn')
    expect(jobSays(job({ kind: 'keep-emails', ...kept }, { stage: 'keep', done: 12, total: 20, stopping: true }))).toMatchObject({ text: 'Keeping 20 emails · 12 of 20 · stopping after this one', stop: false })
  })

  it('says how keeping went, leads to what needs the person, and can be undone', () => {
    const done = jobSays(job({ kind: 'keep-emails', ...kept, kept: 20, locked: 3, years: Array.from({ length: 20 }, () => 2026) }, { state: 'done' }))
    expect(done).toMatchObject({ tone: 'warn', text: '20 kept · 3 need a password', undo: true, see: { label: 'See', to: { path: '/records', query: { show: 'needs' } } } })
    expect(jobSays(job({ kind: 'keep-emails', ...kept, kept: 2, claims: 1, years: [2025, 2026], elsewhere: [2025] }, { state: 'done' })))
      .toMatchObject({ tone: 'ok', text: '2 kept · 1 claim to confirm', detail: '1 file to 2025, 1 to 2026.', see: { to: '/' } })
    expect(jobSays(job({ kind: 'keep-emails', ...kept, kept: 12 }, { state: 'cancelled' })).text).toBe('Stopped · 12 kept')
  })

  it('keeps a failure with what solves it', () => {
    const failed = (cls: string, about: JobAbout = { kind: 'keep-emails', ...kept, kept: 4 }) => jobSays(job(about, { state: 'failed', error: { class: cls, message: 'It did not work.' } }))
    expect(failed('mail-unreachable')).toMatchObject({ tone: 'bad', text: 'It did not work.', detail: '4 of 20 kept so far.', fix: 'retry', undo: true })
    expect(failed('mail-signIn').fix).toEqual({ label: 'Enter the password', to: { path: '/settings', hash: '#email' } })
    const one: JobAbout = { kind: 'read-documents', what: 'one', asked: 1, tally: { read: 0, empty: 0, locked: 0, failed: 0, moved: 0, left: 1, claims: 0, payslips: 0, unclaimed: 0 }, problems: {}, gaveUp: null, documentId: 'd1' }
    expect(failed('refused-423', one).fix).toEqual({ label: 'Enter the password', to: { path: '/records', query: { document: 'd1' } } })
    expect(failed('restarted', { kind: 'chat-reply', chatId: 'c1' }).fix).toEqual({ label: 'Open the chat', to: { path: '/chat', query: { id: 'c1' } } })
  })

  it('says how reading several went', () => {
    const tally = { read: 9, empty: 0, locked: 2, failed: 1, moved: 0, left: 0, claims: 0, payslips: 0, unclaimed: 0 }
    expect(jobSays(job({ kind: 'read-documents', what: 'payslips', asked: 12, tally, problems: {}, gaveUp: null, documentId: null }, { state: 'done' })))
      .toMatchObject({ tone: 'warn', text: '9 of 12 read · 2 need a password · 1 could not be read' })
    expect(jobSays(job({ kind: 'read-documents', what: 'payslips', asked: 12, tally, problems: {}, gaveUp: null, documentId: null }, { done: 4, total: 12 })).text).toBe('Reading 12 payslips · 4 of 12')
  })

  it('opens a search that ended while the person was elsewhere', () => {
    expect(jobSays(job({ kind: 'search-mail', months: null, hits: 3 }, { state: 'done' }))).toMatchObject({ text: '3 emails found', see: { to: { path: '/emails', query: { search: 'j1' } } } })
  })
})
