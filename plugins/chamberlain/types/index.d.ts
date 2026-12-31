declare module 'claude-code' {
  interface EngineInterface {
    chamberlain: { open: (path?: string) => Promise<void> }
    primer: {
      setTheme: (text: string) => Promise<{ saved: true } | { refused: string }>
      paint: (look: { background: string; text: string; bold: string }) => Promise<void>
    }
  }
  interface PluginState {
    primer: { look: number; shown: string }
  }
}

export {}
