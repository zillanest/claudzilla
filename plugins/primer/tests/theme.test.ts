import { expect, test } from 'claude-code/testing'

import { osc, refusal } from '../hooks/theme'

const CLAUDZILLA_BG = '#000000'

const RESET = '\x1b]111\x07\x1b]110\x07\x1b]105;0\x07'

test('osc: a set code per colour, a reset only for one we set', () => {
  const all = ['11', '10', '5;0']
  expect(osc({ background: CLAUDZILLA_BG, text: '#bbbbbb', bold: '#dddddd' })).toBe('\x1b]11;' + CLAUDZILLA_BG + '\x07\x1b]10;#bbbbbb\x07\x1b]5;0;#dddddd\x07')
  expect(osc({ background: CLAUDZILLA_BG, text: 'transparent', bold: 'transparent' }, all)).toBe('\x1b]11;' + CLAUDZILLA_BG + '\x07\x1b]110\x07\x1b]105;0\x07')
  expect(osc(undefined, all)).toBe(RESET)
  expect(osc(undefined, ['11'])).toBe('\x1b]111\x07')
  expect(osc()).toBe('')
})
test('osc: bold follows the text when unset', () => {
  expect(osc({ background: '#ffffff', text: '#333333', bold: 'transparent' })).toBe('\x1b]11;#ffffff\x07\x1b]10;#333333\x07\x1b]5;0;#333333\x07')
})
test("osc: on the terminal's own background the text stays its own too", () => {
  expect(osc({ background: 'transparent', text: '#333333', bold: '#000000' }, ['11', '10', '5;0'])).toBe(RESET)
})

test('refusal: a link and a file inside the clone are refused', () => {
  expect(refusal({ isLink: true }, '/clone')).toBe('run ./install.sh')
  expect(refusal({ isLink: false, realPath: '/clone/claude/themes/claudzilla.json' }, '/clone')).toBe('run ./install.sh')
  expect(refusal({ isLink: false, realPath: '/clone-other/themes/claudzilla.json' }, '/clone')).toBeUndefined()
})
