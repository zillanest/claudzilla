import type { Register } from 'claude-code'
import { expect, mock, test } from 'claude-code/testing'

import { agentDone, mountRow, native, start, sxFresh, sxId, sxReply, sxRow, sxSettle, sxSetup } from './folio-helpers'

const LIGHT = { shared: { file: '#1f766a', agents: { general: '#b04a30' } }, hud: { rampHot: '#c0500a' } }

// A session on theme `auto`, with a Light palette on disk; a test changes `theme` and moves `clock`.
const host = async ($: any, on: any) => {
  const h = { theme: 'auto', readsFail: false, clock: mock.clock(on, { now: 0 }) }
  on('config.list', () => ({ value: [{ key: 'theme', value: h.theme }] }))
  on('env.get', (_: any, e: any) => ({ value: ({ CLAUDE_CONFIG_DIR: '/cfg', HOME: '/home/u' } as Record<string, string>)[e.name] }))
  on('fs.read', (_: any, e: any) => (h.readsFail ? { deny: 'EIO' } : { value: e.path === '/cfg/palettes/light.json' ? JSON.stringify(LIGHT) : '' }))
  on('command.run', (_: any, e: any) => ({ text: `ran ${e.command}` }))
  return h
}
const run = ($: any, command = 'theme') => $.command.run({ command, args: '', origin: { kind: 'composer' } })
const has = async (ui: any, hex: string) => (await ui.redraw(), JSON.stringify(await ui.drawn()).includes(hex))

test('a switch whose value lands late recolours an agent row, and auto restores it', async ($, on) => {
  const h = await host($, on)
  native(on)
  on('session.start', (_: unknown, e: any) => ({ cwd: e.cwd }))
  await $.session.start(start)
  const ui = await mountRow($, 'Agent', agentDone, { input: { description: 'd', subagent_type: 'general-purpose' } }, '/p/a.txt', 'a1')
  expect(await has(ui, '#e8927c')).toBe(true)
  await run($)
  await h.clock.advance(140)
  h.theme = 'light'
  await h.clock.advance(160)
  expect([await has(ui, '#b04a30'), await has(ui, '#e8927c')]).toEqual([true, false])
  h.theme = 'auto'
  await run($)
  await h.clock.advance(1500)
  expect(await has(ui, '#e8927c')).toBe(true)
})
test("the start card's horns follow a switch", async ($, on) => {
  const h = await host($, on)
  on('session.id', () => ({ value: 'own' }))
  on('session.root', () => ({ value: '/p' }))
  on('session.start', (_: unknown, e: any) => ({ cwd: e.cwd }))
  await $.session.start(start)
  const props = { version: '2.1.347', model: 'Opus 5.6', plan: '', cwd: '~/p', agent: null, isLive: true }
  const ui = await $.ui.mount({ plugin: 'folio', surface: 'terminal', component: 'Welcome', requestId: 'site:welcome', props, viewport: { columns: 100, rows: 20 } } as any)
  expect(await has(ui, '#ffaa5a')).toBe(true)
  h.theme = 'light'
  await run($)
  await h.clock.advance(300)
  expect([await has(ui, '#c0500a'), await has(ui, '#ffaa5a')]).toEqual([true, false])
})
test("the hook gives the command's own result, also when reads fail", async ($, on) => {
  const h = await host($, on)
  h.readsFail = true
  expect(await run($)).toMatchObject({ text: 'ran theme' })
  await h.clock.advance(1500)
})
test('a section drawn before the switch is drawn again, its file link in the new colour', async ($, on) => {
  let now = 0
  let timers: { at: number; fire: () => void }[] = []
  const advance = async (ms: number) => {
    now += ms
    const due = timers.filter(t => t.at <= now)
    timers = timers.filter(t => t.at > now)
    for (const t of due) t.fire()
    await sxSettle()
  }
  let theme = 'auto'
  on('config.list', () => ({ value: [{ key: 'theme', value: theme }] }) as any)
  on('env.get', (_: any, e: any) => ({ value: e.name === 'CLAUDE_CONFIG_DIR' ? '/cfg' : undefined }) as any)
  on('fs.read', (_: any, e: any) => ({ value: e.path === '/cfg/palettes/light.json' ? JSON.stringify(LIGHT) : '' }))
  on('fs.stat', (_: any, e: any) => (e.path === '/r/a.ts' ? { value: { kind: 'file', size: 1, mtimeMs: 0, isLink: false } } : { deny: 'ENOENT' }) as any)
  on('session.cwd', () => ({ value: '/r' }))
  on('clock.now', () => ({ value: now }))
  on('command.run', () => ({ text: '' }) as any)
  await sxSetup($, on, undefined, true, 0, (_: any, e: any) => new Promise(done => timers.push({ at: now + e.ms, fire: () => done({ value: undefined }) })))
  sxFresh()
  await sxReply($, 'T', '## A\n\nsee `a.ts:3` now\n\n## B\n\nmore')
  await sxSettle()
  const row = await sxRow($, `${sxId('T')}-s1`)
  expect([await has(row, '#6cb6a8'), await has(row, '#1f766a')]).toEqual([true, false])
  await run($)
  theme = 'light'
  await advance(300)
  expect([await has(row, '#1f766a'), await has(row, '#6cb6a8')]).toEqual([true, false])
  theme = 'auto'
  await run($)
  await advance(300)
  expect(await has(row, '#6cb6a8')).toBe(true)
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
  const h = await host($, on)
  native(on)
  on('session.start', (_: unknown, e: any) => ({ cwd: e.cwd }))
  await $.session.start(start)
  const ui = await mountRow($, 'Agent', agentDone, { input: { description: 'd', subagent_type: 'general-purpose' } }, '/p/a.txt', 'a1')
  h.theme = 'light'
  await look($)
  await h.clock.settle()
  expect(await has(ui, '#b04a30')).toBe(true)
})
