---
name: plan-template
description: The structure of a plan inside a GitHub issue (product-owner section + architect review). Use when drafting or reviewing a plan so every plan reads the same and the reviewer can check it.
---

# Plan template

Append to the issue body. Keep the whole plan under ~60 lines; a plan that needs more should be split.

```markdown
## Plan (draft)

**Problem.** <who has it, what hurts, one paragraph, no solution language>

**Outcome.** <how the world is different when this ships; one measurable signal if possible>

**Stories**
- As a <who>, I want <what>, so that <why>.

**Acceptance criteria**
1. <observable, testable behaviour>
2. ...

**Non-goals**
- <what this deliberately excludes>

**Value / size.** value <1-5> (<why>) · size <S|M|L> (<why>)  <!-- L means: propose a split -->

**Open questions**
- <only questions whose answers change the plan, or "none">

## Architect review

**Verdict.** approve | approve with changes | rework | split
**Approach.** <smallest design that meets the criteria; components and files touched>
**Risks.** 1. <risk> -> <mitigation or spike>
**Dependencies.** <issues, services, migrations; what must land first>
**Enablers.** <issue numbers or "none">
**Deviation triggers.** <what forces a re-plan: new dependency, schema/API change, scope growth>
**ADR.** <docs/decisions/NNNN-slug.md or "none">
```

Rules: criteria are numbered so the reviewer can report `AC1 ok / AC2 missing`. No technology in the Product section. No user-facing
behaviour in the Architect section beyond what the criteria already say.
