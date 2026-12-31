import type { EngineInterface, SessionRateLimit, SessionUsage } from 'claude-code'

import type { HudState } from './draw'
import { acctId, cacheAt, cacheClock, cacheFigure, loginOf, parseAccount, parseStatus, resetEpoch, resetIn, sanitize, shortModel, skillFromTranscript, startOf } from './gather'
import { ledgerTick, openRouterFigures, withBilled } from './ledger'
import { cloneVersion, isSilentCommand, readLayout, readSessionName, readTranscript } from './state-files'
import { readPalette, type Palette } from './palette'

const OWN_COMMAND = 'perl "${CLAUDE_CONFIG_DIR:-$HOME/.claude}/hud/hud.pl"'
// herald's FIND: the update hook is linked into the config folder from the clone
const CLONE = 'f=$(readlink -f "${CLAUDE_CONFIG_DIR:-$HOME/.claude}/hooks/claudzilla-update.sh") && [ -f "$f" ] && git -C "${f%/*}" rev-parse --show-toplevel'

// what one session remembers between gathers
export type Chat = {
  sid: string
  start?: number
  skill?: string
  clock?: ReturnType<typeof cacheClock>
  isHeadFull?: boolean
  thinkingAt?: number
  isThinking?: boolean
}

export type Data = { sid: string; now: number; hud: HudState; palette: Palette; own: boolean; configDir: string; command?: string; isSilent: boolean }

export type Fail = (source: string, err: unknown) => void

let clone: string | undefined

// a source that fails leaves its values out and the rest of the line stands
async function from<T>(source: string, fail: Fail, read: () => Promise<T>): Promise<T | undefined> {
  try {
    return await read()
  } catch (err) {
    fail(source, err)
    return undefined
  }
}

const pct = (v: number | undefined) => (v === undefined || !Number.isFinite(v) ? undefined : String(Math.min(100, Math.max(0, Math.round(v)))))
const tokens = (n: number) => (n >= 999_500 ? `${Math.round(n / 1e5) / 10}M` : `${Math.round(n / 1e3)}k`)

function limits(hud: HudState, windows: SessionRateLimit[], nowMs: number): boolean {
  const five = windows.find(w => w.kind === 'five_hour')
  const week = windows.find(w => w.kind === 'seven_day')
  if (!five && !week) return false
  for (const [key, w] of [['5h', five], ['wk', week]] as const) {
    // Claude Code drops a window after it resets: dropped = fresh, 0% used
    let reset = resetEpoch(w?.resetsAt)
    let used = w?.percentUsed
    // an idle session still holds a window that has since reset
    if (reset !== undefined && reset <= nowMs / 1000) reset = used = undefined
    hud[key] = pct(used) ?? '0'
    const note = resetIn(reset, nowMs)
    if (note) hud[`${key}_note`] = note
    if (reset !== undefined) hud[`${key}_reset`] = String(reset)
  }
  return true
}

// Reads every source; undefined when a /clear landed meanwhile. `chatOf` gives the memory of a session id.
export async function collect($: EngineInterface, chatOf: (sid: string) => Chat, fail: Fail): Promise<Data | undefined> {
  const sid = await $.session.id()
  const chat = chatOf(sid)
  const nowMs = await $.clock.now()
  const nowSec = Math.floor(nowMs / 1000)
  const hud: HudState = { id: sanitize(sid.slice(0, 8)), sid: sanitize(sid), ctx: '0', cch: '0', cch_note: 'hot' }

  const env = (await from('env', fail, async () => ({
    config: await $.env.get('CLAUDE_CONFIG_DIR'),
    home: await $.env.get('HOME'),
    apiKey: await $.env.get('ANTHROPIC_API_KEY'),
    authToken: await $.env.get('ANTHROPIC_AUTH_TOKEN'),
    baseUrl: await $.env.get('ANTHROPIC_BASE_URL'),
  }))) ?? { config: undefined, home: undefined, apiKey: undefined, authToken: undefined, baseUrl: undefined }
  const home = env.home ?? ''
  const configDir = env.config || `${home}/.claude`

  const usage: SessionUsage | undefined = await from('usage', fail, () => $.session.usage())
  // shortcut: $.fs.read refuses a .claude.json over 4 MiB, losing email, account and tier; read it through a process when one gets that big
  const account = parseAccount((await from('account', fail, () => $.fs.read(env.config ? `${env.config}/.claude.json` : `${home}/.claude.json`))) ?? '')

  const cwd = await from('cwd', fail, () => $.session.cwd())
  if (cwd) {
    hud.cwd = sanitize(home && (cwd === home || cwd.startsWith(`${home}/`)) ? `~${cwd.slice(home.length)}` : cwd)
    const git = await from('git', fail, () => $.process.run(['git', '--no-optional-locks', '-C', cwd, 'status', '--porcelain=v2', '--branch'], { timeoutMs: 5000 }))
    if (git?.exitCode === 0) {
      const { branch, dirty } = parseStatus(git.stdout)
      if (branch) Object.assign(hud, { branch, dirty })
    }
  }

  const model = await from('model', fail, () => $.session.model())
  if (model) hud.model = shortModel(model)

  const used = usage?.context.tokens ?? 0
  // `context.percent` is of the model's whole window; compaction can start from a smaller one
  const room = used > 0 ? await from('window', fail, async () => (await $.session.usage({ breakdown: 'summary' })).context.breakdown?.rawMaxTokens) : undefined
  const percent = pct(room ? (used / room) * 100 : usage?.context.percent)
  if (percent) hud.ctx = percent
  if (used > 0) hud.ctx_note = tokens(used)
  else if (hud.ctx === '0') hud.ctx_note = '0'
  const hasLimits = limits(hud, usage?.rateLimits ?? [], nowMs)

  // the transcript can be large: read only until the session's start is known
  if (chat.start === undefined && !chat.isHeadFull) {
    await from('transcript', fail, async () => {
      const { transcriptPath } = await $.session.info()
      if (!transcriptPath) return
      const { head, tail, isHeadFull } = await readTranscript($, transcriptPath)
      // a full head never changes, so no later read can find the start
      chat.isHeadFull = isHeadFull
      chat.start = startOf(head)
      chat.skill ??= skillFromTranscript(tail)
      chat.clock = cacheClock(tail)
    })
  }
  if (chat.start !== undefined) hud.up = `${Math.max(0, Math.floor((nowSec - chat.start) / 60))}m`
  const cache = usage?.promptCache
  const { cch, note } = !cache
    ? cacheAt(chat.clock ?? {}, nowSec)
    : cache.expiresAt === undefined
      ? { cch: 100, note: 'cold' }
      : cacheFigure(Math.floor(cache.expiresAt / 1000), cache.ttl === '1h' ? 3600 : 300, nowSec)
  hud.cch = String(cch)
  hud.cch_note = note

  const login = loginOf(env, account, usage?.cost !== undefined, hasLimits)
  if (login.api) hud.login = login.host!
  else {
    if (account.profile) hud.profile = account.profile
    if (account.tier) hud.tier = account.tier
    const uuid = account.uuid
    if (uuid) hud.acct = await from('acct', fail, () => acctId(uuid))
    // signed in, no limits yet: hold their slots so the layout does not jump
    if (account.profile && !hasLimits) hud.lim_wait = '1'
  }

  const named = await from('name', fail, () => readSessionName($, configDir, sid))
  if (named?.name) hud.name = named.name
  if (named?.remote) hud.remote = '1'

  clone ??= (await from('clone', fail, () => $.process.run(['sh', '-c', CLONE])))?.stdout.trim() || undefined
  const ver = clone ? await from('version', fail, () => cloneVersion($, clone!, nowSec)) : undefined
  if (ver) hud.ver = ver

  const layout = await from('layout', fail, () => readLayout($, configDir))
  if (layout && layout !== 'full') hud.layout = layout
  if (await from('glyphs', fail, () => $.fs.exists(`${configDir}/.claudzilla-basic-glyphs`))) hud.glyphs = 'basic'
  const { palette } = await readPalette($)

  // a failed read counts as an own command: never draw over a line the user may have set
  let command: string | undefined
  const own =
    (await from('settings', fail, async () => {
      const set = ((await $.settings.read()).statusLine as { command?: unknown } | undefined)?.command
      if (typeof set !== 'string' || set.trim() === '' || set === OWN_COMMAND) return false
      command = set
      return true
    })) ?? true
  const isSilent = command !== undefined && (await isSilentCommand($, configDir, command))

  // git takes seconds: an older cost would lower the baseline a session end has moved
  const cost = login.api && usage ? (await from('usage', fail, () => $.session.usage()))?.cost?.usd : undefined

  // the ledger counts cost by session id, so a /clear in between must stop here
  if ((await $.session.id()) !== sid) return undefined
  if (login.api) {
    const spend = await from('ledger', fail, async () => {
      // no cost means no sid: the ledger is only read, or the next tick counts the whole session again
      const ledger = await ledgerTick($, configDir, cost === undefined ? '' : sid, cost ?? 0, nowSec)
      // ledgerTick answers undefined instead of throwing
      if (!ledger) throw new Error('ledger unreadable')
      const key = env.authToken || env.apiKey
      return login.host === 'openrouter.ai' && key ? withBilled(ledger, await openRouterFigures($, configDir, key, nowSec), nowSec) : ledger
    })
    if (spend) Object.assign(hud, spend)
  }
  return { sid, now: nowMs, hud, palette, own, configDir, command, isSilent }
}
