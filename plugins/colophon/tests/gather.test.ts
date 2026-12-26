import { expect, test } from 'claude-code/testing'
import {
  acctId, cacheAt, cacheClock, effortFromWelcome, loginOf, maskEmail, parseAccount, parseStatus,
  resetEpoch, resetIn, sanitize, shortModel, skillFromTranscript, startOf,
} from '../hooks/gather'
import { SUBSCRIPTION_USAGE } from './fixtures'

const NOW = Date.UTC(2026, 11, 26, 12)
const at = (secAgo: number) => new Date(NOW - secAgo * 1000).toISOString()
const reply = (secAgo: number, usage: object, extra: object = {}) =>
  JSON.stringify({ timestamp: at(secAgo), type: 'assistant', message: { content: [], usage }, ...extra })
const write1h = { input_tokens: 2, cache_creation: { ephemeral_1h_input_tokens: 500 } }
const write5m = { input_tokens: 2, cache_creation: { ephemeral_5m_input_tokens: 500 } }
const read = { cache_read_input_tokens: 500 }
const hot = { cch: 0, note: 'hot' }
const cacheOf = (lines: string[]) => cacheAt(cacheClock(lines), NOW / 1000)

test('shortModel', async () => {
  for (const [id, name] of [
    ['anthropic/claude-sonnet-5.5', 'Sonnet 5.5'],
    ['claude-opus-5-6', 'Opus 5.6'],
    ['claude-opus-5-6[1m]', 'Opus 5.6'],
    ['claude-haiku-4-5-20251001', 'Haiku 4.5'],
    ['claude-sonnet-4-20250514', 'Sonnet 4'],
    ['us.anthropic.claude-opus-5-6-v1:0', 'Opus 5.6'],
    ['claude-opus-5-6@20260101', 'Opus 5.6'],
    ['gpt-9', 'gpt-9'],
    ['claude-3-5-sonnet-20241022', 'claude-3-5-sonnet-20241022'],
    ['my\x1bmodel', 'my model'],
  ]) expect(shortModel(id!)).toBe(name)
})

test('effortFromWelcome', async () => {
  expect(effortFromWelcome('Anthropic: Claude Sonnet 5.5 with low effort')).toBe('low')
  expect(effortFromWelcome('Claude Sonnet 5.5')).toBe(undefined)
})

test('reset times', async () => {
  const [five, week] = SUBSCRIPTION_USAGE.rateLimits!
  expect(resetEpoch(five!.resetsAt)).toBe(Date.UTC(2026, 11, 26, 18, 20) / 1000)
  expect(resetEpoch('2026-12-26T18:20:00.999')).toBe(Date.UTC(2026, 11, 26, 18, 20) / 1000)
  expect(resetEpoch('2026-12-26T20:20:00+02:00')).toBe(Date.UTC(2026, 11, 26, 18, 20) / 1000)
  expect(resetEpoch('2026-12-26')).toBe(Date.UTC(2026, 11, 26) / 1000)
  for (const bad of [undefined, '', 'soon', '2026-12-26 18:20:00']) expect(resetEpoch(bad)).toBe(undefined)
  const ahead = (sec: number) => resetIn(NOW / 1000 + sec, NOW)
  expect(resetIn(resetEpoch(week!.resetsAt), NOW)).toBe('2d21h')
  expect(ahead(7500)).toBe('2h5m')
  expect(ahead(3 * 86400 + 4 * 3600)).toBe('3d4h')
  expect(ahead(86400)).toBe('1d0h')
  expect(ahead(86399)).toBe('23h59m')
  expect(ahead(3599)).toBe('0h59m')
  expect(ahead(60)).toBe('0h1m')
  for (const sec of [59, 0, -60]) expect(ahead(sec)).toBe(undefined)
  expect(resetIn(undefined, NOW)).toBe(undefined)
})

test('sanitize blanks control characters as hud.pl clean does', async () => {
  for (const c of ['\x00', '\x07', '\t', '\n', '\r', '\x1b', '\x1f', '\x7f', '\x80', '\x9b', '\x9f', '\ud800', '\udfff'])
    expect(sanitize(`a${c}b`)).toBe(c >= '\ud800' ? 'a\ufffdb' : 'a b')
  expect(sanitize('設計 ~\xa0é \u{1f600} \ufffd')).toBe('設計 ~\xa0é \u{1f600} \ufffd')
  expect(sanitize('\x1b[31mred')).toBe(' [31mred')
})

test('maskEmail', async () => {
  for (const [email, masked] of [
    ['alex.smith@example.test', 'a…h@example.test'],
    ['abc@x.test', 'a…c@x.test'],
    ['ab@x.test', 'a…@x.test'],
    ['a@x.test', 'a…@x.test'],
    ['no-address', 'no-address'],
    ['', ''],
  ]) expect(maskEmail(email!)).toBe(masked)
})

test('parseAccount and acctId', async () => {
  const uuid = '00000000-0000-4000-8000-000000000001'
  const json = (v: unknown) => JSON.stringify(v)
  expect(parseAccount(json({ oauthAccount: { accountUuid: uuid, emailAddress: 'alex.smith@example.test', organizationRateLimitTier: 'max\x1b_20x' } })))
    .toEqual({ profile: 'a…h@example.test', uuid, tier: 'max _20x', hasOauth: true, apiAccount: false })
  expect(parseAccount(json({ numStartups: 1 }))).toEqual({ hasOauth: false, apiAccount: true })
  for (const bad of [json({ oauthAccount: null }), '{', '[]', 'null', ''])
    expect(parseAccount(bad)).toEqual({ hasOauth: false, apiAccount: false })
  for (const c of ['\n', '\r', '\u2028', '\u2029'])
    expect(parseAccount(json({ oauthAccount: { emailAddress: `alex${c}smith@example.test` } })).profile).toBe('a\u2026h@example.test')
  expect(await acctId(uuid)).toBe('11e594f4')
})

test('loginOf', async () => {
  const sub = parseAccount('{"oauthAccount":{}}')
  const none = parseAccount('{}')
  expect(loginOf({ apiKey: 'k', baseUrl: 'https://u:p@openrouter.ai:443/api?x=1' }, sub, false, false)).toEqual({ api: true, host: 'openrouter.ai' })
  expect(loginOf({ authToken: 't', baseUrl: 'http://[::1]:8080/v1' }, sub, false, false)).toEqual({ api: true, host: '[::1]' })
  expect(loginOf({ apiKey: 'k' }, sub, false, false)).toEqual({ api: true, host: 'api key' })
  expect(loginOf({}, none, true, false)).toEqual({ api: true, host: 'api key' })
  expect(loginOf({}, none, false, false)).toEqual({ api: false })
  expect(loginOf({}, sub, true, false)).toEqual({ api: false })
  expect(loginOf({ apiKey: 'k' }, none, true, true)).toEqual({ api: false })
  expect(loginOf({ apiKey: '', authToken: '' }, sub, true, false)).toEqual({ api: false })
})

test('startOf takes the first timestamped line', async () => {
  const lines = ['{cut', '{"type":"mode"}', 'null', `{"timestamp":"${at(5400)}"}`, `{"timestamp":"${at(60)}"}`]
  expect(startOf(lines)).toBe(NOW / 1000 - 5400)
  expect(startOf(['', '{}'])).toBe(undefined)
})

test('cacheClock and cacheAt', async () => {
  const cache = (...lines: string[]) => cacheOf(lines)
  expect(cache()).toEqual(hot)
  expect(cache('cut":1}', 'null', `{"timestamp":"${at(5)}","message":{"content":"hi"}}`)).toEqual(hot)
  expect(cache(reply(1200, write1h))).toEqual({ cch: 33, note: '40m' })
  expect(cache(reply(61 * 60, write1h))).toEqual({ cch: 100, note: 'cold' })
  expect(cache(reply(299, write5m))).toEqual({ cch: 99, note: '1m' })
  expect(cache(reply(300, write5m))).toEqual({ cch: 100, note: 'cold' })
  expect(cache(reply(-90, write5m))).toEqual({ cch: 0, note: '5m' })
  // a pure read keeps the TTL of the last write and restarts it
  expect(cache(reply(3000, write1h), reply(1200, read), '{"cut')).toEqual({ cch: 33, note: '40m' })
  expect(cache(reply(1200, write1h), reply(5, write5m, { isSidechain: true }))).toEqual({ cch: 33, note: '40m' })
  // an API error reply sent nothing
  expect(cache(reply(1200, write1h), reply(5, { input_tokens: 0 }))).toEqual({ cch: 33, note: '40m' })
  expect(cache(reply(5, read))).toEqual({ cch: 100, note: 'cold' })
})

// an escaped type shows whether the line was parsed at all
test('cacheClock skips a line without "assistant" unparsed, as hud.pl does', async () => {
  const escaped = reply(5, write5m).replace('"assistant"', '"\\u0061ssistant"')
  expect(cacheOf([escaped])).toEqual(hot)
})

test('skillFromTranscript takes the newest call', async () => {
  const call = (...skills: string[]) =>
    JSON.stringify({ message: { content: skills.map(skill => ({ type: 'tool_use', name: 'Skill', input: { skill } })) } })
  expect(skillFromTranscript([call('old'), call('a', 'pr\x1b'), '"Skill" cut', '{"message":{"content":"\\"Skill\\""}}'])).toBe('pr ')
  expect(skillFromTranscript([call(''), '{}'])).toBe(undefined)
})

test('parseStatus', async () => {
  expect(parseStatus('# branch.oid abc\n# branch.head feat/x\n1 M. a\n2 R. b\nu UU c\n? d\n? e\n')).toEqual({ branch: 'feat/x', dirty: '!3 ?2' })
  expect(parseStatus('# branch.head a\tb\x9bc\n')).toEqual({ branch: 'a b c', dirty: '' })
  expect(parseStatus('# branch.head (detached)\n1 .M a\n')).toEqual({ dirty: '' })
  expect(parseStatus('')).toEqual({ dirty: '' })
})
