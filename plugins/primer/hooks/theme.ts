// The terminal code that sets the background, or gives the terminal its own back.
export const osc = (background: string | undefined) => (background?.startsWith('#') ? `\x1b]11;${background}\x07` : '\x1b]111\x07')

// A write through a link would land in the clone.
export function refusal(file: { isLink: boolean; realPath?: string }, clone: string): string | undefined {
  if (file.isLink || file.realPath?.startsWith(`${clone}/`)) return 'run ./install.sh'
}
