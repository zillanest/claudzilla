// What the StatusLine draw reads; a contract file imports nothing, so hud is HudState and palette is Palette by shape.
export type View = { sid: string; now: number; hud: { [key: string]: string | undefined }; palette: object; own: boolean; waitOver: boolean }

declare module 'claude-code' {
  interface PluginState {
    primer: { look: number; shown: string }
    colophon: { view: View | null; printed: string }
  }
}
