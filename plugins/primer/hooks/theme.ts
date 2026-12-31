export type Look = { background: string; text: string; bold: string }

const CODES = [['11', '111'], ['10', '110'], ['5;0', '105;0']] as const

// Which colours a string of codes sets.
export const setBy = (codes: string): string[] => CODES.map(([set]) => set).filter(set => codes.includes(`]${set};#`))

// The terminal codes that set the background, plain text and bold text, or give the terminal its own back where `ours` set one.
export const osc = (look?: Look, ours: readonly string[] = []) => {
  // On the terminal's own background, a theme's text may not be readable.
  const ink = look?.background.startsWith('#') ? look : undefined
  const colours = [look?.background, ink?.text, ink?.bold.startsWith('#') ? ink.bold : ink?.text]
  return CODES.map(([set, reset], i) => (colours[i]?.startsWith('#') ? `\x1b]${set};${colours[i]}\x07` : ours.includes(set) ? `\x1b]${reset}\x07` : '')).join('')
}

// A write through a link would land in the clone.
export function refusal(file: { isLink: boolean; realPath?: string }, clone: string): string | undefined {
  if (file.isLink || file.realPath?.startsWith(`${clone}/`)) return 'run ./install.sh'
}
