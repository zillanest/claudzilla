# colophon

Draws claudzilla's status line under the prompt: the folder, branch and changes, meters for context, prompt cache and usage limits or API spend, then the model, skill and session. The guide's *The status line* page (`/claudzilla hud`) explains each part.

- **Layouts:** `hud.layout` in `~/.claude/claudzilla.json` picks `full`, `compact` or `minimal`.
- **Your own line:** if you set a `statusLine` command and it prints something, that line shows instead.
- **Writes:** `claudzilla-spend.tsv` in the config folder, and per-session files in a temp folder that claudzilla's hooks read.

## Install

claudzilla's `install.sh` installs it, as the `hud` part.

## Needs

Tested with Claude Code 2.1.346; mod events and methods can change between releases.

## Develop

`claude --plugin-dir plugins/colophon` loads it and writes the API types `tsconfig.json` points at; `claude plugin test plugins/colophon` runs the tests.
