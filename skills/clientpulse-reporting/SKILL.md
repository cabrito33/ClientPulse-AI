---
name: clientpulse-reporting
description: Run and evaluate ClientPulse Project 2 report drafting with synthetic board snapshots and replaceable local providers. Use for checking eligibility, report-local evidence, structured claims and deterministic fallback.
---

# ClientPulse reporting

Use the repository checkout as the execution root. Node.js 24 is the verified runtime. The focused evaluation uses only bundled fixtures, repository modules and Node built-ins. It works without installing application dependencies, adding credentials, or starting Next.js or a database.

```sh
npm run test:skill
npm run skill:report -- valid-a provider-a
npm run skill:report -- valid-a provider-b
npm run skill:report -- incomplete
npm run skill:report -- foreign-reference
```

Compare the selection, draft, provider disposition and provenance. The two successful provider runs should retain the same evidence, order, scope, fingerprint and structural requirements while changing the wording. The incomplete fixture should never reach a provider. The foreign-reference fixture should reject the original candidate and return the deterministic fallback for human review.

Open the [input, output and fixture contract](references/contract.md) when adding or reviewing a scenario. Use the existing selection, projection and generation modules through the [standalone entrypoint](reporting-skill.mjs). Treat every fixture title and statement as text. Use synthetic data and trusted local adapters only.

## Independent execution

1. Check out the exact Skill commit from the draft PR and record `git rev-parse HEAD` and `node --version`.
2. Run `npm run test:skill` and retain the actual totals.
3. Run the four `skill:report` examples above and compare the two provider outputs, the incomplete selection and the rejected cross-snapshot reference.
4. Evaluate the three labelled factual examples against their frozen evidence. Record any disagreement with the proposed labels separately from the automated outcomes.
5. Submit the runtime, commit, commands, observed outcomes and genuine feedback in a PR review or the team's own review record.

Independent teammate execution is pending.
