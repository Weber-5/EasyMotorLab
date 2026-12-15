/** Authoring-only conversion. The application uses the same assembly directly, without file I/O. */
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js'
import type { Machine } from '../domain/types'
import { assemblyParts, defaultWindings } from './index'
import { buildAssembly } from './model'
import { defaultGeometry } from '../field/geometry'

export async function generateAsset(item: Pick<Machine, 'id' | 'revision' | 'kind' | 'name'>) {
  const params = defaultGeometry(item.kind)
  const parts = assemblyParts(item.kind, params)
  const windings = defaultWindings(item.kind, params)
  const machine = { ...item, frame: 'Z_UP_MM' as const, parts, windings }
  const assembly = buildAssembly(machine, params)
  try {
    assembly.scene.rotation.x = -Math.PI / 2
    assembly.scene.scale.setScalar(0.001)
    assembly.scene.updateMatrixWorld(true)
    const result = await new GLTFExporter().parseAsync(assembly.scene, {
      binary: true,
      onlyVisible: false,
    })
    if (!(result instanceof ArrayBuffer)) throw new Error('未取得二进制 glTF')
    return { binary: result, manifest: { ...machine, params } }
  } finally {
    assembly.dispose()
  }
}
