import type { EngineInterface } from 'claude-code'

import { sanitize } from './gather'
import type { Tracer } from './trace'

// privateDir's check as in folio: $.fs sees neither owner nor mode, and every write checks again
export const PRIVATE_DIR = 'd="$1/claudzilla-rules-$(id -u)"; mkdir -m 700 -p "$d" 2>/dev/null; [ -d "$d" ] && [ ! -L "$d" ] && [ -O "$d" ] && case "$(ls -ld "$d")" in d???--[-S]--[-T]*) printf %s "$d" ;; *) exit 1 ;; esac'
// temp file and rename, so a reader never sees half a file; umask before the file exists
// $3 bytes must arrive: claude dying after the spawn leaves stdin empty or cut
export const WRITE = '[ -z "$2" ] || umask 077; t="$1.$$.tmp"; cat > "$t" && [ "$(wc -c < "$t")" -eq "$3" ] && mv -f "$t" "$1" && exit 0; rm -f "$t"; exit 1'
export const VERSION = 'last=$(git -C "$1" describe --tags --abbrev=0 --match "v[0-9]*" 2>/dev/null); [ -n "$last" ] || exit 0; next=$(git -C "$1" log --format="%s%n%b" "$last..HEAD" 2>/dev/null | sh "$1/.github/next-version.sh" "$last" 2>/dev/null); printf %s "${next:-$last}"'

const HEAD = 64 * 1024
// under the engine's 4 MiB cap, which a character cut at the edge could push the text past
const TAIL = 4_000_000
const SHOWN = ['branch', 'dirty', 'ver', 'cwd', 'name', 'skill', 'model', 'effort', 'ctx', '5h', 'wk']
const BOOK = ['acct', 'tier', '5h_reset', 'wk_reset', 'key_left']

export async function privateDir($: EngineInterface): Promise<string | undefined> {
  try {
    const r = await $.process.run(['sh', '-c', PRIVATE_DIR, 'sh', (await $.env.get('TMPDIR')) || '/tmp'])
    return r.exitCode === 0 && r.stdout ? r.stdout : undefined
  } catch {
    return undefined
  }
}

// '' for a missing file; undefined for one that is there but unreadable, which must not be written over
export async function readOld($: EngineInterface, path: string): Promise<string | undefined> {
  try {
    return await $.fs.read(path)
  } catch {
    try {
      await $.fs.stat(path)
      return undefined
    } catch (err) {
      return /failed: ENOENT$/.test((err as Error).message) ? '' : undefined
    }
  }
}

export async function writeAtomic($: EngineInterface, path: string, text: string, isPrivate = false): Promise<boolean> {
  try {
    const bytes = String(new TextEncoder().encode(text).length)
    const r = await $.process.run(['sh', '-c', WRITE, 'sh', path, isPrivate ? 'private' : '', bytes], { stdin: text })
    return r.exitCode === 0
  } catch {
    return false
  }
}

const readKv = (text: string): Record<string, string> =>
  Object.fromEntries(text.split('\n').flatMap(line => {
    const m = /^([^\t]+)\t(.*)$/.exec(line)
    return m ? [[m[1]!, m[2]!]] : []
  }))
const kvText = (kv: Record<string, string>) => Object.keys(kv).sort().map(k => `${k}\t${sanitize(kv[k]!)}\n`).join('')
const safeId = (id: string) => id.replace(/[^\w-]/g, '')
const pick = (values: Record<string, string | undefined>, keys: string[]) =>
  Object.fromEntries(keys.flatMap(k => (values[k] ? [[k, sanitize(values[k]!)]] : []))) as Record<string, string>

// whole lines only; a missing file gives none
export async function readTranscript($: EngineInterface, path: string): Promise<{ head: string[]; tail: string[]; isHeadFull: boolean }> {
  const lines = (text: string) => text.split('\n').filter(Boolean)
  try {
    const { size } = await $.fs.stat(path)
    let head = await $.fs.read(path, { offset: 0, length: HEAD })
    if (size > HEAD) head = head.slice(0, head.lastIndexOf('\n') + 1)
    const from = Math.max(0, size - TAIL)
    let tail = await $.fs.read(path, { offset: from, length: TAIL })
    if (from > 0) tail = tail.includes('\n') ? tail.slice(tail.indexOf('\n') + 1) : ''
    return { head: lines(head), tail: lines(tail), isHeadFull: size > HEAD }
  } catch {
    return { head: [], tail: [], isHeadFull: false }
  }
}

// writes hud-<sid> when a value changed; answers the shown fields that did, for traceChange
export async function writeSessionFile(
  $: EngineInterface,
  dir: string,
  sid: string,
  values: Record<string, string | undefined>,
): Promise<{ changed: Record<string, string>; prev: Record<string, string> } | undefined> {
  const file = `${dir}/hud-${safeId(sid) || 'nosession'}`
  const text = await readOld($, file)
  if (text === undefined) return undefined
  const was = readKv(text)
  const now = pick(values, SHOWN)
  const book = pick(values, BOOK)
  const keys = [...new Set([...Object.keys(now), ...Object.keys(was).filter(k => !BOOK.includes(k))])]
  const moved = keys.filter(k => (now[k] ?? '') !== (was[k] ?? ''))
  if (!moved.length && (book.key_left ?? '') === (was.key_left ?? '')) return undefined
  if (!(await writeAtomic($, file, kvText({ ...now, ...book }))) || !moved.length) return undefined
  return {
    changed: Object.fromEntries(moved.map(k => [k, now[k] ?? ''])),
    prev: Object.fromEntries(moved.flatMap(k => (k in was ? [[k, was[k]!]] : []))),
  }
}

// the limits every session of one account shares: the higher value stays within a window
export async function writeAccountFile(
  $: EngineInterface,
  dir: string,
  acct: string,
  values: Record<string, string | undefined>,
  nowSec: number,
): Promise<void> {
  if (!safeId(acct)) return
  const file = `${dir}/hud-acct-${safeId(acct)}`
  const text = await readOld($, file)
  if (text === undefined) return
  const now = Math.floor(nowSec)
  const old = readKv(text)
  const rec = { ...old }
  const v = pick(values, ['5h', '5h_reset', 'wk', 'wk_reset', 'tier'])
  for (const w of ['5h', 'wk']) {
    const value = v[w]
    if (value === undefined) continue
    const reset = v[`${w}_reset`]
    const was = old[w]
    const wasReset = old[`${w}_reset`]
    const max = was !== undefined && Number(was) > Number(value) ? was : value
    let samples = (old[`${w}_samples`] ?? '').split(',').filter(s => /^\d+:\d+$/.test(s))
    const add = () => {
      if (was === undefined || Number(rec[w]) > Number(was)) samples.push(`${now}:${rec[w]}`)
    }
    if (reset !== undefined && wasReset !== undefined && Number(wasReset) === Number(reset)) {
      rec[w] = max
      add()
    } else if (reset !== undefined) {
      rec[w] = value
      rec[`${w}_reset`] = reset
      samples = [`${now}:${value}`]
    } else if (Number(value) === 0) {
      if (wasReset === undefined || Number(wasReset) <= now) {
        rec[w] = '0'
        delete rec[`${w}_reset`]
        samples = []
      }
    } else {
      rec[w] = max
      add()
    }
    // of the samples older than 20 minutes, the newest stays
    const stale = samples.filter(s => parseInt(s, 10) < now - 1200).length
    if (stale > 1) samples.splice(0, stale - 1)
    if (samples.length) rec[`${w}_samples`] = samples.join(',')
    else delete rec[`${w}_samples`]
  }
  if (v.tier !== undefined) rec.tier = v.tier
  // shortcut: two sessions writing the same account file in one instant can drop the higher value, when to upgrade: when a stale high shows in practice
  if (kvText(rec) !== kvText(old)) await writeAtomic($, file, kvText(rec))
}

export function traceChange(trace: Tracer, acct: string | undefined, changed: Record<string, string>, prev: Record<string, string>): void {
  trace.event('hud.change', { changed, prev }, 'info', acct)
}

const parseJson = (text: string): any => {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}

export async function readLayout($: EngineInterface, configDir: string): Promise<'full' | 'compact' | 'minimal'> {
  const layout = parseJson(await $.fs.read(`${configDir}/claudzilla.json`).catch(() => ''))?.hud?.layout
  return layout === 'compact' || layout === 'minimal' ? layout : 'full'
}

// shortcut: holds one command, so two that take turns in a profile wait each time; keep a list when that shows in practice
const silentFile = (configDir: string) => `${configDir}/claudzilla-silent-line`

// whether this status line command printed nothing in the last session that waited for it
export async function isSilentCommand($: EngineInterface, configDir: string, command: string): Promise<boolean> {
  return (await readOld($, silentFile(configDir))) === command
}

// private: a command line can hold a secret
export async function writeSilentCommand($: EngineInterface, configDir: string, command: string): Promise<boolean> {
  return writeAtomic($, silentFile(configDir), command, true)
}

// the /rename or derived name, and whether Remote Control is connected; neither is in any event
export async function readSessionName($: EngineInterface, configDir: string, sid: string): Promise<{ name?: string; remote: boolean } | undefined> {
  if (!sid) return undefined
  const files = await $.fs.list(`${configDir}/sessions`).catch(() => [])
  // sorted, so two files for one session always give the same name
  for (const f of [...files].sort((a, b) => (a.name < b.name ? -1 : 1))) {
    if (!f.name.endsWith('.json')) continue
    const s = parseJson(await $.fs.read(`${configDir}/sessions/${f.name}`).catch(() => ''))
    if (s?.sessionId !== sid) continue
    return {
      ...(typeof s.name === 'string' && s.name && { name: sanitize(s.name) }),
      remote: typeof s.bridgeSessionId === 'string' && s.bridgeSessionId !== '',
    }
  }
  return undefined
}

const versions = new Map<string, { at: number; ver: string | undefined }>()

// the last release tag, or the tag CI would cut next when the clone is ahead of it
export async function cloneVersion($: EngineInterface, clonePath: string, nowSec: number): Promise<string | undefined> {
  // git -C '' would describe the session's own repo
  if (!clonePath) return undefined
  const hit = versions.get(clonePath)
  if (hit && Math.abs(nowSec - hit.at) <= 60) return hit.ver
  let ver: string | undefined
  try {
    const r = await $.process.run(['sh', '-c', VERSION, 'sh', clonePath])
    ver = sanitize(r.stdout.trim()) || undefined
  } catch {
    ver = undefined
  }
  versions.set(clonePath, { at: nowSec, ver })
  return ver
}
