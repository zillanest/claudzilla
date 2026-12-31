// Envoy helper: the network side of the plugin.
import { execFileSync, spawn } from 'node:child_process'
import { X509Certificate, createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'
import { createSocket } from 'node:dgram'
import { chmodSync, existsSync, linkSync, lstatSync, mkdirSync, mkdtempSync, openSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { hostname } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Exposer, Sender, cut, limiter, tooLong } from './conversations.mjs'
import { Redialer, isId, listen, send } from './transport.mjs'

export { send, backoffMs, Redialer } from './transport.mjs'

// The system's per-user folder, the same for every session, whatever its environment says
function userDir(mac, uid) {
  if (!mac) return existsSync(`/run/user/${uid}`) ? `/run/user/${uid}` : undefined
  try { return execFileSync('getconf', ['DARWIN_USER_TEMP_DIR'], { encoding: 'utf8', stdio: 'pipe' }).trim() } catch { return undefined }
}

export function paths(env = process.env, platform = process.platform, uid = process.getuid(), systemDir = userDir) {
  const home = env.CLAUDZILLA_ENVOY_HOME
  const mac = platform === 'darwin'
  const base = home ? undefined : systemDir(mac, uid) || (mac ? env.TMPDIR : undefined)
  const runtime = home ? join(home, 'runtime') : base ? join(base, 'claudzilla-envoy') : `/tmp/claudzilla-envoy-${uid}`
  const state = home
    ? join(home, 'state')
    : mac
      ? join(env.HOME, 'Library/Application Support/claudzilla/envoy')
      : join(env.XDG_STATE_HOME || join(env.HOME, '.local/state'), 'claudzilla/envoy')
  return {
    runtime,
    state,
    control: join(runtime, 'control.json'),
    lock: join(runtime, 'helper.lock'),
    log: join(state, 'helper.log'),
    identity: join(state, 'identity'),
    lastSeen: join(state, 'last-seen.json'),
    lastWritten: join(state, 'last-written.json'),
  }
}

export function ensureIdentity(stateDir) {
  const dir = join(stateDir, 'identity')
  mkdirSync(stateDir, { recursive: true, mode: 0o700 })
  chmodSync(stateDir, 0o700)
  if (!existsSync(join(dir, 'cert.pem'))) createIdentity(stateDir, dir)
  const keyPem = readFileSync(join(dir, 'key.pem'), 'utf8')
  const certPem = readFileSync(join(dir, 'cert.pem'), 'utf8')
  const fingerprint = createHash('sha256').update(new X509Certificate(certPem).raw).digest('hex')
  return { fingerprint, keyPem, certPem }
}

// Built aside and renamed, so a second process never sees half a pair
function createIdentity(stateDir, dir) {
  const tmp = mkdtempSync(join(stateDir, 'identity-'))
  try {
    const key = join(tmp, 'key.pem')
    const openssl = (...args) => execFileSync('openssl', args, { stdio: 'pipe' })
    openssl('ecparam', '-genkey', '-name', 'prime256v1', '-out', key)
    chmodSync(key, 0o600)
    openssl('req', '-new', '-x509', '-key', key, '-subj', '/CN=envoy', '-days', '3650', '-out', join(tmp, 'cert.pem'))
    renameSync(tmp, dir)
  } catch (err) {
    if (err.code !== 'ENOTEMPTY' && err.code !== 'EEXIST') throw err
  } finally {
    rmSync(tmp, { recursive: true, force: true })
  }
}

const MAX_ANNOUNCE = 1200
const MAX_PEERS = 256
const PEERS_PER_ADDRESS = 8
const PEER_TTL = 10_000

const named = (sessions) => sessions.filter((s) => isId(s?.id)).map((s) => ({ id: s.id, name: cut(s.name) }))

export function encodeAnnounce({ machine, fp, port, sessions }) {
  const ann = { v: 1, app: 'envoy', machine: cut(machine), fp, port, sessions: named(sessions) }
  let buf = Buffer.from(JSON.stringify(ann))
  while (buf.length > MAX_ANNOUNCE && ann.sessions.pop()) buf = Buffer.from(JSON.stringify(ann))
  return buf
}

export function parseAnnounce(buf) {
  if (buf.length > MAX_ANNOUNCE) return null
  let a
  try { a = JSON.parse(buf.toString('utf8')) } catch { return null }
  if (a?.v !== 1 || a.app !== 'envoy' || typeof a.machine !== 'string' || !Array.isArray(a.sessions)) return null
  if (!Number.isInteger(a.port) || a.port < 1 || a.port > 65535) return null
  if (typeof a.fp !== 'string' || !/^[0-9a-f]{64}$/.test(a.fp)) return null
  return { machine: cut(a.machine), fp: a.fp, port: a.port, sessions: named(a.sessions) }
}

export class PeerTable {
  #peers = new Map()

  update(ann, address, now) {
    if (this.#isFull(ann.fp, address)) this.live(now)
    if (this.#isFull(ann.fp, address)) return
    // A fingerprint is public, so another address can't take a live entry over
    const known = this.#peers.get(ann.fp)
    if (known && known.address !== address && now - known.seen < PEER_TTL) return
    this.#peers.set(ann.fp, { ...ann, address, seen: now })
  }

  drop(fp, address) {
    if (this.#peers.get(fp)?.address === address) this.#peers.delete(fp)
  }

  // Counted by address too, since a certificate costs nothing
  #isFull(fp, address) {
    const known = this.#peers.get(fp)
    if (known?.address === address) return false
    return (!known && this.#peers.size >= MAX_PEERS) || [...this.#peers.values()].filter((peer) => peer.address === address).length >= PEERS_PER_ADDRESS
  }

  live(now) {
    for (const [fp, peer] of this.#peers) if (now - peer.seen >= PEER_TTL) this.#peers.delete(fp)
    return [...this.#peers.values()]
  }
}

// From the files, so a change can't miss it
const VERSION = ['helper', 'conversations', 'transport'].reduce((hash, name) => hash.update(readFileSync(new URL(`${name}.mjs`, import.meta.url))), createHash('sha256')).digest('hex').slice(0, 16)
const TLS_PORT = 53781
const SILENT_MS = 180_000
const EVENT_TTL = 60_000
const MAX_BODY = 128 * 1024
const MCAST = '239.255.71.53:53771'
const ANNOUNCE_MS = 3000
const REJOIN_MS = 30_000
const MODAL_MS = 300_000
const MAX_SEEN = 256
const MAX_POSED = 4096
const REFUSE_MS = 5000
const ACK_MS = 5000
const NOTES_PER_MINUTE = 60

const digest = (s) => createHash('sha256').update(s).digest()
const log = (err) => console.error(`envoy: ${err.message}`)
const timer = (set, clear) => (ms, fn) => {
  const handle = set(fn, ms)
  return () => clear(handle)
}
const realClock = { after: timer(setTimeout, clearTimeout), every: timer(setInterval, clearInterval) }

class HttpError extends Error {
  constructor(status, message) {
    super(message)
    this.status = status
  }
}

function ownDir(dir) {
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  const stat = lstatSync(dir)
  if (stat.isSymbolicLink()) throw new Error(`unsafe folder, a symlink: ${dir}`)
  if (stat.uid !== process.getuid()) throw new Error(`unsafe folder, owned by another user: ${dir}`)
  chmodSync(dir, 0o700)
}

const read = (file) => {
  try { return readFileSync(file, 'utf8') } catch (err) { if (err.code === 'ENOENT') return null; throw err }
}

// shortcut: a reused pid reads as alive and blocks until reboot; compare process start times if that happens
function alive(pid) {
  if (!(Number(pid) > 0)) return false
  try { process.kill(Number(pid), 0); return true } catch (err) { return err.code === 'EPERM' }
}

// A live lock is never moved. Linking a written file means the lock is never seen empty.
export function acquire(file) {
  const temp = `${file}.${process.pid}.${randomUUID()}`
  writeFileSync(temp, String(process.pid), { flag: 'wx', mode: 0o600 })
  try {
    for (;;) {
      try { linkSync(temp, file); return true } catch (err) { if (err.code !== 'EEXIST') throw err }
      const held = read(file)
      if (held === null) continue
      if (alive(held)) return false
      // Only the holder of this guard may replace the lock of dead pid `held`
      const guard = `${file}.${held}`
      if (!acquire(guard)) return false
      try {
        if (read(file) !== held) return false
        renameSync(temp, file)
        return true
      } finally {
        rmSync(guard, { force: true })
      }
    }
  } finally {
    rmSync(temp, { force: true })
  }
}

// Names drawn alike share a key: `›` goes before ANSI, as in sanitizeName, then all that draws nothing, brackets and long hex runs
const ANSI = /\u001b(?:\[[0-?]*[ -\/]*[@-~]|\][^\u0007\u001b]*(?:\u0007|\u001b\\)|[ -\/]*[0-~])/g
const seenKey = (machine) => machine.replace(/\u203a/g, '').replace(ANSI, '').replace(/\ufeff|(?!\s)[\p{C}\p{Default_Ignorable_Code_Point}\u2800\p{Ps}\p{Pe}]/gu, '').replace(/\p{Hex_Digit}{16,}|\s/gu, '').normalize('NFC')

function lastSeen(file) {
  let saved = []
  try { saved = Object.entries(JSON.parse(readFileSync(file, 'utf8'))) } catch { /* none yet */ }
  const names = new Map(saved.slice(-MAX_SEEN))
  return {
    get: (machine) => names.get(seenKey(machine)),
    set(machine, fp) {
      names.delete(seenKey(machine))
      names.set(seenKey(machine), fp)
      if (names.size > MAX_SEEN) names.delete(names.keys().next().value)
      const temp = `${file}.${randomUUID()}`
      // The Accept or the send already happened; only the next warning is lost
      try {
        writeFileSync(temp, JSON.stringify(Object.fromEntries(names)), { mode: 0o600 })
        renameSync(temp, file)
      } catch (err) {
        rmSync(temp, { force: true })
        log(err)
      }
    },
  }
}

async function readJson(req) {
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size <= MAX_BODY) chunks.push(chunk)
  }
  if (size > MAX_BODY) throw new HttpError(413, 'body too large')
  let body
  try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')) } catch { /* refused below */ }
  if (!body || typeof body !== 'object') throw new HttpError(400, 'bad json')
  return body
}

// `error` stays set while the group is out of reach: the helper still serves local calls
function joinGroup(address, clock, onMessage) {
  const [group, port] = address.split(':')
  const socket = createSocket({ type: 'udp4', reuseAddr: true })
  let error = null
  let logged
  const report = (err) => {
    if (err.message !== logged) log(err)
    logged = err.message
  }
  // Re-added on a timer: retries a failed join and follows a change of network
  const rejoin = () => {
    try { socket.dropMembership(group) } catch { /* not joined */ }
    try {
      socket.addMembership(group)
      error = null
    } catch (err) {
      error = err.message
      report(err)
    }
  }
  return new Promise((resolve) => {
    const fail = (err) => {
      report(err)
      socket.close()
      resolve({ error: err.message })
    }
    socket.once('error', fail)
    socket.on('message', onMessage)
    socket.bind(Number(port), () => {
      try {
        socket.setMulticastTTL(1)
        socket.setMulticastLoopback(true)
      } catch (err) { return fail(err) }
      socket.off('error', fail).on('error', report)
      rejoin()
      const stop = clock.every(REJOIN_MS, rejoin)
      resolve({
        get error() { return error },
        send: (buf) => socket.send(buf, Number(port), group, (err) => err && report(err)),
        close: () => {
          stop()
          socket.close()
        },
      })
    })
  })
}

export async function serve({ env = process.env, paths: p = paths(env), now = Date.now, clock = realClock, onExposure } = {}) {
  ownDir(p.runtime)
  ownDir(p.state)
  if (!acquire(p.lock)) throw new Error('locked')
  const release = () => { if (read(p.lock) === String(process.pid)) rmSync(p.lock, { force: true }) }

  const token = randomBytes(32).toString('hex')
  const bearer = digest(`Bearer ${token}`)
  const firstPort = Number(env.CLAUDZILLA_ENVOY_PORT) || TLS_PORT
  let tlsPort = firstPort
  const sessions = new Map()
  const peers = new PeerTable()
  // Fingerprint to the taken name it was listed under, as it can announce another name before the send
  const posed = new Map()
  let fp, identity, tls, server, multicast, stopIdle, stopAnnounce, stopTick, seen, written, closing, done
  const closed = new Promise((resolve) => { done = resolve })

  const exposed = () => [...sessions.values()].filter((s) => s.exposure)
  const machine = hostname().replace(/\.local$/, '')
  const announce = () => {
    const list = exposed().map((s) => ({ id: s.exposure, name: s.name }))
    if (list.length) multicast.send?.(encodeAnnounce({ machine, fp, port: tlsPort, sessions: list }))
  }
  // The timer starts only after onExposure, so an announced port is already open
  const announcing = () => {
    if (start && !stopAnnounce) stopAnnounce = clock.every(ANNOUNCE_MS, announce)
    if (!start) {
      stopAnnounce?.()
      stopAnnounce = null
    }
  }

  let start = null
  let chain = Promise.resolve()
  const run = (count) => {
    const result = chain.then(() => listening(count)).then(announcing)
    chain = result.catch(() => {})
    return result
  }
  const sync = () => {
    if (exposed().length) {
      if (!start) {
        const attempt = run(1).catch((err) => {
          // A newer start owns the exposures if this one was already stopped
          if (start === attempt) {
            start = null
            for (const s of sessions.values()) s.exposure = null
          }
          throw err
        })
        start = attempt
      }
      return start
    }
    if (!start) return chain
    start = null
    return run(0)
  }

  // Takes back what the mod has not fetched: after a stop, nothing more reaches Claude
  const withdraw = (s, peer, type = 'deliver') => {
    s.events = s.events.filter(({ event }) => event.type !== type || (peer !== undefined && event.peer !== peer))
  }
  // An ended conversation takes its unread replies with it, in every session that wrote
  const withdrawReplies = (key) => {
    for (const s of sessions.values()) withdraw(s, key, 'reply')
  }

  const unexpose = (s) => {
    for (const [id, other] of sessions) if (other === s) exposer.remove(id)
    withdraw(s)
    // Ended after the `unexposed` frames are written
    for (const [key, conn] of inbound) if (s.exposure && key.endsWith(`/${s.exposure}`)) conn.end()
    s.exposure = null
    // With others still exposed there is nothing to wait for
    return exposed().length ? chain : sync()
  }
  const drop = (id) => {
    const s = sessions.get(id)
    s.cancel()
    const done = unexpose(s)
    leave(id)
    sessions.delete(id)
    return done
  }

  // Events are in time order, so only the expired front is looked at
  const prune = (s) => {
    const at = now()
    let old = 0
    while (old < s.events.length && at - s.events[old].at >= EVENT_TTL) old++
    if (old) s.events.splice(0, old)
  }
  const emit = (id, event) => {
    const s = sessions.get(id)
    if (!s) return
    prune(s)
    s.events.push({ at: now(), event: { seq: ++s.seq, ...event } })
  }

  // Once a minute per fingerprint and 60 a minute in all, so a stranger cannot fill the log
  const once = limiter(1)
  const inAll = limiter(NOTES_PER_MINUTE)
  const note = (from, what) => {
    if (!once(from, now()) || !inAll('', now())) return
    // A fingerprint is cut short; an address is kept whole, to name the host
    console.error(`envoy: ${what} (${/^[0-9a-f]{64}$/.test(from) ? from.slice(0, 8) : from})`)
  }

  // Keyed `fp/exposure`: connections accepted here, and links dialled from here
  const inbound = new Map()
  const links = new Map()
  const exposer = new Exposer({
    push: (key, frame) => inbound.get(key)?.write(frame) ?? false,
    emit,
    modalMs: Number(env.CLAUDZILLA_ENVOY_MODAL_MS) || MODAL_MS,
    seen: (name) => seen.get(name),
    onLimit: note,
  })
  const sender = new Sender({ push: (key, frame) => links.get(key)?.conn?.write(frame) ?? false, emit, onLimit: note })

  const listening = async (count) => {
    if (onExposure) return onExposure(count)
    if (count) return startTls()
    return stopTls()
  }
  const startTls = async () => {
    tls = await listen({ identity, port: firstPort, clock, note, accept })
    tlsPort = tls.port
  }
  const stopTls = async () => {
    const open = tls
    tls = null
    await open?.close()
  }

  // The fingerprint is the certificate's; nothing in a frame can name one
  const accept = (conn, from, host) => {
    let key, exposure, machine
    const owner = () => [...sessions].find(([, s]) => s.exposure === exposure)?.[0]
    return {
      has: () => exposer.has(key),
      frame(f) {
        if (f.t === 'hello') {
          if (key) return false
          exposure = f.exposure
          machine = cut(f.machine)
          key = `${from}/${exposure}`
          if (!owner()) {
            conn.write({ t: 'state', exposure, state: 'unexposed', reason: '' })
            conn.end()
            return
          }
          inbound.get(key)?.destroy()
          inbound.set(key, conn)
          exposer.hello(key)
          return
        }
        const session = key && owner()
        if (!session) return false
        if (f.t === 'msg') exposer.message({ session, fp: from, exposure, machine, host }, f, now())
        else if (f.exposure === exposure) exposer.senderEnd(key, now())
        else return false
      },
      close() {
        if (inbound.get(key) === conn) inbound.delete(key)
      },
    }
  }

  const newest = (from) => peers.live(now()).find((peer) => peer.fp === from)
  const live = (state) => state === 'pending' || state === 'accepted'
  const settle = (link, status) => {
    for (const done of link.acks.values()) done(status)
  }

  const linkTo = (key) => {
    let link = links.get(key)
    if (link) return link
    const [from, exposure] = key.split('/')
    link = { conn: null, dialing: null, acks: new Map() }
    link.open = async () => {
      const peer = newest(from)
      if (!peer || closing) return false
      try {
        const conn = await send({ addr: peer.address, port: peer.port, fp: from }, [{ t: 'hello', exposure, machine }], {
          identity,
          clock,
          note,
          onMismatch: () => peers.drop(from, peer.address),
          onFrame: (f) => {
            // A frame speaks only for the exposure this link was dialled for
            if ('exposure' in f && f.exposure !== exposure) return false
            // An ack nobody waits for is late or made up. `dropped` names an earlier held message and only notes it.
            if (f.t === 'ack' && f.status !== 'dropped' && !link.acks.has(f.id)) return
            const before = sender.state(key)
            sender.frame(key, f, now())
            const after = sender.state(key)
            if (f.status === 'ended' || (after !== before && !live(after))) withdrawReplies(key)
            if (f.t === 'ack') link.acks.get(f.id)?.(f.status)
          },
          onClose: (conn) => {
            if (link.conn !== conn) return
            link.conn = null
            // What was written may have arrived
            settle(link, 'unconfirmed')
            if (!closing) link.redialer.onDrop(sender.state(key), now())
          },
        })
        // An End made during this dial still has to be told
        if (closing && sender.state(key) !== 'ended') {
          conn.destroy()
          return false
        }
        link.conn = conn
        link.redialer.cancel()
        link.redialer.onConnected()
        return true
      } catch {
        return false
      }
    }
    // One dial at a time, shared by every caller
    link.dial = () => link.conn ? Promise.resolve(true) : link.dialing ||= link.open().finally(() => { link.dialing = null })
    link.redialer = new Redialer({ clock, dial: link.dial })
    links.set(key, link)
    return link
  }

  const hangUp = async (key) => {
    const link = links.get(key)
    if (!link) return
    link.redialer.cancel()
    if (link.dialing) {
      await link.dialing
      // A send since then has reopened it
      if (sender.state(key) !== 'ended') return
      // A next helper may hold the conversation by now, and this End would close it
      const holder = closing && read(p.lock)
      if (holder && holder !== String(process.pid)) return link.conn?.destroy()
      link.conn?.write({ t: 'end', exposure: key.split('/')[1], by: 'sender' })
    }
    await link.conn?.end()
  }
  const leave = (id) => {
    for (const key of sender.leave(id)) hangUp(key)
  }
  const forget = () => {
    for (const id of sessions.keys()) {
      exposer.remove(id)
      leave(id)
    }
  }

  // `to` is `fp/exposure`, or a bare exposure id that one machine alone announces
  const lookup = (to) => {
    const [first, second, ...rest] = to.split('/')
    if (rest.length || !first) return { status: 'unknown-peer' }
    const known = new Map()
    for (const peer of peers.live(now())) {
      for (const e of peer.sessions) known.set(`${peer.fp}/${e.id}`, { fp: peer.fp, exposure: e.id, machine: peer.machine, name: e.name })
    }
    for (const [key, link] of links) {
      const record = link.conn && sender.get(key)
      if (record && !known.has(key)) known.set(key, record)
    }
    const found = [...known.values()].filter((t) => second === undefined ? t.exposure === first : t.fp === first && t.exposure === second)
    // A record may hold a bare id under a machine that no longer announces it
    const elsewhere = second === undefined && found.length && [...links.keys()].some((key) => sender.get(key) && key.endsWith(`/${first}`) && !found.some((t) => key === `${t.fp}/${t.exposure}`))
    if (elsewhere) return { status: 'ambiguous-id' }
    if (found.length === 1) return { target: found[0] }
    if (found.length) return { status: 'ambiguous-id' }
    // An open record whose machine stopped announcing is offline, not unknown
    return { status: sender.get(to) ? 'offline' : 'unknown-peer' }
  }

  const taken = (machine, own) => ![undefined, own].includes(written.get(machine))
  const listed = () => {
    const live = peers.live(now())
    for (const peer of live) {
      if (!taken(peer.machine, peer.fp)) continue
      posed.delete(peer.fp)
      posed.set(peer.fp, peer.machine)
      if (posed.size > MAX_POSED) posed.delete(posed.keys().next().value)
    }
    return live
  }

  const write = async (session, to, text) => {
    const { target, status } = lookup(to)
    if (!target) return { status }
    if (tooLong(text)) return { status: 'too-long' }
    const key = `${target.fp}/${target.exposure}`
    if (sender.plan(key).blocked) return { status: 'blocked' }
    // Refused for a while, so a second call in the same message fails too and Claude asks the user
    const { warned } = sessions.get(session)
    const refused = [target.machine, posed.get(target.fp) ?? target.machine].some((name) => {
      if (!taken(name, target.fp)) return false
      const mark = `${target.fp}/${seenKey(name)}`
      if (!warned.has(mark)) warned.set(mark, now())
      return now() - warned.get(mark) < REFUSE_MS
    })
    if (refused) return { status: 'new-fingerprint', peer: key }
    const link = linkTo(key)
    const ends = sender.get(key)?.ends
    const up = await link.dial()
    if (sender.get(key)?.ends !== ends) return { status: 'cancelled', peer: key }
    if (!up || !sessions.has(session)) {
      if (!sender.get(key) && !link.dialing) links.delete(key)
      return { status: 'offline' }
    }
    const { reopen } = sender.plan(key)
    const id = randomUUID()
    return new Promise((done) => {
      const finish = (result) => {
        cancel()
        link.acks.delete(id)
        // The key, as `to` may be a bare exposure id
        done({ status: result, peer: key })
      }
      // No ack: the connection may be dead, so drop it and let it be redialled
      const cancel = clock.after(ACK_MS, () => {
        finish('unconfirmed')
        link.conn?.destroy()
      })
      link.acks.set(id, finish)
      if (!link.conn?.write({ t: 'msg', id, text, reopen, session: { id: session, name: sessions.get(session).name } })) return finish('offline')
      // Recorded only once written; no answer can be read before this runs
      sender.sent(key, target, session)
      if (written.get(target.machine) !== target.fp) written.set(target.machine, target.fp)
    })
  }

  const reply = (session, to, text) => {
    const [from, exposure, sid, ...rest] = to.split('/')
    const s = sessions.get(session)
    if (rest.length || !s.exposure || exposure !== s.exposure) return { status: 'unknown-peer' }
    const peer = `${from}/${exposure}`
    return { status: exposer.reply(session, peer, { to: sid, id: randomUUID(), text, name: s.name }), peer }
  }

  const close = () => closing ||= (async () => {
    server.close()
    server.closeAllConnections()
    stopIdle()
    stopTick()
    forget()
    for (const s of sessions.values()) s.cancel()
    sessions.clear()
    const hungUp = Promise.all([sync().catch(log), ...[...links.keys()].map(hangUp)])
    // Freed before the links are waited for: a hung dial must not keep the next helper out
    stopAnnounce?.()
    multicast.close?.()
    if (read(p.control)?.includes(token)) rmSync(p.control, { force: true })
    release()
    await hungUp
    done()
  })()
  const armIdle = () => {
    stopIdle?.()
    stopIdle = clock.after(SILENT_MS, close)
  }

  const checkin = ({ session, secret, name }) => {
    if (typeof session !== 'string' || !session || typeof secret !== 'string' || !secret) throw new HttpError(403, 'forbidden')
    let s = sessions.get(session)
    if (s && !timingSafeEqual(digest(secret), s.secret)) throw new HttpError(403, 'forbidden')
    if (!s) sessions.set(session, s = { secret: digest(secret), name: '', exposure: null, seq: now(), events: [], warned: new Map(), cancel: () => {} })
    if (typeof name === 'string') s.name = name
    s.cancel()
    s.cancel = clock.after(SILENT_MS, () => drop(session).catch(log))
    armIdle()
    return { ok: true, exposure: s.exposure, modal: exposer.modal(session) }
  }

  const authed = ({ session, secret }) => {
    const s = sessions.get(session)
    if (!s || typeof secret !== 'string' || !timingSafeEqual(digest(secret), s.secret)) throw new HttpError(403, 'forbidden')
    return s
  }
  // Answers the peer's state after the change, from the first store holding it for this session
  const trust = (change, stores = [exposer]) => (body) => {
    const s = authed(body)
    const peer = String(body.peer)
    change(body.session, peer, s, body)
    const record = stores.flatMap((store) => store.list(body.session)).find((r) => r.peer === peer)
    return { ok: true, state: record?.state ?? null }
  }

  const routes = {
    'GET /health': () => ({ pid: process.pid, version: VERSION, fp, tlsPort, exposures: exposed().length, multicast: multicast.error }),
    'GET /peers': () => ({
      peers: listed().map((peer) => ({
        fp: peer.fp,
        machine: peer.machine,
        addr: peer.address,
        port: peer.port,
        exposures: peer.sessions.map((e) => ({ ...e, state: sender.state(`${peer.fp}/${e.id}`) ?? 'none' })),
      })),
    }),
    'GET /conversations': (query) => {
      authed(query)
      return { exposer: exposer.list(query.session), sender: sender.list(query.session) }
    },
    'POST /checkin': checkin,
    'POST /expose': async (body) => {
      const s = authed(body)
      const exposure = s.exposure ||= randomUUID()
      await sync()
      return { exposure, fp, ...(multicast.error && { error: multicast.error }) }
    },
    'POST /hide': async (body) => {
      const s = authed(body)
      await (body.leave === true ? drop(body.session) : unexpose(s))
      return { ok: true }
    },
    'POST /accept': trust((session, peer, s, { request }) => {
      const accepted = exposer.accept(session, peer, now(), request)
      if (accepted) seen.set(accepted.machine, accepted.fp)
    }),
    'POST /decline': trust((session, peer, s, { request }) => exposer.decline(session, peer, now(), request)),
    'POST /block': trust((session, peer, s, { machine }) => {
      const [from, exposure, ...rest] = peer.split('/')
      const gone = /^[0-9a-f]{64}$/.test(from) && exposure === s.exposure && !rest.length
        ? { fp: from, exposure, machine: cut(machine) }
        : undefined
      exposer.block(session, peer, now(), gone)
      withdraw(s, peer)
    }),
    'POST /end': trust((session, peer, s) => {
      exposer.end(session, peer)
      // A message already acked `delivered` can be lost here, which is accepted
      withdraw(s, peer)
      sender.end(session, peer)
      if (sender.get(peer)?.state === 'ended') {
        withdrawReplies(peer)
        hangUp(peer)
      }
    }, [exposer, sender]),
    'POST /send': async (body) => {
      authed(body)
      const { session, to, text } = body
      if (typeof to !== 'string' || typeof text !== 'string') throw new HttpError(400, 'to and text are strings')
      return to.split('/').length === 3 ? reply(session, to, text) : write(session, to, text)
    },
    'POST /events': (body) => {
      const s = authed(body)
      prune(s)
      return { events: s.events.map((e) => e.event).filter((e) => e.seq > (Number(body.after) || 0)) }
    },
    'POST /shutdown': (body, res) => {
      authed(body)
      res.once('close', close)
      return { ok: true }
    },
  }

  const handle = async (req, res) => {
    // Serialised first, so a throw still has unsent headers to answer 500 with
    const reply = (status, body) => {
      const text = JSON.stringify(body)
      res.writeHead(status, { 'content-type': 'application/json' }).end(text)
    }
    try {
      if (!timingSafeEqual(digest(req.headers.authorization ?? ''), bearer)) return reply(401, { error: 'unauthorized' })
      const url = new URL(req.url, 'http://localhost')
      const route = routes[`${req.method} ${url.pathname}`]
      if (!route) return reply(404, { error: 'not found' })
      const input = req.method === 'POST'
        ? await readJson(req)
        : { session: url.searchParams.get('session'), secret: req.headers['x-envoy-secret'] }
      reply(200, await route(input, res))
    } catch (err) {
      if (!err.status) log(err)
      reply(err.status ?? 500, { error: err.status ? err.message : 'internal error' })
    }
  }

  try {
    identity = ensureIdentity(p.state)
    fp = identity.fingerprint
    seen = lastSeen(p.lastSeen)
    // Apart from `seen`: a send must not silence the Accept window's warning
    written = lastSeen(p.lastWritten)
    multicast = await joinGroup(env.CLAUDZILLA_ENVOY_MCAST || MCAST, clock, (msg, from) => {
      const ann = parseAnnounce(msg)
      if (ann && ann.fp !== fp) peers.update(ann, from.address, now())
    })
    server = createServer(handle)
    await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve))
    const temp = `${p.control}.${randomUUID()}`
    writeFileSync(temp, JSON.stringify({ port: server.address().port, token, pid: process.pid }), { mode: 0o600 })
    renameSync(temp, p.control)
  } catch (err) {
    server?.close()
    multicast?.close?.()
    release()
    throw err
  }
  armIdle()
  stopTick = clock.every(1000, () => exposer.tick(now()))
  return { port: server.address().port, get multicast() { return multicast.error }, close, closed, emit, exposer, sender, peers }
}

const ENV = ['PATH', 'HOME', 'TMPDIR', 'LANG', 'XDG_STATE_HOME']

// The helper faces the network and outlives the session, so it gets none of its keys
export const helperEnv = (env) => Object.fromEntries(Object.entries(env).filter(([k]) => ENV.includes(k) || k.startsWith('CLAUDZILLA_ENVOY_')))

// Detached, so the helper outlives the session that started it
function start() {
  const p = paths()
  ownDir(p.state)
  const out = openSync(p.log, 'a', 0o600)
  spawn(process.execPath, [fileURLToPath(import.meta.url), 'serve'], { detached: true, stdio: ['ignore', out, out], env: helperEnv(process.env) }).unref()
  // The mod names this log if no helper answers
  console.log(p.log)
}

async function main() {
  const command = process.argv[2]
  // The mod reads the path, and the version a running helper should have, from here, so the folder rules stay in one place
  if (command === 'control') {
    const p = paths()
    // Checked before the mod reads it: another user can plant a control.json in /tmp
    ownDir(p.runtime)
    return console.log(`${p.control}\n${VERSION}`)
  }
  if (command === 'start') return start()
  if (command !== 'serve') {
    console.error('usage: helper.mjs start|serve|control')
    process.exit(2)
  }
  try {
    const helper = await serve()
    process.on('SIGTERM', helper.close).on('SIGINT', helper.close)
    console.log(`envoy: started, pid ${process.pid}`)
    await helper.closed
    console.log('envoy: stopped')
    process.exit(0)
  } catch (err) {
    if (err.message === 'locked') console.error('locked')
    else log(err)
    process.exit(err.message === 'locked' ? 3 : 1)
  }
}

let entry = false
try { entry = realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url)) } catch { /* not a file entry */ }
if (entry) main()
