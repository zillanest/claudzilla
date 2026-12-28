import type { Register } from 'claude-code'
import { expect, mock, test } from 'claude-code/testing'
import type { TestBody } from 'claude-code/testing'

import * as kit from '../hooks/kit'
import { DEFAULTS, mergePalette } from '../hooks/palette'
import { props } from './explorer-helpers'

type Body = Parameters<TestBody>

const LIGHT = { shared: { label: '#6a4fb0' }, margin: { card: '#f7f9fb' } }

// A session on theme `auto`, with a Light palette on disk; a test changes theme, files and panes as it goes.
const host = async ($: Body[0], on: Body[1], start: { files?: Record<string, unknown>; panes?: { id: string; isPlaced: boolean }[] } = {}) => {
  const h = {
    theme: 'auto',
    files: { '/home/me/palettes/light.json': LIGHT, ...start.files } as Record<string, unknown>,
    panes: start.panes ?? [],
    opens: [] as any[],
    toasts: [] as string[],
    readsFail: false,
    clock: mock.clock(on, { now: 0 }),
  }
  on('config.list', () => ({ value: [{ key: 'theme', label: 'Theme', kind: 'choice', value: h.theme }] }) as any)
  on('env.get', () => ({ value: '/home/me' }))
  on('session.id', () => ({ value: 'chat-1' }))
  on('session.cwd', () => ({ value: '/repo' }))
  on('fs.read', (_, e) => (h.readsFail || h.files[e.path] === undefined ? { deny: 'EIO' } : { value: JSON.stringify(h.files[e.path]) }) as any)
  on('fs.stat', () => ({ deny: 'ENOENT' }) as any)
  on('store.keys', () => ({ value: [] }))
  on('store.get', () => ({ value: undefined }) as any)
  on('store.set', () => ({ value: undefined }) as any)
  on('command.register', (_, e) => ({ value: { command: e.name } }))
  on('tool.register', (_, e) => ({ value: { tool: `mcp__margin__${e.name}` } }) as any)
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('ui.panes', () => ({ value: h.panes }) as any)
  on('ui.open', (_, e) => (h.opens.push(e), { value: { isPlaced: true } }) as any)
  on('ui.toast', (_, e) => (h.toasts.push(e.text), { value: undefined }))
  on('command.run', (_, e) => ({ text: `ran ${e.command}` }) as any)
  await $.session.start({ cwd: '/repo', surface: 'terminal', isInteractive: true } as any)
  const ui = await $.ui.mount({ plugin: 'margin', surface: 'terminal', component: 'Pane', props, requestId: 'margin' })
  const run = (command: string) => $.command.run({ command, args: '', origin: { kind: 'composer' } } as any)
  // Whether a colour is anywhere in the drawn pane.
  const draws = async (hex: string) => (await ui.redraw(), JSON.stringify(await ui.drawn()).includes(hex))
  return { h, ui, run, draws }
}
const PLACED = [{ id: 'margin', isPlaced: true }]

test('a switch whose value lands late still recolours', async ($, on) => {
  const { h, run, draws } = await host($, on)
  expect(await draws('#a396d2')).toBe(true)
  await run('theme')
  await h.clock.advance(140)
  h.theme = 'light'
  await h.clock.advance(160)
  expect([await draws('#6a4fb0'), await draws('#a396d2')]).toEqual([true, false])
})
test('a value later than the first read is caught by the second', async ($, on) => {
  const { h, run, draws } = await host($, on)
  await run('theme')
  await h.clock.advance(1000)
  h.theme = 'light'
  expect(await draws('#6a4fb0')).toBe(false)
  await h.clock.advance(500)
  expect(await draws('#6a4fb0')).toBe(true)
})
test('/config and /reload-plugins refresh too', async ($, on) => {
  const { h, run, draws } = await host($, on)
  h.theme = 'light'
  await run('config')
  await h.clock.advance(300)
  expect(await draws('#6a4fb0')).toBe(true)
  h.theme = 'auto'
  await run('reload-plugins')
  await h.clock.advance(300)
  expect(await draws('#a396d2')).toBe(true)
})
test('back to auto draws the first colours again', async ($, on) => {
  const { h, ui, run } = await host($, on)
  // Each draw gives its Buttons new handles.
  const drawn = async () => (await ui.redraw(), JSON.stringify(await ui.drawn()).replace(/"handle":\d+/g, ''))
  const first = await drawn()
  for (const theme of ['light', 'auto']) {
    h.theme = theme
    await run('theme')
    await h.clock.advance(1500)
    expect((await drawn()) === first).toBe(theme === 'auto')
  }
})
test('the defaults over Light restore every colour holder', () => {
  const held = () => JSON.stringify([kit.HUD, kit.DIM, kit.TYPES, kit.STATUS, kit.PILL_BG, kit.USAGE, kit.AGENT, kit.SCOPE, kit.CARD, kit.LIT, kit.DIMMED, kit.FADED, kit.FLASH, kit.paneBase])
  kit.applyPalette(DEFAULTS)
  const first = held()
  kit.applyPalette(mergePalette({ ...LIGHT, shared: { ...LIGHT.shared, pane: '#112233' } }).palette)
  expect(held()).not.toBe(first)
  kit.applyPalette(DEFAULTS)
  expect(held()).toBe(first)
})
test('an open pane takes a new shared.pane once, without the keys', async ($, on) => {
  const { h, run } = await host($, on, { panes: PLACED })
  h.files['/home/me/palettes/light.json'] = { shared: { pane: '#112233' } }
  h.theme = 'light'
  h.opens.length = 0
  await run('theme')
  await h.clock.advance(1500)
  expect(h.opens.map(o => [o.id, o.backgroundColor, o.focus])).toEqual([['margin', '#112233', undefined]])
})
test('session start and /margin open the pane with shared.pane', async ($, on) => {
  const { h, run } = await host($, on, { files: { '/home/me/claudzilla.json': { palette: { shared: { pane: '#112233' } } } } })
  await run('margin')
  expect(h.opens.map(o => o.backgroundColor)).toEqual(['#112233', '#112233'])
})
const press = { name: 'press', register: (on => { on('command.run', { command: 'show-path' }, async $ => (await ($ as any).margin.show({ path: '/repo/a.ts' }), {})) }) as Register }
test('a pressed file link opens the pane with shared.pane', { plugins: [press] }, async ($, on) => {
  const { h, run } = await host($, on, { files: { '/home/me/claudzilla.json': { palette: { shared: { pane: '#112233' } } } } })
  h.opens.length = 0
  await run('show-path')
  expect(h.opens.map(o => o.backgroundColor)).toEqual(['#112233'])
})
test('a pane that is closed or waits for room is not opened by a switch', async ($, on) => {
  const { h, run, draws } = await host($, on)
  h.files['/home/me/palettes/light.json'] = { shared: { label: '#6a4fb0', pane: '#112233' } }
  h.opens.length = 0
  for (const [theme, panes] of [['light', []], ['auto', [{ id: 'margin', isPlaced: false }]]] as const) {
    h.panes = [...panes]
    h.theme = theme
    await run('theme')
    await h.clock.advance(1500)
  }
  expect(h.opens).toEqual([])
  expect(await draws('#a396d2')).toBe(true)
})
test('an unchanged shared.pane reopens nothing', async ($, on) => {
  const { h, run } = await host($, on, { panes: PLACED })
  h.opens.length = 0
  h.theme = 'light'
  await run('theme')
  await h.clock.advance(1500)
  expect(h.opens).toEqual([])
})
test("the hook gives the command's own result, also when reads fail", async ($, on) => {
  const { h, run } = await host($, on)
  h.readsFail = true
  expect(await run('theme')).toMatchObject({ text: 'ran theme' })
  await h.clock.advance(1500)
})
test('a switch names no ignored key', async ($, on) => {
  const { h, run } = await host($, on, { files: { '/home/me/claudzilla.json': { palette: { shared: { lable: '#112233' } } } } })
  expect(h.toasts).toEqual(['claudzilla.json: ignored palette.shared.lable'])
  await run('theme')
  await h.clock.advance(1500)
  expect(h.toasts).toHaveLength(1)
})

// Stands in for primer, the only plugin that may write `look`.
const primer = { name: 'primer', register: (on => {
  on('command.run', { command: 'look' }, async $ => {
    await $.state.set({ plugin: 'primer', key: 'look' } as const, 1)
    return { text: 'looked' }
  })
}) as Register }
const look = ($: any) => $.command.run({ command: 'look', args: '', origin: { kind: 'composer' } })
test('follow: a look change refreshes', { plugins: [primer] }, async ($, on) => {
  const { h, draws } = await host($, on)
  h.theme = 'light'
  await look($)
  await h.clock.settle()
  expect(await draws('#6a4fb0')).toBe(true)
})
