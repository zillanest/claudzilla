import { expect, mock, test } from 'claude-code/testing'

import { peerOf } from '../hooks/peer'
import { cells, stamp } from '../hooks/prompt'
import { VIEW, click, colored, flat, mainSteps, mountRow, native, nativePrompt, prompt, said, sentRow, textOf, transcript } from './folio-helpers'

const LAN = [
  'Workshop-PC [c55219e8aa01b2c3] › api-login', '', 'one', 'two',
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

const FROM = { name: 'bob' }
const NAME = '#87afaf'
const WORD = '#808286'
const setup = (on: any) => { native(on); nativePrompt(on) }
const card = ($: any, text: string, from: object | null = FROM, columns = 80, extra: object = {}, surface = 'terminal') =>
  prompt($, text, columns, { origin: { kind: 'peer' }, ...(from && { from }), ...extra }, surface)
// The card's box, its bottom edge and the row under it.
const partsOf = async (ui: any) => (await ui.find({ type: 'Box', props: { width: '100%' } })).children
const topOf = async (ui: any) => flat((await partsOf(ui))[0].children[0])
const body = async (ui: any) => (await colored(ui, '#e0a878')).map((t: any) => t.text)
const numbered = (n: number) => Array.from({ length: n }, (_, i) => `line ${i + 1}`)

test('a peer message draws as a card on the left, dashed to the right edge', async ($, on) => {
  setup(on)
  const ui = await card($, 'hi')
  const [box, bottom] = await partsOf(ui)
  expect(await topOf(ui)).toBe('╭─ from bob ─╮')
  expect(await body(ui)).toEqual(['hi'])
  expect(flat(bottom).replace(' ⧉ Copy ', '')).toBe(`╰${'─'.repeat(11)}─┴${'╌'.repeat(66)}`)
  expect(box.props.marginLeft ?? 0).toBe(0)
})

test('the label mutes its words and gives the name the session colour', async ($, on) => {
  setup(on)
  const ui = await card($, 'hi')
  expect((await colored(ui, WORD)).map((t: any) => t.text)).toEqual(['from '])
  expect((await colored(ui, NAME)).map((t: any) => t.text)).toEqual(['bob'])
})

test("envoy's message shows its session and machine, and hides the lines for Claude", async ($, on) => {
  setup(on)
  const ui = await card($, LAN, null)
  expect(await topOf(ui)).toBe('╭─ from api-login on Workshop-PC ─╮')
  expect((await colored(ui, WORD)).map((t: any) => t.text)).toEqual(['from ', ' on '])
  expect((await colored(ui, NAME)).map((t: any) => t.text)).toEqual(['api-login', 'Workshop-PC'])
  expect(await body(ui)).toEqual(['one', 'two'])
})

test('a control character in the header never reaches the label', async ($, on) => {
  setup(on)
  expect(await topOf(await card($, LAN.replace('api-login', 'api\u001b-login'), null))).toBe('╭─ from api-login on Workshop-PC ─╮')
})

test('a message with no known sender comes from another session, all muted', async ($, on) => {
  setup(on)
  const ui = await card($, 'hi', null)
  expect(await topOf(ui)).toBe('╭─ from another session ─╮')
  expect((await colored(ui, WORD)).map((t: any) => t.text)).toEqual(['from another session'])
  expect(await colored(ui, NAME)).toEqual([])
})

for (const [name, glyph] of [['long', 'x'], ['long wide', '日']] as const) {
  test(`a ${name} name is cut at its end`, async ($, on) => {
    setup(on)
    const top = await topOf(await card($, 'hi', { name: glyph.repeat(80) }))
    expect(cells(top)).toBe(64)
    expect(top).toMatch(new RegExp(`^╭─ from ${glyph}+… ─+╮$`))
  })
}

test('a 3-row message shows whole', async ($, on) => {
  setup(on)
  const ui = await card($, numbered(3).join('\n'))
  expect(await body(ui)).toEqual(numbered(3))
  expect(await ui.find({ type: 'Button', key: 'fold:p1' })).toBeUndefined()
})

test('a 4-row message shows 2 rows and a fold, which a press opens and closes', async ($, on) => {
  setup(on)
  const ui = await card($, numbered(4).join('\n'))
  expect(await body(ui)).toEqual(numbered(2))
  expect(await textOf(ui, 'p1')).toBe('▸╌ 2 more lines ╌◂')
  await click(ui, 'fold:p1')
  expect(await body(ui)).toEqual(numbered(4))
  await click(ui, 'fold:p1')
  expect(await body(ui)).toEqual(numbered(2))
})

test('a message that starts with a slash is still a card', async ($, on) => {
  setup(on)
  expect(await body(await card($, '/context'))).toEqual(['/context'])
})

test('the row under the card is blank before the time is known', async ($, on) => {
  setup(on)
  expect(flat((await partsOf(await card($, 'hi')))[2])).toBe(' ')
})

test('the time stands at the end of the row under the card', async ($, on) => {
  setup(on)
  transcript(on, '/t/s.jsonl', [sentRow])
  const ui = await card($, 'hi')
  await ui.find({ type: 'Text', text: stamp(0) })
  expect(flat((await partsOf(ui))[2])).toBe(` ${stamp(0)}`)
})

test('Copy takes the message without the lines for Claude', async ($, on) => {
  setup(on)
  mock.clock(on, { now: 0 })
  const copied: string[] = []
  on('ui.copy', (_: any, e: any) => { copied.push(e.text); return { value: { isCopied: true } } })
  const ui = await card($, LAN, null)
  await ui.press({ key: 'copy:p1' })
  expect(copied).toEqual(['one\ntwo'])
})

for (const [name, text, extra, surface, columns, isFullscreen] of [
  ['with ctrl+o', 'hi', { isExpanded: true }, 'terminal', 80, true],
  ['outside fullscreen', 'hi', {}, 'terminal', 80, false],
  ['when blank', ' \n ', {}, 'terminal', 80, true],
  ['when too narrow', 'hi', {}, 'terminal', 6, true],
  ['off the terminal', 'hi', {}, 'desktop', 80, true],
  ['for a SendMessage delivery', 'hi', { origin: { kind: 'peer-send-message' } }, 'terminal', 80, true],
] as const) {
  test(`a peer message keeps the engine's row ${name}`, async ($, on) => {
    setup(on)
    const ui = await $.ui.mount({ plugin: 'folio', surface, component: 'UserMessage', requestId: 'p1',
      props: { text, origin: { kind: 'peer' }, from: FROM, ...extra }, viewport: { columns, rows: 20, isFullscreen } } as any)
    expect((await ui.find({ type: 'Text' }))?.text).toBe('native')
    expect(await body(ui)).toEqual([])
  })
}

const RULE = /^[╭╌]╌*(┴(─*╯)?)?$/
const ruleOf = async (ui: any) => (await ui.find({ type: 'Text', text: RULE }))?.text[0]
const peerRow = ($: any, id: string, text = 'ping') => $.ui.mount({ plugin: 'folio', surface: 'terminal', component: 'UserMessage', requestId: id,
  props: { text, origin: { kind: 'peer' }, from: FROM }, viewport: VIEW })
const typed = ($: any, id: string, text = 'oke') => $.ui.mount({ plugin: 'folio', surface: 'terminal', component: 'UserMessage', requestId: id,
  props: { text, origin: { kind: 'composer' } }, viewport: VIEW })
const read = ($: any, id: string) => mountRow($, 'Read', 'x', {}, `/p/${id}.txt`, id)
// A message delivered into a running turn is newer than the turn, whose start is the real clock's.
const LIVE = 4e12
const sentAs = (uuid: string, ms = LIVE) => JSON.stringify({ parentUuid: null, type: 'user', uuid, timestamp: new Date(ms) }) + '\n'
// A session with a transcript that can grow and a trace; `joins` lists each card and the row that joined it.
const session = ($: any, on: any, ...ids: string[]) => {
  setup(on)
  const w = { file: ids.map(id => sentAs(id)).join('') }
  // One handler per event in the harness, so this answers the transcript and the tracer, as `sink` does the tracer alone.
  let trace = ''
  on('env.get', (_: any, e: any) => ({ value: e.name === 'CLAUDE_CONFIG_DIR' ? '/cfg' : undefined }))
  on('session.id', () => ({ value: 's1' }))
  on('process.run', () => ({ value: { exitCode: 0, stdout: '', stderr: '' } }))
  on('session.info', () => ({ value: { transcriptPath: '/t/s.jsonl' } }))
  on('session.end', () => ({ sessionId: 's1' }))
  on('fs.read', (_: any, e: any) => e.path.endsWith('.off') ? { deny: 'no marker' }
    : { value: e.path === '/t/s.jsonl' ? w.file.slice(e.offset ?? 0, (e.offset ?? 0) + (e.length ?? w.file.length)) : '' })
  on('fs.write', (_: any, e: any) => { if (e.path.endsWith('s1.folio.jsonl')) trace = e.text; return { value: undefined } })
  on('prompt.submit', (_$: any, e: any) => ({ text: e.text }))
  const joins = async () => {
    await $.session.end({ reason: 'other' })
    return trace.trim().split('\n').filter(Boolean).map(l => JSON.parse(l)).filter(r => r.event === 'folio.join' && r.data.step === 'join').map(r => `${r.data.prompt}<${r.data.row}`)
  }
  return Object.assign(w, { joins, clock: mock.clock(on, { now: 0 }), step: mainSteps($, on) })
}
const known = (ui: any, ms = LIVE) => ui.find({ type: 'Text', text: stamp(ms) })

test('a tool row under a peer card joins it', async ($, on) => {
  const w = session($, on, 'm1')
  await known(await peerRow($, 'm1'))
  await read($, 'r1')
  expect(await w.joins()).toEqual(['m1<r1'])
})

test('a row under a peer card never joins the card above it', async ($, on) => {
  session($, on, 'm1')
  const above = await prompt($, 'hi')
  await known(await peerRow($, 'm1'))
  await read($, 'r1')
  expect(await ruleOf(above)).toBe('╌')
})

// A read that joined the run above draws nothing of its own.
const isEmpty = async (ui: any) => { await ui.redraw(); return flat(await ui.find({})) === '' }

test('a waiting peer message does not cut the run of calls above it', async ($, on) => {
  const w = session($, on)
  const above = await prompt($, 'hi')
  await w.step()
  await read($, 'r1')
  await peerRow($, 'm1')
  expect(await isEmpty(await read($, 'r2'))).toBe(true)
  expect(await ruleOf(above)).toBe('╭')
})

test('a delivered peer message ends the run above it and takes the rows below', async ($, on) => {
  const w = session($, on, 'm2')
  await prompt($, 'hi')
  await w.step()
  await read($, 'r1')
  await peerRow($, 'm1')
  const above = await read($, 'r2')
  await known(await peerRow($, 'm2'))
  await w.step()
  const below = await read($, 'r3')
  expect([await isEmpty(above), await isEmpty(below)]).toEqual([true, false])
  expect(await w.joins()).toContain('m2<r3')
})

test('the first tool row joins a peer card the transcript names only later', async ($, on) => {
  const w = session($, on)
  await prompt($, 'hi')
  await w.step()
  const late = await peerRow($, 'm2')
  await read($, 'r1')
  w.file = sentAs('m2')
  await w.clock.advance(200)
  await known(late)
  await late.redraw()
  expect(await w.joins()).toContain('m2<r1')
})

test('of two peer messages delivered together, the lower card takes the rail', async ($, on) => {
  const w = session($, on, 'm2', 'm3')
  await prompt($, 'hi')
  await w.step()
  const cards = [await peerRow($, 'm2'), await peerRow($, 'm3', 'pong')]
  for (const ui of cards) await known(ui)
  await w.step()
  await read($, 'r1')
  expect(await w.joins()).toEqual(['m3<r1'])
})

test('a queued prompt under a peer card takes the rows below it', async ($, on) => {
  const w = session($, on, 'm2')
  await prompt($, 'hi')
  await w.step()
  await known(await peerRow($, 'm2'))
  await $.prompt.submit({ text: 'oke', turnId: 't1' } as any)
  await w.step()
  const own = await typed($, 'q1')
  await read($, 'r1')
  expect(await ruleOf(own)).toBe('╭')
})

for (const text of ['ping', '/context']) {
  test(`a TL;DR reply to ${text} from a peer sits as far down as under your own card`, async ($, on) => {
    session($, on)
    on('ui.render', { component: 'AssistantMessage' }, (_$: any, e: any) => ({ type: 'Text' as const, children: [e.props.text] }))
    await peerRow($, 'm1', text)
    const ui = await said($, 'a1', '━━━━\n\n**TL;DR:** x\n\n──\n\nbody')
    expect((await ui.findAll({ type: 'Box' })).some((b: any) => b.props.marginTop === 3 && /^● TL;DR ━+$/.test(b.text))).toBe(true)
  })
}

// The card's bottom left corner and the first cell of the row under it.
const endOf = async (ui: any) => { await ui.redraw(); const [, bottom, end] = await partsOf(ui); return flat(bottom)[0]! + flat(end)[0] }

test('a tool row under a peer card opens its corner to the rail', async ($, on) => {
  session($, on, 'm1')
  const ui = await peerRow($, 'm1')
  await known(ui)
  expect(await endOf(ui)).toBe('╰ ')
  await read($, 'r1')
  expect(await endOf(ui)).toBe('├│')
})

test('a reply under a peer card opens its corner to the rail', async ($, on) => {
  session($, on, 'm1')
  on('ui.render', { component: 'AssistantMessage' }, (_$: any, e: any) => ({ type: 'Text' as const, children: [e.props.text] }))
  const ui = await peerRow($, 'm1')
  await known(ui)
  await said($, 'a1', 'ok')
  expect(await endOf(ui)).toBe('├│')
})

test('a peer message waiting in a running turn keeps its corner closed', async ($, on) => {
  const w = session($, on)
  await prompt($, 'hi')
  await w.step()
  await read($, 'r1')
  const ui = await peerRow($, 'm1')
  await read($, 'r2')
  expect(await endOf(ui)).toBe('╰ ')
})

test('of two peer cards in a row, only the lower one opens to the rail', async ($, on) => {
  session($, on, 'm1', 'm2')
  const cards = [await peerRow($, 'm1'), await peerRow($, 'm2')]
  await read($, 'r1')
  expect([await endOf(cards[0]), await endOf(cards[1])]).toEqual(['╰ ', '├│'])
})

test('a tool row drawn before the transcript names a delivered message still opens its corner', async ($, on) => {
  const w = session($, on)
  await prompt($, 'hi')
  await w.step()
  const ui = await peerRow($, 'm2')
  await read($, 'r1')
  w.file = sentAs('m2')
  await w.clock.advance(200)
  await known(ui)
  expect(await endOf(ui)).toBe('├│')
})

test("a peer message waiting before the turn's first step leaves ╭ to your prompt", async ($, on) => {
  const w = session($, on)
  await $.prompt.submit({ text: 'hi' } as any)
  const own = await prompt($, 'hi')
  await peerRow($, 'm1')
  await w.step()
  await read($, 'r1')
  expect(await ruleOf(own)).toBe('╭')
})

test('an old peer card first drawn on a scroll up, mid-turn, leaves ╭ to your prompt', async ($, on) => {
  const w = session($, on)
  w.file = sentAs('m1', 0)
  await $.prompt.submit({ text: 'hi' } as any)
  const own = await prompt($, 'hi')
  await w.step()
  await known(await peerRow($, 'm1'), 0)
  await read($, 'r1')
  expect(await ruleOf(own)).toBe('╭')
})
