// Dark and Light: every key known; Light: every key set, each text colour readable on white, a lit row and a card.
//   node --experimental-strip-types tests/palette-contrast.mjs
import { readFileSync } from 'node:fs'
import { DEFAULTS, mergePalette } from '../plugins/margin/hooks/palette.ts'

const L = h => {
  const [r, g, b] = [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16) / 255).map(v => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
const ratio = (a, b) => {
  const [x, y] = [L(a), L(b)].sort((p, q) => q - p)
  return (x + 0.05) / (y + 0.05)
}
const flat = (t, at = '') => Object.entries(t).flatMap(([k, v]) => (typeof v === 'string' ? [[at + k, v]] : flat(v, `${at}${k}.`)))
const read = name => JSON.parse(readFileSync(new URL(`../claude/palettes/${name}.json`, import.meta.url), 'utf8'))

const bad = ['dark', 'light'].flatMap(name => mergePalette(read(name), DEFAULTS, '').ignored.map(k => `${name}.json: ${k} is no palette key or colour`))
const light = Object.fromEntries(flat(read('light')))
for (const [k] of flat(DEFAULTS)) if (!light[k]) bad.push(`light.json: ${k} is missing`)

let n = 0
const reads = (k, bg, need, on) => {
  n++
  const r = ratio(light[k], bg)
  if (!(r >= need)) bad.push(`${k} on ${on}: ${r.toFixed(2)} < ${need}`)
}
const NOT_TEXT = /pill|lit$|card|flash|tableLine|divider|hairline|faded|track|pane$|background$/
const QUIET = /faint$|rampLow/
for (const k of Object.keys(light)) if (!NOT_TEXT.test(k))
  for (const [on, bg] of [['white', '#ffffff'], ['a lit row', light['shared.lit']], ['a card', light['margin.card']]])
    reads(k, bg, QUIET.test(k) ? (on === 'white' ? 3 : 2.5) : on === 'white' ? 4.5 : 3.8, on)
const PILLS = [['margin.status.M', 'yellow'], ['margin.status.A', 'green'], ['margin.status.D', 'red'], ['margin.status.R', 'blue'], ['margin.status.?', 'cyan'], ['shared.muted', 'gray'], ['shared.label', 'purple']]
for (const [k, pill] of PILLS) reads(k, light[`margin.pill.${pill}`], 4, `the ${pill} pill`)

console.log(bad.length ? bad.join('\n') : `${n}/${n} readable`)
process.exitCode = bad.length ? 1 : 0
