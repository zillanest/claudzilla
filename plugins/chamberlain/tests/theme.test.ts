import { expect, test } from 'claude-code/testing'

import { themeText } from '../hooks/palette'
import { popupTop, popupWindow, scrollMark } from '../hooks/theme'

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
test('scrollMark goes from the first row to the last, and is gone when all rows fit', () => {
  expect(scrollMark(50, 0, 10)).toEqual({ at: 0, rows: 2 })
  expect(scrollMark(50, 40, 50)).toEqual({ at: 8, rows: 2 })
  // At the bottom only once no theme is left below.
  expect(scrollMark(50, 39, 49)).toEqual({ at: 7, rows: 2 })
  expect(scrollMark(500, 490, 500)).toEqual({ at: 9, rows: 1 })
  expect(scrollMark(10, 0, 10)).toBeUndefined()
})
test('themeText names the pick in the file', () => {
  const name = (label: string) => JSON.parse(themeText(label, { base: 'dark', overrides: {} })).name
  expect([name('claudzilla'), name('Dark'), name('mine')]).toEqual(['claudzilla', 'claudzilla · Dark', 'claudzilla · mine'])
})
