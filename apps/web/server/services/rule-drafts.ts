import { createHash } from 'node:crypto'
import { checkProposals, describeEdit, describeRules, findRelief, targetName, type CheckedProposals, type Proposal } from '@relio/tax-rules'
import { desc, eq } from 'drizzle-orm'
import { z } from 'zod'
import type { Db } from '../../db/client'
import { ruleProposals } from '../../db/schema'
import type { DraftPreview, RuleDraftView } from '../../shared/rules'
import type { AskForProposals } from '../lib/ask-model'
import { pdfText } from '../lib/pdf-text'
import { sniff } from '../lib/sniff'
import { decryptText, encryptText } from '../utils/encryption'
import { found, refuse, type Tx } from './common'
import { lockRules, previewOf, saveAdded, saveOff, saveValue, useOrRefuse, type EditSource, type Saved } from './rule-edits'
import { checkYear, type RulesInUse } from './rules'
import { lhdnNotice, noticeStands } from './rule-updates'

/** About 150 pages. Longer files are whole Acts, where a comparison would be costly and poor. */
const MAX_TEXT = 400_000
/** A PDF with less is a scan. */
const MIN_PDF_TEXT = 200
/** One short sentence. */
const MIN_PASTED = 20
const MAX_PROPOSALS = 100

// ---- Adding

interface NewDraft { year: number, title: string, url: string | null, text: string, about: string | null, noticeId: string | null }

async function addDraft(db: Db, secret: string, { year, title, url, text, about, noticeId }: NewDraft, ask: AskForProposals): Promise<string> {
  const { rules } = await useOrRefuse(db, year)
  const sha256 = createHash('sha256').update(`${year}\n${text}`).digest('hex')
  const same = async (): Promise<string | undefined> =>
    (await db.select({ id: ruleProposals.id }).from(ruleProposals).where(eq(ruleProposals.sha256, sha256)))[0]?.id
  const known = await same()
  if (known) return known
  const proposals = (await ask({ year, text, rules: describeRules(rules), about })).slice(0, MAX_PROPOSALS)
  const [row] = await db.insert(ruleProposals).values({ year, title, url, readText: encryptText(text, secret), proposals, sha256, noticeId })
    .onConflictDoNothing().returning({ id: ruleProposals.id })
  return found(row?.id ?? await same(), 'draft')
}

/** A text to compare with the rules of a year, checked and ready to be read. Reading it is what takes long, so that is done afterwards. */
export interface TextToRead { year: number, title: string, text: string }

/** The text of a PDF someone chose, or why it cannot be compared. Nothing is sent anywhere yet. */
export async function textOfPdf({ year, fileName, bytes }: { year: number, fileName: string, bytes: Uint8Array }): Promise<TextToRead> {
  checkYear(year)
  if (sniff(bytes) !== 'application/pdf') throw refuse('Choose a PDF file.')
  const text = await pdfText(bytes)
  if (text === null) throw refuse('This PDF could not be opened.')
  if (text.length < MIN_PDF_TEXT) throw refuse('This PDF has too little text to read. It may be a scan. Look for a version with text you can select.')
  if (text.length > MAX_TEXT) throw refuse('This PDF is too long to compare. Look for the summary or the part about individuals.')
  return { year, title: fileName, text }
}

/** The text someone pasted, or why it cannot be compared. */
export function textPasted({ year, text: pasted, title }: { year: number, text: string, title?: string }): TextToRead {
  checkYear(year)
  const text = pasted.trim()
  if (text.length < MIN_PASTED) throw refuse('Paste at least one whole sentence.')
  if (text.length > MAX_TEXT) throw refuse('This text is too long to compare. Paste only the part about individuals.')
  return { year, title: title?.trim() || 'Text you pasted', text }
}

/** Reads a checked text for rule changes. The same text for the same year gives the draft it already made, so reading it twice makes one. */
export const draftFromRead = (db: Db, secret: string, { year, title, text }: TextToRead, ask: AskForProposals): Promise<string> =>
  addDraft(db, secret, { year, title, url: null, text, about: null, noticeId: null }, ask)

export const draftFromPdf = async (db: Db, secret: string, file: { year: number, fileName: string, bytes: Uint8Array }, ask: AskForProposals): Promise<string> =>
  draftFromRead(db, secret, await textOfPdf(file), ask)

export const draftFromText = async (db: Db, secret: string, pasted: { year: number, text: string, title?: string }, ask: AskForProposals): Promise<string> =>
  draftFromRead(db, secret, textPasted(pasted), ask)

export async function draftFromNotice(db: Db, secret: string, noticeId: string, ask: AskForProposals): Promise<string> {
  const { title, year, url, text } = await lhdnNotice(db, noticeId)
  return addDraft(db, secret, { year, title, url, text, about: title, noticeId }, ask)
}

// ---- Checking

type Draft = typeof ruleProposals.$inferSelect

/** `checkProposals` refuses one with the wrong shape, so an old draft still opens. */
const storedSchema = z.array(z.custom<Proposal>(p => typeof p === 'object' && p !== null))

/** Always worked out against the rules in use now, which may have moved since the text was read. */
function check(use: RulesInUse, draft: Draft, proposals: Proposal[], secret: string): CheckedProposals {
  return checkProposals(use.rules, proposals, decryptText(draft.readText, secret), use.shipped)
}

/**
 * A draft from a notice stands only while LHDN's table still shows what that notice said. Only those have an address.
 * One made before notices kept their own rows was read against a later table, so it does not stand either.
 */
const isSuperseded = async (db: Tx, draft: Draft): Promise<boolean> => draft.url !== null && !await noticeStands(db, draft.noticeId)
const SUPERSEDED = 'LHDN’s list has changed since this was drafted, so it cannot be used. Draft the change again from the newest notice.'

export async function ruleDrafts(db: Db, secret: string): Promise<RuleDraftView[]> {
  const drafts = await db.select().from(ruleProposals).orderBy(desc(ruleProposals.createdAt), ruleProposals.id)
  const views: RuleDraftView[] = []
  for (const draft of drafts) {
    const about = { id: draft.id, year: draft.year, title: draft.title, url: draft.url, addedAt: draft.createdAt.toISOString() }
    if (await isSuperseded(db, draft)) {
      views.push({ ...about, proposals: [], refused: [], superseded: true })
      continue
    }
    const use = await useOrRefuse(db, draft.year)
    const { accepted, refused } = check(use, draft, storedSchema.parse(draft.proposals), secret)
    views.push({
      ...about, superseded: false,
      proposals: accepted.map(edit => ({
        target: edit.target, action: edit.action, quotes: edit.quotes, lines: describeEdit(use.rules, edit),
        name: edit.action === 'add' && edit.value && 'name' in edit.value ? edit.value.name : targetName(use.rules, edit.target),
        ownTick: edit.action === 'off' || findRelief(use.rules, edit.target)?.automatic === true,
      })),
      refused: refused.map(({ name, reason }) => ({ name, reason })),
    })
  }
  return views
}

export async function removeDraft(db: Db, id: string): Promise<void> {
  found((await db.delete(ruleProposals).where(eq(ruleProposals.id, id)).returning({ id: ruleProposals.id }))[0], 'draft')
}

// ---- Approving

async function draftById(tx: Tx, id: string): Promise<Draft> {
  return found((await tx.select().from(ruleProposals).where(eq(ruleProposals.id, id)))[0], 'draft')
}

/** The page puts the way to look again beside it. */
const CHANGED = 'These rules changed since you looked.'

/** Keys in one order, so the same rules always read the same. */
const stable = (value: unknown): string => JSON.stringify(value, (_, v: unknown) => typeof v === 'object' && v !== null && !Array.isArray(v)
  ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1)))
  : v)

/** Names the rules a person was shown together with the changes they ticked. Anything that moves either gives another. */
function versionOf(use: RulesInUse, chosen: CheckedProposals['accepted']): string {
  const changes = chosen.map(({ target, action, value, parent, quotes }) => ({ target, action, value, parent, quotes }))
  return createHash('sha256').update(stable({ rules: use.rules, changes })).digest('hex')
}

/** `reviewed` is the version the person approves. Null only looks at what approving would do. */
async function approve(tx: Tx, secret: string, { id, year }: Draft, targets: string[], reviewed: string | null): Promise<{ saved: Saved[], version: string }> {
  await lockRules(tx, year)
  // Read again behind the lock, because another approval may have taken some of it.
  const draft = await draftById(tx, id)
  if (await isSuperseded(tx, draft)) throw refuse(SUPERSEDED, 409)
  const proposals = storedSchema.parse(draft.proposals)
  const wanted = new Set(targets)
  if (!wanted.size) throw refuse('Choose at least one change.')
  const before = await useOrRefuse(tx, year)
  const chosen = check(before, draft, proposals, secret).accepted.filter(edit => wanted.has(edit.target))
  if (chosen.length !== wanted.size) throw refuse(CHANGED, 409)
  // A change that still fits may no longer be the one they looked at: the figure it starts from can have moved.
  const version = versionOf(before, chosen)
  if (reviewed !== null && reviewed !== version) throw refuse(CHANGED, 409)

  const saved: Saved[] = []
  for (const { target, action, value, parent, quotes } of chosen) {
    const source: EditSource = { title: draft.title, url: draft.url, quotes }
    const use = await useOrRefuse(tx, year)
    if (action === 'off') saved.push(await saveOff(tx, use, target, source))
    else if (action === 'add' && value && 'code' in value) saved.push(await saveAdded(tx, use, value, parent, source))
    else if (value) saved.push(await saveValue(tx, use, target, value, source))
  }

  const used = new Set(chosen.map(edit => edit.proposal))
  const left = proposals.filter(p => !used.has(p))
  const { accepted } = check(await useOrRefuse(tx, year), draft, left, secret)
  // What was refused has been read by now, and nothing more can be done with it here.
  if (accepted.length) await tx.update(ruleProposals).set({ proposals: left }).where(eq(ruleProposals.id, id))
  else await tx.delete(ruleProposals).where(eq(ruleProposals.id, id))
  return { saved, version }
}

/** Saves the ticked changes, but only as the preview with this `version` showed them. */
export async function approveDraft(db: Db, secret: string, id: string, targets: string[], version: string): Promise<{ saved: number }> {
  const draft = await draftById(db, id)
  return { saved: (await db.transaction(tx => approve(tx, secret, draft, targets, version))).saved.length }
}

export async function previewDraft(db: Db, secret: string, id: string, targets: string[], today?: string): Promise<DraftPreview> {
  const draft = await draftById(db, id)
  let version = ''
  const preview = await previewOf(db, draft.year, async (tx) => {
    const looked = await approve(tx, secret, draft, targets, null)
    version = looked.version
    const { saved } = looked
    return saved.flatMap(({ name, lines }) => saved.length > 1 ? lines.map(line => `${name}: ${line}`) : lines)
  }, today)
  return { ...preview, version }
}
