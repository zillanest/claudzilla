// Posts stdin to this session's messaging socket. A child of the session, so the message counts as its own.
import { connect } from 'node:net'

const fail = (why) => {
  console.error(`envoy post: ${why}`)
  process.exit(1)
}
const path = (process.argv[2] ?? '').replace(/^uds:/, '')
if (!path) fail('no socket path')
setTimeout(() => fail('timed out'), 10_000)

let text = ''
for await (const chunk of process.stdin.setEncoding('utf8')) text += chunk
const token = process.env.CLAUDE_CODE_MESSAGING_TOKEN
const lines = [...(token ? [{ type: 'auth', token }] : []), { type: 'user', message: { role: 'user', content: text } }]

const socket = connect(path)
socket.on('error', (err) => fail(err.message))
socket.on('connect', () => socket.end(lines.map((line) => `${JSON.stringify(line)}\n`).join('')))
// Waits for the other end: it checks which process connected, so this one must still be alive
socket.on('close', () => process.exit(0))
socket.resume()
