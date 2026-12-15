import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { buildEnvironment } from './release-env.mjs'

const cli = fileURLToPath(new URL('../node_modules/@tauri-apps/cli/tauri.js', import.meta.url))
const result = spawnSync(process.execPath, [cli, ...process.argv.slice(2)], {
  stdio: 'inherit',
  env: buildEnvironment(),
  windowsHide: true,
})
if (result.error) throw result.error
process.exitCode = result.status ?? 1
