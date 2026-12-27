import { rulesFor, type ReliefRule, type RuleSet } from '@relio/tax-rules'

// Only recognise unambiguous operative clauses. Different drafting (including a
// commencement schedule elsewhere in the Act) needs a person to connect it.
const provision: Record<string, string> = {
  SELF_AND_DEPENDENTS: 'self and dependent relatives',
  EDUCATION_TVET: 'technical and vocational skills courses',
  EDUCATION_ENRICHMENT: "personal courses and children's classes",
  EDUCATION_COURSES: 'personal courses',
  EDUCATION_CHILD_CLASSES: "children's classes",
  BREASTFEEDING: 'breastfeeding equipment for either parent annually for a child aged 2 or under',
  MEDICAL_POSTNATAL: 'postnatal care',
  SPORTS_SHOES: 'sports shoes',
  SOCSO_OTHER: 'SOCSO cover outside work',
  EDUCATION_UPSKILL: 'upskilling courses',
  LIFESTYLE_COURSES: 'lifestyle courses',
  TOURISM: 'domestic tourism',
}
const pools: Record<string, string> = {
  EDUCATION_SELF: 'education', EDUCATION_ENRICHMENT: 'shared courses and classes',
  MEDICAL_SERIOUS: 'health', LIFESTYLE_SPORTS: 'sports',
}
function indexed(rules: RuleSet) {
  const rows = new Map<string, { relief: ReliefRule, parent?: ReliefRule }>()
  function add(list: ReliefRule[], parent?: ReliefRule) {
    for (const relief of list) {
      rows.set(relief.code, { relief, parent })
      add(relief.children ?? [], relief)
    }
  }
  add(rules.reliefs)
  return rows
}
const money = (sen: number) => `RM${(sen / 100).toLocaleString('en-US')}`
const limit = (row: ReliefRule) => row.cap.kind === 'fixed' ? money(row.cap.sen) : null
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
const normal = (s: string) => s.toLowerCase().replaceAll('’', "'").replace(/[“”]/g, '"').replace(/\s+/g, ' ').trim()

export function actFigures(rules: RuleSet, text: string) {
  const missing: string[] = []
  const verified: string[] = []
  const previous = rulesFor(rules.year - 1)
  if (!previous) return { verified, missing: ['No previous year to compare. Check all figures.'] }
  const clauses = text.split(/(?:^|\n)\s*\d+\.\s+/).slice(1).map(normal)
  const check = (subject: string, expected: string[], label: string) => {
    const matches = clauses.filter(c => c.includes(normal(subject))
      && !(subject === 'deduction for personal courses' && c.includes('shared deduction for personal courses and')))
    const full = expected.map(body => normal(`With effect from the year of assessment ${rules.year}, ${body}.`))
    // Matching the entire clause keeps the old side of a substitution,
    // exceptions, negations and other years from counting as a match.
    if (matches.length === 1 && full.includes(matches[0]!)) verified.push(label)
    else missing.push(label)
  }

  const before = indexed(previous)
  const after = indexed(rules)
  for (const code of new Set([...before.keys(), ...after.keys()])) {
    const old = before.get(code)
    const next = after.get(code)
    const row = next?.relief ?? old!.relief
    const moved = old?.parent?.code !== next?.parent?.code
    const changed = !same(old?.relief.cap, next?.relief.cap)
    const conditions = !same(old?.relief.eligibility, next?.relief.eligibility)
    // The previous tourism deduction was for one year only.
    if (!changed && !moved && !conditions && code !== 'TOURISM') continue
    const subject = provision[code]
    const amount = limit(row)
    const pool = next?.parent
    const shared = code === 'EDUCATION_ENRICHMENT' ? 'shared ' : ''
    if (!subject || !amount || (pool && (!pools[pool.code] || !limit(pool)))
      || (old && !limit(old.relief))
      || (conditions && code !== 'BREASTFEEDING' && (old && next || row.eligibility && row.eligibility.op !== 'claimant'))
      || (code === 'BREASTFEEDING' && !same(row.eligibility, { op: 'all', of: [{ op: 'claimant', in: ['child'] }, { op: 'dependentAge', max: 2 }] }))) {
      missing.push(`${row.name} — check the limit and conditions`)
      continue
    }
    const within = pool ? ` within the ${pools[pool.code]} limit of ${limit(pool)}` : ''
    const prior = old && changed ? ` instead of ${limit(old.relief)}` : ''
    const change = next ? `${within} shall be ${amount}${prior}` : ` of ${amount} shall cease`
    const prefix = `the ${shared}deduction for ${subject}`
    const statements = [prefix + change]
    if (old && next && changed) {
      // An English substitution names the outgoing amount first. Accept
      // spelled amounts only when both sides can be read without guessing.
      const words: Record<string, string> = { 'RM9,000': 'nine thousand ringgit', 'RM12,000': 'twelve thousand ringgit' }
      const from = limit(old.relief)!
      const substitution = (a: string, b: string) => `${prefix}${within} is amended by substituting for the words "${a}" the words "${b}"`
      statements.push(substitution(from, amount))
      if (words[from] && words[amount]) statements.push(substitution(words[from], words[amount]))
    }
    check(`deduction for ${subject}`, statements, `${next ? '' : 'End of '}${row.name} · ${amount}${within}`)
  }
  if (!same(previous.bands, rules.bands)) {
    const subject = 'rates of tax for resident individuals'
    const rates = rules.bands.map(b => `From ${money(b.fromSen)} at ${b.rateBp / 100}%`)
    check(subject, [`the ${subject} shall be as follows ${rates.join(' ')}`], `Resident rates · ${rates.join(', ')}`)
  }
  const { source: _old, ...oldRebates } = previous.rebates
  const { source: _new, ...rebates } = rules.rebates
  if (!same(oldRebates, rebates)) missing.push('Rebate amounts and income threshold')
  if (previous.donations.capPercentOfIncome !== rules.donations.capPercentOfIncome) missing.push('Donation limit')
  // A calendar rollover alone is not a change to a filing deadline.
  const deadlines = (r: RuleSet) => Object.values(r.filing).map(f => [f.due, f.online].map(d => d?.replace(String(r.year + 1), '')))
  if (!same(deadlines(previous), deadlines(rules))) missing.push('Filing deadlines')
  if (!verified.length && !missing.length) missing.push('Check the figures and effective year.')
  return { verified, missing }
}
