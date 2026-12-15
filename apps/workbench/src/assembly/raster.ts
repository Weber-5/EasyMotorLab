import { Matrix4, Vector3, type OrthographicCamera, type Plane } from 'three'
import type { Solid } from './fabricator'

/** Orthographic z buffer for machines without a graphics context. No substitute image assets. */
export function raster(
  meshes: Solid[],
  camera: OrthographicCamera,
  width: number,
  height: number,
  plane?: Plane,
) {
  const rgba = new Uint8ClampedArray(width * height * 4)
  const depth = new Float32Array(width * height).fill(Infinity)
  const mvp = new Matrix4(),
    p = new Vector3(),
    normal = new Vector3()
  const light = new Vector3(-0.38, 0.64, 0.78).normalize().applyQuaternion(camera.quaternion)
  const view = new Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
  for (const mesh of meshes) {
    if (!mesh.visible) continue
    const { geometry, material } = mesh
    const paint = material.color.clone()
    if (material.emissiveIntensity) paint.lerp(material.emissive, 0.72)
    paint.convertLinearToSRGB()
    const ghost = material.transparent
    const { position, normal: normals } = geometry.attributes
    const indices = geometry.index!.array
    mvp.multiplyMatrices(view, mesh.matrixWorld)
    const localLight = light.clone().transformDirection(mesh.matrixWorld.clone().invert())
    const xyzd = new Float32Array(position.count * 4)
    const clipping = plane?.clone().applyMatrix4(mesh.matrixWorld.clone().invert())
    for (let n = 0; n < position.count; n++) {
      p.fromBufferAttribute(position, n)
      const offset = n * 4
      xyzd[offset + 3] = clipping ? clipping.distanceToPoint(p) : 1
      p.applyMatrix4(mvp)
      xyzd[offset] = ((p.x + 1) * width) / 2
      xyzd[offset + 1] = ((1 - p.y) * height) / 2
      xyzd[offset + 2] = p.z + (ghost ? 3 : 0)
    }
    for (let k = 0; k < indices.length; k += 3) {
      const i = indices[k] * 4,
        j = indices[k + 1] * 4,
        l = indices[k + 2] * 4
      const d0 = xyzd[i + 3],
        d1 = xyzd[j + 3],
        d2 = xyzd[l + 3]
      if (d0 < 0 && d1 < 0 && d2 < 0) continue
      const ax = xyzd[i],
        ay = xyzd[i + 1],
        bx = xyzd[j],
        by = xyzd[j + 1],
        cx = xyzd[l],
        cy = xyzd[l + 1]
      const det = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax)
      if (Math.abs(det) < 0.001 || (!plane && det > 0)) continue
      const x0 = Math.max(0, Math.ceil(Math.min(ax, bx, cx)))
      const y0 = Math.max(0, Math.ceil(Math.min(ay, by, cy)))
      const x1 = Math.min(width - 1, Math.floor(Math.max(ax, bx, cx)))
      const y1 = Math.min(height - 1, Math.floor(Math.max(ay, by, cy)))
      if (x0 > x1 || y0 > y1) continue
      normal.fromBufferAttribute(normals, indices[k])
      const lum = (0.56 + 0.54 * Math.max(0, normal.dot(localLight))) * 255
      const red = lum * paint.r,
        green = lum * paint.g,
        blue = lum * paint.b
      for (let y = y0; y <= y1; y++)
        for (let x = x0; x <= x1; x++) {
          const u = ((x - ax) * (cy - ay) - (y - ay) * (cx - ax)) / det
          const v = ((y - ay) * (bx - ax) - (x - ax) * (by - ay)) / det
          if (u < 0 || v < 0 || u + v > 1) continue
          const w = 1 - u - v
          if (plane && w * d0 + u * d1 + v * d2 < 0) continue
          const z = w * xyzd[i + 2] + u * xyzd[j + 2] + v * xyzd[l + 2]
          const pixel = y * width + x
          if (depth[pixel] <= z) continue
          depth[pixel] = z
          rgba[pixel * 4] = red
          rgba[pixel * 4 + 1] = green
          rgba[pixel * 4 + 2] = blue
          rgba[pixel * 4 + 3] = ghost ? 58 : 255
        }
    }
  }
  return rgba
}
