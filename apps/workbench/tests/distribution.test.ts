import { test } from 'node:test'
import assert from 'node:assert/strict'
import { checkManifest, verifyInput, type Grant } from '../scripts/inventory'
import { readFileSync } from 'node:fs'
import { build } from 'vite'

test('candidate allowlist blocks a local lesson, unknown rights and changed samples', () => {
  const included = checkManifest()
  assert.ok(included.some((r) => r.path.endsWith('catalog.json')))
  assert.ok(included.some((r) => r.path.endsWith('THIRD_PARTY_NOTICES.txt')))
  const item = included[0]
  const data = readFileSync(new URL('../../../' + item.path, import.meta.url))
  assert.doesNotThrow(() => verifyInput(item, data))
  for (const path of [
    '.local/references/book.pdf',
    '../data.json',
    'output/private.glb',
    'apps/workbench/.env',
    'cases/code.js',
    'docs/figures/concepts/04-lab.png',
  ]) {
    assert.throws(() => verifyInput({ ...item, path }, data))
  }
  assert.throws(() => verifyInput({ ...item, grant: 'unknown' as Grant }, data))
  assert.throws(() => verifyInput(item, Buffer.from('broken')))
})
test('the final generated bundle rejects a stray, unlicensed publication', async () => {
  await assert.rejects(
    build({
      logLevel: 'silent',
      build: { write: false },
      plugins: [
        {
          name: 'denied-fixture',
          generateBundle() {
            this.emitFile({
              type: 'asset',
              fileName: 'private-teaching-material.pdf',
              source: 'denied sample',
            })
          },
        },
      ],
    }),
    /未知输出资源.+private-teaching-material/,
  )
})
