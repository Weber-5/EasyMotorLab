import {
  ACESFilmicToneMapping,
  Box3,
  DirectionalLight,
  HemisphereLight,
  Mesh,
  PCFShadowMap,
  PlaneGeometry,
  PMREMGenerator,
  Scene,
  ShadowMaterial,
  WebGLRenderer,
} from 'three'
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js'
import type { Assembly } from './model'
import type { projection } from './projection'
import { raster } from './raster'

type Projection = ReturnType<typeof projection>
interface Renderer {
  mode: 'webgl' | 'ortho'
  render: (model: Assembly, projection: Projection, width: number, height: number) => void
  dispose: () => void
}

function graphics(canvas: HTMLCanvasElement): Renderer {
  const gl = canvas.getContext('webgl2', {
    alpha: true,
    antialias: true,
    powerPreference: 'high-performance',
  })
  if (!gl) throw new Error('无法初始化 WebGL 2')
  const renderer = new WebGLRenderer({ canvas, context: gl, alpha: true, antialias: true })
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.75))
  renderer.toneMapping = ACESFilmicToneMapping
  renderer.toneMappingExposure = 0.91
  renderer.shadowMap.enabled = true
  renderer.shadowMap.type = PCFShadowMap
  renderer.shadowMap.autoUpdate = false
  const scene = new Scene()
  const pmrem = new PMREMGenerator(renderer)
  const studio = new RoomEnvironment()
  const env = pmrem.fromScene(studio, 0.04, 0.1, 100, { size: 64 })
  scene.environment = env.texture
  scene.environmentIntensity = 0.54
  studio.dispose()
  pmrem.dispose()
  const key = new DirectionalLight(0xfff2e4, 2)
  key.position.set(-320, 960, 310)
  key.castShadow = true
  Object.assign(key.shadow.camera, {
    left: -920,
    right: 920,
    bottom: -920,
    top: 920,
    near: 5,
    far: 2700,
  })
  key.shadow.mapSize.set(1024, 1024)
  key.shadow.normalBias = 1
  key.shadow.radius = 2.4
  const rim = new DirectionalLight(0xcee0ff, 1.55)
  rim.position.set(330, 150, -490)
  const fill = new HemisphereLight(0xf0f6ff, 0xbbcced, 0.36)
  const ground = new Mesh(
    new PlaneGeometry(5000, 5000),
    new ShadowMaterial({ opacity: 0.25, color: 0x123d74 }),
  )
  ground.rotation.x = -Math.PI / 2
  ground.receiveShadow = true
  scene.add(key, rim, fill, ground)
  let current: Assembly | undefined,
    w = 0,
    h = 0
  let shadowIdentity = ''
  return {
    mode: 'webgl',
    render(model, p, width, height) {
      if (w !== width || h !== height) {
        w = width
        h = height
        renderer.setSize(w, h, false)
      }
      if (current !== model) {
        current?.scene.removeFromParent()
        current = model
        shadowIdentity = ''
        scene.add(model.scene)
      }
      // A movable display cut never changes a vertex or material assignment in the field.
      renderer.clippingPlanes = p.plane ? [p.plane] : []
      // The key light is fixed in model space. Orbit and zoom do not invalidate its map.
      const identity = model.meshes
        .map((m) => (m.visible && m.castShadow ? m.matrixWorld.elements.join(',') : ''))
        .join('|')
      if (identity !== shadowIdentity) {
        shadowIdentity = identity
        renderer.shadowMap.needsUpdate = true
      }
      ground.position.y = new Box3().setFromObject(model.scene).min.y - 2
      ground.visible = !p.plane && model.meshes.some((m) => m.visible && !m.material.transparent)
      renderer.render(scene, p.camera)
    },
    dispose() {
      current?.scene.removeFromParent()
      ground.geometry.dispose()
      ground.material.dispose()
      key.shadow.dispose()
      env.dispose()
      renderer.dispose()
      if (!gl.isContextLost()) renderer.forceContextLoss()
    },
  }
}

function orthographic(canvas: HTMLCanvasElement): Renderer {
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('当前环境无法创建二维画布，可继续查看部件树。')
  return {
    mode: 'ortho',
    render(model, p, width, height) {
      const scale = Math.min(1, 1320 / width)
      const w = Math.round(width * scale),
        h = Math.round(height * scale)
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w
        canvas.height = h
      }
      ctx.putImageData(new ImageData(raster(model.meshes, p.camera, w, h, p.plane), w, h), 0, 0)
    },
    dispose() {
      ctx.clearRect(0, 0, canvas.width, canvas.height)
    },
  }
}

export function createRenderer(canvas: HTMLCanvasElement, fallback: boolean) {
  return fallback ? orthographic(canvas) : graphics(canvas)
}
