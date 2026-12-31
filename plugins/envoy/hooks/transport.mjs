// Mutual TLS between two helpers: newline-delimited JSON frames, limits and redial.
import { createHash } from 'node:crypto'
import { connect, createServer } from 'node:tls'

const MAX_LINE = 128 * 1024
const MAX_BUFFERED = 1024 * 1024
const MAX_CONNECTIONS = 32
const PER_ADDRESS = 8
const DEADLINE_MS = 5000
const FLUSH_MS = 500
const PORTS = 10

const fingerprint = (der) => createHash('sha256').update(der).digest('hex')

export const plainAddress = (address = '') => address.replace(/^::ffff:/i, '')

const str = (v, max = MAX_LINE) => typeof v === 'string' && v.length <= max
// Ids reach text Claude reads, so none can hold words
export const isId = (v) => typeof v === 'string' && /^[\w-]{1,64}$/.test(v)

const FROM_SENDER = {
  hello: (f) => isId(f.exposure) && str(f.machine),
  msg: (f) => isId(f.id) && str(f.text) && typeof f.reopen === 'boolean' && isId(f.session?.id) && str(f.session.name),
  end: (f) => isId(f.exposure) && f.by === 'sender',
}
const FROM_EXPOSER = {
  ack: (f) => isId(f.id) && ['waiting', 'delivered', 'ended', 'blocked', 'rate-limited', 'too-long', 'dropped'].includes(f.status),
  state: (f) => isId(f.exposure) && ['accepted', 'declined', 'blocked', 'unexposed'].includes(f.state) && str(f.reason),
  end: (f) => isId(f.exposure) && f.by === 'exposer',
  reply: (f) => isId(f.id) && isId(f.to) && str(f.text) && str(f.from?.name),
}

// Calls `onFrame` per known frame; anything else destroys the socket
function read(socket, shapes, onFrame) {
  let buffer = Buffer.alloc(0)
  socket.on('data', (chunk) => {
    buffer = Buffer.concat([buffer, chunk])
    for (let at; !socket.destroyed && !socket.writableEnded && (at = buffer.indexOf(10)) >= 0;) {
      const line = buffer.subarray(0, at)
      buffer = buffer.subarray(at + 1)
      let frame
      try { if (line.length <= MAX_LINE) frame = JSON.parse(line.toString('utf8')) } catch { /* refused below */ }
      // Never logged: a parse error quotes the text
      try {
        if (!frame || typeof frame.t !== 'string' || !Object.hasOwn(shapes, frame.t) || !shapes[frame.t](frame) || onFrame(frame) === false) socket.destroy()
      } catch { socket.destroy() }
    }
    if (buffer.length > MAX_LINE) socket.destroy()
  })
}

function connection(socket) {
  // A peer that vanished without a FIN would otherwise hold its slot for good
  socket.setKeepAlive(true, 30_000)
  return {
    write(frame) {
      if (socket.destroyed || socket.writableEnded) return false
      // A peer that never reads must not fill memory
      if (socket.writableLength > MAX_BUFFERED) {
        socket.destroy()
        return false
      }
      socket.write(`${JSON.stringify(frame)}\n`)
      return true
    },
    // Flushes what is written, and settles even if the peer never answers
    end: () => new Promise((resolve) => {
      if (socket.closed) return resolve()
      const timer = setTimeout(() => socket.destroy(), FLUSH_MS)
      socket.once('close', () => {
        clearTimeout(timer)
        resolve()
      })
      socket.end()
    }),
    destroy: () => socket.destroy(),
  }
}

// `accept(connection, fp, host)` answers { frame(f), has(), close() } for each client with a certificate
export async function listen({ identity, port, clock, accept, note }) {
  const raws = new Set()
  const open = new Set()
  const deadlines = new Map()
  const hosts = new Map()
  const at = (s) => `${s.remoteAddress}:${s.remotePort}`
  const server = createServer({ key: identity.keyPem, cert: identity.certPem, requestCert: true, rejectUnauthorized: false, minVersion: 'TLSv1.3' })
  server.maxConnections = MAX_CONNECTIONS
  server.on('drop', () => note('none', 'connection limit'))
  server.on('connection', (raw) => {
    raw.on('error', () => {})
    const host = plainAddress(raw.remoteAddress)
    const held = hosts.get(host) ?? 0
    if (held >= PER_ADDRESS) {
      note(host, 'connection limit')
      return raw.destroy()
    }
    hosts.set(host, held + 1)
    const key = at(raw)
    raws.add(raw)
    // Covers the handshake and the first frame together
    deadlines.set(key, clock.after(DEADLINE_MS, () => raw.destroy()))
    raw.once('close', () => {
      if (hosts.get(host) > 1) hosts.set(host, hosts.get(host) - 1)
      else hosts.delete(host)
      raws.delete(raw)
      deadlines.get(key)?.()
      deadlines.delete(key)
    })
  })
  server.on('tlsClientError', (_, socket) => socket.destroy())
  server.on('secureConnection', (socket) => {
    socket.on('error', () => {})
    const key = at(socket)
    // Not getPeerCertificate: it leaks memory before Node 24.12.0 (CVE-2025-59464)
    const der = socket.getPeerX509Certificate()?.raw
    if (!der) {
      note('none', 'refused: no certificate')
      return socket.destroy()
    }
    const conn = connection(socket)
    const fp = fingerprint(der)
    const handler = accept(conn, fp, plainAddress(socket.remoteAddress))
    let cancel
    open.add(conn)
    socket.once('close', () => {
      open.delete(conn)
      cancel?.()
      handler.close()
    })
    read(socket, FROM_SENDER, (frame) => {
      const first = deadlines.get(key)
      if (handler.frame(frame) === false) return false
      if (first) {
        first()
        deadlines.delete(key)
        // Repeated, so a Decline, Block or End frees the slot too
        cancel = clock.every(DEADLINE_MS, () => { if (!handler.has()) socket.destroy() })
      }
    })
  })

  const listening = (p) => new Promise((resolve, reject) => {
    const fail = (err) => {
      server.off('listening', done)
      reject(err)
    }
    const done = () => {
      server.off('error', fail)
      resolve()
    }
    server.once('error', fail).once('listening', done).listen(p, '0.0.0.0')
  })
  for (let p = port; ; p++) {
    try {
      await listening(p)
      break
    } catch (err) {
      if (err.code !== 'EADDRINUSE' || p >= port + PORTS - 1) throw err
    }
  }
  server.on('error', () => {})

  return {
    port: server.address().port,
    async close() {
      server.close()
      await Promise.all([...open].map((conn) => conn.end()))
      for (const raw of raws) raw.destroy()
    },
  }
}

// Dials `peer`, checks its fingerprint, and only then writes. Answers the connection.
export function send(peer, frames, { identity, clock, note = () => {}, onMismatch = () => {}, onFrame = () => {}, onClose = () => {} }) {
  return new Promise((resolve, reject) => {
    const socket = connect({ host: peer.addr, port: peer.port, key: identity.keyPem, cert: identity.certPem, minVersion: 'TLSv1.3', rejectUnauthorized: false, checkServerIdentity: () => undefined })
    const cancel = clock?.after(DEADLINE_MS, () => socket.destroy())
    socket.on('error', () => {})
    socket.once('close', () => {
      cancel?.()
      reject(new Error('unreachable'))
    })
    socket.once('secureConnect', () => {
      cancel?.()
      const der = socket.getPeerX509Certificate()?.raw
      if (!der || fingerprint(der) !== peer.fp) {
        note(peer.fp, 'refused: certificate does not match')
        onMismatch()
        return socket.destroy()
      }
      const conn = connection(socket)
      socket.once('close', () => onClose(conn))
      read(socket, FROM_EXPOSER, onFrame)
      for (const frame of frames) conn.write(frame)
      resolve(conn)
    })
  })
}

export const backoffMs = (attempt) => Math.min(1000 * 2 ** attempt, 30_000)

export class Redialer {
  #attempt = 0
  #turn = 0
  #cancel

  constructor({ dial, clock }) {
    Object.assign(this, { dial, clock })
  }

  onDrop(state, now) {
    this.cancel()
    if (state !== 'pending' && state !== 'accepted') return
    const turn = this.#turn
    const wait = backoffMs(this.#attempt++)
    this.#cancel = this.clock.after(wait, async () => {
      const up = await this.dial().catch(() => false)
      if (turn !== this.#turn) return
      if (!up) this.onDrop(state, now + wait)
    })
  }

  onConnected() { this.#attempt = 0 }

  cancel() {
    this.#turn++
    this.#cancel?.()
    this.#cancel = null
  }
}
