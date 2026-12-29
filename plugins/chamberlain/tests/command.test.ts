import { expect, mock, test } from 'claude-code/testing'
import type { TestBody } from 'claude-code/testing'

import { DESCRIBE, EXPERIMENTAL } from './fixtures'

const FILE = '/cfg/themes/claudzilla.json'
const BEFORE = '{ "name":"claudzilla",\n\n  "base": "dark" }\n'
const ok = (stdout = '', exitCode = 0) => ({ value: { exitCode, stdout, stderr: '' } }) as any

// Stands in for primer's writer; the write leaves through `process.run`.
const primer = { name: 'primer', register: (on => {
  on('engine.create', async (_$, e, next) => {
    const built = await next(e)
    const setTheme = async (text: string) => (await built.process.run(['setTheme', text]), { saved: true as const })
    const paint = async () => {}
    return { ...built, primer: { setTheme, paint } } as never
  })
  // What primer does after its own `command.run` hook.
  on('command.run', { command: 'primer-shown' }, async ($, e: any) => {
    await $.state.set({ plugin: 'primer', key: 'shown' } as never, e.args as never)
    await $.state.set({ plugin: 'primer', key: 'look' } as never, 1 as never)
    return { text: '' }
  })
}) as import('claude-code').Register }

async function setup($: Parameters<TestBody>[0], on: Parameters<TestBody>[1]) {
  const files: Record<string, string> = { [FILE]: BEFORE, '/cfg/claudzilla-themes/claudzilla.json': '{"base":"dark"}' }
  const h = { files, theme: 'custom:claudzilla', placed: true, shown: true, closes: 0, failOpen: false, commands: [] as string[], registered: [] as string[], toasts: [] as string[], opens: 0, focuses: 0 }
  on('env.get', (_, e: any) => ({ value: e.name === 'CLAUDE_CONFIG_DIR' ? '/cfg' : undefined }) as any)
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('command.register', (_, e) => (h.registered.push(e.name), { value: { command: e.name } }))
  on('command.run', (_, e: any) => (h.commands.push(e.command), { text: 'ran' }) as any)
  on('command.describe', (_, e: any) => ({ description: e.description, isHidden: e.isHidden }) as any)
  on('config.list', () => ({ value: [{ key: 'theme', value: h.theme }] }) as any)
  on('process.run', (_, e: any) => {
    const [a0, a1] = e.argv as string[]
    if (a0 === 'node') return ok(a1?.endsWith('rules-guard.mjs') ? JSON.stringify(DESCRIBE) : JSON.stringify(EXPERIMENTAL))
    if (a0 === 'setTheme') files[FILE] = a1!
    if (a0 === 'realpath') return ok('/clone/claude/hooks/rules-guard.mjs\n')
    return ok('', a0 === 'git' ? 1 : 0)
  })
  on('fs.read', (_, e: any) => { if (e.path in files) return { value: files[e.path] } as any; throw new Error('ENOENT') })
  on('fs.stat', (_, e: any) => { if (e.path in files) return { value: { isLink: false, realPath: e.path } } as any; throw new Error('ENOENT') })
  on('fs.list', () => ({ value: [] }) as any)
  on('ui.open', () => { if (h.failOpen) throw new Error('no pane'); h.opens++; return { value: { isPlaced: h.placed } } as any })
  on('ui.panes', () => ({ value: h.opens ? [{ id: 'chamberlain', isPlaced: h.placed, isShown: h.shown }] : [] }) as any)
  on('ui.close', () => (h.closes++, { value: undefined }) as any)
  on('ui.focus', { plugin: '*' } as never, () => (h.focuses++, { value: {} }) as any)
  on('ui.toast', (_, e: any) => (h.toasts.push(e.text ?? e.message), { value: undefined }) as any)
  const clock = mock.clock(on, { now: 0 })
  await $.session.start({ cwd: '/proj', surface: 'terminal', isInteractive: true })
  const settle = async () => { for (let i = 0; i < 20; i++) await clock.advance(0) }
  const run = async (command: string, args = '') => {
    const result = await $.command.run({ command, args, origin: { kind: 'composer' } } as any)
    await settle()
    return result
  }
  let pane: any
  const mount = async () => {
    if (pane) { await pane.redraw(); return pane }
    const ui = await $.ui.mount({ plugin: 'chamberlain', surface: 'terminal', component: 'Pane', requestId: 'chamberlain', props: { placement: 'dock', bodyColumns: 100, scroll: { bodyRows: 40 } } as any })
    await ui.resize({ columns: 100, rows: 40 })
    return (pane = ui)
  }
  const isOpen = async () => (await (await mount()).find({ key: 'popup' })) !== undefined
  return Object.assign(h, { clock, settle, run, mount, isOpen })
}

test('command: /claudzilla-theme and /claudzilla theme both open Settings with the list', { plugins: [primer] }, async ($, on) => {
  const h = await setup($, on)
  expect(h.registered).toContain('claudzilla-theme')
  for (const [command, args] of [['claudzilla-theme', ''], ['claudzilla', ' Theme ']] as const) {
    const before = h.opens
    expect((await h.run(command, args)).text).toBeUndefined()
    expect(h.opens).toBe(before + 1)
    expect(await h.isOpen()).toBe(true)
  }
  expect(h.commands).toEqual([])
  expect(await h.run('claudzilla', 'theme dark')).toMatchObject({ text: 'ran' })
})
test('command: a typed /theme opens our list while claudzilla\'s theme is active', { plugins: [primer] }, async ($, on) => {
  const h = await setup($, on)
  await h.run('theme')
  await h.clock.advance(1500)
  expect(h.commands).toEqual([])
  expect(await h.isOpen()).toBe(true)
})
test('command: a /theme pick other than claudzilla opens no list', { plugins: [primer] }, async ($, on) => {
  const h = await setup($, on)
  h.theme = 'dark'
  await h.run('theme')
  await h.clock.advance(300)
  expect(h.toasts).toEqual(['Pick claudzilla once, then run /claudzilla-theme'])
  expect(h.commands).toEqual(['theme'])
  expect(h.opens).toBe(0)
})
test('command: /theme keeps its menu row with our text', async ($, on) => {
  await setup($, on)
  const row = await ($.command as any).describe({ command: 'theme', description: 'Change the theme', immediate: false, provider: { plugin: 'engine', tier: 'core' }, isHidden: false })
  expect(row).toMatchObject({ description: 'Pick the theme and background in Settings' })
})
test('command: running it again keeps the first before-look', { plugins: [primer] }, async ($, on) => {
  const h = await setup($, on)
  await h.run('claudzilla-theme')
  await $.ui.focus({ component: 'Pane', requestId: 'chamberlain', plugin: 'chamberlain', element: 'pick:0:Dark', origin: { kind: 'person' } } as any)
  await h.settle()
  expect(h.files[FILE]).not.toBe(BEFORE)
  await h.run('claudzilla-theme')
  await (await h.mount()).post({ outside: true })
  await h.settle()
  expect(h.files[FILE]).toBe(BEFORE)
})
test('command: a terminal too narrow toasts and moves no focus', { plugins: [primer] }, async ($, on) => {
  const h = await setup($, on)
  h.placed = false
  await h.run('claudzilla-theme')
  expect(h.toasts).toEqual(['Settings waits: terminal too narrow.'])
  expect(h.focuses).toBe(0)
})
test('command: an error while opening toasts and does not fail the command', { plugins: [primer] }, async ($, on) => {
  const h = await setup($, on)
  h.failOpen = true
  expect((await h.run('claudzilla-theme')).text).toBeUndefined()
  expect(h.toasts).toEqual(['Could not open the theme list.'])
})
test('command: does not close Settings when Settings is open', { plugins: [primer] }, async ($, on) => {
  const h = await setup($, on)
  await h.run('claudzilla-settings')
  expect(h.opens).toBe(1)
  await h.run('claudzilla-theme')
  expect(h.closes).toBe(0)
  expect(await h.isOpen()).toBe(true)
})
test('command: a pane that is not in front toasts where it is', { plugins: [primer] }, async ($, on) => {
  const h = await setup($, on)
  h.shown = false
  await h.run('claudzilla-theme')
  expect(h.toasts).toEqual(['Settings is open: click its tab above.'])
})
test('command: a pick made late in the built-in list reaches the theme row', { plugins: [primer] }, async ($, on) => {
  const h = await setup($, on)
  h.theme = 'dark'
  h.files[FILE] = '{"name":"claudzilla · Dark","base":"dark"}'
  const row = async () => ((await (await h.mount()).find({ key: 'body' }))?.props as any).props.views.theme.value
  expect(await row()).toBe('dark')
  await h.run('theme')
  await h.clock.advance(300)
  expect(h.toasts).toEqual(['Pick claudzilla once, then run /claudzilla-theme'])
  expect(h.commands).toEqual(['theme'])
  // Past both SWITCH_WAITS reads.
  await h.clock.advance(3000)
  expect(await row()).toBe('dark')
  await h.run('primer-shown', 'custom:claudzilla')
  expect(await row()).toBe('claudzilla · Dark')
})
