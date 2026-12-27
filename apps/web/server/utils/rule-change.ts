import { bandsSchema, capSchema, claimants, predicateSchema, type Predicate } from '@relio/tax-rules'
import { z } from 'zod'
import type { Condition, RuleChange } from '../../shared/rules'
import { zName, zSen } from './input'

const isLeaf = (p: Predicate): p is Condition[number] => !('of' in p)
const zWords = z.string().trim().max(4000).nullable().transform(text => text || null)
const zCondition = z.array(predicateSchema.refine(isLeaf)).min(1).max(20)
  // Who a relief is for has its own field.
  .refine(parts => parts.length > 1 || parts[0]?.op !== 'claimant')

const zRelief = z.object({
  kind: z.literal('relief'), name: zName, limit: capSchema, covers: zWords, notes: zWords,
  claimants: z.array(z.enum(claimants)).min(1).nullable(), conditions: z.array(zCondition).max(50),
}).strict()
const zFields = z.discriminatedUnion('kind', [
  zRelief,
  z.object({ kind: z.literal('rates'), rates: bandsSchema }).strict(),
  z.object({ kind: z.literal('rebates'), selfSen: zSen, spouseSen: zSen, incomeLimitSen: zSen }).strict(),
  z.object({ kind: z.literal('donations'), percentOfIncome: z.number().int().min(0).max(100) }).strict(),
])
export const zTarget = z.string().min(1).max(100)

export const zRuleChange: z.ZodType<RuleChange, z.ZodTypeDef, unknown> = z.discriminatedUnion('action', [
  z.object({ action: z.literal('change'), target: zTarget, fields: zFields }).strict(),
  z.object({ action: z.literal('add'), parent: zTarget.nullable(), fields: zRelief }).strict(),
  z.object({ action: z.literal('off'), target: zTarget }).strict(),
  z.object({ action: z.literal('on'), target: zTarget }).strict(),
  z.object({ action: z.literal('useShipped'), target: zTarget }).strict(),
  z.object({ action: z.literal('keepMine'), target: zTarget }).strict(),
])

export const zTargets = z.object({ targets: z.array(zTarget).min(1).max(100) })
/** `version` is what the preview of these very targets gave. */
export const zApproval = zTargets.extend({ version: z.string().min(1).max(128) })
