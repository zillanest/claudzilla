import { expect, mock, test } from 'claude-code/testing'

import type { On, Register } from 'claude-code'

import { LIVE_PROPS, SUBSCRIPTION_USAGE } from './fixtures'

const NOW = Date.parse('2026-12-26T14:00:00.000Z')
const SILENT = '/cfg/claudzilla-silent-line'
const OLD = 'perl "${CLAUDE_CONFIG_DIR:-$HOME/.claude}/hud/hud.pl"'
const ran = (exitCode: number, stdout = '') => ({ value: { exitCode, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } })
const start = { cwd: '/home/u/proj', surface: 'terminal' as const, isInteractive: true }
const plain = (s: string) => s.replace(/\x1b\[[0-9;]*m/g, '')

function world(on: On, opts: { command?: string; usage?: unknown; fail?: string[]; env?: Record<string, string> } = {}) {
  const files: Record<string, string> = {
    '/cfg/.claude.json': JSON.stringify({ oauthAccount: { emailAddress: 'user@example.test', accountUuid: 'u-1' } }),
  }
  const w = {
    files,
    clock: mock.clock(on, { now: NOW }),
    runs: [] as (readonly string[])[],
    fsCalls: 0,
    sid: 'abcdef12-0000',
    model: 'claude-opus-5-6',
    usage: (opts.usage ?? SUBSCRIPTION_USAGE) as any,
    drawn: '',
    transcriptStats: 0,
    onGit: (() => {}) as () => unknown,
    mounts: 0,
  }
  on('env.get', (_, e: any) => ({ value: ({ CLAUDE_CONFIG_DIR: '/cfg', HOME: '/home/u', TMPDIR: '/t', ...opts.env } as Record<string, string>)[e.name] }) as any)
  on('session.id', () => ({ value: w.sid }))
  on('session.cwd', () => ({ value: '/home/u/proj' }) as any)
  on('session.model', () => ({ value: w.model }) as any)
  on('session.usage', (_, e) => {
    if (w.usage === 'fail') throw new Error('boom')
    const usage = w.usage as any
    if (!usage.context.breakdown || (e as any).breakdown) return { value: usage } as any
    const { breakdown: _asked, ...context } = usage.context
    return { value: { ...usage, context } } as any
  })
  on('session.info', () => ({ value: { transcriptPath: '/tr' } }) as any)
  on('fs.read', (_, e: any) => { w.fsCalls++; return (e.path in files ? { value: files[e.path] } : { deny: 'failed: ENOENT' }) as any })
  on('fs.stat', (_, e: any) => { w.fsCalls++; if (e.path === '/tr') w.transcriptStats++; return (e.path in files ? { value: { size: files[e.path]!.length, mtimeMs: NOW } } : { deny: 'failed: ENOENT' }) as any })
  on('fs.exists', (_, e: any) => ({ value: e.path in files }) as any)
  on('fs.list', () => ({ value: [] }) as any)
  on('fs.write', (_, e: any) => { files[e.path] = e.text ?? e.content; return { value: undefined } as any })
  on('settings.read', () => {
    if (opts.fail?.includes('settings')) throw new Error('boom')
    return { value: opts.command === undefined ? {} : { statusLine: { type: 'command', command: opts.command } } } as any
  })
  on('process.run', async (_, e: any) => {
    w.runs.push(e.argv)
    if (e.argv[0] === 'git') {
      if (opts.fail?.includes('git')) throw new Error('boom')
      await w.onGit()
      return ran(0, '# branch.head main\n') as any
    }
    if (e.argv[2]?.includes('claudzilla-rules-')) return ran(0, '/state') as any
    if (e.argv[2]?.includes('mv -f')) files[e.argv[4]] = e.init.stdin
    return ran(0) as any
  })
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('command.run', () => ({ text: '' }) as any)
  on('turn.complete', () => ({ text: '' }) as any)
  on('tool.call', () => ({ result: '' }) as any)
  on('turn.step', async function* (_: any, e: any) {
    if (e.messageCount === 2) yield { kind: 'thinking', index: 0, text: 't' }
    return { turnId: e.turnId, index: e.index, answer: '', toolUses: [] }
  } as any)
  // a Text child refuses escape codes, so the text the engine would get is kept here
  on('ui.render', { component: 'StatusLine' }, (_, e) => {
    w.drawn = e.props.text ?? ''
    return { type: 'Text' as const, children: [''] }
  })
  return w
}

// unmounted at once: a live mount with text would keep redrawing and counting as printed
const raw = async ($: any, w: ReturnType<typeof world>, text: string | null = null, props: object = {}) => {
  const ui = await $.ui.mount({ plugin: 'colophon', surface: 'terminal', component: 'StatusLine', requestId: `status${++w.mounts}`, props: { ...LIVE_PROPS, text, ...props } })
  const out = w.drawn
  await ui.unmount()
  return out
}
const draw = async ($: any, w: ReturnType<typeof world>, text: string | null = null, props: object = {}) => plain(await raw($, w, text, props))
const begin = async ($: any, w: ReturnType<typeof world>, e = start) => {
  await $.session.start(e)
  await w.clock.settle()
}
const gits = (w: ReturnType<typeof world>) => w.runs.filter(a => a[0] === 'git').length
const run = async ($: any, w: ReturnType<typeof world>, command: string, args = '') => {
  await $.command.run({ command, args, origin: { kind: 'user' } })
  await w.clock.settle()
}
const step = async ($: any, w: ReturnType<typeof world>, e: object) => {
  const stream = $.turn.step({ turnId: 't', index: 0, model: 'm', messageCount: 1, ...e })
  for await (const _ of stream);
  await w.clock.settle()
}

test('a switch whose value lands late recolours the model name with no tick', async ($, on) => {
  const w = world(on)
  w.files['/cfg/palettes/light.json'] = JSON.stringify({ hud: { model: '#b5532f' } })
  let theme = 'auto'
  on('config.list', () => ({ value: [{ key: 'theme', value: theme }] }) as any)
  await begin($, w)
  const model = async (rgb: string) => (await raw($, w)).includes(`\x1b[38;2;${rgb}mOpus 5.6`)
  expect(await model('127;182;217')).toBe(true)
  await run($, w, 'theme')
  await w.clock.advance(140)
  theme = 'light'
  await w.clock.advance(160)
  await w.clock.settle()
  expect(await model('181;83;47')).toBe(true)
})
test("the hook gives the command's own result when every read fails", async ($, on) => {
  const w = world(on)
  await begin($, w)
  for (const path of Object.keys(w.files)) delete w.files[path]
  expect(await $.command.run({ command: 'theme', args: '', origin: { kind: 'user' } } as any)).toMatchObject({ text: '' })
  await w.clock.advance(1500)
})

test('the first draw has nothing; after the gather it draws the line', async ($, on) => {
  const w = world(on)
  expect(await draw($, w)).toBe('')
  await begin($, w)
  const text = await draw($, w)
  expect(text).toContain('~/proj')
  expect(text).toContain('main')
  expect(text).toContain('Opus 5.6')
  expect(text).toContain('20%')
  expect(text).toContain('u…r@example.test')
  expect(w.files['/state/hud-abcdef12-0000']).toContain('model\tOpus 5.6\n')
  expect(Object.keys(w.files).some(f => /hud-acct-[0-9a-f]{8}$/.test(f))).toBe(true)
  expect(w.files['/cfg/claudzilla-trace/abcdef12-0000.hud.jsonl']).toContain('hud.change')
  // a subscription keeps no ledger, the account uuid is never stored, and git takes no index lock
  expect(w.files['/cfg/claudzilla-spend.tsv']).toBeUndefined()
  expect(JSON.stringify(Object.entries(w.files).filter(([f]) => f !== '/cfg/.claude.json'))).not.toContain('u-1')
  expect(w.runs.find(a => a[0] === 'git')).toContain('--no-optional-locks')
})

test('the first draw starts a gather, with no wait for the session start', async ($, on) => {
  const w = world(on)
  expect(await draw($, w)).toBe('')
  await w.clock.settle()
  expect(gits(w)).toBe(1)
  expect(await draw($, w)).toContain('~/proj')
})

test('a -p run writes no state file and runs no git', async ($, on) => {
  const w = world(on)
  await begin($, w, { ...start, surface: null as any, isInteractive: false })
  await run($, w, 'x')
  await $.turn.complete({ turnId: 't', reason: 'answer' } as any)
  await w.clock.advance(60_000)
  expect(w.runs).toEqual([])
  expect(Object.keys(w.files)).toEqual(['/cfg/.claude.json'])
})

test("a user's own text passes through unchanged and counts as printed", async ($, on) => {
  const w = world(on, { command: 'mine' })
  await begin($, w)
  const mine = '\x1b[31mmine\x1b[0m\tx'
  expect(await raw($, w, mine)).toBe(mine)
  await w.clock.advance(3000)
  expect(await draw($, w)).toBe('')
})

test('own command with no output: blank until the wait is over', async ($, on) => {
  const w = world(on, { command: 'mine' })
  await begin($, w)
  expect(await draw($, w)).toBe('')
  await w.clock.advance(2000)
  expect(await draw($, w)).toContain('Opus 5.6')
})

test('a command silent through the wait is remembered', async ($, on) => {
  const w = world(on, { command: 'mine' })
  await begin($, w)
  expect(w.files[SILENT]).toBeUndefined()
  await w.clock.advance(2000)
  await w.clock.settle()
  expect(w.files[SILENT]).toBe('mine')
})

test('a command that stayed silent last time draws with no wait', async ($, on) => {
  const w = world(on, { command: 'mine' })
  w.files[SILENT] = 'mine'
  await begin($, w)
  expect(await draw($, w)).toContain('Opus 5.6')
})

test('another command than the remembered one still waits', async ($, on) => {
  const w = world(on, { command: 'mine' })
  w.files[SILENT] = 'other'
  await begin($, w)
  expect(await draw($, w)).toBe('')
})

test('a remembered command that prints shows its line and is forgotten', async ($, on) => {
  const w = world(on, { command: 'mine' })
  w.files[SILENT] = 'mine'
  await begin($, w)
  expect(await draw($, w, 'my line')).toBe('my line')
  await w.clock.advance(2000)
  await w.clock.settle()
  expect(w.files[SILENT]).toBe('')
  expect(await draw($, w)).toBe('')
})

test('a slow command is forgotten as soon as it prints', async ($, on) => {
  const w = world(on, { command: 'mine' })
  await begin($, w)
  await w.clock.advance(2000)
  await w.clock.settle()
  expect(w.files[SILENT]).toBe('mine')
  await draw($, w, 'my line')
  await w.clock.settle()
  expect(w.files[SILENT]).toBe('')
})

test('a command that printed is not remembered, also after /clear', async ($, on) => {
  const w = world(on, { command: 'mine' })
  await begin($, w)
  await draw($, w, 'my line')
  await w.clock.advance(2000)
  w.sid = '99999999-0000'
  await run($, w, 'clear')
  expect(w.files[SILENT]).toBeUndefined()
})

test('the draw makes no process or fs call and no state write of its own', async ($, on) => {
  const w = world(on)
  let writes = 0
  on('state.set', (_, e, next) => (writes++, next(e)))
  await begin($, w)
  const before = [w.runs.length, w.fsCalls, writes]
  await draw($, w)
  await draw($, w, 'mine')
  expect([w.runs.length, w.fsCalls, writes]).toEqual(before)
  await w.clock.settle()
  expect(writes).toBe(before[2]! + 1)
})

test('a command that printed before the first gather keeps its blank output', async ($, on) => {
  const w = world(on, { command: 'mine' })
  await draw($, w, 'mine')
  await w.clock.settle()
  await begin($, w)
  await w.clock.advance(3000)
  expect(await draw($, w)).toBe('')
})

test('a failed settings read counts as an own command', async ($, on) => {
  const w = world(on, { fail: ['settings'] })
  await begin($, w)
  expect(await draw($, w)).toBe('')
  await w.clock.advance(2000)
  expect(await draw($, w)).toContain('Opus 5.6')
  await draw($, w, 'mine')
  await w.clock.settle()
  expect(await draw($, w)).toBe('')
})

test('a step with no effort drops the old level', async ($, on) => {
  const w = world(on)
  await begin($, w)
  await step($, w, { effort: 'high' })
  expect(await draw($, w)).toContain('high')
  await step($, w, {})
  expect(await draw($, w)).not.toContain('high')
})

test('a Welcome with no level drops the old one, and the same level counts again', async ($, on) => {
  const w = world(on)
  on('ui.render', { component: 'Welcome' }, () => ({ type: 'Text' as const, children: [''] }))
  await begin($, w)
  let n = 0
  const welcome = async (model: string) => {
    const ui = await $.ui.mount({ plugin: 'colophon', surface: 'terminal', component: 'Welcome', requestId: `w${++n}`, props: { version: '2', model, plan: '', cwd: '', agent: null, isLive: true } })
    await w.clock.settle()
    await ui.unmount()
  }
  await welcome('Opus 5.6 with xhigh effort')
  expect(await draw($, w)).toContain('xhigh')
  await welcome('Claude Haiku 4.5')
  expect(await draw($, w)).not.toContain('xhigh')
  await welcome('Opus 5.6 with xhigh effort')
  expect(await draw($, w)).toContain('xhigh')
})

test('a redrawn Welcome that names no level keeps the level of the turn', async ($, on) => {
  const w = world(on)
  on('ui.render', { component: 'Welcome' }, () => ({ type: 'Text' as const, children: [''] }))
  await begin($, w)
  let n = 0
  const welcome = async (model: string) => {
    const ui = await $.ui.mount({ plugin: 'colophon', surface: 'terminal', component: 'Welcome', requestId: `r${++n}`, props: { version: '2', model, plan: '', cwd: '', agent: null, isLive: true } })
    await w.clock.settle()
    await ui.unmount()
  }
  await welcome('Sonnet 5.6')
  await step($, w, { effort: 'medium' })
  await welcome('Sonnet 5.6')
  expect(await draw($, w)).toContain('medium')
  await welcome('Haiku 4.5')
  expect(await draw($, w)).not.toContain('medium')
})

test('two session starts leave one 30 second timer', async ($, on) => {
  const w = world(on)
  await begin($, w)
  await begin($, w)
  const before = gits(w)
  await w.clock.advance(30_000)
  expect(gits(w)).toBe(before + 1)
})

test('any command gathers; /effort high sets the effort, the picker does not', async ($, on) => {
  const w = world(on)
  await begin($, w)
  const before = gits(w)
  w.model = 'claude-sonnet-5-6'
  await run($, w, 'model')
  expect(gits(w)).toBe(before + 1)
  expect(await draw($, w)).toContain('Sonnet 5.6')
  await run($, w, 'effort', 'high')
  expect(await draw($, w)).toContain('Sonnet 5.6  high')
  await run($, w, 'effort')
  expect(await draw($, w)).toContain('Sonnet 5.6  high')
})

test('turn.complete and session.measure gather; gathers never overlap', async ($, on) => {
  const w = world(on)
  on('session.measure', () => ({ changed: [] }) as any)
  await begin($, w)
  const before = gits(w)
  await $.turn.complete({ turnId: 't', reason: 'answer' } as any)
  await w.clock.settle()
  expect(gits(w)).toBe(before + 1)
  await Promise.all([1, 2, 3, 4].map(() => $.session.measure({} as any)))
  await w.clock.settle()
  expect(gits(w)).toBe(before + 3)
})

test('a Skill call sets the skill; a subagent step changes nothing', async ($, on) => {
  const w = world(on)
  await begin($, w)
  await $.tool.call({ tool: 'Skill', tool_use_id: '1', skill: 'blueprint' } as any)
  await $.tool.call({ tool: 'Skill', tool_use_id: '2', skill: 'other', agentId: 'a1' } as any)
  await step($, w, { effort: 'low', messageCount: 2, agentId: 'a1' })
  const text = await draw($, w)
  expect(text).toContain('blueprint')
  expect(text).not.toContain('other')
  expect(text).not.toContain('low')
  expect(text).not.toContain('thinking')
})

test('turn.step sets effort and shows thinking for 30 seconds', async ($, on) => {
  const w = world(on)
  await begin($, w)
  await step($, w, { effort: 'low', messageCount: 2 })
  expect(await draw($, w)).toContain('low')
  expect(await draw($, w)).toContain('thinking')
  // a command gathers, which redraws at the new time
  await w.clock.advance(29_000)
  await run($, w, 'x')
  expect(await draw($, w)).toContain('thinking')
  await w.clock.advance(1001)
  await run($, w, 'x')
  expect(await draw($, w)).not.toContain('thinking')
})

test('the Welcome model text sets the effort', async ($, on) => {
  const w = world(on)
  on('ui.render', { component: 'Welcome' }, () => ({ type: 'Text' as const, children: [''] }))
  await begin($, w)
  await $.ui.mount({ plugin: 'colophon', surface: 'terminal', component: 'Welcome', requestId: 'w', props: { version: '2', model: 'Opus 5.6 with xhigh effort', plan: '', cwd: '', agent: null, isLive: true } })
  await w.clock.settle()
  expect(await draw($, w)).toContain('xhigh')
})

test("claudzilla's old hud.pl command is not the user's own", async ($, on) => {
  const w = world(on, { command: OLD })
  await begin($, w)
  expect(await draw($, w)).toContain('Opus 5.6')
})

test('signed in with no limits yet: blank 5h and wk meters', async ($, on) => {
  const w = world(on, { usage: { startedAt: NOW, context: { window: 200000 }, rateLimits: [] } })
  await begin($, w)
  const text = await draw($, w)
  expect(text).toMatch(/5h .*--%.*--/)
  expect(text).toMatch(/wk .*--%.*--/)
  expect(text).toMatch(/ctx .* 0%  +0/)
  expect(text).toMatch(/cch .* 0%  +hot/)
})

test('a managed line draws even with a command set', async ($, on) => {
  const w = world(on, { command: 'managed' })
  await begin($, w)
  expect(await draw($, w, null, { isManaged: true })).toContain('Opus 5.6')
})

test('no row to spare passes on without one', async ($, on) => {
  const w = world(on)
  await begin($, w)
  expect(await draw($, w, null, { maxRows: 0 })).toBe('')
})

test('one failing source leaves the rest drawn', async ($, on) => {
  const w = world(on, { fail: ['git', 'settings'] })
  await begin($, w)
  // the failed settings read holds the draw until the wait is over
  expect(await draw($, w)).toBe('')
  await w.clock.advance(30_000)
  const text = await draw($, w)
  expect(text).toContain('Opus 5.6')
  expect(text).not.toContain('main')
  const errors = w.files['/cfg/claudzilla-trace/abcdef12-0000.colophon.jsonl']!
  expect(errors.match(/git\.failed/g)?.length).toBe(1)
})

test('after /clear the new session has no skill of the old one', async ($, on) => {
  const w = world(on)
  await begin($, w)
  await $.tool.call({ tool: 'Skill', tool_use_id: '1', skill: 'blueprint' } as any)
  await w.clock.settle()
  w.sid = '99999999-0000'
  await run($, w, 'clear')
  const text = await draw($, w)
  expect(text).toContain('99999999')
  expect(text).not.toContain('blueprint')
})

test('a gather overtaken by /clear writes nothing', async ($, on) => {
  const w = world(on)
  w.onGit = () => (w.sid = '99999999-0000')
  await begin($, w)
  expect(Object.keys(w.files).filter(f => f.startsWith('/state/'))).toEqual([])
  expect(await draw($, w)).toBe('')
})

test('a resumed session reads start, skill and cache from the transcript once', async ($, on) => {
  const w = world(on, { usage: { startedAt: NOW, context: { window: 200000, percent: 40, tokens: 1_200_000 }, rateLimits: [] } })
  w.files['/tr'] = [
    { timestamp: '2026-12-26T12:00:00.000Z', type: 'user' },
    { type: 'assistant', timestamp: '2026-12-26T12:01:00.000Z', message: { content: [{ type: 'tool_use', name: 'Skill', input: { skill: 'pr' } }], usage: { input_tokens: 1, cache_creation: { ephemeral_1h_input_tokens: 5 } } } },
  ].map(l => JSON.stringify(l)).join('\n') + '\n'
  await begin($, w)
  const text = await draw($, w)
  expect(text).toContain('up 120m')
  expect(text).toContain('pr')
  expect(text).toContain('1.2M')
  expect(text).toMatch(/cch .*100%  +cold/)
  const reads = w.fsCalls
  await w.clock.advance(30_000)
  const perTick = w.fsCalls - reads
  w.files['/tr'] = ''
  await w.clock.advance(30_000)
  expect(w.fsCalls - reads).toBe(perTick * 2)
})

test('an API login on OpenRouter draws spend and never stores the key', async ($, on) => {
  const w = world(on, {
    usage: { startedAt: NOW, context: { window: 200000 }, rateLimits: [], cost: { usd: 1.5 } },
    env: { ANTHROPIC_AUTH_TOKEN: 'sk-or-SECRET', ANTHROPIC_BASE_URL: 'https://openrouter.ai/api' },
  })
  w.files['/cfg/claudzilla-or-key.tsv'] = `at\t${NOW / 1000}\nusage\t9\nmonthly\t7\n`
  await begin($, w)
  const text = await draw($, w)
  expect(text).toContain('openrouter.ai')
  expect(text).toContain('$7.00')
  expect(w.files['/cfg/claudzilla-trace/abcdef12-0000.colophon.jsonl']).toBeUndefined()
  expect(text).not.toContain('example.test')
  expect(text).not.toContain('5h ')
  expect(w.files['/cfg/claudzilla-spend.tsv']).toContain('sess\tabcdef12-0000')
  expect(JSON.stringify(w.files)).not.toContain('SECRET')
})

test('a limit window that reset and dropped out reads 0%', async ($, on) => {
  const w = world(on, { usage: { startedAt: NOW, context: { window: 200000 }, rateLimits: [{ kind: 'seven_day', percentUsed: 12 }] } })
  await begin($, w)
  const text = await draw($, w)
  expect(text).toMatch(/5h .* 0%/)
  expect(text).toMatch(/wk .* 12%/)
})

test('a window past its reset reads 0% and leaves a newer sample of the account alone', async ($, on) => {
  const five = (percentUsed: number, resetsAt: string) => ({ startedAt: NOW, context: { window: 200000 }, rateLimits: [{ kind: 'five_hour', percentUsed, resetsAt }] })
  const w = world(on, { usage: five(30, '2026-12-26T18:00:00.000Z') })
  await begin($, w)
  w.usage = five(80, '2026-12-26T14:00:00.000Z')
  await w.clock.advance(30_000)
  expect(await draw($, w)).toMatch(/5h .* 0%/)
  const account = Object.entries(w.files).find(([f]) => f.includes('/hud-acct-'))![1]
  expect(account).toContain('5h\t30\n')
})

test('the context share is of the window compaction starts from', async ($, on) => {
  const context = { tokens: 66_375, window: 1_000_000, percent: 7, breakdown: { rawMaxTokens: 400_000 } }
  const w = world(on, { usage: { startedAt: NOW, context, rateLimits: [] } })
  await begin($, w)
  expect(await draw($, w)).toMatch(/ctx \S+ +17% +66k/)
})

test('a failed usage read does not count the session cost again', async ($, on) => {
  const usage = { startedAt: NOW, context: { window: 200000 }, rateLimits: [], cost: { usd: 5 } }
  const w = world(on, { usage, env: { ANTHROPIC_API_KEY: 'sk-other' } })
  await begin($, w)
  w.usage = 'fail'
  await w.clock.advance(30_000)
  w.usage = usage
  await w.clock.advance(30_000)
  expect(w.files['/cfg/claudzilla-spend.tsv']).toContain('sess\tabcdef12-0000\t5.000000')
  expect(w.files['/cfg/claudzilla-spend.tsv']).not.toContain('day\t')
})

test('a long transcript head with no timestamp is read once; a missing one is tried again', async ($, on) => {
  const w = world(on)
  await begin($, w)
  await w.clock.advance(30_000)
  expect(w.transcriptStats).toBe(2)
  w.files['/tr'] = `${JSON.stringify({ type: 'mode', pad: 'x'.repeat(70_000) })}\n`
  await w.clock.advance(30_000)
  await w.clock.advance(30_000)
  expect(w.transcriptStats).toBe(3)
})

test('the key of another API host never goes to OpenRouter', async ($, on) => {
  const w = world(on, {
    usage: { startedAt: NOW, context: { window: 200000 }, rateLimits: [], cost: { usd: 1 } },
    env: { ANTHROPIC_API_KEY: 'sk-other', ANTHROPIC_BASE_URL: 'https://gw.example.test' },
  })
  await begin($, w)
  expect(w.runs.some(a => a[0] === 'curl')).toBe(false)
})

// Stands in for primer, the only plugin that may write `look`. A tool call, since colophon gathers on every command.
const primer = { name: 'primer', register: (on => {
  on('tool.call', { tool: 'Read' }, async $ => {
    await $.state.set({ plugin: 'primer', key: 'look' } as const, 1)
    return { result: 'looked' }
  })
}) as Register }

test('follow: a look change refreshes', { plugins: [primer] }, async ($, on) => {
  const w = world(on)
  w.files['/cfg/palettes/light.json'] = JSON.stringify({ hud: { model: '#b5532f' } })
  let theme = 'auto'
  on('config.list', () => ({ value: [{ key: 'theme', value: theme }] }) as any)
  await begin($, w)
  theme = 'light'
  await $.tool.call({ tool: 'Read', file_path: '/x' } as any)
  await w.clock.settle()
  expect((await raw($, w)).includes('\x1b[38;2;181;83;47mOpus 5.6')).toBe(true)
})

// /clear empties $.state and moves to a new session id
function clearable(on: On) {
  const s = { isEmpty: false }
  on('state.get', { plugin: 'colophon' }, async (_, e, next) => (s.isEmpty ? ({ value: { value: undefined, version: 0 } } as any) : next(e)))
  return s
}

test('the last line stays up after /clear until the next gather', async ($, on) => {
  const state = clearable(on)
  const w = world(on)
  await begin($, w)
  w.sid = '99999999-0000'
  state.isEmpty = true
  expect(await draw($, w)).toContain('Opus 5.6')
})

test('after /clear the kept line does not cover a command that prints', async ($, on) => {
  const state = clearable(on)
  const w = world(on, { command: 'mine' })
  await begin($, w)
  await draw($, w, 'my line')
  await w.clock.advance(2000)
  await run($, w, 'x')
  w.sid = '99999999-0000'
  state.isEmpty = true
  expect(await draw($, w)).toBe('')
})

const SPENT = { startedAt: NOW, context: { window: 200000 }, rateLimits: [], cost: { usd: 1 } }
const spent = (w: ReturnType<typeof world>) => Number(/^slot\t\d+\t(.*)$/m.exec(w.files['/cfg/claudzilla-spend.tsv']!)?.[1] ?? 0)
const end = ($: any, w: ReturnType<typeof world>) => $.session.end({ reason: 'prompt_input_exit', sessionId: w.sid, resume: { id: w.sid } })

test('the session end counts the spend since the last tick, once', async ($, on) => {
  on('session.end', (_, e) => ({ sessionId: e.sessionId }))
  const w = world(on, { usage: SPENT, env: { ANTHROPIC_API_KEY: 'k' } })
  await begin($, w)
  w.usage = { ...SPENT, cost: { usd: 3 } }
  await end($, w)
  expect(spent(w)).toBe(2)
  await end($, w)
  expect(spent(w)).toBe(2)
})

test('a gather in flight at the session end does not count the spend again', async ($, on) => {
  on('session.end', (_, e) => ({ sessionId: e.sessionId }))
  const w = world(on, { usage: SPENT, env: { ANTHROPIC_API_KEY: 'k' } })
  await begin($, w)
  let release = () => {}
  w.onGit = () => new Promise<void>(done => (release = done))
  await $.turn.complete({ turnId: 't', reason: 'answer', answer: '' } as any)
  await w.clock.settle()
  w.usage = { ...SPENT, cost: { usd: 3 } }
  await end($, w)
  w.onGit = () => {}
  release()
  await w.clock.settle()
  expect(spent(w)).toBe(2)
  await $.turn.complete({ turnId: 't', reason: 'answer', answer: '' } as any)
  await w.clock.settle()
  expect(spent(w)).toBe(2)
})

test('a subscription session end writes no ledger', async ($, on) => {
  on('session.end', (_, e) => ({ sessionId: e.sessionId }))
  const w = world(on)
  await begin($, w)
  await end($, w)
  expect(w.files['/cfg/claudzilla-spend.tsv']).toBeUndefined()
})
