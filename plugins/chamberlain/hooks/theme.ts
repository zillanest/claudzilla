import type { EngineInterface } from 'claude-code'

import { labelOf, labelOfName, readTheme, type ThemeFile } from './palette'
import { configDir } from './write'

export type LookState = 'ours' | 'other' | 'missing' | 'link' | 'invalid'

export type ThemeEntry = { label: string; pick?: ThemeFile; invalid?: true }

export const popupTop = (bodyRows: number, boxRows: number) => Math.max(0, Math.min(4, bodyRows - boxRows))

export function popupWindow(total: number, selected: number, rows: number, wheel = 0): { from: number; to: number } {
  const base = Math.max(0, Math.min(total, selected + 2) - rows)
  const from = Math.min(Math.max(0, base + wheel), Math.max(0, total - rows))
  return { from, to: Math.min(total, from + rows) }
}

// Where the scroll mark sits beside the rows [from, to) of `total`; none when all fit.
export function scrollMark(total: number, from: number, to: number): { at: number; rows: number } | undefined {
  const shown = to - from
  if (shown >= total) return undefined
  const rows = Math.max(1, Math.round((shown * shown) / total))
  return { at: Math.floor((from * (shown - rows)) / (total - shown)), rows }
}

async function entryOf($: EngineInterface, label: string, path: string): Promise<ThemeEntry> {
  try {
    const pick = readTheme(JSON.parse(await $.fs.read(path)))
    if (pick) return { label, pick }
  } catch {}
  return { label, invalid: true }
}

export async function entriesOf($: EngineInterface): Promise<ThemeEntry[]> {
  const dir = await configDir($)
  const own = (await $.fs.list(`${dir}/themes`).catch(() => []))
    .filter(e => (e.kind === 'file' || e.kind === 'other') && labelOf(e.name) !== undefined)
    .map(e => e.name)
    .sort()
  const out = [
    await entryOf($, 'claudzilla', `${dir}/claudzilla-themes/claudzilla.json`),
    // Claude Code draws its pane bar and picker rows in `suggestion`: each theme's own `claude`, not the default purple.
    { label: 'Dark', pick: { base: 'dark', overrides: { suggestion: '#d77757' } } },
    { label: 'Light', pick: { base: 'light', overrides: { suggestion: '#b24c33' } } },
  ]
  for (const name of own) out.push(await entryOf($, labelOf(name)!, `${dir}/themes/${name}`))
  return out
}

// What this session shows: the config may hold another session's pick.
export async function pickedOf($: EngineInterface): Promise<string> {
  const shown = (await $.state.get({ plugin: 'primer', key: 'shown' } as const).catch(() => undefined))?.value
  return String(shown ?? (await $.config.list().then(rows => rows.find(row => row.key === 'theme')?.value).catch(() => undefined)))
}

// claudzilla's theme file first, then whether this session shows it.
export async function lookOf($: EngineInterface): Promise<{ state: LookState; value: string }> {
  const dir = await configDir($)
  const file = `${dir}/themes/claudzilla.json`
  const picked = await pickedOf($)
  const stat = await $.fs.stat(file, { resolve: true }).catch(() => undefined)
  if (!stat) return { state: 'missing', value: picked }
  // The same refusal as primer's setTheme: a link, a file inside the clone, or no clone to compare with.
  // The primer part always links claudzilla-update.sh; rules-guard.mjs needs core.
  const guard = await $.process.run(['realpath', `${dir}/hooks/claudzilla-update.sh`]).catch(() => undefined)
  const clone = guard?.exitCode === 0 ? guard.stdout.trim().split('/').slice(0, -3).join('/') : ''
  if (!clone || stat.isLink || stat.realPath?.startsWith(`${clone}/`)) return { state: 'link', value: picked }
  let name: unknown
  try { name = (JSON.parse(await $.fs.read(file)) as { name?: unknown }).name } catch { return { state: 'invalid', value: picked } }
  if (picked !== 'custom:claudzilla') return { state: 'other', value: picked }
  if (typeof name !== 'string') return { state: 'ours', value: picked }
  const label = labelOfName(name)
  return { state: 'ours', value: label ?? name }
}
