import { expect, test } from 'claude-code/testing'

import Body from '../hooks/body'
import type { State } from '../hooks/keys'
import type { BodyProps } from '../hooks/layout'
import { rowsFrom } from '../hooks/model'

const rows = rowsFrom([], [])
const views = Object.fromEntries(rows.map(r => [r.path, { value: r.default, from: 'default' as const, start: r.default, writes: '', link: '' }]))

// Draws the module on a stand-in surface: the kit cannot raise the keys a pane hears.
function drawn() {
  const h = { state: undefined as State | undefined, posts: [] as any[], opens: 0, over: {} as Partial<BodyProps> }
  const surface = {
    elements: { Box: 'Box', Text: 'Text', Link: 'Link' }, columns: 100, rows: 40,
    get state() { return h.state },
    setState: (s: State) => { h.state = s }, post: (data: unknown) => h.posts.push(data), onKey: () => {}, onPointer: () => {},
  }
  const draw = (...names: string[]) => {
    const props: BodyProps = {
      rows, views, palette: { label: '', faint: '', muted: '', lit: '', card: '', fix: '' }, version: '', split: 10, saved: null, refused: null, ack: 0,
      wheel: { seq: 0, by: 0 }, popup: false, opens: h.opens, ...h.over, keys: names.map((key, i) => ({ seq: i + 1, key })),
    }
    ;(Body as any)(props, surface)
  }
  return Object.assign(h, { draw })
}
test('pane keys: each moves or edits once, however often the module draws', () => {
  const h = drawn()
  h.draw()
  h.draw('down')
  h.draw('down')
  expect(h.state?.sel).toBe('hud.layout')
  h.draw('down', 'right', 'up', 'right')
  h.draw('down', 'right', 'up', 'right')
  expect(h.state?.sel).toBe('theme')
  expect(h.state?.edits.map(e => [e.path, e.value])).toEqual([['hud.layout', 'compact'], ['theme', 1]])
  expect(h.posts.at(-1).edits).toHaveLength(2)
})
test('pane keys: Enter on the theme row asks for the list and takes the waiting edits along', () => {
  const h = drawn()
  h.draw()
  h.draw('right', 'return')
  expect(h.posts.at(-1)).toMatchObject({ popup: true, edits: [{ path: 'theme', value: 1 }] })
})
test('pane keys: keys from before the first draw are not replayed', () => {
  const h = drawn()
  h.draw('down', 'right')
  expect(h.state).toMatchObject({ sel: 'theme', edits: [] })
})
test('pane keys: keys after Enter on the theme row wait out the opening list, so they edit nothing', () => {
  const h = drawn()
  h.draw()
  h.draw('return')
  h.draw('return', 'down', 'right', 'return')
  expect(h.posts).toEqual([{ popup: true }])
  expect(h.state).toMatchObject({ sel: 'theme', edits: [] })
  h.opens = 1
  h.draw('return', 'down', 'right', 'return')
  h.draw('return', 'down', 'right', 'return', 'down')
  expect(h.state?.sel).toBe('hud.layout')
  // A plugin reload counts from 0 again.
  h.opens = 0
  h.draw('return', 'down', 'right', 'return', 'down', 'up')
  expect(h.state?.sel).toBe('theme')
})
test('opening the theme list scrolls to the top, so the list is under its row', () => {
  const h = drawn()
  h.over = { split: 4 }
  h.draw()
  h.over = { split: 4, wheel: { seq: 1, by: 1 } }
  h.draw()
  expect(h.state?.off).toBe(1)
  h.over = { ...h.over, focus: { path: 'theme', seq: 1 } }
  h.draw()
  expect(h.state?.off).toBe(0)
})
