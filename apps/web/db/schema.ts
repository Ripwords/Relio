import type { Claimant, Coverage, CoverageCode, EducationLevel, Insured, MaritalStatus, PremiumKind } from '@relio/tax-rules'
import type { Facts, Property } from '@relio/tax-engine'
import { sql } from 'drizzle-orm'
import {
  bigint, boolean, check, date, index, integer, jsonb, pgTable, primaryKey, text, timestamp, uniqueIndex, uuid,
  type AnyPgColumn,
} from 'drizzle-orm/pg-core'
import type { AiServiceKind } from '../shared/ai-services'
import type { JobKind, JobState } from '../shared/jobs'
import type { MailProblem, MailWhat } from '../shared/mail'
import type { OffsiteProblem, OffsiteProvider } from '../shared/offsite'
import type { LinkFileStatus } from '../shared/phone-link'
import type { ReadProblem } from '../shared/read-problems'
import type { RecordKind } from '../shared/records'
import type { FiledSnapshot } from '../server/services/filing'

const id = () => uuid('id').primaryKey().defaultRandom()
const at = (name: string) => timestamp(name, { withTimezone: true })
const createdAt = () => at('created_at').notNull().defaultNow()
const sen = (name: string) => bigint(name, { mode: 'number' })

export const people = pgTable('people', {
  id: id(),
  name: text('name').notNull(),
  role: text('role').$type<'taxpayer' | 'child'>().notNull(),
  birthDate: date('birth_date', { mode: 'string' }),
  gender: text('gender').$type<'female' | 'male'>(),
  spouseId: uuid('spouse_id').references((): AnyPgColumn => people.id, { onDelete: 'set null' }),
  /** The year this taxpayer married the spouse above, the same on both. A year without a status of its own is married from then on, and single before. */
  marriedSince: integer('married_since'),
  createdAt: createdAt(),
})

/** Answers for one taxpayer and year. A year without a row uses the latest earlier one, unchecked, and never a later one. */
export const personYears = pgTable('person_years', {
  personId: uuid('person_id').notNull().references(() => people.id, { onDelete: 'cascade' }),
  year: integer('year').notNull(),
  maritalStatus: text('marital_status').$type<MaritalStatus>(),
  facts: jsonb('facts').$type<Partial<Facts>>().notNull().default({}),
  property: jsonb('property').$type<Partial<Property>>().notNull().default({}),
}, t => [primaryKey({ columns: [t.personId, t.year] })])

/** Tax someone paid to LHDN themselves during a year (CP500), all instalments together. */
export const instalments = pgTable('instalments', {
  personId: uuid('person_id').notNull().references(() => people.id, { onDelete: 'cascade' }),
  year: integer('year').notNull(),
  paidSen: sen('paid_sen').notNull(),
}, t => [primaryKey({ columns: [t.personId, t.year] }), check('instalments_paid', sql`${t.paidSen} > 0`)])

/** Years a relief was claimed before this app was used. An empty list means never. */
export const priorClaims = pgTable('prior_claims', {
  personId: uuid('person_id').notNull().references(() => people.id, { onDelete: 'cascade' }),
  code: text('code').notNull(),
  years: jsonb('years').$type<number[]>().notNull(),
}, t => [primaryKey({ columns: [t.personId, t.code] })])

export const childYears = pgTable('child_years', {
  childId: uuid('child_id').notNull().references(() => people.id, { onDelete: 'cascade' }),
  year: integer('year').notNull(),
  education: text('education').$type<EducationLevel>(),
  isDisabled: boolean('is_disabled'),
  isMarried: boolean('is_married'),
  incomeExceedsRelief: boolean('income_exceeds_relief'),
  /** Percentage of the child's relief each taxpayer claims, by person ID. */
  shares: jsonb('shares').$type<Record<string, number>>().notNull().default({}),
}, t => [primaryKey({ columns: [t.childId, t.year] })])

export const incomeSources = pgTable('income_sources', {
  id: id(),
  personId: uuid('person_id').notNull().references(() => people.id, { onDelete: 'cascade' }),
  kind: text('kind').$type<'job' | 'side' | 'other'>().notNull(),
  name: text('name').notNull(),
  startDate: date('start_date', { mode: 'string' }).notNull(),
  endDate: date('end_date', { mode: 'string' }),
  /** Side income only: whether the work goes on, as opposed to a one-off. Null until answered. */
  isRegular: boolean('is_regular'),
  /** Ongoing side income only: whether the person calls it a business. Null until they say, which no form is taken from. */
  isBusiness: boolean('is_business'),
  oneOffReason: text('one_off_reason'),
  /** One-off work only: the person gave its From and To, so it is listed in every year they touch and not only where its money is. */
  hasDates: boolean('has_dates').notNull().default(false),
  /** Set while it is removed and can still be put back. It counts for nothing until then. */
  removedAt: at('removed_at'),
  createdAt: createdAt(),
}, t => [
  index('income_sources_person').on(t.personId),
  check('income_dates', sql`${t.endDate} is null or ${t.endDate} >= ${t.startDate}`),
])

export const incomeEvents = pgTable('income_events', {
  id: id(),
  sourceId: uuid('source_id').notNull().references(() => incomeSources.id, { onDelete: 'cascade' }),
  /** Jobs have `rate`, monthly pay from this date, and `bonus`. Anything else has `paid` and `cost`. */
  kind: text('kind').$type<'rate' | 'bonus' | 'paid' | 'cost'>().notNull(),
  date: date('date', { mode: 'string' }).notNull(),
  amountSen: sen('amount_sen').notNull(),
  label: text('label'),
  /** The notice of money received this payment was accepted from. One notice is counted at most once. */
  documentId: uuid('document_id').references((): AnyPgColumn => documents.id, { onDelete: 'set null' }),
}, t => [
  index('income_events_source').on(t.sourceId), check('income_amount', sql`${t.amountSen} >= 0`),
  uniqueIndex('income_events_document').on(t.documentId).where(sql`${t.documentId} is not null`),
])

/** Year totals: an EA form for a job, or net income for anything else. */
export const sourceYears = pgTable('source_years', {
  sourceId: uuid('source_id').notNull().references(() => incomeSources.id, { onDelete: 'cascade' }),
  year: integer('year').notNull(),
  totalSen: sen('total_sen'),
  pcbSen: sen('pcb_sen'),
  epfSen: sen('epf_sen'),
  socsoSen: sen('socso_sen'),
}, t => [primaryKey({ columns: [t.sourceId, t.year] })])

export const claims = pgTable('claims', {
  id: id(),
  personId: uuid('person_id').notNull().references(() => people.id, { onDelete: 'cascade' }),
  year: integer('year').notNull(),
  code: text('code').notNull(),
  amountSen: sen('amount_sen').notNull(),
  claimant: text('claimant').$type<Claimant>(),
  childId: uuid('child_id').references(() => people.id, { onDelete: 'set null' }),
  status: text('status').$type<'suggested' | 'confirmed'>().notNull(),
  note: text('note'),
  /** Every answer that was possible when who it was for was last answered: `self`, `spouse`, `child:<id>`. Null with no answer, or none on record. */
  answeredAmong: jsonb('answered_among').$type<string[]>(),
  /** Who became possible afterwards and the person chose to leave the answer as it is. */
  whoKept: jsonb('who_kept').$type<Claimant[]>().notNull().default([]),
  createdAt: createdAt(),
}, t => [index('claims_person_year').on(t.personId, t.year), check('claim_amount', sql`${t.amountSen} >= 0`)])

export type TypedField = 'vendor' | 'documentDate' | 'totalSen' | 'year'

export const documents = pgTable('documents', {
  id: id(),
  personId: uuid('person_id').notNull().references(() => people.id, { onDelete: 'restrict' }),
  year: integer('year').notNull(),
  /** Hash of the original bytes. */
  sha256: text('sha256').notNull(),
  mime: text('mime').notNull(),
  sizeBytes: integer('size_bytes').notNull(),
  fileName: text('file_name').notNull(),
  /** Null until someone has said what it is. */
  kind: text('kind').$type<RecordKind>(),
  vendor: text('vendor'),
  documentDate: date('document_date', { mode: 'string' }),
  totalSen: sen('total_sen'),
  /** Encrypted text read from the document. */
  readText: text('read_text'),
  invoiceUrl: text('invoice_url'),
  /** The number printed on a receipt or statement that names this one paper, such as a policy or receipt number, as a reading found it. Only ever compared, to tell two papers from one kept twice. */
  reference: text('reference'),
  /** Details a person typed or chose. A machine reading never replaces these. */
  typedFields: text('typed_fields').array().$type<TypedField[]>().notNull().default([]),
  receivedAt: at('received_at').notNull().defaultNow(),
  binnedAt: at('binned_at'),
  damagedAt: at('damaged_at'),
}, t => [
  uniqueIndex('documents_sha256').on(t.sha256),
  index('documents_year').on(t.personId, t.year),
])

export type PayForm = 'EA' | 'payslip' | 'other'

/** The figures an AI reading found on a payslip or EA form. Kept as read: nothing is counted from here. */
export const documentPay = pgTable('document_pay', {
  documentId: uuid('document_id').primaryKey().references(() => documents.id, { onDelete: 'cascade' }),
  form: text('form').$type<PayForm>().notNull(),
  /** The month the pay is for, as YYYY-MM. Null for a yearly statement, or when it is not known. */
  period: text('period'),
  year: integer('year').notNull(),
  employer: text('employer'),
  grossSen: sen('gross_sen'),
  pcbSen: sen('pcb_sen'),
  epfSen: sen('epf_sen'),
  socsoSen: sen('socso_sen'),
  /** Basic salary for the period, when the payslip prints it. It holds steady from month to month while the gross moves with overtime and bonuses. */
  basicSen: sen('basic_sen'),
  /** The employer's income tax number (E number) and EPF number as printed, letters and digits only. They tell one employer from another better than its name does. */
  employerTaxNo: text('employer_tax_no'),
  employerEpfNo: text('employer_epf_no'),
  /** Whether the reading looked for basic salary and the employer's numbers. False for one read before they were kept, which reading again fills. */
  detailsRead: boolean('details_read').notNull().default(false),
  /** When these figures were last read. Of two payslips for one month, the one read last is the one counted. */
  readAt: at('read_at').notNull().defaultNow(),
  /** The person typed these figures, because the document could not be read. A later reading leaves them alone. */
  typed: boolean('typed').notNull().default(false),
})

/** How the last reading of a document failed, so the page can say why without trying again. Only the kind of failure and when: nothing the document says. No row for one that was read, or never tried. */
export const documentReadings = pgTable('document_readings', {
  documentId: uuid('document_id').primaryKey().references(() => documents.id, { onDelete: 'cascade' }),
  problem: text('problem').$type<ReadProblem>().notNull(),
  detail: text('detail'),
  triedAt: at('tried_at').notNull().defaultNow(),
})

/**
 * One line of an insurance premium statement, as the last reading copied it, with what the person said about it.
 * Nothing counts from here: the rules turn a line into a suggested claim, or say why it does not count.
 */
export const documentPremiums = pgTable('document_premiums', {
  id: id(),
  documentId: uuid('document_id').notNull().references(() => documents.id, { onDelete: 'cascade' }),
  /** Where the line stands on the statement. */
  position: integer('position').notNull(),
  label: text('label').notNull(),
  policyNo: text('policy_no'),
  /** The coverage type the statement prints for the line, in its own words. Null when it prints none. */
  coverageType: text('coverage_type'),
  /** What the reading made of the line. Used only when no coverage type is printed. */
  kind: text('kind').$type<PremiumKind>().notNull(),
  insured: text('insured').$type<Insured>(),
  /** Null when the amount could not be read. */
  amountSen: sen('amount_sen'),
  /** The statement is addressed to someone other than the person it is filed under. Only that is kept, never the name. */
  issuedToOther: boolean('issued_to_other').notNull().default(false),
  /** The relief the person picked, where the rules leave a choice. */
  chosen: text('chosen').$type<CoverageCode>(),
  /** What the person said the line covers, where the printed type is not one the rules know. `none`: nothing that counts. */
  said: text('said').$type<Coverage | 'none'>(),
  /** The relief and amount last suggested for the line. A suggestion the person removed is not made again by itself. */
  offered: text('offered'),
  claimId: uuid('claim_id').references(() => claims.id, { onDelete: 'set null' }),
}, t => [index('document_premiums_document').on(t.documentId), index('document_premiums_claim').on(t.claimId)])

/** Whether the person pays for a policy whose statement is issued to someone else. Asked once, and followed for every later statement of that policy. */
export const policyAnswers = pgTable('policy_answers', {
  personId: uuid('person_id').notNull().references(() => people.id, { onDelete: 'cascade' }),
  /** The policy number, letters and digits only. A statement that prints none is known by its document. */
  policyKey: text('policy_key').notNull(),
  pays: boolean('pays').notNull(),
  createdAt: createdAt(),
}, t => [primaryKey({ columns: [t.personId, t.policyKey] })])

/** Two documents that look like the same bill, which the person said are different. Stored once, with the lower ID first. */
export const documentDistinct = pgTable('document_distinct', {
  a: uuid('a').notNull().references(() => documents.id, { onDelete: 'cascade' }),
  b: uuid('b').notNull().references(() => documents.id, { onDelete: 'cascade' }),
}, t => [primaryKey({ columns: [t.a, t.b] }), index('document_distinct_b').on(t.b), check('document_distinct_order', sql`${t.a} < ${t.b}`)])

/**
 * What a document is proof for: a claim, an income in general, or one payment or cost of an income. A link is evidence only: it changes
 * no figure. `auto` is one the matching made by itself, which the person can take off like any other.
 */
export const documentLinks = pgTable('document_links', {
  id: id(),
  documentId: uuid('document_id').notNull().references(() => documents.id, { onDelete: 'cascade' }),
  claimId: uuid('claim_id').references(() => claims.id, { onDelete: 'cascade' }),
  sourceId: uuid('source_id').references(() => incomeSources.id, { onDelete: 'cascade' }),
  eventId: uuid('event_id').references(() => incomeEvents.id, { onDelete: 'cascade' }),
  auto: boolean('auto').notNull().default(false),
}, t => [
  uniqueIndex('document_links_claim').on(t.documentId, t.claimId),
  uniqueIndex('document_links_source').on(t.documentId, t.sourceId),
  uniqueIndex('document_links_event').on(t.documentId, t.eventId),
  index('document_links_event_id').on(t.eventId),
  check('document_link_target', sql`num_nonnulls(${t.claimId}, ${t.sourceId}, ${t.eventId}) = 1`),
])

/**
 * "Not this document": the person took a document off a claim, an income or a payment. The matching never links or offers that pair
 * again, and a payslip is no longer counted for a job it was taken off. Linking the pair by hand forgets it.
 */
export const documentRefusals = pgTable('document_refusals', {
  id: id(),
  documentId: uuid('document_id').notNull().references(() => documents.id, { onDelete: 'cascade' }),
  claimId: uuid('claim_id').references(() => claims.id, { onDelete: 'cascade' }),
  sourceId: uuid('source_id').references(() => incomeSources.id, { onDelete: 'cascade' }),
  eventId: uuid('event_id').references(() => incomeEvents.id, { onDelete: 'cascade' }),
}, t => [
  uniqueIndex('document_refusals_claim').on(t.documentId, t.claimId),
  uniqueIndex('document_refusals_source').on(t.documentId, t.sourceId),
  uniqueIndex('document_refusals_event').on(t.documentId, t.eventId),
  check('document_refusal_target', sql`num_nonnulls(${t.claimId}, ${t.sourceId}, ${t.eventId}) = 1`),
])

export type TransferWhat = 'side' | 'job' | 'none'

/**
 * What a notice of money received says besides who paid, how much and when, which are the document's own details, and what the person
 * accepted it as. Money received is not income by itself: nothing is counted from here until `what` is set by the person.
 */
export const transfers = pgTable('transfers', {
  documentId: uuid('document_id').primaryKey().references(() => documents.id, { onDelete: 'cascade' }),
  reference: text('reference'),
  /** The last four digits of the account it went into. The whole number is never stored. */
  accountLast4: text('account_last4'),
  /** `side`: a payment of that side income. `job`: proof of pay from that job, which adds nothing to it. `none`: not income. Null until accepted. */
  what: text('what').$type<TransferWhat>(),
  sourceId: uuid('source_id').references(() => incomeSources.id, { onDelete: 'set null' }),
  decidedAt: at('decided_at'),
})

/** What the person said money from one payer is. Later transfers from that payer are suggested the same way, and still wait to be accepted. */
export const payerAnswers = pgTable('payer_answers', {
  personId: uuid('person_id').notNull().references(() => people.id, { onDelete: 'cascade' }),
  /** One key however the payer's name is printed. */
  payerKey: text('payer_key').notNull(),
  payerName: text('payer_name').notNull(),
  what: text('what').$type<TransferWhat>().notNull(),
  /** The income it belongs to. Null for `none`, and for side work that is added, named after the payer, when the first transfer is accepted. */
  sourceId: uuid('source_id').references(() => incomeSources.id, { onDelete: 'cascade' }),
  /** For side work still to be added: whether it is regular. Null until answered. */
  isRegular: boolean('is_regular'),
  /** For ongoing side work still to be added: whether it is a business. Null until answered. */
  isBusiness: boolean('is_business'),
  createdAt: createdAt(),
}, t => [primaryKey({ columns: [t.personId, t.payerKey] })])

export const holds = pgTable('holds', {
  id: id(),
  personId: uuid('person_id').notNull().references(() => people.id, { onDelete: 'cascade' }),
  year: integer('year').notNull(),
  reason: text('reason').$type<'audit' | 'property' | 'other'>().notNull(),
  note: text('note'),
  createdAt: createdAt(),
  releasedAt: at('released_at'),
}, t => [index('holds_year').on(t.personId, t.year)])

/** Never updated. Filing again adds the next version. */
export const filings = pgTable('filings', {
  personId: uuid('person_id').notNull().references(() => people.id, { onDelete: 'restrict' }),
  year: integer('year').notNull(),
  version: integer('version').notNull(),
  filedOn: date('filed_on', { mode: 'string' }).notNull(),
  snapshot: jsonb('snapshot').$type<FiledSnapshot>().notNull(),
  /** What was paid to LHDN after this filing, or refunded when negative. Null until the owner says so. */
  settledSen: sen('settled_sen'),
  createdAt: createdAt(),
}, t => [primaryKey({ columns: [t.personId, t.year, t.version] })])

export const settings = pgTable('settings', {
  key: text('key').primaryKey(),
  value: text('value').notNull(),
})

/** Where the copy of each backup away from this server goes. One at a time. */
export const backupDestination = pgTable('backup_destination', {
  only: boolean('only').primaryKey().default(true),
  provider: text('provider').$type<OffsiteProvider>().notNull(),
  /** The bucket, for storage that has one. */
  detail: text('detail'),
  /** The sign-in and where to put the copy, encrypted. Only the backup container opens it. */
  encryptedSettings: text('encrypted_settings').notNull(),
  connectedAt: at('connected_at').notNull().defaultNow(),
  /** Set by the app. The backup container sends a test file and records how it went. */
  testRequestedAt: at('test_requested_at'),
  testedAt: at('tested_at'),
  testProblem: text('test_problem').$type<OffsiteProblem>(),
  /** One short line of what the provider said about a failed test. No address, number or sign-in is in it. */
  testReason: text('test_reason'),
}, t => [check('backup_destination_only', sql`${t.only}`)])

/** The AI services someone has added. At most one is in use, and reading is off when none is. */
export const aiServices = pgTable('ai_services', {
  id: id(),
  kind: text('kind').$type<AiServiceKind>().notNull(),
  address: text('address'),
  encryptedKey: text('encrypted_key').notNull(),
  keyEnding: text('key_ending').notNull(),
  model: text('model').notNull(),
  readsPhotos: boolean('reads_photos').notNull(),
  inUse: boolean('in_use').notNull(),
  createdAt: createdAt(),
}, t => [uniqueIndex('ai_services_one_in_use').on(t.inUse).where(sql`${t.inUse}`)])

export const chats = pgTable('chats', {
  /** Made by the page, so a conversation has its address before the first reply. */
  id: uuid('id').primaryKey(),
  personId: uuid('person_id').notNull().references(() => people.id, { onDelete: 'cascade' }),
  /** Encrypted, because it is the start of the first message. */
  title: text('title').notNull(),
  createdAt: createdAt(),
  updatedAt: at('updated_at').notNull().defaultNow(),
}, t => [index('chats_person').on(t.personId, t.updatedAt)])

export const chatMessages = pgTable('chat_messages', {
  id: id(),
  chatId: uuid('chat_id').notNull().references(() => chats.id, { onDelete: 'cascade' }),
  position: bigint('position', { mode: 'number' }).generatedAlwaysAsIdentity(),
  role: text('role').$type<'user' | 'assistant'>().notNull(),
  /** Encrypted parts and metadata. */
  content: text('content').notNull(),
  createdAt: createdAt(),
}, t => [index('chat_messages_chat').on(t.chatId, t.position)])

/** Written to the person's income only when they press Add. */
export const incomeSuggestions = pgTable('income_suggestions', {
  id: id(),
  chatId: uuid('chat_id').notNull().references(() => chats.id, { onDelete: 'cascade' }),
  personId: uuid('person_id').notNull().references(() => people.id, { onDelete: 'cascade' }),
  status: text('status').$type<'open' | 'added' | 'dismissed'>().notNull().default('open'),
  /** Encrypted change. */
  content: text('content').notNull(),
  createdAt: createdAt(),
}, t => [index('income_suggestions_chat').on(t.chatId)])

/** Replayed after a restore, so an old backup cannot bring back a deleted document. */
export const deletionLog = pgTable('deletion_log', {
  sha256: text('sha256').primaryKey(),
  deletedAt: at('deleted_at').notNull().defaultNow(),
})

/** Yearly answers to "these are past their keep date". */
export const retentionReviews = pgTable('retention_reviews', {
  askedIn: integer('asked_in').primaryKey(),
  answer: text('answer').$type<'keep' | 'binned'>().notNull(),
  answeredAt: at('answered_at').notNull().defaultNow(),
})

/** Lets someone's phone add documents for them, and nothing else. The key itself is never stored. */
export const phoneKeys = pgTable('phone_keys', {
  id: id(),
  personId: uuid('person_id').notNull().references(() => people.id, { onDelete: 'cascade' }),
  sha256: text('sha256').notNull(),
  createdAt: createdAt(),
  lastUsedAt: at('last_used_at'),
}, t => [uniqueIndex('phone_keys_sha256').on(t.sha256)])

/** A way to sign in from one device. Only the public half of the key is stored. */
export const passkeys = pgTable('passkeys', {
  id: id(),
  name: text('name').notNull(),
  credentialId: text('credential_id').notNull(),
  publicKey: text('public_key').notNull(),
  counter: bigint('counter', { mode: 'number' }).notNull(),
  transports: jsonb('transports').$type<string[]>().notNull().default([]),
  createdAt: createdAt(),
  lastUsedAt: at('last_used_at'),
  /** Set while a removal can still be undone. It no longer signs anyone in. */
  removedAt: at('removed_at'),
}, t => [uniqueIndex('passkeys_credential_id').on(t.credentialId)])

/** Lets a phone add documents for one person for a few minutes, after it scans a code. The link itself is never stored. */
export const phoneLinks = pgTable('phone_links', {
  id: id(),
  personId: uuid('person_id').notNull().references(() => people.id, { onDelete: 'cascade' }),
  year: integer('year').notNull(),
  sha256: text('sha256').notNull(),
  createdAt: createdAt(),
  expiresAt: at('expires_at').notNull(),
  stoppedAt: at('stopped_at'),
}, t => [uniqueIndex('phone_links_sha256').on(t.sha256)])

/** What a link was sent, so the computer that opened it can show each file as it arrives. */
export const phoneLinkFiles = pgTable('phone_link_files', {
  id: id(),
  linkId: uuid('link_id').notNull().references(() => phoneLinks.id, { onDelete: 'cascade' }),
  fileName: text('file_name').notNull(),
  status: text('status').$type<Exclude<LinkFileStatus, 'lost'>>().notNull().default('arriving'),
  documentId: uuid('document_id').references(() => documents.id, { onDelete: 'set null' }),
  createdAt: createdAt(),
}, t => [index('phone_link_files_link').on(t.linkId)])

export const ruleNotices = pgTable('rule_notices', {
  id: id(),
  url: text('url').notNull().unique(),
  title: text('title').notNull(),
  foundAt: at('found_at').notNull().defaultNow(),
  dismissedAt: at('dismissed_at'),
  /** For a change in LHDN's table of reliefs: the year and the rows as they were before and after, kept as read that day. */
  changes: jsonb('changes').$type<unknown>(),
})

/** The owner's changes to a year's rules. Undone ones are kept, so nothing is lost. */
export const ruleEdits = pgTable('rule_edits', {
  id: id(),
  year: integer('year').notNull(),
  target: text('target').notNull(),
  action: text('action').notNull(),
  value: jsonb('value').$type<unknown>(),
  base: jsonb('base').$type<unknown>(),
  parent: text('parent'),
  source: jsonb('source').$type<unknown>().notNull(),
  createdAt: createdAt(),
  undoneAt: at('undone_at'),
}, t => [index('rule_edits_year').on(t.year)])

/** A text an AI read for changes to the rules, and its raw answer, waiting for the owner. */
export const ruleProposals = pgTable('rule_proposals', {
  id: id(),
  year: integer('year').notNull(),
  title: text('title').notNull(),
  url: text('url'),
  /** Encrypted. */
  readText: text('read_text').notNull(),
  proposals: jsonb('proposals').$type<unknown>().notNull(),
  /** Of the text and the year. */
  sha256: text('sha256').notNull(),
  /** The notice this was drafted from, when it was. */
  noticeId: uuid('notice_id').references(() => ruleNotices.id, { onDelete: 'set null' }),
  createdAt: createdAt(),
}, t => [uniqueIndex('rule_proposals_sha256').on(t.sha256)])

/** Email accounts Relio looks through. It only ever reads them. */
export const mailboxes = pgTable('mailboxes', {
  id: id(),
  personId: uuid('person_id').notNull().references(() => people.id, { onDelete: 'cascade' }),
  address: text('address').notNull(),
  host: text('host').notNull(),
  encryptedPassword: text('encrypted_password').notNull(),
  /** Mail from before this day is never looked at. */
  since: date('since', { mode: 'string' }).notNull(),
  /** Why the last check stopped early. Null when it finished. */
  problem: text('problem').$type<MailProblem>(),
  checkedAt: at('checked_at'),
  /** Held while a check runs. A check that died lets go when this passes. */
  busyUntil: at('busy_until'),
  createdAt: createdAt(),
}, t => [uniqueIndex('mailboxes_address').on(t.address)])

/** How far each folder has been read. */
export const mailFolders = pgTable('mail_folders', {
  mailboxId: uuid('mailbox_id').notNull().references(() => mailboxes.id, { onDelete: 'cascade' }),
  path: text('path').notNull(),
  /** When the mail server changes this, its message numbers have started again. */
  uidValidity: text('uid_validity').notNull(),
  lastUid: bigint('last_uid', { mode: 'number' }).notNull(),
}, t => [primaryKey({ columns: [t.mailboxId, t.path] })])

/** How far one folder has been read for a year. */
export interface YearMark { uidValidity: string, lastUid: number, done: boolean }

/** A year of older mail someone asked to have gone through, for one mailbox. New mail is followed apart from this. */
export const mailYears = pgTable('mail_years', {
  mailboxId: uuid('mailbox_id').notNull().references(() => mailboxes.id, { onDelete: 'cascade' }),
  year: integer('year').notNull(),
  /** By folder path. A check that stops anywhere goes on from these. */
  folders: jsonb('folders').$type<Record<string, YearMark>>().notNull().default({}),
  /** The date on the last email passed, to say how far it is. */
  reachedOn: date('reached_on', { mode: 'string' }),
  /** Null while there is still mail from that year to go through. */
  doneAt: at('done_at'),
  createdAt: createdAt(),
}, t => [primaryKey({ columns: [t.mailboxId, t.year] })])

/**
 * Years of mailboxes that were to be gone through once more for money received, when the checks collected it by themselves.
 * They no longer do. The rows left say that what was collected is still to be taken off the list (see dropCollectedCredits), which empties this.
 */
export const mailRelooks = pgTable('mail_relooks', {
  mailboxId: uuid('mailbox_id').notNull().references(() => mailboxes.id, { onDelete: 'cascade' }),
  year: integer('year').notNull(),
  folders: jsonb('folders').$type<Record<string, YearMark>>().notNull().default({}),
  doneAt: at('done_at'),
  createdAt: createdAt(),
}, t => [primaryKey({ columns: [t.mailboxId, t.year] })])

/** An email that may matter for tax. The email itself stays in the mailbox until someone presses Keep. */
export const mailFinds = pgTable('mail_finds', {
  id: id(),
  mailboxId: uuid('mailbox_id').notNull().references(() => mailboxes.id, { onDelete: 'cascade' }),
  personId: uuid('person_id').notNull().references(() => people.id, { onDelete: 'cascade' }),
  /** Hash of the message's own ID, so a copy in another folder or mailbox is found once. */
  messageKey: text('message_key').notNull(),
  sentOn: date('sent_on', { mode: 'string' }).notNull(),
  /** reading: its files are in Records, but the AI service has not read them yet. */
  status: text('status').$type<'waiting' | 'reading' | 'kept' | 'dismissed'>().notNull().default('waiting'),
  /** Encrypted summary. Emptied some time after the email was dealt with, until when that can be undone. */
  content: text('content'),
  handledAt: at('handled_at'),
  /** The documents keeping it added, so that they can be taken back. */
  documentIds: uuid('document_ids').array().notNull().default([]),
  createdAt: createdAt(),
}, t => [uniqueIndex('mail_finds_message').on(t.personId, t.messageKey), index('mail_finds_waiting').on(t.personId, t.status)])

/** Passwords that open someone's locked files. Payroll systems use the same one every month. */
export const filePasswords = pgTable('file_passwords', {
  id: id(),
  personId: uuid('person_id').notNull().references(() => people.id, { onDelete: 'cascade' }),
  encryptedPassword: text('encrypted_password').notNull(),
  createdAt: createdAt(),
  lastUsedAt: at('last_used_at'),
  /** False for one saved before the documents each password opens were noted, so its count may be short. */
  counted: boolean('counted').notNull().default(true),
  /** Set by Remove. It is no longer tried, and is deleted for good once Undo is out of reach. */
  removedAt: at('removed_at'),
}, t => [index('file_passwords_person').on(t.personId)])

/** The saved password that opens a document. The document itself is kept locked, as it arrived. */
export const filePasswordUses = pgTable('file_password_uses', {
  documentId: uuid('document_id').primaryKey().references(() => documents.id, { onDelete: 'cascade' }),
  passwordId: uuid('password_id').notNull().references(() => filePasswords.id, { onDelete: 'cascade' }),
}, t => [index('file_password_uses_password').on(t.passwordId)])

/** Senders someone never wants to see again. */
export const mailSkips = pgTable('mail_skips', {
  id: id(),
  mailboxId: uuid('mailbox_id').notNull().references(() => mailboxes.id, { onDelete: 'cascade' }),
  sender: text('sender').notNull(),
}, t => [uniqueIndex('mail_skips_sender').on(t.mailboxId, t.sender)])

/** Senders someone always wants picked up, though nothing about their mail says tax. The opposite of a skip. */
export const mailPicks = pgTable('mail_picks', {
  id: id(),
  mailboxId: uuid('mailbox_id').notNull().references(() => mailboxes.id, { onDelete: 'cascade' }),
  sender: text('sender').notNull(),
  /** Words the subject must have, separated by spaces. Null takes everything from the sender. */
  words: text('words'),
  /** What their mail is listed as when nothing else says. */
  what: text('what').$type<MailWhat>().notNull(),
}, t => [uniqueIndex('mail_picks_sender').on(t.mailboxId, t.sender)])

/**
 * Work that goes on after the request that asked for it has ended: keeping emails, reading documents, looking through a mailbox.
 * The server works through them itself, so leaving the page, reloading it or restarting the server loses nothing.
 */
export const jobs = pgTable('jobs', {
  id: id(),
  /** Whose records it is for. Null for what belongs to nobody, such as reading a rule change. */
  personId: uuid('person_id').references(() => people.id, { onDelete: 'cascade' }),
  kind: text('kind').$type<JobKind>().notNull(),
  /** A hash of who asked for what. Only one job with a key can be waiting or running, so pressing twice starts one. */
  key: text('key').notNull(),
  /** Encrypted. What was asked for, as the request gave it. */
  input: text('input').notNull(),
  state: text('state').$type<JobState>().notNull().default('queued'),
  /** Which part of the work it is on, when it has more than one. */
  stage: text('stage'),
  done: integer('done').notNull().default(0),
  total: integer('total').notNull().default(0),
  /** Encrypted. How each item ended, written as each one ends, and what the whole came to. */
  result: text('result'),
  /** The kind of failure, and one short line written by Relio. Never an error's own message. */
  errorClass: text('error_class'),
  errorMessage: text('error_message'),
  /** Asked to stop. It stops after the item it is on. */
  cancelRequested: boolean('cancel_requested').notNull().default(false),
  /** How many times it was started, to give up on one that keeps bringing the server down. */
  attempts: integer('attempts').notNull().default(0),
  createdAt: createdAt(),
  startedAt: at('started_at'),
  finishedAt: at('finished_at'),
  /** When the person saw how it ended. Until then it stays in view. */
  seenAt: at('seen_at'),
}, t => [
  uniqueIndex('jobs_active_key').on(t.key).where(sql`${t.state} in ('queued', 'running')`),
  index('jobs_open').on(t.state, t.createdAt),
  check('jobs_state_known', sql`${t.state} in ('queued', 'running', 'done', 'failed', 'cancelled')`),
])
