import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { copyPackages } from '../scripts/copy-packages'
import { ruleHash } from '../src/hash'
import { figuresIn, findRelief, ruleSetSchema, type DraftFile, type RuleSet } from '../src/index'

const YEAR = 2027
let root: string
let before: { data: string, golden: string }
const path = (name: string): string => join(root, 'tax-rules', name)
const files = () => ({ data: readFileSync(path(`data/ya-${YEAR}.json`), 'utf8'), golden: readFileSync(path('test/golden.json'), 'utf8') })
const parsed = (text: string): RuleSet => ruleSetSchema.parse(JSON.parse(text))

beforeAll(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'rules-test-')))
  copyPackages(fileURLToPath(new URL('../../', import.meta.url)), root)
  before = files()
})
afterAll(() => rmSync(root, { recursive: true, force: true }))

function draft(over: Partial<DraftFile> = {}): DraftFile {
  const old = figuresIn(parsed(files().data)).find(f => f.code === 'LIFESTYLE' && f.field === 'limit')!.value
  const quote = `lifestyle relief is raised to RM${(old + 500).toLocaleString('en-MY')} a year`
  return {
    format: 'relio-rule-draft', version: 1, year: YEAR, approvedAt: '2026-12-25T00:00:00.000Z',
    document: { name: 'act.pdf', sha256: 'a'.repeat(64), text: `The ${quote}.` },
    changes: [{ code: 'LIFESTYLE', field: 'limit', old, new: old + 500, quote }], ...over,
  }
}
function run(value: unknown): { status: number | null, output: string } {
  writeFileSync(join(root, 'draft.json'), typeof value === 'string' ? value : JSON.stringify(value))
  const r = spawnSync(process.execPath, ['--import', 'tsx', path('scripts/apply-draft.ts'), 'draft.json'], {
    cwd: path(''), encoding: 'utf8', env: { ...process.env, INIT_CWD: root },
  })
  return { status: r.status, output: r.stdout + r.stderr }
}

describe('applying an approved draft', () => {
  it.each([
    ['text that is not a draft', () => 'hello', 'could not be read'],
    ['a draft nobody approved', () => ({ ...draft(), approvedAt: undefined }), 'not an approved draft'],
    ['a year without rules', () => draft({ year: 2019 }), 'could not be read'],
    ['a false quote', () => draft({ document: { ...draft().document, text: 'Something else entirely' } }), 'not in the document'],
    ['a wrong figure', () => { const d = draft(); d.changes[0]!.new += 1; return d }, 'not in the quoted words'],
    ['an old figure that has moved', () => { const d = draft(); d.changes[0]!.old += 1; return d }, 'The current figure is'],
  ])('refuses %s and leaves the files alone', (_name, make, message) => {
    const result = run(make())
    expect(result.output).toContain(message)
    expect(result.status).toBe(1)
    expect(files()).toEqual(before)
  })

  it('leaves the files alone when the tests fail', () => {
    const test = path('test/rules.test.ts')
    const original = readFileSync(test, 'utf8')
    writeFileSync(test, `${original}\nit('fails', () => { expect(findRelief(get(${YEAR}), 'LIFESTYLE')?.cap).toEqual({ kind: 'fixed', sen: 1 }) })\n`)
    const result = run(draft())
    writeFileSync(test, original)
    expect(result.output).toContain('The tests failed')
    expect(result.status).toBe(1)
    expect(files()).toEqual(before)
  }, 60_000)

  it('changes the figure, raises the revision and pins the new hash', () => {
    const change = draft()
    const result = run(change)
    expect(result.output).toContain('Lifestyle: limit goes from')
    expect(result.status).toBe(0)
    const was = parsed(before.data)
    const now = parsed(files().data)
    expect(findRelief(now, 'LIFESTYLE')?.cap).toEqual({ kind: 'fixed', sen: change.changes[0]!.new * 100 })
    expect(now.revision).toBe(was.revision + 1)
    expect(now.changes).toHaveLength(1)
    expect(now.earlier?.at(-1)).toEqual({ revision: was.revision, changes: was.changes })
    expect(now.checkedOn >= was.checkedOn).toBe(true)
    const golden: unknown = JSON.parse(files().golden)
    expect(golden).toMatchObject({ ...JSON.parse(before.golden), [`${YEAR}@${now.revision}`]: ruleHash(JSON.parse(files().data)) })
    // Reviewed as a Git diff: with the change taken back, the file is the same text, keys in the same order.
    const undone = JSON.parse(files().data) as RuleSet
    const { cap } = findRelief(undone, 'LIFESTYLE')!
    if (cap.kind === 'fixed') cap.sen = change.changes[0]!.old * 100
    Object.assign(undone, { revision: was.revision, checkedOn: was.checkedOn, changes: was.changes })
    delete undone.earlier
    expect(`${JSON.stringify(undone, null, 2)}\n`).toBe(before.data)
    // The same draft no longer matches the rules it was made for.
    expect(run(change).status).toBe(1)
  }, 60_000)
})
