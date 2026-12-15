import {
  CubeUVReflectionMapping,
  DataTexture,
  HalfFloatType,
  LinearFilter,
  LinearSRGBColorSpace,
  PMREMGenerator,
  REVISION,
  RGBAFormat,
  type WebGLRenderer,
} from 'three'
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js'
import { unzlibSync } from 'fflate'

// The PMREM packing is internal to three.js. Never reuse a map from an unverified revision.
const width = 336,
  height = 256,
  size = width * height * 4 * 2
let cached: Uint16Array<ArrayBuffer> | undefined

export function unpackStudio(zipped: Uint8Array, revision: string = REVISION) {
  if (revision !== '185' || zipped.length < 6 || new Uint8Array(new Uint16Array([1]).buffer)[0] !== 1)
    return
  try {
    const raw = unzlibSync(zipped, { out: new Uint8Array(size) })
    if (raw.length !== size) return
    // fflate's synchronous decoder skips the zlib Adler-32 trailer. Verify it before uploading.
    let a = 1,
      b = 0
    for (let i = 0; i < raw.length; i++) {
      a = (a + raw[i]) % 65521
      b = (b + a) % 65521
    }
    const expected = new DataView(zipped.buffer, zipped.byteOffset + zipped.byteLength - 4, 4).getUint32(
      0,
    )
    if (b * 65536 + a !== expected) return
    return new Uint16Array(raw.buffer, raw.byteOffset, size / 2)
  } catch {
    return
  }
}

export function studioTexture(values: Uint16Array<ArrayBuffer>) {
  const texture = new DataTexture(values, width, height, RGBAFormat, HalfFloatType)
  texture.mapping = CubeUVReflectionMapping
  texture.minFilter = texture.magFilter = LinearFilter
  texture.colorSpace = LinearSRGBColorSpace
  texture.needsUpdate = true
  return texture
}

function embeddedStudio() {
  if (cached) return cached
  if (!import.meta.env?.MODE) return
  const data = import.meta.glob<string>('./studio.pmrem.z', {
    eager: true,
    query: '?url&inline',
    import: 'default',
  })['./studio.pmrem.z']
  if (!data?.startsWith('data:') || !data.includes(';base64,')) return
  try {
    const binary = atob(data.slice(data.indexOf(',') + 1))
    const bytes = new Uint8Array(binary.length)
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
    cached = unpackStudio(bytes)
    return cached
  } catch {
    return
  }
}

/** Used by the offline baker and as the compatibility path when the embedded map cannot be used. */
export function bakeStudio(renderer: WebGLRenderer) {
  const generator = new PMREMGenerator(renderer)
  const studio = new RoomEnvironment()
  try {
    return generator.fromScene(studio, 0.04, 0.1, 100, { size: 64 })
  } finally {
    studio.dispose()
    generator.dispose()
  }
}

export function studioEnvironment(renderer: WebGLRenderer) {
  const values = embeddedStudio()
  if (!values || renderer.capabilities.maxTextureSize < width) return bakeStudio(renderer)
  // CPU pixels survive tab changes. Each WebGL context owns and disposes its texture.
  const texture = studioTexture(values)
  return { texture, dispose: () => texture.dispose() }
}
