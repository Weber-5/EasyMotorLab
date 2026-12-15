import { homedir } from 'node:os'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export const root = resolve(fileURLToPath(new URL('../../../', import.meta.url)))
// Rust embeds source locations in panic messages even for a stripped build.
// Do not let an absolute checkout or a developer's home escape into the bundle.
export function buildEnvironment() {
  const options = new Set(
    process.env.CARGO_ENCODED_RUSTFLAGS?.split('\x1f') ??
      process.env.RUSTFLAGS?.split(/\s+/).filter(Boolean) ??
      [],
  )
  for (const [from, to] of [
    [homedir(), '/build/home'],
    [process.env.CARGO_HOME, '/build/cargo'],
    [root, '/build/EasyMotorLab'],
  ]) {
    if (!from) continue
    // Pass paths containing spaces through Cargo's encoded argument list.
    options.add('--remap-path-prefix=' + resolve(from) + '=' + to)
    options.add('--remap-path-prefix=' + resolve(from).replaceAll('\\', '/') + '=' + to)
  }
  return {
    ...process.env,
    CARGO_ENCODED_RUSTFLAGS: [...options].join('\x1f'),
    CARGO_BUILD_JOBS: process.env.CARGO_BUILD_JOBS || '2',
  }
}
