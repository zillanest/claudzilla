import { expect, test } from 'claude-code/testing'
import { DEFAULTS, fileOfName, labelOf, labelOfName, mergePalette, nameOfText, readPalette, readTheme, themeText } from '../hooks/palette'
import { TABLE_FIT, TABLE_LINE, applyPalette } from '../hooks/kit'

test('no palette gives the defaults', () => {
  expect(mergePalette(undefined)).toEqual({ palette: DEFAULTS, ignored: [] })
})
test('a set key wins and the rest keep their defaults', () => {
  const { palette, ignored } = mergePalette({ shared: { label: '#112233' }, margin: { types: { fix: '#AABBCC' }, pill: { red: '#010203' } }, hud: { session: '#0a0b0c' } })
  expect(ignored).toEqual([])
  expect([palette.shared.label, palette.margin.types.fix, palette.margin.pill.red, palette.hud.session]).toEqual(['#112233', '#AABBCC', '#010203', '#0a0b0c'])
  expect([palette.shared.faint, palette.margin.compacted, palette.margin.types.feat]).toEqual(['#4f5c68', '#8c7850', '#98c379'])
})
test('a bad value is ignored and named', () => {
  const { palette, ignored } = mergePalette({ hud: { rampHot: 'orange', note: '#12\u001b[0m', track: '#12345', sweep: 5 }, margin: { status: { M: null } } })
  expect(ignored).toEqual(['palette.hud.rampHot', 'palette.hud.note', 'palette.hud.track', 'palette.hud.sweep', 'palette.margin.status.M'])
  expect(palette).toEqual(DEFAULTS)
})
test('a shared key set under a component table is ignored and named', () => {
  const { palette, ignored } = mergePalette({ margin: { label: '#112233' }, hud: { faint: '#112233' } })
  expect(ignored).toEqual(['palette.margin.label', 'palette.hud.faint'])
  expect(palette).toEqual(DEFAULTS)
})
test('unknown tables, keys and shapes are named', () => {
  expect(mergePalette({ nope: { lit: '#112233' }, margin: { types: { chore: '#112233' }, pill: '#112233' }, shared: ['#112233'] }).ignored)
    .toEqual(['palette.nope', 'palette.margin.types.chore', 'palette.margin.pill', 'palette.shared'])
  expect(mergePalette('dark').ignored).toEqual(['palette'])
})
test('merging leaves DEFAULTS as they were', () => {
  mergePalette({ shared: { label: '#112233' }, margin: { types: { fix: '#112233' } } })
  expect([DEFAULTS.shared.label, DEFAULTS.margin.types.fix]).toEqual(['#a396d2', '#e06c75'])
})
test('shared.tableLine is a palette key', () => {
  expect(mergePalette({ shared: { tableLine: '#123456' } }).palette.shared.tableLine).toBe('#123456')
})
test('folio.tableLine is gone and named as ignored', () => {
  expect(mergePalette({ folio: { tableLine: '#123456' } }).ignored).toEqual(['palette.folio'])
})
test('shared.flash is a palette key', () => {
  expect(mergePalette({ shared: { flash: '#123456' } }).palette.shared.flash).toBe('#123456')
})

test('the usage keys have their defaults', () => {
  expect(DEFAULTS.margin.usage).toEqual({ systemTools: '#c9a27e', skills: '#d9a441' })
})
test('a usage key set by the user is read', () => {
  expect(mergePalette({ margin: { usage: { skills: '#123456' } } }).palette.margin.usage.skills).toBe('#123456')
})
test('applyPalette sets TABLE_LINE from shared.tableLine', () => {
  applyPalette(mergePalette({ shared: { tableLine: '#123456' } }).palette)
  expect(TABLE_LINE).toBe('#123456')
  applyPalette(DEFAULTS)
})
test("margin's tables take folio's layout: gap 3 to 6, no bar", () => {
  expect(TABLE_FIT).toEqual({ gap: 3, gapMax: 6, bar: false })
})

const CLAUDZILLA_BG = '#000000'
const DARK = { shared: { label: '#c4a494', background: '#1c1c1c', text: '#cccccc', bold: '#e7e7e7' } }
const LIGHT = { shared: { label: '#6a4fb0', background: '#ffffff', text: '#333333', bold: '#000000' } }
const SHIPPED = { 'palettes/dark.json': DARK, 'palettes/light.json': LIGHT }
// A config folder of these files (a string is its raw text) with this theme picked.
const reads: string[] = []
const host = (theme: unknown, files: Record<string, unknown> = {}, shown?: string) => {
  reads.length = 0
  return {
    state: { get: async () => ({ value: shown, version: 0 }) },
    env: { get: async (key: string) => (key === 'CLAUDE_CONFIG_DIR' ? '/cfg' : undefined) },
    config: { list: async () => [{ key: 'other', value: 1 }, { key: 'theme', value: theme }] },
    fs: {
      read: async (path: string) => {
        reads.push(path)
        const file = files[path.replace(/^\/cfg\//, '')]
        if (file === undefined) throw new Error('ENOENT')
        return typeof file === 'string' ? file : JSON.stringify(file)
      },
    },
  } as unknown as Parameters<typeof readPalette>[0]
}
const custom = (base: string, overrides: unknown = {}) => ({ name: 'x', base, overrides })

test('shared.pane takes transparent or a colour', () => {
  expect(DEFAULTS.shared.pane).toBe('transparent')
  for (const pane of ['transparent', '#112233']) expect(mergePalette({ shared: { pane } })).toEqual({ palette: { ...DEFAULTS, shared: { ...DEFAULTS.shared, pane } }, ignored: [] })
  expect(mergePalette({ shared: { pane: 'red' } }).ignored).toEqual(['palette.shared.pane'])
})
test('no other key takes transparent', () => {
  expect(mergePalette({ shared: { label: 'transparent' } }).ignored).toEqual(['palette.shared.label'])
})
test('built-in dark takes dark.json, claudzilla.json wins', async () => {
  expect((await readPalette(host('dark', SHIPPED))).palette.shared.label).toBe('#c4a494')
  expect((await readPalette(host('dark', { ...SHIPPED, 'claudzilla.json': { palette: { shared: { label: '#112233' } } } }))).palette.shared.label).toBe('#112233')
})
test('dark-daltonized counts as dark', async () => {
  expect((await readPalette(host('dark-daltonized', SHIPPED))).palette.shared.label).toBe('#c4a494')
})
test('light-ansi counts as light', async () => {
  expect((await readPalette(host('light-ansi', SHIPPED))).palette.shared.label).toBe('#6a4fb0')
})
test('a custom theme takes light.json when its base is light or light-daltonized', async () => {
  for (const base of ['light', 'light-daltonized'])
    expect((await readPalette(host('custom:mine', { ...SHIPPED, 'themes/mine.json': custom(base) }))).palette.shared.label).toBe('#6a4fb0')
})
test('claude and promptBorder set hud.model and hud.cwdLow', async () => {
  const { hud } = (await readPalette(host('custom:mine', { 'themes/mine.json': custom('dark', { claude: '#010203', promptBorder: '#040506' }) }))).palette
  expect([hud.model, hud.cwdLow]).toEqual(['#010203', '#040506'])
  expect((await readPalette(host('custom:mine', { 'themes/mine.json': custom('dark', { claude: 'rgb(1,2,3)' }) }))).palette.hud.model).toBe('#7fb6d9')
})
test("the theme's palette wins over its own colours", async () => {
  const files = { 'themes/mine.json': { ...custom('dark', { claude: '#010203' }), palette: { hud: { model: '#0a0b0c' } } } }
  expect((await readPalette(host('custom:mine', files))).palette.hud.model).toBe('#0a0b0c')
})
test('ignored names each file', async () => {
  const files = { 'themes/mine.json': { ...custom('dark'), palette: { shared: { lit: 'gold' } } }, 'claudzilla.json': { palette: { shared: { label: 'gold' } } } }
  expect((await readPalette(host('custom:mine', files))).ignored).toEqual([{ file: 'mine.json', keys: ['shared.lit'] }, { file: 'claudzilla.json', keys: ['palette.shared.label'] }])
})
test('theme returns only hex overrides', async () => {
  const overrides = { claude: '#010203', text: 'rgb(1,2,3)', bad: 5 }
  expect((await readPalette(host('custom:mine', { 'themes/mine.json': custom('dark', overrides) }))).theme).toEqual({ claude: '#010203' })
  expect((await readPalette(host('dark', SHIPPED))).theme).toEqual({})
})
test('a custom theme named light skips its own-name layer', async () => {
  expect((await readPalette(host('custom:light', { ...SHIPPED, 'themes/light.json': custom('dark') }))).palette.shared.label).toBe('#a396d2')
})
test('custom:claudzilla keeps the defaults', async () => {
  const files = { ...SHIPPED, 'themes/claudzilla.json': custom('dark', { claude: '#7fb6d9', promptBorder: '#4a6b8a' }) }
  expect((await readPalette(host('custom:claudzilla', files))).palette).toEqual({ ...DEFAULTS, shared: { ...DEFAULTS.shared, background: CLAUDZILLA_BG, text: '#bbbbbb', bold: '#dddddd' } })
})
test('a dark-based custom theme with no palette file keeps the default label', async () => {
  expect((await readPalette(host('custom:mine', { ...SHIPPED, 'themes/mine.json': custom('dark') }))).palette.shared.label).toBe('#a396d2')
})
test('auto, no theme, an unknown name and a plugin theme keep the defaults', async () => {
  for (const theme of ['auto', undefined, 'nope', 'custom:plug:x']) expect((await readPalette(host(theme, SHIPPED))).palette).toEqual(DEFAULTS)
})
test('odd files fall back to the layer below', async () => {
  const mine = { 'themes/mine.json': custom('light') }
  for (const file of ['{ nope', '[]', 'null', '""', '5']) {
    expect((await readPalette(host('custom:mine', { ...SHIPPED, 'themes/mine.json': file }))).palette).toEqual(DEFAULTS)
    expect((await readPalette(host('light', { 'palettes/light.json': file }))).palette).toEqual(DEFAULTS)
    expect((await readPalette(host('light', { ...SHIPPED, 'claudzilla.json': file }))).palette.shared.label).toBe('#6a4fb0')
  }
  for (const overrides of [null, [], 'red']) expect((await readPalette(host('custom:mine', { 'themes/mine.json': custom('dark', overrides) }))).palette).toEqual(DEFAULTS)
  expect((await readPalette(host('custom:mine', { 'themes/mine.json': { base: 5 } }))).palette).toEqual(DEFAULTS)
})
test('a config or environment that throws still gives a palette', async () => {
  const down = async () => { throw new Error('down') }
  const files = { ...SHIPPED, 'claudzilla.json': { palette: { shared: { label: '#112233' } } } }
  expect((await readPalette({ ...host('light', files), config: { list: down } } as any)).palette.shared.label).toBe('#112233')
  expect((await readPalette({ ...host('light', files), env: { get: down } } as any)).palette).toEqual(DEFAULTS)
})
test('a theme name never leaves the themes folder', async () => {
  const outside = { 'x.json': custom('light'), 'themes/../x.json': custom('light'), 'themes/a/b.json': custom('light'), 'themes/a\\b.json': custom('light') }
  for (const name of ['../x', 'a/b', 'a\\b', '..']) {
    expect((await readPalette(host(`custom:${name}`, { ...SHIPPED, ...outside }))).palette).toEqual(DEFAULTS)
    expect(reads).toEqual(['/cfg/claudzilla.json'])
  }
})

const bg = async (theme: string, files: Record<string, unknown> = {}) => (await readPalette(host(theme, { ...SHIPPED, ...files }))).palette.shared.background
const dark = { name: 'claudzilla · Dark', base: 'dark', overrides: {} }

test('shared.background takes #rrggbb or transparent, and nothing else', () => {
  expect(DEFAULTS.shared.background).toBe('transparent')
  expect(mergePalette({ shared: { background: CLAUDZILLA_BG } }).palette.shared.background).toBe(CLAUDZILLA_BG)
  expect(mergePalette({ shared: { label: 'transparent' } }).ignored).toEqual(['palette.shared.label'])
})

test('shared.text and shared.bold take #rrggbb or transparent, and each shipped look sets them', async () => {
  expect(mergePalette({ shared: { text: 'transparent', bold: 'red' } }).ignored).toEqual(['palette.shared.bold'])
  const ink = async (theme: string, files: Record<string, unknown> = {}) => {
    const { text, bold } = (await readPalette(host(theme, { ...SHIPPED, ...files }))).palette.shared
    return [text, bold]
  }
  expect([await ink('dark'), await ink('light'), await ink('custom:mine', { 'themes/mine.json': custom('light') })]).toEqual([['#cccccc', '#e7e7e7'], ['#333333', '#000000'], ['#333333', '#000000']])
  expect(await ink('custom:mine', { 'themes/mine.json': custom('dark') })).toEqual(['transparent', 'transparent'])
})

test('the file name picks the look only while /theme holds custom:claudzilla', async () => {
  const seen = async (theme: string, files: Record<string, unknown>) => {
    const r = await readPalette(host(theme, { ...SHIPPED, ...files }))
    return [r.pick, r.palette.shared.background]
  }
  expect(await seen('custom:claudzilla', { 'themes/claudzilla.json': dark })).toEqual(['dark', '#1c1c1c'])
  expect(await seen('dark', { 'themes/claudzilla.json': { ...dark, name: 'claudzilla · Light' } })).toEqual(['dark', '#1c1c1c'])
  expect(await seen('custom:claudzilla', { 'themes/claudzilla.json': { ...dark, name: 'claudzilla · Light' } })).toEqual(['light', '#ffffff'])
})
test("claudzilla · mine.json picks the user's file and its palette", async () => {
  const files = { 'themes/claudzilla.json': { ...dark, name: 'claudzilla · mine.json', palette: { shared: { background: '#123456' } } }, 'themes/mine.json': custom('dark') }
  const r = await readPalette(host('custom:claudzilla', { ...SHIPPED, ...files }))
  expect([r.pick, r.palette.shared.background]).toEqual(['custom:mine', '#123456'])
})
test('the claudzilla look has its background, and its palette wins', async () => {
  const theme = { 'themes/claudzilla.json': custom('dark') }
  expect([await bg('custom:claudzilla', theme), await bg('custom:claudzilla', { 'themes/claudzilla.json': { ...custom('dark'), palette: { shared: { background: '#101010' } } } })]).toEqual([CLAUDZILLA_BG, '#101010'])
})
test('ANSI themes and custom themes based on one are transparent', async () => {
  expect([await bg('dark-ansi'), await bg('light-ansi'), await bg('custom:mine', { 'themes/mine.json': custom('light-ansi') })]).toEqual(['transparent', 'transparent', 'transparent'])
})
test('text and bold fit the layer that set the background or the text', async () => {
  const ink = async (theme: string, shared: Record<string, string>, base = 'light') => {
    const own = theme === 'custom:mine'
    const { background, text, bold } = (await readPalette(host(theme, { ...SHIPPED, 'themes/mine.json': { ...custom(base), palette: { shared: own ? shared : {} } }, 'claudzilla.json': { palette: { shared: own ? {} : shared } } }))).palette.shared
    return [background, text, bold].join(' ')
  }
  expect(await ink('custom:mine', { text: '#5b4636' })).toBe('#ffffff #5b4636 transparent')
  expect(await ink('custom:mine', { background: '#fdf6e3' })).toBe('#fdf6e3 #333333 #000000')
  expect(await ink('custom:mine', { background: '#101010' }, 'dark')).toBe('#101010 #bbbbbb #dddddd')
  expect(await ink('light', { background: '#1e1e2e' })).toBe('#1e1e2e #bbbbbb #dddddd')
  expect(await ink('light', { background: '#1e1e2e', bold: '#ffcc00' })).toBe('#1e1e2e #bbbbbb #ffcc00')
  expect(await ink('dark', { background: '#fdf6e3' })).toBe('#fdf6e3 #333333 #000000')
  expect(await ink('dark', { background: '#fdf6e3', text: 'transparent' })).toBe('#fdf6e3 transparent transparent')
  expect(await ink('light', { background: 'transparent' })).toBe('transparent #333333 #000000')
  expect(await ink('custom:mine', { background: '#fdf6e3' }, 'dark')).toBe('#fdf6e3 #333333 #000000')
  expect(await ink('custom:mine', { background: '#101010', bold: '#ffcc00' }, 'dark')).toBe('#101010 #bbbbbb #ffcc00')
  expect(await ink('custom:mine', { background: '#101010', text: 'transparent' }, 'dark')).toBe('#101010 transparent transparent')
  // A lower layer's transparent text stays under a higher layer's background.
  const kept = await readPalette(host('custom:mine', { 'themes/mine.json': { ...custom('dark'), palette: { shared: { text: 'transparent' } } }, 'claudzilla.json': { palette: { shared: { background: '#101010' } } } }))
  expect(kept.palette.shared.text).toBe('transparent')
  // A lower layer's bold was picked for another background.
  const under = await readPalette(host('custom:mine', { 'themes/mine.json': { ...custom('dark'), palette: { shared: { bold: '#000000' } } }, 'claudzilla.json': { palette: { shared: { background: '#101010' } } } }))
  expect(under.palette.shared.bold).toBe('#dddddd')
})

test('colour-blind themes and custom themes take the background of their kind', async () => {
  const on = (base: string) => bg('custom:mine', { 'themes/mine.json': custom(base) })
  expect([await bg('dark-daltonized'), await bg('light-daltonized'), await on('dark'), await on('light')]).toEqual(['#1c1c1c', '#ffffff', 'transparent', '#ffffff'])
})
test('a theme palette of the wrong type is named as ignored', async () => {
  const r = await readPalette(host('custom:mine', { 'themes/mine.json': { ...custom('dark'), palette: 'x' } }))
  expect(r.ignored).toEqual([{ file: 'mine.json', keys: ['palette'] }])
})
test('readPalette survives a broken theme file', async () => {
  expect(await bg('custom:claudzilla', { 'themes/claudzilla.json': '{' })).toBe('transparent')
})
test('readPalette uses the stored shown value, not the config', async () => {
  expect((await readPalette(host('dark', SHIPPED, 'light'))).pick).toBe('light')
})

const BLANK = { base: 'dark', overrides: {} }

test('labelOf names a file, and leaves out an invalid one', () => {
  expect(['dark.json', 'Light.json', 'mine.json', 'dark (yours).json', 'sunset (yours).json'].map(labelOf))
    .toEqual(['dark (yours)', 'Light (yours)', 'mine', 'dark (yours) (yours)', 'sunset (yours)'])
  for (const file of ['mine.json.json', 'a:b.json', 'a..b.json', 'a\\b.json', 'bad\u0007.json', '.json', 'claudzilla.json', 'mine'])
    expect(labelOf(file)).toBeUndefined()
})
test('fileOfName reads a copy name, old ones too', () => {
  expect(['sunset', 'dark (yours)', 'dark (yours) (yours)', 'mine.json', 'dark.json'].map(n => fileOfName(`claudzilla · ${n}`)))
    .toEqual(['sunset.json', 'dark.json', 'dark (yours).json', 'mine.json', 'dark.json'])
  for (const name of ['claudzilla', ...['Dark', 'Light', '../x', 'a/b', 'a:b', 'claudzilla (yours)', 'claudzilla.json'].map(n => `claudzilla · ${n}`)])
    expect(fileOfName(name)).toBeUndefined()
})
test('a label written to a copy reads back as its file', () => {
  for (const file of ['mine.json', 'dark.json', 'dark (yours).json', 'sunset (yours).json', 'Light.json'])
    expect(fileOfName(nameOfText(themeText(labelOf(file)!, BLANK))!)).toBe(file)
})
test('themeText writes name, base, overrides, then a palette only when there is one', () => {
  expect(themeText('Dark', BLANK)).toBe('{\n  "name": "claudzilla · Dark",\n  "base": "dark",\n  "overrides": {}\n}\n')
  expect(Object.keys(JSON.parse(themeText('claudzilla', { ...BLANK, palette: {} })))).toEqual(['name', 'base', 'overrides', 'palette'])
  expect(nameOfText(themeText('claudzilla', BLANK))).toBe('claudzilla')
})
test('readTheme takes a table only, and fills what is missing', () => {
  for (const raw of ['x', [], null]) expect(readTheme(raw)).toBeUndefined()
  expect([readTheme({}), readTheme({ base: 5, palette: 'x' })]).toEqual([BLANK, { ...BLANK, palette: 'x' }])
})
test('nameOfText and labelOfName read a copy', () => {
  expect([nameOfText('{"name":"claudzilla · sunset"}'), nameOfText('nope'), nameOfText('null')]).toEqual(['claudzilla · sunset', undefined, undefined])
  expect(['claudzilla', 'claudzilla · Dark', 'claudzilla · sunset', 'claudzilla · mine.json', 'claudzilla · dark.json', 'claudzilla · ../x'].map(labelOfName))
    .toEqual(['claudzilla', 'Dark', 'sunset', 'mine', 'dark (yours)', undefined])
})

const copy = (name: string, more: Record<string, unknown> = {}) => ({ 'themes/claudzilla.json': { name, ...BLANK, ...more } })
const LABEL = { shared: { label: '#112233' } }
const listed = (files: Record<string, unknown>) => readPalette(host('custom:claudzilla', { ...SHIPPED, ...files }))

test('a list pick reads the copy, not the theme file, so a deleted file keeps its colours', async () => {
  const r = await listed(copy('claudzilla · sunset', { palette: LABEL }))
  expect([r.pick, r.palette.shared.label]).toEqual(['custom:sunset', '#112233'])
  expect(reads.filter(path => path.endsWith('sunset.json'))).toEqual([])
})
test("the theme's palette beats light.json, claudzilla.json beats both", async () => {
  const files = copy('claudzilla · sunset', { base: 'light', palette: LABEL })
  expect((await listed(files)).palette.shared.label).toBe('#112233')
  expect((await listed({ ...files, 'claudzilla.json': { palette: { shared: { label: '#445566' } } } })).palette.shared.label).toBe('#445566')
})
test('a /theme pick reads the palette in its theme file, not palettes/', async () => {
  const files = { 'themes/mine.json': { ...BLANK, palette: LABEL }, 'palettes/mine.json': { shared: { label: '#445566' } } }
  expect((await readPalette(host('custom:mine', files))).palette.shared.label).toBe('#112233')
})
test('an ignored key of a list pick names the theme file, and the shipped look its theme', async () => {
  const palette = { shared: { lit: 'gold' } }
  expect((await listed(copy('claudzilla · sunset', { palette }))).ignored).toEqual([{ file: 'sunset.json', keys: ['shared.lit'] }])
  expect((await listed(copy('claudzilla', { palette }))).ignored).toEqual([{ file: 'claudzilla theme', keys: ['shared.lit'] }])
})
test('old copies and built-ins give their pick', async () => {
  const seen = async (name: string) => {
    const r = await listed({ ...copy(name), 'themes/mine.json': BLANK })
    return [r.pick, r.palette.shared.label]
  }
  expect(await seen('claudzilla · mine.json')).toEqual(['custom:mine', '#a396d2'])
  expect(await seen('claudzilla · dark.json')).toEqual(['custom:dark', '#a396d2'])
  expect(await seen('claudzilla · Dark')).toEqual(['dark', '#c4a494'])
})
test('an invalid copy name gives the defaults', async () => {
  expect((await listed(copy('claudzilla · ../x', { palette: LABEL }))).palette).toEqual(DEFAULTS)
  expect(reads).toEqual(['/cfg/themes/claudzilla.json', '/cfg/claudzilla.json'])
})
test('a copy of an ANSI theme stays transparent', async () => {
  expect((await listed(copy('claudzilla · term', { base: 'light-ansi' }))).palette.shared.background).toBe('transparent')
})
