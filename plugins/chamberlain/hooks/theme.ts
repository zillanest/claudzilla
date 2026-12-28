import type { EngineInterface } from 'claude-code'

import { configDir } from './write'

export type LookState = 'ours' | 'other' | 'missing' | 'link' | 'invalid'

export type ThemePick = { base: string; overrides: Record<string, string> }
export type ThemeEntry = { label: string; pick?: ThemePick; invalid?: true }

export const themeText = (label: string, pick: ThemePick) =>
  `${JSON.stringify({ name: label === 'claudzilla' ? label : `claudzilla · ${label}`, ...pick }, null, 2)}\n`

export const popupTop = (bodyRows: number, boxRows: number) => Math.max(0, Math.floor((bodyRows - boxRows) / 2))

export function popupWindow(total: number, selected: number, rows: number, wheel = 0): { from: number; to: number } {
  const base = Math.max(0, Math.min(total, selected + 2) - rows)
  const from = Math.min(Math.max(0, base + wheel), Math.max(0, total - rows))
  return { from, to: Math.min(total, from + rows) }
}

const isTable = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

async function entryOf($: EngineInterface, label: string, path: string): Promise<ThemeEntry> {
  try {
    const raw: unknown = JSON.parse(await $.fs.read(path))
    if (isTable(raw)) return { label, pick: { base: typeof raw.base === 'string' ? raw.base : 'dark', overrides: (isTable(raw.overrides) ? raw.overrides : {}) as Record<string, string> } }
  } catch {}
  return { label, invalid: true }
}

export async function entriesOf($: EngineInterface): Promise<ThemeEntry[]> {
  const dir = await configDir($)
  const own = (await $.fs.list(`${dir}/themes`).catch(() => []))
    .filter(e => (e.kind === 'file' || e.kind === 'other') && e.name.endsWith('.json') && e.name !== 'claudzilla.json')
    .map(e => e.name)
    .sort()
  const out = [
    await entryOf($, 'claudzilla', `${dir}/claudzilla-themes/claudzilla.json`),
    { label: 'Dark', pick: { base: 'dark', overrides: {} } },
    { label: 'Light', pick: { base: 'light', overrides: {} } },
  ]
  for (const name of own) out.push(await entryOf($, name, `${dir}/themes/${name}`))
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
  return { state: 'ours', value: typeof name === 'string' ? name : picked }
}
