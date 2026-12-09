---
name: adr
description: Write or supersede an Architecture Decision Record in docs/decisions/. Use for any decision that is expensive to reverse (stack, data model, API shape, hosting, licence, dependency with lock-in).
---

# Architecture Decision Records

1. Find the next number: `ls docs/decisions | sort | tail -1`. Files are `NNNN-kebab-title.md`, numbers never reused.
2. Create it from this shape (keep it to one screen):

```markdown
# NNNN. <Decision, as a short imperative>

- Status: proposed | accepted | superseded by NNNN | rejected
- Date: <YYYY-MM-DD>
- Issue: #<n>

## Context
<forces and constraints, facts only>

## Decision
<what we will do, in one or two sentences>

## Alternatives considered
- <option>: <why not>

## Consequences
- <what gets easier>, <what gets harder>, <what we must now watch>

## Confirmation
<how the human confirmed: date and the message or PR>
```

3. A decision is `accepted` only after the human confirmed it in writing. Until then it is `proposed`.
4. Superseding: add the new ADR, set the old one's status to `superseded by NNNN`; never delete or rewrite history.
5. Add the entry to the index in `docs/decisions/README.md`.
6. Versions inside an ADR are the **resolved-live** versions at decision time, labelled with the date.
