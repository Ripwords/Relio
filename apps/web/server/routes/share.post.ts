import { getDb } from '../../db/client'
import { MAX_SHARE_BYTES, MAX_SHARE_FILES, sharePath, type NotSaved, type Shared } from '../../shared/share'
import { todayInMalaysia } from '../services/common'
import { listPeople } from '../services/people'
import { addDocument } from '../services/reading'
import { defaultYear } from '../services/year'
import { describeError } from '../utils/describe-error'
import { readLimited } from '../utils/read-limited'

/** Files shared from another app on an Android phone. Always ends on a page that says what became of each. */
export default defineEventHandler(async (event) => {
  const result: Shared = { saved: [], had: [], refused: {} }
  const refuse = (reason: NotSaved, count = 1): void => { result.refused[reason] = (result.refused[reason] ?? 0) + count }
  const failed = (error: unknown, count = 1): void => {
    console.error(`[share] a file could not be saved\n${describeError(error)}`)
    refuse('failed', count)
  }
  const finish = () => sendRedirect(event, sharePath(result), 303)

  let files: File[] = []
  try {
    const body = await readLimited(event.node.req, MAX_SHARE_BYTES)
    if (!body) {
      refuse('together')
      return finish()
    }
    // The framework's own form reader needs many times the memory for files this large.
    const form = await new Response(body, { headers: { 'content-type': getHeader(event, 'content-type') ?? '' } }).formData()
    files = form.getAll('file').filter(f => typeof f !== 'string')
    if (!files.length) {
      refuse('failed')
      return finish()
    }
    const db = getDb()
    const taxpayers = (await listPeople(db)).filter(p => p.role === 'taxpayer')
    const person = taxpayers.find(p => p.id === getCookie(event, 'person')) ?? taxpayers[0]
    if (!person) {
      refuse('nobody')
      return finish()
    }
    const today = todayInMalaysia()
    const year = await defaultYear(db, person.id, today)
    if (files.length > MAX_SHARE_FILES) refuse('many', files.length - MAX_SHARE_FILES)
    for (const file of files.slice(0, MAX_SHARE_FILES)) {
      try {
        const saved = await addDocument(db, vault(), { personId: person.id, year, fileName: file.name, bytes: Buffer.from(await file.arrayBuffer()) }, today)
        const list = saved.duplicate ? result.had : result.saved
        if (![...result.saved, ...result.had].includes(saved.id)) list.push(saved.id)
      }
      catch (error) {
        const status = isError(error) ? error.statusCode : 500
        if (status === 415) refuse('type')
        else if (status === 413) refuse('large')
        else failed(error)
      }
    }
  }
  catch (error) { failed(error, files.length || 1) }
  return finish()
})
