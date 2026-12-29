import { expect, test } from 'claude-code/testing'

import { SHOW_FOLDER_SH, showFolder } from '../hooks/folder'

test('showFolder: true on exit 0, false on exit 1, with an encoded URI', async () => {
  const runs: string[][] = []
  const $ = (exitCode: number) => ({ process: { run: async (argv: string[]) => (runs.push(argv), { exitCode }) } }) as never
  expect(await showFolder($(0), '/cfg/a b,c/themes')).toBe(true)
  expect(await showFolder($(1), '/cfg/a b,c/themes')).toBe(false)
  expect(runs[0]).toEqual(['sh', '-c', SHOW_FOLDER_SH, 'sh', '/cfg/a b,c/themes', 'file:///cfg/a%20b%2Cc/themes'])
})
