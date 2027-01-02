import { expect, test } from 'claude-code/testing'

import { historyReads } from '../hooks/register'

const history = JSON.stringify({ display: 'the ask', timestamp: 1_000, sessionId: 'chat-1' })
// `greps`: what each grep of the history file answers, in order, the last one kept; a throw stands for a cancelled run.
const fake = (now: number, greps: (() => string)[]) => {
  const runs = { count: 0 }
  const $ = {
    state: { get: async () => ({ value: 0 }), set: async () => ({}) },
    session: { root: async () => '/repo', cwd: async () => '/repo', id: async () => 'chat-1', messages: async () => [] },
    store: { get: async () => undefined },
    fs: { read: async () => { throw new Error('over the 4194304-byte limit') }, list: async () => [], stat: async () => { throw new Error('none') } },
    process: {
      run: async (argv: string[]) => {
        if (!argv.at(-1)!.endsWith('/history.jsonl')) return { exitCode: 1, stdout: '', stderr: '' }
        return { exitCode: 0, stdout: greps[Math.min(runs.count++, greps.length - 1)]!(), stderr: '' }
      },
    },
    clock: { now: async () => now, after: () => 0 },
    env: { get: async () => '/home/me' },
  } as any
  return { $, runs }
}
const cancelled = () => { throw new Error('$.process.run(grep) aborted') }

test('a history read its draw lost to a newer one is read again by the newer one, which shows the prompts', async () => {
  const older = new AbortController()
  const { $, runs } = fake(10_000, [() => (older.abort(), cancelled()), () => history])
  const live = new AbortController().signal

  const [, second] = await Promise.all([historyReads($, older.signal), historyReads($, live)])
  expect(second.prompts.map(one => one.display)).toEqual(['the ask'])
  await historyReads($, live)
  expect(runs.count).toBe(2)
})

test('a history read cancelled at a call that throws is read again too', async () => {
  const older = new AbortController()
  const { $ } = fake(15_000,[() => history])
  let ids = 0
  // The older draw's first id makes its key; the next one is asked inside its read.
  const cut = { ...$, session: { ...$.session, id: async () => {
    if (++ids === 1) return 'chat-1'
    older.abort()
    throw new Error('$.session.id aborted')
  } } }

  const [, second] = await Promise.all([historyReads(cut, older.signal).catch(() => undefined), historyReads($, new AbortController().signal)])
  expect(second.prompts.map(one => one.display)).toEqual(['the ask'])
})

test('a history read that fails in a live draw is not run again on every draw', async () => {
  const { $, runs } = fake(20_000, [cancelled])
  const live = new AbortController().signal

  expect((await historyReads($, live)).prompts).toEqual([])
  await historyReads($, live)
  expect(runs.count).toBe(1)
})
