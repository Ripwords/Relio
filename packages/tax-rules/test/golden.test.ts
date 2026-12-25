import { createHash } from 'node:crypto'
import { readFileSync, readdirSync } from 'node:fs'
import { expect, it } from 'vitest'
import { ruleHash } from '../src/hash'
import { ruleYears } from '../src/index'
import golden from './golden.json' with { type: 'json' }

const data = new URL('../data/', import.meta.url)
const hashes = new Map(Object.entries(golden))

it('has a file for every year in use', () => {
  expect(readdirSync(data).sort()).toEqual(ruleYears().map(y => `ya-${y}.json`))
})

it.each(ruleYears())('YA%i changes only together with its revision', (year) => {
  const raw: unknown = JSON.parse(readFileSync(new URL(`ya-${year}.json`, data), 'utf8'))
  const { revision } = raw as { revision: number }
  expect(ruleHash(raw), `Rules for ${year} changed. Raise the revision and add its hash to test/golden.json.`).toBe(hashes.get(`${year}@${revision}`))
})

it('notices a changed figure but not changed spacing', () => {
  const hash = createHash('sha256').update('{"a":1}').digest('hex')
  expect(ruleHash(JSON.parse('{ "a": 1 }'))).toBe(hash)
  expect(ruleHash({ a: 2 })).not.toBe(hash)
})
