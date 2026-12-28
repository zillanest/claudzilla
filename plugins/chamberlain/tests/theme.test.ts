import { expect, test } from 'claude-code/testing'

import { popupTop, popupWindow, themeText } from '../hooks/theme'

test('popupTop centres the box and keeps it inside a short pane', () => {
  expect(popupTop(40, 8)).toBe(16)
  expect(popupTop(10, 8)).toBe(1)
  expect(popupTop(6, 8)).toBe(0)
})
test('popupWindow keeps the selected row in view', () => {
  expect(popupWindow(10, 3, 4)).toEqual({ from: 1, to: 5 })
  expect(popupWindow(10, 9, 4)).toEqual({ from: 6, to: 10 })
  expect(popupWindow(10, 3, 4, 2)).toEqual({ from: 3, to: 7 })
})
test('themeText names the pick in the file', () => {
  const name = (label: string) => JSON.parse(themeText(label, { base: 'dark', overrides: {} })).name
  expect([name('claudzilla'), name('Dark'), name('mine.json')]).toEqual(['claudzilla', 'claudzilla · Dark', 'claudzilla · mine.json'])
})
