import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { CubeUVReflectionMapping, HalfFloatType, LinearFilter, LinearSRGBColorSpace } from 'three'
import { unpackStudio, studioTexture } from '../src/assembly/studio'
import { createRenderer } from '../src/assembly/renderer'

const source = readFileSync(new URL('../src/assembly/studio.pmrem.z', import.meta.url))

test('offline studio contains one complete linear half-float CubeUV map', () => {
  const values = unpackStudio(source)!
  assert.equal(values.length, 336 * 256 * 4)
  const a = studioTexture(values)
  const b = studioTexture(values)
  assert.notEqual(a, b)
  assert.equal(a.image.data, b.image.data)
  assert.equal(a.mapping, CubeUVReflectionMapping)
  assert.equal(a.colorSpace, LinearSRGBColorSpace)
  assert.equal(a.type, HalfFloatType)
  assert.equal(a.generateMipmaps, false)
  assert.equal(a.flipY, false)
  assert.equal(a.magFilter, LinearFilter)
  assert.equal(a.minFilter, LinearFilter)
  a.dispose()
  b.dispose()
})

test('wrong, truncated, or incompatible studio data falls back without creating a browser context', () => {
  assert.equal(typeof createRenderer, 'function')
  assert.equal(unpackStudio(source.subarray(0, 150)), undefined)
  const wrong = new Uint8Array(source)
  wrong[200] ^= 1
  assert.equal(unpackStudio(wrong), undefined)
  assert.equal(unpackStudio(source, 'future'), undefined)
})
