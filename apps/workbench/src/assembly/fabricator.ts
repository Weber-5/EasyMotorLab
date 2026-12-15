import {
  BoxGeometry,
  BufferGeometry,
  CatmullRomCurve3,
  CylinderGeometry,
  DoubleSide,
  ExtrudeGeometry,
  Float32BufferAttribute,
  Mesh,
  MeshStandardMaterial,
  Path,
  Shape,
  TubeGeometry,
  Vector3,
} from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'

/** All fabrication coordinates use mm. Positive winding angles turn +X towards +Y. */
export type XYZ = [number, number, number]
export type Solid = Mesh<BufferGeometry, MeshStandardMaterial>
export type Solids = Map<string, Solid[]>
export const radians = (deg: number) => (deg * Math.PI) / 180
export const polar = (r: number, a: number, z: number): XYZ => [
  r * Math.cos(radians(a)),
  r * Math.sin(radians(a)),
  z,
]

const enamel = {
  blue: 0x255ea7,
  rib: 0x3677c1,
  navy: 0x163b6d,
  ivory: 0xffe4b6,
  carbon: 0x253140,
  black: 0x101f30,
  ceramic: 0xd2e5ec,
}
const metal = {
  steel: 0x8293a9,
  alloy: 0xc0cedb,
  iron: 0x516078,
  chrome: 0xe3edf6,
  copper: 0xe26a29,
  amber: 0xf29743,
  bronze: 0xb74e21,
  brass: 0xeab457,
}
export type Finish = keyof typeof enamel | keyof typeof metal
const colors = { ...enamel, ...metal }

/** Closed annular extrusion. Split normals at edges keep cut faces flat. */
function sector(ri: number, ro: number, z0: number, z1: number, a: number, b: number) {
  const segments = Math.max(2, Math.ceil((b - a) / 4))
  const vertices: number[] = [],
    normals: number[] = [],
    indices: number[] = []
  const edge = (r: number, z: number, angle: number, radial: number, axial: number) => {
    vertices.push(...polar(r, angle, z))
    normals.push(...polar(radial, angle, axial))
  }
  for (let i = 0; i <= segments; i++) {
    const t = a + (i * (b - a)) / segments
    const k = vertices.length / 3
    edge(ro, z0, t, 1, 0)
    edge(ro, z1, t, 1, 0)
    edge(ro, z1, t, 0, 1)
    edge(ri, z1, t, 0, 1)
    edge(ri, z1, t, -1, 0)
    edge(ri, z0, t, -1, 0)
    edge(ri, z0, t, 0, -1)
    edge(ro, z0, t, 0, -1)
    if (i < segments) for (let j = k; j < k + 8; j += 2) indices.push(j, j + 8, j + 9, j, j + 9, j + 1)
  }
  if (b - a < 360)
    for (const angle of [a, b]) {
      const k = vertices.length / 3
      vertices.push(
        ...polar(ro, angle, z0),
        ...polar(ro, angle, z1),
        ...polar(ri, angle, z1),
        ...polar(ri, angle, z0),
      )
      for (let i = 0; i < 4; i++) normals.push(...polar(1, angle + (angle === a ? -90 : 90), 0))
      if (angle === a) indices.push(k, k + 1, k + 2, k, k + 2, k + 3)
      else indices.push(k, k + 2, k + 1, k, k + 3, k + 2)
    }
  const geo = new BufferGeometry()
  geo.setAttribute('position', new Float32BufferAttribute(vertices, 3))
  geo.setAttribute('normal', new Float32BufferAttribute(normals, 3))
  geo.setIndex(indices)
  return geo
}

/** Merge by physical part and material, preserving pickability without a draw per fin or turn. */
export class Fabricator {
  private stock = new Map<string, Map<Finish, BufferGeometry[]>>()

  private add(id: string, finish: Finish, geo: BufferGeometry) {
    let part = this.stock.get(id)
    if (!part) this.stock.set(id, (part = new Map()))
    const batch = part.get(finish) ?? []
    geo.deleteAttribute('uv')
    if (!geo.index) geo.setIndex(Array.from({ length: geo.attributes.position.count }, (_, i) => i))
    batch.push(geo)
    part.set(finish, batch)
  }

  band(
    id: string,
    finish: Finish,
    ri: number,
    ro: number,
    z0: number,
    z1: number,
    a = 0,
    b = 360,
    dx = 0,
    dy = 0,
  ) {
    if (!(ri > 0 && ro > ri && z1 > z0 && b > a && b - a <= 360.00001))
      throw new Error(id + ' 的环段尺寸不成立，请检查内外半径、轴向长度和角度')
    this.add(id, finish, sector(ri, ro, z0, z1, a, b).translate(dx, dy, 0))
  }

  disc(id: string, finish: Finish, r: number, z0: number, z1: number, x = 0, y = 0, sides = 48) {
    if (!(z1 > z0 && r > 0)) throw new Error(id + ' 的圆柱尺寸不成立')
    this.add(
      id,
      finish,
      new CylinderGeometry(r, r, z1 - z0, sides).rotateX(Math.PI / 2).translate(x, y, (z0 + z1) / 2),
    )
  }

  block(id: string, finish: Finish, xyz: XYZ, size: XYZ, angle = 0, bevel = 0, tilt = 0) {
    if (size.some((s) => !(s > 0))) throw new Error(id + ' 的长宽高必须为正')
    const geo = bevel ? new RoundedBoxGeometry(...size, 1, bevel) : new BoxGeometry(...size)
    this.add(
      id,
      finish,
      geo
        .rotateX(radians(tilt))
        .rotateZ(radians(angle))
        .translate(...xyz),
    )
  }

  pipe(id: string, finish: Finish, radius: number, path: XYZ[], closed = false) {
    const curve = new CatmullRomCurve3(
      path.map((xyz) => new Vector3(...xyz)),
      closed,
    )
    this.add(id, finish, new TubeGeometry(curve, Math.max(12, path.length * 2), radius, 8, closed))
  }

  /** Continuous rectangular turn around a vertical core. Half-width/depth refer to the hole. */
  turn(id: string, finish: Finish, x: number, z: number, width: number, y: number, height: number) {
    function rounded(path: Path, a: number, b: number, r: number) {
      path.moveTo(a - r, b)
      path.lineTo(-a + r, b)
      path.quadraticCurveTo(-a, b, -a, b - r)
      path.lineTo(-a, -b + r)
      path.quadraticCurveTo(-a, -b, -a + r, -b)
      path.lineTo(a - r, -b)
      path.quadraticCurveTo(a, -b, a, -b + r)
      path.lineTo(a, b - r)
      path.quadraticCurveTo(a, b, a - r, b)
    }
    const shape = new Shape(),
      hole = new Path()
    rounded(shape, x + width, z + width, width)
    rounded(hole, x, z, Math.min(x, z) * 0.03)
    shape.holes.push(hole)
    const geo = new ExtrudeGeometry(shape, { depth: height, curveSegments: 4, bevelEnabled: false })
    this.add(id, finish, geo.rotateX(-Math.PI / 2).translate(0, y, 0))
  }

  finish(): Solids {
    const result: Solids = new Map()
    for (const [id, batches] of this.stock) {
      const meshes: Solid[] = []
      for (const [name, batch] of batches) {
        const geo = mergeGeometries(batch)
        if (!geo) throw new Error(id + ' 的网格属性不一致')
        for (const item of batch) item.dispose()
        const polished = name in metal
        const material = new MeshStandardMaterial({
          name,
          color: colors[name],
          metalness: polished ? 0.62 : 0.19,
          roughness: polished ? 0.29 : 0.4,
          side: DoubleSide,
        })
        const mesh = new Mesh(geo, material)
        mesh.name = id + '-' + name
        mesh.userData.partId = id
        meshes.push(mesh)
      }
      result.set(id, meshes)
    }
    this.stock.clear()
    return result
  }
}
