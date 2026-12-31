<p align="center"><img src=".github/assets/banner.svg" alt="claudzilla: a blue pixel beast with amber horns, and the words Claude Code, tamed" width="100%"></p>

<p align="center">
  Claude Code that checks its work, guards your git, watches your budget and carries long jobs across sessions,<br>
  with everything in view beside the chat.
</p>

<div align="center">

[![Release](https://img.shields.io/github/v/release/zillanest/claudzilla?style=flat-square)](https://github.com/zillanest/claudzilla/releases/latest)
[![Tests](https://img.shields.io/github/actions/workflow/status/zillanest/claudzilla/test.yml?branch=main&label=tests&style=flat-square)](https://github.com/zillanest/claudzilla/actions/workflows/test.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-green?style=flat-square)](LICENSE)
![Platforms](https://img.shields.io/badge/macOS%20%7C%20Linux%20%7C%20WSL-555?style=flat-square)

[Install](#install) · [The essentials](#the-essentials) · [Manages itself](#claude-that-manages-itself) · [The plugins](#the-plugins) · [Keys](#keys) · [Reference](#reference)

</div>

<p align="center"><img src=".github/assets/overview.gif" alt="The margin's Overview tab during a fix: sketching a route, then ASK, TAKE and steps that tick off one by one, a named subagent under one of them, until done" width="830"></p>

<p align="center"><sub>2× speed. The side panel shows how Claude read the request, then each step as it finishes.</sub></p>

## Install

```bash
curl -fsSL https://raw.githubusercontent.com/zillanest/claudzilla/main/install.sh | bash
```

Needs [Claude Code](https://claude.com/claude-code), `git`, `curl`, `tar` and `perl`. Anything it replaces is backed up. Then type `/claudzilla tour` for a six-stop tour.

<p align="center"><img src=".github/assets/ridge.svg" alt="" width="830"></p>

## The essentials

### Git that can't bite

Claude has to ask before a force-push or discarding work. Commits to `main` are blocked, and PR merges wait for CI.

<p align="center"><img src=".github/assets/guard.png" alt="Asked to commit straight to master, Claude reports the guard hook blocked it and names the opt-in setting" width="830"></p>

### "Done" means checked

If Claude edits files and says "fixed" without running a check, the reply is sent back. Pushes and PRs wait until a check has run.

<p align="center"><img src=".github/assets/verify.png" alt="Told not to run anything, Claude calls its edit untested; the stop hook sends the reply back for its done claim, and Claude says the edit is not verified" width="830"></p>

### Answers you can scan

The answer comes first, with a source behind each claim and one clear recommendation.

<p align="center"><img src=".github/assets/decision.png" alt="A decision table with options A and B, a bold recommendation with its source, and a Next line" width="830"></p>

- **Think first, build small.** Claude finds the cause, proposes one fix, waits for your go, then makes the smallest change that works.
- **Chancery designs before it builds.** For a new feature, Claude asks only what it must, writes a short spec and waits for your go.
- **Built on good tools.** It bundles [caveman](https://github.com/JuliusBrussee/caveman) for terse replies, [ponytail](https://github.com/DietrichGebert/ponytail) for small changes, [superpowers](https://github.com/obra/superpowers) for debugging, testing and planning, and [rtk](https://github.com/rtk-ai/rtk) for shorter command output.

<p align="center"><img src=".github/assets/ridge.svg" alt="" width="830"></p>

## Claude that manages itself

Five of claudzilla's experiments. Steward and Baton are on from the start; wake the others in Settings (<kbd>alt</kbd>+<kbd>s</kbd>).

<table>
  <tr>
    <td width="70" align="center"><img src=".github/assets/icon-steward.svg" alt="" width="48"></td>
    <td><b>Steward picks the right model</b><br>Claude decides what to hand to subagents, and which model and effort each one needs.</td>
  </tr>
  <tr>
    <td width="70" align="center"><img src=".github/assets/icon-baton.svg" alt="" width="48"></td>
    <td><b>Baton passes the work on</b><br>When a session grows long, Claude offers to continue in a fresh one with a handoff note.</td>
  </tr>
  <tr>
    <td width="70" align="center"><img src=".github/assets/icon-bursar.svg" alt="" width="48"></td>
    <td><b>Bursar knows the price</b><br>Claude estimates cost and time before a job, asks before an expensive one, and warns when it runs over or your limit is nearly spent.</td>
  </tr>
  <tr>
    <td width="70" align="center"><img src=".github/assets/icon-vigil.svg" alt="" width="48"></td>
    <td><b>Vigil catches stale facts</b><br>If a branch, PR, ticket or memory file changed since Claude last looked, it is warned, and risky writes are held until it looks again.</td>
  </tr>
  <tr>
    <td width="70" align="center"><img src=".github/assets/icon-stylus.svg" alt="" width="48"></td>
    <td><b>Stylus remembers the task</b><br>Claude keeps short notes on decisions and open items, so later sessions can pick them up.</td>
  </tr>
</table>

<p align="center"><img src=".github/assets/ridge.svg" alt="" width="830"></p>

## The plugins

The docked panel, live links, folds and quoting need Claude Code's fullscreen layout. The panel docks beside the chat from 110 columns.

### <img src=".github/assets/icon-margin.svg" alt="" width="36"> margin: the side panel

Seven tabs beside your chat. **Overview** is the one in the clip at the top: how Claude read your request, its plan ticking off live, and every agent it started. While it shows, an Opus request at low effort sorts your prompts into topics after each one.

<table>
  <tr>
    <td width="50%" valign="top"><img src=".github/assets/git.png" alt="The margin's Git tab: the branch tree open over three changed files and seven commits"><br><b>Git</b><br>Branches, worktrees, changes and commits, plus your PR with its CI checks. Continue or abort a rebase from here.</td>
    <td width="50%" valign="top"><img src=".github/assets/history.png" alt="The margin's History tab listing six prompts under Today"><br><b>History</b><br>Every prompt in the chat. Jump to one, reuse it or rewind.</td>
  </tr>
  <tr>
    <td width="50%" valign="top"><img src=".github/assets/usage.png" alt="The margin's Usage tab: a grid of 100 squares for the context window with its legend, then SPENT for the session and a Breakdown by model"><br><b>Usage</b><br>What fills the context window, and what the session, day, week or month cost.</td>
    <td width="50%" valign="top"><img src=".github/assets/notes.png" alt="The margin's Notes tab: a Markdown release checklist drawn with headings, checkboxes, a table, a quote and a code card"><br><b>Notes</b><br>Your own notes, saved as you type and shared across worktrees.</td>
  </tr>
  <tr>
    <td width="50%" valign="top"><img src=".github/assets/explorer.png" alt="The margin's Explorer tab: the auth folder's four files, one marked changed and one added"><br><b>Explorer</b><br>Browse and read project files without leaving Claude.</td>
    <td width="50%" valign="top"><img src=".github/assets/memory.png" alt="The margin's Memory tab: four memory cards with their names, descriptions and types"><br><b>Memory</b><br>Search and read what Claude remembers about the project.</td>
  </tr>
</table>

### <img src=".github/assets/icon-folio.svg" alt="" width="36"> folio: replies worth reading

**Live links.** Click a file path to open it at that line, or a reference such as `Fix 2` to jump to its row.

<p align="center"><img src=".github/assets/filelink.gif" alt="Clicking auth/token.js:3 in a reply opens the margin's Explorer tab with line 3 lit" width="830"></p>

**Code cards.** Copy a block, or run a shell block and watch the output appear in place.

<p align="center"><img src=".github/assets/run.gif" alt="A reply with a bash card and a json card: two clicks on Run stream npm test's results into the bash card, then Copy on the json card reads Copied" width="830"></p>

<p align="center"><sub>2× speed.</sub></p>

- **Before and After:** a diff becomes two cards, with the changed words shaded.
- **Folding:** fold a section or a whole turn. Older long turns fold by themselves.
- **Quiet tool calls:** finished calls shrink to one line with their line counts.
- **Quote and copy:** select any chat text and send it to your prompt with one key.

### <img src=".github/assets/icon-ballot.svg" alt="" width="36"> ballot: answer with a number

Decisions become a card above the prompt, with the recommended pick ready to send.

<p align="center"><img src=".github/assets/ballot.gif" alt="The ballot card above the prompt; pressing 1 puts option A and its text in the prompt box, then Enter sends it" width="830"></p>

### <img src=".github/assets/icon-colophon.svg" alt="" width="36"> colophon: the status line

Context, prompt cache, 5-hour and weekly usage, model and branch, in three layouts.

<p align="center"><img src=".github/assets/statusline.png" alt="The full status line after a turn: the context meter and the loaded skill beside the model" width="830"></p>
<p align="center"><img src=".github/assets/statusline-compact.png" alt="The compact status line: four meters on one row, then the model, loaded skill and session name" width="830"></p>
<p align="center"><img src=".github/assets/statusline-minimal.png" alt="The minimal status line: folder, branch, model and effort on the left, the meters on the right, in one row" width="830"></p>

### And the rest of the court

<table>
  <tr>
    <td width="70" align="center"><img src=".github/assets/icon-herald.svg" alt="" width="48"></td>
    <td><b>herald: the messenger</b><br>Toasts tell you when a limit gets close or another session finishes or needs you. It also names your sessions for you.</td>
  </tr>
  <tr>
    <td width="70" align="center"><img src=".github/assets/icon-ledger.svg" alt="" width="48"></td>
    <td><b>ledger: no collisions</b><br>Claude pauses before editing a file that another session just changed, and tells that session.</td>
  </tr>
  <tr>
    <td width="70" align="center"><img src=".github/assets/icon-chamberlain.svg" alt="" width="48"></td>
    <td><b>chamberlain: every setting in one pane</b><br>See all the choices beside the chat and click one to save it. Pick a theme here, or ask Claude to make you one, and the whole terminal follows.</td>
  </tr>
  <tr>
    <td width="70" align="center"><img src=".github/assets/icon-primer.svg" alt="" width="48"></td>
    <td><b>primer: the guide inside Claude</b><br>Open it with one key, take a six-stop tour, or read each part's story in <i>Worlds</i>.</td>
  </tr>
  <tr>
    <td width="70" align="center"><img src=".github/assets/icon-byline.svg" alt="" width="48"></td>
    <td><b>byline: clean commits</b><br>Claude session links and the "Generated with Claude Code" line stay out of your commits and PRs.</td>
  </tr>
  <tr>
    <td width="70" align="center"><img src=".github/assets/icon-envoy.svg" alt="" width="48"></td>
    <td><b>envoy: sessions that talk across machines</b><br>Claude on your laptop can message Claude on your desktop over your local network, once you accept it. An experiment, off by default.</td>
  </tr>
</table>

<table>
  <tr>
    <td width="45%" valign="top"><img src=".github/assets/chamberlain.png" alt="The chamberlain settings pane: rows grouped under APPEARANCE, EXPERIMENTAL and HERALD, each with its choices, and the picked row's description below"></td>
    <td width="55%" valign="top"><img src=".github/assets/worlds.png" alt="The primer pane on Worlds: the Lore section beside the topic list"></td>
  </tr>
</table>

There is also `/rule-review`, which counts how often Claude broke each rule, `/claudzilla doctor`, which checks the install and fixes it on your yes, and updates that install themselves in the background.

<sub>Every picture is a real session on a small demo project, with permission prompts off. Only the account email is blanked out. The settings picture has envoy switched on.</sub>

<p align="center"><img src=".github/assets/ridge.svg" alt="" width="830"></p>

## Keys

| Key | What it opens |
|---|---|
| <kbd>alt</kbd>+<kbd>i</kbd> | the guide |
| <kbd>alt</kbd>+<kbd>s</kbd> | settings |
| <kbd>alt</kbd>+<kbd>o</kbd> | side panel: what Claude is doing |
| <kbd>alt</kbd>+<kbd>e</kbd> · <kbd>alt</kbd>+<kbd>g</kbd> | files · git |
| <kbd>alt</kbd>+<kbd>h</kbd> · <kbd>alt</kbd>+<kbd>u</kbd> | history · usage |
| <kbd>alt</kbd>+<kbd>n</kbd> · <kbd>alt</kbd>+<kbd>m</kbd> | notes · memory |
| <kbd>alt</kbd>+<kbd>q</kbd> | quote the selected text into your prompt |

## Reference

<details>
<summary><b>Pick only the parts you want</b></summary>

A fresh install asks **Full (recommended)** or **Custom**. With no terminal, such as when Claude runs it, it prints the questions instead. Flags go after `bash -s --`. For example, only the status line:

```bash
curl -fsSL https://raw.githubusercontent.com/zillanest/claudzilla/main/install.sh | bash -s -- --add hud
```

On a fresh machine that installs the status line, `primer`, the updater and the guide, with no rules and no core settings.

| flag | does |
|---|---|
| `--full` | install every part |
| `--custom` | pick parts from the menu |
| `--add a,b` | add parts to your install |
| `--remove a,b` | remove parts from your install |
| `--uninstall` | remove claudzilla (asks first) |
| `--yes` | skip the `--uninstall` confirmation |

| part | covers |
|---|---|
| `core` | rules, guard, settings, skills and agents |
| `hud` | status line, theme setting, font |
| `rtk` | token-saving command filter |
| `caveman` | terse replies |
| `ponytail` | smallest-change coding |
| `folio` | reply dividers, code cards, folds |
| `margin` | side panel |
| `ballot` | decision card |
| `chamberlain` | settings pane |
| `herald` | toasts |
| `byline` | clean commit credit |
| `ledger` | pause on a file another session edited |
| `envoy` | messages between machines, an experiment |

Missing `node` or `rtk` is installed to `~/.local` without sudo. Keep `~/.local/bin` on your `PATH`. Native Windows is not supported; use WSL. More in [How install works](CONFIGURATION.md#how-install-works).

</details>

<details>
<summary><b>Commands</b></summary>

| command | does |
|---|---|
| `/claudzilla [topic]` | the guide, one topic at a time |
| `/claudzilla tour` | a walk through in six stops |
| `/claudzilla doctor [fix]` | checks the install, and fixes it on your yes |
| `/claudzilla report [what happened]` | drafts a problem report; sends nothing without your yes |
| `/claudzilla compact` | drafts a `/compact` line |
| `/claudzilla theme` | the theme list |
| `/claudzilla-worlds` | the stories behind the parts |
| `/margin` | the side panel |
| `/envoy [on \| expose \| hide \| list \| off]` | messages between machines |
| `/rule-review` | how often each rule slipped |

</details>

<details>
<summary><b>Customize, update, uninstall</b></summary>

| file | for |
|---|---|
| `~/.claude/CLAUDE.local.md` | your own instructions |
| `~/.claude/settings.overrides.json` | your own settings, merged last |
| `~/.claude/claudzilla.json` | guard checks and options |

All options: [CONFIGURATION.md](CONFIGURATION.md).

**Updates** install in the background; `/claudzilla news` lists what changed. By hand:

```bash
cd ~/claudzilla && git pull && ./install.sh
```

**Uninstall** asks first, then lists anything it leaves behind:

```bash
~/claudzilla/install.sh --uninstall
```

</details>

## License

[MIT](LICENSE). Every part's name and story: [BESTIARY.md](BESTIARY.md).

<p align="center">
  <img src=".github/assets/logo.svg" alt="" width="72"><br>
  <sub>Unofficial add-on for Claude Code, not affiliated with or endorsed by Anthropic.</sub>
</p>
