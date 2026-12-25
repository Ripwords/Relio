import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { applyChanges, checkChanges, describeChange, draftFileSchema, ruleSetSchema, type RuleSet } from '../src/index'
import { ruleHash } from '../src/hash'
import { copyPackages } from './copy-packages'

class Refused extends Error {}

const packages = fileURLToPath(new URL('../../', import.meta.url))
const GOLDEN = 'tax-rules/test/golden.json'
const json = (value: unknown): string => `${JSON.stringify(value, null, 2)}\n`
const parse = (path: string, what: string): unknown => {
  try { return JSON.parse(readFileSync(path, 'utf8')) }
  catch { throw new Refused(`${what} could not be read: ${path}`) }
}

const isRuleSet = (value: unknown): value is RuleSet => ruleSetSchema.safeParse(value).success

function runTests(root: string, name: string, args: string[]): void {
  const cwd = join(root, name)
  const run = spawnSync(process.execPath, [join(cwd, 'node_modules/vitest/vitest.mjs'), 'run', ...args], { cwd, encoding: 'utf8', env: { ...process.env, VITEST: undefined } })
  if (run.status !== 0) throw new Refused(`The tests failed with these changes.\n${run.stdout ?? ''}${run.stderr ?? ''}`)
}

function apply(path: string): void {
  const draft = draftFileSchema.safeParse(parse(path, 'The draft'))
  if (!draft.success) throw new Refused(`This is not an approved draft from Relio: ${draft.error.issues.map(i => `${i.path.join('.')} ${i.message}`).join('; ')}`)
  const { year, changes, document } = draft.data

  const dataFile = `tax-rules/data/ya-${year}.json`
  const current = parse(join(packages, dataFile), `The rules for ${year}`)
  if (!isRuleSet(current)) throw new Refused(`The rules for ${year} are damaged.`)
  const { accepted, rejected } = checkChanges(current, changes, document.text)
  if (rejected.length) throw new Refused(rejected.map(r => `${r.code} ${r.field}: ${r.reason}`).join('\n'))

  const said = accepted.map(c => describeChange(current, c))
  const next: RuleSet = {
    ...applyChanges(current, accepted),
    revision: current.revision + 1,
    checkedOn: new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kuala_Lumpur' }).format(new Date()),
    changes: said,
    earlier: [...current.earlier ?? [], { revision: current.revision, changes: current.changes }],
  }
  const golden = ruleHashes(parse(join(packages, GOLDEN), 'The list of rule hashes'))
  const files = [[GOLDEN, json({ ...golden, [`${year}@${next.revision}`]: ruleHash(next) })], [dataFile, json(next)]] as const

  // Tried on a copy, so the real files are untouched until everything has passed.
  const trial = realpathSync(mkdtempSync(join(tmpdir(), 'rules-')))
  try {
    copyPackages(packages, trial)
    for (const [file, text] of files) writeFileSync(join(trial, file), text)
    runTests(trial, 'tax-rules', ['--exclude', 'test/apply-draft.test.ts'])
    runTests(trial, 'tax-engine', ['test/invariants.test.ts'])
  }
  finally { rmSync(trial, { recursive: true, force: true }) }

  for (const [file, text] of files) {
    writeFileSync(join(packages, `${file}.new`), text)
    renameSync(join(packages, `${file}.new`), join(packages, file))
  }

  console.log(`Rules for ${year} are now revision ${next.revision}, from ${document.name}:`)
  for (const line of said) console.log(`  ${line}`)
  console.log('\nBefore committing:')
  console.log('  1. Read the difference in Git.')
  console.log('  2. If the document is a new source, add it under "sources" and cite it. Then update the hash in test/golden.json.')
  console.log('  3. Run all the tests. The fixed result in the tax engine version test changes, and worked examples that used an old figure need new expected results.')
}

function ruleHashes(value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new Refused('The list of rule hashes is damaged.')
  return { ...value }
}

const file = process.argv[2]
try {
  if (!file) throw new Refused('Say which file to apply: pnpm rules:apply <file>')
  // pnpm runs this from the package, so a relative path is resolved from where the command was typed.
  apply(resolve(process.env.INIT_CWD ?? process.cwd(), file))
}
catch (error) {
  if (!(error instanceof Refused)) throw error
  console.error(`Nothing was changed.\n${error.message}`)
  process.exitCode = 1
}
