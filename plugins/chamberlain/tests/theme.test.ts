import { expect, test } from 'claude-code/testing'

import { themeText } from '../hooks/palette'
import { popupTop, popupWindow } from '../hooks/theme'

test('popupTop keeps the box inside a short pane', () => {
  expect(popupTop(40, 8)).toBe(4)
  expect(popupTop(10, 8)).toBe(2)
  expect(popupTop(6, 8)).toBe(0)
})
test('popupWindow keeps the selected row in view', () => {
  expect(popupWindow(10, 3, 4)).toEqual({ from: 1, to: 5 })
  expect(popupWindow(10, 9, 4)).toEqual({ from: 6, to: 10 })
  expect(popupWindow(10, 3, 4, 2)).toEqual({ from: 3, to: 7 })
})
test('themeText names the pick in the file', () => {
  const name = (label: string) => JSON.parse(themeText(label, { base: 'dark', overrides: {} })).name
  expect([name('claudzilla'), name('Dark'), name('mine')]).toEqual(['claudzilla', 'claudzilla · Dark', 'claudzilla · mine'])
})
