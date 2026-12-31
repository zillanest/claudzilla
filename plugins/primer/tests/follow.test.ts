import type { Register } from 'claude-code'
import { expect, mock, test } from 'claude-code/testing'
import type { TestBody } from 'claude-code/testing'
import { themeText } from '../hooks/palette'

const COPY = '/cfg/themes/claudzilla.json'
const SUNSET = '/cfg/themes/sunset.json'

const caller = { name: 'chamberlain', register: (on => {
  on('command.run', { command: 'set' }, async ($, e) => ({ text: JSON.stringify(await $.primer.setTheme(e.args)) }))
}) as Register }
const opts = { plugins: [caller] }

const theme = (label: string, extra: object = {}) => ({ base: 'dark', overrides: {}, palette: { shared: { label } }, ...extra })
const OLD = theme('#112233')
const NEW = theme('#445566')
const copyOf = (t: ReturnType<typeof theme>, name = 'sunset') => themeText(name, t)
const fileText = (t: object) => JSON.stringify(t)

const ran = (stdout = '', exitCode = 0) => ({ value: { exitCode, stdout, stderr: '' } }) as any

function host(on: Parameters<TestBody>[1], copy = copyOf(OLD), file: string | undefined = fileText(OLD)) {
  let now = 1
  const h = {
    theme: 'custom:claudzilla', isLink: false, files: {} as Record<string, { text: string; mtimeMs: number }>,
    reads: [] as string[], writes: [] as string[], moves: [] as string[][], toasts: [] as string[], codes: [] as string[], look: [] as unknown[],
    onStat: undefined as ((path: string) => void) | undefined, onRealpath: undefined as (() => void) | undefined, mvWait: undefined as Promise<void> | undefined, onMv: undefined as (() => void) | undefined,
    clock: mock.clock(on, { now: 0 }),
    put: (path: string, text: string) => { h.files[path] = { text, mtimeMs: ++now } },
    text: (path: string) => h.files[path]?.text,
    temps: () => Object.keys(h.files).filter(p => p.includes('.claudzilla.json.')),
  }
  h.put(COPY, copy)
  if (file !== undefined) h.put(SUNSET, file)
  on('env.get', (_, e: any) => ({ value: e.name === 'CLAUDE_CONFIG_DIR' ? '/cfg' : e.name === 'CLAUDZILLA_PROBE' ? '1' : undefined }) as any)
  on('config.list', () => ({ value: [{ key: 'theme', value: h.theme }] }) as any)
  on('fs.read', (_, e: any) => { h.reads.push(e.path); const f = h.files[e.path]; if (f) return { value: f.text } as any; throw new Error('ENOENT') })
  on('fs.stat', (_, e: any) => {
    h.onStat?.(e.path)
    const f = h.files[e.path]
    if (!f) throw new Error('ENOENT')
    return { value: { kind: 'file', size: f.text.length, mtimeMs: f.mtimeMs, isLink: h.isLink, realPath: e.path } } as any
  })
  on('fs.write', (_, e: any) => (h.writes.push(e.path), h.put(e.path, e.text ?? e.content), { value: undefined }) as any)
  on('process.run', async (_, e: any) => {
    const argv = e.argv as string[]
    if (argv[0] === 'realpath') return (h.onRealpath?.(), ran('/clone/claude/hooks/claudzilla-update.sh\n'))
    if (argv[0] === 'mv') {
      h.onMv?.()
      const wait = h.mvWait
      h.mvWait = undefined
      await wait
      h.moves.push(argv)
      h.files[argv[3]!] = h.files[argv[2]!]!
      delete h.files[argv[2]!]
      return ran()
    }
    if (argv[0] === 'rm') return (delete h.files[argv.at(-1)!], ran())
    if (argv[0] !== 'sh') return ran('', 1)
    if (argv.length > 3) return (h.codes.push(argv[4]!), ran())
    return ran('/dev/pts/7\n')
  })
  on('command.run', () => ({ text: 'Theme set to dark' }) as any)
  on('ui.toast', (_, e: any) => (h.toasts.push(e.text), { value: undefined }) as any)
  on('state.set', (_, e: any, next) => {
    if (e.plugin === 'primer' && e.key === 'look') h.look.push(e.value)
    return next(e)
  })
  on('command.register', (_, e) => ({ value: { command: e.name } }))
  on('ui.panes', () => ({ value: [] }) as any)
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  return h
}

type Engine = Parameters<TestBody>[0]
const start = ($: Engine, isInteractive = true) => $.session.start({ cwd: '/proj', surface: isInteractive ? 'terminal' : null, isInteractive })
const set = ($: Engine, args: string) => $.command.run({ command: 'set', args, origin: { kind: 'composer' } } as any)
type Host = ReturnType<typeof host>
const tick = (h: Host, n = 1) => h.clock.advance(1000 * n)
// Proves the follower is alive, so a case that expects no write cannot pass without one.
const alive = async ($: Engine, h: Host) => {
  await start($)
  h.put(SUNSET, fileText(NEW))
  await tick(h)
  expect([h.moves.length, h.text(COPY)]).toEqual([1, copyOf(NEW)])
}

test('follow file: a palette change is written once', opts, async ($, on) => {
  const h = host(on, JSON.stringify({ name: 'claudzilla · sunset', base: 'dark', overrides: {}, palette: { shared: { label: '#112233' } } }), fileText(NEW))
  await start($)
  await tick(h)
  expect([h.text(COPY), h.moves.length]).toEqual([copyOf(NEW), 1])
})

test('follow file: an overrides change is written', opts, async ($, on) => {
  const next = theme('#112233', { overrides: { claude: '#f0a070' } })
  const h = host(on, copyOf(OLD), fileText(next))
  await start($)
  await tick(h)
  expect([h.text(COPY), h.moves.length]).toEqual([copyOf(next), 1])
})

test('follow file: a base change is written', opts, async ($, on) => {
  const next = theme('#112233', { base: 'light' })
  const h = host(on, copyOf(OLD), fileText(next))
  await start($)
  await tick(h)
  expect([h.text(COPY), h.moves.length]).toEqual([copyOf(next), 1])
})

test('follow file: a broken file writes nothing until it is good again', opts, async ($, on) => {
  const h = host(on)
  await alive($, h)
  h.put(SUNSET, '{ nope')
  await tick(h, 3)
  expect([h.moves.length, h.toasts, h.text(COPY)]).toEqual([1, [], copyOf(NEW)])
  h.put(SUNSET, fileText(OLD))
  await tick(h)
  expect([h.moves.length, h.text(COPY)]).toEqual([2, copyOf(OLD)])
})

test('follow file: a deleted file writes nothing', opts, async ($, on) => {
  const h = host(on)
  await alive($, h)
  delete h.files[SUNSET]
  await tick(h, 3)
  expect([h.moves.length, h.toasts]).toEqual([1, []])
})

test('follow file: equal copy and file write nothing', opts, async ($, on) => {
  const h = host(on)
  await alive($, h)
  await tick(h, 5)
  expect(h.moves.length).toBe(1)
})

test('follow file: a wrong key is copied as it is and toasted once', opts, async ($, on) => {
  const h = host(on)
  await start($)
  const bad = theme('#112233', { palette: { shared: { label: '#112233', lit: 'gold' } } })
  h.put(SUNSET, fileText(bad))
  await tick(h, 4)
  expect([h.moves.length, h.text(COPY), h.toasts]).toEqual([1, copyOf(bad), ['sunset.json: ignored shared.lit']])
})

test('follow file: a wrong key both hold already is left to margin', opts, async ($, on) => {
  const bad = theme('#112233', { palette: { shared: { lit: 'gold' } } })
  const h = host(on, copyOf(bad), fileText(bad))
  await start($)
  await tick(h, 2)
  expect([h.moves.length, h.toasts]).toEqual([0, []])
  h.put(SUNSET, fileText(NEW))
  await tick(h)
  expect(h.moves.length).toBe(1)
})

test('follow file: a wrong key added while no session was open is toasted', opts, async ($, on) => {
  const bad = theme('#112233', { palette: { shared: { lit: 'gold' } } })
  const h = host(on, copyOf(OLD), fileText(bad))
  await start($)
  await tick(h)
  expect([h.moves.length, h.toasts]).toEqual([1, ['sunset.json: ignored shared.lit']])
})

test('follow file: a hand edit of the copy is put back', opts, async ($, on) => {
  const h = host(on)
  await start($)
  await tick(h)
  h.put(COPY, copyOf(NEW))
  await tick(h, 3)
  expect([h.moves.length, h.text(COPY)]).toEqual([1, copyOf(OLD)])
})

for (const label of ['Dark', 'claudzilla', 'claudzilla · claudzilla (yours)']) {
  test(`follow file: a copy named ${label} is left alone`, opts, async ($, on) => {
    const h = host(on)
    for (const stem of ['Dark', 'claudzilla (yours)']) h.put(`/cfg/themes/${stem}.json`, fileText(NEW))
    await alive($, h)
    const text = JSON.stringify({ name: label === 'Dark' ? 'claudzilla · Dark' : label === 'claudzilla' ? label : 'claudzilla · claudzilla (yours)', base: 'dark', overrides: {} })
    h.put(COPY, text)
    h.reads.length = 0
    await tick(h, 3)
    const themes = h.reads.filter(p => p.startsWith('/cfg/themes/') && p !== COPY)
    // `claudzilla (yours)` is the label of claudzilla.json's namesake, which has no file of its own.
    expect([h.moves.length, h.text(COPY), themes]).toEqual([1, text, []])
  })
}

test('follow file: a non-interactive session writes nothing', opts, async ($, on) => {
  const h = host(on, copyOf(OLD), fileText(NEW))
  await start($, false)
  await tick(h, 3)
  expect(h.moves.length).toBe(0)
})

test('follow file: a session that shows another theme writes nothing', opts, async ($, on) => {
  const h = host(on)
  await alive($, h)
  h.theme = 'dark'
  await $.command.run({ command: 'theme', args: '', origin: { kind: 'composer' } } as any)
  h.put(SUNSET, fileText(OLD))
  await tick(h, 3)
  expect(h.moves.length).toBe(1)
})

test('follow file: every write goes to the copy', opts, async ($, on) => {
  const h = host(on)
  await alive($, h)
  expect(h.moves.map(m => m[3])).toEqual([COPY])
  expect(h.writes.every(p => p.startsWith('/cfg/themes/.claudzilla.json.'))).toBe(true)
  expect(h.text(SUNSET)).toBe(fileText(NEW))
})

test('follow file: a copy another session already wrote is left alone', opts, async ($, on) => {
  const h = host(on)
  await alive($, h)
  h.put(SUNSET, fileText(OLD))
  h.put(COPY, copyOf(OLD))
  await tick(h, 2)
  expect(h.moves.length).toBe(1)
})

const PICK = themeText('Dark', theme('#000001'))

test('follow file: a pick that lands during the theme stat stays', opts, async ($, on) => {
  const h = host(on)
  await alive($, h)
  h.put(SUNSET, fileText(OLD))
  h.onStat = path => { if (path === SUNSET) (h.onStat = undefined, h.put(COPY, PICK)) }
  await tick(h, 3)
  expect([h.moves.length, h.text(COPY)]).toEqual([1, PICK])
})

test('follow file: a pick that lands during realpath stays, with no temp file', opts, async ($, on) => {
  const h = host(on)
  await alive($, h)
  h.put(SUNSET, fileText(OLD))
  let landed = false
  h.onRealpath = () => { h.onRealpath = undefined; landed = true; h.put(COPY, PICK) }
  await tick(h, 3)
  expect([landed, h.moves.length, h.text(COPY), h.temps()]).toEqual([true, 1, PICK, []])
})

test('follow file: this session\'s setTheme during a follower write ends on top', opts, async ($, on) => {
  const h = host(on)
  await start($)
  await tick(h)
  let free = () => {}
  h.mvWait = new Promise<void>(done => (free = done))
  const held = new Promise<void>(done => (h.onMv = () => (h.onMv = undefined, done())))
  h.put(SUNSET, fileText(NEW))
  const ticking = tick(h)
  await held
  const picked = set($, PICK)
  // Long enough for an unqueued write to finish first.
  await new Promise(done => setTimeout(done, 50))
  free()
  await Promise.all([ticking, picked])
  expect([h.moves.length, h.text(COPY)]).toEqual([2, PICK])
})

test('follow file: a refused write is toasted once and tried again on a new copy', opts, async ($, on) => {
  const h = host(on, copyOf(OLD), fileText(NEW))
  h.isLink = true
  await start($)
  await tick(h)
  expect(h.toasts).toEqual(['run ./install.sh'])
  await tick(h, 3)
  expect([h.writes, h.moves, h.toasts.length]).toEqual([[], [], 1])
  h.put(COPY, copyOf(OLD))
  await tick(h, 3)
  expect(h.toasts).toEqual(['run ./install.sh', 'run ./install.sh'])
})

test('follow file: the same size with a later time is read', opts, async ($, on) => {
  const h = host(on)
  await start($)
  await tick(h)
  expect(fileText(NEW).length).toBe(fileText(OLD).length)
  h.put(SUNSET, fileText(NEW))
  await tick(h)
  expect([h.moves.length, h.text(COPY)]).toEqual([1, copyOf(NEW)])
})

test('follow file: an old copy with no palette is written at start, then look and paint', opts, async ($, on) => {
  const next = theme('#112233', { palette: { shared: { background: '#101010' } } })
  const h = host(on, JSON.stringify({ name: 'claudzilla · sunset.json', base: 'dark', overrides: {} }), fileText(next))
  await start($)
  h.codes.length = 0
  await h.clock.advance(500)
  expect(h.moves.length).toBe(1)
  await h.clock.advance(1500)
  expect([h.moves.length, h.look, h.codes]).toEqual([1, [1], ['\x1b]11;#101010\x07\x1b]10;#bbbbbb\x07\x1b]5;0;#dddddd\x07']])
})

test('follow file: unchanged files are not read', opts, async ($, on) => {
  const h = host(on)
  await alive($, h)
  await tick(h, 2)
  h.reads.length = 0
  await tick(h, 5)
  expect(h.reads.filter(p => p === COPY || p === SUNSET)).toEqual([])
})

test('follow file: a palette of the wrong type is copied, with a toast', opts, async ($, on) => {
  const h = host(on, copyOf(OLD), fileText({ ...OLD, palette: 'x' }))
  await start($)
  await tick(h)
  expect([h.moves.length, h.toasts]).toEqual([1, ['sunset.json: ignored palette']])
})
