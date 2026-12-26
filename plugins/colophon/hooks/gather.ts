const record = (v: unknown): Record<string, any> | undefined =>
  typeof v === 'object' && v !== null && !Array.isArray(v) ? v : undefined
const parseJson = (text: string) => {
  try {
    return record(JSON.parse(text))
  } catch {
    return undefined
  }
}
const count = (v: unknown) => (typeof v === 'number' && v > 0 ? v : 0)

// draw.ts prints its strings as is: every outside string goes through here
export function sanitize(text: string): string {
  return text.replace(/[\x00-\x1f\x7f-\x9f]/g, ' ').replace(/\p{Surrogate}/gu, '\ufffd')
}

export function shortModel(raw: string): string {
  const m = /^(?:.*[./])?claude-([a-z]+)-(\d+)(?:[-.](\d{1,2}))?(?:[-@]\d{8})?(?:-v\d+(?::\d+)?)?(?:\[1m\])?$/.exec(raw)
  if (!m) return sanitize(raw)
  const [, family, major, minor] = m
  return `${family![0]!.toUpperCase()}${family!.slice(1)} ${major}${minor ? `.${minor}` : ''}`
}

export function effortFromWelcome(text: string): string | undefined {
  return /\bwith (\w+) effort\b/.exec(text)?.[1]
}

export function resetEpoch(resetsAt: string | undefined): number | undefined {
  if (!resetsAt || !/^\d{4}-\d\d-\d\d(T|$)/.test(resetsAt)) return undefined
  // no offset means UTC; Date.parse would read it as local time
  const ms = Date.parse(/T[\d:.]+$/.test(resetsAt) ? `${resetsAt}Z` : resetsAt)
  return Number.isNaN(ms) ? undefined : Math.floor(ms / 1000)
}

export function resetIn(epochSec: number | undefined, nowMs: number): string | undefined {
  if (epochSec === undefined) return undefined
  const left = Math.floor((epochSec - Math.floor(nowMs / 1000)) / 60)
  if (left <= 0) return undefined
  const h = Math.floor(left / 60)
  return h >= 24 ? `${Math.floor(h / 24)}d${h % 24}h` : `${h}h${left % 60}m`
}

// first and last character of the local part only: tells accounts apart without showing the address
export function maskEmail(email: string): string {
  return email.replace(/^(.).+(.)@/su, '$1\u2026$2@').replace(/^(.).?@/su, '$1\u2026@')
}

export function parseAccount(claudeJson: string): { profile?: string; uuid?: string; tier?: string; hasOauth: boolean; apiAccount: boolean } {
  const file = parseJson(claudeJson)
  const oauth = record(file?.oauthAccount)
  const text = (v: unknown) => (typeof v === 'string' && v ? v : undefined)
  const email = text(oauth?.emailAddress)
  const uuid = text(oauth?.accountUuid)
  const tier = text(oauth?.organizationRateLimitTier)
  return {
    ...(email && { profile: sanitize(maskEmail(email)) }),
    ...(uuid && { uuid }),
    ...(tier && { tier: sanitize(tier) }),
    hasOauth: oauth !== undefined,
    apiAccount: file !== undefined && !('oauthAccount' in file),
  }
}

export async function acctId(uuid: string): Promise<string> {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(uuid))
  return Array.from(new Uint8Array(hash, 0, 4), b => b.toString(16).padStart(2, '0')).join('')
}

// host of a base URL (brackets kept for IPv6)
const apiHost = (url: string) =>
  url.replace(/^[a-z][a-z0-9+.-]*:\/\//i, '').replace(/[/?#].*/s, '').replace(/^.*@/s, '').replace(/:\d*$/, '')

export function loginOf(
  env: { apiKey?: string; authToken?: string; baseUrl?: string },
  account: ReturnType<typeof parseAccount>,
  hasCost: boolean,
  hasRateLimits: boolean,
): { api: boolean; host?: string } {
  // rate limits only come with subscription billing, whatever the environment says
  const api = !hasRateLimits && Boolean(env.apiKey || env.authToken || (account.apiAccount && hasCost))
  return api ? { api, host: sanitize(apiHost(env.baseUrl ?? '')) || 'api key' } : { api }
}

export function startOf(headLines: string[]): number | undefined {
  for (const line of headLines) {
    const ts = resetEpoch(parseJson(line)?.timestamp)
    if (ts) return ts
  }
  return undefined
}

// percent of the TTL used and whole minutes left
export function cacheFigure(expiresSec: number, ttlSec: number, nowSec: number): { cch: number; note: string } {
  // clamped: a clock stepped back puts the reply in the future
  const left = Math.min(ttlSec, Math.max(0, expiresSec - nowSec))
  return { cch: Math.trunc((1 - left / ttlSec) * 100), note: left > 0 ? `${Math.floor((left + 59) / 60)}m` : 'cold' }
}

// Each main-chat request restarts the prompt cache TTL; a pure cache read keeps the TTL the last write chose.
export function cacheClock(lines: string[]): { last?: number; ttl?: number } {
  let seen = false
  let last: number | undefined
  let ttl: number | undefined
  for (let i = lines.length - 1; i >= 0 && ttl === undefined; i--) {
    if (!lines[i]!.includes('"assistant"')) continue
    const e = parseJson(lines[i]!)
    const usage = record(e?.message?.usage)
    if (e?.type !== 'assistant' || e.isSidechain || !usage) continue
    // a synthetic reply (API error) sent nothing
    if (!seen && count(usage.input_tokens) + count(usage.cache_read_input_tokens) + count(usage.cache_creation_input_tokens) > 0) {
      seen = true
      last = resetEpoch(e.timestamp)
    }
    if (!seen) continue
    if (count(usage.cache_creation?.ephemeral_1h_input_tokens)) ttl = 3600
    else if (count(usage.cache_creation?.ephemeral_5m_input_tokens)) ttl = 300
  }
  return { last, ttl }
}

export function cacheAt({ last, ttl }: ReturnType<typeof cacheClock>, nowSec: number): { cch: number; note: string } {
  if (last === undefined) return { cch: 0, note: 'hot' }
  if (ttl === undefined) return { cch: 100, note: 'cold' }
  return cacheFigure(last + ttl, ttl, nowSec)
}

export function skillFromTranscript(lines: string[]): string | undefined {
  for (let i = lines.length - 1; i >= 0; i--) {
    if (!lines[i]!.includes('"Skill"')) continue
    const content = parseJson(lines[i]!)?.message?.content
    if (!Array.isArray(content)) continue
    for (let j = content.length - 1; j >= 0; j--) {
      const block = content[j]
      const skill = block?.type === 'tool_use' && block.name === 'Skill' ? block.input?.skill : undefined
      if (typeof skill === 'string' && skill) return sanitize(skill)
    }
  }
  return undefined
}

export function parseStatus(text: string): { branch?: string; dirty: string } {
  let branch: string | undefined
  let changed = 0
  let untracked = 0
  for (const line of text.split('\n')) {
    if (line.startsWith('# branch.head ')) {
      const head = line.slice(14)
      branch = head === '(detached)' ? undefined : sanitize(head) || undefined
    } else if (line.startsWith('?')) untracked++
    else if (/^[12u]/.test(line)) changed++
  }
  if (!branch) return { dirty: '' }
  return { branch, dirty: [changed && `!${changed}`, untracked && `?${untracked}`].filter(Boolean).join(' ') }
}
