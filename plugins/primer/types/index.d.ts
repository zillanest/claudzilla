declare module 'claude-code' {
  interface EngineInterface {
    chamberlain: { open: (path?: string) => Promise<void> }
    primer: {
      open: (opts?: { topic?: string }) => Promise<void>
      setTheme: (text: string) => Promise<{ saved: true } | { refused: string }>
      paint: (look: { background: string; text: string; bold: string }) => Promise<void>
    }
  }
  interface PluginState {
    primer: { tocTop: number; bodyTop: number; split: number; look: number; shown: string; painted: string[] }
  }
}

export {}
