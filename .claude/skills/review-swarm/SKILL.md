---
name: review-swarm
description: "Blind review of a change by reviewers from other model families that run the code, merged into one verdict: agreement is signal, a single report is a hypothesis to verify. Use before merging a large change, or for /review-swarm."
disable-model-invocation: true
---

# Review swarm

After Lauren Tan's adversarial review (her noodle repo) and Exact's orchestrate skill: reviewers
on a *different* model family than the author, mutually blind, each told to run the code.

## 1. Scope and intent

Name the diff (`git diff <base>...HEAD`) and state its intent in one paragraph. Reviewers judge
whether the change achieves the intent well, not whether the intent is right.

## 2. Spawn at least two families, blind

Each reviewer gets the same prompt and none of the others' output:

- the intent, the diff range, the repository path;
- "Run `npm run gate -- --fast` and the tests the change touches; a finding without evidence from
  running code is a hypothesis";
- a lens: Skeptic (correctness and failure paths), Architect (one owner, one door, deleted old
  ways, rules as checks), Minimalist (what can be deleted);
- output: findings as `file:line`, severity, the evidence, the fix.

Ways to reach other families:

- In T3: `delegate_task` with another provider (`codex` GPT, `antigravity` Gemini, `grok` or
  `cursor` Grok on the linked Mac), `role: "review"`.
- Elsewhere: `codex exec --skip-git-repo-check -o review.md "<prompt>"`, `claude -p "<prompt>"`.

## 3. Merge

Group findings by location and claim. A finding two families report is confirmed. One family's
finding is a hypothesis: reproduce it (a failing test, a run) before acting on it. Drop what
doesn't reproduce, and say so.

## 4. Act

Fix confirmed findings. If a finding is a mistake class, run the `correct` skill so it can't
recur. The verdict lists each finding, who raised it, the evidence, and what was done.
