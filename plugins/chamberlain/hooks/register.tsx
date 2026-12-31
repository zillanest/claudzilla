import type { EngineInterface, Register } from 'claude-code'

import { block, clampSplit, entries, valueColOf } from './layout'
import type { BodyProps, View } from './layout'
import { showFolder } from './folder'
import { href } from './href'
import { resolve, rowsFrom, valid } from './model'
import type { Experimental, Layer, Row } from './model'
import { DEFAULTS, SWITCH_COMMANDS, SWITCH_WAITS, labelOfName, nameOfText, readPalette, themeText } from './palette'
import { entriesOf, lookOf, pickedOf, popupTop, popupWindow, scrollMark } from './theme'
import type { LookState, ThemeEntry } from './theme'
import { configDir, display, lineOf, save, saveSuggestion, targetFor } from './write'

const PANE = 'chamberlain'
// The list takes what the rest leaves: header 2, rule 1, footer 1, and the detail at most 11
// (name, blank, 3 description lines, blank, 5 info rows).
const DETAIL_ROWS = 15
// Inline, a third of a short window cuts the detail; 24 rows show it whole beside a 9-row list.
const OPEN = { id: PANE, title: 'Chamberlain', focus: true, closeOnEscape: true, rows: 24 } as const
const NOTICE_MS = 3000
const THEME_TEXT = 'Pick the theme and background in Settings'

type Files = { layers: Record<Layer, unknown>; texts: Record<Layer, string>; paths: Record<Layer, string> }

let paneFill = DEFAULTS.shared.pane
// The background the pane was last opened with: a draw may read a new paneFill before the refresh does.
let openedFill = paneFill
const openArgs = () => {
  onStop = false
  return { ...OPEN, backgroundColor: (openedFill = paneFill) }
}
let rows: Row[] = []
let start: Record<string, unknown> = {}
let version = ''
let loading: Promise<void> | undefined
let files: Files | undefined
let views: Record<string, View> = {}
// Set by `$.chamberlain.open`, which cannot read files: the next render reads them again.
let stale = false
let ack = 0
let bodyRowsSeen = 0
let saved: string | null = null
let refused: string | null = null
// A refused live flip leaves Claude Code's own part for the next update.
let suggestionLater = false
let notices = 0
// One save at a time: two saves share a temp file name in write.ts.
let queue: Promise<unknown> = Promise.resolve()
// The last posted edits. Each post holds every unsaved edit, so a waiting save takes them all.
let newest: { seq: number; path: string; value: unknown }[] = []
// A Client gets no wheel, so the hook sums its ticks until a render sends them on.
let wheel: BodyProps['wheel'] = { seq: 0, by: 0 }
let wheelSent = 0
// A focus request waits here until a plain open clears it, so a pane placed later still applies it.
let pendingFocus: BodyProps['focus']
let focusSeq = 0
// The engine gives a docked Client keys only after a click, so until then the pane's own keys go to it as props.
const LIST_KEYS = ['up', 'down', 'left', 'right', 'return', 'space']
let keys: BodyProps['keys'] = []
// The person tabbed to one of the engine's own stops, such as the close mark: Enter and Space are for it.
let onStop = false
// The open theme list. `before` is the file as it was found, `last` this list's own last write, `next` the newest queued preview.
type List = { entries: ThemeEntry[]; before: string; last?: string; next?: ThemeEntry; mark: number; selected: number; wheel: number; window?: { from: number; to: number }; onFolder?: boolean }
let popup: List | undefined
let opens = 0
// One write of the theme file at a time: preview, keep and restore.
let looks: Promise<unknown> = Promise.resolve()
// Moved by every close: an `openList` still reading then opens nothing.
let closes = 0

async function readFiles($: EngineInterface): Promise<Files> {
  const cwd = await $.session.cwd().catch(() => '')
  const top = cwd ? await $.process.run(['git', '-C', cwd, 'rev-parse', '--show-toplevel']).catch(() => undefined) : undefined
  const root = top?.exitCode === 0 ? top.stdout.trim() : ''
  const paths: Record<Layer, string> = { machine: `${await configDir($)}/claudzilla.json`, shared: root && `${root}/.claude/claudzilla.json`, local: root && `${root}/.claude/claudzilla.local.json` }
  const texts: Record<Layer, string> = { machine: '', shared: '', local: '' }
  const layers: Record<Layer, unknown> = { machine: {}, shared: {}, local: {} }
  for (const l of ['machine', 'shared', 'local'] as Layer[]) {
    texts[l] = paths[l] ? await $.fs.read(paths[l]).catch(() => '') : ''
    try { layers[l] = JSON.parse(texts[l]) } catch { /* empty or unreadable reads as absent */ }
  }
  return { layers, texts, paths }
}

// Only `false` is off: Claude Code leaves the key out at its default, true.
const claudeSuggests = ($: EngineInterface) => $.settings.read({ key: 'promptSuggestionEnabled' }).then(v => v !== false, () => false)

async function themeView($: EngineInterface): Promise<View> {
  const { value } = await lookOf($)
  return { value, from: 'default', start: value, writes: '', link: '' }
}

async function refresh($: EngineInterface) {
  files = await readFiles($)
  // Assigned once: a draw during an await must not see missing rows.
  const read: Record<string, View> = {}
  for (const row of rows) {
    if (row.kind === 'pick') continue
    const { value, from } = resolve(row, files.layers)
    const target = targetFor(row, from)
    // `ballot` with Claude Code's own suggestion on acts as `both`; showing `both` also lets a pick of `ballot` save.
    const now = row.path === 'ballot.suggestion' && value === 'ballot' && !suggestionLater && (await claudeSuggests($)) ? 'both' : value
    read[row.path] = { value: now, from, start: start[row.path] ?? now, writes: await display($, target), link: files.paths[target] ? href(files.paths[target], lineOf(files.texts[target], row.path)) : '', ...(row.path === 'ballot.suggestion' && suggestionLater && { later: true }) }
  }
  // Last, so a slow loop does not put an old theme back.
  read.theme = await themeView($)
  views = read
}

// The clone root is three levels above the linked rules-guard.mjs: hooks, claude, root.
async function readVersion($: EngineInterface, dir: string): Promise<string> {
  const run = (...argv: string[]) => $.process.run(argv).catch(() => undefined)
  const real = (await run('realpath', `${dir}/hooks/rules-guard.mjs`))?.stdout.trim()
  if (!real) return ''
  const root = real.split('/').slice(0, -3).join('/')
  const tag = (await run('git', '-C', root, 'describe', '--tags', '--abbrev=0', '--match', 'v[0-9]*'))?.stdout.trim()
  if (!tag) return ''
  const next = await run('sh', '-c', 'git -C "$1" log --format=\'%s%n%b\' "$2..HEAD" | sh "$1/.github/next-version.sh" "$2"', 'sh', root, tag)
  return next?.exitCode === 0 && next.stdout.trim() ? next.stdout.trim() : tag
}

function load($: EngineInterface): Promise<void> {
  return (loading ??= (async () => {
    const dir = await configDir($)
    const script = async (name: string, flag: string): Promise<unknown[]> => {
      const out = await $.process.run(['node', `${dir}/hooks/${name}`, flag]).catch(() => undefined)
      try { return out?.exitCode === 0 ? JSON.parse(out.stdout) : [] } catch { return [] }
    }
    version = await readVersion($, dir)
    rows = rowsFrom((await script('rules-guard.mjs', '--describe')) as Omit<Row, 'section'>[], (await script('experimental.mjs', '--list')) as Experimental[], version)
    await refresh($)
    start = Object.fromEntries(rows.map(r => [r.path, views[r.path]?.value]))
  })().catch(err => { loading = undefined; throw err }))
}

async function bodyProps($: EngineInterface): Promise<BodyProps> {
  const { palette } = await readPalette($)
  paneFill = palette.shared.pane
  const max = entries(rows).length
  const list = Math.max(3, bodyRowsSeen - DETAIL_ROWS)
  wheelSent = wheel.seq
  return {
    rows,
    views,
    palette: { label: palette.shared.label, faint: palette.shared.faint, muted: palette.shared.muted, lit: palette.shared.lit, card: palette.margin.card, fix: palette.margin.types.fix },
    version,
    split: clampSplit(list, max),
    saved,
    refused,
    ack,
    wheel,
    keys,
    opens,
    popup: popup !== undefined,
    ...(pendingFocus && { focus: pendingFocus }),
  }
}

const clearNotices = ($: EngineInterface) => {
  const stamp = ++notices
  $.clock.after(NOTICE_MS, () => {
    if (stamp !== notices) return
    saved = refused = null
    $.ui.invalidate('ui.render')
  })
}

// The theme list's box, borders included.
const LIST_W = 28
// The most themes shown at once: a longer list scrolls, so the settings behind it stay in view.
const LIST_ROWS = 10
// A blank column each side inside the box, so a long file name stays on one row.
const rowLabel = (name: string, marked: boolean) => {
  const label = `${marked ? '✓' : ' '} ${name}`
  return label.length > LIST_W - 4 ? `${label.slice(0, LIST_W - 5)}…` : label
}

const listRoom = () => Math.max(1, Math.min(LIST_ROWS, bodyRowsSeen - 2))
// The engine keeps the focus ring by place across a redraw: keys that change with the window make it wait for its target.
const rowKey = (from: number, entry: ThemeEntry | undefined) => `pick:${from}:${entry?.label}`
// The key `list`'s selected row has in the next draw.
const selectedKey = (list: List) => rowKey(popupWindow(list.entries.length, list.selected, listRoom(), list.wheel).from, list.entries[list.selected])

async function writeLook($: EngineInterface, list: List, text: string) {
  // A missing or older primer has no setTheme.
  const result = await Promise.resolve().then(() => $.primer.setTheme(text)).catch(() => ({ refused: 'Could not set the theme: update primer.' }))
  if ('refused' in result) {
    saved = null
    refused = result.refused
    clearNotices($)
    $.ui.invalidate('ui.render')
    return
  }
  list.last = text
  await $.primer.paint((await readPalette($)).palette.shared)
}

const queueLook = ($: EngineInterface, job: () => unknown) => (looks = looks.then(job).catch(() => undefined))

function preview($: EngineInterface, list: List, entry: ThemeEntry) {
  if (!entry.pick) return
  list.next = entry
  void queueLook($, () => {
    const next = list.next
    list.next = undefined
    return next?.pick && writeLook($, list, themeText(next.label, next.pick))
  })
}

// The list's state goes off before the first await, so a second close or keep does nothing.
function takeList($: EngineInterface): List | undefined {
  const list = popup
  if (!list) return undefined
  closes++
  onStop = false
  popup = undefined
  list.next = undefined
  $.ui.invalidate('ui.render')
  return list
}

function closeList($: EngineInterface, restore = true): Promise<unknown> {
  const list = takeList($)
  if (!list || !restore) return looks
  return queueLook($, async () => {
    if (list.last === undefined) return
    const now = await $.fs.read(`${await configDir($)}/themes/claudzilla.json`).catch(() => undefined)
    // Another session's pick stays.
    if (nameOfText(now ?? '') === nameOfText(list.last)) await writeLook($, list, list.before)
  })
}

async function keep($: EngineInterface, at: number) {
  const entry = popup?.entries[at]
  if (!entry?.pick) return
  const pick = entry.pick
  const list = takeList($) as List
  await queueLook($, () => writeLook($, list, themeText(entry.label, pick)))
}

async function openFolder($: EngineInterface) {
  await closeList($)
  const dir = `${await configDir($)}/themes`
  if (!(await showFolder($, dir))) $.ui.toast(`Could not open ${dir}.`)
}

async function closeSettings($: EngineInterface) {
  closes++
  await closeList($)
  // Skips this plugin's own `ui.close` hook, hence the close above.
  await $.ui.close({ id: PANE })
}

const restoreText = async ($: EngineInterface) => `Run ./install.sh to restore the theme file in ${await configDir($)}.`

// Toasts what is wrong unless this session shows claudzilla's theme file.
async function lookState($: EngineInterface): Promise<LookState> {
  const { state } = await lookOf($)
  if (state !== 'ours') $.ui.toast(state === 'other' ? 'Pick claudzilla once, then run /claudzilla-theme' : await restoreText($))
  return state
}

async function readList($: EngineInterface): Promise<List | undefined> {
  // A restore may still be running: `before` is what it leaves.
  await looks
  const before = await $.fs.read(`${await configDir($)}/themes/claudzilla.json`).catch(() => undefined)
  if (before === undefined) return void $.ui.toast(await restoreText($))
  const entries = await entriesOf($)
  const label = labelOfName(nameOfText(before) ?? '')
  const mark = entries.findIndex(x => x.label === label)
  return { entries, before, mark, selected: Math.max(0, mark), wheel: 0 }
}

// The arrows on the theme row: each step goes to the next readable theme that way, and only the last one is written.
async function stepTheme($: EngineInterface, steps: number[]) {
  if ((await lookState($)) !== 'ours') return
  const list = await readList($)
  if (!list || popup) return
  let at = list.mark
  for (const by of steps) {
    const { entries } = list
    const to = by > 0 ? entries.findIndex((x, i) => i > at && x.pick) : entries.findLastIndex((x, i) => i < at && x.pick)
    at = to >= 0 ? to : by > 0 ? entries.findIndex(x => x.pick) : entries.findLastIndex(x => x.pick)
  }
  const entry = list.entries[at]
  if (at !== list.mark && entry?.pick) await queueLook($, () => writeLook($, list, themeText(entry.label, entry.pick!)))
}

// `typed`: a typed /theme falls back to Claude Code's own list, so it is never dead.
async function openList($: EngineInterface, typed = false) {
  const turn = closes
  const state = await lookState($)
  if (state !== 'ours') {
    if (state === 'other' || typed) $.clock.after(300, () => $.command.run({ command: 'theme' }).catch(() => undefined))
    return
  }
  // The next draw reads the files: a full read here, outside `queue`, could put an old value back.
  stale = true
  if (!popup) {
    // The theme row's arrows save through `queue`.
    await queue
    const list = await readList($)
    if (!list || turn !== closes) return
    popup ??= list
  }
  if (turn !== closes) return
  const list = popup!
  list.wheel = 0
  list.onFolder = false
  pendingFocus = { path: 'theme', seq: ++focusSeq }
  const opened = await $.ui.open(openArgs())
  const shown = (await $.ui.panes()).find(p => p.id === PANE)?.isShown
  if (!opened.isPlaced) $.ui.toast('Settings waits: terminal too narrow.')
  else if (!shown) $.ui.toast('Settings is open: click its tab above.')
  $.ui.invalidate('ui.render')
  if (!opened.isPlaced) return
  // An open pane already holds the keys, where `autoFocus` alone does not move the ring.
  await $.ui.focus({ requestId: PANE, key: selectedKey(list) }).catch(() => undefined)
}

async function followTheme($: EngineInterface) {
  if (popup && (await pickedOf($)) !== 'custom:claudzilla') await closeList($, false)
  await refreshPalette($)
}

type Posted = { edits?: unknown; close?: unknown; popup?: unknown; outside?: unknown }

async function handleEdits($: EngineInterface, edits: { seq: number; path: string; value: unknown }[]) {
  saved = refused = null
  const cwd = await $.session.cwd().catch(() => '')
  let last = ack
  const steps: number[] = []
  for (const edit of [...edits].sort((a, b) => a.seq - b.seq)) {
    if (edit.seq <= ack) continue
    last = edit.seq
    const row = rows.find(r => r.path === edit.path)
    if (!row) continue
    if (row.kind === 'pick' && (edit.value === 1 || edit.value === -1)) { steps.push(edit.value); continue }
    if (!valid(row, edit.value)) { refused = `${edit.path} cannot be set to ${JSON.stringify(edit.value)}.`; continue }
    const layers = (await readFiles($)).layers
    const result = row.path === 'ballot.suggestion' ? await saveSuggestion($, row, edit.value as 'ballot' | 'both' | 'claude', layers, cwd) : await save($, row, edit.value, layers, cwd)
    if ('saved' in result) {
      saved = result.saved
      if ('live' in result) suggestionLater = !result.live
    }
    else refused = result.refused
  }
  if (steps.length) await stepTheme($, steps).catch(() => undefined)
  await refresh($)
  ack = last
  clearNotices($)
  $.ui.invalidate('ui.render')
}

// Colours are read on each draw. Only a reopen changes a pane's background, and without focus it leaves the keys where they are.
const refreshPalette = async ($: EngineInterface) => {
  // Only the theme row: a full read here could finish after a save and put its old value back.
  const theme = await themeView($).catch(() => undefined)
  // Spread after the await, so a save that landed meanwhile stays.
  if (theme) views = { ...views, theme }
  paneFill = (await readPalette($)).palette.shared.pane
  $.ui.invalidate('ui.render')
  if (paneFill !== openedFill && (await $.ui.panes()).some(p => p.id === PANE && p.isPlaced)) await $.ui.open({ ...openArgs(), focus: undefined })
}

export const register: Register = on => {
  on('engine.create', async (_$, e, next) => {
    const built = await next(e)
    const open = async (path?: string) => {
      stale = true
      pendingFocus = path ? { path, seq: ++focusSeq } : undefined
      const opened = await built.ui.open(openArgs())
      // The open result has no isShown: only the pane list says whether Settings is in front.
      const shown = (await built.ui.panes()).find(p => p.id === PANE)?.isShown
      if (!opened.isPlaced) built.ui.toast('Settings waits: terminal too narrow.')
      else if (!shown) built.ui.toast('Settings is open: click its tab above.')
      built.ui.invalidate('ui.render')
    }
    return { ...built, chamberlain: { open } }
  })

  // Primer may write `shown` after the switch hook's last read; it raises `look` then.
  on('state.set', { plugin: 'primer', key: 'look' }, async ($, e, next) => {
    const r = await next(e)
    void followTheme($).catch(() => undefined)
    return r
  })

  on('command.run', { command: SWITCH_COMMANDS }, async ($, e, next) => {
    const result = await next(e)
    for (const wait of SWITCH_WAITS) $.clock.after(wait, () => followTheme($).catch(() => undefined))
    return result
  })

  on('session.start', async ($, e, next) => {
    paneFill = (await readPalette($)).palette.shared.pane
    await $.command.register({ name: 'claudzilla-settings', description: 'Open or close the Settings pane', immediate: true })
    await $.command.register({ name: 'claudzilla-theme', description: THEME_TEXT, immediate: true })
    void load($).catch(() => undefined)
    return next(e)
  })

  // /clear fires no session.start but does run the SessionStart settings hooks, which reload the experiments (settings.base.json);
  // herald and folio read their settings at session.start only, so their rows keep the notice.
  on('session.end', async ($, e, next) => {
    closes++
    await closeList($)
    if (e.reason === 'clear' && files) {
      const now = await readFiles($)
      for (const r of rows) if (r.section === 'EXPERIMENTAL') start[r.path] = resolve(r, now.layers).value
      await refresh($)
      $.ui.invalidate('ui.render')
    }
    return next(e)
  })

  // The press hook's `$` opens as the person; an open through `$.chamberlain.open` is not the person's.
  on('ui.press', { plugin: 'margin', requestId: 'margin' }, async ($, e, next) => {
    if (!/^(wide:)?Settings$/.test(e.element ?? '')) return next(e)
    stale = true
    pendingFocus = undefined
    await $.ui.open(openArgs())
    return { element: e.element }
  })

  on('command.run', { command: ['claudzilla-settings'] }, async $ => {
    if ((await $.ui.panes()).some(p => p.id === PANE)) {
      await closeSettings($)
      return {}
    }
    await load($).catch(() => undefined)
    await refresh($)
    pendingFocus = undefined
    await $.ui.open(openArgs())
    $.ui.invalidate('ui.render')
    return {}
  })

  // Nests inside the SWITCH_COMMANDS hook above, so a typed /theme still gets its refresh timers.
  on('command.run', { command: ['claudzilla-theme', 'claudzilla', 'theme'] }, async ($, e, next) => {
    if (e.command === 'claudzilla' && !/^\s*theme\s*$/i.test(e.args)) return next(e)
    await openList($, e.command === 'theme').catch(() => $.ui.toast('Could not open the theme list.'))
    return {}
  })

  on('command.describe', { command: 'theme' }, (_$, e, next) => next({ ...e, description: THEME_TEXT }))

  // Answers within the 50 ms the engine waits, so it awaits nothing.
  on('ui.key', { component: 'Pane', requestId: PANE }, ($, e, next) => {
    if (e.ctrl || e.meta) return next(e)
    if (popup) {
      if ((e.key === 'up' || e.key === 'down') && popup.window) {
        // The list is a ring with the button last: the engine would go round the drawn rows only.
        const at = popup.onFolder ? (e.key === 'down' ? 0 : popup.entries.length - 1) : popup.selected + (e.key === 'down' ? 1 : -1)
        const list = popup
        const entry = list.entries[at]
        list.wheel = 0
        list.onFolder = !entry
        if (entry) {
          list.selected = at
          preview($, list, entry)
        }
        onStop = false
        $.ui.invalidate('ui.render')
        void $.ui.focus({ requestId: PANE, key: entry ? selectedKey(list) : 'folder' }).catch(() => undefined)
        return {}
      }
      // The focus promise can settle before the ring is there, so the list's own state decides, not the ring.
      if ((e.key === 'return' || e.key === 'space') && popup.window && !popup.wheel && !onStop) {
        void (popup.onFolder ? openFolder($) : keep($, popup.selected))
        return {}
      }
      if (e.key !== 'escape') return next(e)
      // Left to the engine, this Esc would also hand the keys back to the prompt.
      void closeList($)
      return {}
    }
    if (!LIST_KEYS.includes(e.key)) return next(e)
    if (onStop && (e.key === 'return' || e.key === 'space')) return next(e)
    onStop = false
    keys = [...keys, { seq: (keys.at(-1)?.seq ?? 0) + 1, key: e.key }].slice(-20)
    $.ui.invalidate('ui.render')
    return {}
  })

  on('ui.focus', { requestId: PANE }, async ($, e, next) => {
    if (e.origin.kind === 'person') onStop = e.element === undefined
    const list = popup
    if (list && e.origin.kind === 'person') list.onFolder = e.element === 'folder'
    const label = /^pick:\d+:(.*)$/.exec(e.element ?? '')?.[1]
    const at = list && e.origin.kind === 'person' ? list.entries.findIndex(x => x.label === label) : -1
    if (list && at >= 0) {
      list.selected = at
      list.wheel = 0
      preview($, list, list.entries[at]!)
      $.ui.invalidate('ui.render')
    }
    return next(e)
  })

  // The person's first Esc closes only the list.
  on('ui.close', { id: PANE }, async ($, e, next) => {
    closes++
    const open = popup !== undefined
    if (open && e.origin.kind === 'person') {
      await closeList($)
      return { deny: 'closed the pop-up' } as never
    }
    if (e.origin.kind === 'plugin') await closeList($)
    return next(e)
  })

  on('ui.message', { requestId: PANE }, async ($, e, next) => {
    const data = (e.data ?? {}) as Posted
    const hasEdits = Array.isArray(data.edits)
    if (!hasEdits && !data.close && !data.popup && !data.outside) return next(e)
    if (data.outside) {
      closes++
      await closeList($)
    }
    if (hasEdits) {
      const edits = data.edits as { seq: number; path: string; value: unknown }[]
      newest = edits
      const job = queue.then(() => handleEdits($, newest))
      queue = job.catch(() => undefined)
      await job
    }
    if (data.popup) await openList($).finally(() => { opens++ })
    if (data.close) {
      await closeSettings($)
      return {}
    }
    return { props: (await bodyProps($)) as unknown as Record<string, unknown> }
  })

  on('ui.scroll', { requestId: PANE }, async ($, e) => {
    if (popup) {
      popup.wheel += e.by
      $.ui.invalidate('ui.render')
      return {}
    }
    const at = e.pointer && { column: e.pointer.column, row: e.pointer.row }
    wheel = wheel.seq === wheelSent ? { seq: wheel.seq + 1, by: e.by, at } : { seq: wheel.seq, by: wheel.by + e.by, at }
    $.ui.invalidate('ui.render')
    return {}
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text, Button } = $.ui.resolve(e)
    const elements = $.ui.resolve(e)
    const Client = 'Client' in elements ? elements.Client : undefined
    if (!Client) return <Box><Text>no Client on this surface</Text></Box>
    await load($).catch(() => undefined)
    if (stale) await refresh($)
    stale = false
    bodyRowsSeen = e.props.scroll.bodyRows
    // Under 3 list rows the arrows cannot reach every theme.
    if (popup && bodyRowsSeen < 5) {
      void closeList($)
      $.ui.toast('The theme list needs a taller terminal.')
    }
    const props = await bodyProps($)
    const list = popup
    const body = <Client key="body" {...(list ? {} : { autoFocus: true as const })} module="./body.tsx" props={props as never} width={e.props.bodyColumns} height={e.props.scroll.bodyRows} />
    if (!list) return body
    const room = listRoom()
    const total = list.entries.length
    const { from, to } = popupWindow(total, list.selected, room, list.wheel)
    list.window = { from, to }
    // Held in range, so a wheel past either end turns back at once.
    list.wheel = from - popupWindow(total, list.selected, room).from
    const top = popupTop(e.props.scroll.bodyRows, to - from + 2)
    const bar = scrollMark(total, from, to)
    // Centred under the row's value area, not the name itself, so a longer name does not move the list.
    const area = block(e.props.bodyColumns)
    const middle = area.left + (valueColOf(rows, area.width) + area.width - 3) / 2
    const left = Math.max(0, Math.min(e.props.bodyColumns - LIST_W, Math.floor(middle - LIST_W / 2)))
    return (
      <Box flexDirection="column">
        {body}
        <Box key="popup" position="absolute" top={top} left={left} width={LIST_W} flexDirection="column" borderStyle="round" borderColor="promptBorder">
          {list.entries.slice(from, to).map((x, i) => (
            <Box key={`row:${x.label}`} height={1} overflow="hidden">
              <Button key={rowKey(from, x)} plain label={rowLabel(x.label, from + i === list.mark)} {...(x.invalid && { dimColor: true })} {...(from + i === Math.max(0, list.mark) && { autoFocus: true as const })} onPress={() => keep($, from + i)}>
                {/* Only text inverts under the pointer: padded, the whole row does, as folio's agent rows. */}
                <Text {...(x.invalid && { dimColor: true })} hover={{ color: 'claude', bold: true }}>{` ${rowLabel(x.label, from + i === list.mark)}`.padEnd(LIST_W - 2)}</Text>
              </Button>
            </Box>
          ))}
        </Box>
        <Box key="popup-title" position="absolute" top={top} left={left + 2}>
          <Text bold color={props.palette.label}>{' Select '}</Text>
        </Box>
        {bar && (
          <Box key="popup-bar" position="absolute" top={top + 1 + bar.at} left={left + LIST_W - 1} flexDirection="column">
            {Array.from({ length: bar.rows }, (_, i) => <Text key={`bar:${i}`} color="claude">┃</Text>)}
          </Box>
        )}
        <Box key="popup-folder" position="absolute" top={top + to - from + 1} left={left + 7}>
          <Button
            key="folder"
            plain
            label="open folder"
            onPress={() => openFolder($)}
          >
            <Text hover={{ color: 'claude', bold: true }}> open folder </Text>
          </Button>
        </Box>
      </Box>
    )
  })
}
