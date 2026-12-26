import { expect, test } from 'claude-code/testing'

test('a printed status line passes through unchanged', async ($, on) => {
  on('ui.render', { component: 'StatusLine' }, (_, e) => ({ type: 'Text' as const, children: [e.props.text ?? ''] }))
  const ui = await $.ui.mount({ plugin: 'colophon', surface: 'terminal', component: 'StatusLine', requestId: 'status', props: { text: 'mine', isManaged: false, isWorking: false, maxRows: 5, columns: 126 } })
  expect(await ui.drawn()).toMatchObject({ type: 'Text', children: ['mine'] })
})
