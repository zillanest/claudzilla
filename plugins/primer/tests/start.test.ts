import { expect, test } from 'claude-code/testing'

test('the other plugins start while the tool registers, and the start ends after it', async ($, on) => {
  const order: string[] = []
  on('process.run', () => ({ value: { exitCode: 0, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }))
  on('fs.read', () => ({ deny: 'ENOENT' }))
  on('command.register', (_, e) => ({ value: { command: e.name } }))
  on('tool.register', async (_, e) => {
    await new Promise(done => (globalThis as any).setTimeout(done, 20))
    order.push(e.name)
    return { value: { tool: `mcp__primer__${e.name}` } } as any
  })
  on('session.start', (_, e) => {
    order.push('others')
    return { cwd: e.cwd }
  })
  await $.session.start({ cwd: '/proj', surface: null, isInteractive: false })
  expect(order).toEqual(['others', 'compact_draft'])
})
