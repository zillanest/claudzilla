import type { EngineInterface } from 'claude-code'

// Fixed accent colours; the shipped palettes, the theme's palette and claudzilla.json's palette key override them. Copied byte for byte into margin, folio,
// primer, ballot, herald, chamberlain and colophon (each plugin is cached on its own); tests/copies.test.sh checks it.
export const DEFAULTS = {
  shared: {
    label: '#a396d2', faint: '#4f5c68', idle: '#456186', action: '#5d9678', dirty: '#8c7850', churn: '#6e8c6e', muted: '#808286', lit: '#0f1c28', prompt: '#e0a878', flash: '#2f6b45', tableLine: '#263240', ref: '#c8b88a', file: '#6cb6a8', web: '#5b8fd8', memory: '#d08ab0', note: '#b0c46e',
    // The side panes' background, and the terminal's background, plain text and bold text: the keys that also take transparent.
    pane: 'transparent', background: 'transparent', text: 'transparent', bold: 'transparent',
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

export const isTable = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

const HEX = /^#[0-9a-f]{6}$/i
const CLAUDZILLA_LOOK = { background: '#000000', text: '#bbbbbb', bold: '#dddddd' }
const LIGHT_INK = { text: '#333333', bold: '#000000' }
const CLEARABLE = /^(pane|background|text|bold)$/
const ANSI = /^(dark|light)-ansi$/

const isLight = (hex: string) => [1, 3, 5].reduce((sum, at) => sum + parseInt(hex.slice(at, at + 2), 16), 0) > 3 * 128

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
      else if (typeof value === 'string' && (HEX.test(value) || (value === 'transparent' && into === palette.shared && CLEARABLE.test(key)))) into[key] = value
      else ignored.push(to)
    }
  }
  if (raw !== undefined) walk(palette, raw, at)
  // Text from a lower layer must stay readable on this layer's background, and bold must fit this layer's text.
  const { shared } = palette
  const given = isTable(raw) && isTable(raw.shared) ? raw.shared : {}
  const sets = (key: 'background' | 'text' | 'bold') => given[key] === shared[key]
  if (sets('text')) {
    if (!sets('bold')) shared.bold = 'transparent'
  } else if (sets('background') && HEX.test(shared.background) && HEX.test(shared.text) && isLight(shared.background) === isLight(shared.text)) {
    const { text, bold } = isLight(shared.background) ? LIGHT_INK : CLAUDZILLA_LOOK
    shared.text = text
    if (!sets('bold')) shared.bold = bold
  }
  return { palette, ignored }
}

export type ThemeFile = { base: string; overrides: Record<string, unknown>; palette?: unknown }

const PREFIX = 'claudzilla · '
// A file stem that would read as a built-in label.
const TAKEN = /^(claudzilla|dark|light)( \(yours\))*$/i
const isStem = (stem: string) => stem !== '' && !/\.json|\.\.|[/\\:\u0000-\u001f\u007f-\u009f]/.test(stem)

export function labelOf(file: string): string | undefined {
  const stem = file.endsWith('.json') ? file.slice(0, -5) : ''
  if (!isStem(stem) || file === 'claudzilla.json') return undefined
  return TAKEN.test(stem) ? `${stem} (yours)` : stem
}

export function fileOfName(name: string): string | undefined {
  if (!name.startsWith(PREFIX)) return undefined
  const label = name.slice(PREFIX.length)
  if (label === 'Dark' || label === 'Light') return undefined
  // Old copies are named by the file.
  const stem = label.endsWith('.json') ? label.slice(0, -5) : TAKEN.test(label) ? label.replace(/ \(yours\)$/, '') : label
  return labelOf(`${stem}.json`) === undefined ? undefined : `${stem}.json`
}

export function labelOfName(name: string): string | undefined {
  if (name === 'claudzilla') return name
  if (name === `${PREFIX}Dark` || name === `${PREFIX}Light`) return name.slice(PREFIX.length)
  const file = fileOfName(name)
  return file === undefined ? undefined : labelOf(file)
}

export function readTheme(raw: unknown): ThemeFile | undefined {
  if (!isTable(raw)) return undefined
  return { base: typeof raw.base === 'string' ? raw.base : 'dark', overrides: isTable(raw.overrides) ? raw.overrides : {}, ...(raw.palette !== undefined && { palette: raw.palette }) }
}

export const themeText = (label: string, { base, overrides, palette }: ThemeFile) =>
  `${JSON.stringify({ name: label === 'claudzilla' ? label : `${PREFIX}${label}`, base, overrides, palette }, null, 2)}\n`

export function nameOfText(text: string): string | undefined {
  try {
    const name = (JSON.parse(text) as { name?: unknown } | null)?.name
    return typeof name === 'string' ? name : undefined
  } catch {
    return undefined
  }
}

export const SWITCH_COMMANDS = ['theme', 'config', 'reload-plugins']
// The new theme is readable about 0.1 s after /theme returns; the second read covers a slow computer.
export const SWITCH_WAITS = [300, 1500]

// The shipped palette, the picked theme's, then claudzilla.json. User-level only: a project file must not recolour the shared status line.
// theme holds a custom theme's own #rrggbb colours; pick is what /theme holds for this look.
export async function readPalette($: EngineInterface): Promise<{ palette: Palette; ignored: { file: string; keys: string[] }[]; theme: Record<string, string>; pick: string }> {
  const dir = (await $.env.get('CLAUDE_CONFIG_DIR').catch(() => undefined)) || `${(await $.env.get('HOME').catch(() => undefined)) ?? ''}/.claude`
  const json = async (path: string): Promise<unknown> => JSON.parse(await $.fs.read(`${dir}/${path}`))
  // What this session shows: the config may hold another session's pick.
  const shown = (await $.state.get({ plugin: 'primer', key: 'shown' } as const).catch(() => undefined))?.value
  const picked = String(shown ?? (await $.config.list().then(rows => rows.find(row => row.key === 'theme')?.value).catch(() => undefined)))
  let pick = picked
  let own: ThemeFile | undefined
  let source = ''
  let shipped = false
  // claudzilla's own theme file holds any pick, named in it.
  if (picked === 'custom:claudzilla') {
    const active = await json('themes/claudzilla.json').catch(() => undefined)
    own = readTheme(active)
    const name = String((active as { name?: unknown } | null | undefined)?.name)
    if (!name.startsWith(PREFIX)) [shipped, source] = [true, 'claudzilla theme']
    else if (name === `${PREFIX}Dark` || name === `${PREFIX}Light`) [pick, own] = [name.slice(PREFIX.length).toLowerCase(), undefined]
    else {
      const file = fileOfName(name)
      if (file) [pick, source] = [`custom:${file.slice(0, -5)}`, file]
      else own = undefined
    }
  } else {
    const stem = /^custom:((?!.*\.\.)[^/\\:]+)$/.exec(picked)?.[1]
    if (stem) [own, source] = [readTheme(await json(`themes/${stem}.json`).catch(() => undefined)), `${stem}.json`]
  }
  let palette = DEFAULTS
  const ignored: { file: string; keys: string[] }[] = []
  const inked = new Set<string>()
  const layer = (raw: unknown, file: string, at = '') => {
    const merged = mergePalette(raw, palette, at)
    palette = merged.palette
    const given = isTable(raw) && isTable(raw.shared) ? raw.shared : {}
    // A lower layer's bold was picked for another background.
    if (HEX.test(String(given.background))) inked.delete('bold')
    for (const key of ['text', 'bold'] as const) if (given[key] === palette.shared[key]) inked.add(key)
    if (merged.ignored.length) ignored.push({ file, keys: merged.ignored })
  }
  const file = async (name: 'dark' | 'light') => layer(await json(`palettes/${name}.json`).catch(() => undefined), `${name}.json`)
  let theme: Record<string, string> = {}
  if (own) {
    if (own.base.startsWith('light')) await file('light')
    theme = Object.fromEntries(Object.entries(own.overrides).filter((row): row is [string, string] => typeof row[1] === 'string' && HEX.test(row[1])))
    palette = mergePalette({ hud: { model: theme.claude ?? palette.hud.model, cwdLow: theme.promptBorder ?? palette.hud.cwdLow } }, palette).palette
    if (shipped) layer({ shared: CLAUDZILLA_LOOK }, 'palette.ts')
    layer(own.palette, source, isTable(own.palette) ? '' : 'palette')
  } else if (pick.startsWith('dark')) await file('dark')
  else if (pick.startsWith('light')) await file('light')
  const user = await json('claudzilla.json').catch(() => undefined)
  layer(isTable(user) ? user.palette : undefined, 'claudzilla.json', 'palette')
  // With no text from any file, the terminal's own may not show on this background.
  if (HEX.test(palette.shared.background) && !inked.has('text')) {
    const { text, bold } = isLight(palette.shared.background) ? LIGHT_INK : CLAUDZILLA_LOOK
    palette.shared.text = text
    if (!inked.has('bold')) palette.shared.bold = bold
  }
  // An ANSI look keeps the terminal's own colours, over any file.
  if (ANSI.test(pick) || (own && ANSI.test(own.base))) palette = mergePalette({ shared: { background: 'transparent' } }, palette).palette
  return { palette, ignored, theme, pick }
}
