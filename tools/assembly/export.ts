import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { generateAsset } from '../../apps/workbench/src/assembly/asset'
import seeds from '../../assets/teaching/catalog.json'
import type { SectionKind } from '../../apps/workbench/src/domain/types'

/** Three's binary writer calls the asynchronous FileReader subset for Blob output. */
if (!globalThis.FileReader)
  Object.defineProperty(globalThis, 'FileReader', {
    value: class {
      result?: ArrayBuffer
      onloadend?: () => void
      async readAsArrayBuffer(blob: Blob) {
        this.result = await blob.arrayBuffer()
        this.onloadend?.()
      }
    },
  })

async function main() {
  const out = resolve(__dirname, '../../output/models')
  await mkdir(out, { recursive: true })
  for (const { id, revision, kind, name } of seeds) {
    const { binary, manifest } = await generateAsset({ id, revision, kind: kind as SectionKind, name })
    const file = resolve(out, kind + '.glb')
    await writeFile(file, new Uint8Array(binary))
    await writeFile(resolve(out, kind + '.json'), JSON.stringify(manifest, null, 2) + '\n')
    const glb = await readFile(file)
    if (
      glb.readUInt32LE() !== 0x46546c67 ||
      glb.readUInt32LE(4) !== 2 ||
      glb.readUInt32LE(8) !== glb.length
    )
      throw new Error('Invalid GLB header ' + file)
    const json = JSON.parse(glb.toString('utf8', 20, 20 + glb.readUInt32LE(12)))
    const ids = new Set<string>()
    for (const node of json.nodes)
      if (node.mesh !== undefined) {
        const { machineId, revision: rev, partId, nodeId } = node.extras
        if (
          machineId !== id ||
          revision !== rev ||
          !manifest.parts.find((p) => p.id === partId)?.nodes.includes(nodeId)
        )
          throw new Error('Unmatched mesh ' + node.name)
        ids.add(nodeId)
        for (const primitive of json.meshes[node.mesh].primitives) {
          if (primitive.attributes.NORMAL === undefined || primitive.material === undefined)
            throw new Error('Missing material or normals ' + node.name)
        }
      }
    if (ids.size !== manifest.parts.flatMap((p) => p.nodes).length) throw new Error('Incomplete ' + file)
    console.log(
      kind,
      manifest.parts.length,
      'parts',
      ids.size,
      'nodes',
      json.meshes.length,
      'meshes',
      glb.length,
      'bytes',
    )
  }
}
main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
