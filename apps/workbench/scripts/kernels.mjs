import { mkdirSync, copyFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
const root = fileURLToPath(new URL('../../../', import.meta.url))
const out = join(root, 'apps/workbench/src/generated')
const target = 'wasm32-unknown-unknown'
const build = spawnSync(
  'cargo',
  [
    'build',
    '--locked',
    '--release',
    '--target',
    target,
    '-p',
    'em-web',
    '-p',
    'em-field',
    '--target-dir',
    join(root, 'target'),
    '-j',
    process.env.CARGO_BUILD_JOBS || '2',
  ],
  { cwd: root, stdio: 'inherit' },
)
if (build.error) throw build.error
if (build.status !== 0) process.exit(build.status || 1)
mkdirSync(out, { recursive: true })
for (const file of ['em_web.wasm', 'em_field.wasm']) {
  copyFileSync(join(root, 'target', target, 'release', file), join(out, file))
}
