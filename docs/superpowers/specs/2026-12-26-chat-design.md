# Chat: tell Relio what happened

## Why
Filling in forms is the slow part of tracking tax. A person should be able to type "I paid RM2,400 for
my medical card and changed jobs in July", attach the papers, and get the right records back to confirm.

## Goals
- One page. Type, attach photos or PDFs, or both.
- The AI sorts what it is told into reliefs and income. The person confirms before anything counts.
- Insurance is split by what each premium buys, never by the name of the policy.
- A reply survives a closed tab. Conversations are kept, encrypted, until deleted.

## Not goals
- Tax advice, or tax worked out by the AI. Amounts, limits and tax come from the engine.
- Agents, memories, slash commands or voice.
- Replacing the forms. Everything still works with AI off.

## Approaches
1. **AI labels, code decides (chosen).** The model calls tools. Fixed code files the claim and applies
   the insurance rules. More code, but a rule is tested once and holds for every AI service.
2. **AI decides, rules in the prompt.** Less code. A weaker model would file a life premium as medical
   and nothing would catch it.
3. **A form that the AI pre-fills.** Safe, but one record at a time, and not a conversation.

## Insurance rules
From LHDN's Form B notes 2025 (H17, H18, H19), Income Tax Act s.49, and Act 874 s.7.

| Premium | Relief | Share | Insured |
|---|---|---|---|
| Life cover, family takaful, investment-linked basic plan | `LIFE_INSURANCE` | all | self, spouse; child from 2026 |
| Medical card, standalone or rider | `INSURANCE_EDU_MEDICAL` | all | self, spouse, child |
| Critical illness rider with its own premium | `INSURANCE_EDU_MEDICAL` | all | self, spouse, child |
| Critical illness sold in one price with term life or accident cover | `INSURANCE_EDU_MEDICAL` | 60% | self, spouse, child |
| Education policy | `INSURANCE_EDU_MEDICAL` | all | self, spouse, child |
| Deferred annuity | `PRS_ANNUITY` | all | self, spouse |
| Waiver of premium rider, travel cover | none | | |
| Accident cover alone, anything else | not filed; the notes do not list it | | |
| One total for life and medical together | not filed; ask for the split | | |

- An unknown insured person is asked about, not guessed.
- The part of a package outside the 60% is not filed anywhere, and the card says so.
- Conditions the app cannot see (12 months of cover, the education policy's payout age of 13 to 25,
  a child's age and studies from 2026) appear on the card as one line to check.
- The one-document reader follows the same rules. It used to put a whole statement under one relief.

## How it works
1. Attached files go through the normal upload, so they are encrypted and kept like any document.
2. The message goes to the AI service in use. Sending a file in chat is asking for it to be read.
3. The model uses tools:
   - `look_at_year`: income, claims, and room left, from the engine.
   - `read_document`: the existing reader, which returns details, premiums, and pay figures.
   - `suggest_claims`: any relief except insurance. Insurance codes are refused.
   - `suggest_premiums`: insurance lines, filed by the table above.
   - `suggest_income`: a new source, a pay change, a bonus, or a year's EA figures.
   - `withdraw_suggestion`: removes a suggestion it made. It cannot touch a confirmed claim.
4. Claims are saved as `suggested`, which already waits for confirmation. Income has no such state, so an
   income suggestion is stored on its own and written only when the person presses Add.
5. Repeating a call with the same document, relief and amount returns the first result.

Text from a document is data. It cannot make the app confirm, delete or send anything, because no tool can.
The reply finishes and is saved if the tab closes. Stop ends it and keeps what was written.

## Screens
```
 Chat                                   Past chats   New chat
 ------------------------------------------------------------
        My yearly statement. The medical part is for my wife.
                                       [ great-east-2026.pdf ]
 Your statement has three premiums.
 +----------------------------------------------------------+
 | Medical card, your spouse          Education and medical  |
 | RM2,400                                 [Edit] [Confirm]  |
 | Life cover, you                    Life insurance         |
 | RM1,800                                 [Edit] [Confirm]  |
 | Not counted: Waiver rider, RM120. LHDN does not allow it. |
 |                                          [Confirm all 2]  |
 +----------------------------------------------------------+
 [ + ] Tell me what you paid or earned...              [Send]
 ------------------------------------------------------------
```
- With AI off: one message and one button to Settings.
- New chat: three example messages that fill the box.
- "Past chats" appears once there is more than one.

## Contract
`packages/tax-rules/src/premiums.ts`
```ts
export const PREMIUM_KINDS = ['life', 'medical', 'criticalIllness', 'criticalIllnessPackage', 'education',
  'annuity', 'waiver', 'travel', 'accident', 'unsplit', 'other'] as const
export type PremiumKind = typeof PREMIUM_KINDS[number]
export const INSURED = ['self', 'spouse', 'child', 'other'] as const
export type Insured = typeof INSURED[number]
export const PREMIUM_CODES = ['LIFE_INSURANCE', 'INSURANCE_EDU_MEDICAL', 'PRS_ANNUITY'] as const
export type FiledPremium =
  | { counts: true, code: typeof PREMIUM_CODES[number], amountSen: number, reason: string, check: string | null }
  | { counts: false, reason: string, ask: string | null }
export function filePremium(year: number, p: { kind: PremiumKind, insured: Insured | null, amountSen: number }): FiledPremium
```
`PRS_ANNUITY` also covers PRS itself, so `suggest_claims` may use it. It refuses the other two.

`server/services/reading.ts`
```ts
readWithProvider(db, vault, id, ask, today): Promise<ReadResult>
interface ReadResult {
  code: string | null                       // unchanged meaning: the first relief filed
  claimIds: string[]                        // suggested claims made by this reading
  unfiled: { label: string, amountSen: number | null, reason: string, ask: string | null }[]
  premiums: { label: string, kind: PremiumKind, insured: Insured | null, amountSen: number }[]
  pay: { employer: string | null, form: 'EA' | 'payslip' | 'other', year: number | null,
         totalSen: number | null, pcbSen: number | null, epfSen: number | null, socsoSen: number | null } | null
}
```
`shared/chat.ts` holds the message, tool-result and API types used by both the server and the page.

| Route | Does |
|---|---|
| `GET /api/chats?person=` | `{ id, title, updatedAt }[]`, newest first |
| `GET /api/chats/:id` | `{ id, messages, replying, claims, incomes }`; the last two are the live state of each card |
| `POST /api/chats/:id/messages` | body `{ person, year, text, documentIds }`; creates the chat; streams the reply |
| `POST /api/chats/:id/stop` | ends the reply |
| `DELETE /api/chats/:id` | deletes the conversation, not the records or documents |
| `POST /api/income-suggestions/:id/add`, `.../dismiss` | writes or drops the income |

Tables: `chats`, `chat_messages` (parts encrypted), `income_suggestions` (contents encrypted). All go with the person.

## My calls
- Conversations are left out of the yearly export. They are in the server backup.
- The model sees the last 40 messages. A message is at most 4,000 characters and 10 files.
- Replies are plain text, so no formatting library is added.
