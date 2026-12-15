import { createHash } from 'node:crypto'
import { readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Plugin } from 'vite'

export type Grant = 'original' | 'generated-teaching' | 'numeric-reference' | 'notice' | 'lock'
interface Resource {
  path: string
  grant: Grant
  source: string
  sha256: string
}

const root = realpathSync(fileURLToPath(new URL('../../../', import.meta.url)))
const manifest = join(root, 'assets/distribution.json')
const approved: [string, Grant, string][] = [
  [
    'apps/workbench/src/assembly/studio.pmrem.z',
    'generated-teaching',
    'Three.js r185 RoomEnvironment，由 tools/assembly/studio.py 烘焙为无损半浮点光照贴图',
  ],
  ['assets/teaching/catalog.json', 'original', 'EasyMotorLab 合成设备定义，版本与来源见各条目'],
  ['assets/machines/sm4/machine.json', 'numeric-reference', '自建同步机参考几何，限同条件误差核验'],
  ['cases/sm4-field.json', 'numeric-reference', 'tools/reference/field_plate.py 的线性静磁参考量'],
  ...['rotor', 'rotor-fine'].map(
    (k) =>
      [
        'tests/fixtures/femm-' + k + '-4.2.csv',
        'numeric-reference',
        'tools/reference/femm_rotor.py，自建几何的 FEMM 4.2 原始采样',
      ] as [string, Grant, string],
  ),
  ...['transformer', 'windings', 'unsupported'].map(
    (k) =>
      ['cases/migration-' + k + '.json', 'original', '本项目匿名迁移教学样本'] as [string, Grant, string],
  ),
  ...['dc', 'im', 'sm', 'round', 'transformer'].map(
    (k) =>
      [
        'apps/workbench/src/assembly/thumbnails/' + k + '.webp',
        'generated-teaching',
        '本项目参数化网格经 tools/assembly/blender.py 离线渲染',
      ] as [string, Grant, string],
  ),
  ...['src/brand.svg', 'src-tauri/icons/icon.ico', 'src-tauri/icons/icon.png'].map(
    (k) =>
      ['apps/workbench/' + k, 'original', 'EasyMotorLab 自绘图标及其 Tauri 导出'] as [string, Grant, string],
  ),
  ['assets/legal/THIRD_PARTY_NOTICES.txt', 'notice', 'tools/release/notices.py 汇编的第三方许可及来源链接'],
  ...['Cargo.lock', 'apps/workbench/src-tauri/Cargo.lock', 'apps/workbench/package-lock.json'].map(
    (k) => [k, 'lock', '开发与运行依赖的锁定清单，不进入安装目录'] as [string, Grant, string],
  ),
]
const sha = (value: Buffer | string) => createHash('sha256').update(value).digest('hex')
function load(path: string) {
  const real = realpathSync(join(root, path))
  if (relative(root, real).replaceAll('\\', '/') !== path) throw Error('资源超出仓库或发生重定向 ' + path)
  return readFileSync(real)
}
export function verifyInput(entry: Resource, data: Buffer) {
  const rule = approved.find((v) => v[0] === entry.path)
  if (!rule || rule[1] !== entry.grant || entry.source !== rule[2])
    throw Error('缺少授权或来源 ' + entry.path)
  if (!data.length || sha(data) !== entry.sha256) throw Error('受审资源校验失败 ' + entry.path)
}
export function checkManifest(): Resource[] {
  const list = JSON.parse(readFileSync(manifest, 'utf8'))
  if (
    list.schema !== 1 ||
    list.release !== '1.0.0' ||
    list.resources.length !== approved.length ||
    new Set(list.resources.map((e: Resource) => e.path)).size !== approved.length
  )
    throw Error('资源清单缺项、重复或版本不符。')
  for (const e of list.resources) {
    if (!approved.some((r) => r[0] === e.path)) throw Error('不在发行清单 ' + e.path)
    verifyInput(e, load(e.path))
  }
  return list.resources
}
function allowedSource(path: string) {
  return (
    /^apps\/workbench\/(src\/[a-zA-Z0-9_/.-]+\.(ts|vue|css)|index\.html|node_modules\/)/.test(path) ||
    /^apps\/workbench\/src\/generated\/((em_field|em_web)\.wasm|kernels\.json)$/.test(path) ||
    approved.some((r) => r[0] === path && r[1] !== 'lock')
  )
}

/** Invoked only for the real bundled entry, never for a test HTML page.
 * Check module paths as well as assets emitted by CSS and Vite URL transforms. */
export function distributionGate(): Plugin {
  return {
    name: 'easymotorlab-distribution',
    apply: 'build',
    enforce: 'post',
    generateBundle: {
      order: 'post',
      handler(_, bundle) {
        if (
          Object.keys(bundle).some((file) => /^tests\/.+-preview\.html$/.test(file)) &&
          !bundle['index.html']
        )
          return
        if (!bundle['index.html']) this.error('发行产物缺少入口页面。')
        const entries = checkManifest()
        const knownHashes = new Set(entries.filter((e) => e.grant !== 'lock').map((e) => e.sha256))
        for (const wasm of ['em_field', 'em_web'])
          knownHashes.add(sha(load('apps/workbench/src/generated/' + wasm + '.wasm')))
        for (const id of this.getModuleIds()) {
          if (id.startsWith('\0')) continue
          const path = relative(root, id.split('?')[0]).replaceAll('\\', '/')
          if (!allowedSource(path)) this.error('发行构建不得导入 ' + path)
        }
        for (const f of Object.values(bundle)) {
          if (f.type === 'chunk' || f.fileName.endsWith('.css') || f.fileName === 'index.html') continue
          if (f.fileName.match(/^assets\/compute\.worker-[a-zA-Z0-9_-]+\.js$/)) continue
          if (!knownHashes.has(sha(Buffer.from(f.source)))) this.error('未知输出资源 ' + f.fileName)
        }
      },
    },
  }
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv.includes('--record-reviewed')) {
    const resources = approved.map(([path, grant, source]) => ({
      path,
      grant,
      source,
      sha256: sha(load(path)),
    }))
    writeFileSync(manifest, JSON.stringify({ schema: 1, release: '1.0.0', resources }, null, 2) + '\n')
  }
  console.log('Checked', checkManifest().length, 'resource and dependency fingerprints')
}
