import type { Palette } from './palette'

type MeterName = 'ctx' | 'cch' | '5h' | 'wk'
type Spend = 'here' | 'today' | 'month' | 'rate' | 'day'
export type HudState = Partial<Record<
  | 'id' | 'sid' | 'cwd' | 'effort' | 'model' | MeterName | `${MeterName}_note` | '5h_reset' | 'wk_reset' | 'acct' | 'tier' | 'profile' | 'login'
  | 'skill' | 'up' | 'thinking' | 'lim_wait' | 'layout' | `spend_${Spend | 'slots' | 'mid'}` | 'key_left'
  | 'branch' | 'dirty' | 'ver' | 'name' | 'remote' | 'glyphs', string>>

type Rgb = number[]
type Cell = [string, Rgb]
type Meter = { label: MeterName; pct?: number; note: string }

// on, off, branch, skill, cache, remote
const FULL_GLYPHS = ['\u25b0', '\u25b1', '\u2387', '\u2691', '\u25ac', '\u21c4']
const BASIC_GLYPHS = ['\u25a0', '\u25a1', '\u203a', '\u25b8', '\u25a0', '\u2194']

// East Asian wide text takes two cells; same count as folio's markdown.ts
const graphemes = new Intl.Segmenter()
const WIDE_CELL = /\p{Emoji_Presentation}|[\u1100-\u115F\u2329\u232A\u2E80-\uA4CF\uA960-\uA97C\uAC00-\uD7A3\uF900-\uFAFF\uFE10-\uFE19\uFE30-\uFE4F\uFE50-\uFE6B\uFF00-\uFF60\uFFE0-\uFFE6\u{16FE0}-\u{18CFF}\u{1AFF0}-\u{1B2FF}\u{1F000}-\u{1FAFF}\u{20000}-\u{3FFFF}\uFE0F]/u
const ZERO_CELL = /[\p{Mn}\p{Me}\p{Cf}]/gu
const cells = (styled: string) => {
  const text = styled.replace(/\x1b\[[0-9;]*m/g, '')
  if (!/[^\x20-\x7e]/.test(text)) return text.length
  let n = 0
  for (const { segment } of graphemes.segment(text))
    n += WIDE_CELL.test(segment) ? 2 : Math.max(1, [...segment.replace(ZERO_CELL, '')].length)
  return n
}

const rgb = (hex: string): Rgb => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16))
const fg = (hex: string) => `\x1b[38;2;${rgb(hex).join(';')}m`
const seq = (c: Rgb) => `\x1b[38;2;${c.map(v => Math.trunc(v + 0.5)).join(';')}m`
const tint = (hex: string, text: string) => `${fg(hex)}${text}\x1b[0m`
const dim = (text: string) => `\x1b[2m${text}\x1b[0m`
const GAP = dim('  ')
const paint = (row: Cell[]) => {
  let out = ''
  let last = ''
  for (const [ch, c] of row) {
    const s = seq(c)
    out += (s === last ? '' : s) + ch
    last = s
  }
  return out + '\x1b[0m'
}
const spell = (text: string, c: Rgb): Cell[] => [...text].map(ch => [ch, c])
const money = (v: number, c: Rgb) => spell(`$${v.toFixed(2)}`, c)
const pad2 = (n: number) => String(n).padStart(2, '0')

// Rows never exceed maxRows; versions without it draw at most 5.
export function drawStatusLine(state: HudState, width: number, maxRows = 5, palette: Palette, now: Date): string {
  const { hud, shared } = palette
  const [ON, OFF, BRANCH, SKILL, CACHE, RC] = (state.glyphs === 'basic' ? BASIC_GLYPHS : FULL_GLYPHS) as [string, string, string, string, string, string]
  const api = state.login !== undefined
  const rc = state.remote === '1'
  const cwd = state.cwd || '~'
  const clock = `${pad2(now.getHours())}:${pad2(now.getMinutes())}`
  const date = `${['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][now.getDay()]} ${pad2(now.getDate())} ${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][now.getMonth()]}`

  const meter = (label: MeterName): Meter | undefined => {
    const value = state[label] ?? ''
    if (/^\d+$/.test(value)) return { label, pct: Number(value), note: state[`${label}_note`] ?? '' }
    // limits not in yet: blank meters keep the layout from jumping
    if (state.lim_wait && (label === '5h' || label === 'wk')) return { label, note: '   --' }
  }
  const meters = (...labels: MeterName[]) => labels.flatMap(l => meter(l) ?? [])
  const noteWidth = (...labels: MeterName[]) => Math.max(0, ...meters(...labels).map(m => m.note.length))

  const ramp = (x: number): Rgb => {
    const [from, to, at] = x < 0.7 ? [hud.rampLow, hud.rampHigh, x / 0.7] : [hud.rampHigh, hud.rampHot, (x - 0.7) / 0.3]
    const b = rgb(to)
    return rgb(from).map((a, i) => a + (b[i]! - a) * at)
  }
  const round = (c: Rgb) => c.map(v => Math.trunc(v + 0.5))
  const cacheColour = (pct: number) => round(ramp(0.1 + 0.9 * (pct / 100) ** 0.85))
  // solid: the cache clock is one colour, not a fill
  const bar = (n: number, lit: number, solid?: Rgb): Cell[] => Array.from({ length: n }, (_, i) => {
    if (solid) return [CACHE, solid]
    return i < lit ? [ON, round(ramp((n > 1 ? i / (n - 1) : 1) ** 0.85))] : [OFF, rgb(hud.track)]
  })
  const figure = (pct: number | undefined, solid?: Rgb) =>
    pct === undefined ? rgb(hud.note) : solid ?? round(ramp(Math.max(0.4, (pct / 100) ** 0.85)))
  const meterRow = ({ label, pct, note }: Meter, n: number, noteW: number, labelW = 3, pctW = 3) => {
    const solid = label === 'cch' ? cacheColour(pct ?? 0) : undefined
    return paint([
      ...spell(`${label.padEnd(labelW)} `, rgb(shared.label)),
      ...bar(n, Math.min(n, Math.trunc((pct ?? 0) / 100 * n + 0.5)), solid),
      ...spell(` ${String(pct ?? '--').padStart(pctW)}%  `, figure(pct, solid)),
      ...spell(note.padStart(noteW), rgb(hud.note)),
    ])
  }

  const spend = (key: Spend) => Number(state[`spend_${key}`] ?? 0)
  const spendColour = (key: Spend): Rgb => {
    if (key === 'here') return ramp(0.85)
    if (key === 'month') return ramp(0.6)
    if (key !== 'today') return rgb(shared.muted)
    const pct = spend('day') > 0 ? (spend('today') / spend('day') - 0.5) * 100 : 0
    return cacheColour(Math.min(100, Math.max(0, pct)))
  }
  const note = (text: string) => spell(text, rgb(hud.note))
  // 24 h of 10-minute slots as n columns, split at local midnight when spend_mid is set
  const chart = (n: number): Cell[] => {
    const slots = (state.spend_slots ?? '').split(',').map(Number)
    const mid = state.spend_mid === undefined ? undefined : Number(state.spend_mid)
    const size = Math.max(2, mid === undefined ? n : n - 1)
    const left = mid === undefined ? 0 : Math.max(1, Math.min(size - 1, Math.trunc(size * mid / 86400 + 0.5)))
    const sum = new Array<number>(size).fill(0)
    for (let k = 0; k < 144; k++) {
      const at = 600 * k
      const column = mid === undefined ? Math.trunc(k * size / 144)
        : at < mid ? Math.trunc(at * left / mid) : left + Math.trunc((at - mid) * (size - left) / (86400 - mid))
      sum[column]! += slots[k] ?? 0
    }
    const min = Math.min(...sum)
    const max = Math.max(...sum)
    const out = sum.map((v): Cell => {
      if (max <= min) return ['\u2581', rgb(hud.track)]
      const level = (v - min) / (max - min)
      return [String.fromCharCode(0x2581 + Math.trunc(level * 7 + 0.5)), cacheColour(Math.trunc(level * 100 + 0.5))]
    })
    if (mid !== undefined) out.splice(left, 0, ['\u254e', rgb(hud.clock)])
    return out
  }
  const chartRow = (w: number) => paint([...note('24h ago '), ...chart(w - 12), ...note(' now')])
  const wordsRow = (w: number) => {
    const units = { here: ' here', today: ' today', month: ' month', rate: '/h', day: '/day' }
    const group = (keys: Spend[]) => keys.flatMap((k, i) => [...note(i ? '  ' : ''), ...money(spend(k), spendColour(k)), ...note(units[k])])
    // shed order: per day, month, rate, today; here stays
    for (const drop of [[], ['day'], ['day', 'month'], ['day', 'month', 'rate'], ['day', 'month', 'rate', 'today']]) {
      const l = group((['here', 'today', 'month'] as const).filter(k => !drop.includes(k)))
      const r = group((['rate', 'day'] as const).filter(k => !drop.includes(k)))
      const gap = w - l.length - r.length
      if (gap >= (r.length ? 1 : 0)) return paint([...l, ...note(' '.repeat(gap)), ...r])
    }
    const here = group(['here']).slice(0, w)
    return paint([...here, ...note(' '.repeat(Math.max(0, w - here.length)))])
  }
  const DIVIDER = ` ${tint(hud.divider, '\u2503')} `
  // compact right half: spend text, then the chart in what is left
  const spendSpan = (w: number) => {
    const text = (['here', 'today', 'month'] as const)
      .flatMap(k => [...money(spend(k), spendColour(k)), ...note(k === 'month' ? ` ${k}` : ` ${k}  `)])
    const room = w - text.length - 3
    // chart labels plus at least 8 bars
    return room < 20 ? undefined : paint(text) + DIVIDER + chartRow(room)
  }

  const pad = (l: string, r: string) => l + dim(' '.repeat(Math.max(1, width - cells(l) - cells(r)))) + r
  const fits = (l: string, r: string) => cells(l) + cells(r) + (r ? 2 : 0) <= width
  const trimPath = (path: string, room: number) => {
    const chars = [...path]
    while (chars.length && cells(chars.join('')) > room - 1) chars.shift()
    return `\u2026${chars.join('')}`
  }
  const pathText = (text: string) => {
    const edge = fg(hud.cwdLow)
    const high = rgb(hud.cwdHigh)
    const ink = seq(rgb(hud.cwdLow).map((low, i) => low + (high[i]! - low) * 0.5))
    const home = /^~(\/|$)/.exec(text)?.[0]
    return (home ? edge + home : '') + [...text.slice(home?.length ?? 0)].map(ch => ch === '/' ? `${edge}/` : ink + ch).join('') + '\x1b[0m'
  }
  const branchText = (name: string) => {
    const [, prefix = '', type = '', rest = ''] = /^(([^/]+)\/)?([\s\S]*)$/.exec(name)!
    const colour = type === 'chore' ? shared.label : (palette.margin.types as Record<string, string>)[type] ?? shared.faint
    // the full branch glyph draws 2 cells wide in 1
    return GAP + tint(shared.action, BRANCH + (BRANCH === '\u2387' ? '  ' : ' ')) + (prefix && tint(colour, prefix)) + rest
  }
  const dirtyText = (dirty: string) => dim(' ') + dirty.split(' ').filter(Boolean)
    .map(part => tint(part.startsWith('?') ? shared.faint : shared.dirty, ` ${part}`)).join('')

  // path, branch and changes left; Remote Control, account and version right
  const identity = () => {
    let path = cwd
    let { branch, ver } = state
    // a clean branch still gets the space before its (empty) changes
    let dirty = branch ? state.dirty ?? '' : undefined
    let who = state.login ?? state.profile ?? ''
    const build = (): [string, string] => [
      pathText(path) + (branch ? branchText(branch) : '') + (dirty === undefined ? '' : dirtyText(dirty)),
      [rc && tint(hud.remote, `${RC} rc`), who && tint(hud.profile, who), ver && tint(hud.version, ver)].filter(Boolean).join(GAP),
    ]
    const over = () => !fits(...build())
    if (over()) ver = undefined
    if (over()) who = who.replace(/@.*/, '')
    if (over()) who = ''
    if (over()) dirty = undefined
    if (over()) branch = undefined
    const room = width - 1 - (rc ? 6 : 0)
    if (over() && [...path].length > 4 && room > 2) path = trimPath(path, room)
    return pad(...build())
  }

  // model, skill, thinking left; clock (compact), session and uptime right
  const activity = (compact: boolean) => {
    const effort = state.effort ? `\x1b[0m\x1b[2m  ${state.effort}\x1b[0m` : ''
    const left = [
      state.model && tint(hud.model, state.model + effort),
      state.skill && tint(hud.skill, `${SKILL} ${state.skill}`),
      state.thinking && tint(hud.thinking, '\u25c7 thinking'),
    ]
    const right = [
      compact && tint(hud.clock, `${clock} ${date}`),
      state.name && (hud.session ? fg(hud.session) : '\x1b[38;5;109m') + `${state.name}\x1b[0m`,
      state.id && tint(shared.faint, state.id),
      state.up && tint(shared.idle, `up ${state.up}`),
    ]
    const build = (): [string, string] => [left.filter(Boolean).join(GAP), right.filter(Boolean).join(GAP)]
    // shed order: clock, thinking, skill, session id, name, model
    for (const [side, i] of [[right, 0], [left, 2], [left, 1], [right, 2], [right, 1], [left, 0]] as const) {
      if (fits(...build())) break
      side[i] = undefined
    }
    return pad(...build())
  }

  const rule = () => {
    const label = ` ${clock} ${date} `
    const start = Math.trunc((width - label.length) / 2)
    return paint(Array.from({ length: width }, (_, i): Cell => {
      const ch = label[i - start]
      if (ch === undefined) return ['\u2501', rgb(hud.divider)]
      return [ch, ch === ' ' ? [13, 18, 24] : rgb(hud.clock)]
    }))
  }

  // full and compact; `oneRow` = all meters share a row
  const stacked = (compact: boolean) => {
    const all = meters('ctx', 'cch', '5h', 'wk')
    const tw = noteWidth('ctx', 'cch', '5h', 'wk')
    const columns = api ? 4 : all.length
    const spendW = width - 6 - Math.trunc((width - 9) * 2 / 4)
    const span = api ? spendSpan(spendW) : undefined
    // a fixed note width of 5: the row count must not flip as a countdown changes length
    const oneRow = compact && columns > 0 && Math.trunc((width - 3 * (columns - 1)) / columns) - 16 >= 8 && (!api || !!span)
    const leftW = Math.trunc((width - 3) / 2)
    const rightW = width - 3 - leftW
    const hasRight = api || !!meter('5h') || !!meter('wk')
    const split = !oneRow && hasRight && leftW - 11 - tw >= 8
    const narrow = !oneRow && hasRight && !split
    let body: string[]
    if (oneRow) {
      // the usage fills sit together, the cache clock apart
      const shown = api ? (['cch', 'ctx'] as const).map(l => meter(l) ?? { label: l, note: '' }) : meters('cch', 'ctx', '5h', 'wk')
      const room = width - 3 * (columns - 1)
      const cols = shown.map((m, i) => {
        const col = Math.trunc(room * (i + 1) / columns) - Math.trunc(room * i / columns)
        const text = m.note.replace(/^ +/, '')
        const labelW = 1 + m.label.length
        const pctW = 1 + String(m.pct ?? '--').length
        return meterRow({ ...m, note: text }, col - 5 - labelW - pctW - text.length, text.length, labelW, pctW)
      })
      body = [[...cols, ...(span ? [span] : [])].join(DIVIDER)]
    } else if (split) {
      const leftNote = noteWidth('ctx', 'cch')
      const rightNote = noteWidth('5h', 'wk')
      body = ([['ctx', '5h'], ['cch', 'wk']] as const).map(([a, b], i) => {
        const l = meter(a)
        const r = meter(b)
        const right = api ? (i ? chartRow(rightW) : wordsRow(rightW))
          : r ? meterRow(r, rightW - 11 - rightNote, rightNote) : ' '.repeat(rightW)
        return (l ? meterRow(l, leftW - 11 - leftNote, leftNote) : ' '.repeat(leftW)) + DIVIDER + right
      })
    } else {
      body = all.filter(m => !narrow || m.label !== 'cch').map(m => meterRow(m, width - 11 - tw, tw))
      if (api) body.push(wordsRow(width), chartRow(width))
    }
    const divider = compact || narrow ? undefined : rule()
    return { oneRow, divider, rows: [identity(), ...body, ...(divider ? [divider] : []), activity(compact)] }
  }

  // one row: place and model left, meters right
  const minimal = () => {
    let path = cwd
    let { branch, dirty, model } = state
    let remote = rc
    let notes = true
    let barW = 12
    // spend: 2 here and month, 1 here with label, 0 figure only, -1 none
    let detail = 2
    let shown = meters('cch', 'ctx', '5h', 'wk')
    const left = () => pathText(path) + (branch ? branchText(branch) : '') + (dirty ? dirtyText(dirty) : '')
      + (model ? '  ' + tint(hud.model, model) + (state.effort ? dim(`  ${state.effort}`) : '') : '')
      + (remote ? '  ' + tint(hud.remote, 'rc') : '')
    const right = () => {
      const parts = shown.map(({ label, pct, note: full }) => {
        const text = full.replace(/^ +/, '')
        const row = spell(`${label} `, rgb(shared.label))
        if (label === 'cch') {
          // minutes left, in the bar's colour; 3 wide so the row holds still
          const minutes = /^\d+m$/.test(text) ? text : text === 'cold' ? '0m' : '--'
          row.push(...spell(minutes.padStart(3), minutes === '--' ? rgb(hud.note) : cacheColour(pct ?? 0)))
        } else {
          row.push(...bar(barW, Math.min(barW, Math.trunc((pct ?? 0) / 100 * barW + 0.5))), ...note(barW ? ' ' : ''))
          row.push(...spell(`${String(pct ?? '--').padStart(3)}%`, figure(pct)))
          if (notes && text) row.push(...note(` ${text.padStart(5)}`))
        }
        return paint(row)
      })
      if (api && detail >= 0) parts.push(paint([
        ...money(spend('here'), spendColour('here')),
        ...(detail ? note(' here') : []),
        ...(detail > 1 ? [...note('  '), ...money(spend('month'), spendColour('month')), ...note(' month')] : []),
      ]))
      return parts.join(DIVIDER)
    }
    const drop = (label: MeterName) => () => { shown = shown.filter(m => m.label !== label) }
    const shed = [
      ...[8, 5, 3, 0].map(n => () => { barW = n }),
      () => { remote = false },
      () => { model = model?.replace(/\s+[\d.]+$/, '') },
      drop('wk'),
      () => { detail = 1 },
      () => { detail = 0 },
      () => { dirty = undefined },
      () => { notes = false },
      () => { model = undefined },
      () => { branch = undefined },
      () => { detail = -1 },
      drop('5h'),
      drop('cch'),
    ]
    for (const step of shed) {
      if (fits(left(), right())) break
      step()
    }
    const room = width - cells(right()) - 2
    if (!fits(left(), right()) && [...path].length > 4 && room > 2) path = trimPath(path, room)
    return pad(left(), right())
  }

  if (maxRows < 1) return ''
  if (state.layout !== 'minimal') {
    const own = stacked(state.layout === 'compact')
    // the divider is the first thing to go when rows are short
    const rows = own.rows.length > maxRows ? own.rows.filter(r => r !== own.divider) : own.rows
    if (rows.length <= maxRows) return rows.join('\n')
    const flat = stacked(true)
    if (flat.oneRow && flat.rows.length <= maxRows) return flat.rows.join('\n')
  }
  return minimal()
}
