export type Look = { background: string; text: string; bold: string }

const code = (set: string, reset: string, colour?: string) => `\x1b]${colour?.startsWith('#') ? `${set};${colour}` : reset}\x07`

// The terminal codes that set the background, plain text and bold text, or give the terminal its own back.
export const osc = (look?: Look) => {
  // On the terminal's own background, a theme's text may not be readable.
  const ink = look?.background.startsWith('#') ? look : undefined
  return code('11', '111', look?.background) + code('10', '110', ink?.text) + code('5;0', '105;0', ink?.bold.startsWith('#') ? ink.bold : ink?.text)
}

// A write through a link would land in the clone.
export function refusal(file: { isLink: boolean; realPath?: string }, clone: string): string | undefined {
  if (file.isLink || file.realPath?.startsWith(`${clone}/`)) return 'run ./install.sh'
}
