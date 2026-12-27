---
name: workplan
description: Use when an approved spec or a clear request needs an implementation plan before building, in code or outside it. Writes plan.md in the job's docs/chancery/ folder, reviews project plans, then asks how to run it. Replaces superpowers:writing-plans.
---

# Workplan

Turn an approved spec or settled request into a short, checkable plan before building.

## Every reply

- Keep chat replies short. Save the full plan in `plan.md` and show only a summary table and execution choice in chat.

## Flow

```text
job folder, scope and size, files and tasks, draft,
self-check (Small) or reviewer (Project), approval and handoff
```

1. **Job folder.** When `blueprint` hands off a spec, save `plan.md` beside `spec.md` in `docs/chancery/<YYYY-MM-DD>-<topic>/`, unless the user names a path.
   - With no spec on a code job, save `docs/chancery/<YYYY-MM-DD>-<topic>/plan.md` dated today (see `reference.md`). For non-code work, see `reference.md`.
   - If several Chancery folders could match, or `plan.md` already exists and the user did not ask to update it, ask in one line first.
   - Never commit an excluded plan unless the user asks.
2. **Scope and size.** Keep `blueprint`'s size when a spec gives one; otherwise size the work.
   - Small means one sitting, one part and a clear done, even with several tasks. A project has several parts or sittings, or an unclear done.
   - Suggest splitting a spec that spans independent subsystems into separate plans before drafting.
   - For non-code work, see `reference.md`.
3. **Files and tasks.** Map every file to create or modify before defining tasks, giving each file one clear job.
   - Make each task the smallest unit with its own failing test that a reviewer could reject alone. Fold setup and docs into the task that needs them. A pure move starts from a passing baseline instead.
4. **Draft.** Draft inline for a Small plan, a non-code plan, a plan with no spec, or when Steward is off.
   - Small work gets a short plan, a line or two per section. A project gets the full plan.
   - For a Project code plan from a settled `spec.md` with Steward on, send the writer brief in `reference.md` to a fresh general-purpose agent in Steward's plan writer role, and send fix rounds via `SendMessage`.
   - Leave out the `**Spec:**` line when a plan has no spec.
   - Check `plan.md` against `## Step rules`, `## Plan layout` and the writing rules before the check step.
5. **Check.**
   - **Small:** the draft check is enough. Also confirm that code fences close and no spec lines disagree.
   - **Project:** give a one-line cost notice first, then send a fresh agent the prompt in `reviewer-prompt.md` with the domain, `plan.md` path, and `spec.md` path (or chat requirements when there is no spec) filled in.
   - Fix clear gaps in `plan.md`, and run a scoped re-check when a fix alters shared interfaces or several tasks.
   - Never pick a side when two spec lines disagree. Bring spec contradictions or design-changing findings back to the user as Decisions first.
6. **Gate and handoff.** Build nothing until the user approves `plan.md`. Reply with `**TL;DR:**` naming the `plan.md` path and task count, followed by a compact task table (`#`, `task`, `files`, `verify`).
   - For a code plan when the user has not chosen an execution method, add one two-row `Decision` table (`Subagent-driven` via `superpowers:subagent-driven-development` vs `Native` via `superpowers:executing-plans`) with `**Recommend:**`, `**Why:**` (task count, interface coupling, mistake cost), and `**Gives up:**`.
   - Add no fresh-session option row to that table. When context is large, suggest a fresh session separately, or follow Baton's `**Run in:**` line after a blank line under `**Gives up:**`.
   - When the user already chose an execution method, or for a non-code plan, skip the `Decision` table and end with `**Next:**` asking to approve `plan.md`.

## Plan layout

The plan follows reply layout and `writing.md`. Keep every prose bullet and paragraph under 40 words, use `→ verify:` on task steps, and leave out `**Spec:**` when a plan has no spec.

| section | content |
| --- | --- |
| Header | `# <Title> Implementation Plan`, `**TL;DR:**` under 30 words, `**Goal:**`, `**Architecture:**` and `**Tech Stack:**` on code plans, and `**Spec:** <path>` only when a spec file exists |
| `## Files` | table of `action`, `path`, and `job` (`Create`, `Modify`, `Test`) |
| `## Global Constraints` | project-wide limits and exact values from the spec or request, one bullet each |
| `## Review Focus` | up to 5 inputs or conditions the spec does not mention, likeliest to bite a user first, each with the behaviour a person would expect and the task test that pins it, or `None found.` after checking |
| `### Task N: <Name>` | English word `Task` with a numbered ID (`Task 1`), `**Files:**`, `**Interfaces:**` (`Consumes:` and `Produces:` with exact signatures), and `- [ ]` steps ending in `→ verify: <command and expected result>`. On code plans, the steps run in this order: failing check, implementation, pass check, then a commit of the task's files with its subject |

## Step rules

- **Test step:** one nested bullet per case, with its name, input and exact expected value. Never drop a value to meet the word limit. A `grep` proves text, not behaviour.
- **Code step:** the file, exact signature, values the spec pins and where each input comes from. Add one line of approach when several designs fit. "Implement" alone is a gap. No full function bodies.
- **Code facts:** open every line a step rests on. A fact you cannot check becomes a probe step with an action for each outcome.
- **One task at a time:** an implementer sees only their own task, so repeat each Global Constraints value it uses.
- **Live check:** when a user can see the change, the last task briefs `taster` with the spec's live `Verify` lines.
- **Coverage, last:** re-read the spec. Tie every design, failure case, `Left to the builder` and `Verify` line to a step, then match names and types across tasks.
