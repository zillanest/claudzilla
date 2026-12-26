import { expect, test } from 'claude-code/testing'
import { drawStatusLine, type HudState } from '../hooks/draw'
import { DEFAULTS } from '../hooks/palette'
import { FRAMES, STATES } from './golden'

// Local getters read 06:00 Sat 28 Nov in any timezone, as in the TZ=UTC capture.
const now = new Date(2026, 10, 28, 6, 0, 0)
const draw = (state: HudState, width: number, maxRows?: number) => drawStatusLine(state, width, maxRows, DEFAULTS, now)
const golden = (key: string) => FRAMES[key]!.slice(0, -1)
const rows = (key: string, ...at: number[]) => at.map(i => golden(key).split('\n')[i])
const plain = (s: string) => s.replace(/\x1b\[[0-9;]*m/g, '')
const logins = ['sub', 'api'] as const
const as = (login: 'sub' | 'api', layout?: string): HudState => ({ ...STATES[login], layout })

test('compact and minimal match the golden frames', async () => {
  for (const login of logins) {
    for (const w of [156, 96]) expect(draw(as(login, 'compact'), w)).toBe(golden(`compact-${w}-${login}`))
    for (const w of [156, 96, 48]) expect(draw(as(login, 'minimal'), w)).toBe(golden(`minimal-${w}-${login}`))
  }
})

test('full keeps one divider, under the meters', async () => {
  for (const login of logins)
    for (const w of [156, 96]) {
      const got = draw(as(login), w).split('\n')
      const key = `full-${w}-${login}`
      expect([got[0], got[1], got[2], got[4]]).toEqual(rows(key, 0, 2, 3, 5))
      expect(got.length).toBe(5)
      const label = ' 06:00 Sat 28 Nov '
      const left = Math.floor((w - label.length) / 2)
      expect(plain(got[3]!)).toBe('━'.repeat(left) + label + '━'.repeat(w - label.length - left))
      expect(got[3]).toContain('\x1b[38;2;13;18;24m \x1b[38;2;141;166;194m06:00')
    }
})

test('two columns do not fit: no divider and no cch', async () => {
  expect(draw(as('sub'), 48).split('\n')).toEqual(rows('full-48-sub', 0, 2, 4, 5, 7))
  expect(draw(as('sub', 'compact'), 48).split('\n')).toEqual(rows('compact-48-sub', 0, 1, 3, 4, 5))
  expect(draw(as('api'), 48).split('\n')).toEqual(rows('full-48-api', 0, 2, 4, 5, 7))
  expect(draw(as('api', 'compact'), 48).split('\n')).toEqual(rows('compact-48-api', 0, 1, 3, 4, 5))
})

test('nothing for the right column: cch and the divider stay', async () => {
  const state: HudState = { ...STATES.sub, '5h': undefined, wk: undefined }
  const got = draw(state, 48).split('\n').map(plain)
  expect(got.length).toBe(5)
  expect(got[2]).toContain('cch')
  expect(got[3]).toContain('06:00')
  expect(draw(state, 48, 4).split('\n').map(plain)).toEqual([got[0], got[1], got[2], got[4]])
})

test('maxRows', async () => {
  for (const login of logins) {
    const full = draw(as(login), 156).split('\n')
    expect(draw(as(login), 156, 4).split('\n')).toEqual([full[0], full[1], full[2], full[4]])
    expect(draw(as(login), 48, 4)).toBe(golden(`minimal-48-${login}`))
    expect(draw(as(login), 156, 3)).toBe(golden(`compact-156-${login}`))
    expect(draw(as(login), 96, 3)).toBe(golden(`minimal-96-${login}`))
    for (const max of [1, 2]) expect(draw(as(login), 156, max)).toBe(golden(`minimal-156-${login}`))
    expect(draw(as(login, 'compact'), 96, 3)).toBe(golden(`minimal-96-${login}`))
    expect(draw(as(login), 156, 0)).toBe('')
    expect(draw(as(login), 156, undefined)).toBe(draw(as(login), 156, 5))
    for (const w of [24, 48, 96, 156])
      for (const layout of [undefined, 'compact', 'minimal'])
        for (const max of [1, 2, 3, 4, 5]) expect(draw(as(login, layout), w, max).split('\n').length <= max).toBe(true)
  }
})

test('the same now gives the same frame', async () => {
  expect(draw(as('api'), 96)).toBe(draw(as('api'), 96))
})

test('basic glyphs', async () => {
  const got = plain(draw({ ...STATES.sub, glyphs: 'basic' }, 156))
  for (const g of '■□›▸↔') expect(got).toContain(g)
  for (const g of '▰▱⎇⚑▬⇄') expect(got).not.toContain(g)
})

test('wide characters take two cells', async () => {
  const row = plain(draw({ ...STATES.sub, cwd: '~/設計' }, 96).split('\n')[0]!)
  expect([...row].length).toBe(94)
})

test('a clean branch keeps the space before its changes', async () => {
  for (const dirty of ['', undefined])
    expect(draw({ ...STATES.sub, dirty }, 156)).toContain('status-line\x1b[2m \x1b[0m\x1b[2m ')
})
