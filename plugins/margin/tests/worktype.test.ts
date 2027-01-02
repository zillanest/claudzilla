import { expect, mock, test } from 'claude-code/testing'
import type { TestBody } from 'claude-code/testing'

const INTENT = 'mcp__margin__intent'
const REPORT = { wants: 'a fix', steps: [{ text: 'spec', status: 'in_progress' }] }
const MAP_JSON = JSON.stringify({ map: { '6': { min: 3.1, notice: true } } })
const ran = (stdout: string, exitCode = 0) => ({ value: { exitCode, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } })

// A started session with one prompt sent; `host.config` is what claudzilla.json reads as from then on.
const start = async ($: Parameters<TestBody>[0], on: Parameters<TestBody>[1], experimental: object = { mask: true }) => {
  const host = { config: { experimental }, out: () => ran('') as any, schema: undefined as any, runs: [] as any[], sid: () => ({ value: 'chat-1' }) as any }
  mock.clock(on, { now: 60_000 })
  on('env.get', () => ({ value: '/home/me' }))
  on('session.id', () => host.sid())
  on('fs.read', (_, e) => ({ value: e.path === '/home/me/claudzilla.json' ? JSON.stringify(host.config) : e.path === '/home/me/claudzilla-estimate-map.json' ? MAP_JSON : '' }))
  on('store.keys', () => ({ value: [] }))
  on('command.register', (_, e) => ({ value: { command: e.name } }))
  on('tool.register', (_, e) => {
    host.schema = (e as any).inputSchema
    return { value: { tool: `mcp__margin__${e.name}` } } as any
  })
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('prompt.submit', (_, e) => ({ text: e.text }) as any)
  on('tool.call', () => ({ result: {} }) as any)
  on('turn.complete', (_, e) => ({ text: e.answer }) as any)
  on('process.run', (_, e) => {
    if (!e.argv.some(a => a.endsWith('worktype.mjs'))) return ran('')
    host.runs.push(e)
    return host.out()
  })
  await $.session.start({ cwd: '/proj', surface: null, isInteractive: false })
  await $.prompt.submit({ text: 'fix it', wait: false, origin: { kind: 'composer' } })
  const send = (more: object = {}) => $.tool.call({ tool: INTENT, ...REPORT, type: 'investigate', ...more } as any)
  return { host, send }
}

test('mask off: schema keeps five fields', async ($, on) => {
  const { host } = await start($, on, {})
  expect(Object.keys(host.schema.properties).join()).toBe('wants,take,estimate,now,steps')
})

test('mask on: schema adds type and mask', async ($, on) => {
  const { host } = await start($, on)
  const { type, mask } = host.schema.properties
  expect(type.enum).toEqual(['investigate', 'design', 'implement', 'other'])
  expect(mask.enum).toEqual(['on', 'off'])
  expect(type.description).toContain('its cause is not known, also when the prompt says')
  expect(mask.description).toContain('Passing over an offer is not a no')
})

test('full report runs the script', async ($, on) => {
  const { host, send } = await start($, on)
  await send({ mask: 'on' })
  expect(host.runs.map(r => r.argv)).toEqual([['node', '/home/me/hooks/worktype.mjs', 'chat-1', '1', 'investigate', 'on']])
})

test('bursar line first', async ($, on) => {
  const { host, send } = await start($, on, { mask: true, bursar: true })
  host.out = () => ran('mask: x\n')
  expect(await send({ estimate: { usd: 2.5, min: 6 } })).toMatchObject({ result: 'bursar: Mapped: ~3.1 min, notice.\nmask: x' })
  // The report starts a spend read it does not await: the turn's end outlasts it.
  await $.turn.complete({ answer: '', durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer', category: null, explanation: null } as any)
})

test('script line alone', async ($, on) => {
  const { host, send } = await start($, on)
  host.out = () => ran('mask: x\n')
  expect(await send()).toMatchObject({ result: 'ok\nmask: x' })
})

test('failure still ok', async ($, on) => {
  const { host, send } = await start($, on)
  for (const out of [() => ran('mask: x', 1), () => Promise.reject(new Error('timed out')), () => ran('')]) {
    host.out = out as any
    expect(await send()).toMatchObject({ result: 'ok' })
  }
  expect(host.runs.length).toBe(3)
})

test('failed session id still ok', async ($, on) => {
  const { host, send } = await start($, on)
  host.out = () => ran('mask: x')
  host.sid = () => Promise.reject(new Error('no id'))
  expect(await send()).toMatchObject({ result: 'ok' })
})

test('timeout is 2000 ms', async ($, on) => {
  const { host, send } = await start($, on)
  await send()
  expect(host.runs[0]).toMatchObject({ init: { timeoutMs: 2000 } })
})

test('ping and subagent run nothing', async ($, on) => {
  const { host, send } = await start($, on)
  host.out = () => ran('mask: x')
  expect(await $.tool.call({ tool: INTENT, now: 2 } as any)).toMatchObject({ result: 'ok' })
  expect(await send({ agentId: 'a1' })).toMatchObject({ result: 'ok' })
  expect(host.runs).toEqual([])
})

test('switched on later runs nothing', async ($, on) => {
  const { host, send } = await start($, on, {})
  host.out = () => ran('mask: x')
  host.config = { experimental: { mask: true } }
  expect(await send()).toMatchObject({ result: 'ok' })
  expect(host.runs).toEqual([])
})

test('intent off: no tool, no run', { options: { intent: false } }, async ($, on) => {
  const { host, send } = await start($, on)
  await send()
  expect([host.schema, host.runs]).toEqual([undefined, []])
})
