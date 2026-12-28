import { expect, test } from 'claude-code/testing'

import { osc, refusal } from '../hooks/theme'

const CLAUDZILLA_BG = '#000000'

test('osc: a set code with a colour, the reset code without one', () => {
  expect(osc(CLAUDZILLA_BG)).toBe('\x1b]11;' + CLAUDZILLA_BG + '\x07')
  expect(osc('transparent')).toBe('\x1b]111\x07')
  expect(osc(undefined)).toBe('\x1b]111\x07')
})

test('refusal: a link and a file inside the clone are refused', () => {
  expect(refusal({ isLink: true }, '/clone')).toBe('run ./install.sh')
  expect(refusal({ isLink: false, realPath: '/clone/claude/themes/claudzilla.json' }, '/clone')).toBe('run ./install.sh')
  expect(refusal({ isLink: false, realPath: '/clone-other/themes/claudzilla.json' }, '/clone')).toBeUndefined()
})
