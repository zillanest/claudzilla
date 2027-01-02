import { fileTarget } from './markdown'

// `span`: a code span's text or a Markdown link's target. `to`: the last line of a `path:N-M` range.
export type Mention = { span: string; path: string; line: number; to?: number; bare: boolean }

// `[text](url)` or `[text][ref]`, one bracket pair allowed in the text, or a ``double`` code span.
const WHOLE = /\[(?:[^[\]\n]|\[[^[\]\n]*\])*\](?:\([^)\n]*\)|\[[^\]\n]*\])|``.+?``/.source
// One of those, or a code span; they are matched first so a span inside a link stays the link's.
const SPAN = new RegExp(`(${WHOLE})|\`([^\`\\n]+)\``, 'g')
// `path`, `path:N`, `path:N-M` or `path:N:col`; the line is the first number.
const PATH = /^([^\s:]+)(?::(\d+)(?:-(\d+)|:\d+)?)?$/
// `:N` or `:N-M` after a cite on the same line: more lines of that file.
const FOLLOW = /^:(\d+)(?:-(\d+))?$/
const VERSION = /^v?\d+(\.\d+)+$/
// A whole Markdown link: its `[text](`, then the target, bare or in `<>`, then an optional title.
const TARGET = /^(\[.*\]\()(?:<([^<>]+)>|([^)\s]+))(?:\s+(?:"[^"]*"|'[^']*'))?\)$/
// A link target's path, then `:N`, `:N-M`, `:N:col`, `#LN`, `#LN-LM`, `#LN-M` or a heading's `#anchor`.
const PLACE = /^([^#]+?)(?::(\d+)(?:-(\d+)|:\d+)?)?(?:#(?:L(\d+)(?:-L?(\d+))?)?.*)?$/

// A link, a code span or a bare URL; the one group keeps them as the odd pieces of a split.
const KEPT = new RegExp(`(${WHOLE}|\`[^\`\\n]+\`|https?:\\/\\/\\S+)`)
// A fence line, also in a quote or a list item; a backtick after it makes it inline code.
const FENCE = /^(?:\s*(?:>|(?:[-*+]|\d+[.)])\s))*\s*(`{3,}(?!.*`)|~{3,})/

// Runs `fn` on each line outside ``` / ~~~ fences.
function eachLine(text: string, fn: (line: string) => string): string {
  let fence = ''
  return text
    .split('\n')
    .map(line => {
      const mark = line.match(FENCE)?.[1]
      if (mark && (!fence || mark.startsWith(fence))) fence = fence ? '' : mark
      return fence || mark ? line : fn(line)
    })
    .join('\n')
}

// Runs `fn` on each code span outside fences and links, and `onFile` on each Markdown link to a file, never an image; the answer replaces the span or link.
export const spans = (text: string, fn: (span: string) => string | undefined, onFile?: (target: string, open: string) => string | undefined): string =>
  eachLine(text, line =>
    line.replace(SPAN, (all, link: string | undefined, span: string | undefined, at: number) => {
      if (!link) return fn(span!) ?? all
      const [, open, angled, bare] = (onFile && !/[!\\]/.test(line[at - 1] ?? '') && link.match(TARGET)) || []
      const target = angled ?? bare
      return (target && fileTarget(target) && onFile!(target, open!)) || all
    }),
  )

// Runs `fn` on the text outside fences, code spans, links and bare URLs.
export const prose = (text: string, fn: (run: string) => string): string =>
  eachLine(text, line => line.split(KEPT).map((piece, i) => (i % 2 ? piece : fn(piece))).join(''))

const decoded = (path: string) => {
  try {
    return decodeURIComponent(path)
  } catch {
    return path
  }
}

// Code spans that look like one file path, and Markdown links to a file.
export function mentions(text: string): Mention[] {
  const found: Mention[] = []
  const lineEnd = (to: string | undefined, line: number) => (to && Number(to) > line ? { to: Number(to) } : {})
  eachLine(text, row => {
    let last: string | undefined
    spans(row, span => {
      const [, from, to] = span.match(FOLLOW) ?? []
      if (from && last) return void found.push({ span, path: last, line: Number(from), ...lineEnd(to, Number(from)), bare: false })
      const [, path, line, end] = span.match(PATH) ?? []
      if (path && !path.startsWith('-') && !VERSION.test(path) && (path.includes('/') || /\.\w+$/.test(path) || path.includes('-'))) {
        found.push({ span, path, line: line ? Number(line) : 1, ...lineEnd(end, Number(line)), bare: !line })
        last = path
      }
      return undefined
    }, target => {
      const [, path, n, nEnd, l, lEnd] = target.match(PLACE) ?? []
      if (!path) return undefined
      const line = l ?? n
      last = decoded(path)
      found.push({ span: target, path: last, line: line ? Number(line) : 1, ...lineEnd(l ? lEnd : nEnd, Number(line)), bare: !line })
      return undefined
    })
    return row
  })
  return found
}

// Each span or link target in `hrefs` as a markdown link to its href.
export function linked(text: string, hrefs: Map<string, string>): string {
  return (
    spans(text, span => {
      const href = hrefs.get(span)
      return href ? `[\`${span}\`](${href})` : undefined
    }, (target, open) => {
      const href = hrefs.get(target)
      return href && `${open}${href})`
    })
      // A follow-on `:N` link takes the space before it, so a one-digit line still presses on 3 cells.
      .replace(/ \[(`:\d[\d-]*`\]\(file:)/g, '[ $1')
  )
}

// `(`, `)`, `#` and `?` survive encodeURI but would end the markdown link or start a fragment or query.
export const href = (path: string, line: number, to?: number) =>
  `file://${encodeURI(path).replace(/[()#?]/g, c => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)}#L${line}${to ? `-L${to}` : ''}`
