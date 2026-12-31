// No imports, so tests/peer-shape.test.sh can load this file beside envoy's.

// The first line and the third from the end of the text envoy builds (plugins/envoy/hooks/text.ts).
const HEADER = /^(.+) \[[0-9a-f]{16}\] › (.+)$/
const ANSWER = /^To answer, if one is needed, use lan_send to ".*"\.$/
// The engine's words for Claude around a message with no sender name that starts a turn (Claude Code 2.1.357).
const FRAME = /^Another Claude session sent a message:\n([\s\S]*?)\n+This came from another Claude session — [^\n]*$/

// Who sent a peer message, and what it says without the lines the engine and envoy add for Claude. No `who`: unknown sender.
export function peerOf(text: string, name?: string): { who?: string; machine?: string; body: string } {
  if (name) return { who: name, body: text }
  const message = FRAME.exec(text)?.[1] ?? text
  const lines = message.trimEnd().split('\n')
  const from = HEADER.exec(lines[0]!)
  if (!from || !ANSWER.test(lines.at(-3) ?? '')) return { body: message }
  return { who: from[2], machine: from[1], body: lines.slice(1, -3).join('\n').replace(/^\n/, '') }
}
