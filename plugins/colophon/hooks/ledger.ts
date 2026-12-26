import type { EngineInterface } from 'claude-code'

import { readOld, writeAtomic } from './state-files'

// a folder, under a new name: hud.pl left a regular file called claudzilla-spend.lock
export const LOCK = 'for i in 1 2 3 4 5 6 7 8 9 10; do mkdir "$1" 2>/dev/null && exit 0; sleep 0.02; done; exit 1'
export const SWEEP = 'find "$1/" -maxdepth 1 -name "claudzilla-spend.tsv.*.tmp" -mmin +60 -exec rm -f {} +'
const STALE_MS = 10_000

export type Spend = {
  spend_here: string
  spend_today: string
  spend_month: string
  spend_rate: string
  spend_day: string
  spend_slots: string
  spend_mid?: string
}
export type Billed = { usage: string; monthly: string; left?: string; base?: string; bday?: string; kid?: string; at?: string; tried?: string }

type State = { slot: Record<string, number>; day: Record<string, number>; sess: Record<string, [number, number]> }

// runs work under the lock folder; undefined, and no work, when another session holds it
async function locked<T>($: EngineInterface, lock: string, nowSec: number, work: () => Promise<T>): Promise<T | undefined> {
  const take = async () => (await $.process.run(['sh', '-c', LOCK, 'sh', lock])).exitCode === 0
  if (!(await take())) {
    const held = await $.fs.stat(lock).catch(() => undefined)
    if (!held || nowSec * 1000 - held.mtimeMs <= STALE_MS) return undefined
    // shortcut: no owner token, so two sessions taking over at once can both enter, and an owner running past 10 s still writes and then removes the new owner's lock; add a token if a double count shows
    await $.process.run(['rmdir', lock])
    if (!(await take())) return undefined
  }
  try {
    return await work()
  } finally {
    await $.process.run(['rmdir', lock])
  }
}

// local date: the user's day, not UTC's
const dateOf = (sec: number) => {
  const d = new Date(sec * 1000)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

function parseLedger(text: string): State {
  const st: State = { slot: {}, day: {}, sess: {} }
  const usd = /^\d+(\.\d+)?$/
  const int = /^\d+$/
  for (const line of text.split('\n')) {
    const f = line.split('\t')
    const [kind, key = '', a = '', b = ''] = f
    if (f.length === 3 && kind === 'slot' && int.test(key) && usd.test(a)) st.slot[key] = Number(a)
    else if (f.length === 3 && kind === 'day' && /^\d{4}-\d\d-\d\d$/.test(key) && usd.test(a)) st.day[key] = Number(a)
    else if (f.length === 4 && kind === 'sess' && key && usd.test(a) && int.test(b)) st.sess[key] = [Number(a), Number(b)]
  }
  return st
}

const ledgerText = (st: State) =>
  [
    ...Object.entries(st.slot).map(([k, v]) => `slot\t${k}\t${v.toFixed(6)}\n`),
    ...Object.entries(st.day).map(([k, v]) => `day\t${k}\t${v.toFixed(6)}\n`),
    ...Object.entries(st.sess).map(([k, [cost, seen]]) => `sess\t${k}\t${cost.toFixed(6)}\t${seen}\n`),
  ].sort().join('')

// drops slots and sessions older than 48 h and days outside this month; true when a line went
function prune(st: State, now: number): boolean {
  const cut = now - 172800
  const month = dateOf(now).slice(0, 7)
  let gone = false
  const drop = <V>(map: Record<string, V>, old: (key: string, value: V) => boolean) => {
    for (const [k, v] of Object.entries(map)) if (old(k, v)) { delete map[k]; gone = true }
  }
  drop(st.slot, k => Number(k) < cut)
  drop(st.sess, (_, v) => v[1] < cut)
  drop(st.day, k => k.slice(0, 7) !== month)
  return gone
}

// adds one session's cost change; true when the ledger must be saved
function count(st: State, sid: string, cost: number, now: number): boolean {
  const old = st.sess[sid]
  const moved = old !== undefined && cost.toFixed(6) !== old[0].toFixed(6)
  let dirty = !old || moved || old[1] < now - 600
  const delta = moved && cost > old![0] ? cost - old![0] : 0
  if (dirty) st.sess[sid] = [cost, now]
  if (Number(delta.toFixed(6)) > 0) {
    // shortcut: slots start on UTC 10-minute marks, so a zone whose offset is not a multiple of 10 min (+5:45, +12:45, +8:45) dates up to 5 min after local midnight into yesterday; upgrade to per-minute or offset-aligned slots
    const slot = Math.floor(now / 600) * 600
    st.slot[slot] = (st.slot[slot] ?? 0) + delta
    const day = dateOf(slot)
    st.day[day] = (st.day[day] ?? 0) + delta
  }
  if (prune(st, now)) dirty = true
  return dirty
}

function figures(st: State, here: number, now: number): Spend {
  const s0 = Math.floor(now / 600) * 600
  const first = s0 - 143 * 600
  const today = dateOf(now)
  const sum = (values: number[]) => values.reduce((a, b) => a + b, 0)
  const month = sum(Object.entries(st.day).filter(([k]) => k.startsWith(today.slice(0, 7))).map(([, v]) => v))
  const d = new Date(now * 1000)
  const mid = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime() / 1000 - first
  return {
    spend_here: here.toFixed(6),
    spend_today: sum(Object.entries(st.slot).filter(([k]) => dateOf(Number(k)) === today).map(([, v]) => v)).toFixed(6),
    spend_month: month.toFixed(6),
    spend_rate: sum([0, 1, 2, 3, 4, 5].map(i => st.slot[s0 - i * 600] ?? 0)).toFixed(6),
    spend_day: (month / d.getDate()).toFixed(6),
    spend_slots: Array.from({ length: 144 }, (_, i) => (st.slot[first + i * 600] ?? 0).toFixed(6)).join(','),
    ...(mid > 0 && mid < 86400 && { spend_mid: String(mid) }),
  }
}

// one tick of the shared ledger: a delta is counted once however many sessions tick
export async function ledgerTick($: EngineInterface, configDir: string, sid: string, costUsd: number, nowSec: number): Promise<Spend | undefined> {
  try {
    const file = `${configDir}/claudzilla-spend.tsv`
    const now = Math.floor(nowSec)
    const cost = costUsd > 0 ? costUsd : 0
    const id = sid.replace(/[^\w-]/g, '')
    const tick = async () => {
      const text = await readOld($, file)
      if (text === undefined) return undefined
      const st = parseLedger(text)
      if (!count(st, id, cost, now)) return st
      await $.process.run(['sh', '-c', SWEEP, 'sh', configDir])
      return (await writeAtomic($, file, ledgerText(st), true)) ? st : parseLedger(text)
    }
    let st = id ? await locked($, `${file.slice(0, -4)}.lock.d`, now, tick) : undefined
    if (!st) {
      const text = await readOld($, file)
      if (text === undefined) return undefined
      st = parseLedger(text)
    }
    return figures(st, cost, now)
  } catch {
    return undefined
  }
}

const KEYS = ['at', 'tried', 'usage', 'monthly', 'left', 'base', 'bday', 'kid'] as const

// undefined for a file that is there but unreadable
async function loadBilled($: EngineInterface, file: string): Promise<Partial<Billed> | undefined> {
  const text = await readOld($, file)
  if (text === undefined) return undefined
  const c: Partial<Billed> = {}
  for (const line of text.split('\n')) {
    const [k, v = ''] = line.split('\t')
    if ((KEYS as readonly string[]).includes(k!) && /^\d+(\.\d+)?$/.test(v)) c[k as (typeof KEYS)[number]] = v
  }
  return c
}

async function saveBilled($: EngineInterface, file: string, c: Partial<Billed>): Promise<boolean> {
  return writeAtomic($, file, KEYS.flatMap(k => (c[k] === undefined ? [] : [`${k}\t${c[k]}\n`])).join(''), true)
}

const isFresh = (c: Partial<Billed>, now: number) => Number(c.at ?? 0) >= now - 60 || Number(c.tried ?? 0) >= now - 60

async function refresh($: EngineInterface, file: string, key: string, now: number): Promise<void> {
  // tried is saved before the call, so the lock is not held over the network and a failure backs off too
  const next = await locked($, `${file.slice(0, -4)}.lock.d`, now, async () => {
    const c = await loadBilled($, file)
    if (!c || isFresh(c, now)) return undefined
    c.tried = String(now)
    return (await saveBilled($, file, c)) ? c : undefined
  })
  if (!next) return
  // key on stdin, never in argv where ps shows it
  const r = await $.process.run(['curl', '-sf', '--max-time', '10', '-H', '@-', 'https://openrouter.ai/api/v1/key'], { stdin: `Authorization: Bearer ${key}\n` })
  if (r.exitCode !== 0) return
  const data = JSON.parse(r.stdout)?.data
  const isUsd = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
  if (!isUsd(data?.usage) || !isUsd(data?.usage_monthly) || data.usage < 0 || data.usage_monthly < 0) return
  next.at = String(now)
  next.usage = data.usage.toFixed(6)
  next.monthly = data.usage_monthly.toFixed(6)
  // effective_budget is the budget that blocks first; limit_remaining is null on an unlimited key
  const budget = data.effective_budget?.remaining_usd
  const left = isUsd(budget) ? budget : data.limit_remaining
  if (isUsd(left)) next.left = Math.max(0, left).toFixed(6)
  else delete next.left
  // usage_daily runs on the UTC day, so the local day counts from the first all-time usage read after local midnight; kid tells keys apart without storing one
  const day = dateOf(now).replace(/-/g, '')
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(key))
  const kid = String(new DataView(hash).getUint32(0))
  if (next.bday !== day || next.kid !== kid || Number(next.usage) < Number(next.base ?? 0)) {
    next.base = next.usage
    next.bday = day
    next.kid = kid
  }
  await saveBilled($, file, next)
}

// the refresh the last openRouterFigures call started, for tests to await
export let openRouterRefresh: Promise<void> = Promise.resolve()

// cached billed figures at once; a stale cache starts a refresh that nothing waits for
export async function openRouterFigures($: EngineInterface, configDir: string, key: string, nowSec: number): Promise<Billed | undefined> {
  const file = `${configDir}/claudzilla-or-key.tsv`
  const now = Math.floor(nowSec)
  const c = await loadBilled($, file)
  if (!c) return undefined
  // the old figures stay on disk when a refresh fails
  if (!isFresh(c, now)) openRouterRefresh = refresh($, file, key, now).catch(() => {})
  return Number(c.at ?? 0) >= now - 600 && c.usage !== undefined && c.monthly !== undefined ? (c as Billed) : undefined
}

// billed figures beat the ledger's estimate; the chart and rate stay local, /key has no buckets
export function withBilled(spend: Spend, billed: Billed | undefined, nowSec: number): Spend & { key_left?: string } {
  if (!billed) return spend
  return {
    ...spend,
    spend_month: Number(billed.monthly).toFixed(6),
    // OpenRouter's month resets at UTC midnight
    spend_day: (Number(billed.monthly) / new Date(nowSec * 1000).getUTCDate()).toFixed(6),
    // no base for this local day yet: the ledger's today stays
    ...(billed.base !== undefined && billed.bday === dateOf(nowSec).replace(/-/g, '') && { spend_today: (Number(billed.usage) - Number(billed.base)).toFixed(6) }),
    ...(billed.left !== undefined && { key_left: String(Number(billed.left)) }),
  }
}
