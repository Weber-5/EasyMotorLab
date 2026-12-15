import { Group } from 'three'
import type { Machine, Params, Vec3 } from '../domain/types'
import { assemblyParts, geometryOf } from './index'
import { partsForGeometry } from './configuration'
import { Fabricator, type Solid } from './fabricator'
import { hardware } from './hardware'
import { magnetic } from './magnetic'
import { transformer } from './transformer'

type Definition = Pick<Machine, 'id' | 'kind' | 'revision' | 'frame' | 'parts'> &
  Partial<Pick<Machine, 'windings' | 'defaults'>>

export function drawingVector([x, y, z]: Vec3, frame: Machine['frame']): Vec3 {
  return frame === 'Y_UP_M' ? [1000 * x, -1000 * z, 1000 * y] : [x, y, z]
}

/** Rendering and export share one identity graph. Visibility only applies to a part's own meshes. */
export function buildAssembly(machine: Definition, params: Params) {
  const { id: machineId, revision, kind, frame } = machine
  const g = geometryOf(kind, params)
  const expected = assemblyParts(kind, g)
  const parts = partsForGeometry(machine, g, expected)
  const ids = new Map(parts.map((p) => [p.id, p]))
  const groups = new Map<string, Group>()
  const meshes: Solid[] = []
  const scene = new Group()
  scene.name = machineId
  scene.userData = { machineId, revision }
  if (ids.size !== parts.length) throw new Error('部件 ID 重复')
  for (const p of expected) {
    const part = ids.get(p.id)
    if (!part) throw new Error('装配清单缺少部件 ' + p.id)
    if (p.nodes.length !== part.nodes.length || p.nodes.some((n) => !part.nodes.includes(n)))
      throw new Error(p.id + ' 节点不匹配，应有 ' + p.nodes.join('、'))
    const seen = new Set([p.id])
    for (let key = part.parentId; key; key = ids.get(key)!.parentId) {
      if (!ids.has(key) || seen.has(key)) throw new Error('部件 ' + p.id + ' 的父级不成立 ' + key)
      seen.add(key)
    }
    const group = new Group()
    group.name = part.id
    group.userData = {
      machineId,
      revision,
      partId: part.id,
      rotating: part.rotating,
      labelZh: part.name,
    }
    groups.set(part.id, group)
  }
  const node = (id: string) => {
    const group = groups.get(id)
    if (!group) throw new Error('场景缺少部件 ' + id)
    return group
  }
  for (const p of parts) (p.parentId ? node(p.parentId) : scene).add(node(p.id))
  const shop = new Fabricator()
  if (kind === 'transformer') transformer(shop, g)
  else {
    if (g.rotorR >= g.boreR) throw new Error('rotorR 工作气隙必须大于零')
    magnetic(shop, kind, g, machine.windings)
    hardware(shop, kind, g)
  }
  const stock = shop.finish()
  const traces = new Map<string, string>()
  for (const p of parts)
    for (const nodeId of p.nodes) {
      const key = p.nodes.length === 1 ? p.id : nodeId
      const batch = stock.get(key)
      if (!batch) throw new Error(p.id + ' 缺少实体节点 ' + nodeId)
      const body = new Group()
      body.name = nodeId
      body.userData = { machineId, revision, partId: p.id, nodeId }
      node(p.id).add(body)
      for (const [label, items] of stock) {
        if (label !== key && !label.startsWith(key + '/')) continue
        const coilId = label.split('/')[1]
        if (coilId) traces.set(p.id, coilId)
        for (const mesh of items) {
          mesh.userData = { ...body.userData, coilId }
          body.add(mesh)
          meshes.push(mesh)
        }
        stock.delete(label)
      }
    }
  if (stock.size) throw new Error('未关联部件 ' + [...stock.keys()].join('、'))
  const steps = Math.max(1, ...parts.map((p) => p.order))
  const offsets = parts.map((p) => ({
    group: node(p.id),
    step: p.order,
    delta: drawingVector(p.explode, frame),
  }))
  function orient(degrees: number) {
    if (!Number.isFinite(degrees)) return
    for (const p of parts) {
      const inherited = p.parentId && ids.get(p.parentId)?.rotating ? 1 : 0
      node(p.id).rotation.z = ((Number(p.rotating) - inherited) * degrees * Math.PI) / 180
    }
  }
  function pose(fraction: number) {
    for (const { group, step, delta } of offsets) {
      const t = step === 0 ? 0 : Math.min(1, Math.max(0, steps * fraction - (step - 1)))
      if (!t) group.position.set(0, 0, 0)
      else group.position.fromArray(delta).multiplyScalar(t * t * (3 - 2 * t))
    }
    scene.updateMatrixWorld(true)
  }
  function dispose() {
    for (const mesh of meshes) {
      mesh.geometry.dispose()
      mesh.material.dispose()
    }
    scene.removeFromParent()
  }
  pose(0)
  return { scene, meshes, node, steps, pose, orient, traces, parts, dispose }
}
export type Assembly = ReturnType<typeof buildAssembly>
