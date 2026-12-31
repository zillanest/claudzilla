import type { Register } from 'claude-code'
import { expect, mock, test } from 'claude-code/testing'
import type { TestBody } from 'claude-code/testing'

const CLAUDZILLA_BG = '#000000'
const INK = '\x1b]10;#bbbbbb\x07\x1b]5;0;#dddddd\x07'
const SET = '\x1b]11;' + CLAUDZILLA_BG + '\x07' + INK
const RESET = '\x1b]111\x07\x1b]110\x07\x1b]105;0\x07'
const FILE = '/cfg/themes/claudzilla.json'

// Stands in for chamberlain: calls primer from another plugin, and paints at exit on both sides of the other hooks.
const caller = { name: 'chamberlain', register: (on => {
  // In here, because a plugin's code runs apart from this file.
  const LOOK = { background: '#000000', text: '#bbbbbb', bold: '#dddddd' }
  on('command.run', { command: 'paint' }, async ($, e) => (await $.primer.paint({ ...LOOK, background: e.args }), { text: 'painted' }))
  on('command.run', { command: 'set' }, async ($, e) => ({ text: JSON.stringify(await $.primer.setTheme(e.args)) }))
  on('session.end', async ($, e, next) => {
    await $.primer.paint(LOOK)
    const out = await next(e)
    await $.primer.paint(LOOK)
    return out
  })
}) as Register }

const ran = (stdout = '', exitCode = 0) => ({ value: { exitCode, stdout, stderr: '' } }) as any

// Sends that record their codes and then fail.
let failSends = 0
function host(on: Parameters<TestBody>[1], stat: object = { isLink: false, realPath: FILE }) {
  const h = {
    theme: 'custom:claudzilla', codes: [] as string[], shown: [] as unknown[], look: [] as unknown[], writes: [] as string[], moves: [] as string[][], removed: [] as string[],
    picks: undefined as string | undefined, text: 'ran', mvFails: false, configFails: 0, cleared: false, painted: undefined as { value: unknown } | undefined, saved: [] as unknown[], lookFails: false, started: false, panesFail: false, files: {} as Record<string, string>, missing: false, stats: 0, walks: 0, ttyWait: undefined as Promise<void> | undefined, tty: '/dev/pts/7\n', clock: mock.clock(on, { now: 0 }),
  }
  const files = h.files
  Object.assign(files, {
    [FILE]: JSON.stringify({ name: 'claudzilla', base: 'dark', overrides: {} }),
    '/cfg/palettes/light.json': JSON.stringify({ shared: { background: '#ffffff', text: '#333333', bold: '#000000' } }),
  })
  on('env.get', (_, e: any) => ({ value: e.name === 'CLAUDE_CONFIG_DIR' ? '/cfg' : undefined }) as any)
  on('config.list', () => { if (h.configFails) { h.configFails--; throw new Error('boom') } return { value: [{ key: 'theme', value: h.theme }] } as any })
  on('fs.read', (_, e: any) => { if (e.path in files) return { value: files[e.path] } as any; throw new Error('ENOENT') })
  on('fs.stat', () => {
    h.stats++
    if (h.missing) throw new Error('ENOENT')
    return { value: { kind: 'file', size: 1, mtimeMs: 1, ...stat } } as any
  })
  on('state.get', (_, e: any, next) => {
    if (e.key === 'painted' && h.painted) return { value: { ...h.painted, version: 1 } } as any
    return h.cleared && e.key === 'shown' ? ({ value: { value: undefined, version: 0 } }) as any : next(e)
  })
  on('fs.write', (_, e: any) => (h.writes.push(e.path), { value: undefined }) as any)
  on('process.run', async (_, e: any) => {
    const argv = e.argv as string[]
    // Only the link the primer part makes: `core` may be absent.
    if (argv[0] === 'realpath') return argv[1]!.endsWith('/hooks/claudzilla-update.sh') ? ran('/clone/claude/hooks/claudzilla-update.sh\n') : ran('', 1)
    if (argv[0] === 'mv') return (h.moves.push(argv), ran('', h.mvFails ? 1 : 0))
    if (argv[0] === 'rm') return (h.removed.push(argv.at(-1)!), ran())
    if (argv[0] !== 'sh') return ran('', 1)
    if (argv.length > 3) {
      h.codes.push(argv[4]!)
      return failSends-- > 0 ? ({ deny: 'boom' } as any) : ran()
    }
    h.walks++
    await h.ttyWait
    return ran(h.tty)
  })
  on('state.set', (_, e: any, next) => {
    if (e.plugin === 'primer' && e.key === 'shown') (h.cleared = false, h.shown.push(e.value))
    if (e.key === 'painted') (h.painted = undefined, h.saved.push(e.value))
    if (e.key === 'look' && h.lookFails) return { deny: 'boom' } as any
    if (e.plugin === 'primer' && e.key === 'look') h.look.push(e.value)
    return next(e)
  })
  on('command.register', (_, e) => ({ value: { command: e.name } }))
  on('command.run', () => (h.theme = h.picks ?? h.theme, h.picks = undefined, { text: h.text }) as any)
  on('ui.panes', () => (h.panesFail ? { deny: 'boom' } : { value: [] }) as any)
  on('session.start', (_, e) => (h.started = true, { cwd: e.cwd }))
  on('session.end', () => ({ sessionId: 's' }) as any)
  return h
}

type Engine = Parameters<TestBody>[0]
const start = ($: Engine, isInteractive = true) => $.session.start({ cwd: '/proj', surface: isInteractive ? 'terminal' : null, isInteractive })
const run = ($: Engine, command: string, args = '') => $.command.run({ command, args, origin: { kind: 'composer' } } as any)
const end = ($: Engine, reason: string) => $.session.end({ reason } as any)
const opts = { plugins: [caller] }

test('paint: an interactive session sends the set code, a non-interactive one sends nothing', opts, async ($, on) => {
  const h = host(on)
  await start($, false)
  await run($, 'paint', CLAUDZILLA_BG)
  expect(h.codes).toEqual([])
  await start($)
  expect(h.codes).toEqual([SET])
  expect(h.shown.at(-1)).toBe('custom:claudzilla')
})

test('paint: /clear and /resume send no reset, and exit sends the reset', opts, async ($, on) => {
  const h = host(on)
  await start($)
  await end($, 'clear')
  await end($, 'resume')
  expect(h.codes).not.toContain(RESET)
  h.codes.length = 0
  await run($, 'paint', CLAUDZILLA_BG)
  expect(h.codes).toEqual([SET])
  await end($, 'prompt_input_exit')
  expect(h.codes.at(-1)).toBe(RESET)
})

test('paint: after exit, a late paint sends nothing, in either order of the two session.end hooks', opts, async ($, on) => {
  const h = host(on)
  await start($)
  await end($, 'other')
  await run($, 'paint', CLAUDZILLA_BG)
  expect(h.codes.at(-1)).toBe(RESET)
  expect(h.codes.filter(c => c === RESET)).toHaveLength(1)
})

test('paint: a paint still looking for the tty at exit is dropped', opts, async ($, on) => {
  const h = host(on)
  await start($)
  h.codes.length = 0
  let free = () => {}
  h.ttyWait = new Promise<void>(done => (free = done))
  const late = run($, 'paint', CLAUDZILLA_BG)
  const ending = end($, 'other')
  free()
  await Promise.all([late, ending])
  expect(h.codes.at(-1)).toBe(RESET)
})

test('paint: a stale paint is dropped', opts, async ($, on) => {
  const h = host(on)
  await start($)
  h.codes.length = 0
  let free = () => {}
  h.ttyWait = new Promise<void>(done => (free = done))
  const old = run($, 'paint', '#111111')
  const fresh = run($, 'paint', '#222222')
  free()
  await Promise.all([old, fresh])
  expect(h.codes).toEqual(['\x1b]11;#222222\x07' + INK])
})

test('paint: no tty sends nothing and does not throw', opts, async ($, on) => {
  const h = host(on)
  h.tty = ''
  await start($)
  await run($, 'paint', CLAUDZILLA_BG)
  await end($, 'other')
  expect(h.codes).toEqual([])
})

test('paint: a non-interactive session.end sends nothing', opts, async ($, on) => {
  const h = host(on)
  await start($, false)
  await end($, 'other')
  expect(h.codes).toEqual([])
})

test('paint: a switch command stores shown and paints the new background', opts, async ($, on) => {
  const h = host(on)
  await start($)
  h.picks = 'light'
  await run($, 'theme')
  expect(h.shown.at(-1)).toBe('light')
  expect(h.codes.at(-1)).toBe('\x1b]11;#ffffff\x07\x1b]10;#333333\x07\x1b]5;0;#000000\x07')
  h.picks = 'custom:claudzilla'
  await run($, 'theme')
  expect(h.shown.at(-1)).toBe('custom:claudzilla')
  expect(h.codes.at(-1)).toBe(SET)
  h.theme = 'light'
  await run($, 'reload-plugins')
  expect(h.shown.at(-1)).toBe('custom:claudzilla')
  expect(h.codes.at(-1)).toBe(SET)
})

test('follow: a run that picked nothing leaves another session\'s pick alone', opts, async ($, on) => {
  const h = host(on)
  await start($)
  h.theme = 'light'
  await run($, 'config')
  await h.clock.advance(1500)
  expect([h.shown.at(-1), h.codes.at(-1), h.look]).toEqual(['custom:claudzilla', SET, []])
})

test('follow: a config read that fails before the run counts no pick', opts, async ($, on) => {
  const h = host(on)
  await start($)
  h.theme = 'light'
  h.configFails = 1
  await run($, 'config')
  await h.clock.advance(1500)
  expect([h.configFails, h.shown.at(-1), h.codes.at(-1), h.look]).toEqual([0, 'custom:claudzilla', SET, []])
})

test('follow: a pick that lands only at the last wait counts', opts, async ($, on) => {
  const h = host(on)
  await start($)
  await run($, 'config')
  await h.clock.advance(300)
  h.theme = 'light'
  await h.clock.advance(1200)
  expect([h.shown.at(-1), h.look]).toEqual(['light', [1]])
})

test('follow: /theme picking the value the config already holds counts', opts, async ($, on) => {
  const h = host(on)
  await start($)
  h.theme = 'light'
  h.text = 'Theme set to light'
  await run($, 'theme')
  expect(h.shown.at(-1)).toBe('light')
})

test('setTheme finds the clone with no core part', opts, async ($, on) => {
  const h = host(on)
  expect(await run($, 'set', '{}')).toMatchObject({ text: JSON.stringify({ saved: true }) })
})

test('setTheme refuses a link and writes nothing', opts, async ($, on) => {
  const h = host(on, { isLink: true, realPath: '/elsewhere/claudzilla.json' })
  expect(await run($, 'set', '{}')).toMatchObject({ text: JSON.stringify({ refused: 'run ./install.sh' }) })
  expect([h.writes, h.moves, h.look]).toEqual([[], [], []])
})

test('setTheme refuses a file that resolves into the clone', opts, async ($, on) => {
  const h = host(on, { isLink: false, realPath: '/clone/claude/themes/claudzilla.json' })
  expect(await run($, 'set', '{}')).toMatchObject({ text: JSON.stringify({ refused: 'run ./install.sh' }) })
  expect([h.writes, h.moves, h.look]).toEqual([[], [], []])
})

test('setTheme writes through a folder linked to another profile', opts, async ($, on) => {
  const h = host(on, { isLink: false, realPath: '/other/themes/claudzilla.json' })
  expect(await run($, 'set', '{}')).toMatchObject({ text: JSON.stringify({ saved: true }) })
  expect(h.moves).toEqual([['mv', '-f', h.writes[0]!, FILE]])
  expect(h.writes[0]!.startsWith('/cfg/themes/')).toBe(true)
  expect(h.look).toEqual([1])
})

test('setTheme removes its temp file when the move fails', opts, async ($, on) => {
  const h = host(on)
  h.mvFails = true
  expect(await run($, 'set', '{}')).toMatchObject({ text: JSON.stringify({ refused: `Could not write ${FILE}.` }) })
  expect(h.removed).toEqual([h.writes[0]])
  expect(h.look).toEqual([])
})

test('shown: a reload keeps the stored value, not the config', opts, async ($, on) => {
  const h = host(on)
  await start($)
  h.theme = 'light'
  h.shown.length = 0
  await start($)
  expect(h.shown.filter(v => v !== 'custom:claudzilla')).toEqual([])
  // The kept value is the one a later /clear gets back.
  h.cleared = true
  await h.clock.advance(1000)
  expect(h.shown.at(-1)).toBe('custom:claudzilla')
})

test('follow: a tick restores shown after /clear', opts, async ($, on) => {
  const h = host(on)
  await start($)
  h.picks = 'light'
  await run($, 'theme')
  await h.clock.advance(2000)
  h.theme = 'dark'
  h.shown.length = 0
  h.cleared = true
  await h.clock.advance(1000)
  expect(h.shown).toEqual(['light'])
})

test('follow: a file change bumps look and paints, only while shown is custom:claudzilla', opts, async ($, on) => {
  const stat = { isLink: false, realPath: FILE, mtimeMs: 1 }
  const h = host(on, stat)
  await start($)
  h.codes.length = 0
  await h.clock.advance(2000)
  expect([h.look, h.codes]).toEqual([[], []])
  stat.mtimeMs = 2
  await h.clock.advance(1000)
  expect([h.look, h.codes]).toEqual([[1], [SET]])
  h.picks = 'light'
  await run($, 'theme')
  await h.clock.advance(2000)
  h.codes.length = 0
  stat.mtimeMs = 3
  await h.clock.advance(1000)
  expect([h.look, h.codes]).toEqual([[1, 2], []])
})

test('follow: a file change whose refresh fails still raises look once', opts, async ($, on) => {
  const stat = { isLink: false, realPath: FILE, mtimeMs: 1 }
  const h = host(on, stat)
  await start($)
  await h.clock.advance(1000)
  // A new pane colour makes the refresh ask for the open panes.
  h.files['/cfg/claudzilla.json'] = JSON.stringify({ palette: { shared: { pane: '#111111' } } })
  h.panesFail = true
  stat.mtimeMs = 2
  await h.clock.advance(3000)
  expect(h.look).toEqual([1])
})

test('follow: a second session.start cancels the first timer', opts, async ($, on) => {
  const h = host(on)
  await start($)
  await h.clock.advance(500)
  await start($)
  h.stats = 0
  await h.clock.advance(1000)
  expect(h.stats).toBe(1)
})

test('follow: a missing file is not an error', opts, async ($, on) => {
  const h = host(on)
  h.missing = true
  await start($)
  h.codes.length = 0
  await h.clock.advance(3000)
  expect([h.look, h.codes]).toEqual([[], []])
})

test('follow: a real exit stops the check, /clear does not', opts, async ($, on) => {
  const h = host(on)
  await start($)
  await end($, 'clear')
  h.stats = 0
  await h.clock.advance(1000)
  expect(h.stats).toBe(1)
  await end($, 'other')
  await h.clock.advance(3000)
  expect(h.stats).toBe(1)
})

test('paint: the tty is looked up once', opts, async ($, on) => {
  const h = host(on)
  await start($)
  await run($, 'paint', CLAUDZILLA_BG)
  await end($, 'other')
  expect(h.walks).toBe(1)
})

test('setTheme still answers saved when look cannot be written', opts, async ($, on) => {
  const h = host(on)
  h.lookFails = true
  expect(await run($, 'set', '{}')).toMatchObject({ text: JSON.stringify({ saved: true }) })
})

test('follow: a new pick in /theme raises look once, an unchanged one never', opts, async ($, on) => {
  const h = host(on)
  await start($)
  await run($, 'theme')
  await h.clock.advance(2000)
  expect(h.look).toEqual([])
  // Lands after the command returns, as on a slow computer.
  await run($, 'theme')
  h.theme = 'light'
  await h.clock.advance(2000)
  expect(h.look).toEqual([1])
})

test('paint: a session that set no colour sends no reset, at start or exit', opts, async ($, on) => {
  const h = host(on)
  h.theme = 'dark-ansi'
  await start($)
  await end($, 'other')
  expect(h.codes).toEqual([])
})

test('paint: only the colours this session set are reset', opts, async ($, on) => {
  const h = host(on)
  h.theme = 'auto'
  h.files['/cfg/claudzilla.json'] = JSON.stringify({ palette: { shared: { background: '#101010', text: 'transparent' } } })
  await start($)
  await end($, 'other')
  expect(h.codes).toEqual(['\x1b]11;#101010\x07', '\x1b]111\x07'])
})

test('paint: a send that writes and then fails is still reset at exit', opts, async ($, on) => {
  const h = host(on)
  failSends = 1
  await start($)
  await end($, 'other')
  expect(h.codes).toEqual([SET, RESET])
})

test('paint: a switch to a transparent theme resets once', opts, async ($, on) => {
  const h = host(on)
  await start($)
  h.picks = 'dark-ansi'
  await run($, 'theme')
  await end($, 'other')
  expect(h.codes).toEqual([SET, RESET])
})

test('paint: a reload still resets what was set before it', opts, async ($, on) => {
  const h = host(on)
  h.theme = 'auto'
  // As after /reload-plugins: the module is new, the state is not.
  h.painted = { value: ['11'] }
  await start($)
  expect(h.codes).toEqual(['\x1b]111\x07'])
})

test('paint: a tick restores the record after /clear', opts, async ($, on) => {
  const h = host(on)
  await start($)
  h.saved.length = 0
  h.painted = { value: undefined }
  await h.clock.advance(1000)
  expect(h.saved).toEqual([['11', '10', '5;0']])
})

test('paint: at start the other plugins do not wait for the terminal lookup', opts, async ($, on) => {
  const h = host(on)
  let free = () => {}
  h.ttyWait = new Promise<void>(done => (free = done))
  const starting = start($)
  for (let i = 0; i < 200 && !h.started; i++) await new Promise(done => (globalThis as any).setTimeout(done, 10))
  const early = h.started
  free()
  await starting
  expect([early, h.codes]).toEqual([true, [SET]])
})
