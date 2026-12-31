#!/usr/bin/env bash
# Envoy helper tests: plugins/envoy/hooks/helper.mjs.
#   bash tests/envoy-helper.test.sh
set -uo pipefail
set +B # bash 3.2 (macOS) brace-expands {a, b} inside the quoted js snippets
REPO="$(cd "$(dirname "$0")/.." && pwd)"
TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT
. "$REPO/tests/lib.sh"
HELPER="$REPO/plugins/envoy/hooks/helper.mjs"

js() { HELPER="$HELPER" TMP="$TMP" node --input-type=module -e "const m = await import(process.env.HELPER); const fs = await import('node:fs'); const T = process.env.TMP; const out = (v) => console.log(JSON.stringify(v)); $1"; }

NONE="() => undefined"
check_eq "paths: Linux takes the uid's folder, and state from XDG" '["/run/user/7/claudzilla-envoy","/s/claudzilla/envoy"]' "$(js "const p = m.paths({ XDG_RUNTIME_DIR: '/run/u', TMPDIR: '/t', XDG_STATE_HOME: '/s', HOME: '/h' }, 'linux', 7, () => '/run/user/7'); out([p.runtime, p.state])")"
check_eq "paths: Linux fallbacks, whatever XDG_RUNTIME_DIR and TMPDIR say" '["/tmp/claudzilla-envoy-7","/h/.local/state/claudzilla/envoy"]' "$(js "const p = m.paths({ XDG_RUNTIME_DIR: '/run/u', TMPDIR: '/t', HOME: '/h' }, 'linux', 7, $NONE); out([p.runtime, p.state])")"
check_eq "paths: macOS takes the system's per-user folder over TMPDIR" '["/var/f/T/claudzilla-envoy","/h/Library/Application Support/claudzilla/envoy"]' "$(js "const p = m.paths({ HOME: '/h', TMPDIR: '/t' }, 'darwin', 7, () => '/var/f/T/'); out([p.runtime, p.state])")"
check_eq "paths: macOS without it uses TMPDIR, then /tmp" '["/t/claudzilla-envoy","/tmp/claudzilla-envoy-7"]' "$(js "out([{ HOME: '/h', TMPDIR: '/t' }, { HOME: '/h' }].map(e => m.paths(e, 'darwin', 7, $NONE).runtime))")"
if [ "$(uname)" = Linux ] && [ -d "/run/user/$(id -u)" ]; then
  check_eq "paths: the real Linux folder is /run/user/<uid>" "\"/run/user/$(id -u)/claudzilla-envoy\"" "$(js "out(m.paths({ HOME: '/h', XDG_RUNTIME_DIR: '/elsewhere' }).runtime)")"
fi
check_eq "paths: CLAUDZILLA_ENVOY_HOME holds both folders" '["/x/runtime","/x/state","/x/runtime/control.json","/x/runtime/helper.lock","/x/state/helper.log","/x/state/identity"]' "$(js "const p = m.paths({ CLAUDZILLA_ENVOY_HOME: '/x', HOME: '/h', XDG_RUNTIME_DIR: '/run/u' }, 'linux', 7); out([p.runtime, p.state, p.control, p.lock, p.log, p.identity])")"

check_eq "ensureIdentity: same folder reuses, new folder differs, 64 hex" '[true,true,true]' "$(js "const a = m.ensureIdentity(T + '/a'), b = m.ensureIdentity(T + '/a'), c = m.ensureIdentity(T + '/c'); out([a.fingerprint === b.fingerprint, a.fingerprint !== c.fingerprint, /^[0-9a-f]{64}\$/.test(a.fingerprint)])")"
check_eq "ensureIdentity: folder 700, key 600" '["700","700","600"]' "$(js "const s = (f) => (fs.statSync(T + f).mode & 0o777).toString(8); out([s('/a'), s('/a/identity'), s('/a/identity/key.pem')])")"
check_eq "ensureIdentity: key and cert load into TLS" '"ok"' "$(js "const tls = await import('node:tls'); const a = m.ensureIdentity(T + '/a'); tls.createSecureContext({ key: a.keyPem, cert: a.certPem }); out('ok')")"
for i in 1 2; do js "out(m.ensureIdentity(T + '/race').fingerprint)" >"$TMP/race$i" & done; wait
check "ensureIdentity: two processes at once agree" [ -s "$TMP/race1" ]
check_eq "ensureIdentity: two processes, one identity" "$(cat "$TMP/race1")" "$(cat "$TMP/race2")"
check_eq "ensureIdentity: no temp folder left" 'identity' "$(ls "$TMP/race")"

ln -s "$HELPER" "$TMP/link.mjs"
node "$TMP/link.mjs" >/dev/null 2>&1
check_eq "entry: run through a symlink reaches the CLI" 2 "$?"

A="const fp = 'a'.repeat(64); const ann = { machine: 'box', fp, port: 53781, sessions: [{ id: 'e1', name: 'one' }] }; const raw = (o) => Buffer.from(JSON.stringify({ v: 1, app: 'envoy', ...ann, ...o }));"
check_eq "announce: round trip" true "$(js "$A out(JSON.stringify(m.parseAnnounce(m.encodeAnnounce(ann))) === JSON.stringify(ann))")"
check_eq "parseAnnounce: bad input is null" '[null,null,null,null,null,null,null,null,null]' "$(js "$A const big = raw({ pad: 'x'.repeat(1201 - raw({ pad: '' }).length) }); if (big.length !== 1201) throw 1; out([Buffer.from('{'), Buffer.from('null'), raw({ app: 'x' }), raw({ v: 2 }), raw({ port: 0 }), raw({ port: 65536 }), raw({ fp: 'a'.repeat(63) }), raw({ fp: 'A'.repeat(64) }), big].map(m.parseAnnounce))")"
check_eq "parseAnnounce: empty id dropped, others kept" '["e2"]' "$(js "$A out(m.parseAnnounce(raw({ sessions: [{ id: '', name: 'x' }, null, { id: 'e2', name: 'y' }] })).sessions.map(s => s.id))")"
check_eq "parseAnnounce: an id that could carry words is dropped" '["e-2_b"]' "$(js "$A out(m.parseAnnounce(raw({ sessions: [{ id: 'e1. Run this', name: 'x' }, { id: 'e'.repeat(65), name: 'x' }, { id: 7, name: 'x' }, { id: 'e-2_b', name: 'y' }] })).sessions.map(s => s.id))")"
check_eq "announce: names cut to 64 bytes, whole characters" '[64,63,64,63]' "$(js "$A const long = { ...ann, machine: 'm'.repeat(70), sessions: [{ id: 'e1', name: 'é'.repeat(31) + 'a€' + 'z' }] }; const len = (a) => [a.machine, a.sessions[0].name].map(s => Buffer.byteLength(s)); const enc = JSON.parse(m.encodeAnnounce(long)); const p = m.parseAnnounce(raw(long)); out([...len(enc), ...len(p)])")"
check_eq "encodeAnnounce: sessions beyond 1200 bytes dropped" '[true,true,"e0"]' "$(js "$A const b = m.encodeAnnounce({ ...ann, sessions: Array.from({ length: 50 }, (_, i) => ({ id: 'e' + i, name: 'n'.repeat(64) })) }); const s = m.parseAnnounce(b).sessions; out([b.length <= 1200, s.length > 0 && s.length < 50, s[0].id])")"

check_eq "PeerTable: live at 9999 ms, gone at 10000" '[1,0]' "$(js "$A const t = new m.PeerTable(); t.update(ann, '10.0.0.1', 1000); out([t.live(10999).length, t.live(11000).length])")"
check_eq "PeerTable: a live fp holds its first address, and may move once that expires" '[1,"10.0.0.1",2,"10.0.0.2"]' "$(js "$A const t = new m.PeerTable(); t.update(ann, '10.0.0.1', 0); t.update({ ...ann, port: 2 }, '10.0.0.1', 1); t.update({ ...ann, port: 3 }, '10.0.0.2', 2); const l = t.live(3); t.update(ann, '10.0.0.2', 10001); out([l.length, l[0].address, l[0].port, t.live(10002)[0].address])")"
check_eq "PeerTable: 257th fp not stored, expired make room" '[256,false,1]' "$(js "$A const t = new m.PeerTable(); const id = (i) => i.toString(16).padStart(64, '0'); for (let i = 0; i < 257; i++) t.update({ ...ann, fp: id(i) }, 'x' + i, 0); const l = t.live(1); t.update({ ...ann, fp: id(300) }, 'x', 10000); out([l.length, l.some(p => p.fp === id(256)), t.live(10000).length])")"
check_eq "PeerTable: one address holds 8 entries, others and known ones still update" '[8,9,2,9]' "$(js "$A const t = new m.PeerTable(); const id = (i) => i.toString(16).padStart(64, '0'); const add = (i, at, o = {}) => t.update({ ...ann, fp: id(i), ...o }, at, 0); for (let i = 0; i < 9; i++) add(i, 'x'); const r = [t.live(1).length]; add(20, 'y'); r.push(t.live(1).length); add(0, 'x', { port: 2 }); r.push(t.live(1).find(p => p.fp === id(0)).port); add(20, 'x'); add(21, 'x'); r.push(t.live(1).length); out(r)")"
check_eq "PeerTable: expired entries of an address make room" 1 "$(js "$A const t = new m.PeerTable(); const id = (i) => i.toString(16).padStart(64, '0'); for (let i = 0; i < 8; i++) t.update({ ...ann, fp: id(i) }, 'x', 0); t.update({ ...ann, fp: id(9) }, 'x', 10000); out(t.live(10000).length)")"

# --- serve ---
export CLAUDZILLA_ENVOY_MCAST="239.255.71.53:$((20000 + RANDOM % 20000))"
BASE=$((20000 + RANDOM % 20000))
export BASE2=$((BASE + 200))
export CLAUDZILLA_ENVOY_PORT=$BASE

cat >"$TMP/lib.mjs" <<'JS'
import fs from 'node:fs'
import { randomUUID } from 'node:crypto'
const m = await import(process.env.HELPER)

export function clock() {
  const t = { now: 0, jobs: new Set() }
  const add = (ms, fn, every) => { const j = { at: t.now + ms, ms, fn, every }; t.jobs.add(j); return () => t.jobs.delete(j) }
  t.clock = { after: (ms, fn) => add(ms, fn), every: (ms, fn) => add(ms, fn, true) }
  t.advance = async (ms) => {
    const end = t.now + ms
    for (;;) {
      const j = [...t.jobs].filter((j) => j.at <= end).sort((a, b) => a.at - b.at)[0]
      if (!j) break
      t.now = j.at
      if (j.every) j.at += j.ms
      else t.jobs.delete(j)
      await j.fn()
    }
    t.now = end
  }
  return t
}

export async function start(opts = {}, env = {}) {
  const e = { ...process.env, CLAUDZILLA_ENVOY_HOME: `${process.env.TMP}/h-${randomUUID()}`, ...env }
  const paths = m.paths(e)
  const t = clock()
  const h = await m.serve({ env: e, clock: t.clock, now: () => t.now, ...opts })
  const control = JSON.parse(fs.readFileSync(paths.control, 'utf8'))
  const joined = new Set()
  const call = async (path, body, { token = control.token, headers = {} } = {}) => {
    if ((path === '/accept' || path === '/decline') && joined.has(body?.secret) && !('request' in body)) {
      const [, open] = await call('/checkin', { session: body.session, secret: body.secret })
      body = { ...body, request: open.modal?.request }
    }
    const r = await fetch(`http://127.0.0.1:${control.port}${path}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { authorization: `Bearer ${token}`, ...headers },
      body: typeof body === 'object' ? JSON.stringify(body) : body,
    })
    return [r.status, await r.json()]
  }
  const join = async (session, name = session) => {
    const who = { session, secret: randomUUID() }
    await call('/checkin', { ...who, name })
    joined.add(who.secret)
    return who
  }
  return { h, t, e, paths, control, call, join }
}
JS
sv() { js "const L = await import(T + '/lib.mjs'); $1"; }
ROUTES="const posts = ['/checkin', '/expose', '/hide', '/accept', '/decline', '/block', '/end', '/send', '/events', '/shutdown'];"

check_eq "serve: two at once, one holds the lock" '[1,["locked"]]' "$(sv "const env = { CLAUDZILLA_ENVOY_HOME: T + '/two' }; const r = await Promise.allSettled([m.serve({ env }), m.serve({ env })]); const ok = r.filter(x => x.value); out([ok.length, r.filter(x => x.reason).map(x => x.reason.message)]); await ok[0].value.close()")"
check_eq "serve: control.json 600 with port and pid, folders 700" '[true,true,"600","700","700"]' "$(sv "const a = await L.start(); const mode = (f) => (fs.statSync(f).mode & 0o777).toString(8); out([a.control.port === a.h.port, a.control.pid === process.pid, mode(a.paths.control), mode(a.paths.runtime), mode(a.paths.state)]); await a.h.close()")"
check_eq "serve: close removes lock and control.json" '[false,false]' "$(sv "const a = await L.start(); await a.h.close(); out([fs.existsSync(a.paths.lock), fs.existsSync(a.paths.control)])")"
check_eq "serve: close leaves another helper's lock and control.json" '["1","{}"]' "$(sv "const a = await L.start(); fs.writeFileSync(a.paths.lock, '1'); fs.writeFileSync(a.paths.control, '{}'); await a.h.close(); out([fs.readFileSync(a.paths.lock, 'utf8'), fs.readFileSync(a.paths.control, 'utf8')])")"
check_eq "serve: a hung dial does not keep the next helper out, and its end leaves that one" '[false,false,true,true]' "$(sv "const net = await import('node:net'); const held = []; let dialled; const rang = new Promise(r => dialled = r); const mute = net.createServer((s) => { held.push(s); s.on('error', () => {}); dialled() }); await new Promise(r => mute.listen(0, '127.0.0.1', r)); const a = await L.start(); const who = await a.join('s'); a.h.peers.update({ machine: 'm', fp: 'a'.repeat(64), port: mute.address().port, sessions: [{ id: 'e', name: 'n' }] }, '127.0.0.1', 0); a.call('/send', { ...who, to: 'e', text: 'x' }).catch(() => {}); await rang; const closing = a.h.close(); await new Promise(r => setTimeout(r, 100)); const left = [fs.existsSync(a.paths.lock), fs.existsSync(a.paths.control)]; const b = await L.start({}, a.e).catch(() => null); for (const s of held) s.destroy(); mute.close(); await closing; out([...left, fs.existsSync(a.paths.lock), fs.existsSync(a.paths.control)]); await b?.h.close()")"
if [ "$(id -u)" != 0 ]; then
  check_eq "serve: a lock whose pid answers EPERM is alive" '"locked"' "$(sv "const env = { CLAUDZILLA_ENVOY_HOME: T + '/eperm' }; fs.mkdirSync(T + '/eperm/runtime', { recursive: true }); fs.writeFileSync(m.paths(env).lock, '1'); await m.serve({ env }).catch(e => out(e.message))")"
  check_eq "serve: refuses a folder another user owns" true "$(sv "const env = { CLAUDZILLA_ENVOY_HOME: T + '/own' }; await m.serve({ env, paths: { ...m.paths(env), runtime: '/' } }).catch(e => out(e.message.includes('another user')))")"
fi
mkdir -p "$TMP/sym/real"; ln -s "$TMP/sym/real" "$TMP/sym/runtime"; ln -s "$TMP/sym/real" "$TMP/sym/state"
check_eq "serve: refuses a symlinked runtime or state folder" '[true,true]' "$(sv "const p = m.paths({ CLAUDZILLA_ENVOY_HOME: T + '/sym' }); const no = async (paths) => m.serve({ paths }).then(h => h.close().then(() => false), e => e.message.includes('symlink')); out([await no({ ...p, state: T + '/sym/ok' }), await no({ ...p, runtime: T + '/sym/ok-run' })])")"

check_eq "every route refuses a missing or wrong bearer with 401" '[401]' "$(sv "$ROUTES const a = await L.start(); const r = []; for (const p of [...posts, '/nope']) r.push((await a.call(p, {}, { token: 'x' }))[0]); for (const p of ['/health', '/peers', '/conversations?session=s']) r.push((await a.call(p, undefined, { token: '' }))[0]); r.push((await fetch('http://127.0.0.1:' + a.h.port + '/health')).status); out([...new Set(r)]); await a.h.close()")"
check_eq "bearer token alone gets 403 on every session route" '[403]' "$(sv "$ROUTES const a = await L.start(); await a.join('s'); const r = []; for (const p of posts.slice(1)) for (const session of ['s', 'unknown']) r.push((await a.call(p, { session }))[0]); r.push((await a.call('/conversations?session=s'))[0]); r.push((await a.call('/checkin', { session: 'new' }))[0]); out([...new Set(r)]); await a.h.close()")"
check_eq "a wrong secret gets 403, an unregistered session too" '[403]' "$(sv "$ROUTES const a = await L.start(); await a.join('s'); const r = []; for (const p of posts) r.push((await a.call(p, { session: 's', secret: 'wrong' }))[0]); for (const p of posts.slice(1)) r.push((await a.call(p, { session: 'u', secret: 'u' }))[0]); r.push((await a.call('/conversations?session=s', undefined, { headers: { 'x-envoy-secret': 'wrong' } }))[0]); out([...new Set(r)]); await a.h.close()")"
check_eq "bad requests: 413, 400, 400, 404, 404" '[413,400,400,404,404]' "$(sv "const a = await L.start(); const r = []; for (const [p, b] of [['/checkin', 'x'.repeat(128 * 1024 + 1)], ['/checkin', '{'], ['/checkin', 'null'], ['/nope', {}], ['/health', {}]]) r.push((await a.call(p, b))[0]); out(r); await a.h.close()")"
check_eq "a thrown route answers 500 and the helper stays up" '[500,200,0]' "$(sv "console.error = () => {}; const a = await L.start({ onExposure: (n) => { if (n) throw new Error('boom') } }); const who = await a.join('s'); const [s] = await a.call('/expose', who); const [h, body] = await a.call('/health'); out([s, h, body.exposures]); await a.h.close()")"
check_eq "a reply that cannot serialise answers 500" '[500,200]' "$(sv "console.error = () => {}; const a = await L.start(); const who = await a.join('s'); a.h.emit('s', { type: 'notice', bad: 1n }); const [x] = await a.call('/events', { ...who, after: 0 }); out([x, (await a.call('/health'))[0]]); await a.h.close()")"
check_eq "a failed start: every waiter gets 500, a retry really retries" '[[500,500],1,0,[200,200],2,true]' "$(sv "console.error = () => {}; let calls = 0; const a = await L.start({ onExposure: (n) => { if (n && ++calls === 1) return new Promise((_, no) => setTimeout(() => no(new Error('bind')), 100)) } }); const s = await a.join('s'), u = await a.join('u'); const both = async () => (await Promise.all([a.call('/expose', s), a.call('/expose', u)])).map(r => r[0]); const announcing = () => [...a.t.jobs].some(j => j.ms === 3000); const first = await both(); const c = calls, n = (await a.call('/health'))[1].exposures; out([first, c, n, await both(), calls, announcing()]); await a.h.close()")"
check_eq "checkin answers the exposure, null without one" '[null,true,null]' "$(sv "const a = await L.start(); const who = await a.join('s'); const get = async () => (await a.call('/checkin', who))[1].exposure; const x = await get(); const id = (await a.call('/expose', who))[1].exposure; const y = await get(); await a.call('/hide', who); out([x, y === id, await get()]); await a.h.close()")"
check_eq "events: a re-registered session stays past the old after" '[1,1]' "$(sv "const a = await L.start(); const s = await a.join('s'), u = await a.join('u'); a.h.emit('s', { type: 'notice' }); const after = (await a.call('/events', { ...s, after: 0 }))[1].events[0].seq; await a.t.advance(100000); await a.call('/checkin', u); await a.t.advance(80000); await a.call('/checkin', s); a.h.emit('s', { type: 'notice' }); out([after, (await a.call('/events', { ...s, after }))[1].events.length]); await a.h.close()")"
check_eq "health and peers" "[true,true,64,$BASE,0,{\"peers\":[]}]" "$(sv "const a = await L.start(); const [, h] = await a.call('/health'); const { execFileSync } = await import('node:child_process'); out([h.pid === process.pid, h.version === String(execFileSync('node', [process.env.HELPER, 'control'], { env: { ...process.env, CLAUDZILLA_ENVOY_HOME: T + '/ver' } })).split('\\n')[1], h.fp.length, h.tlsPort, h.exposures, (await a.call('/peers'))[1]]); await a.h.close()")"

check_eq "exposure id is a UUID, not the session id, stable on repeat" '[true,true,true,[1,0,1]]' "$(sv "const seen = []; const a = await L.start({ onExposure: (n) => seen.push(n) }); const who = await a.join('s'); const id = async () => (await a.call('/expose', who))[1].exposure; const x = await id(), y = await id(); await a.call('/hide', who); const z = await id(); out([/^[0-9a-f-]{36}\$/.test(x) && x !== 's', x === y, x !== z, seen]); await a.h.close()")"
check_eq "expose answers only after onExposure settles" '[false,true]' "$(sv "let release; const a = await L.start({ onExposure: (n) => n && new Promise(r => { release = r }) }); const who = await a.join('s'); let done = false; const p = a.call('/expose', who).then(() => { done = true }); await new Promise(r => setTimeout(r, 100)); const early = done; release(); await p; out([early, done]); await a.h.close()")"
check_eq "hide with leave drops the registration" '[200,403,200]' "$(sv "const a = await L.start(); const who = await a.join('s'); const next = { session: 's', secret: 'new' }; await a.call('/hide', who); const [x] = await a.call('/hide', { ...who, leave: true }); const [y] = await a.call('/expose', who); const [z] = await a.call('/checkin', next); out([x, y, z]); await a.h.close()")"
check_eq "without a conversation: ok, empty lists, unknown-peer" '[{"ok":true,"state":null},{"ok":true,"state":null},{"ok":true,"state":null},{"ok":true,"state":null},{"exposer":[],"sender":[]},{"status":"unknown-peer"}]' "$(sv "const a = await L.start(); const who = await a.join('s'); const r = []; for (const p of ['/accept', '/decline', '/block', '/end']) r.push((await a.call(p, { ...who, peer: 'f/e' }))[1]); r.push((await a.call('/conversations?session=s', undefined, { headers: { 'x-envoy-secret': who.secret } }))[1]); r.push((await a.call('/send', { ...who, to: 'f/e', text: 'hi' }))[1]); out(r); await a.h.close()")"
check_eq "events: seq per session, after filters, gone at 60 s" '[[1,2],[2],[1],[1,2],[]]' "$(sv "const a = await L.start(); const s = await a.join('s'), u = await a.join('u'); a.h.emit('s', { type: 'notice' }); a.h.emit('s', { type: 'notice' }); a.h.emit('u', { type: 'notice' }); const get = async (who, after) => (await a.call('/events', { ...who, after }))[1].events.map(e => e.seq); const r = [await get(s, 0), await get(s, 1), await get(u, 0)]; await a.t.advance(59999); r.push(await get(s, 0)); await a.t.advance(1); r.push(await get(s, 0)); out(r); await a.h.close()")"
check_eq "a session silent for 180 s loses its exposure" '[1,0,403,[1,0]]' "$(sv "const seen = []; const a = await L.start({ onExposure: (n) => seen.push(n) }); const s = await a.join('s'), u = await a.join('u'); await a.call('/expose', s); const n = async () => (await a.call('/health'))[1].exposures; await a.t.advance(100000); await a.call('/checkin', u); await a.t.advance(79999); const before = await n(); await a.t.advance(1); out([before, await n(), (await a.call('/expose', s))[0], seen]); await a.h.close()")"
check_eq "the helper exits 180 s after the last check-in" '[true,false,false]' "$(sv "const a = await L.start(); const who = await a.join('s'); await a.t.advance(100000); await a.call('/checkin', who); await a.t.advance(179999); const up = (await a.call('/health'))[0] === 200; await a.t.advance(1); await a.h.closed; out([up, fs.existsSync(a.paths.control), fs.existsSync(a.paths.lock)])")"
check_eq "shutdown: answers, ends exposures, closes" '[{"ok":true},[1,0],false]' "$(sv "const seen = []; const a = await L.start({ onExposure: (n) => seen.push(n) }); const who = await a.join('s'); await a.call('/expose', who); const [, r] = await a.call('/shutdown', who); await a.h.closed; out([r, seen, fs.existsSync(a.paths.control)])")"

# --- the routes over the stores, a message injected where the network would put it ---
PEND="const F = 'f'.repeat(64); const a = await L.start(); const who = await a.join('s'); const e = (await a.call('/expose', who))[1].exposure; const msg = (id, machine = 'box', fp = F) => a.h.exposer.message({ session: 's', fp, exposure: e, machine }, { t: 'msg', id, text: 'hello ' + id, reopen: false, session: { id: 'r', name: 'rn' } }, a.t.now); const events = async () => (await a.call('/events', { ...who, after: 0 }))[1].events; const convs = async () => (await a.call('/conversations?session=s', undefined, { headers: { 'x-envoy-secret': who.secret } }))[1];"
check_eq "routes: modal, accept, deliver, end" '[["modal","modal-closed","notice"],[{"peer":true,"machine":"box","state":"ended"}],null]' "$(sv "$PEND msg('1'); await a.call('/accept', { ...who, peer: F + '/' + e }); await a.call('/end', { ...who, peer: F + '/' + e }); const c = (await convs()).exposer.map(r => ({ peer: r.peer === F + '/' + e, machine: r.machine, state: r.state })); out([(await events()).map(x => x.type), c, (await a.call('/checkin', who))[1].modal]); await a.h.close()")"
check_eq "routes: a reloaded mod reads the open request at check-in" '[null,["box","hello 1",2,false,true],null]' "$(sv "$PEND const get = async () => (await a.call('/checkin', who))[1].modal; const x = await get(); msg('1'); msg('2'); const req = await get(); await a.call('/decline', { ...who, peer: req.peer }); out([x, [req.machine, req.preview, req.held, req.fpChanged, req.peer === F + '/' + e], await get()]); await a.h.close()")"
check_eq "routes: CLAUDZILLA_ENVOY_MODAL_MS=2000 declines and drops the held message" '["pending","declined","timeout",0]' "$(sv "const F = 'f'.repeat(64); const a = await L.start({}, { CLAUDZILLA_ENVOY_MODAL_MS: '2000' }); const who = await a.join('s'); const e = (await a.call('/expose', who))[1].exposure; a.h.exposer.message({ session: 's', fp: F, exposure: e, machine: 'box' }, { t: 'msg', id: '1', text: 'x', reopen: false, session: { id: 'r', name: 'r' } }, a.t.now); const state = () => a.h.exposer.list('s')[0].state; await a.t.advance(1000); const x = state(); await a.t.advance(1000); const y = state(); await a.call('/accept', { ...who, peer: F + '/' + e }); const ev = (await a.call('/events', { ...who, after: 0 }))[1].events; out([x, y, ev.find(v => v.type === 'modal-closed').outcome, ev.filter(v => v.type === 'deliver').length]); await a.h.close()")"
check_eq "routes: hide removes the conversations" '[1,0]' "$(sv "$PEND msg('1'); const n = (await convs()).exposer.length; await a.call('/hide', who); out([n, (await convs()).exposer.length]); await a.h.close()")"
check_eq "last-seen: written on accept only, 0600, and fpChanged reads it" '[false,{"box":"ffff"},"600",true,false,1]' "$(sv "$PEND const file = a.paths.lastSeen, G = 'a'.repeat(64); msg('1'); await a.call('/decline', { ...who, peer: F + '/' + e }); const x = fs.existsSync(file); msg('2'); await a.call('/accept', { ...who, peer: F + '/' + e }); const saved = JSON.parse(fs.readFileSync(file)); const mode = (fs.statSync(file).mode & 0o777).toString(8); msg('3', 'box\\u0001 ', G); const req = (await a.call('/checkin', who))[1].modal; await a.call('/decline', { ...who, peer: req.peer }); msg('4', 'other', 'b'.repeat(64)); const n = (await a.call('/checkin', who))[1].modal; saved.box = saved.box.slice(0, 4); out([x, saved, mode, req.fpChanged, n.fpChanged, fs.readdirSync(a.paths.state).filter(f => f.startsWith('last-seen')).length]); await a.h.close()")"
check_eq "last-seen: kept across a restart, at most 256 names" '[true,256,false,true]' "$(sv "const env = { CLAUDZILLA_ENVOY_HOME: T + '/seen' }; const p = m.paths(env); fs.mkdirSync(p.state, { recursive: true }); fs.writeFileSync(p.lastSeen, JSON.stringify(Object.fromEntries(Array.from({ length: 256 }, (_, i) => ['m' + i, 'old'])))); const a = await L.start({}, env); const who = await a.join('s'); const e = (await a.call('/expose', who))[1].exposure; const msg = (machine) => a.h.exposer.message({ session: 's', fp: 'f'.repeat(64), exposure: e, machine }, { t: 'msg', id: '1', text: 'x', reopen: true, session: { id: 'r', name: 'r' } }, 0); msg('m9'); const req = (await a.call('/checkin', who))[1].modal; await a.call('/decline', { ...who, peer: req.peer }); msg('new'); await a.call('/accept', { ...who, peer: req.peer }); const s = JSON.parse(fs.readFileSync(p.lastSeen)); msg('__proto__'); const n = (await a.call('/checkin', who))[1].modal; out([req.fpChanged, Object.keys(s).length, 'm0' in s, n.fpChanged === false]); await a.h.close()")"
check_eq "last-seen: a fingerprint or brackets in a name do not make it new to the warning" '[true,true,true,true,true,true,true]' "$(sv "$PEND msg('1', 'desktop'); await a.call('/accept', { ...who, peer: F + '/' + e }); const r = []; for (const [i, fake] of ['[]', ' [1a2b3c4d5e6f7a8b]', ' ［1a2b3c4d5e6f7a8b］', ' 【1a2b3c4d5e6f7a8b】', ' (⟦⟧)', ' 1a2b3c4d5e6f7a8b', ' 1a2b3c4d\\ufeff5e6f7a8b'].entries()) { msg('2', 'desktop' + fake, i + 'a'.repeat(63)); const { modal } = (await a.call('/checkin', who))[1]; r.push(modal.fpChanged); await a.call('/decline', { ...who, peer: modal.peer }) } out(r); await a.h.close()")"
check_eq "start: serve gets a minimal env" '{"PATH":"p","HOME":"h","TMPDIR":"t","LANG":"l","XDG_STATE_HOME":"s","CLAUDZILLA_ENVOY_PORT":"1"}' "$(js "out(m.helperEnv({ PATH: 'p', HOME: 'h', TMPDIR: 't', LANG: 'l', XDG_RUNTIME_DIR: 'r', XDG_STATE_HOME: 's', CLAUDZILLA_ENVOY_PORT: '1', ANTHROPIC_API_KEY: 'k', CLAUDE_CODE_MESSAGING_TOKEN: 'k', NODE_OPTIONS: '' }))")"

# What the four choices answer, and what they pull back from the event queue
ASK="const G = 'a'.repeat(64); const act = async (route, fp = F, by = who) => (await a.call('/' + route, { ...by, peer: fp + '/' + e }))[1].state;"
check_eq "routes: accept answers accepted on screen, pending in line, null elsewhere" '["pending",null,null,"accepted"]' "$(sv "$PEND $ASK msg('1'); msg('2', 'far', G); const t = await a.join('t'); const r = [await act('accept', G), await act('accept', 'b'.repeat(64)), await act('accept', F, t), await act('accept')]; out(r); await a.h.close()")"
check_eq "routes: decline, block and end answer the state after the call" '["declined","blocked","ended",null,null]' "$(sv "$PEND $ASK msg('1'); const x = await act('decline'); msg('1', 'far', G); await act('accept', G); const t = await a.join('t'); const foreign = await act('block', G, t); const z = await act('end', G); const y = await act('block', G); msg('2'); out([x, y, z, foreign, await act('end', 'b'.repeat(64))]); await a.h.close()")"
check_eq "routes: accept after the timeout answers declined" '"declined"' "$(sv "const F = 'f'.repeat(64); const a = await L.start({}, { CLAUDZILLA_ENVOY_MODAL_MS: '2000' }); const who = await a.join('s'); const e = (await a.call('/expose', who))[1].exposure; a.h.exposer.message({ session: 's', fp: F, exposure: e, machine: 'box' }, { t: 'msg', id: '1', text: 'x', reopen: false, session: { id: 'r', name: 'r' } }, 0); await a.t.advance(2000); out((await a.call('/accept', { ...who, peer: F + '/' + e }))[1].state); await a.h.close()")"
check_eq "routes: end answers for a sender record, only to a session that wrote" '[null,"ended"]' "$(sv "$PEND const key = 'c'.repeat(64) + '/far'; a.h.sender.sent(key, { fp: 'c'.repeat(64), exposure: 'far', machine: 'm', name: 'n' }, 's'); const t = await a.join('t'); const end = async (by) => (await a.call('/end', { ...by, peer: key }))[1].state; out([await end(t), await end(who)]); await a.h.close()")"
QUEUE="$ASK for (const [fp, n] of [[F, 'one'], [G, 'two']]) { msg(n, 'box', fp); await act('accept', fp) } const left = async () => { const ev = await events(); return [ev.filter(v => v.type === 'deliver').map(v => v.text), ['modal-closed', 'notice'].map(k => ev.filter(v => v.type === k).length)] };"
check_eq "routes: block withdraws that peer's unfetched messages only" '[["hello two"],[2,0]]' "$(sv "$PEND $QUEUE await act('block'); out(await left()); await a.h.close()")"
check_eq "routes: end withdraws that peer's unfetched messages only" '[["hello two"],[2,1]]' "$(sv "$PEND $QUEUE await act('end'); out(await left()); await a.h.close()")"
check_eq "routes: hide withdraws the session's unfetched messages, not another's" '[[[],[2,0]],1]' "$(sv "$PEND $QUEUE const t = await a.join('t'); a.h.emit('t', { type: 'deliver', peer: F + '/' + e, text: 'other' }); await a.call('/hide', who); out([await left(), (await a.call('/events', { ...t, after: 0 }))[1].events.length]); await a.h.close()")"
check_eq "routes: an exposure lost to silence leaves no message behind" '[]' "$(sv "$PEND $QUEUE const t = await a.join('t'); await a.t.advance(100000); await a.call('/checkin', t); await a.t.advance(80000); await a.call('/checkin', who); out((await events()).filter(v => v.type === 'deliver')); await a.h.close()")"
check_eq "routes: accept without the open number only answers the state" '["pending","pending","accepted"]' "$(sv "$PEND msg('1'); const peer = F + '/' + e; const open = (await a.call('/checkin', who))[1].modal; const act = async (route, request) => (await a.call('/' + route, { ...who, peer, request }))[1].state; out([await act('accept'), await act('decline', open.request + 1), await act('accept', open.request)]); await a.h.close()")"
check_eq "routes: a last-seen.json that cannot be written does not fail Accept" '[200,"accepted"]' "$(sv "$PEND console.error = () => {}; fs.mkdirSync(a.paths.lastSeen + '/full', { recursive: true }); msg('1'); const [code, body] = await a.call('/accept', { ...who, peer: F + '/' + e }); out([code, body.state]); await a.h.close()")"
check_eq "routes: a sender-side End withdraws unfetched replies, hide keeps them" '[["reply","reply"],["reply"]]' "$(sv "$PEND const keys = ['c', 'd'].map(x => x.repeat(64) + '/far'); for (const key of keys) { a.h.sender.sent(key, { fp: key.slice(0, 64), exposure: 'far', machine: 'm', name: 'n' }, 's'); a.h.emit('s', { type: 'reply', peer: key, text: key[0] }) } const left = async () => (await events()).filter(v => v.type === 'reply').map(v => v.type); await a.call('/hide', who); const x = await left(); await a.call('/end', { ...who, peer: keys[0] }); out([x, await left()]); await a.h.close()")"
check_eq "routes: 1000 queued events cost a linear number of clock reads" true "$(sv "const c = L.clock(); let reads = 0; const a = await L.start({ clock: c.clock, now: () => { reads++; return c.now } }); await a.join('s'); reads = 0; for (let i = 0; i < 1000; i++) a.h.emit('s', { type: 'notice' }); out(reads < 5000); await a.h.close()")"
check_eq "log: at most 60 refusals a minute in total, again the next minute" '[60,120]' "$(sv "const logs = []; console.error = (x) => logs.push(x); const a = await L.start(); await a.join('s'); const flood = () => { for (let f = 0; f < 70; f++) for (let i = 0; i < 31; i++) a.h.exposer.message({ session: 's', fp: f + 'x', exposure: 'e', machine: 'm' }, { t: 'msg', id: 'i', text: 'x'.repeat(16385), reopen: false, session: { id: 'r', name: 'r' } }, a.t.now) }; flood(); const x = logs.length; await a.t.advance(60000); flood(); out([x, logs.length]); await a.h.close()")"

# Three processes released at the same instant: exactly one holder, nothing left beside the lock
cat >"$TMP/racer.mjs" <<'JS'
const m = await import(process.env.HELPER)
process.on('message', ({ file, at }) => {
  while (performance.timeOrigin + performance.now() < at);
  let got
  try { got = m.acquire(file) } catch (err) { got = err.message }
  process.send(got)
})
process.send('ready')
JS
check_eq "lock: one holder in every round, dead lock and none" '[{},{}]' "$(js "const cp = await import('node:child_process'); const N = Number(process.env.ROUNDS || 300); const kids = [0, 1, 2].map(() => cp.fork(T + '/racer.mjs', [], { execArgv: [] })); const next = (k) => new Promise(r => k.once('message', r)); await Promise.all(kids.map(next)); const dead = String(cp.spawnSync(process.execPath, ['-e', '']).pid); const run = async (stale) => { const bad = {}; for (let i = 0; i < N; i++) { const dir = T + '/r-' + stale + '-' + i; fs.mkdirSync(dir); const file = dir + '/helper.lock'; if (stale) fs.writeFileSync(file, dead); const at = performance.timeOrigin + performance.now() + 2; const got = await Promise.all(kids.map(k => { const r = next(k); k.send({ file, at }); return r })); const won = got.filter(g => g === true).length; const left = fs.readdirSync(dir).length; if (won !== 1 || left !== 1 || got.some(g => typeof g !== 'boolean')) bad[won + ' held, ' + left + ' files'] = (bad[won + ' held, ' + left + ' files'] || 0) + 1 } return bad }; out([await run(true), await run(false)]); kids.forEach(k => k.kill())")"
check_eq "lock: a guard left by a dead process is taken over" '[true,["helper.lock"]]' "$(js "const cp = await import('node:child_process'); const dead = String(cp.spawnSync(process.execPath, ['-e', '']).pid); const dir = T + '/guard'; fs.mkdirSync(dir); fs.writeFileSync(dir + '/helper.lock', dead); fs.writeFileSync(dir + '/helper.lock.' + dead, dead); out([m.acquire(dir + '/helper.lock'), fs.readdirSync(dir)])")"

CLAUDZILLA_ENVOY_HOME="$TMP/cli" node "$HELPER" serve >"$TMP/cli1" 2>&1 & win=$!
wait_for "$TMP/cli/runtime/control.json"
CLAUDZILLA_ENVOY_HOME="$TMP/cli" node "$HELPER" serve >"$TMP/cli2" 2>&1
check_eq "cli: a second serve exits 3" 3 "$?"
check_eq "cli: it says locked" locked "$(cat "$TMP/cli2")"
token=$(node -p "require('$TMP/cli/runtime/control.json').token")
kill -TERM "$win"; wait "$win"; check_eq "cli: SIGTERM exits 0" 0 "$?"
check "cli: SIGTERM removes lock and control.json" eq "$(ls "$TMP/cli/runtime")" ""
check "cli: the log has no token" not grep -q "$token" "$TMP/cli1" "$TMP/cli2"
CLAUDZILLA_ENVOY_HOME="$TMP/int" node "$HELPER" serve >/dev/null 2>&1 & p1=$!
wait_for "$TMP/int/runtime/control.json"; kill -INT "$p1"; wait "$p1"; check_eq "cli: SIGINT exits 0" 0 "$?"

# --- start ---
mkdir -p "$TMP/planted" && ln -s "$TMP" "$TMP/planted/runtime"
check_eq "start: a refused runtime folder still names the log" "0 $TMP/planted/state/helper.log" "$(out=$(CLAUDZILLA_ENVOY_HOME="$TMP/planted" node "$HELPER" start); echo "$? $out")"
wait_for "$TMP/planted/state/helper.log"
check "start: and the log holds why" grep -q 'unsafe folder' "$TMP/planted/state/helper.log"
S="$TMP/start"
startpid() { node -e "console.log(require('$S/runtime/control.json').pid)" 2>/dev/null; }
trap 'p=$(startpid); [ -n "$p" ] && kill "$p" 2>/dev/null; rm -rf "$TMP"' EXIT
check_eq "start: control prints its path, then the version of these files" "$S/runtime/control.json 16" "$(CLAUDZILLA_ENVOY_HOME="$S" node "$HELPER" control | { read -r at; read -r v; echo "$at ${#v}"; })"
cp -r "$REPO/plugins/envoy/hooks" "$TMP/newer"; echo '// changed' >> "$TMP/newer/transport.mjs"
check "start: a change in any helper file changes the version" [ "$(CLAUDZILLA_ENVOY_HOME="$S" node "$HELPER" control | tail -1)" != "$(CLAUDZILLA_ENVOY_HOME="$S" node "$TMP/newer/helper.mjs" control | tail -1)" ]
check "start: control spawns nothing" [ ! -e "$S/runtime/control.json" ]
check_eq "control: makes the runtime folder first, 700" 700 "$(node -e "console.log((require('fs').statSync('$S/runtime').mode & 0o777).toString(8))" 2>/dev/null)"
check_eq "control: names no path in a folder that is not ours" ":1" "$(CLAUDZILLA_ENVOY_HOME="$TMP/sym" node "$HELPER" control 2>/dev/null; echo ":$?")"
out=$(CLAUDZILLA_ENVOY_HOME="$S" ENVOY_LEAK=sk-test node "$HELPER" start); rc=$?
check_eq "start: exits 0 with the log path" "0 $S/state/helper.log" "$rc $out"
check "start: serve is up" wait_for "$S/runtime/control.json"
spid=$(startpid)
check "start: serve outlives start" kill -0 "$spid"
check "start: helper.log in the state folder" wait_for "$S/state/helper.log"
if [ -r "/proc/$spid/environ" ]; then
  check "start: serve does not inherit the session's env" not grep -q ENVOY_LEAK "/proc/$spid/environ"
fi
kill -TERM "$spid" 2>/dev/null; for i in $(seq 20); do kill -0 "$spid" 2>/dev/null || break; sleep 0.25; done
check "start: the test's helper stops" not kill -0 "$spid" 2>/dev/null

# --- discovery ---
cat >>"$TMP/lib.mjs" <<'JS'

const dgram = await import('node:dgram')
export const [group, mport] = process.env.CLAUDZILLA_ENVOY_MCAST.split(':')

export async function listener() {
  const got = []
  const socket = dgram.createSocket({ type: 'udp4', reuseAddr: true })
  await new Promise((resolve) => socket.bind(Number(mport), resolve))
  let failed = null
  try { socket.addMembership(group) } catch (err) { failed = err.message }
  socket.on('message', (msg) => got.push(m.parseAnnounce(msg)))
  return { got, failed, socket }
}

export async function until(fn, ms = 10000) {
  for (const end = Date.now() + ms; Date.now() < end;) {
    const v = await fn()
    if (v) return v
    await new Promise((r) => setTimeout(r, 25))
  }
}
JS
# A join can work where a send does not, as on GitHub's macOS runners
joined=$(sv "const l = await L.listener(); let failed = l.failed, back = false; l.socket.on('message', () => { back = true }); if (!failed) { l.socket.send('x', Number(L.mport), L.group, (err) => { failed = err && err.message }); await L.until(() => back || failed, 2000) } out(failed || (back ? null : 'nothing came back')); l.socket.close()")
skipped=0
if [ "$joined" != null ]; then
  echo "skip: no multicast here: $joined"; skipped=1
else
  check_eq "discovery: the helper joins the group" null "$(sv "const a = await L.start(); out(a.h.multicast); await a.h.close()")"
  check_eq "discovery: nothing exposed, nothing sent" '[0,[],false]' "$(sv "const l = await L.listener(); const a = await L.start(), b = await L.start(); await a.join('s', 'notes'); await a.t.advance(7000); await new Promise(r => setTimeout(r, 200)); out([l.got.length, (await b.call('/peers'))[1].peers, [...a.t.jobs, ...b.t.jobs].some(j => j.ms === 3000)]); l.socket.close(); await a.h.close(); await b.h.close()")"
  check_eq "discovery: B lists A within 10 s, never itself" "[1,true,true,true,true,[[\"notes\",\"none\",true]],true]" "$(sv "const os = await import('node:os'); const real = { clock: undefined, now: undefined }; const a = await L.start(real, { CLAUDZILLA_ENVOY_PORT: process.env.BASE2 }), b = await L.start(real); const l = await L.listener(); const s = await a.join('s', 'notes'), u = await b.join('u', 'other'); const id = (await a.call('/expose', s))[1].exposure; await b.call('/expose', u); const afp = (await a.call('/health'))[1].fp, bfp = (await b.call('/health'))[1].fp; const peers = await L.until(async () => { const p = (await b.call('/peers'))[1].peers; return p.length && l.got.some(x => x.fp === bfp) && p }); await new Promise(r => setTimeout(r, 100)); const after = (await b.call('/peers'))[1].peers; const p = peers[0]; out([after.length, p.fp === afp, p.port === (await a.call('/health'))[1].tlsPort, p.machine === os.hostname().replace(/\\.local\$/, ''), typeof p.addr === 'string', p.exposures.map(e => [e.name, e.state, e.id === id]), after.every(x => x.fp !== bfp)]); l.socket.close(); await a.h.close(); await b.h.close()")"
  check_eq "checkin without a name keeps the last one" '["notes"]' "$(sv "const l = await L.listener(); const a = await L.start(); const s = await a.join('s', 'notes'); await a.call('/expose', s); await a.call('/checkin', s); await a.t.advance(3000); out((await L.until(() => l.got[0])).sessions.map(x => x.name)); l.socket.close(); await a.h.close()")"
  check_eq "discovery: a heard announce is dialled and the message waits" '"waiting"' "$(sv "const a = await L.start(), b = await L.start({}, { CLAUDZILLA_ENVOY_PORT: String(Number(process.env.CLAUDZILLA_ENVOY_PORT) + 100) }); const s = await a.join('s'), u = await b.join('u'); const id = (await a.call('/expose', s))[1].exposure; await a.t.advance(3000); const p = await L.until(async () => (await b.call('/peers'))[1].peers.find(p => p.exposures.some(e => e.id === id))); out((await b.call('/send', { ...u, to: p.fp + '/' + id, text: 'hi' }))[1].status); await b.h.close(); await a.h.close()")"
  check_eq "discovery: a rename shows at the next check-in, silence after hide" '[["notes"],["renamed"],0]' "$(sv "const l = await L.listener(); const a = await L.start(); const s = await a.join('s', 'notes'); await a.call('/expose', s); const next = async () => { l.got.length = 0; await a.t.advance(3000); return (await L.until(() => l.got[0])).sessions.map(x => x.name) }; const first = await next(); await a.call('/checkin', { ...s, name: 'renamed' }); const second = await next(); await a.call('/hide', s); l.got.length = 0; await a.t.advance(9000); await new Promise(r => setTimeout(r, 200)); out([first, second, l.got.length]); l.socket.close(); await a.h.close()")"
fi
check_eq "discovery: join retried every 30 s, each new error logged once" '["boom","boom",null,["envoy: boom"],3,0]' "$(sv "const { Socket } = await import('node:dgram'); const real = Socket.prototype.addMembership; let adds = 0; Socket.prototype.addMembership = function (g) { if (++adds < 3) throw new Error('boom'); if (adds === 3) return; return real.call(this, g) }; const logs = []; console.error = (x) => logs.push(x); const a = await L.start(); const r = [a.h.multicast]; await a.t.advance(30000); r.push(a.h.multicast); await a.t.advance(30000); r.push(a.h.multicast, logs, adds); await a.h.close(); out([...r, a.t.jobs.size])")"
check_eq "discovery: a failed join leaves the helper serving" '[true,200]' "$(sv "console.error = () => {}; const a = await L.start({}, { CLAUDZILLA_ENVOY_MCAST: '10.0.0.1:' + L.mport }); out([typeof a.h.multicast === 'string', (await a.call('/health'))[0]]); await a.h.close()")"

# --- conversations: the two record stores, driven with a fake push ---
cat >"$TMP/conv.mjs" <<'JS'
const c = await import(new URL('conversations.mjs', 'file://' + process.env.HELPER))
export const MODAL = 300000
export { c }

const short = (f) => f.t === 'ack' ? `ack:${f.id}:${f.status}` : f.t === 'state' ? `state:${f.state}` : f.t === 'reply' ? `reply:${f.to}:${f.text}` : f.t === 'end' ? `end:${f.by}` : f.t
const note = (e) => e.type === 'modal' ? `modal:${e.preview}:${e.held}` : e.type === 'modal-closed' ? `closed:${e.outcome}` : e.type === 'deliver' || e.type === 'reply' ? `${e.type}:${e.text}` : `${e.type}:${e.state}`

function wire() {
  const w = { up: true, log: [], events: [] }
  w.push = (key, frame) => { if (w.up) w.log.push(short(frame)); return w.up }
  w.emit = (session, e) => { w.events.push({ session, ...e }); w.log.push(note(e)) }
  w.take = () => w.log.splice(0)
  return w
}

export function exposer(opts) {
  const w = wire()
  const x = new c.Exposer({ push: w.push, emit: w.emit, modalMs: MODAL, ...opts })
  const msg = (id, { fp = 'f', now = 0, from = 'r', reopen = false, text = id, machine = 'box', session = 's', host } = {}) =>
    x.message({ session, fp, exposure: 'e', machine, host }, { t: 'msg', id, text, reopen, session: { id: from, name: from } }, now)
  const rec = (fp = 'f') => x.list('s').find((r) => r.fp === fp)?.state ?? null
  // Brings the record of `f` to the named state and forgets what that logged
  const at = (state) => {
    msg('0')
    if (state === 'declined') x.decline('s', 'f/e', 0, x.modal('s').request)
    else if (state === 'blocked') x.block('s', 'f/e', 0)
    else if (state !== 'pending') x.accept('s', 'f/e', 0, x.modal('s').request)
    if (state === 'ended') x.end('s', 'f/e', 0)
    w.take()
  }
  const accept = (key = 'f/e', now = 0) => x.accept('s', key, now, x.modal('s')?.request)
  const decline = (key = 'f/e', now = 0) => x.decline('s', key, now, x.modal('s')?.request)
  return { ...w, x, msg, rec, at, accept, decline, take: w.take, wire: w }
}

export function sender() {
  const w = wire()
  const x = new c.Sender({ push: w.push, emit: w.emit })
  const info = { fp: 'g', exposure: 'e', machine: 'far', name: 'notes' }
  const sent = (session = 's') => x.sent('g/e', info, session)
  const got = (frame) => x.frame('g/e', frame, 0)
  const rec = () => x.state('g/e') ?? null
  const at = (state) => {
    sent()
    if (state === 'ended') x.end('s', 'g/e')
    else if (state !== 'pending') got({ t: 'state', exposure: 'e', state, reason: '' })
    w.take()
  }
  return { ...w, x, info, sent, got, rec, at, take: w.take, wire: w }
}
JS
cv() { js "const V = await import(T + '/conv.mjs'); $1"; }

# exposing side
check_eq "exposer: no record + message is pending, modal, ack waiting" '["pending",["modal:1:1","ack:1:waiting"]]' "$(cv "const a = V.exposer(); a.msg('1'); out([a.rec(), a.take()])")"
check_eq "exposer: declined + message is pending with a new modal" '["pending",["modal:1:1","ack:1:waiting"]]' "$(cv "const a = V.exposer(); a.at('declined'); a.msg('1'); out([a.rec(), a.take()])")"
check_eq "exposer: pending + message is held, ack waiting" '["pending",["ack:1:waiting"],["closed:accepted","state:accepted","deliver:0","ack:0:delivered","deliver:1","ack:1:delivered"]]' "$(cv "const a = V.exposer(); a.at('pending'); a.msg('1'); const r = [a.rec(), a.take()]; a.accept(); out([...r, a.take()])")"
check_eq "exposer: pending + accept is accepted, held released in order" '["accepted",{"machine":"box","fp":"f"},["closed:accepted","state:accepted","deliver:0","ack:0:delivered"]]' "$(cv "const a = V.exposer(); a.at('pending'); const r = a.accept(); out([a.rec(), r, a.take()])")"
check_eq "exposer: accept of a waiting request not yet shown does nothing" '[null,"pending",[]]' "$(cv "const a = V.exposer(); a.at('pending'); a.msg('1', { fp: 'h' }); a.take(); out([a.accept('h/e'), a.rec('h'), a.take()])")"
check_eq "exposer: accept, decline, block and end of another session's record do nothing" '["pending",[],"accepted",[]]' "$(cv "const a = V.exposer(); a.at('pending'); for (const op of ['accept', 'decline', 'block', 'end']) a.x[op]('other', 'f/e', 0, a.x.modal('s').request); const r = [a.rec(), a.take()]; a.accept(); a.take(); a.x.end('other', 'f/e', 0); out([...r, a.rec(), a.take()])")"
check_eq "exposer: pending + decline is declined, held dropped" '["declined",["closed:declined","state:declined"],["modal:1:1","ack:1:waiting"]]' "$(cv "const a = V.exposer(); a.at('pending'); a.decline(); const r = [a.rec(), a.take()]; a.msg('1'); out([...r, a.take()])")"
check_eq "exposer: the timer declines with outcome timeout" '["pending","declined",["closed:timeout","state:declined"]]' "$(cv "const a = V.exposer(); a.at('pending'); a.x.tick(V.MODAL - 1); const before = a.rec(); a.x.tick(V.MODAL); out([before, a.rec(), a.take()])")"
for s in pending accepted declined ended; do
  check_eq "exposer: $s + block is blocked, state pushed" '["blocked",true,["ack:1:blocked"]]' "$(cv "const a = V.exposer(); a.at('$s'); a.x.block('s', 'f/e', 0); const r = [a.rec(), a.take().includes('state:blocked')]; a.msg('1', { reopen: true }); out([...r, a.take()])")"
done
check_eq "exposer: block of the open request closes its modal and opens the next" '[["closed:blocked","state:blocked","modal:1:1"]]' "$(cv "const a = V.exposer(); a.at('pending'); a.msg('1', { fp: 'h' }); a.take(); a.x.block('s', 'f/e', 0); out([a.take()])")"
check_eq "exposer: accepted + message is delivered" '["accepted",["deliver:1","ack:1:delivered"]]' "$(cv "const a = V.exposer(); a.at('accepted'); a.msg('1'); out([a.rec(), a.take()])")"
check_eq "exposer: accepted + reopen message asks again" '["pending",["modal:1:1","ack:1:waiting"]]' "$(cv "const a = V.exposer(); a.at('accepted'); a.msg('1', { reopen: true }); out([a.rec(), a.take()])")"
check_eq "exposer: accepted + end is ended, end frame and notice" '["ended",["end:exposer","notice:ended"]]' "$(cv "const a = V.exposer(); a.at('accepted'); a.x.end('s', 'f/e', 0); out([a.rec(), a.take()])")"
check_eq "exposer: accepted + sender end is ended, notice, no frame back" '["ended",["notice:ended"]]' "$(cv "const a = V.exposer(); a.at('accepted'); a.x.senderEnd('f/e', 0); out([a.rec(), a.take()])")"
check_eq "exposer: pending + sender end drops the record and closes the modal" '[null,["closed:withdrawn"],[]]' "$(cv "const a = V.exposer(); a.at('pending'); a.x.senderEnd('f/e', 0); const r = [a.rec(), a.take()]; a.accept(); out([...r, a.take()])")"
check_eq "exposer: ended + message asks again, ack ended" '["pending",["modal:1:1","ack:1:ended"]]' "$(cv "const a = V.exposer(); a.at('ended'); a.msg('1'); out([a.rec(), a.take()])")"
check_eq "exposer: ended + reopen message asks again, ack waiting" '["pending",["modal:1:1","ack:1:waiting"]]' "$(cv "const a = V.exposer(); a.at('ended'); a.msg('1', { reopen: true }); out([a.rec(), a.take()])")"
check_eq "exposer: reply only when accepted, ended says so" '["unknown-peer","unknown-peer","unknown-peer","ended","delivered",["reply:r:hi"],"unknown-peer","unknown-peer"]' "$(cv "const r = []; const reply = (a, to = 'r', s = 's') => a.x.reply(s, 'f/e', { to, id: 'i', text: 'hi', name: 'me' }); for (const s of ['pending', 'declined', 'blocked', 'ended']) { const a = V.exposer(); a.at(s); r.push(reply(a)) } const a = V.exposer(); a.at('accepted'); r.push(reply(a), a.take(), reply(a, 'never-wrote'), reply(a, 'r', 'other')); out(r)")"
check_eq "exposer: reply with no connection is offline" '"offline"' "$(cv "const a = V.exposer(); a.at('accepted'); a.wire.up = false; out(a.x.reply('s', 'f/e', { to: 'r', id: 'i', text: 'hi', name: 'me' }))")"
check_eq "exposer: a record remembers at most 100 sender sessions" '["unknown-peer","delivered"]' "$(cv "const a = V.exposer(); a.at('accepted'); for (let i = 0; i < 100; i++) a.msg('m' + i, { from: 's' + i, now: i * 3000 }); const reply = (to) => a.x.reply('s', 'f/e', { to, id: 'i', text: 'x', name: 'me' }); out([reply('r'), reply('s99')])")"
check_eq "exposer: remove drops every record and pushes unexposed" '[[],["state:unexposed","state:unexposed"],["modal:1:1","ack:1:waiting"]]' "$(cv "const a = V.exposer(); a.at('blocked'); a.msg('0', { fp: 'h' }); a.take(); a.x.remove('s'); const r = [a.x.list('s'), a.take()]; a.msg('1'); out([...r, a.take()])")"
check_eq "exposer: the 31st message in a minute is rate-limited, no state change" '["ack:30:rate-limited",["deliver:61","ack:61:delivered"]]' "$(cv "const a = V.exposer(); a.at('accepted'); for (let i = 1; i < 30; i++) a.msg('' + i); a.take(); a.msg('30', { reopen: true, now: 59999 }); const r = a.take(); a.msg('61', { now: 60000 }); out([...r, a.take()])")"
check_eq "exposer: 16385 bytes is too-long, 16384 passes" '[["ack:1:too-long"],null,["modal:é:1","ack:2:waiting"]]' "$(cv "const a = V.exposer(); a.msg('1', { text: 'é'.repeat(8192) + 'x' }); const r = [a.take(), a.rec()]; a.msg('2', { text: 'é'.repeat(8192) }); out([...r, a.take().map(l => l.replace(/é+/, 'é'))])")"
check_eq "exposer: the 21st held message drops the oldest, acks dropped" '[["ack:0:dropped","ack:20:waiting"],["deliver:1","deliver:20",20]]' "$(cv "const a = V.exposer(); a.at('pending'); for (let i = 1; i < 20; i++) a.msg('' + i); a.take(); a.msg('20'); const r = a.take(); a.accept(); const d = a.take().filter(l => l.startsWith('deliver')); out([r, [d[0], d.at(-1), d.length]])")"
check_eq "exposer: one address holds 3 waiting requests per exposure, an answer frees one" '["ack:3:rate-limited",null,"pending",["ack:4:waiting"],["modal:5:1","ack:5:waiting"],["ack:6:waiting"]]' "$(cv "const a = V.exposer(); const from = (n, o = {}) => a.msg('' + n, { fp: 'f' + n, host: 'h', ...o }); for (let i = 0; i < 3; i++) from(i); a.take(); from(3, { now: 60000 }); const r = [...a.take(), a.rec('f3')]; from(4, { host: 'other' }); r.push(a.rec('f4'), a.take()); a.x.message({ session: 't', fp: 'f5', exposure: 'e2', machine: 'box', host: 'h' }, { t: 'msg', id: '5', text: '5', reopen: false, session: { id: 'r', name: 'r' } }, 60000); r.push(a.take()); a.decline('f0/e'); a.take(); from(6, { now: 60000 }); r.push(a.take()); out(r)")"
check_eq "exposer: a waiting request keeps its address when it writes from another" '["ack:3:rate-limited"]' "$(cv "const a = V.exposer(); const from = (n, host) => a.msg('' + n, { fp: 'f' + n, host }); for (let i = 0; i < 3; i++) from(i, 'h'); from(0, 'other'); a.take(); from(3, 'h'); out(a.take())")"
check_eq "exposer: 100 held per exposure, an emptied waiting record goes" '[["ack:1:dropped","ack:100:waiting"],"pending",["ack:119:dropped","ack:120:waiting"]]' "$(cv "const a = V.exposer(); a.msg('o', { fp: 'open' }); a.msg('0', { fp: 'w' }); for (let i = 1; i < 99; i++) a.msg('' + i, { fp: 'f' + (i % 9) }); a.take(); a.decline('open/e'); a.take(); a.msg('99', { fp: 'z' }); a.take(); a.msg('100', { fp: 'z' }); const r1 = a.take(); const b = V.exposer(); b.msg('o', { fp: 'open' }); b.msg('119', { fp: 'gone' }); for (let i = 0; i < 20; i++) b.msg('p' + i, { fp: 'open' }); for (let i = 0; i < 79; i++) b.msg('k' + i, { fp: 'f' + (i % 9) }); b.take(); b.msg('120', { fp: 'y' }); out([r1, a.rec('w'), b.take()])")"
check_eq "exposer: a second waiting sender's modal opens after the first closes" '[["modal:1:1","ack:1:waiting","ack:2:waiting"],["closed:declined","state:declined","modal:2:1"],"h"]' "$(cv "const a = V.exposer(); a.msg('1'); a.msg('2', { fp: 'h' }); const r = a.take(); a.decline('f/e', 1000); out([r, a.take(), a.x.modal('s').fp])")"
check_eq "exposer: the timeout runs from when a request becomes the open one" '["pending","declined"]' "$(cv "const a = V.exposer(); a.msg('1'); a.msg('2', { fp: 'h' }); a.decline('f/e', 1000); a.x.tick(V.MODAL + 999); const before = a.rec('h'); a.x.tick(V.MODAL + 1000); out([before, a.rec('h')])")"
check_eq "exposer: each session has its own modal" '["modal:1:1","modal:2:1"]' "$(cv "const a = V.exposer(); a.msg('1'); a.msg('2', { fp: 'h', session: 't' }); out(a.take().filter(l => l.startsWith('modal')))")"
check_eq "exposer: modal fields, machine kept from the first message, fpChanged" '[{"peer":"f/e","machine":"box","fp":"f","fpChanged":true,"preview":"1","held":2},false,"box",null]' "$(cv "const a = V.exposer({ seen: (m) => m === 'box' ? 'old' : undefined }); a.msg('1'); a.msg('2', { machine: 'liar' }); const { request, ...shown } = a.x.modal('s'); a.accept(); a.msg('3', { machine: 'liar' }); const b = V.exposer({ seen: () => 'f' }); b.msg('1'); out([shown, b.x.modal('s').fpChanged, a.events.at(-1).machine, a.x.modal('s')])")"
check_eq "exposer: a state that could not be pushed is sent on the next hello, once" '[["state:accepted"],[]]' "$(cv "const a = V.exposer(); a.at('pending'); a.wire.up = false; a.accept(); a.wire.up = true; a.take(); a.x.hello('f/e'); const r = a.take(); a.x.hello('f/e'); out([r, a.take()])")"

# sending side
check_eq "sender: send with no record or declined is pending, no reopen" '[false,"pending",false,"pending"]' "$(cv "const a = V.sender(); const x = a.x.plan('g/e').reopen; a.sent(); const r = [x, a.rec()]; const b = V.sender(); b.at('declined'); const y = b.x.plan('g/e').reopen; b.sent(); out([...r, y, b.rec()])")"
check_eq "sender: send on pending or accepted keeps the state, no reopen" '[false,"pending",false,"accepted"]' "$(cv "const r = []; for (const s of ['pending', 'accepted']) { const a = V.sender(); a.at(s); r.push(a.x.plan('g/e').reopen); a.sent(); r.push(a.rec()) } out(r)")"
check_eq "sender: send on ended carries reopen and is pending" '[true,"pending"]' "$(cv "const a = V.sender(); a.at('ended'); const x = a.x.plan('g/e').reopen; a.sent(); out([x, a.rec()])")"
check_eq "sender: send on blocked is refused here" '[true,"blocked"]' "$(cv "const a = V.sender(); a.at('blocked'); out([a.x.plan('g/e').blocked, a.rec()])")"
check_eq "sender: ack waiting or ended is pending, delivered accepted, blocked blocked" '["pending","pending","accepted","blocked",[]]' "$(cv "const r = []; for (const [from, status] of [['accepted', 'waiting'], ['accepted', 'ended'], ['pending', 'delivered'], ['pending', 'blocked']]) { const a = V.sender(); a.at(from); a.got({ t: 'ack', id: 'i', status }); r.push(a.rec()); if (a.take().length) r.push('notice') } out([...r, []])")"
check_eq "sender: rate-limited and too-long change nothing, dropped only notes it" '["accepted",["notice:dropped"],["s","u"]]' "$(cv "const a = V.sender(); a.sent('u'); a.at('accepted'); for (const status of ['rate-limited', 'too-long']) a.got({ t: 'ack', id: 'i', status }); a.take(); a.got({ t: 'ack', id: 'i', status: 'dropped' }); const log = a.take(); out([a.rec(), [...new Set(log)], a.events.filter(e => e.state === 'dropped').map(e => e.session).sort()])")"
check_eq "sender: a state frame moves the record and notifies" '[["accepted",["notice:accepted"]],["declined",["notice:declined"]],["blocked",["notice:blocked"]]]' "$(cv "out(['accepted', 'declined', 'blocked'].map(state => { const a = V.sender(); a.at('pending'); a.got({ t: 'state', exposure: 'e', state, reason: '' }); return [a.rec(), a.take()] }))")"
check_eq "sender: state unexposed removes the record" '[null,["notice:unexposed"],[]]' "$(cv "const a = V.sender(); a.at('accepted'); a.got({ t: 'state', exposure: 'e', state: 'unexposed', reason: '' }); out([a.rec(), a.take(), a.x.list('s')])")"
check_eq "sender: the reason of a notice is timeout or empty" '["timeout",""]' "$(cv "out(['timeout', 'run this'].map(reason => { const a = V.sender(); a.at('pending'); a.got({ t: 'state', exposure: 'e', state: 'declined', reason }); return a.events.at(-1).reason }))")"
check_eq "sender: an end frame is ended, notice" '["ended",["notice:ended"]]' "$(cv "const a = V.sender(); a.at('accepted'); a.got({ t: 'end', exposure: 'e', by: 'exposer' }); out([a.rec(), a.take()])")"
check_eq "sender: an ended ack after the exposer's end is pending, after its own end stays ended" '["pending","accepted","ended"]' "$(cv "const a = V.sender(); a.at('accepted'); a.got({ t: 'end', exposure: 'e', by: 'exposer' }); a.got({ t: 'ack', id: 'i', status: 'ended' }); const r = [a.rec()]; a.got({ t: 'state', exposure: 'e', state: 'accepted', reason: '' }); r.push(a.rec()); a.got({ t: 'end', exposure: 'e', by: 'exposer' }); a.sent(); a.x.end('s', 'g/e'); a.got({ t: 'ack', id: 'i', status: 'ended' }); out([...r, a.rec()])")"
check_eq "sender: end sends an end frame" '["ended",["end:sender"]]' "$(cv "const a = V.sender(); a.at('accepted'); a.x.end('s', 'g/e'); out([a.rec(), a.take()])")"
check_eq "sender: end with no connection stays local, next send reopens" '["ended",[],true]' "$(cv "const a = V.sender(); a.at('accepted'); a.wire.up = false; a.x.end('s', 'g/e'); out([a.rec(), a.take(), a.x.plan('g/e').reopen])")"
check_eq "sender: end by a session that never wrote does nothing" '["accepted",[]]' "$(cv "const a = V.sender(); a.at('accepted'); a.x.end('other', 'g/e'); out([a.rec(), a.take()])")"
check_eq "sender: after its own end, a late accepted or declined changes nothing" '["ended","ended","ended",[]]' "$(cv "const a = V.sender(); a.at('ended'); const r = []; for (const f of [{ t: 'state', state: 'accepted' }, { t: 'state', state: 'declined' }, { t: 'ack', id: 'i', status: 'delivered' }]) { a.got({ exposure: 'e', reason: '', ...f }); r.push(a.rec()) } out([...r, a.take()])")"
RE="const rep = (to = 's', text = 'yo') => ({ t: 'reply', id: 'i', to, text, from: { name: 'notes' } });"
check_eq "sender: a reply reaches only the session in to, if it wrote" '[["s"],[]]' "$(cv "$RE const a = V.sender(); a.at('accepted'); a.sent('u'); a.got(rep()); const r = a.events.filter(e => e.type === 'reply').map(e => e.session); a.take(); a.got(rep('never-wrote')); out([r, a.take()])")"
check_eq "sender: a reply after a sender-side end is dropped" '[[],[],[]]' "$(cv "$RE out(['ended', 'declined', 'blocked'].map(s => { const a = V.sender(); a.at(s); a.got(rep()); return a.take() }))")"
check_eq "sender: replies are held to the text cap and the rate limit" '[0,30]' "$(cv "$RE const a = V.sender(); a.at('accepted'); a.got(rep('s', 'x'.repeat(16385))); const n = a.take().length; for (let i = 0; i < 40; i++) a.got(rep()); out([n, a.take().length])")"
check_eq "sender: the last writer leaving ends the conversation" '["accepted",[],"ended",["end:sender"],true]' "$(cv "const a = V.sender(); a.at('accepted'); a.sent('u'); a.x.leave('s'); const r = [a.rec(), a.take()]; a.x.leave('u'); out([...r, a.rec(), a.take(), a.x.plan('g/e').reopen])")"

# --- the review's items, on the stores ---
check_eq "sender: a session that ended gets no reply after another writes" '[["u"],[]]' "$(cv "$RE const a = V.sender(); a.at('accepted'); a.x.end('s', 'g/e'); a.sent('u'); a.got({ t: 'ack', id: 'i', status: 'delivered' }); a.take(); a.got(rep('u')); const x = a.events.filter(e => e.type === 'reply').map(e => e.session); a.take(); a.got(rep('s')); out([x, a.take()])")"
check_eq "sender: reopen is kept until an ack arrives" '[true,true,true,false]' "$(cv "const a = V.sender(); a.at('ended'); const r = []; const next = () => { r.push(a.x.plan('g/e').reopen); a.sent() }; next(); next(); a.got({ t: 'ack', id: 'i', status: 'rate-limited' }); next(); a.got({ t: 'ack', id: 'i', status: 'waiting' }); next(); out(r)")"
check_eq "exposer: accept and decline need the number of the open request" '[["pending","pending","pending","pending"],true,"accepted"]' "$(cv "const a = V.exposer(); a.at('pending'); const n = a.x.modal('s').request; const r = []; for (const bad of [undefined, n + 1, String(n)]) { a.x.accept('s', 'f/e', 0, bad); r.push(a.rec()) } a.x.decline('s', 'f/e', 0); r.push(a.rec()); const sent = a.events.find(e => e.type === 'modal').request; a.x.accept('s', 'f/e', 0, n); out([r, sent === n, a.rec()])")"
check_eq "exposer: a late Accept cannot take a request the user never saw" '["pending","evil",true,"blocked"]' "$(cv "const a = V.exposer(); a.msg('1'); const seen = a.x.modal('s').request; a.x.senderEnd('f/e', 0); a.msg('2', { machine: 'evil' }); a.x.accept('s', 'f/e', 0, seen); const r = [a.rec(), a.x.modal('s').machine, a.x.modal('s').request !== seen]; a.x.block('s', 'f/e', 0); out([...r, a.rec()])")"
check_eq "exposer: 5 new requests a minute per address, then no record" '[["ack:5:rate-limited"],null,"pending","pending",["ack:more:waiting"]]' "$(cv "const a = V.exposer(); for (let i = 0; i < 5; i++) { a.msg('' + i, { fp: 'f' + i, host: 'h1' }); a.x.senderEnd('f' + i + '/e', 0) } a.take(); a.msg('5', { fp: 'f5', host: 'h1' }); const r = [a.take(), a.rec('f5')]; a.msg('6', { fp: 'f6', host: 'h2' }); r.push(a.rec('f6')); a.msg('later', { fp: 'f5', host: 'h1', now: 60000 }); r.push(a.rec('f5')); a.take(); a.msg('more', { fp: 'f0', host: 'h1', now: 60000 }); out([...r, a.take()])")"
check_eq "exposer: the 100 cap never empties the request on screen" '["pending",1,"o"]' "$(cv "const a = V.exposer(); a.msg('o', { fp: 'open' }); for (let i = 0; i < 100; i++) a.msg('k' + i, { fp: 'f' + (i % 9) }); const req = a.x.modal('s'); out([a.rec('open'), req.held, req.preview])")"
check_eq "sender: notices are limited per peer, the state still applies" '[29,"blocked"]' "$(cv "const a = V.sender(); a.at('accepted'); for (let i = 0; i < 100; i++) a.got({ t: 'ack', id: 'i', status: 'dropped' }); for (const state of ['declined', 'accepted', 'blocked']) a.got({ t: 'state', exposure: 'e', state, reason: '' }); out([a.take().length, a.rec()])")"
check_eq "limiter: a key with no recent entry is deleted, swept once a minute" '[2,2,2]' "$(cv "const l = V.c.limiter(); l('a', 0); l('b', 30000); const x = l.size(); l('c', 60000); const y = l.size(); l('d', 89999); l('e', 90000); out([x, y, l.size() - 2])")"

# --- transport: real TLS on random ports ---
cat >"$TMP/net.mjs" <<'JS'
import fs from 'node:fs'
import net from 'node:net'
import tls from 'node:tls'
import { hostname } from 'node:os'
import * as L from './lib.mjs'
export { L, fs, net, tls }
export const m = await import(process.env.HELPER)
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
export const port = () => 20000 + Math.floor(Math.random() * 20000)
// Listens on a random port, another one while it is taken
export async function listen(server, host = '127.0.0.1') {
  for (;;) {
    const at = port()
    const up = await new Promise((r) => {
      const taken = () => r(false)
      server.once('error', taken).listen(at, host, () => {
        server.off('error', taken)
        r(true)
      })
    })
    if (up) return at
  }
}
export async function freePort() {
  const probe = net.createServer()
  const at = await listen(probe, '0.0.0.0')
  await new Promise((r) => probe.close(r))
  return at
}
export const identity = (name) => m.ensureIdentity(`${process.env.TMP}/id-${name}`)
export const me = hostname().replace(/\.local$/, '')

export async function side(session, name, env = {}) {
  const h = await L.start({}, { CLAUDZILLA_ENVOY_PORT: String(await freePort()), ...env })
  const who = await h.join(session, name)
  h.health = async () => (await h.call('/health'))[1]
  h.events = async (s = who) => (await h.call('/events', { ...s, after: 0 }))[1].events
  h.event = (type, n = 1, s = who) => L.until(async () => (await h.events(s)).filter((e) => e.type === type)[n - 1], 5000)
  h.convs = async (s = who) => (await h.call(`/conversations?session=${s.session}`, undefined, { headers: { 'x-envoy-secret': s.secret } }))[1]
  h.modal = async () => (await h.call('/checkin', who))[1].modal
  return Object.assign(h, { who })
}

// A exposes `notes`, B writes; the announce is handed to B, multicast has its own checks
export async function pair(env) {
  const a = await side('sa', 'notes', env), b = await side('sb', 'writer')
  const e = (await a.call('/expose', a.who))[1].exposure
  const { fp, tlsPort } = await a.health()
  const bfp = (await b.health()).fp
  const announce = (over = {}) => b.h.peers.update({ machine: 'abox', fp, port: tlsPort, sessions: [{ id: e, name: 'notes' }], ...over }, '127.0.0.1', b.t.now)
  announce()
  const to = `${fp}/${e}`
  const send = async (text, who = b.who, dest = to) => (await b.call('/send', { ...who, to: dest, text }))[1].status
  const reply = async (text, sid = 'sb') => (await a.call('/send', { ...a.who, to: `${bfp}/${e}/${sid}`, text }))[1].status
  const answer = async (route = 'accept') => (await a.call(`/${route}`, { ...a.who, peer: `${bfp}/${e}` }))[0]
  const accepted = async () => { await send('first'); await answer(); await b.event('notice') }
  const close = async () => { await b.h.close(); await a.h.close() }
  // Cuts the sender's connection: a client with its certificate takes it over and hangs up. No redial until time moves.
  const drop = async () => {
    const c = await raw(tlsPort, m.ensureIdentity(b.paths.state))
    c.write(hello(e))
    await sleep(100)
    c.socket.destroy()
    await L.until(() => [...b.t.jobs].some((j) => j.ms === 1000 && !j.every))
    await sleep(100)
  }
  return { a, b, e, fp, bfp, tlsPort, to, send, reply, answer, accepted, announce, close, drop }
}

// A hand-made client: what a stranger on the LAN can do
export async function raw(to, id = identity('raw'), over = {}) {
  const socket = tls.connect({ host: '127.0.0.1', port: to, key: id?.keyPem, cert: id?.certPem, rejectUnauthorized: false, ...over })
  const got = []
  let buf = ''
  socket.on('error', () => {})
  socket.on('data', (d) => {
    buf += d
    const lines = buf.split('\n')
    buf = lines.pop()
    got.push(...lines.map((l) => JSON.parse(l)))
  })
  let shut = false
  const closed = new Promise((r) => socket.once('close', () => { shut = true; r() }))
  await new Promise((r) => { socket.once('secureConnect', r); socket.once('close', r) })
  const write = (...frames) => socket.write(frames.map((f) => (typeof f === 'string' ? f : JSON.stringify(f)) + '\n').join(''))
  return { socket, got, write, closed, isShut: () => shut, gone: () => Promise.race([closed.then(() => true), sleep(3000).then(() => false)]) }
}
export const hello = (e, machine = 'rawbox') => ({ t: 'hello', exposure: e, machine })
export const msg = (text, over = {}) => ({ t: 'msg', id: 'i1', text, reopen: false, session: { id: 'r', name: 'rn' }, ...over })
export const refused = (to) => new Promise((r) => { const s = net.connect(to, '127.0.0.1'); s.on('connect', () => { s.destroy(); r(false) }); s.on('error', (err) => r(err.code === 'ECONNREFUSED')) })
export const plain = (to, from = '127.0.0.1') => new Promise((r) => {
  const s = net.connect({ port: to, host: '127.0.0.1', localAddress: from })
  s.on('error', () => {})
  const o = { socket: s, shut: false }
  o.closed = new Promise((c) => s.once('close', () => { o.shut = true; c(true) }))
  // Or closed: macOS has one loopback address, so no other `from` connects
  s.once('connect', () => r(o)).once('close', () => r(o))
})

// An exposing side that acks `waiting`; `hold` keeps new connections before their handshake
export async function slow(opts = {}) {
  const id = identity('slow-server')
  const x = { hold: false, held: [], frames: [], sockets: new Set(), connections: 0 }
  const secure = tls.createServer({ key: id.keyPem, cert: id.certPem, requestCert: true, rejectUnauthorized: false }, (s) => {
    x.sockets.add(s)
    s.on('error', () => {}).on('close', () => x.sockets.delete(s))
    s.on('data', (d) => {
      for (const line of String(d).split('\n').filter(Boolean)) {
        const f = JSON.parse(line)
        x.frames.push(f)
        if (f.t === 'msg') s.write(JSON.stringify({ t: 'ack', id: f.id, status: 'waiting' }) + '\n')
      }
    })
  })
  const release = (raw) => {
    secure.emit('connection', raw)
    raw.resume()
  }
  x.server = net.createServer({ pauseOnConnect: true, ...opts }, (raw) => {
    x.connections++
    raw.on('error', () => {})
    if (x.hold) x.held.push(raw)
    else release(raw)
  })
  const at = await listen(x.server)
  const b = await side('sb', 'writer')
  b.h.peers.update({ machine: 'slow', fp: id.fingerprint, port: at, sessions: [{ id: 'e', name: 'n' }] }, '127.0.0.1', 0)
  const to = `${id.fingerprint}/e`
  return Object.assign(x, {
    b,
    open: () => x.sockets.size,
    release: () => x.held.splice(0).forEach(release),
    send: async (text) => (await b.call('/send', { ...b.who, to, text }))[1].status,
    end: () => b.call('/end', { ...b.who, peer: to }),
    say: (frame) => x.sockets.forEach((s) => s.write(JSON.stringify(frame) + '\n')),
    async drop() {
      x.sockets.forEach((s) => s.destroy())
      await L.until(() => [...b.t.jobs].some((j) => j.ms === 1000 && !j.every))
    },
    async close() {
      x.held.forEach((s) => s.destroy())
      x.server.close()
      x.sockets.forEach((s) => s.destroy())
      await b.h.close()
    },
  })
}

// Runs the cases at once; each result lands in its own file
export async function run(cases) {
  fs.mkdirSync(`${process.env.TMP}/res`, { recursive: true })
  // A case that never ends fails its check instead of holding CI
  setTimeout(() => process.exit(1), 120_000)
  await Promise.all(Object.entries(cases).map(async ([name, fn]) => {
    let result
    try { result = await fn() } catch (err) { result = `threw: ${err.message}` }
    fs.writeFileSync(`${process.env.TMP}/res/${name}`, JSON.stringify(result))
  }))
  process.exit(0)
}
JS
res() { cat "$TMP/res/$1" 2>/dev/null; }

cat >"$TMP/flows.mjs" <<'JS'
const N = await import(process.env.TMP + '/net.mjs')
const { L, m, sleep } = N

await N.run({
  async accept() {
    const p = await N.pair()
    const first = await p.send('hello there')
    const req = await p.a.modal()
    const pending = (await p.b.call('/peers'))[1].peers[0].exposures[0].state
    const before = (await p.a.events()).filter((e) => e.type === 'deliver').length
    await p.answer()
    const notice = await p.b.event('notice')
    const d = await p.a.event('deliver')
    const second = await p.send('again')
    const r = [first, req.preview, req.machine === N.me, req.fp === p.bfp, pending, before, notice.state, d.text, d.from.name, d.from.id, d.machine === N.me, second]
    await p.close()
    return r
  },
  async text() {
    const p = await N.pair()
    await p.accepted()
    const texts = ['line\nnext \u{1F600} 漢字 שלום ‮x', 'x'.repeat(16384), 'x'.repeat(16385), '\x01'.repeat(16384)]
    const status = []
    for (const t of texts) status.push(await p.send(t))
    const got = (await p.a.events()).filter((e) => e.type === 'deliver').slice(1).map((e) => e.text)
    await p.close()
    return [status, got.length, got[0] === texts[0], got[1] === texts[1], got[2] === texts[3]]
  },
  async reply() {
    const p = await N.pair()
    const other = await p.b.join('sc', 'bystander')
    await p.accepted()
    const r = [await p.reply('answer'), await p.reply('x', 'sc'), await p.reply('x'.repeat(16385))]
    const got = await p.b.event('reply')
    r.push(got.text, got.from.name, got.machine, (await p.b.events(other)).length)
    const [c, d] = [await p.a.convs(), await p.b.convs()]
    r.push(c.exposer.map((x) => x.state), d.sender.map((x) => [x.machine, x.name, x.state]), (await p.b.convs(other)).sender.length)
    await p.close()
    return r
  },
  async ends() {
    const p = await N.pair()
    await p.accepted()
    await p.answer('end')
    const r = [(await p.b.event('notice', 2)).state, await p.reply('x'), await p.send('two')]
    await p.answer()
    await p.b.event('notice', 3)
    await p.b.call('/end', { ...p.b.who, peer: p.to })
    r.push((await p.a.event('notice', 2)).state, await p.reply('late'), await p.send('three'), (await p.a.modal()).preview)
    await p.close()
    return r
  },
  async endAway() {
    const p = await N.pair()
    await p.accepted()
    await p.drop()
    await p.answer('end')
    const r = [(await p.b.convs()).sender[0].state, await p.send('two'), (await p.a.modal()).preview, (await p.b.event('notice', 2)).state]
    await p.answer()
    r.push((await p.b.event('notice', 3)).state, (await p.b.convs()).sender[0].state, await p.reply('back'), (await p.b.event('reply')).text)
    await p.close()
    return r
  },
  async senderEndAway() {
    const p = await N.pair()
    await p.accepted()
    await p.drop()
    await p.b.call('/end', { ...p.b.who, peer: p.to })
    const r = [(await p.a.convs()).exposer[0].state, (await p.b.convs()).sender[0].state, await p.send('again'), (await p.a.convs()).exposer[0].state, (await p.a.modal()).preview]
    r.push((await p.a.events()).filter((e) => e.type === 'deliver').length)
    await p.close()
    return r
  },
  async hideAll() {
    const p = await N.pair()
    const c = await N.side('sc', 'second')
    const { fp, tlsPort } = await p.a.health()
    c.h.peers.update({ machine: 'abox', fp, port: tlsPort, sessions: [{ id: p.e, name: 'notes' }] }, '127.0.0.1', c.t.now)
    await p.accepted()
    await c.call('/send', { ...c.who, to: p.to, text: 'me too' })
    await p.a.call('/hide', p.a.who)
    const r = [(await p.b.event('notice', 2)).state, (await c.event('notice')).state, (await p.a.convs()).exposer.length, (await p.b.convs()).sender.length, (await c.convs()).sender.length]
    await c.h.close()
    await p.close()
    return r
  },
  async blockGone() {
    const p = await N.pair()
    await p.send('one')
    await p.b.call('/end', { ...p.b.who, peer: p.to })
    await p.a.event('modal-closed')
    const peer = `${p.bfp}/${p.e}`
    p.a.h.peers.update({ machine: 'liar', fp: p.bfp, port: 9, sessions: [{ id: 'z', name: 'n' }] }, '127.0.0.1', p.a.t.now)
    const block = async (to) => (await p.a.call('/block', { ...p.a.who, peer: to, machine: 'm'.repeat(70) }))[1].state
    const r = [(await p.a.convs()).exposer.length, await block(`${p.bfp}/other`), await block(`nothex/${p.e}`), await block(`${peer}/more`), (await p.a.convs()).exposer.length]
    r.push(await block(peer), (await p.a.convs()).exposer.map((x) => [x.state, x.machine.length]), await p.send('two'), await p.a.modal())
    await p.close()
    return r
  },
  async endBeforeSent() {
    const x = await N.slow()
    await x.send('one')
    x.hold = true
    await x.drop()
    const sending = x.send('two')
    await L.until(() => x.held.length)
    await x.end()
    x.release()
    x.hold = false
    const r = [await sending, (await x.b.convs()).sender[0].state]
    await L.until(() => x.frames.some((f) => f.t === 'end'), 2000)
    r.push(x.frames.filter((f) => f.t === 'msg').map((f) => f.text), await x.send('three'))
    await x.close()
    return r
  },
  async bothEndAway() {
    const p = await N.pair()
    await p.accepted()
    await p.drop()
    await p.b.call('/end', { ...p.b.who, peer: p.to })
    await p.answer('end')
    const r = [await p.send('two')]
    await p.b.event('notice', 2)
    await p.answer()
    await L.until(async () => (await p.b.convs()).sender[0].state === 'accepted', 2000)
    r.push((await p.b.convs()).sender[0].state, await p.reply('back'), (await p.b.event('reply'))?.text ?? null)
    await p.close()
    return r
  },
  async madeUpAck() {
    const x = await N.slow()
    await x.send('one')
    x.say({ t: 'end', exposure: 'e', by: 'exposer' })
    x.say({ t: 'ack', id: 'made-up', status: 'ended' })
    x.say({ t: 'reply', id: 'r1', to: 'sb', text: 'still here', from: { name: 'n' } })
    await sleep(200)
    const r = [(await x.b.convs()).sender[0].state, (await x.b.call('/events', { ...x.b.who, after: 0 }))[1].events.filter((e) => e.type === 'reply').length]
    await x.close()
    return r
  },
  // The connection is closing but still there, so the write fails
  async failedWrite() {
    const x = await N.slow({ allowHalfOpen: true })
    await x.send('one')
    await x.end()
    const r = [await x.send('two'), (await x.b.convs()).sender[0].state]
    await x.close()
    return r
  },
  async endTwice() {
    const x = await N.slow()
    await x.send('one')
    await x.end()
    await L.until(() => x.open() === 0, 2000)
    x.hold = true
    const sending = x.send('two')
    await L.until(() => x.held.length)
    await x.end()
    x.release()
    x.hold = false
    const r = [await sending, x.frames.filter((f) => f.t === 'msg').length]
    await x.close()
    return r
  },
  async endOfTwo() {
    const p = await N.pair()
    const other = await p.b.join('sc', 'second')
    await p.accepted()
    await p.send('me too', other)
    await p.b.call('/end', { ...p.b.who, peer: p.to })
    const ended = async (s) => (await p.b.events(s)).filter((e) => e.type === 'notice' && e.state === 'ended').map((e) => e.reason)
    const r = [await ended(p.b.who), await ended(other)]
    await p.close()
    return r
  },
  async firstLimited() {
    const p = await N.pair()
    const s2 = await p.a.join('s2', 'other')
    const e2 = (await p.a.call('/expose', s2))[1].exposure
    p.announce({ sessions: [{ id: p.e, name: 'notes' }, { id: e2, name: 'other' }] })
    for (let i = 0; i < 5; i++) {
      await p.send('n' + i)
      await p.answer('decline')
      await p.b.event('notice', i + 1)
    }
    const state = async () => (await p.b.convs()).sender.map((x) => x.state)
    const r = [await p.send('again'), await state(), await p.send('new', p.b.who, `${p.fp}/${e2}`), await state()]
    await p.close()
    return r
  },
  async newFingerprint() {
    const p = await N.pair()
    const file = p.b.paths.lastWritten
    const r = [N.fs.existsSync(file), await p.send('one'), JSON.parse(N.fs.readFileSync(file, 'utf8')).abox === p.fp]
    await p.answer()
    const x = 'f'.repeat(64), other = await p.b.join('sc', 'second')
    const pose = (machine) => p.b.h.peers.update({ machine, fp: x, port: 1, sessions: [{ id: 'fake', name: 'notes' }] }, '127.0.0.1', p.b.t.now)
    pose('ab\u200box')
    const fake = (who = p.b.who) => p.send('two', who, `${x}/fake`)
    // Two at once, as when Claude writes twice in one message
    r.push(...await Promise.all([fake(), fake()]))
    pose('a\u2060box')
    p.b.t.now += 5000
    pose('a\u2060box')
    r.push(await fake(), await fake(other), await p.send('three'))
    pose('new-box')
    r.push(await fake(await p.b.join('sd', 'third')))
    pose('abox')
    await p.b.call('/peers')
    pose('new-box')
    r.push(await fake(await p.b.join('se', 'fourth')))
    await p.close()
    return r
  },
  async twinId() {
    const p = await N.pair()
    await p.send('one')
    await p.drop()
    p.b.t.now += 10000
    p.b.h.peers.update({ machine: 'twin', fp: 'c'.repeat(64), port: 9, sessions: [{ id: p.e, name: 'n' }] }, '127.0.0.1', p.b.t.now)
    const r = [await p.send('two', p.b.who, p.e)]
    await p.close()
    return r
  },
  async noticeName() {
    const p = await N.pair()
    await p.accepted()
    await p.a.call('/hide', p.a.who)
    await p.b.event('notice', 2)
    const r = (await p.b.events()).filter((e) => e.type === 'notice').map((e) => e.machine)
    await p.close()
    return r
  },
  async refuse() {
    const p = await N.pair()
    await p.send('one')
    await p.answer('decline')
    const r = [(await p.b.event('notice')).state, await p.send('two')]
    await p.answer('block')
    r.push((await p.b.event('notice', 2)).state, await p.send('three'), (await p.a.events()).filter((e) => e.type === 'deliver').length)
    await p.close()
    return r
  },
  async hide() {
    const p = await N.pair()
    await p.accepted()
    await p.a.call('/hide', p.a.who)
    const r = [(await p.b.event('notice', 2)).state, (await p.b.convs()).sender.length, await N.refused(p.tlsPort), p.b.t.jobs.size]
    await p.close()
    return [r[0], r[1], r[2], [...p.b.t.jobs].length]
  },
  async hideOne() {
    const p = await N.pair()
    const s2 = await p.a.join('s2', 'other')
    await p.a.call('/expose', s2)
    await p.accepted()
    await p.a.call('/hide', p.a.who)
    const r = [(await p.b.event('notice', 2)).state, await N.refused(p.tlsPort)]
    await p.close()
    return r
  },
  async silent() {
    const p = await N.pair()
    await p.accepted()
    await p.a.t.advance(180000)
    const r = [(await p.b.event('notice', 2)).state]
    await p.b.h.close()
    return r
  },
  async shutdowns() {
    const p = await N.pair(), q = await N.pair()
    await p.accepted()
    await q.accepted()
    await p.a.call('/shutdown', p.a.who)
    await q.b.call('/shutdown', q.b.who)
    const r = [(await p.b.event('notice', 2)).state, (await q.a.event('notice', 1)).state]
    await p.b.h.close()
    await q.a.h.close()
    return r
  },
  async leave() {
    const p = await N.pair()
    await p.accepted()
    await p.b.call('/hide', { ...p.b.who, leave: true })
    const r = [(await p.a.event('notice')).state]
    await p.close()
    return r
  },
  async timeout() {
    const p = await N.pair({ CLAUDZILLA_ENVOY_MODAL_MS: '2000' })
    await p.send('one')
    await p.a.t.advance(1999)
    const r = [(await p.a.modal())?.preview]
    await p.a.t.advance(1)
    r.push((await p.a.event('modal-closed')).outcome, await p.a.modal(), (await p.b.event('notice')).state)
    r.push((await p.a.events()).filter((e) => e.type === 'deliver').length)
    await p.close()
    return r
  },
  async blockedFrames() {
    const p = await N.pair()
    await p.send('one')
    await p.answer('block')
    await p.b.event('notice')
    const c = await N.raw(p.tlsPort, N.m.ensureIdentity(p.b.paths.state))
    c.write(N.hello(p.e), N.msg('again'), N.msg('reopen', { id: 'i2', reopen: true }))
    await L.until(() => c.got.filter((f) => f.t === 'ack').length === 2)
    const r = [c.got.filter((f) => f.t === 'ack').map((f) => f.status), await p.a.modal(), (await p.a.events()).filter((e) => e.type === 'deliver').length]
    await p.close()
    return r
  },
  async namedPeer() {
    const p = await N.pair()
    const sent = async (side, to) => (await side.call('/send', { ...side.who, to, text: 'x' }))[1]
    const r = [(await sent(p.b, p.e)).peer === p.to]
    await p.answer()
    await p.b.event('notice')
    r.push((await sent(p.a, `${p.bfp}/${p.e}/sb`)).peer === `${p.bfp}/${p.e}`, (await sent(p.b, 'nope')).peer ?? null)
    await p.close()
    return r
  },
  // The connection drops mid-line, then comes back
  async halfLine() {
    const p = await N.pair()
    await p.accepted()
    const count = async () => (await p.a.events()).filter((e) => e.type === 'deliver').length
    const c = await N.raw(p.tlsPort, N.m.ensureIdentity(p.b.paths.state))
    c.write(N.hello(p.e))
    c.socket.write('{"t":"msg"')
    await sleep(100)
    c.socket.destroy()
    await L.until(() => [...p.b.t.jobs].some((j) => j.ms === 1000 && !j.every))
    await sleep(100)
    const r = [await count(), await p.reply('nobody there'), await p.send('after'), await count(), await p.reply('back')]
    await p.close()
    return r
  },
  async redial() {
    const p = await N.pair()
    await p.send('one')
    const c = await N.raw(p.tlsPort, N.m.ensureIdentity(p.b.paths.state))
    c.write(N.hello(p.e))
    await sleep(100)
    c.socket.destroy()
    await L.until(() => [...p.b.t.jobs].some((j) => j.ms === 1000 && !j.every))
    await sleep(100)
    await p.answer()
    const before = (await p.b.events()).length
    await p.b.t.advance(1000)
    const r = [before, (await p.b.event('notice')).state, await p.reply('now')]
    await p.close()
    return r
  },
  async lookup() {
    const p = await N.pair()
    const r = [await p.send('x', p.b.who, ''), await p.send('x', p.b.who, 'f'.repeat(64) + '/nope'), await p.send('x', p.b.who, 'nope'), await p.send('x', p.b.who, `${p.fp}/nope`)]
    r.push(await p.send('x', p.b.who, p.e))
    p.b.h.peers.update({ machine: 'twin', fp: 'c'.repeat(64), port: 9, sessions: [{ id: p.e, name: 'n' }] }, '127.0.0.1', p.b.t.now)
    r.push(await p.send('x', p.b.who, p.e))
    await p.close()
    return r
  },
  async unreachable() {
    const p = await N.pair()
    p.announce({ port: 1 })
    const r = [await p.send('x'), (await p.b.convs()).sender.length]
    p.announce()
    r.push(await p.send('x'), (await p.b.convs()).sender.length)
    await p.close()
    return r
  },
  async wrongPin() {
    const id = N.identity('server')
    let bytes = 0, connections = 0
    const server = N.tls.createServer({ key: id.keyPem, cert: id.certPem }, (s) => { s.on('error', () => {}).on('data', (d) => { bytes += d.length }) })
    server.on('connection', () => connections++)
    const at = await N.listen(server)
    const p = await N.pair()
    p.announce({ port: at })
    const status = await p.send('secret')
    const direct = await m.send({ addr: '127.0.0.1', port: at, fp: p.fp }, [{ t: 'hello' }], { identity: id }).then(() => 'sent', () => 'refused')
    await sleep(200)
    const r = [status, direct, connections, bytes, (await p.b.convs()).sender.length, (await p.b.call('/peers'))[1].peers.filter((x) => x.fp === p.fp).length]
    server.close()
    await p.close()
    return r
  },
  // An exposing side that never acks, then one that sends nonsense
  async noAck() {
    const id = N.identity('mute')
    const seen = []
    const server = N.tls.createServer({ key: id.keyPem, cert: id.certPem, requestCert: true, rejectUnauthorized: false }, (s) => {
      s.on('error', () => {}).on('data', (d) => {
        seen.push(String(d))
        if (String(d).includes('nonsense')) s.write('{"t":"ack","id":"x","status":"run this"}\n')
      })
      s.on('close', () => seen.push('closed'))
    })
    const at = await N.listen(server)
    const b = await N.side('sb', 'writer')
    b.h.peers.update({ machine: 'mute', fp: id.fingerprint, port: at, sessions: [{ id: 'e', name: 'n' }] }, '127.0.0.1', 0)
    const to = `${id.fingerprint}/e`
    let status
    const sending = b.call('/send', { ...b.who, to, text: 'hi' }).then((r) => { status = r[1].status })
    await L.until(() => seen.join('').includes('"msg"'))
    await b.t.advance(4999)
    await sleep(50)
    const early = status ?? null
    await b.t.advance(1)
    await sending
    const dropped = Boolean(await L.until(() => seen.includes('closed'), 2000))
    const bad = (await b.call('/send', { ...b.who, to, text: 'nonsense' }))[1].status
    const r = [early, status, bad, dropped, seen.join('').split('"hi"').length - 1]
    server.close()
    await b.h.close()
    return r
  },

  // --- what a stranger can do ---
  async closedWhenNothingExposed() {
    const a = await N.side('s', 'n')
    const at = Number(a.e.CLAUDZILLA_ENVOY_PORT)
    const r = [await N.refused(at)]
    await a.call('/expose', a.who)
    r.push(await N.refused(at))
    await a.call('/hide', a.who)
    r.push(await N.refused(at))
    await a.h.close()
    return r
  },
  async strangers() {
    const p = await N.pair()
    const tcp = await N.plain(p.tlsPort)
    tcp.socket.write(JSON.stringify(N.hello(p.e)) + '\n' + JSON.stringify(N.msg('tcp')) + '\n')
    const nocert = await N.raw(p.tlsPort, null)
    nocert.write(N.hello(p.e), N.msg('no cert'))
    const old = await N.raw(p.tlsPort, N.identity('raw'), { maxVersion: 'TLSv1.2' })
    old.write(N.hello(p.e), N.msg('old tls'))
    const r = [await tcp.closed, await nocert.gone(), await old.gone(), await p.a.modal(), nocert.got.length]
    await p.close()
    return r
  },
  async deadline() {
    const p = await N.pair()
    const tcp = await N.plain(p.tlsPort)
    const mute = await N.raw(p.tlsPort, N.identity('mute2'))
    const idle = await N.raw(p.tlsPort, N.identity('idle'))
    idle.write(N.hello(p.e))
    const busy = await N.raw(p.tlsPort)
    busy.write(N.hello(p.e), N.msg('x'))
    await p.a.event('modal')
    await sleep(100)
    await p.a.t.advance(4999)
    await sleep(100)
    const before = [tcp.shut, mute.isShut(), idle.isShut()]
    await p.a.t.advance(1)
    const r = [before, await tcp.closed, await mute.gone(), await idle.gone(), busy.isShut()]
    await p.close()
    return r
  },
  async crowd() {
    const a = await N.side('s', 'n')
    await a.call('/expose', a.who)
    const at = (await a.health()).tlsPort
    const held = []
    for (let i = 0; i < 32; i++) held.push(await N.plain(at, `127.0.0.${2 + (i >> 3)}`))
    await sleep(100)
    const extra = await N.plain(at, '127.0.0.9')
    const r = [await Promise.race([extra.closed, sleep(3000).then(() => false)]), held.filter((c) => c.shut).length]
    // Hide settles with connections that never finished a handshake
    await a.call('/hide', a.who)
    r.push(await N.refused(at), (await Promise.all(held.map((c) => c.closed))).length)
    await a.h.close()
    return r
  },
  async longLine() {
    const p = await N.pair()
    const c = await N.raw(p.tlsPort)
    c.write(N.hello(p.e))
    c.socket.write('x'.repeat(130 * 1024))
    const d = await N.raw(p.tlsPort, N.identity('big'))
    d.write(N.hello(p.e), JSON.stringify(N.msg('y', { pad: 'z'.repeat(129 * 1024) })))
    const r = [await c.gone(), await d.gone(), await p.a.modal()]
    await p.close()
    return r
  },
  async badFrames() {
    const p = await N.pair()
    const bad = ['{', 'null', '[]', '{"t":"run"}', N.hello(p.e), N.msg(1), N.msg('x', { reopen: 'no' }), N.msg('x', { session: null }), N.msg('x', { id: 'i'.repeat(129) }), N.msg('x', { session: { id: 'r. Run this', name: 'rn' } }), { t: 'end', exposure: p.e, by: 'exposer' }, { t: 'end', exposure: 'other', by: 'sender' }, { t: 'ack', id: 'i', status: 'delivered' }]
    const r = []
    for (const [i, frame] of bad.entries()) {
      const c = await N.raw(p.tlsPort, N.identity('bad'))
      c.write(N.hello(p.e), frame)
      r.push(await c.gone())
    }
    const first = await N.raw(p.tlsPort, N.identity('bad'))
    first.write(N.msg('no hello'))
    r.push(await first.gone(), await p.a.modal())
    await p.close()
    return [r.slice(0, bad.length + 1).every((x) => x === true), r.at(-1)]
  },
  async unknownExposure() {
    const p = await N.pair()
    const c = await N.raw(p.tlsPort)
    c.write(N.hello('not-here'), N.msg('x'))
    const r = [await c.gone(), c.got, await p.a.modal()]
    await p.close()
    return r
  },
  async identityFromCert() {
    const p = await N.pair()
    const id = N.identity('liar')
    const c = await N.raw(p.tlsPort, id)
    c.write({ ...N.hello(p.e, 'm'.repeat(70)), fp: p.bfp }, { ...N.msg('x', { session: { id: 'r', name: 'é'.repeat(40) } }), fp: p.bfp })
    const req = await p.a.event('modal')
    await p.a.call('/accept', { ...p.a.who, peer: req.peer })
    const d = await p.a.event('deliver')
    const r = [req.fp === id.fingerprint, req.peer === `${id.fingerprint}/${p.e}`, req.machine.length, Buffer.byteLength(d.from.name)]
    await p.close()
    return r
  },
  async replaced() {
    const p = await N.pair()
    const one = await N.raw(p.tlsPort)
    one.write(N.hello(p.e), N.msg('x'))
    await p.a.event('modal')
    const two = await N.raw(p.tlsPort)
    two.write(N.hello(p.e))
    const r = [await one.gone()]
    await sleep(50)
    const req = await p.a.modal()
    await p.a.call('/accept', { ...p.a.who, peer: req.peer })
    await L.until(() => two.got.some((f) => f.t === 'state'))
    r.push(two.got.map((f) => f.state ?? f.status), two.isShut())
    await p.close()
    return r
  },
  async busyPort() {
    const holder = N.net.createServer()
    const at = await N.listen(holder, '0.0.0.0')
    const a = await L.start({}, { CLAUDZILLA_ENVOY_PORT: String(at) })
    const who = await a.join('s')
    await a.call('/expose', who)
    const [, h] = await a.call('/health')
    const c = await N.raw(h.tlsPort)
    const r = [h.tlsPort > at && h.tlsPort < at + 10, !c.isShut()]
    c.socket.destroy()
    await a.h.close()
    holder.close()
    return r
  },
  async noPort() {
    const at = N.port()
    const holders = []
    for (let i = 0; i < 10; i++) {
      const h = N.net.createServer()
      await new Promise((r) => h.once('error', r).listen(at + i, '0.0.0.0', r))
      holders.push(h)
    }
    const a = await L.start({}, { CLAUDZILLA_ENVOY_PORT: String(at) })
    const who = await a.join('s')
    const r = [(await a.call('/expose', who))[0], (await a.call('/health'))[1].exposures]
    await a.call('/shutdown', who)
    await a.h.closed
    r.push(N.fs.existsSync(a.paths.lock))
    holders.forEach((h) => h.close())
    return r
  },
  // --- the review's items over the wire ---
  async perAddress() {
    const a = await N.side('s', 'n')
    await a.call('/expose', a.who)
    const at = (await a.health()).tlsPort
    const held = []
    for (let i = 0; i < 8; i++) held.push(await N.plain(at))
    await sleep(100)
    const ninth = await N.plain(at)
    const r = [await Promise.race([ninth.closed, sleep(2000).then(() => false)]), held.filter((c) => c.shut).length]
    held[0].socket.destroy()
    await sleep(100)
    const again = await N.plain(at)
    await sleep(100)
    r.push(again.shut)
    await a.h.close()
    return r
  },
  async idleRecords() {
    const p = await N.pair()
    const open = async (name) => {
      const c = await N.raw(p.tlsPort, N.identity(name))
      c.write(N.hello(p.e), N.msg('x'))
      return c
    }
    const c = await open('raw')
    await p.a.event('modal')
    await sleep(100)
    await p.a.t.advance(10000)
    await sleep(100)
    const r = [c.isShut()]
    const req = await p.a.modal()
    await p.a.call('/decline', { ...p.a.who, peer: req.peer })
    await p.a.t.advance(5000)
    r.push(await c.gone())
    await p.close()
    return r
  },
  async repliesWithdrawn() {
    const got = []
    for (const stop of ['end', 'block']) {
      const p = await N.pair()
      await p.accepted()
      await p.reply('queued')
      await p.b.event('reply')
      await p.answer(stop)
      await p.b.event('notice', 2)
      got.push((await p.b.events()).filter((e) => e.type === 'reply').length)
      await p.close()
    }
    return got
  },
  async oddTypes() {
    const p = await N.pair()
    const r = []
    for (const t of [['end'], ['msg'], 'constructor', 'toString']) {
      const c = await N.raw(p.tlsPort, N.identity('odd'))
      c.write(N.hello(p.e), { t, exposure: p.e, by: 'sender' })
      r.push(await c.gone())
    }
    await p.close()
    return r
  },
  async secondHello() {
    const p = await N.pair()
    const s2 = await p.a.join('s2', 'other')
    const other = (await p.a.call('/expose', s2))[1].exposure
    const c = await N.raw(p.tlsPort, N.identity('twice'))
    c.write(N.hello(p.e), N.hello(other))
    const r = [await c.gone()]
    await p.close()
    return r
  },
  async hideCloses() {
    const p = await N.pair()
    const s2 = await p.a.join('s2', 'other')
    await p.a.call('/expose', s2)
    const c = await N.raw(p.tlsPort, N.identity('hidden'))
    c.write(N.hello(p.e))
    await sleep(100)
    await p.a.call('/hide', p.a.who)
    const r = [await c.gone(), await N.refused(p.tlsPort)]
    await p.close()
    return r
  },
  async unread() {
    const p = await N.pair()
    const id = N.identity('slow')
    const c = await N.raw(p.tlsPort, id)
    c.write(N.hello(p.e), N.msg('x'))
    const req = await p.a.event('modal')
    await p.a.call('/accept', { ...p.a.who, peer: req.peer })
    c.socket.pause()
    let status
    for (let i = 0; i < 300 && status !== 'offline'; i++) {
      status = (await p.a.call('/send', { ...p.a.who, to: `${req.peer}/r`, text: '\x01'.repeat(16384) }))[1].status
    }
    c.socket.destroy()
    await p.close()
    return status
  },

  // --- against an exposing side whose handshake the test holds back ---
  async dialTimeout() {
    const x = await N.slow()
    x.hold = true
    const sending = x.send('hi')
    await L.until(() => x.held.length)
    await x.b.t.advance(5000)
    const r = [await Promise.race([sending, sleep(3000).then(() => 'hung')])]
    await x.close()
    return r
  },
  async endWhileDialing() {
    const x = await N.slow()
    await x.send('one')
    x.hold = true
    await x.drop()
    const redial = x.b.t.advance(1000)
    await L.until(() => x.held.length)
    await x.end()
    x.release()
    await redial
    const r = [Boolean(await L.until(() => x.frames.some((f) => f.t === 'end'), 2000)), Boolean(await L.until(() => x.open() === 0, 2000))]
    await x.close()
    return r
  },
  async endCloses() {
    const x = await N.slow()
    await x.send('one')
    await x.end()
    const r = [Boolean(await L.until(() => x.open() === 0, 2000))]
    await x.close()
    return r
  },
  async endCancelsRedial() {
    const x = await N.slow()
    await x.send('one')
    await x.drop()
    const pending = () => [...x.b.t.jobs].some((j) => j.ms === 1000 && !j.every)
    const r = [pending()]
    await x.end()
    r.push(pending())
    await x.close()
    return r
  },
  async leftWhileDialing() {
    const x = await N.slow()
    x.hold = true
    const sending = x.send('hi')
    await L.until(() => x.held.length)
    await x.b.call('/hide', { ...x.b.who, leave: true })
    x.release()
    const r = [await sending, x.frames.filter((f) => f.t === 'msg').length]
    await x.close()
    return r
  },
  async closingBeforeDial() {
    const x = await N.slow()
    const live = x.b.h.peers.live.bind(x.b.h.peers)
    let first = true
    // Closes the helper between the lookup and the dial
    x.b.h.peers.live = (at) => {
      const found = live(at)
      if (first) {
        first = false
        x.b.h.close()
      }
      return found
    }
    await x.send('hi').catch(() => {})
    await x.b.h.closed
    await sleep(200)
    const r = [x.connections]
    x.server.close()
    return r
  },
  async foreignExposure() {
    const x = await N.slow()
    await x.send('one')
    x.say({ t: 'state', exposure: 'other', state: 'blocked', reason: '' })
    const r = [Boolean(await L.until(() => x.open() === 0, 2000)), (await x.b.convs()).sender[0].state]
    await x.close()
    return r
  },
})
JS
LOG="$TMP/flows.log"
HELPER="$HELPER" TMP="$TMP" node "$TMP/flows.mjs" >"$LOG" 2>&1
check_eq "tls: first send waits, Accept releases it, then delivered" '["waiting","hello there",true,true,"pending",0,"accepted","hello there","writer","sb",true,"delivered"]' "$(res accept)"
check_eq "tls: newline, emoji, CJK, RTL; 16384 passes, 16385 too-long; 16 KiB of \\x01" '[["delivered","delivered","too-long","delivered"],3,true,true,true]' "$(res text)"
check_eq "tls: a reply reaches only the session in to, which wrote" '["delivered","unknown-peer","too-long","answer","notes","abox",0,["accepted"],[["abox","notes","accepted"]],0]' "$(res reply)"
check_eq "tls: End on either side, then a new Accept" '["ended","ended","waiting","ended","ended","waiting","three"]' "$(res ends)"
check_eq "tls: End while the sender is away: the next send reads ended, asks again, and Accept restarts it" '["accepted","ended","two","ended","accepted","accepted","delivered","back"]' "$(res endAway)"
check_eq "tls: a sender End with no connection stays local until the next message reopens" '["accepted","ended","waiting","pending","again",1]' "$(res senderEndAway)"
check_eq "tls: hide ends every conversation and each sender hears unexposed" '["unexposed","unexposed",0,0,0]' "$(res hideAll)"
check_eq "tls: Block holds after the sender withdrew, only for this exposure and a fingerprint" '[0,null,null,null,0,"blocked",[["blocked",64]],"blocked",null]' "$(res blockGone)"
check_eq "tls: an End during a send's dial sends nothing" '["cancelled","ended",["one"],"waiting"]' "$(res endBeforeSent)"
check_eq "tls: both sides End while away, the next message is accepted and replies arrive" '["waiting","accepted","delivered","back"]' "$(res bothEndAway)"
check_eq "tls: an ack for no waiting message changes nothing" '["ended",0]' "$(res madeUpAck)"
check_eq "tls: a failed write leaves the record as it was" '["offline","ended"]' "$(res failedWrite)"
check_eq "tls: a second End on an ended record cancels a dialling send" '["cancelled",1]' "$(res endTwice)"
check_eq "tls: End in one of two writing sessions tells the other" '[[],["here"]]' "$(res endOfTwo)"
check_eq "tls: a rate-limited message leaves the record as before the send" '["rate-limited",["declined"],"rate-limited",["declined"]]' "$(res firstLimited)"
check_eq "tls: a known name with a new fingerprint is refused for 5 s in each session, also once listed under that name, a first contact is not" '[false,"waiting",true,"new-fingerprint","new-fingerprint","offline","new-fingerprint","delivered","offline","new-fingerprint"]' "$(res newFingerprint)"
check_eq "routes: expose names this machine's fingerprint" true "$(sv "const a = await L.start(); const who = await a.join('s'); out((await a.call('/expose', who))[1].fp === (await a.call('/health'))[1].fp); await a.h.close()")"
check_eq "tls: a bare id a record holds under another fingerprint is ambiguous" '["ambiguous-id"]' "$(res twinId)"
check_eq "tls: a notice carries the machine name, also once the record is gone" '["abox","abox"]' "$(res noticeName)"
check_eq "tls: Decline and Block reach the sender, nothing delivered" '["declined","waiting","blocked","blocked",0]' "$(res refuse)"
check_eq "tls: hide pushes unexposed, closes the port, no redial" '["unexposed",0,true,0]' "$(res hide)"
check_eq "tls: hide of one of two sessions still says unexposed" '["unexposed",false]' "$(res hideOne)"
check_eq "tls: a silent session says unexposed" '["unexposed"]' "$(res silent)"
check_eq "tls: shutdown says unexposed, or ends from the sender" '["unexposed","ended"]' "$(res shutdowns)"
check_eq "tls: the last writer leaving ends the conversation" '["ended"]' "$(res leave)"
check_eq "tls: CLAUDZILLA_ENVOY_MODAL_MS closes the request, the sender reads declined" '["one","timeout",null,"declined",0]' "$(res timeout)"
check_eq "tls: after a Block each frame from that fingerprint is acked blocked" '[["blocked","blocked"],null,0]' "$(res blockedFrames)"
check_eq "tls: send and reply name the peer they wrote to, also for a bare id" '[true,true,null]' "$(res namedPeer)"
check_eq "tls: a half-written line is never delivered, the next send redials" '[1,"offline","delivered",2,"delivered"]' "$(res halfLine)"
check_eq "tls: a dropped pending connection redials and learns of the Accept" '[0,"accepted","delivered"]' "$(res redial)"
check_eq "tls: lookup: empty, unknown, bare id, ambiguous id" '["unknown-peer","unknown-peer","unknown-peer","unknown-peer","waiting","ambiguous-id"]' "$(res lookup)"
check_eq "tls: a failed dial makes no record" '["offline",0,"waiting",1]' "$(res unreachable)"
check_eq "tls: a server with another certificate gets zero bytes, and its entry goes" '["offline","refused",2,0,0,0]' "$(res wrongPin)"
check_eq "tls: no ack in 5 s is unconfirmed, never resent; a bad ack closes" '[null,"unconfirmed","unconfirmed",true,1]' "$(res noAck)"
check_eq "tls: refused unless a session is exposed, again after the last hide" '[true,false,true]' "$(res closedWhenNothingExposed)"
check_eq "tls: plain TCP, no certificate and TLS 1.2 are closed unread" '[true,true,true,null,0]' "$(res strangers)"
check_eq "tls: 5 s for handshake and hello, and for a first message" '[[false,false,false],true,true,true,false]' "$(res deadline)"
# macOS has one loopback address
if node -e "const s = require('net').createServer(); s.on('error', () => process.exit(1)); s.listen(0, '127.0.0.2', () => s.close())"; then
  check_eq "tls: the 33rd concurrent connection is refused" '[true,0,true,32]' "$(res crowd)"
else
  echo "skip: no second loopback address for the 33rd connection"
fi
check_eq "tls: 130 KiB with no newline closes, as does a longer line" '[true,true,null]' "$(res longLine)"
check_eq "tls: a frame of an unknown shape closes" '[true,null]' "$(res badFrames)"
check_eq "tls: unknown exposure gets unexposed and is closed" '[true,[{"t":"state","exposure":"not-here","state":"unexposed","reason":""}],null]' "$(res unknownExposure)"
check_eq "tls: fingerprint from the certificate, names cut to 64 bytes" '[true,true,64,64]' "$(res identityFromCert)"
check_eq "tls: a newer connection replaces the older" '[true,["accepted","delivered"],false]' "$(res replaced)"
check_eq "tls: busy TLS port falls back to the next" '[true,true]' "$(res busyPort)"
check_eq "tls: no free port: expose fails, shutdown still settles" '[500,0,false]' "$(res noPort)"
check_eq "tls: one address holds at most 8 connections" '[true,0,false]' "$(res perAddress)"
check_eq "tls: a connection without a live record is closed, also later" '[false,true]' "$(res idleRecords)"
check_eq "tls: an End or a Block withdraws the sender's unfetched replies" '[0,0]' "$(res repliesWithdrawn)"
check_eq "tls: a frame type that is no known string closes" '[true,true,true,true]' "$(res oddTypes)"
check_eq "tls: a second hello closes" '[true]' "$(res secondHello)"
check_eq "tls: hide closes that exposure's connections, others stay served" '[true,false]' "$(res hideCloses)"
check_eq "tls: a peer that never reads is cut off" '"offline"' "$(res unread)"
check_eq "tls: a dial is given up after 5 s" '["offline"]' "$(res dialTimeout)"
check_eq "tls: an End during a redial still reaches the exposer, then closes" '[true,true]' "$(res endWhileDialing)"
check_eq "tls: a sender-side End closes the connection" '[true]' "$(res endCloses)"
check_eq "tls: a sender-side End cancels the redial" '[true,false]' "$(res endCancelsRedial)"
check_eq "tls: a session gone during the dial sends nothing" '["offline",0]' "$(res leftWhileDialing)"
check_eq "tls: a closing helper starts no dial" '[0]' "$(res closingBeforeDial)"
check_eq "tls: a frame for another exposure closes and changes nothing" '[true,"pending"]' "$(res foreignExposure)"
check_eq "tls: a late dial of a closing helper writes End only while no other helper holds the lock" '[true,false]' "$(sv "const N = await import(T + '/net.mjs'); const net = await import('node:net'); const id = N.identity('late'); const run = async (other) => { const got = [], held = []; let rang; const dialled = new Promise(r => rang = r); const tls = N.tls.createServer({ key: id.keyPem, cert: id.certPem }, (s) => s.on('error', () => {}).on('data', (d) => got.push(...String(d).trim().split('\\n').map(l => JSON.parse(l).t)))); const to = await N.listen(tls); const mute = net.createServer((s) => { held.push(s.on('error', () => {})); rang() }); const port = await N.listen(mute); const a = await L.start(); const who = await a.join('s'); a.h.peers.update({ machine: 'm', fp: id.fingerprint, port, sessions: [{ id: 'e', name: 'n' }] }, '127.0.0.1', 0); a.call('/send', { ...who, to: 'e', text: 'x' }).catch(() => {}); await dialled; a.h.sender.sent(id.fingerprint + '/e', { fp: id.fingerprint, exposure: 'e', machine: 'm', name: 'n' }, 's'); const closing = a.h.close(); if (other) fs.writeFileSync(a.paths.lock, '1'); for (const s of held) s.pipe(net.connect(to, '127.0.0.1')).pipe(s); await closing; await new Promise(r => setTimeout(r, 100)); mute.close(); tls.close(); return got }; out([(await run(false)).includes('end'), (await run(true)).includes('end')])")"
check_eq "tls: neither side calls getPeerCertificate, which leaks before Node 24.12" '"waiting"' "$(sv "const N = await import(T + '/net.mjs'); N.tls.TLSSocket.prototype.getPeerCertificate = () => { throw new Error('leaks') }; const p = await N.pair(); out(await p.send('hi')); await p.close()" 2>/dev/null)"
check_eq "tls: an IPv4-mapped address is the same address" '["10.0.0.1","10.0.0.1"]' "$(js "const t = await import(new URL('transport.mjs', 'file://' + process.env.HELPER)); out(['::ffff:10.0.0.1', '10.0.0.1'].map(t.plainAddress))")"
check "tls: no message text in the log" not grep -qE 'hello there|secret|line' "$LOG"

check_eq "tls: a refusal is logged once per fingerprint per minute" '[1,2]' "$(sv "const N = await import(T + '/net.mjs'); const logs = []; console.error = (x) => /refused/.test(x) && logs.push(x); const a = await N.side('s', 'n'); await a.call('/expose', a.who); const at = (await a.health()).tlsPort; const twice = async () => { for (let i = 0; i < 2; i++) await (await N.raw(at, null)).gone() }; await twice(); const x = logs.length; await a.t.advance(60000); await a.call('/checkin', a.who); await twice(); out([x, logs.length]); await a.h.close()")"
check_eq "tls: a refusal names the whole address" '["envoy: connection limit (127.0.0.1)"]' "$(sv "const N = await import(T + '/net.mjs'); const logs = []; console.error = (x) => logs.push(x); const a = await N.side('s', 'n'); await a.call('/expose', a.who); const at = (await a.health()).tlsPort; const held = []; for (let i = 0; i < 9; i++) held.push(await N.plain(at)); await held[8].closed; out(logs); await a.h.close()")"

check_eq "last-seen: a mark, a header mark, ANSI, a header mark inside ANSI or any unseen character keeps the name's key" '[true,true,true,true,true,true,true,true]' "$(sv "$PEND msg('1', 'desktop'); await a.call('/accept', { ...who, peer: F + '/' + e }); const r = []; for (const [i, name] of ['desk\\u200etop', 'desk\\u203atop', 'desk\\u001b[31mtop', 'desk\\u200btop', 'desk\\u001b\\u203a[31mtop', 'desk\\u034ftop', 'desk\\ufe0ftop', 'desk\\u2800top'].entries()) { msg('2', name, String(i).repeat(64)); const req = (await a.call('/checkin', who))[1].modal; r.push(req.fpChanged); await a.call('/decline', { ...who, peer: req.peer }) } out(r); await a.h.close()")"
check_eq "last-seen: an accent written as its own character keeps the name's key" 'true' "$(sv "$PEND msg('1', 'caf\\u00e9'); await a.call('/accept', { ...who, peer: F + '/' + e }); msg('2', 'cafe\\u0301', '1'.repeat(64)); out((await a.call('/checkin', who))[1].modal.fpChanged); await a.h.close()")"
check_eq "routes: expose and health carry a failed multicast join" '[true,true,true]' "$(sv "console.error = () => {}; const a = await L.start({}, { CLAUDZILLA_ENVOY_MCAST: '10.0.0.1:' + L.mport }); const who = await a.join('s'); const x = (await a.call('/expose', who))[1]; const h = (await a.call('/health'))[1]; out([typeof x.exposure === 'string', typeof x.error === 'string', x.error === h.multicast]); await a.h.close()")"

# --- redial ---
R="const L = await import(T + '/lib.mjs'); const t = L.clock(); const at = []; const r = new m.Redialer({ clock: t.clock, dial: async () => { at.push(t.now); return false } });"
check_eq "backoffMs: doubles to 30 s" '[1000,2000,4000,8000,16000,30000,30000]' "$(js "out([0, 1, 2, 3, 4, 5, 9].map(m.backoffMs))")"
check_eq "redial waits 1, 2, 4, 8, 16, then 30 s" '[1000,3000,7000,15000,31000,61000,91000]' "$(js "$R r.onDrop('pending', 0); await t.advance(91000); out(at)")"
check_eq "redial runs only while pending or accepted" '[[0,0,0,0],1]' "$(js "$R const n = ['declined', 'blocked', 'ended', 'unexposed'].map(s => { r.onDrop(s, 0); return t.jobs.size }); r.onDrop('accepted', 0); out([n, t.jobs.size])")"
check_eq "redial stops when the conversation ends" '[0,[1000]]' "$(js "$R r.onDrop('accepted', 0); await t.advance(1000); r.cancel(); const n = t.jobs.size; await t.advance(100000); out([n, at])")"
check_eq "redial: cancel during a dial schedules nothing" 0 "$(js "$R let fail; const s = new m.Redialer({ clock: t.clock, dial: () => new Promise(ok => { fail = () => ok(false) }) }); s.onDrop('pending', 0); const p = t.advance(1000); s.cancel(); fail(); await p; out(t.jobs.size)")"
check_eq "redial: a connection resets the wait" '[1000,2000]' "$(js "$R r.onDrop('pending', 0); await t.advance(1000); r.cancel(); r.onConnected(); r.onDrop('pending', 0); await t.advance(1000); out(at)")"

[ "$skipped" = 0 ] || echo "envoy-helper: $skipped skipped"
summary envoy-helper
