// The conversation records of both sides. No sockets or timers: `push(peerKey, frame)` reaches the network.

export const MAX_TEXT = 16 * 1024
const MAX_NAME = 64
const HELD_PER_SENDER = 20
const HELD_PER_EXPOSURE = 100
const MAX_SENDERS = 100
const PER_MINUTE = 30
const NEW_REQUESTS = 5
const WAITING_PER_ADDRESS = 3
const MINUTE = 60_000

// `stream` drops a character the byte limit split
export const cut = (s) => typeof s === 'string' ? new TextDecoder().decode(Buffer.from(s).subarray(0, MAX_NAME), { stream: true }) : ''
export const tooLong = (text) => Buffer.byteLength(text) > MAX_TEXT

export function limiter(max = PER_MINUTE) {
  const seen = new Map()
  let swept = 0
  const allow = (key, now) => {
    if (now - swept >= MINUTE) {
      swept = now
      for (const [k, times] of seen) if (now - times.at(-1) >= MINUTE) seen.delete(k)
    }
    const recent = (seen.get(key) ?? []).filter((at) => now - at < MINUTE)
    const ok = recent.length < max
    if (ok) recent.push(now)
    seen.set(key, recent)
    return ok
  }
  allow.size = () => seen.size
  return allow
}

// Records of the sessions exposed here, keyed `senderFp/exposure`
export class Exposer {
  #records = new Map()
  #open = new Map()
  #allow = limiter()
  #requests = limiter(NEW_REQUESTS)
  #order = 0

  constructor({ push, emit, modalMs, seen = () => undefined, onLimit = () => {} }) {
    Object.assign(this, { push, emit, modalMs, seen, onLimit })
  }

  // Whether the sender has a reason to stay connected
  has(key) {
    const state = this.#records.get(key)?.state
    return state === 'pending' || state === 'accepted'
  }

  message({ session, fp, exposure, machine, host = fp }, { id, text, reopen, session: from }, now) {
    const key = `${fp}/${exposure}`
    const ack = (status) => this.push(key, { t: 'ack', id, status })
    if (!this.#allow(key, now)) {
      this.onLimit(fp, 'rate limit')
      return ack('rate-limited')
    }
    let r = this.#records.get(key)
    if (r?.state === 'blocked') return ack('blocked')
    if (tooLong(text)) return ack('too-long')
    // Counted by address, since a certificate costs nothing
    const opens = r?.state !== 'pending' && !(r?.state === 'accepted' && !reopen)
    if (opens && [...this.#records.values()].filter((o) => o.exposure === exposure && o.state === 'pending' && o.host === host).length >= WAITING_PER_ADDRESS) {
      this.onLimit(fp, 'waiting requests')
      return ack('rate-limited')
    }
    if (opens && !this.#requests(host, now)) {
      this.onLimit(fp, 'new requests')
      return ack('rate-limited')
    }
    if (!r) this.#records.set(key, r = { key, fp, exposure, session, machine, state: 'none', held: [], senders: new Set() })
    r.untold = null
    // Not moved by a later message, or a second address would free the slot
    if (opens) r.host = host
    const sender = { id: from.id, name: cut(from.name) }
    // Re-added, so the oldest writer is the one forgotten
    r.senders.delete(sender.id)
    r.senders.add(sender.id)
    if (r.senders.size > MAX_SENDERS) r.senders.delete(r.senders.values().next().value)

    if (r.state === 'accepted' && !reopen) {
      this.#deliver(r, { id, text, from: sender })
      return ack('delivered')
    }
    const status = r.state === 'ended' && !reopen ? 'ended' : 'waiting'
    if (r.state !== 'pending') Object.assign(r, { state: 'pending', machine, order: ++this.#order })
    r.held.push({ n: ++this.#order, id, text, from: sender })
    this.#trim(r)
    this.#next(r.session, now)
    ack(status)
  }

  #trim(r) {
    if (r.held.length > HELD_PER_SENDER) this.#dropOldest(r)
    const waiting = [...this.#records.values()].filter((o) => o.exposure === r.exposure && o.held.length)
    if (waiting.reduce((sum, o) => sum + o.held.length, 0) <= HELD_PER_EXPOSURE) return
    // Never from the request on screen: its preview is what the user is judging
    const others = waiting.filter((o) => this.#open.get(o.session) !== o.key)
    if (others.length) this.#dropOldest(others.reduce((a, b) => a.held[0].n < b.held[0].n ? a : b))
  }

  #dropOldest(r) {
    const { id } = r.held.shift()
    this.onLimit(r.fp, 'held messages')
    this.push(r.key, { t: 'ack', id, status: 'dropped' })
    // Nothing left to ask about; without this, throwaway certificates grow the queue
    if (!r.held.length && this.#open.get(r.session) !== r.key) this.#records.delete(r.key)
  }

  #deliver(r, { id, text, from }) {
    this.emit(r.session, { type: 'deliver', peer: r.key, machine: r.machine, fp: r.fp, from, id, text })
  }

  // A state the sender could not be told is kept for its next hello
  #tell(r, state, reason = '') {
    const frame = state === 'ended'
      ? { t: 'end', exposure: r.exposure, by: 'exposer' }
      : { t: 'state', exposure: r.exposure, state, reason }
    r.untold = this.push(r.key, frame) ? null : frame
  }

  hello(key) {
    const r = this.#records.get(key)
    if (r?.untold && this.push(key, r.untold)) r.untold = null
  }

  modal(session) {
    const r = this.#records.get(this.#open.get(session))
    if (!r) return null
    const last = this.seen(r.machine)
    return {
      peer: r.key,
      machine: r.machine,
      fp: r.fp,
      fpChanged: last !== undefined && last !== r.fp,
      preview: r.held[0]?.text ?? '',
      held: r.held.length,
      request: r.request,
    }
  }

  #next(session, now) {
    if (this.#open.has(session)) return
    let first
    for (const r of this.#records.values()) {
      if (r.session === session && r.state === 'pending' && !(first?.order < r.order)) first = r
    }
    if (!first) return
    first.openedAt = now
    first.request = ++this.#order
    this.#open.set(session, first.key)
    this.emit(session, { type: 'modal', ...this.modal(session) })
  }

  #closeModal(r, outcome) {
    if (this.#open.get(r.session) !== r.key) return
    this.#open.delete(r.session)
    this.emit(r.session, { type: 'modal-closed', peer: r.key, outcome })
  }

  #own(session, key) {
    const r = this.#records.get(key)
    return r?.session === session ? r : undefined
  }

  // Only the request on screen: the user has not seen a queued one
  #onScreen(session, key, request) {
    const r = this.#own(session, key)
    return r?.state === 'pending' && this.#open.get(session) === key && r.request === request ? r : undefined
  }

  accept(session, key, now, request) {
    const r = this.#onScreen(session, key, request)
    if (!r) return null
    r.state = 'accepted'
    this.#closeModal(r, 'accepted')
    this.#tell(r, 'accepted')
    for (const message of r.held.splice(0)) {
      this.#deliver(r, message)
      this.push(key, { t: 'ack', id: message.id, status: 'delivered' })
    }
    this.#next(session, now)
    return { machine: r.machine, fp: r.fp }
  }

  #refuse(r, state, outcome, now, reason) {
    r.state = state
    r.held = []
    r.senders.clear()
    this.#closeModal(r, outcome)
    this.#tell(r, state, reason)
    this.#next(r.session, now)
  }

  decline(session, key, now, request) {
    const r = this.#onScreen(session, key, request)
    if (r) this.#refuse(r, 'declined', 'declined', now)
  }

  // `gone` describes a request the sender has already withdrawn, so the user's Block still lands
  block(session, key, now, gone) {
    if (gone && !this.#records.has(key)) this.#records.set(key, { ...gone, key, session, state: 'none', held: [], senders: new Set() })
    const r = this.#own(session, key)
    if (r && r.state !== 'blocked') this.#refuse(r, 'blocked', 'blocked', now)
  }

  tick(now) {
    for (const key of [...this.#open.values()]) {
      const r = this.#records.get(key)
      if (now - r.openedAt >= this.modalMs) this.#refuse(r, 'declined', 'timeout', now, 'timeout')
    }
  }

  #ended(r) {
    r.state = 'ended'
    this.emit(r.session, { type: 'notice', peer: r.key, machine: r.machine, state: 'ended', reason: '' })
  }

  end(session, key) {
    const r = this.#own(session, key)
    if (r?.state !== 'accepted') return
    this.#tell(r, 'ended')
    this.#ended(r)
  }

  senderEnd(key, now) {
    const r = this.#records.get(key)
    if (r?.state === 'accepted') return this.#ended(r)
    if (r?.state !== 'pending') return
    // A later Accept must not release what the sender has ended. Dropped, or throwaway certificates pile up.
    this.#records.delete(key)
    this.#closeModal(r, 'withdrawn')
    this.#next(r.session, now)
  }

  reply(session, key, { to, id, text, name }) {
    const r = this.#own(session, key)
    if (r?.state === 'ended') return 'ended'
    if (r?.state !== 'accepted' || !r.senders.has(to)) return 'unknown-peer'
    if (tooLong(text)) return 'too-long'
    return this.push(key, { t: 'reply', id, to, text, from: { name } }) ? 'delivered' : 'offline'
  }

  remove(session) {
    this.#open.delete(session)
    for (const r of this.#records.values()) {
      if (r.session !== session) continue
      this.#records.delete(r.key)
      this.#tell(r, 'unexposed')
    }
  }

  list(session) {
    return [...this.#records.values()]
      .filter((r) => r.session === session)
      .map(({ key, machine, fp, exposure, state }) => ({ peer: key, machine, fp, exposure, state }))
  }
}

// Records of the exposed sessions written to from here, keyed `exposerFp/exposure`
export class Sender {
  #records = new Map()
  #allow = limiter()

  constructor({ push, emit, onLimit = () => {} }) {
    Object.assign(this, { push, emit, onLimit })
  }

  get(key) { return this.#records.get(key) }
  state(key) { return this.#records.get(key)?.state }

  plan(key) {
    const r = this.#records.get(key)
    return { blocked: r?.state === 'blocked', reopen: r?.state === 'ended' || r?.reopen === true }
  }

  // Called once a connection is open, just before the message goes out
  sent(key, { fp, exposure, machine, name }, session) {
    let r = this.#records.get(key)
    const was = r?.state
    if (!r) this.#records.set(key, r = { key, fp, exposure, machine, name, state: 'pending', sessions: new Set() })
    r.was = was
    if (r.state === 'ended') {
      // Whoever ended it hears nothing more until it writes again
      r.sessions.clear()
      r.reopen = true
    }
    if (r.state === 'declined' || r.state === 'ended') r.state = 'pending'
    r.sessions.add(session)
  }

  // The exposing side drives these, so they are capped; the state changes either way
  #notice(r, now, state, reason = '') {
    if (!this.#allow(`notice ${r.key}`, now)) return
    for (const session of r.sessions) this.emit(session, { type: 'notice', peer: r.key, machine: r.machine, state, reason })
  }

  frame(key, f, now) {
    const r = this.#records.get(key)
    if (!r) return
    if (f.t === 'ack') {
      if (f.status === 'dropped') return this.#notice(r, now, 'dropped')
      // Refused unread, so the record goes back to what it was before this send
      if (f.status === 'rate-limited' && r.state === 'pending' && r.was !== 'pending') {
        if (r.was === undefined) this.#records.delete(key)
        else r.state = r.was
        return
      }
      // The message arrived, so a reopen it carried is done
      if (['waiting', 'delivered', 'ended', 'blocked'].includes(f.status)) r.reopen = false
      const next = { waiting: 'pending', ended: 'pending', delivered: 'accepted', blocked: 'blocked' }[f.status]
      // An End queued while we were away arrives before the ack of the message that asks again
      if (next && (r.state !== 'ended' || (r.byPeer && (f.status === 'ended' || f.status === 'waiting')))) r.state = next
    } else if (f.t === 'state') {
      if (f.state === 'unexposed') this.#records.delete(key)
      // After an End from here, nothing but a Block or the end of the exposure applies
      else if (r.state === f.state || (r.state === 'ended' && f.state !== 'blocked')) return
      r.state = f.state
      this.#notice(r, now, f.state, f.reason === 'timeout' ? 'timeout' : '')
    } else if (f.t === 'end') {
      if (r.state !== 'accepted' && r.state !== 'pending') return
      Object.assign(r, { state: 'ended', byPeer: true })
      this.#notice(r, now, 'ended')
    } else if (f.t === 'reply') {
      if (r.state !== 'accepted' && r.state !== 'pending') return
      if (!r.sessions.has(f.to) || tooLong(f.text)) return
      if (!this.#allow(key, now)) return this.onLimit(r.fp, 'rate limit')
      this.emit(f.to, { type: 'reply', peer: key, machine: r.machine, fp: r.fp, from: { name: cut(f.from.name) }, id: f.id, text: f.text })
    }
  }

  #end(r) {
    if (r.state === 'blocked') return
    Object.assign(r, { state: 'ended', byPeer: false })
    this.push(r.key, { t: 'end', exposure: r.exposure, by: 'sender' })
  }

  end(session, key) {
    const r = this.#records.get(key)
    if (!r?.sessions.has(session)) return
    // Counted, so a send still dialling sees an End even on a record already ended
    r.ends = (r.ends ?? 0) + 1
    if (r.state === 'pending' || r.state === 'accepted') {
      for (const other of r.sessions) if (other !== session) this.emit(other, { type: 'notice', peer: key, machine: r.machine, state: 'ended', reason: 'here' })
    }
    this.#end(r)
  }

  // Answers the keys ended because their last writer left
  leave(session) {
    const ended = []
    for (const r of this.#records.values()) {
      if (!r.sessions.delete(session) || r.sessions.size) continue
      this.#end(r)
      ended.push(r.key)
    }
    return ended
  }

  list(session) {
    return [...this.#records.values()]
      .filter((r) => r.sessions.has(session))
      .map(({ key, machine, name, state }) => ({ peer: key, machine, name, state }))
  }
}
