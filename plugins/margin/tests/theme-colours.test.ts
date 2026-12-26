import { expect, test } from 'claude-code/testing'
import * as kit from '../hooks/kit'
import { cachedBar } from '../hooks/explorer-diff'
import { layoutOf } from '../hooks/explorer-layout'
import { DEFAULTS, mergePalette } from '../hooks/palette'

const light = mergePalette({ shared: { label: '#6a4fb0' }, margin: { card: '#f7f9fb' } }).palette

test('fades on a dark card halve a colour, and dim keeps 60%', () => {
  kit.applyPalette(DEFAULTS)
  expect([kit.fadeBg('#a396d2'), kit.dim('#a396d2')]).toEqual(['#524b69', '#625a7e'])
})
test('fades on a light card go towards white', () => {
  kit.applyPalette(light)
  expect([kit.fadeBg('#6a4fb0'), kit.dim('#4a6a94')]).toEqual(['#b5a7d8', '#778faf'])
  kit.applyPalette(DEFAULTS)
})
test('a dimmed Light type or status word keeps a contrast of 3 on white', () => {
  const lum = (hex: string) => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255).map(v => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i]!, 0)
  kit.applyPalette(light)
  // Light's types; its status letters are five of them.
  for (const hex of ['#3a7520', '#b92c38', '#1c68b4', '#9a590d', '#7d6000', '#17727e']) expect(1.05 / (lum(kit.dim(hex)) + 0.05)).toBeGreaterThanOrEqual(3)
  kit.applyPalette(DEFAULTS)
})
test('DIM follows the new card at once', () => {
  kit.applyPalette(DEFAULTS)
  kit.applyPalette(light)
  expect(kit.DIM.label).toBe('#8f7bc4')
  kit.applyPalette(DEFAULTS)
  expect(kit.DIM.label).toBe('#625a7e')
})
test('applyPalette swaps the theme colours', () => {
  kit.applyPalette(DEFAULTS, { claude: '#010203' })
  expect([kit.themeHex('claude'), kit.fadeBg('claude')]).toEqual(['#010203', '#010102'])
  kit.applyPalette(DEFAULTS)
  expect([kit.themeHex('claude'), kit.fadeBg('claude')]).toEqual([undefined, '#555555'])
})
test('applyPalette fills AGENT from shared.agents', () => {
  kit.applyPalette(mergePalette({ shared: { agents: { general: '#123456' } } }).palette)
  expect(kit.AGENT.general).toBe('#123456')
  kit.applyPalette(DEFAULTS)
  expect(kit.AGENT).toEqual(DEFAULTS.shared.agents)
})
test('the diff bar redraws when a colour changes', () => {
  const key = { layout: layoutOf(['a', 'b', 'c'], 20, false), diff: { added: new Set([2]), removed: new Map<number, string[]>() }, showDiff: true, cells: 3 }
  const first = cachedBar(undefined, key, { add: 'a', del: 'd', mixed: 'm' })
  expect(cachedBar(first, key, { add: 'a', del: 'd', mixed: 'm' })).toBe(first)
  expect(cachedBar(first, key, { add: 'b', del: 'd', mixed: 'm' }).marks).toEqual([null, 'b', null])
})
