export type ExposerEntry = { peer: string; machine: string; fp: string; exposure: string; state: string }
export type SenderEntry = { peer: string; machine: string; name: string; state: string }
export type Conversations = { exposer: ExposerEntry[]; sender: SenderEntry[] }

declare module 'claude-code' {
  interface PluginState {
    envoy: { secret: string; exposure: string; conversations: Conversations; seq: number; wrote: boolean }
  }
}
