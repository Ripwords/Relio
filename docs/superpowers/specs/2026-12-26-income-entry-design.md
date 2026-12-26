# Entering a complicated year of income

## Why
A real 2026: one job with a promotion part way (two salaries), several side gigs, and freelance work.
Today that is four trips through one-question screens, "Pay change" hidden until a job exists, and a
yearly total for each gig that the person has to add up themselves.

## Goal
Enter that whole year on one page, see it all at once, and add to it as money comes in.

## Approaches
1. **One Income page, one card per source, edited in place (chosen).** Everything is visible, so two
   salaries read as two lines of one job.
2. Better wording in the current question screens. Cheaper, still many trips and nothing seen together.
3. Chat only. Good for the first telling, poor for checking, and AI is optional.

## The page
```
 Income in 2026                                        [Add income]
 ------------------------------------------------------------------
 Acme                                    Job            RM72,000
   RM5,500 a month     1 Jan to 30 Jun
   RM6,500 a month     from 1 Jul
   [Pay changed] [Bonus] [I left]                          [Edit]
 ------------------------------------------------------------------
 Freelance design                        Side work       RM7,150
   12 Mar  Logo for a cafe               +RM2,000
   20 Mar  Fonts                           -RM150
   ...
   [Add payment] [Add cost]                                [Edit]
 ------------------------------------------------------------------
 Total                                                  RM79,150
```
- **Add income** asks what it is: a job, freelance or side gigs, or other income. Then one form.
- **Job form:** employer; pay lines ("From", "Monthly pay before deductions") with "Add a promotion or pay
  change"; bonuses; "I no longer work here" with the last day. EA figures sit in a closed section, open
  from January of the next year.
- **Side work form:** what you do; is it regular; then either separate payments and costs, or
  "I only know the total". The start date is taken from the first entry unless given.
- A promotion at the same employer is a pay change. A new employer is a new job. The form says so once.
- Saving stays on the page. Quick actions open a two-field modal and return to the card.
- "Something changed" on Add leads here. The old one-question screens for income are removed.

## Rules
- Payments less costs in the year is the source's figure. Below zero counts as 0, and the card says that
  losses are not carried forward by Relio.
- A total typed by the person wins over the entries, and the card says so with a way to go back to entries.
- A one-off keeps its year rule. Entries decide the year by their own date.
- An existing yearly total keeps working unchanged. Filed snapshots do not change.

## Data
`income_events.kind` gains `paid` and `cost` (not for jobs), and a nullable `label`. `rate` and `bonus` stay
job-only. `addSource` takes `NewIncome`'s pay, bonuses, entries and total and writes them in one transaction.
