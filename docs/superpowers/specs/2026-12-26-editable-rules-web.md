# Editable rules: the web part

Follows `2026-12-26-editable-rules-design.md`. Types are in `apps/web/shared/rules.ts`.

| Route | Takes | Gives |
|---|---|---|
| `GET /api/rules/list?year` | | `RulesView` |
| `GET /api/rules/detail?year&target` | | `RuleDetail` |
| `POST /api/rules/preview` | `{ year, change: RuleChange }` | `RulePreview` |
| `POST /api/rules/edits` | `{ year, change: RuleChange, source?: string }` | `{ target }` |
| `GET /api/rules/drafts` | | `RuleDraftView[]` |
| `POST /api/rules/drafts` | multipart `file` with `?year`, or JSON `{ year, text, title? }`, or JSON `{ noticeId }` | `{ id }` |
| `POST /api/rules/drafts/:id/preview` | `{ targets }` | `RulePreview` |
| `POST /api/rules/drafts/:id/approve` | `{ targets }` | `{ saved }` |
| `DELETE /api/rules/drafts/:id` | | |

`GET /api/rules` keeps notices, watch and LHDN state. Each notice gains `canDraft: boolean`; `drafts` leaves it.
`YearView` gains `off: string[]`, the codes that are switched off.

- A preview runs the real save inside a transaction, reads the estimates, and rolls back. It can never differ from saving.
- A draft keeps the text and the model's raw proposals. Checking them again on every read means a draft can never be stale.
- Pages: `/rules` (list, news, drafts) and `/rules/<target>` (one rule). Settings links there.
