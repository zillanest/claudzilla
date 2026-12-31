import type { Register } from 'claude-code'
import { expect, mock, test } from 'claude-code/testing'
import type { TestBody } from 'claude-code/testing'

import { SHOW_FOLDER_SH } from '../hooks/folder'
import { register } from '../hooks/register'
import { DESCRIBE, EXPERIMENTAL } from './fixtures'

const FILE = '/cfg/themes/claudzilla.json'
const CLAUDZILLA_LOOK = '#000000 #bbbbbb #cccccc'
const LIGHT_LOOK = '#ffffff #333333 #000000'
// Odd spacing: a restore must put back these bytes, not a rewrite of them.
const BEFORE = '{ "name":"claudzilla",\n\n  "base": "dark" }\n'
const ok = (stdout = '', exitCode = 0) => ({ value: { exitCode, stdout, stderr: '' } }) as any

// Stands in for primer; each call leaves through `process.run`, where the test sees and holds it.
const primer = { name: 'primer', register: (on => {
  on('engine.create', async (_$, e, next) => {
    const built = await next(e)
    const setTheme = async (text: string) => {
      const out = await built.process.run(['setTheme', text])
      if (out.exitCode) return { refused: out.stdout }
      const look = ((await built.state.get({ plugin: 'primer', key: 'look' } as never)) as any).value ?? 0
      await built.state.set({ plugin: 'primer', key: 'look' } as never, (look + 1) as never)
      return { saved: true as const }
    }
    const paint = async ({ background, text, bold }: Record<string, string>) => void (await built.process.run(['paint', `${background} ${text} ${bold}`]))
    return { ...built, primer: { setTheme, paint } } as never
  })
  on('command.run', { command: 'primer-shown' }, async ($, e: any) => {
    await $.state.set({ plugin: 'primer', key: 'shown' } as never, e.args as never)
    await $.state.set({ plugin: 'primer', key: 'look' } as never, 1 as never)
    return { text: '' }
  })
}) as Register }

type On = Parameters<TestBody>[1]
type $ = Parameters<TestBody>[0]

async function setup($: $, on: On, more: Record<string, string> = {}, bodyRows = 40) {
  const files: Record<string, string> = {
    [FILE]: BEFORE,
    '/cfg/palettes/light.json': '{"shared":{"background":"#ffffff","text":"#333333","bold":"#000000"}}',
    '/cfg/claudzilla-themes/claudzilla.json': JSON.stringify({ name: 'claudzilla', base: 'dark', overrides: { claude: '#111111' } }),
    ...more,
  }
  const h = { files, writes: [] as string[], paints: [] as string[], toasts: [] as string[], commands: [] as string[], theme: 'custom:claudzilla', link: false, gate: undefined as undefined | (() => void), hold: false, runs: [] as { argv: string[]; copy: string }[], exit: 0 }
  on('env.get', (_, e: any) => ({ value: e.name === 'CLAUDE_CONFIG_DIR' ? '/cfg' : undefined }) as any)
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.end', () => ({ sessionId: 's1' }) as any)
  on('command.register', (_, e) => ({ value: { command: e.name } }))
  on('command.run', (_, e: any) => (h.commands.push(e.command), { text: 'ran' }) as any)
  on('config.list', () => ({ value: [{ key: 'theme', value: h.theme }] }) as any)
  on('process.run', async (_, e: any) => {
    const [a0, a1] = e.argv as string[]
    if (a0 === 'node') return ok(a1?.endsWith('rules-guard.mjs') ? JSON.stringify(DESCRIBE) : JSON.stringify(EXPERIMENTAL))
    // Only the link the primer part makes: `core` may be absent.
    if (a0 === 'realpath') return a1!.endsWith('/hooks/claudzilla-update.sh') ? ok('/clone/claude/hooks/claudzilla-update.sh\n') : ok('', 1)
    if (a0 === 'setTheme') {
      if (h.hold) { h.hold = false; await new Promise<void>(done => { h.gate = done }) }
      h.writes.push(a1!)
      files[FILE] = a1!
    }
    if (a0 === 'paint') h.paints.push(a1!)
    if (a0 === 'sh') { h.runs.push({ argv: e.argv, copy: files[FILE]! }); return ok('', h.exit) }
    return ok('', a0 === 'git' ? 1 : 0)
  })
  on('fs.read', (_, e: any) => { if (e.path in files) return { value: files[e.path] } as any; throw new Error('ENOENT') })
  on('fs.stat', (_, e: any) => {
    if (e.path in files) return { value: { isLink: e.path === FILE && h.link, realPath: e.path } } as any
    throw new Error('ENOENT')
  })
  on('fs.list', (_, e: any) => ({
    value: Object.keys(files).filter(p => p.startsWith(`${e.path}/`)).map(p => ({ name: p.slice(e.path.length + 1), kind: p.includes('linked') ? 'other' : 'file', size: 1, mtimeMs: 0 })),
  }) as any)
  on('ui.open', () => ({ value: { isPlaced: true } }) as any)
  on('ui.panes', () => ({ value: [{ id: 'chamberlain', isPlaced: true, isShown: true }] }) as any)
  const closed: unknown[] = []
  on('ui.close', (_, e: any) => (closed.push(e.origin.kind), { value: undefined }) as any)
  on('ui.focus', { plugin: '*' } as never, () => ({ value: {} }) as any)
  on('ui.toast', (_, e: any) => (h.toasts.push(e.text ?? e.message), { value: undefined }) as any)
  const clock = mock.clock(on, { now: 0 })
  await $.session.start({ cwd: '/proj', surface: 'terminal', isInteractive: true })
  const ui = await $.ui.mount({ plugin: 'chamberlain', surface: 'terminal', component: 'Pane', requestId: 'chamberlain', props: { placement: 'dock', bodyColumns: 100, scroll: { bodyRows } } as any })
  await ui.resize({ columns: 100, rows: 40 })
  const settle = async () => { for (let i = 0; i < 20; i++) await clock.advance(0) }
  const open = async () => { await ui.post({ popup: true }); await settle(); await ui.redraw() }
  const isOpen = async () => (await ui.find({ key: 'popup' })) !== undefined
  const rows = async () => (await ui.findAll({ type: 'Button' })).filter(b => b.key?.startsWith('pick:')).map(b => b.props as any)
  const labels = async () => (await rows()).map(p => p.label.slice(2))
  const move = async (label: string) => {
    await $.ui.focus({ component: 'Pane', requestId: 'chamberlain', plugin: 'chamberlain', element: `pick:0:${label}`, origin: { kind: 'person' } } as any)
    await settle()
  }
  const press = async (key: string) => { await ui.press({ key }); await settle() }
  const undo = () => ui.post({ outside: true })
  const release = async () => { h.gate!(); await settle() }
  const picked = () => h.writes.map(t => JSON.parse(t).name ?? t)
  return Object.assign(h, { ui, clock, closed, open, isOpen, rows, labels, move, press, undo, settle, release, picked })
}

const USER = { '/cfg/themes/zed.json': '{"base":"light","overrides":{"claude":"#222222"}}', '/cfg/themes/bad.json': '{ nope', '/cfg/themes/list.json': '[1]' }

test('popup: the list is claudzilla, Dark, Light, then user files by name, and a broken file is invalid', { plugins: [primer] }, async ($, on) => {
  const h = await setup($, on, USER)
  await h.open()
  expect(await h.labels()).toEqual(['claudzilla', 'Dark', 'Light', 'bad', 'list', 'zed'])
  expect((await h.rows()).filter(p => p.dimColor).map(p => p.label.slice(2))).toEqual(['bad', 'list'])
  expect((await h.rows()).map(p => p.label[0])).toEqual(['✓', ' ', ' ', ' ', ' ', ' '])
})
test('popup: files are listed by name, a built-in label taking (yours), and an invalid name is left out', { plugins: [primer] }, async ($, on) => {
  const h = await setup($, on, Object.fromEntries(['zed', 'dark', 'dark (yours)', 'bad\u0007'].map(stem => [`/cfg/themes/${stem}.json`, '{}'])))
  await h.open()
  expect(await h.labels()).toEqual(['claudzilla', 'Dark', 'Light', 'dark (yours) (yours)', 'dark (yours)', 'zed'])
})
test('popup: the copy carries the theme palette, and no palette key without one', { plugins: [primer] }, async ($, on) => {
  const theme = { base: 'light', overrides: { claude: '#222222' }, palette: { shared: { label: '#112233' } } }
  const h = await setup($, on, { '/cfg/themes/zed.json': JSON.stringify(theme), '/cfg/themes/plain.json': '{}' })
  await h.open()
  await h.move('zed')
  expect(h.files[FILE]).toBe(`${JSON.stringify({ name: 'claudzilla · zed', ...theme }, null, 2)}\n`)
  await h.move('plain')
  expect(Object.keys(JSON.parse(h.files[FILE]!))).toEqual(['name', 'base', 'overrides'])
})
for (const [old, label] of [['mine', 'mine'], ['dark', 'dark (yours)']] as const) {
  test(`popup: an old copy named ${old}.json reads and marks ${label}`, { plugins: [primer] }, async ($, on) => {
    const h = await setup($, on, { [FILE]: `{"name":"claudzilla · ${old}.json"}`, [`/cfg/themes/${old}.json`]: '{}' })
    await h.open()
    expect(((await h.ui.find({ key: 'body' }))?.props as any).props.views.theme.value).toBe(label)
    expect((await h.rows()).map(p => p.label).filter(l => l.startsWith('✓'))).toEqual([`✓ ${label}`])
  })
}
test('popup: a copy whose file is gone still reads by its name', { plugins: [primer] }, async ($, on) => {
  const h = await setup($, on, { [FILE]: '{"name":"claudzilla · sunset"}' })
  await h.open()
  expect(((await h.ui.find({ key: 'body' }))?.props as any).props.views.theme.value).toBe('sunset')
})
test('popup: Esc restores by name after the tried theme was edited', { plugins: [primer] }, async ($, on) => {
  const before = '{"name":"claudzilla · zed","base":"dark"}'
  const h = await setup($, on, { [FILE]: before, '/cfg/themes/zed.json': '{}' })
  await h.open()
  await h.move('zed')
  h.files[FILE] = '{"name":"claudzilla · zed","base":"light"}'
  await h.undo()
  await h.settle()
  expect(h.files[FILE]).toBe(before)
})
test('popup: ruling 9, an invalid row previews nothing and cannot be kept', { plugins: [primer] }, async ($, on) => {
  const h = await setup($, on, USER)
  await h.open()
  await h.move('bad')
  await h.press('pick:0:bad')
  expect(h.writes).toEqual([])
  expect(await h.isOpen()).toBe(true)
})
test('popup: a move previews the pick and paints its background, and the mark stays', { plugins: [primer] }, async ($, on) => {
  const h = await setup($, on)
  await h.open()
  await h.move('Light')
  await h.ui.redraw()
  expect(JSON.parse(h.files[FILE]!)).toEqual({ name: 'claudzilla · Light', base: 'light', overrides: { suggestion: '#b24c33' } })
  expect(h.paints).toEqual([LIGHT_LOOK])
  expect((await h.rows())[0]!.label).toBe('✓ claudzilla')
})
test('popup: a move during a running write waits, and only the newest is written', { plugins: [primer] }, async ($, on) => {
  const h = await setup($, on)
  await h.open()
  h.hold = true
  await h.move('Dark')
  await h.move('Light')
  await h.move('claudzilla')
  expect(h.writes).toEqual([])
  await h.release()
  // The queued write starts after the release returns.
  for (let n = 0; n < 500 && h.writes.length < 2; n++) await h.clock.advance(0)
  expect(h.picked()).toEqual(['claudzilla · Dark', 'claudzilla'])
})
// The test kit raises no `ui.close` of the person, so these call the hooks themselves over a hand-made `$`.
function direct() {
  const files: Record<string, string> = { [FILE]: BEFORE, '/cfg/claudzilla-themes/claudzilla.json': '{"base":"dark"}' }
  const hooks: Record<string, any> = {}
  register(((event: string, a: any, b?: unknown) => { hooks[event] ??= b ?? a; if (a?.command?.[0] === 'claudzilla-theme') hooks.theme = b }) as never, {} as never)
  const h = { files, writes: [] as string[], passed: 0, opens: 0, toasts: [] as string[], reads: [] as string[], holdRead: '', failRead: 0, hold: false, gate: undefined as undefined | (() => void), themes: [] as string[], focused: [] as string[], opened: [] as string[] }
  const $: any = {
    env: { get: async (name: string) => (name === 'CLAUDE_CONFIG_DIR' ? '/cfg' : undefined) },
    state: { get: async () => ({ value: 'custom:claudzilla' }) },
    config: { list: async () => [] },
    settings: { read: async () => undefined },
    session: { cwd: async () => '/proj' },
    process: { run: async (argv: string[]) => { if (argv[0] === 'sh' && argv[2] === SHOW_FOLDER_SH) h.opened.push(argv[4]!); return { exitCode: argv[0] === 'git' ? 1 : 0, stdout: argv[0] === 'realpath' ? '/clone/claude/hooks/claudzilla-update.sh' : '[]' } } },
    fs: {
      read: async (path: string) => {
        h.reads.push(path)
        if (path === h.holdRead) { h.holdRead = ''; await new Promise<void>(done => { h.gate = done }) }
        // The nth read of the theme file from now fails.
        if (path === FILE && h.failRead && --h.failRead === 0) throw new Error('EIO')
        if (path in files) return files[path]
        throw new Error('ENOENT')
      },
      stat: async (path: string) => ({ isLink: false, realPath: path }),
      list: async () => h.themes.map(name => ({ name, kind: 'file' })),
    },
    ui: { open: async () => (h.opens++, { isPlaced: true }), close: async () => {}, focus: async (a: any) => (h.focused.push(a.key), {}), resolve: () => ({ Box: 'Box', Text: 'Text', Button: 'Button', Client: 'Client' }), invalidate: () => {}, toast: (text: string) => h.toasts.push(text), panes: async () => [] },
    clock: { after: () => {} },
    primer: {
      setTheme: async (text: string) => {
        if (h.hold) { h.hold = false; await new Promise<void>(done => { h.gate = done }) }
        h.writes.push(text)
        files[FILE] = text
        return { saved: true }
      },
      paint: async () => {},
    },
  }
  const settle = async () => { for (let i = 0; i < 1000; i++) await Promise.resolve() }
  const open = () => hooks['ui.message']($, { data: { popup: true } }, async () => ({})) as Promise<any>
  const isOpen = async () => (await hooks['ui.message']($, { data: { outside: false, edits: [] } }, async () => ({}))).props.popup as boolean
  const move = async (label: string) => { await hooks['ui.focus']($, { element: `pick:0:${label}`, origin: { kind: 'person' } }, async () => ({})); await settle() }
  const close = (kind: string) => hooks['ui.close']($, { id: 'chamberlain', origin: { kind } }, async () => { h.passed++ }) as Promise<any>
  const release = async () => { h.gate!(); await settle() }
  const picked = () => h.writes.map(t => JSON.parse(t).name ?? t)
  const message = (data: object) => hooks['ui.message']($, { data }, async () => ({})) as Promise<any>
  const key = (name: string) => hooks['ui.key']($, { key: name }, async () => { h.passed++; return {} }) as Promise<any>
  const stop = () => hooks['ui.focus']($, { origin: { kind: 'person' } }, async () => ({})) as Promise<any>
  const end = () => hooks['session.end']($, { reason: 'other' }, async () => ({})) as Promise<any>
  const draw = (bodyRows = 40) => hooks['ui.render']($, { props: { bodyColumns: 100, scroll: { bodyRows } } }, async () => ({})) as Promise<any>
  const focus = (element: string) => hooks['ui.focus']($, { element, origin: { kind: 'person' } }, async () => ({})) as Promise<any>
  const scroll = (by: number) => hooks['ui.scroll']($, { by }, async () => ({})) as Promise<any>
  const command = () => hooks.theme($, { command: 'claudzilla-theme', args: '' }, async () => ({})) as Promise<any>
  return Object.assign(h, { command, focus, scroll, draw, open, isOpen, move, close, release, settle, picked, message, end, key, stop })
}

// A drawn list after `downs` Downs; nothing here says where the engine's ring is.
async function burst(files: string[], downs: number) {
  const h = direct()
  // The list is module state: one an earlier test left open goes first.
  await h.end()
  h.themes = files
  for (const name of files) h.files[`/cfg/themes/${name}`] = name === 'bad.json' ? '{ nope' : '{}'
  await h.open()
  await h.draw()
  for (let i = 0; i < downs; i++) await h.key('down')
  await h.settle()
  return h
}
for (const name of ['return', 'space']) {
  test(`popup: ${name} keeps the theme Down reached`, async () => {
    const h = await burst(['t01.json'], 3)
    expect(await h.key(name)).toEqual({})
    await h.settle()
    expect(h.passed).toBe(0)
    expect(h.picked().at(-1)).toBe('claudzilla · t01')
    expect(await h.isOpen()).toBe(false)
  })
}
test('popup: Enter does not keep an invalid theme', async () => {
  const h = await burst(['bad.json'], 3)
  await h.key('return')
  await h.settle()
  expect(h.passed).toBe(0)
  expect(h.picked().at(-1)).toBe('claudzilla · Light')
  expect(await h.isOpen()).toBe(true)
})
for (const name of ['return', 'space']) {
  test(`popup: ${name} on the folder button opens the folder and keeps nothing`, async () => {
    const h = await burst(['t01.json'], 4)
    expect(h.focused.at(-1)).toBe('folder')
    expect(await h.key(name)).toEqual({})
    await h.settle()
    expect(h.passed).toBe(0)
    expect(h.opened).toEqual(['/cfg/themes'])
    expect(h.files[FILE]).toBe(BEFORE)
    expect(await h.isOpen()).toBe(false)
  })
}
test('popup: Up from the folder button goes back to the last theme', async () => {
  const h = await burst(['t01.json'], 4)
  await h.key('up')
  expect(h.focused.at(-1)).toMatch(/:t01$/)
  await h.key('return')
  await h.settle()
  expect(h.passed).toBe(0)
  expect(h.opened).toEqual([])
  expect(h.picked().at(-1)).toBe('claudzilla · t01')
})
test('popup: Enter before the first draw is for the engine', async () => {
  const h = direct()
  await h.end()
  await h.open()
  await h.key('return')
  expect(h.passed).toBe(1)
  expect(await h.isOpen()).toBe(true)
})
test('popup: after a wheel scroll Enter is for the engine', async () => {
  const h = await burst(Array.from({ length: 20 }, (_, i) => `u${i + 10}.json`), 0)
  await h.draw(8)
  await h.scroll(2)
  await h.key('return')
  expect(h.passed).toBe(1)
  expect(await h.isOpen()).toBe(true)
})
for (const [how, again] of [['a key', (h: Direct) => h.open()], ['the command', (h: Direct) => h.command()]] as const) {
  test(`popup: a stop tabbed to before ${how} opens the list does not take Enter`, async () => {
    const h = direct()
    await h.end()
    await h.stop()
    await again(h)
    await h.draw()
    expect(await h.key('return')).toEqual({})
    await h.settle()
    expect(h.passed).toBe(0)
    expect(await h.isOpen()).toBe(false)
  })
}
test('popup: Enter on the close mark is for the engine, and Down takes it back', async () => {
  const h = await burst(['t01.json'], 0)
  await h.stop()
  await h.key('return')
  expect(h.passed).toBe(1)
  await h.key('down')
  await h.key('return')
  await h.settle()
  expect(h.passed).toBe(1)
  expect(h.picked().at(-1)).toBe('claudzilla · Dark')
})
test('popup: Enter after a Tab onto a row keeps that row', async () => {
  const h = await burst(['t01.json'], 0)
  await h.stop()
  await h.focus('pick:0:t01')
  await h.key('return')
  await h.settle()
  expect(h.passed).toBe(0)
  expect(h.picked().at(-1)).toBe('claudzilla · t01')
})
test('popup: Enter after a Tab onto the button opens the folder', async () => {
  const h = await burst(['t01.json'], 0)
  await h.focus('folder')
  await h.key('return')
  await h.settle()
  expect(h.passed).toBe(0)
  expect(h.opened).toEqual(['/cfg/themes'])
})
test('popup: Esc restores the exact old file and keeps Settings open', async () => {
  const h = direct()
  await h.open()
  await h.move('Dark')
  expect(await h.close('person')).toEqual({ deny: 'closed the pop-up' })
  expect(h.files[FILE]).toBe(BEFORE)
  expect(h.passed).toBe(0)
  expect(await h.isOpen()).toBe(false)
})
test('popup: a plugin close restores, then lets the pane close', async () => {
  const h = direct()
  await h.open()
  await h.move('Dark')
  await h.close('plugin')
  expect(h.files[FILE]).toBe(BEFORE)
  expect(h.passed).toBe(1)
})
test('popup: Esc during a running write restores after it, and drops the queued preview', async () => {
  const h = direct()
  await h.open()
  h.hold = true
  await h.move('Dark')
  await h.move('Light')
  const closing = h.close('person')
  await h.settle()
  expect(h.writes).toEqual([])
  await h.release()
  await closing
  expect(h.picked()).toEqual(['claudzilla · Dark', 'claudzilla'])
  expect(h.files[FILE]).toBe(BEFORE)
})
test('popup: ruling 3, a second Esc during the restore closes Settings and restores once', async () => {
  const h = direct()
  await h.open()
  await h.move('Dark')
  h.hold = true
  const first = h.close('person')
  await h.settle()
  await h.close('person')
  expect(h.passed).toBe(1)
  await h.release()
  await first
  expect(h.picked()).toEqual(['claudzilla · Dark', 'claudzilla'])
})
test('popup: ruling 2, a reopen during the restore takes the restored file as before', async () => {
  const h = direct()
  await h.open()
  await h.move('Dark')
  h.hold = true
  const first = h.close('person')
  await h.settle()
  const reopen = h.open()
  await h.settle()
  await h.release()
  await first
  await reopen
  await h.move('Light')
  await h.close('person')
  expect(h.files[FILE]).toBe(BEFORE)
})
test('popup: Esc restores nothing when another session moved the file', async () => {
  const h = direct()
  await h.open()
  await h.move('Dark')
  h.files[FILE] = '{"name":"claudzilla · Light"}'
  await h.close('person')
  expect(h.files[FILE]).toBe('{"name":"claudzilla · Light"}')
  expect(h.writes).toHaveLength(1)
})
test('popup: Esc writes nothing when the copy is named Dark by then', async () => {
  const h = direct()
  await h.open()
  await h.move('Light')
  h.files[FILE] = '{"name":"claudzilla · Dark"}'
  await h.close('person')
  expect(h.files[FILE]).toBe('{"name":"claudzilla · Dark"}')
  expect(h.writes).toHaveLength(1)
})
test('popup: a second Esc closes Settings', async () => {
  const h = direct()
  await h.open()
  await h.move('Dark')
  expect(await h.close('person')).toEqual({ deny: 'closed the pop-up' })
  expect(h.passed).toBe(0)
  await h.close('person')
  expect(h.passed).toBe(1)
})
type Direct = ReturnType<typeof direct>
const CLOSES: [string, (h: Direct) => Promise<unknown>][] = [
  ['Esc', h => h.close('person')],
  ['a plugin close', h => h.close('plugin')],
  ['Alt+S', h => h.message({ close: true })],
  ['a click outside', h => h.message({ outside: true })],
  ['exit', h => h.end()],
]
for (const [name, close] of CLOSES) {
  test(`openList: ${name} while it reads opens nothing`, async () => {
    const h = direct()
    h.holdRead = '/cfg/claudzilla-themes/claudzilla.json'
    const opening = h.open()
    await h.settle()
    await close(h)
    await h.release()
    await opening
    expect(h.opens).toBe(0)
    expect(await h.isOpen()).toBe(false)
  })
  test(`openList: ${name} while an open list opens again stays closed`, async () => {
    const h = direct()
    await h.open()
    h.holdRead = FILE
    const opening = h.open()
    await h.settle()
    await close(h)
    await h.release()
    await opening
    expect(h.opens).toBe(1)
    expect(await h.isOpen()).toBe(false)
  })
}
test('openList: a theme file that cannot be read toasts and opens nothing', async () => {
  const h = direct()
  // lookOf reads it first.
  h.failRead = 2
  await h.open()
  expect(h.toasts).toEqual(['Run ./install.sh to restore the theme file in /cfg.'])
  expect(h.opens).toBe(0)
})
test('openList: the settings files are left to the next draw', async () => {
  const h = direct()
  const open = h.open
  let early: string[] = []
  h.holdRead = '/cfg/claudzilla-themes/claudzilla.json'
  const opening = open()
  await h.settle()
  early = [...h.reads]
  await h.release()
  await opening
  expect(early).not.toContain('/proj/.claude/claudzilla.json')
  expect(early.filter(p => p === '/cfg/settings.json')).toEqual([])
  expect(early).not.toContain('/cfg/claudzilla.json')
  await h.close('plugin')
})
test('popup: a /theme value that lands after the last read closes the list and restores nothing', { plugins: [primer] }, async ($, on) => {
  const h = await setup($, on)
  await h.open()
  await h.move('Dark')
  await $.command.run({ command: 'theme', args: '', origin: { kind: 'composer' } } as any)
  await h.clock.advance(1500)
  await $.command.run({ command: 'primer-shown', args: 'light', origin: { kind: 'composer' } } as any)
  await h.settle()
  await h.ui.redraw()
  expect(await h.isOpen()).toBe(false)
  await $.session.end({ reason: 'other' } as any)
  expect(h.writes).toHaveLength(1)
})
test('popup: opening again brings the list back to the selected row', { plugins: [primer] }, async ($, on) => {
  const many = Object.fromEntries(Array.from({ length: 60 }, (_, i) => [`/cfg/themes/u${String(i).padStart(2, '0')}.json`, '{}']))
  const h = await setup($, on, many)
  await h.open()
  await $.ui.scroll({ component: 'Pane', requestId: 'chamberlain', offset: 0, by: 5, bodyRows: 40, contentRows: 40, origin: { kind: 'person' }, pointer: { column: 8, row: 8 } } as any)
  await h.ui.redraw()
  await h.open()
  expect((await h.labels())[0]).toBe('claudzilla')
})
test('popup: a long file name is cut to one row, and its key keeps the whole name', { plugins: [primer] }, async ($, on) => {
  const name = `${'x'.repeat(40)}.json`
  const h = await setup($, on, { [`/cfg/themes/${name}`]: '{}' })
  await h.open()
  const row = (await h.ui.findAll({ type: 'Button' })).find(b => b.key === `pick:0:${name.slice(0, -5)}`)!
  expect((row.props as any).label).toBe(`  ${'x'.repeat(21)}…`)
})
test('popup: Enter keeps the look and sends no restore', { plugins: [primer] }, async ($, on) => {
  const h = await setup($, on)
  await h.open()
  await h.move('Dark')
  await h.press('pick:0:Dark')
  await h.ui.redraw()
  expect(await h.isOpen()).toBe(false)
  await $.session.end({ reason: 'other' } as any)
  expect(h.picked()).toEqual(['claudzilla · Dark', 'claudzilla · Dark'])
})
test('popup: Enter waits for the running write, drops the queued preview and writes its row', { plugins: [primer] }, async ($, on) => {
  const h = await setup($, on)
  await h.open()
  h.hold = true
  await h.move('Dark')
  await h.move('Light')
  const kept = h.ui.press({ key: 'pick:0:Light' })
  await h.settle()
  await h.release()
  await kept
  expect(h.picked()).toEqual(['claudzilla · Dark', 'claudzilla · Light'])
})
test('popup: a click outside restores the exact old file and paints it', { plugins: [primer] }, async ($, on) => {
  const h = await setup($, on)
  await h.open()
  await h.move('Dark')
  await h.undo()
  await h.settle()
  await h.ui.redraw()
  expect(h.files[FILE]).toBe(BEFORE)
  expect(await h.isOpen()).toBe(false)
  expect(h.closed).toEqual([])
  expect(h.paints.at(-1)).toBe(CLAUDZILLA_LOOK)
})
test('popup: a /config with the theme unchanged keeps the list open', { plugins: [primer] }, async ($, on) => {
  const h = await setup($, on)
  await h.open()
  await $.command.run({ command: 'config', args: '', origin: { kind: 'composer' } } as any)
  await h.clock.advance(1500)
  await h.ui.redraw()
  expect(await h.isOpen()).toBe(true)
})
test('popup: /theme to another theme closes the list and restores nothing', { plugins: [primer] }, async ($, on) => {
  const h = await setup($, on)
  await h.open()
  await h.move('Dark')
  await $.command.run({ command: 'theme', args: '', origin: { kind: 'composer' } } as any)
  h.theme = 'light'
  await h.clock.advance(1500)
  await h.ui.redraw()
  expect(await h.isOpen()).toBe(false)
  expect(h.writes).toHaveLength(1)
})
test('popup: a click on the body restores the look and changes no setting', { plugins: [primer] }, async ($, on) => {
  const h = await setup($, on)
  await h.open()
  await h.move('Dark')
  await h.ui.pointer({ type: 'down', x: 3, y: 8, button: 'left', in: 'body' })
  await h.settle()
  await h.ui.redraw()
  expect(h.files[FILE]).toBe(BEFORE)
  expect(await h.isOpen()).toBe(false)
  expect(h.files['/cfg/claudzilla.json']).toBeUndefined()
})
test('popup: Enter or a click on the theme row opens the list, and keys then change no setting', { plugins: [primer] }, async ($, on) => {
  const h = await setup($, on)
  await h.ui.key({ key: 'return' })
  await h.settle()
  await h.ui.redraw()
  expect(await h.isOpen()).toBe(true)
  await h.ui.key({ key: 'down' })
  await h.ui.key({ key: 'right' })
  expect(h.files['/cfg/claudzilla.json']).toBeUndefined()
  await h.undo()
  await h.settle()
  const row = (await h.ui.findAll({ type: 'Box', in: 'body' })) as any[]
  const y = ((row[0].children as any[]).findIndex(c => c.props?.key === 'r:theme'))
  await h.ui.pointer({ type: 'down', x: 3, y, button: 'left', in: 'body' })
  await h.settle()
  await h.ui.redraw()
  expect(await h.isOpen()).toBe(true)
})
test('popup: Alt+S with the pop-up open restores the old look', { plugins: [primer] }, async ($, on) => {
  const h = await setup($, on)
  await h.open()
  await h.move('Dark')
  await h.ui.key({ key: 's', meta: true })
  await h.settle()
  expect(h.files[FILE]).toBe(BEFORE)
  expect(h.closed).toEqual(['plugin'])
})
test('popup: a linked user theme is listed and picked by its target', { plugins: [primer] }, async ($, on) => {
  const h = await setup($, on, { '/cfg/themes/linked.json': '{"base":"light"}' })
  await h.open()
  expect(await h.labels()).toContain('linked')
  await h.move('linked')
  expect(JSON.parse(h.files[FILE]!)).toEqual({ name: 'claudzilla · linked', base: 'light', overrides: {} })
})
test('popup: a focus move resets the wheel offset', { plugins: [primer] }, async ($, on) => {
  const many = Object.fromEntries(Array.from({ length: 60 }, (_, i) => [`/cfg/themes/u${String(i).padStart(2, '0')}.json`, '{}']))
  const h = await setup($, on, many)
  await h.open()
  expect((await h.labels())[0]).toBe('claudzilla')
  await $.ui.scroll({ component: 'Pane', requestId: 'chamberlain', offset: 0, by: 5, bodyRows: 40, contentRows: 40, origin: { kind: 'person' }, pointer: { column: 8, row: 8 } } as any)
  await h.ui.redraw()
  expect((await h.labels())[0]).toBe('u02')
  await h.move('Dark')
  await h.ui.redraw()
  expect((await h.labels())[0]).toBe('claudzilla')
})
test('popup: exit with the list open restores the look', { plugins: [primer] }, async ($, on) => {
  const h = await setup($, on)
  await h.open()
  await h.move('Dark')
  await $.session.end({ reason: 'other' } as any)
  expect(h.files[FILE]).toBe(BEFORE)
})
test('popup: ruling 8, a missing primer shows a refusal and throws nothing', async ($, on) => {
  const h = await setup($, on)
  await h.open()
  await h.move('Dark')
  await h.ui.redraw()
  expect(await h.ui.find({ in: 'body', type: 'Text', text: /update primer/ })).toBeDefined()
  expect(h.files[FILE]).toBe(BEFORE)
})
test('openList: a link in place of the theme file writes nothing', { plugins: [primer] }, async ($, on) => {
  const h = await setup($, on)
  h.link = true
  await h.open()
  expect(await h.isOpen()).toBe(false)
  expect(h.writes).toEqual([])
  expect(h.toasts).toEqual(['Run ./install.sh to restore the theme file in /cfg.'])
})
test('openList: another theme toasts and opens the built-in list', { plugins: [primer] }, async ($, on) => {
  const h = await setup($, on)
  h.theme = 'dark'
  await h.open()
  await h.clock.advance(300)
  expect(h.toasts).toEqual(['Pick claudzilla once, then run /claudzilla-theme'])
  expect(h.commands).toEqual(['theme'])
})
test('openList: the list opens with no core part', { plugins: [primer] }, async ($, on) => {
  const h = await setup($, on)
  await h.open()
  expect(await h.isOpen()).toBe(true)
})
test('openList: a typed /theme with a linked file toasts and opens the built-in list', { plugins: [primer] }, async ($, on) => {
  const h = await setup($, on)
  h.link = true
  await $.command.run({ command: 'theme', args: '', origin: { kind: 'composer' } } as any)
  await h.clock.advance(300)
  expect(h.toasts).toEqual(['Run ./install.sh to restore the theme file in /cfg.'])
  expect(h.commands).toEqual(['theme'])
})
test('openList: the claudzilla command and the row only toast with a linked file', { plugins: [primer] }, async ($, on) => {
  const h = await setup($, on)
  h.link = true
  await $.command.run({ command: 'claudzilla-theme', args: '', origin: { kind: 'composer' } } as any)
  await h.open()
  await h.clock.advance(300)
  expect(h.toasts).toHaveLength(2)
  expect(h.commands).toEqual([])
})
// The theme row as the pane draws it, 1 column in from its left edge.
const themeRow = async (h: Awaited<ReturnType<typeof setup>>) => {
  const flat = (n: any): string => (typeof n === 'string' ? n : (n?.children ?? []).map(flat).join(''))
  return ` ${flat(await h.ui.find({ in: 'body', key: 'r:theme' }))}`
}
test('popup: the title sits on the top border, and the box holds only themes', { plugins: [primer] }, async ($, on) => {
  const h = await setup($, on)
  await h.open()
  const box = (await h.ui.find({ key: 'popup' })) as any
  const title = (await h.ui.find({ key: 'popup-title' })) as any
  // Right under the theme row, centred on its value.
  expect(box.props).toMatchObject({ width: 28, top: 4 })
  const row = await themeRow(h)
  expect(Math.abs(box.props.left + 14 - (row.indexOf('‹') + row.indexOf('›') + 1) / 2)).toBeLessThanOrEqual(0.5)
  expect(box.props.backgroundColor).toBeUndefined()
  expect(title.props.top).toBe(box.props.top)
  expect(title.props.left).toBeGreaterThan(box.props.left)
  expect(await h.ui.find({ type: 'Text', text: ' Select ' })).toBeDefined()
  expect(box.children).toHaveLength(3)
  expect(await h.ui.find({ type: 'Text', text: /enter keep|esc undo/ })).toBeUndefined()
  expect(await h.labels()).toEqual(['claudzilla', 'Dark', 'Light'])
})
test('popup: a hovered row lights whole, from border to border, in the accent colour', { plugins: [primer] }, async ($, on) => {
  const h = await setup($, on, USER)
  await h.open()
  const lit = ((await h.ui.find({ key: 'popup' })) as any).children.map((row: any) => row.children[0].children[0])
  expect(lit).toHaveLength(6)
  for (const t of lit) {
    expect(t.children[0]).toHaveLength(26)
    expect(t.hover).toEqual({ color: 'claude', bold: true })
  }
})
test('popup: a short pane shows the title and the selected row', { plugins: [primer] }, async ($, on) => {
  const h = await setup($, on, USER, 5)
  await h.open()
  await h.move('Light')
  await h.ui.redraw()
  expect(await h.labels()).toEqual(['Dark', 'Light', 'bad'])
  expect(await h.ui.find({ key: 'popup-title' })).toBeDefined()
})
test('popup: a tall pane shows ten rows, and the mark on the border shows where they sit', async () => {
  const h = direct()
  await h.end()
  h.themes = Array.from({ length: 47 }, (_, i) => `u${i + 10}.json`)
  for (const name of h.themes) h.files[`/cfg/themes/${name}`] = '{}'
  await h.open()
  const drawn = async () => {
    const text = JSON.stringify(await h.draw(40))
    return { rows: text.match(/pick:/g)!.length, bar: (text.match(/┃/g) ?? []).length, folder: text.includes('open folder') }
  }
  expect(await drawn()).toEqual({ rows: 10, bar: 2, folder: true })
  for (let i = 0; i < 49; i++) await h.key('down')
  expect(await drawn()).toEqual({ rows: 10, bar: 2, folder: true })
  expect(h.focused.at(-1)).toBe('pick:40:u56')
  await h.end()
})
test('popup: the scroll mark sits on the right border', { plugins: [primer] }, async ($, on) => {
  const many = Object.fromEntries(Array.from({ length: 47 }, (_, i) => [`/cfg/themes/u${i + 10}.json`, '{}']))
  const h = await setup($, on, many)
  await h.open()
  const { top, left, width } = ((await h.ui.find({ key: 'popup' })) as any).props
  expect(((await h.ui.find({ key: 'popup-bar' })) as any).props).toMatchObject({ position: 'absolute', top: top + 1, left: left + width - 1 })
})
test('popup: a list that fits has no scroll mark', async () => {
  const h = await burst(['t01.json'], 0)
  expect(JSON.stringify(await h.draw(40))).not.toContain('┃')
  await h.end()
})
test('popup: a pane under 5 rows toasts once and shows no list', { plugins: [primer] }, async ($, on) => {
  const h = await setup($, on, USER, 4)
  await h.open()
  await h.ui.redraw()
  expect(await h.isOpen()).toBe(false)
  expect(h.toasts).toEqual(['The theme list needs a taller terminal.'])
  expect(h.writes).toEqual([])
})
test('popup: a pane that shrinks under 5 rows closes the list and restores the look', { plugins: [primer] }, async ($, on) => {
  const h = await setup($, on)
  await h.open()
  await h.move('Light')
  await h.ui.redraw({ placement: 'dock', bodyColumns: 100, scroll: { bodyRows: 4 } } as any)
  await h.settle()
  expect(await h.isOpen()).toBe(false)
  expect(h.files[FILE]).toBe(BEFORE)
})
test('arrows: right and left on the theme row switch, save and paint at once, and the row shows the new theme', { plugins: [primer] }, async ($, on) => {
  const h = await setup($, on)
  const shown = async () => ((await h.ui.find({ key: 'body' }))?.props as any).props.views.theme.value
  await h.ui.key({ key: 'right' })
  await h.settle()
  await h.ui.redraw()
  expect(h.picked()).toEqual(['claudzilla · Dark'])
  expect(await shown()).toBe('Dark')
  await h.ui.key({ key: 'right' })
  await h.settle()
  expect(h.paints.at(-1)).toBe(LIGHT_LOOK)
  await h.ui.key({ key: 'left' })
  await h.settle()
  expect(h.picked()).toEqual(['claudzilla · Dark', 'claudzilla · Light', 'claudzilla · Dark'])
  expect(await h.isOpen()).toBe(false)
  expect(h.files['/cfg/claudzilla.json']).toBeUndefined()
})
test('arrows: the pointer lights the arrow or name it is on, and a click on an arrow switches without the list', { plugins: [primer] }, async ($, on) => {
  const h = await setup($, on)
  const row = await themeRow(h)
  const lit = async (x: number) => {
    await h.ui.pointer({ type: 'move', x, y: 3, in: 'body' })
    return ((await h.ui.find({ in: 'body', key: 'r:theme' })) as any).children.filter((t: any) => t.props?.color === 'claude').map((t: any) => t.children[0].trim())
  }
  expect(await lit(row.indexOf('‹'))).toEqual(['‹'])
  expect(await lit(row.indexOf('claudzilla'))).toEqual(['claudzilla'])
  expect(await lit(row.indexOf('›'))).toEqual(['›'])
  await h.ui.pointer({ type: 'down', x: row.indexOf('›'), y: 3, button: 'left', in: 'body' })
  await h.settle()
  await h.ui.redraw()
  expect(h.picked()).toEqual(['claudzilla · Dark'])
  expect(await h.isOpen()).toBe(false)
})
test('arrows: on another row they switch no theme', { plugins: [primer] }, async ($, on) => {
  const h = await setup($, on)
  await h.ui.key({ key: 'down' })
  await h.ui.key({ key: 'right' })
  await h.settle()
  expect(h.writes).toEqual([])
})
test('arrows: they go round at both ends and skip a theme file that cannot be read', { plugins: [primer] }, async ($, on) => {
  const h = await setup($, on, { '/cfg/themes/bad.json': '{ nope', '/cfg/themes/zed.json': '{"base":"light"}' })
  const press = async (key: string) => { await h.ui.key({ key }); await h.settle() }
  for (let i = 0; i < 4; i++) await press('right')
  expect(h.picked()).toEqual(['claudzilla · Dark', 'claudzilla · Light', 'claudzilla · zed', 'claudzilla'])
  await press('left')
  await press('left')
  expect(h.picked().slice(4)).toEqual(['claudzilla · zed', 'claudzilla · Light'])
})
test('arrows: from a theme that is no longer in the list, right goes to the first one', { plugins: [primer] }, async ($, on) => {
  const h = await setup($, on, { [FILE]: '{"name":"claudzilla · gone.json"}' })
  await h.ui.key({ key: 'right' })
  await h.settle()
  expect(h.picked()).toEqual(['claudzilla'])
})
test('arrows: from a theme that is no longer in the list, left goes to the last one', { plugins: [primer] }, async ($, on) => {
  const h = await setup($, on, { [FILE]: '{"name":"claudzilla · gone.json"}' })
  await h.ui.key({ key: 'left' })
  await h.settle()
  expect(h.picked()).toEqual(['claudzilla · Light'])
})
test('arrows: presses in one frame go round too', { plugins: [primer] }, async ($, on) => {
  const h = await setup($, on)
  await h.ui.post({ edits: [-1, -1].map((value, i) => ({ seq: i + 1, path: 'theme', value })) })
  await h.settle()
  expect(h.picked()).toEqual(['claudzilla · Dark'])
})
test('arrows: three presses in one frame count as three, and only the last theme is written', { plugins: [primer] }, async ($, on) => {
  const h = await setup($, on, { '/cfg/themes/zed.json': '{"base":"light"}' })
  await h.ui.post({ edits: [1, 1, 1].map((value, i) => ({ seq: i + 1, path: 'theme', value })) })
  await h.settle()
  expect(h.picked()).toEqual(['claudzilla · zed'])
})
test('arrows: presses during a running write each count, and the write after it takes only the newest', { plugins: [primer] }, async ($, on) => {
  const h = await setup($, on, { '/cfg/themes/zed.json': '{"base":"light"}' })
  h.hold = true
  const pressed = [h.ui.key({ key: 'right' })]
  await h.settle()
  pressed.push(h.ui.key({ key: 'right' }), h.ui.key({ key: 'right' }))
  await h.settle()
  expect(h.writes).toEqual([])
  await h.release()
  await Promise.all(pressed)
  await h.settle()
  expect(h.picked()).toEqual(['claudzilla · Dark', 'claudzilla · zed'])
})
test('arrows: the list opened right after a press waits for its write, so closing keeps the switch', { plugins: [primer] }, async ($, on) => {
  const h = await setup($, on)
  h.hold = true
  const pressed = h.ui.key({ key: 'right' })
  await h.settle()
  const opening = h.ui.key({ key: 'return' })
  await h.settle()
  await h.release()
  await Promise.all([pressed, opening])
  await h.settle()
  await h.ui.redraw()
  expect((await h.rows()).map(p => p.label[0])).toEqual([' ', '✓', ' '])
  await h.move('Light')
  await h.undo()
  await h.settle()
  expect(JSON.parse(h.files[FILE]!).name).toBe('claudzilla · Dark')
})
test('arrows: another theme or a linked file toasts, writes nothing and opens no list', { plugins: [primer] }, async ($, on) => {
  const h = await setup($, on)
  h.link = true
  await h.ui.key({ key: 'right' })
  await h.settle()
  h.link = false
  h.theme = 'dark'
  await h.ui.key({ key: 'right' })
  await h.settle()
  await h.clock.advance(300)
  expect(h.toasts).toEqual(['Run ./install.sh to restore the theme file in /cfg.', 'Pick claudzilla once, then run /claudzilla-theme'])
  expect(h.writes).toEqual([])
  expect(h.commands).toEqual([])
})
test('keys: the pane takes arrows, Enter and Space for the list, and leaves other keys', async () => {
  const h = direct()
  const seen = async () => (await h.message({ edits: [] })).props.keys.map((k: any) => k.key)
  const before = (await seen()).length
  for (const key of ['down', 'right', 'return', 'space', 'tab', 'pagedown', 'escape']) await h.key(key)
  expect((await seen()).slice(before)).toEqual(['down', 'right', 'return', 'space'])
  expect(h.passed).toBe(3)
})
test('keys: with the list open, Esc undoes it and is taken, so the pane keeps the keys', async () => {
  const h = direct()
  await h.open()
  await h.move('Dark')
  await h.key('down')
  expect(h.passed).toBe(1)
  await h.key('escape')
  await h.settle()
  expect(h.passed).toBe(1)
  expect(h.files[FILE]).toBe(BEFORE)
  expect(await h.isOpen()).toBe(false)
})
test('keys: Enter on a stop the person tabbed to, such as the close mark, is left to it until an arrow', async () => {
  const h = direct()
  await h.stop()
  await h.key('return')
  expect(h.passed).toBe(1)
  await h.key('down')
  await h.key('return')
  expect(h.passed).toBe(1)
})
test('keys: the pane is told when an open ends, also one that shows no list', async () => {
  const h = direct()
  const opens = async (data: unknown) => (await h.message(data)).props.opens
  const before = await opens({ edits: [] })
  expect(await opens({ popup: true })).toBe(before + 1)
  await h.key('escape')
  delete h.files[FILE]
  expect(await opens({ popup: true })).toBe(before + 2)
  expect(await h.isOpen()).toBe(false)
})
test('keys: after the list closes, Enter is for Settings again, not the close mark tabbed to in the list', async () => {
  const h = direct()
  await h.open()
  await h.stop()
  await h.key('escape')
  const passed = h.passed
  await h.key('return')
  expect(h.passed).toBe(passed)
})
test('folder: the button sits centred on the bottom border', { plugins: [primer] }, async ($, on) => {
  const h = await setup($, on)
  await h.open()
  const box = (await h.ui.find({ key: 'popup' })) as any
  const folder = (await h.ui.find({ key: 'popup-folder' })) as any
  expect(folder.props).toMatchObject({ position: 'absolute', top: box.props.top + (await h.rows()).length + 1, left: box.props.left + 7 })
  expect(await h.ui.find({ type: 'Text', text: ' open folder ' })).toBeDefined()
  // Last in the focus order.
  expect((await h.ui.findAll({ type: 'Button' })).at(-1)!.key).toBe('folder')
})
test('folder: a press restores the look, then opens the themes folder', { plugins: [primer] }, async ($, on) => {
  const h = await setup($, on)
  await h.open()
  await h.move('Dark')
  await h.press('folder')
  await h.ui.redraw()
  expect(await h.isOpen()).toBe(false)
  expect(h.writes.at(-1)).toBe(BEFORE)
  expect(h.runs).toEqual([{ argv: ['sh', '-c', SHOW_FOLDER_SH, 'sh', '/cfg/themes', 'file:///cfg/themes'], copy: BEFORE }])
  expect(h.toasts).toEqual([])
})
test('folder: a folder that will not open toasts', { plugins: [primer] }, async ($, on) => {
  const h = await setup($, on)
  h.exit = 1
  await h.open()
  await h.press('folder')
  expect(h.toasts).toEqual(['Could not open /cfg/themes.'])
})
test('folder: focus on the button previews nothing and keeps the place', { plugins: [primer] }, async ($, on) => {
  const many = Object.fromEntries(Array.from({ length: 60 }, (_, i) => [`/cfg/themes/u${String(i).padStart(2, '0')}.json`, '{}']))
  const h = await setup($, on, many)
  await h.open()
  await h.move('u20')
  await h.ui.redraw()
  const shown = await h.labels()
  const writes = h.writes.length
  await $.ui.focus({ component: 'Pane', requestId: 'chamberlain', plugin: 'chamberlain', element: 'folder', origin: { kind: 'person' } } as any)
  await h.settle()
  await h.ui.redraw()
  expect(h.writes).toHaveLength(writes)
  expect(await h.labels()).toEqual(shown)
})
test('folder: a theme copied in after the last open is listed on the next one', { plugins: [primer] }, async ($, on) => {
  const h = await setup($, on)
  await h.open()
  await h.press('folder')
  h.files['/cfg/themes/new.json'] = '{}'
  await h.open()
  expect(await h.labels()).toContain('new')
})
// 63 themes in a list of 6 rows.
async function long() {
  const h = direct()
  h.themes = Array.from({ length: 60 }, (_, i) => `u${String(i).padStart(2, '0')}.json`)
  for (const name of h.themes) h.files[`/cfg/themes/${name}`] = '{}'
  await h.open()
  const names = ['claudzilla', 'Dark', 'Light', ...h.themes.map(n => n.slice(0, -5))]
  const drawn = async (): Promise<string[]> => JSON.stringify(await h.draw(8)).match(/pick:[^"]+/g)!
  const label = (key: string) => key.split(':').at(-1)!
  const press = async (key: string) => { const taken = await h.key(key); await h.settle(); return taken }
  const tried = () => String(h.picked().at(-1)).replace('claudzilla · ', '')
  await drawn()
  h.focused.length = 0
  return Object.assign(h, { names, drawn, label, press, tried })
}
test('keys: Down and Up with a draw between go one theme at a time, to keys the next draw holds', async () => {
  const h = await long()
  let before = await h.drawn()
  const steps = [...Array.from({ length: 20 }, (_, i) => ['down', i + 1] as const), ...Array.from({ length: 20 }, (_, i) => ['up', 19 - i] as const)]
  for (const [key, at] of steps) {
    await h.press(key)
    expect(h.tried()).toBe(h.names[at])
    const after = await h.drawn()
    expect(after).toContain(h.focused.at(-1))
    expect(h.label(h.focused.at(-1)!)).toBe(h.names[at])
    // The engine keeps the ring by place, so a moved window must hold only new keys.
    if (h.label(after[0]!) !== h.label(before[0]!)) expect(after.filter(k => before.includes(k))).toEqual([])
    before = after
  }
  expect(h.passed).toBe(0)
})
test('keys: Down and Up with no draw between still go one theme at a time', async () => {
  const h = await long()
  for (let i = 0; i < 20; i++) await h.press('down')
  expect(h.focused.map(h.label)).toEqual(h.names.slice(1, 21))
  expect(await h.drawn()).toContain(h.focused.at(-1))
  for (let i = 0; i < 20; i++) await h.press('up')
  expect(h.focused.slice(20).map(h.label)).toEqual(h.names.slice(0, 20).reverse())
  expect(await h.drawn()).toContain(h.focused.at(-1))
  expect(h.passed).toBe(0)
})
test('keys: Up past the first theme and Down past the last reach the button, and Up from there goes to the last', async () => {
  const h = await long()
  await h.press('up')
  expect(h.focused.at(-1)).toBe('folder')
  await h.press('up')
  expect(h.label(h.focused.at(-1)!)).toBe(h.names.at(-1))
  expect(await h.drawn()).toContain(h.focused.at(-1))
  const writes = h.writes.length
  await h.press('down')
  expect(h.passed).toBe(0)
  expect(h.focused.at(-1)).toBe('folder')
  expect(h.writes).toHaveLength(writes)
})
test('keys: on the button Up goes to the last theme, and Down starts over at the first one', async () => {
  const h = await long()
  const button = () => h.focus('folder')
  await h.move(h.names.at(-1)!)
  await h.drawn()
  await button()
  await h.press('down')
  expect(h.passed).toBe(0)
  expect(h.focused.map(h.label)).toEqual(['claudzilla'])
  expect(await h.drawn()).toContain(h.focused.at(-1))
  await h.move(h.names.at(-1)!)
  await h.drawn()
  await button()
  await h.press('up')
  expect(h.label(h.focused.at(-1)!)).toBe(h.names.at(-1))
  expect(await h.drawn()).toContain(h.focused.at(-1))
  await h.press('up')
  expect(h.label(h.focused.at(-1)!)).toBe(h.names.at(-2))
  // A row taking the ring ends it, and so does a new list.
  await button()
  await h.move('u20')
  await h.press('up')
  expect(h.label(h.focused.at(-1)!)).toBe('u19')
  await button()
  await h.key('escape')
  await h.settle()
  await h.open()
  await h.drawn()
  // The new list's first theme: a stale button flag would send this Up to the last one.
  await h.press('up')
  expect(h.focused.at(-1)).toBe('folder')
  expect(h.passed).toBe(0)
})
test('keys: Down after a wheel tick goes on from the selected theme', async () => {
  const h = await long()
  await h.move('u20')
  await h.drawn()
  await h.scroll(10)
  expect((await h.drawn()).map(h.label)).not.toContain('u20')
  await h.press('down')
  expect(h.tried()).toBe('u21')
  expect(await h.drawn()).toContain(h.focused.at(-1))
})
