import { mkdirSync, copyFileSync, readFileSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { join } from 'node:path'
import { buildEnvironment, root } from './release-env.mjs'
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
  { cwd: root, env: buildEnvironment(), stdio: 'inherit' },
)
if (build.error) throw build.error
if (build.status !== 0) process.exit(build.status || 1)
mkdirSync(out, { recursive: true })
const hashes = {}
for (const file of ['em_web.wasm', 'em_field.wasm']) {
  copyFileSync(join(root, 'target', target, 'release', file), join(out, file))
  hashes[file] = createHash('sha256')
    .update(readFileSync(join(out, file)))
    .digest('hex')
}
writeFileSync(join(out, 'kernels.json'), JSON.stringify(hashes, null, 2) + '\n')
