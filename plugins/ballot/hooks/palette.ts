import type { EngineInterface } from 'claude-code'

// Fixed accent colours; the theme's palette files and claudzilla.json's palette key override them. Copied byte for byte into margin, folio,
// primer, ballot, herald, chamberlain and colophon (each plugin is cached on its own); tests/copies.test.sh checks it.
export const DEFAULTS = {
  shared: {
    label: '#a396d2', faint: '#4f5c68', idle: '#456186', action: '#5d9678', dirty: '#8c7850', churn: '#6e8c6e', muted: '#808286', lit: '#0f1c28', prompt: '#e0a878', flash: '#2f6b45', tableLine: '#263240', ref: '#c8b88a', file: '#6cb6a8', web: '#5b8fd8', memory: '#d08ab0', note: '#b0c46e',
    // The side panes' and the terminal's background: the two keys that also take transparent.
    pane: 'transparent', background: 'transparent',
    agents: { general: '#e8927c', reviewer: '#d17fcf', investigator: '#b3c46a', builder: '#c8b08a', other1: '#7f9cb0', other2: '#8a8fe0' },
  },
  hud: {
    rampLow: '#0e2042', rampHigh: '#a8d6ff', rampHot: '#ffaa5a', track: '#1e2a3a', note: '#404750', cwdLow: '#4a6b8a', cwdHigh: '#93b4e0',
    profile: '#5f9ea8', version: '#9d6554', divider: '#263240', sweep: '#ffecc8', model: '#7fb6d9', skill: '#93b4e0', thinking: '#a98fd9',
    clock: '#8da6c2', session: '#87afaf', remote: '#6cc28a',
  },
  margin: {
    compacted: '#8c7850', latest: '#a8995a', ahead: '#d4b860', behind: '#b48ead', card: '#030507', hairline: '#3a424a', faded: '#555555',
    pill: { green: '#1d3a2a', gray: '#2a2e33', purple: '#2e2640', red: '#3a2030', yellow: '#3a3220', blue: '#1c2f44', cyan: '#173538' },
    types: { feat: '#98c379', fix: '#e06c75', refactor: '#61afef', perf: '#d19a66', docs: '#e5c07b', test: '#56b6c2' },
    usage: { systemTools: '#c9a27e', skills: '#d9a441' },
    status: { M: '#e5c07b', A: '#98c379', D: '#e06c75', U: '#e06c75', R: '#61afef', C: '#61afef', '?': '#56b6c2' },
  },
}
export type Palette = typeof DEFAULTS

const isTable = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

const HEX = /^#[0-9a-f]{6}$/i
const CLAUDZILLA_BG = '#000000'
const ANSI = /^(dark|light)-ansi$/

// Overlays raw on a copy of base; ignored names each path that has no default or a value other than #rrggbb.
export function mergePalette(raw: unknown, base: Palette = DEFAULTS, at = 'palette'): { palette: Palette; ignored: string[] } {
  const palette: Palette = JSON.parse(JSON.stringify(base))
  const ignored: string[] = []
  const walk = (into: Record<string, unknown>, from: unknown, path: string) => {
    if (!isTable(from)) return void ignored.push(path || 'the whole file')
    for (const [key, value] of Object.entries(from)) {
      const to = path ? `${path}.${key}` : key
      if (!Object.hasOwn(into, key)) ignored.push(to)
      else if (isTable(into[key])) walk(into[key] as Record<string, unknown>, value, to)
      else if (typeof value === 'string' && (HEX.test(value) || (value === 'transparent' && into === palette.shared && (key === 'pane' || key === 'background')))) into[key] = value
      else ignored.push(to)
    }
  }
  if (raw !== undefined) walk(palette, raw, at)
  return { palette, ignored }
}

export const SWITCH_COMMANDS = ['theme', 'config', 'reload-plugins']
// The new theme is readable about 0.1 s after /theme returns; the second read covers a slow computer.
export const SWITCH_WAITS = [300, 1500]

// The picked theme's palette files, then claudzilla.json. User-level only: a project file must not recolour the shared status line.
// theme holds a custom theme's own #rrggbb colours; pick is what /theme holds for this look.
export async function readPalette($: EngineInterface): Promise<{ palette: Palette; ignored: { file: string; keys: string[] }[]; theme: Record<string, string>; pick: string }> {
  const dir = (await $.env.get('CLAUDE_CONFIG_DIR').catch(() => undefined)) || `${(await $.env.get('HOME').catch(() => undefined)) ?? ''}/.claude`
  const json = async (path: string): Promise<unknown> => JSON.parse(await $.fs.read(`${dir}/${path}`))
  // What this session shows: the config may hold another session's pick.
  const shown = (await $.state.get({ plugin: 'primer', key: 'shown' } as const).catch(() => undefined))?.value
  const picked = String(shown ?? (await $.config.list().then(rows => rows.find(row => row.key === 'theme')?.value).catch(() => undefined)))
  let pick = picked
  // claudzilla's own theme file holds any pick, named in it.
  if (picked === 'custom:claudzilla') {
    const active = await json('themes/claudzilla.json').catch(() => undefined)
    const held = isTable(active) ? /^claudzilla · (.+)$/.exec(String(active.name))?.[1] : undefined
    if (held) pick = held === 'Dark' ? 'dark' : held === 'Light' ? 'light' : `custom:${held.replace(/\.json$/, '')}`
  }
  let palette = DEFAULTS
  const ignored: { file: string; keys: string[] }[] = []
  const layer = (raw: unknown, file: string, at = '') => {
    const merged = mergePalette(raw, palette, at)
    palette = merged.palette
    if (merged.ignored.length) ignored.push({ file, keys: merged.ignored })
  }
  const file = async (name: string) => layer(await json(`palettes/${name}.json`).catch(() => undefined), `${name}.json`)
  const name = /^custom:((?!.*\.\.)[^/\\:]+)$/.exec(pick)?.[1]
  const own = name && (await json(`themes/${name}.json`).catch(() => undefined))
  let theme: Record<string, string> = {}
  if (isTable(own)) {
    if (String(own.base).startsWith('light')) await file('light')
    if (isTable(own.overrides)) theme = Object.fromEntries(Object.entries(own.overrides).filter((row): row is [string, string] => typeof row[1] === 'string' && HEX.test(row[1])))
    palette = mergePalette({ hud: { model: theme.claude ?? palette.hud.model, cwdLow: theme.promptBorder ?? palette.hud.cwdLow } }, palette).palette
    if (name === 'claudzilla') layer({ shared: { background: CLAUDZILLA_BG } }, 'palette.ts')
    if (name !== 'dark' && name !== 'light') await file(name!)
  } else if (pick.startsWith('dark')) await file('dark')
  else if (pick.startsWith('light')) await file('light')
  const user = await json('claudzilla.json').catch(() => undefined)
  layer(isTable(user) ? user.palette : undefined, 'claudzilla.json', 'palette')
  // An ANSI look keeps the terminal's own colours, over any file.
  if (ANSI.test(pick) || (isTable(own) && ANSI.test(String(own.base)))) palette = mergePalette({ shared: { background: 'transparent' } }, palette).palette
  return { palette, ignored, theme, pick }
}
