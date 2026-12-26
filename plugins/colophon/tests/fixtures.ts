import type { SessionUsage } from 'claude-code'

export const SUBSCRIPTION_USAGE: SessionUsage = {
  startedAt: 1798291679174,
  context: { tokens: 53300, window: 1000000, percent: 5 },
  rateLimits: [
    { kind: 'five_hour', percentUsed: 20, resetsAt: '2026-12-26T18:20:00.000Z' },
    { kind: 'seven_day', percentUsed: 9, resetsAt: '2026-12-29T09:00:00.000Z' },
  ],
  cost: { usd: 0.01148425 },
  promptCache: { isWarm: true, expiresAt: 1798295283334, ttl: '1h', recacheTokens: 53300 },
}

// StatusLine props at a 130-column terminal; `text` is left to each test.
export const LIVE_PROPS = { columns: 126, maxRows: 5, isManaged: false, isWorking: false }
