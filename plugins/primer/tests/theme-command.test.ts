import { expect, test } from 'claude-code/testing'

test('primer: /claudzilla theme without chamberlain shows the toast', async ($, on) => {
  const toasts: string[] = []
  on('ui.toast', (_, e: any) => (toasts.push(e.text ?? e.message), { value: undefined }) as any)
  on('command.list', () => ({ value: [] }) as any)
  on('command.run', () => ({ text: 'ran' }) as any)
  const result = await $.command.run({ command: 'claudzilla', args: ' Theme ', origin: { kind: 'composer' } } as any)
  expect(result.text).toBeUndefined()
  expect(toasts).toEqual(['Could not open Settings: is chamberlain installed?'])
})
test('primer: /claudzilla theme with chamberlain passes it on', async ($, on) => {
  on('command.list', () => ({ value: [{ name: 'claudzilla-theme' }] }) as any)
  on('command.run', () => ({ text: 'ran' }) as any)
  const result = await $.command.run({ command: 'claudzilla', args: 'theme', origin: { kind: 'composer' } } as any)
  expect(result.text).toBe('ran')
})
test('primer: /claudzilla with other words still reaches primer', async ($, on) => {
  const opened: unknown[] = []
  on('command.run', () => ({ text: 'ran' }) as any)
  on('process.run', () => ({ value: { exitCode: 1, stdout: '', stderr: '' } }) as any)
  on('fs.read', () => { throw new Error('ENOENT') })
  on('session.id', () => ({ value: 's1' }) as any)
  on('ui.panes', () => ({ value: [] }) as any)
  on('ui.open', (_, e: any) => (opened.push(e.id), { value: { isPlaced: true } }) as any)
  const result = await $.command.run({ command: 'claudzilla', args: 'theme dark', origin: { kind: 'composer' } } as any)
  expect(result.text).toBeUndefined()
  expect(opened).toEqual(['primer'])
})
