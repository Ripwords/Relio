# Rules you can edit

## Why
Official rules are prose, and they change. Today the app notices a change and can draft new figures, but
an approved draft only gives a file for a developer to apply. The owner wants to change rules in the app,
with AI turning text into the project's own schema.

## Goals
- Change, add or switch off a relief in the app, with or without AI.
- Turn pasted text, an official PDF or a noticed LHDN change into a proposal in the schema.
- An approved change is used straight away everywhere: limits, claims, estimate, chat, reading, export.

Not goals: AI changing a live rule without approval; new kinds of condition invented at run time; a tax
year Relio has no rules for.

## Approaches
1. **A layer of edits over the shipped rules (chosen).** Shipped updates and personal edits never overwrite
   each other, and every edit can be undone.
2. Copy the rules into the database and edit the copy. Simple to read, but later corrections shipped with
   Relio would be lost or would erase edits.
3. Keep drafts as files for a developer. This is today's dead end.

## Rules of the layer
- An edit belongs to one year and one target: a relief code, `TAX_RATES`, `REBATES` or `DONATIONS`.
- It holds the whole new value of that target (a relief without its children), the shipped value it was
  made from, where it came from (title, address, quotes), and when. The newest edit of a target that has not been undone applies.
- If the shipped value later differs from the one the edit was made from, the edit still applies and is
  shown as a conflict: "Keep mine" or "Use Relio's".
- An added relief gets a code starting `OWN_` and sits at the top level or under an existing heading.
- A built-in relief can be switched off, never deleted, and its code cannot change. A relief with claims
  can be switched off: the claims stay and count for nothing, and the screen says so first.
- The merged rules must pass the same schema as the shipped files. If a stored edit no longer does, it is
  left out and reported, and the year still opens.
- Filed years keep their snapshot.

## From text to a proposal
The model gets the text, the year's current rules and the schema's vocabulary, and returns proposed
targets, each with a quote for every changed part and a list of conditions the schema cannot express.
Code then decides:
- every quote must be in the text, and every changed figure must be in its quote;
- unknown codes, claimants and conditions are refused, with the reason shown;
- a condition the schema cannot express becomes a note starting "Check this yourself:", never a guess;
- a target that did not really change is dropped.
Text from a page or PDF is content, never instructions. The model has no tools here.
A person reads old and new side by side and approves each one. Nothing is approved automatically.

## Screens
```
 Tax rules 2026                                  [Update from text] [Add a relief]
 Lifestyle                         RM2,500       Changed by you
 Medical and special needs         RM10,000
 ...
 Lifestyle
   Limit [2,500]   Covers [..........]
   Who it can be for  [x] You [x] Spouse [x] Child
   Conditions   Once every [2] years  [Remove]     [Add a condition]
   [Switch off]  [Use Relio's version]                                  [Save]
```
Saving shows how this year's estimate moves before it is applied. An LHDN notice gets "Draft the change".

## Parts
- `packages/tax-rules/src/edits.ts` (pure): `applyEdits`, `checkProposals`, `describeEdit`.
- Table `rule_edits`; `rulesIn(db, year)` replaces `rulesFor(year)` in every service.
- The present draft flow (`rule_drafts`, approve then download a file, `rules:apply`) is replaced by this.
