import { expect, test } from 'claude-code/testing'

import { LOCK, ledgerTick, openRouterFigures, openRouterRefresh, withBilled } from '../hooks/ledger'
import { VERSION, WRITE, cloneVersion, readLayout, readOld, readSessionName, readTranscript, traceChange, writeAccountFile, writeSessionFile } from '../hooks/state-files'
import { tracer } from '../hooks/trace'
import { SHARED, TRACE_ROW } from './golden'

// local noon, so day maths holds in any timezone
const NOW = Math.floor(new Date(2026, 11, 15, 12, 0, 0).getTime() / 1000)
const bytes = (s: string) => new TextEncoder().encode(s)

function world(files: Record<string, string> = {}) {
  const dirs: Record<string, number> = {}
  const modes: Record<string, string> = {}
  const log: { argv: string[]; stdin?: string }[] = []
  const opts = { fail: false, git: 'v1.14.0', curl: { exitCode: 0, stdout: '' } }
  const ok = (exitCode: number, stdout = '') => ({ exitCode, stdout, stderr: '' })
  const $ = {
    env: { get: async (n: string) => (n === 'HOME' ? '/home/u' : n === 'CLAUDE_CONFIG_DIR' ? '/cfg' : undefined) },
    session: { id: async () => 's1' },
    clock: { after: async () => {} },
    fs: {
      read: async (p: string, o?: { offset?: number; length?: number }) => {
        const text = files[p]
        if (text === undefined) throw new Error('fs.read failed: ENOENT')
        if (o) return new TextDecoder().decode(bytes(text).subarray(o.offset ?? 0, (o.offset ?? 0) + (o.length ?? 0)))
        if (text.length > 4194304) throw new Error('too big')
        return text
      },
      write: async (p: string, t: string) => { files[p] = t },
      stat: async (p: string) => {
        if (p in files) return { kind: 'file', size: bytes(files[p]!).length, mtimeMs: 0 }
        if (p in dirs) return { kind: 'dir', size: 0, mtimeMs: dirs[p] }
        throw new Error('fs.stat failed: ENOENT')
      },
    },
    process: {
      run: async (argv: string[], init?: { stdin?: string }) => {
        log.push({ argv: [...argv], stdin: init?.stdin })
        if (argv[0] === 'curl') return ok(opts.curl.exitCode, opts.curl.stdout)
        if (argv[0] === 'rmdir') { delete dirs[argv[1]!]; return ok(0) }
        if (argv[2] === LOCK) {
          const d = argv[4]!
          if (d in dirs || d in files) return ok(1)
          dirs[d] = NOW * 1000
          return ok(0)
        }
        if (argv[2] === WRITE) {
          if (opts.fail) return ok(1)
          files[argv[4]!] = init!.stdin!
          modes[argv[4]!] = argv[5]!
          return ok(0)
        }
        if (argv[2] === VERSION) return ok(0, opts.git)
        return ok(0)
      },
    },
  }
  return { files, dirs, modes, log, opts, $: $ as any }
}

const kv = (text: string) => Object.fromEntries(text.split('\n').filter(Boolean).map(l => l.split('\t') as [string, string]))

test('the shared fixture: both state files byte for byte', async () => {
  const { input, files } = JSON.parse(SHARED)
  const w = world()
  await writeSessionFile(w.$, '/s', input.sid, input.session)
  await writeAccountFile(w.$, '/s', input.acct, input.account, input.nowSec)
  expect(w.files[`/s/hud-${input.sid}`]).toBe(files[`hud-${input.sid}`])
  expect(w.files[`/s/hud-acct-${input.acct}`]).toBe(files[`hud-acct-${input.acct}`])
})

test('session file: cleaned values, safe sid, written only on a change', async () => {
  const w = world()
  const first = await writeSessionFile(w.$, '/s', '../a b/c', { branch: 'x\ny\tz', ctx: '1', dirty: '', cch: '9' })
  expect(first).toEqual({ changed: { branch: 'x y z', ctx: '1' }, prev: {} })
  expect(w.files['/s/hud-abc']).toBe('branch\tx y z\nctx\t1\n')
  await writeSessionFile(w.$, '/s', '...', { ctx: '1' })
  expect(w.files['/s/hud-nosession']).toBe('ctx\t1\n')
  const writes = () => w.log.filter(c => c.argv[2] === WRITE).length
  const n = writes()
  expect(await writeSessionFile(w.$, '/s', 'abc', { branch: 'x y z', ctx: '1', '5h_reset': '7' })).toBeUndefined()
  expect(writes()).toBe(n)
  expect(await writeSessionFile(w.$, '/s', 'abc', { ctx: '2' })).toEqual({ changed: { ctx: '2', branch: '' }, prev: { ctx: '1', branch: 'x y z' } })
  // key_left alone rewrites the file but traces nothing
  expect(await writeSessionFile(w.$, '/s', 'abc', { ctx: '2', key_left: '3.000000' })).toBeUndefined()
  expect(w.files['/s/hud-abc']).toBe('ctx\t2\nkey_left\t3.000000\n')
})

test('a failed write changes nothing', async () => {
  const w = world({ '/s/hud-a': 'ctx\t1\n' })
  w.opts.fail = true
  expect(await writeSessionFile(w.$, '/s', 'a', { ctx: '2' })).toBeUndefined()
  expect(w.files['/s/hud-a']).toBe('ctx\t1\n')
})

test('account file: the higher limit stays within a window, a new reset replaces it', async () => {
  const w = world()
  const put = (v: Record<string, string>, t: number) => writeAccountFile(w.$, '/s', 'aa', v, t)
  const rec = () => kv(w.files['/s/hud-acct-aa']!)
  await put({ '5h': '30', '5h_reset': '500' }, 100)
  await put({ '5h': '9', '5h_reset': '500' }, 200)
  expect(rec()['5h']).toBe('30')
  await put({ '5h': '31', '5h_reset': '500', tier: 't' }, 300)
  expect(rec()).toEqual({ '5h': '31', '5h_reset': '500', '5h_samples': '100:30,300:31', tier: 't' })
  // of the samples older than 1200 s only the newest stays
  await put({ '5h': '32', '5h_reset': '500' }, 1600)
  expect(rec()['5h_samples']).toBe('300:31,1600:32')
  await put({ '5h': '2', '5h_reset': '900' }, 1700)
  expect(rec()).toEqual({ '5h': '2', '5h_reset': '900', '5h_samples': '1700:2', tier: 't' })
  // a fresh window reads 0 with no reset: kept until the old one has passed
  await put({ '5h': '0' }, 800)
  expect(rec()['5h']).toBe('2')
  await put({ '5h': '0' }, 900)
  expect(rec()).toEqual({ '5h': '0', tier: 't' })
})

test('ledger: an old hud.pl lock file does not block, and the lock is released', async () => {
  const w = world({ '/c/claudzilla-spend.lock': '' })
  await ledgerTick(w.$, '/c', 'a', 1, NOW)
  await ledgerTick(w.$, '/c', 'a', 2, NOW + 1)
  expect(w.files['/c/claudzilla-spend.tsv']).toContain('\t1.000000\n')
  expect(w.dirs).toEqual({})
  w.opts.fail = true
  await ledgerTick(w.$, '/c', 'a', 3, NOW + 2)
  expect(w.dirs).toEqual({})
})

test('ledger: a fresh lock skips the write, a stale one is taken over', async () => {
  const w = world()
  w.dirs['/c/claudzilla-spend.lock.d'] = (NOW - 5) * 1000
  expect(await ledgerTick(w.$, '/c', 'a', 1, NOW)).toMatchObject({ spend_today: '0.000000' })
  expect(w.files['/c/claudzilla-spend.tsv']).toBeUndefined()
  w.dirs['/c/claudzilla-spend.lock.d'] = (NOW - 11) * 1000
  await ledgerTick(w.$, '/c', 'a', 1, NOW)
  expect(w.files['/c/claudzilla-spend.tsv']).toContain('sess\ta\t1.000000\t')
  expect(w.dirs).toEqual({})
})

test('ledger: reads a file the old status line wrote, keeps the month, drops old slots, counts a change once, mode private', async () => {
  const s0 = Math.floor(NOW / 600) * 600
  const w = world({
    '/c/claudzilla-spend.tsv': `day\t2026-11-30\t9.000000\nday\t2026-12-01\t100.000000\nsess\ta\t1.000000\t${NOW - 60}\nslot\t${s0 - 172800 - 600}\t5.000000\nslot\t${s0 - 6 * 600}\t2.000000\n`,
  })
  const a = await ledgerTick(w.$, '/c', 'a', 2.5, NOW)
  expect(a).toMatchObject({ spend_here: '2.500000', spend_today: '3.500000', spend_month: '101.500000', spend_rate: '1.500000', spend_day: (101.5 / 15).toFixed(6), spend_mid: String(143 * 600 - (s0 - new Date(2026, 11, 15).getTime() / 1000)) })
  const slots = a!.spend_slots.split(',')
  expect(slots.length).toBe(144)
  expect([slots[137], slots[143]]).toEqual(['2.000000', '1.500000'])
  // the same total seen again, by this or another session, adds nothing
  await ledgerTick(w.$, '/c', 'a', 2.5, NOW + 1)
  expect(await ledgerTick(w.$, '/c', 'b', 40, NOW + 2)).toMatchObject({ spend_month: '101.500000' })
  const saved = w.files['/c/claudzilla-spend.tsv']!
  expect(saved).not.toContain(`slot\t${s0 - 172800 - 600}\t`)
  expect(saved).not.toContain('2026-11-30')
  expect(saved).toBe(saved.split('\n').filter(Boolean).sort().join('\n') + '\n')
  expect(w.modes['/c/claudzilla-spend.tsv']).toBe('private')
})

test('ledger: two processes on one sid with the same new cost add it once', async () => {
  const w = world({ '/c/claudzilla-spend.tsv': `sess\ta\t1.000000\t${NOW - 60}\n` })
  await Promise.all([ledgerTick(w.$, '/c', 'a', 3, NOW), ledgerTick(w.$, '/c', 'a', 3, NOW)])
  expect(await ledgerTick(w.$, '/c', 'a', 3, NOW + 1)).toMatchObject({ spend_today: '2.000000', spend_month: '2.000000' })
})

test('a file is missing only when stat says so', async () => {
  const fail = (read: string, stat?: string) => ({
    fs: {
      read: async () => { throw new Error(`fs.read failed: ${read}`) },
      stat: async () => { if (stat) throw new Error(`fs.stat failed: ${stat}`) },
    },
  }) as any
  expect(await readOld(fail('EIO'), '/f')).toBeUndefined()
  expect(await readOld(fail('EIO', 'EIO'), '/f')).toBeUndefined()
  expect(await readOld(fail('ENOENT', 'ENOENT'), '/f')).toBe('')
})

test('openrouter: a cache that cannot be read is left alone', async () => {
  const file = `at\t${NOW - 100}\nusage\t50\nmonthly\t40\nbase\t45\n`
  const w = world({ '/c/claudzilla-or-key.tsv': file })
  w.opts.curl.stdout = reply(90.5)
  w.$.fs.read = async () => { throw new Error('fs.read failed: EIO') }
  expect(await openRouterFigures(w.$, '/c', KEY, NOW)).toBeUndefined()
  await openRouterRefresh
  expect(w.files['/c/claudzilla-or-key.tsv']).toBe(file)
  expect(w.log).toEqual([])
})

test('ledger: no sid only reads', async () => {
  const w = world()
  await ledgerTick(w.$, '/c', '//', 1, NOW)
  expect(w.log).toEqual([])
})

const KEY = 'sk-or-test'
const reply = (usage: number) => JSON.stringify({ data: { usage, usage_monthly: 77.1, limit_remaining: 4, effective_budget: { remaining_usd: -1 } } })

test('openrouter: one fetch a minute per key, key on stdin only, day base and merge', async () => {
  const w = world({ '/c/claudzilla-or-key.lock': '' })
  w.opts.curl.stdout = reply(90.5)
  expect(await openRouterFigures(w.$, '/c', KEY, NOW)).toBeUndefined()
  await openRouterRefresh
  await openRouterFigures(w.$, '/c', KEY, NOW + 30)
  await openRouterRefresh
  const curls = () => w.log.filter(c => c.argv[0] === 'curl')
  expect(curls().length).toBe(1)
  expect(curls()[0]!.stdin).toBe(`Authorization: Bearer ${KEY}\n`)
  expect(JSON.stringify(w.log.map(c => c.argv))).not.toContain(KEY)
  expect(JSON.stringify(w.files)).not.toContain(KEY)
  expect(w.modes['/c/claudzilla-or-key.tsv']).toBe('private')
  const file = kv(w.files['/c/claudzilla-or-key.tsv']!)
  expect(file).toMatchObject({ at: String(NOW), usage: '90.500000', monthly: '77.100000', left: '0.000000', base: '90.500000', bday: '20261215' })
  w.opts.curl.stdout = reply(95.5)
  await openRouterFigures(w.$, '/c', KEY, NOW + 61)
  await openRouterRefresh
  const c = await openRouterFigures(w.$, '/c', KEY, NOW + 62)
  await openRouterRefresh
  const spend = { spend_here: '1.000000', spend_today: '2.000000', spend_month: '3.000000', spend_rate: '0.000000', spend_day: '0.200000', spend_slots: '' }
  expect(withBilled(spend, c, NOW + 62)).toMatchObject({ spend_today: '5.000000', spend_month: '77.100000', spend_day: (77.1 / 15).toFixed(6), key_left: '0' })
  expect(withBilled(spend, undefined, NOW)).toEqual(spend)
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(KEY))
  expect(c!.kid).toBe(String(new DataView(hash).getUint32(0)))
})

test('openrouter: a failed try backs off, and figures expire after 600 s', async () => {
  const w = world({ '/c/claudzilla-or-key.tsv': `at\t${NOW - 599}\nusage\t50\nmonthly\t40\n` })
  w.opts.curl.exitCode = 22
  expect(await openRouterFigures(w.$, '/c', KEY, NOW)).toMatchObject({ usage: '50', monthly: '40' })
  await openRouterRefresh
  await openRouterFigures(w.$, '/c', KEY, NOW + 30)
  await openRouterRefresh
  expect(w.log.filter(c => c.argv[0] === 'curl').length).toBe(1)
  expect(await openRouterFigures(w.$, '/c', KEY, NOW + 2)).toBeUndefined()
  await openRouterRefresh
})

test('transcript: 64 KB head, 4 MB tail, whole lines, missing file empty', async () => {
  const line = (n: number) => `${n}`.padStart(999, '0')
  const all = Array.from({ length: 5000 }, (_, i) => line(i))
  const w = world({ '/t': all.join('\n') + '\n', '/small': 'a\nb\n' })
  const t = await readTranscript(w.$, '/t')
  expect(t.head).toEqual(all.slice(0, 65))
  expect(t.tail[t.tail.length - 1]).toBe(line(4999))
  // 4,000,000 bytes, so the read stays under the engine's cap; the cut first line is dropped
  expect(t.tail.length).toBe(3999)
  expect(t.tail.every(l => l.length === 999)).toBe(true)
  expect(await readTranscript(w.$, '/small')).toEqual({ head: ['a', 'b'], tail: ['a', 'b'], isHeadFull: false })
  expect(await readTranscript(w.$, '/none')).toEqual({ head: [], tail: [], isHeadFull: false })
})

test('layout', async () => {
  const at = (text?: string) => readLayout(world(text === undefined ? {} : { '/c/claudzilla.json': text }).$, '/c')
  expect(await at('{"hud":{"layout":"compact"}}')).toBe('compact')
  expect(await at('{"hud":{"layout":"minimal"}}')).toBe('minimal')
  for (const t of ['{"hud":{"layout":"wide"}}', '{', 'null', undefined]) expect(await at(t)).toBe('full')
})

test('session name and remote control', async () => {
  const w = world({
    '/c/sessions/1.json': '{', '/c/sessions/2.json': '{"sessionId":"a","name":"n\\n1","bridgeSessionId":"session_x"}',
    '/c/sessions/3.json': '{"sessionId":"b","bridgeSessionId":null}',
  })
  w.files['/c/sessions/4.json'] = '{"sessionId":"a","name":"later"}'
  // $.fs.list promises no order
  w.$.fs.list = async () => ['4.json', '3.json', '2.json', '1.json'].map(name => ({ name }))
  expect(await readSessionName(w.$, '/c', 'a')).toEqual({ name: 'n 1', remote: true })
  expect(await readSessionName(w.$, '/c', 'b')).toEqual({ remote: false })
  expect(await readSessionName(w.$, '/c', 'z')).toBeUndefined()
  w.$.fs.list = async () => { throw new Error('ENOENT') }
  expect(await readSessionName(w.$, '/c', 'a')).toBeUndefined()
})

test('clone version is cached for 60 s', async () => {
  const w = world()
  expect(await cloneVersion(w.$, '/clone', 100)).toBe('v1.14.0')
  w.opts.git = 'v1.15.0'
  expect(await cloneVersion(w.$, '/clone', 160)).toBe('v1.14.0')
  expect(await cloneVersion(w.$, '/clone', 161)).toBe('v1.15.0')
  w.opts.git = ''
  expect(await cloneVersion(w.$, '/clone', 300)).toBeUndefined()
})

test('trace row, and old trace.pl rows of the session survive the flush', async () => {
  const old = '{"event":"hud.change","session":"s1","acct":"aa","ts":"2026-12-01T00:00:00.000Z"}'
  const file = '/cfg/claudzilla-trace/s1.hud.jsonl'
  const w = world({ [file]: `${old}\n{"event":"hud.change","session":"other"}\nbroken\n` })
  const t = tracer('hud')
  await t.start(w.$)
  traceChange(t, '11e594f4', { '5h': '30', wk: '12' }, { '5h': '9' })
  await t.flush(w.$)
  const rows = w.files[file]!.trim().split('\n')
  expect(rows.map(r => JSON.parse(r).session)).toEqual(['s1', 's1'])
  expect(JSON.parse(rows[0]!)).toEqual(JSON.parse(old))
  const { ts, id } = JSON.parse(TRACE_ROW)
  expect(rows[1]!.replace(/"ts":"[^"]*"/, `"ts":"${ts}"`).replace(/"id":"[^"]*"/, `"id":"${id}"`)).toBe(TRACE_ROW)
})

test('ledger: a cost drop is a new baseline, sessions add up, corrupt lines are skipped', async () => {
  const w = world()
  for (const [i, [sid, cost]] of ([['a', 1], ['a', 0.9], ['a', 1], ['b', 0], ['b', 0.4]] as const).entries())
    await ledgerTick(w.$, '/c', sid, cost, NOW + i)
  expect(await ledgerTick(w.$, '/c', '', 0, NOW + 9)).toMatchObject({ spend_today: '0.500000' })
  const bad = world({ '/c/claudzilla-spend.tsv': `garbage\nslot\tbad\t1\nslot\t${Math.floor(NOW / 600) * 600 - 600}\t0.75\nslot\t17` })
  expect(await ledgerTick(bad.$, '/c', '', 0, NOW)).toMatchObject({ spend_today: '0.750000' })
})

test('openrouter: another key or a lower usage resets the day base; the key limit is the fallback for left', async () => {
  const w = world({ '/c/claudzilla-or-key.tsv': `at\t${NOW - 300}\nusage\t50\nmonthly\t40\nbase\t45\nbday\t20261215\nkid\t1\n` })
  const fetch = async (data: object, at: number) => {
    w.opts.curl.stdout = JSON.stringify({ data })
    await openRouterFigures(w.$, '/c', KEY, at)
    await openRouterRefresh
    return kv(w.files['/c/claudzilla-or-key.tsv']!)
  }
  expect(await fetch({ usage: 90.5, usage_monthly: 1, limit_remaining: 26.5, effective_budget: null }, NOW)).toMatchObject({ base: '90.500000', left: '26.500000' })
  const next = await fetch({ usage: 3, usage_monthly: 1 }, NOW + 61)
  expect(next.base).toBe('3.000000')
  expect(next.left).toBeUndefined()
})
