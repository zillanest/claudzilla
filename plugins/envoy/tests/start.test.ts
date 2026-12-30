import { expect, test } from 'claude-code/testing'

test('the other plugins start while both tools register, and the start ends after them', async ($, on) => {
  const order: string[] = []
  on('env.get', (_, e) => ({ value: ({ HOME: '/h' } as Record<string, string>)[e.name] }))
  on('fs.read', (_, e) => (e.path === '/h/.claude/claudzilla.json' ? { value: '{"experimental":{"envoy":true}}' } : { deny: 'ENOENT' }))
  on('command.register', (_, e) => ({ value: { command: e.name } }))
  on('tool.register', async (_, e) => {
    order.push(`ask ${e.name}`)
    await new Promise(done => (globalThis as any).setTimeout(done, 20))
    order.push(e.name)
    return { value: { tool: `mcp__envoy__${e.name}` } } as any
  })
  on('session.start', (_, e) => {
    order.push('others')
    return { cwd: e.cwd }
  })
  await $.session.start({ cwd: '/work', surface: null, isInteractive: false })
  expect(order.slice(-2)).toEqual(['lan_peers', 'lan_send'])
  expect(order.slice(0, 3).sort()).toEqual(['ask lan_peers', 'ask lan_send', 'others'])
})
