import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { View } from '../types'
import { collect, type Chat, type Data } from './collect'
import { drawStatusLine, type HudState } from './draw'
import { effortFromWelcome, sanitize } from './gather'
import { ledgerTick } from './ledger'
import { SWITCH_COMMANDS, SWITCH_WAITS, type Palette } from './palette'
import { privateDir, traceChange, writeAccountFile, writeSessionFile, writeSilentCommand } from './state-files'
import { tracer } from './trace'
import { traceIo } from './trace-io'

const view = atom({ plugin: 'colophon', key: 'view' } as const, null as View | null)
// the session whose own status line command has printed
const printed = atom({ plugin: 'colophon', key: 'printed' } as const, '')

const own = tracer('colophon')
// the hud.change rows cost-trace.mjs reads
const hudTrace = tracer('hud')

const TICK_MS = 30_000
const WAIT_MS = 2000
const THINKING_MS = 30_000
const EFFORTS = /^(low|medium|high|xhigh|max)$/

// Module memory is the source of the drawn state: /clear wipes $.state, not these.
let interactive = false
let chat: Chat = { sid: '' }
let effort: string | undefined
let welcomed: string | undefined
let data: Data | undefined
let drawn: View | null = null
let waited = false
// unlike the `printed` atom, this outlives a /clear
let hasPrinted = false
let timer: { cancel: () => void } | undefined
let wait: { cancel: () => void } | undefined
let running = false
let queued = false
const failed = new Set<string>()

function chatOf(sid: string): Chat {
  if (chat.sid !== sid) chat = { sid }
  return chat
}

// the gathered values plus what events have said since
function live(hud: HudState, nowMs: number): HudState {
  const thinking = chat.isThinking || (chat.thinkingAt !== undefined && nowMs - chat.thinkingAt <= THINKING_MS)
  return {
    ...hud,
    ...(effort && { effort }),
    ...(chat.skill && { skill: chat.skill }),
    ...(thinking && { thinking: '1' }),
  }
}

async function publish($: EngineInterface): Promise<void> {
  // the gathered data is another session's after a /clear: the next gather replaces it
  if (!data || data.sid !== chat.sid) return
  const { sid, now, palette, own: hasOwn, isSilent, hud } = data
  drawn = { sid, now, palette, own: hasOwn, waitOver: waited || isSilent, hud: live(hud, now) }
  await update($, view, () => drawn)
}

// a command that stayed silent through the wait skips it next time, until it prints
async function remember($: EngineInterface): Promise<void> {
  const known = data
  if (!known?.command || known.isSilent !== hasPrinted || !(waited || hasPrinted)) return
  // the command can print during the write
  const isSilent = !hasPrinted
  if (await writeSilentCommand($, known.configDir, isSilent ? known.command : '')) known.isSilent = isSilent
}

function note(source: string, err: unknown): void {
  if (failed.has(source)) return
  failed.add(source)
  own.error(`${source}.failed`, err)
}

async function gatherOnce($: EngineInterface): Promise<void> {
  const next = await collect($, chatOf, note)
  if (!next || next.sid !== (await $.session.id())) return
  data = next
  // before any await: a /clear would mix in the new session's values
  const hud = live(next.hud, next.now)
  await publish($)
  await remember($)
  const dir = await privateDir($)
  if (dir) {
    const nowSec = Math.floor(next.now / 1000)
    const moved = await writeSessionFile($, dir, next.sid, hud)
    if (hud.acct) await writeAccountFile($, dir, hud.acct, hud, nowSec)
    // the tracer tags its rows with the current session
    if (moved && next.sid === (await $.session.id())) traceChange(hudTrace, hud.acct, moved.changed, moved.prev)
  }
  await hudTrace.flush(traceIo($))
  await own.flush(traceIo($))
}

// At most one gather runs and one waits; nobody awaits either.
function gather($: EngineInterface): void {
  if (!interactive) return
  if (running) {
    queued = true
    return
  }
  running = true
  void gatherOnce($)
    .catch(err => note('gather', err))
    .then(() => {
      running = false
      if (!queued) return
      queued = false
      gather($)
    })
}

// the spend since the last tick; a gather in flight reads the cost again before its own tick, so the two count it once
async function lastTick($: EngineInterface, configDir: string, sid: string): Promise<void> {
  const cost = (await $.session.usage()).cost?.usd
  if (cost !== undefined) await ledgerTick($, configDir, sid, cost, Math.floor((await $.clock.now()) / 1000))
}

async function seen($: EngineInterface, set: (c: Chat, nowMs: number) => void): Promise<void> {
  if (!interactive) return
  try {
    set(chatOf(await $.session.id()), await $.clock.now())
    await publish($)
  } catch (err) {
    note('event', err)
  }
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    const started = await next(e)
    interactive = !!e.isInteractive
    if (!interactive) return started
    await own.start(traceIo($))
    await hudTrace.start(traceIo($))
    timer?.cancel()
    wait?.cancel()
    timer = $.clock.every(TICK_MS, () => gather($))
    wait = $.clock.after(WAIT_MS, () => {
      waited = true
      void publish($)
        .then(() => remember($))
        .catch(err => note('wait', err))
    })
    gather($)
    return started
  })

  on('session.end', async ($, e, next) => {
    // no gather here: the exit has one short time bound for every hook
    if (interactive && data?.hud.login) await lastTick($, data.configDir, e.sessionId).catch(err => note('end', err))
    return next(e)
  })

  on('state.set', { plugin: 'primer', key: 'look' }, async ($, e, next) => {
    const r = await next(e)
    gather($)
    return r
  })

  on('session.measure', ($, e, next) => {
    gather($)
    return next(e)
  })

  on('turn.complete', ($, e, next) => {
    gather($)
    return next(e)
  })

  on('command.run', async ($, e, next) => {
    const result = await next(e)
    const level = e.args.trim()
    if (e.command === 'effort' && EFFORTS.test(level)) effort = level
    gather($)
    if (SWITCH_COMMANDS.includes(e.command)) for (const wait of SWITCH_WAITS) $.clock.after(wait, () => gather($))
    return result
  })

  on('tool.call', { tool: 'Skill' }, ($, e, next) => {
    const skill = (e as { skill?: unknown }).skill
    if (!e.agentId && typeof skill === 'string') void seen($, c => (c.skill = sanitize(skill)))
    return next(e)
  })

  on('turn.step', async function* ($, e, next) {
    if (e.agentId) return yield* next(e)
    effort = typeof e.effort === 'string' ? sanitize(e.effort) : undefined
    void seen($, () => {})
    let thinking = false
    const set = (now: boolean) => {
      thinking = now
      void seen($, (c, nowMs) => {
        c.isThinking = now
        c.thinkingAt = nowMs
      })
    }
    try {
      for await (const chunk of next(e)) {
        // an engine item can open or close a thinking block, so it says nothing
        if (chunk.kind !== 'engine' && (chunk.kind === 'thinking') !== thinking) set(!thinking)
        yield chunk
      }
    } finally {
      // an aborted step must not leave the flag on
      if (thinking) set(false)
    }
  })

  on('ui.render', { component: 'Welcome' }, ($, e, next) => {
    if (e.props.isLive && e.props.model) {
      const level = effortFromWelcome(e.props.model)
      // only a change counts: a redraw of an old header must not undo a later turn's level
      if (level ? level !== welcomed : welcomed !== undefined || effort !== undefined) {
        welcomed = effort = level
        $.clock.after(0, () => seen($, () => {}))
      }
    }
    return next(e)
  })

  on('ui.render', { component: 'StatusLine' }, async ($, e, next) => {
    // the first draw comes before session.start, which waits for every other plugin
    if (!interactive) {
      interactive = true
      $.clock.after(0, () => gather($))
    }
    const stored = await read($, view)
    // /clear empties $.state: the last view stands in until the next gather
    const shown = stored ?? drawn
    const done = await read($, printed)
    if (e.props.text !== null) {
      hasPrinted = true
      // a $.state write is denied while drawing
      // before the first gather `shown` is null, and the command has printed all the same
      if (!done || (stored && done !== stored.sid))
        $.clock.after(0, async () => {
          const sid = await $.session.id()
          await update($, printed, () => sid)
          await remember($)
        })
      return next(e)
    }
    if (!shown) return next(e)
    if (!e.props.isManaged && shown.own && (!shown.waitOver || done === shown.sid || (!stored && hasPrinted))) return next(e)
    const text = drawStatusLine(shown.hud, e.props.columns, e.props.maxRows, shown.palette as Palette, new Date(shown.now))
    return text ? next({ ...e, props: { ...e.props, text } }) : next(e)
  })
}
