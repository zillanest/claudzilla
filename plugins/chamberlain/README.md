# chamberlain

A settings pane: every claudzilla setting, with all its choices on its row, beside the chat.

Open it with alt+s, the Settings button on the margin rail's top row, or `/claudzilla-settings`. The pane docks in the side panel until you press Escape, twice if you clicked the list. The arrow keys work as soon as it opens: up and down move, left and right change and save a value. A click on a choice saves it too.

- **Theme:** on the `theme` row, `←` and `→` switch to the previous or next theme, going round at both ends, and save it at once. Enter or a click on the name opens a list of themes, and so do `/claudzilla-theme`, `/claudzilla theme` and, while claudzilla's theme is active, `/theme`. The list shows ten themes at a time and scrolls. In it, arrow keys try a theme, Enter keeps it and Esc undoes it. The `open folder` button on its bottom border closes it and opens your `themes` folder, where each theme is one file.
- **Where it saves:** a pane edit never writes a file your project commits. A value shared with your project goes to `.claude/claudzilla.local.json`, and a default for all projects goes to `~/.claude/claudzilla.json`. `allowMain` is meant for one repo, so turning it on writes the repo's `.claude/claudzilla.local.json`.
- **Ballot suggestion:** the BALLOT `suggestion` row also writes `promptSuggestionEnabled` in the config folder's `settings.overrides.json`. It sets the key for `both` and `claude`, and removes it for `ballot`. While Claude Code's own suggestion is on, an unset or `ballot` row shows `both`.
- **Not covered:** lists, such as the guard's word lists, stay file edits ([CONFIGURATION.md](../../CONFIGURATION.md)).
- **Experiments:** each experimental row shows its stage: `new` in its first release, `trial` while it is off by default, and `proven` once it is on by default. A pane too narrow for every row's choices drops the stage words from the list, and the row's detail still shows its stage.

## Install

claudzilla's `install.sh` installs it, as the `chamberlain` part, and binds alt+s unless you gave that key another job.

## Needs

Tested with Claude Code 2.1.357; mod events and methods can change between releases. `node` and claudzilla's `hooks/rules-guard.mjs` and `hooks/experimental.mjs` list the settings; `git` finds the repo and the version.

## Develop

`claude --plugin-dir plugins/chamberlain` loads it and writes the API types `tsconfig.json` points at; `claude plugin test plugins/chamberlain` runs the tests.
