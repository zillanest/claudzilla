# Workplan reference

Read the section a case needs. The flow in `SKILL.md` still applies.

## Plan writer brief

- Use only for Project code plans from a settled `spec.md` when Steward is on.
- Pass the paths of `spec.md`, `plan.md`, the cited files, `writing.md` and this skill's `SKILL.md`. Tell it to read `## Plan layout` and `## Step rules` there and follow only those. Never paraphrase them.
- Tell it to report any two spec lines, or spec and code, that disagree in its reply with both sources, and never to pick a side.
- State that a reply with no text has failed. If that happens, ask the same agent once more via `SendMessage` for the answer as text, then fall back to inline drafting if it stays empty.

## Plans without a spec

- Confirm the goal, hard constraints, and verification check from the chat and code before writing `plan.md`.
- If a design choice is still open, run `blueprint` first instead of guessing in the plan.

## Non-code plans

- Save `plan.md` beside `spec.md`. With no spec, ask where the user keeps notes and save `plan.md` there or in the job folder.
- Leave out `**Architecture:**`, `**Tech Stack:**`, and `**Interfaces:**`.
- Group `- [ ]` checklist items under clear step headings, giving each item a concrete outcome the user can tick.
- Skip the code execution `Decision` table at handoff and ask the user to approve the checklist.
