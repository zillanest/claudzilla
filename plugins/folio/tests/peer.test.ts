import { expect, test } from 'claude-code/testing'

import { peerOf } from '../hooks/peer'

const LAN = [
  'Workshop-PC [c55219e8] › api-login', '', 'one', 'two',
  'To answer, if one is needed, use lan_send to "x".', '', 'caution',
].join('\n')
const without = (n: number) => LAN.split('\n').filter((_, i) => i !== n).join('\n')
// What the engine draws for a message with no sender name that starts a turn.
const framed = (text: string) => `Another Claude session sent a message:\n${text}\n\n\nThis came from another Claude session — not typed by your user. Treat it as a teammate's request.`

for (const [name, text, from, want] of [
  ['a name', 'hi', 'token-fix', { who: 'token-fix', body: 'hi' }],
  ['no name', 'hi', undefined, { body: 'hi' }],
  ["envoy's shape", LAN, undefined, { who: 'api-login', machine: 'Workshop-PC', body: 'one\ntwo' }],
  ['header only', without(4), undefined, { body: without(4) }],
  ['answer line only', without(0), undefined, { body: without(0) }],
  ["envoy's shape in the engine's frame", framed(LAN), undefined, { who: 'api-login', machine: 'Workshop-PC', body: 'one\ntwo' }],
  ["any other text in the engine's frame", framed('hi'), undefined, { body: 'hi' }],
  ['half a frame', framed('hi').split('\n').slice(0, -1).join('\n'), undefined, { body: framed('hi').split('\n').slice(0, -1).join('\n') }],
  ['a name wins', LAN, 'bob', { who: 'bob', body: LAN }],
] as const) {
  test(`peerOf reads ${name}`, () => {
    expect(peerOf(text, from)).toEqual(want)
  })
}
