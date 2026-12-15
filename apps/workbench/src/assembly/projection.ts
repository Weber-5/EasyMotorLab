import { Box3, NoBlending, NormalBlending, OrthographicCamera, Plane, Raycaster, Vector2, Vector3 } from 'three'
import { drawingVector, type Assembly } from './model'
import { radians, type Solid } from './fabricator'
import type { Machine, SectionKind } from '../domain/types'

export type Cut = 'x' | 'y' | 'z' | ''
export function defaultView(kind: SectionKind) {
  const tx = kind === 'transformer'
  return {
    yaw: tx ? 33 : -59,
    pitch: tx ? 20 : 18,
    zoom: 1,
    panX: 0,
    panY: 0,
    explode: tx ? 0.56 : 0.75,
    cut: '' as Cut,
    reverse: false,
    offset: 0,
    hidden: [] as string[],
    isolated: [] as string[],
    collapsed: [] as string[],
    focus: false,
    reveal: true,
    trace: '',
  }
}
export type View = ReturnType<typeof defaultView>
export function visiblePart(view: View, id: string) {
  return !view.hidden.includes(id) && (!view.isolated.length || view.isolated.includes(id))
}

/** Pure display projection. Both renderers and the ray caster use the same frame and clip plane. */
export function projection(model: Assembly, machine: Pick<Machine, 'parts' | 'frame'>) {
  const camera = new OrthographicCamera(-1, 1, 1, -1, 0.1, 1e6)
  const ray = new Raycaster()
  const cut = new Plane()
  const labels = new Map(machine.parts.map((p) => [p.id, p]))
  const sizes = new Box3(),
    box = new Box3()
  const center = new Vector3(),
    extent = new Vector3(),
    eye = new Vector3()
  let plane: Plane | undefined,
    selected: string[] = [],
    pixelsPerMM = 1

  function update(view: View, width: number, height: number, active: string[], reveal = view.reveal) {
    selected = active
    model.pose(view.explode)
    sizes.makeEmpty()
    for (const mesh of model.meshes) {
      const id: string = mesh.userData.partId
      const highlight = view.trace ? mesh.userData.coilId === view.trace : selected.includes(id)
      mesh.visible = view.trace ? highlight : visiblePart(view, id) || (highlight && reveal)
      if (!mesh.visible) continue
      mesh.material.emissive.setHex(highlight ? 0xff860d : 0)
      mesh.material.emissiveIntensity = highlight ? 0.61 : 0
      const ghost = selected.length > 0 && !highlight && reveal
      // Keep the same two-sided program for opaque and ghost geometry.
      // Only the blend, depth and draw queue change on selection. A solid
      // writes opaque pixels with no blending, ghost parts draw afterwards.
      mesh.material.forceSinglePass = true
      mesh.material.blending = ghost ? NormalBlending : NoBlending
      mesh.material.transparent = ghost
      mesh.material.depthWrite = !ghost
      mesh.material.opacity = ghost ? 0.105 : 1
      mesh.castShadow = !ghost
      mesh.receiveShadow = !ghost
      if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox()
      if (!view.focus || !selected.length || highlight)
        sizes.union(box.copy(mesh.geometry.boundingBox!).applyMatrix4(mesh.matrixWorld))
    }
    if (sizes.isEmpty()) sizes.setFromObject(model.scene)
    sizes.getCenter(center)
    sizes.getSize(extent)
    const yaw = radians(view.yaw),
      pitch = radians(view.pitch)
    eye.set(Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch))
    camera.position.copy(center).addScaledVector(eye, Math.max(2000, extent.length() * 2))
    camera.lookAt(center)
    camera.updateMatrixWorld()
    // Tight framing on actual part boxes keeps end covers and the main body in view when exploded.
    const projected = new Box3()
    for (const mesh of model.meshes) {
      if (!mesh.visible || (view.focus && selected.length && !selected.includes(mesh.userData.partId)))
        continue
      projected.union(
        box
          .copy(mesh.geometry.boundingBox!)
          .applyMatrix4(mesh.matrixWorld)
          .applyMatrix4(camera.matrixWorldInverse),
      )
    }
    if (!projected.isEmpty()) projected.getSize(extent)
    const minSpan = view.focus ? 65 : 1
    const step =
      Math.max(
        Math.max(minSpan, extent.x) / Math.max(1, width * 0.88),
        Math.max(minSpan, extent.y) / Math.max(1, height * 0.73),
      ) / view.zoom
    pixelsPerMM = 1 / step
    const dx = (projected.isEmpty() ? 0 : (projected.max.x + projected.min.x) / 2) - view.panX * step
    const dy =
      (projected.isEmpty() ? 0 : (projected.max.y + projected.min.y) / 2) +
      (view.panY - height * 0.018) * step
    camera.left = dx - (width * step) / 2
    camera.right = dx + (width * step) / 2
    camera.bottom = dy - (height * step) / 2
    camera.top = dy + (height * step) / 2
    camera.updateProjectionMatrix()
    plane = undefined
    if (view.cut) {
      const axis = view.cut
      const sign = view.reverse ? 1 : -1
      cut.normal.set(0, 0, 0)
      cut.normal[axis] = sign
      cut.constant = -sign * (center[axis] + (view.offset * (sizes.max[axis] - sizes.min[axis])) / 200)
      plane = cut
    }
  }
  function pick(point: Vector2) {
    ray.setFromCamera(point, camera)
    const hits = ray
      .intersectObjects<Solid>(
        model.meshes.filter((mesh) => mesh.visible),
        false,
      )
      .filter((hit) => !plane || plane.distanceToPoint(hit.point) >= -1e-6)
    const first =
      hits.find(
        (hit) =>
          selected.includes(hit.object.userData.partId) &&
          !hit.object.material.transparent &&
          hits[0]?.object.material.transparent,
      ) ?? hits[0]
    return first ? labels.get(first.object.userData.partId) : undefined
  }
  /** Use the designated anchor first, then nearby face centroids. Hide the leader if occluded. */
  function anchor(id: string) {
    const part = labels.get(id)
    if (!part) return
    const group = model.node(id)
    const world = group.localToWorld(new Vector3(...drawingVector(part.anchor, machine.frame)))
    const candidates = [world]
    const a = new Vector3(),
      b = new Vector3(),
      c = new Vector3()
    for (const m of model.meshes) {
      if (!m.visible || m.userData.partId !== id) continue
      const { position } = m.geometry.attributes,
        idx = m.geometry.index!
      const step = 3 * Math.max(1, Math.floor(idx.count / 63))
      for (let k = 0; k < idx.count; k += step) {
        a.fromBufferAttribute(position, idx.getX(k))
        b.fromBufferAttribute(position, idx.getX(k + 1))
        c.fromBufferAttribute(position, idx.getX(k + 2))
        candidates.push(
          a
            .add(b)
            .add(c)
            .multiplyScalar(1 / 3)
            .clone()
            .applyMatrix4(m.matrixWorld),
        )
      }
    }
    candidates.sort((a, b) => a.distanceToSquared(world) - b.distanceToSquared(world))
    let attempts = 0
    for (const candidate of candidates) {
      if (plane && plane.distanceToPoint(candidate) < 0) continue
      const p = candidate.clone().project(camera)
      if (Math.abs(p.x) > 0.96 || Math.abs(p.y) > 0.94) continue
      const point = new Vector2(p.x, p.y)
      if (pick(point)?.id === id) return point
      if (++attempts >= 6) break
    }
  }
  return {
    camera,
    update,
    pick,
    anchor,
    get plane() {
      return plane
    },
    get pixelsPerMM() {
      return pixelsPerMM
    },
  }
}
