import { unmark } from './lists'
import type { RowEnd } from './markdown'

// A card's top, output or bottom edge, also when the drag cut off one end. A box drawn inside a card still has the card's side in front, and a grid table's rule has a ┼.
const EDGE = /^[^│┼]*─[╮╯┤]$|^[╰├]─[^┼]*─[╯┤]$|^╰─+$/
// The rail, a heading's fold arrow, a quote's bar and a card's left side; a prompt card stands off the rail, after spaces. A blank row has no space after them once its right side goes. The rail matches once and the bar repeats after it; spaces or the reply bullet before the bar stay.
const LEFT = /^(?: +│(?: |$)|[▾▸](?: |$)|(?:│(?: |$)){1,2})?(● | *)(?:▎(?: |$))*/
const ARROW = '│ → │'

// A table is one entry: its drawn rows in `text`, and its Markdown in `table`.
export type ScreenLine = { text: string; end?: RowEnd; table?: string }

const MAX_ROWS = 500
const records = new Map<string, ScreenLine[]>()

/** Keeps the lines a row drew, newest last, so a copy can join the ones folio wrapped. */
export function setLines(row: string, lines: ScreenLine[]): void {
  records.delete(row)
  records.set(row, lines)
  if (records.size > MAX_ROWS) records.delete(records.keys().next().value!)
}

export function forgetLines(): void {
  records.clear()
}

// The marker folio draws before a ref that opens a peek card.
const unpeek = (s: string) => s.replace(/[▸▾] (?=[A-Z][a-z]+ [1-9]|[1-9]\d?[A-Z]\b)|(?<=^ *|(?:,|\band) )[▸▾] (?=[1-9]\d?\b)/g, '')

// The reply bullet and a list marker are drawn apart from the recorded text.
const key = (s: string) => unpeek(s.trim()).replace(/^● /, '').replace(/^(?:[-*+]|\d+[.)]|[a-z]+[.)]|[☐☑])\s+/, '')

// The line under a table's header, between its rows or at its bottom, which can hold Copy.
const RULE = /^ *─+(?: [⧉✓].*)?$/
const LABEL = /^ *─* ?(?:⧉ Copy|✓ Copied) ─$/
// A table row whatever its column gaps, list marker and peek arrows.
const cells = (s: string) => key(unmark(s)).replace(/[▸▾] /g, '').replace(/ +/g, ' ').trim()

type Row = { text: string; code: boolean; md?: string }

/** Turns each whole table into one Markdown row, and drops the lines of a table the drag cut. */
function takeTables(rows: Row[]): Row[] {
  // The longest match wins, as a table can start with all the rows of an earlier one; of equal ones, the newest.
  const tables = [...records.values()].flat().reverse().flatMap(l => {
    const drawn = l.table ? l.text.split('\n').filter(r => !RULE.test(r)).map(cells).filter(Boolean) : []
    return drawn.length ? [{ md: l.table!, drawn }] : []
  }).sort((a, b) => b.drawn.length - a.drawn.length)
  const text = rows.map(r => (r.code || RULE.test(r.text) ? '' : cells(r.text)))
  const at = text.flatMap((t, i) => (t ? [i] : []))
  const inTable = (i: number) =>
    !!text[i] && tables.some(t => t.drawn.some(d => d === text[i] || (i === 0 && d.endsWith(text[i]!)) || (i === rows.length - 1 && d.startsWith(text[i]!))))
  const out: Row[] = []
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i]!
    const p = at.indexOf(i)
    // The line under the header tells a table from a list with the same words.
    const whole = p < 0 ? undefined : tables.find(t => t.drawn.every((d, n) => d === text[at[p + n]!]) && rows.slice(i, at[p + t.drawn.length - 1]! + 2).some(r => !r.code && RULE.test(r.text)))
    if (whole) {
      out.push({ ...row, md: whole.md })
      i = at[p + whole.drawn.length - 1]!
      if (RULE.test(rows[i + 1]?.text ?? '')) i++
    } else if (row.code || !(LABEL.test(row.text) || (RULE.test(row.text) && (inTable(i - 1) || inTable(i + 1))))) out.push(row)
  }
  return out
}

/** The selection without folio's rail and card borders, a whole table as Markdown. */
export function cleanSelection(text: string): string {
  const input = text.split('\n').map(line => line.trimEnd())
  // Side by side diff cards: one row of each pair has the arrow, so it tells where the middle sides stand. Counted from both ends, as the drag can cut a row at either.
  const pair = input.find(line => line.includes(ARROW)) ?? ''
  const start = pair.indexOf(ARROW)
  const rows = takeTables(input.flatMap(line => {
    if (EDGE.test(line.replace(/^│ ?/, ''))) return []
    const at = pair ? [start, line.length - pair.length + start].find(n => n > 0 && /^│ [→ ] │/.test(line.slice(n))) : undefined
    // Spaces for the middle sides keep the columns.
    const row = at ? `${line.slice(0, at)}  ${line[at + 2]}  ${line.slice(at + 5)}` : line
    const text = row.replace(/ *│$/, '').replace(/ ╌{3,} \d+ lines?$/, '').replace(LEFT, '$1').trimEnd()
    // A card's row has a right side, or the rail and its left side when the drag cut that off; its text is code.
    const code = /│$|^│ │/.test(row)
    return [{ text: code ? text : unpeek(unmark(text)), code }]
  }))
  const indent = rows.reduce((least, row) => (row.text && !row.md ? Math.min(least, row.text.search(/[^ ]/)) : least), Infinity)
  const lines = rows.flatMap(row => row.md?.split('\n') ?? [row.text.slice(indent)])
  const joins: { text: string; next: string; end: RowEnd }[] = []
  for (const rec of records.values())
    rec.forEach((a, i) => {
      if ((a.end === 'wrap' || a.end === 'cut') && rec[i + 1]) joins.push({ text: key(a.text), next: key(rec[i + 1].text), end: a.end })
    })
  const at = lines.flatMap((l, i) => (l ? [i] : []))
  const first = at[0] ?? 0
  const last = at[at.length - 1] ?? 0
  let out = lines[0] ?? ''
  for (let k = 1; k < lines.length; k++) {
    const a = key(lines[k - 1])
    const b = key(lines[k])
    const hit =
      a && b && joins.find(j => (j.text === a || (k - 1 === first && j.text.endsWith(a))) && (j.next === b || (k === last && j.next.startsWith(b))))
    out += hit ? (hit.end === 'wrap' ? ' ' : '') + lines[k].trimStart() : `\n${lines[k]}`
  }
  return out.replace(/^\n+|\n+$/g, '')
}

/** What to append to the draft so the selection lands on its own rows as a Markdown quote; empty with nothing to quote. */
export function quoteFill(draft: string, selection: string): string {
  const clean = cleanSelection(selection)
  if (!clean) return ''
  const quote = clean.split('\n').map(row => (row ? `> ${row}` : '>')).join('\n')
  return `${draft && !draft.endsWith('\n') ? '\n' : ''}${quote}\n\n`
}
