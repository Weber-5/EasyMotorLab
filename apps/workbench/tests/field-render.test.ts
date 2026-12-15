import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { makeEngine } from '../src/field/engine'
import { runField } from '../src/field/compute'
import { defaultWindings } from '../src/assembly'
import { fieldDefaults, defaultGeometry } from '../src/field'
import { range, contours, screen } from '../src/field/drawing'

test('Az contours exclude zero field, B cap does not mutate results, coordinates round trip', async () => {
  const engine = await makeEngine(
    readFileSync(new URL('../../../target/wasm32-unknown-unknown/release/em_field.wasm', import.meta.url)),
  )
  const params = { ...defaultGeometry('sm'), ...fieldDefaults('sm') }
  const input = { params, windings: defaultWindings('sm', params), wires: [] }
  const a = runField(engine, 'sm', input, () => {})
  const original = a.b.slice()
  let lines = 0
  contours(a, 20, () => lines++)
  assert.ok(lines > 100)
  assert.ok(range(a, 2).fraction > 0)
  assert.equal(range(a, 20).fraction, 0)
  assert.deepEqual(a.b, original)
  params.sourceField = 0
  const z = runField(engine, 'sm', input, () => {})
  contours(z, 20, () => assert.fail('no contours'))
  assert.equal(range(z, 2).max, 0)
  const box = screen(630, 410, 220, 220)
  assert.ok(Math.abs(box.mmX(box.px(103)) - 103) < 1e-8)
  assert.ok(Math.abs(box.mmY(box.py(-67)) + 67) < 1e-8)
})

test('the actual Vue compiler accepts the interaction handlers and typed template expressions', async () => {
  const { parse, compileScript, compileTemplate } = await import('vue/compiler-sfc')
  for (const name of ['FieldView', 'Readout']) {
    const filename = name + '.vue'
    const source = readFileSync(new URL('../src/field/' + filename, import.meta.url), 'utf8')
    const { descriptor, errors } = parse(source, { filename })
    assert.deepEqual(errors, [])
    const { bindings } = compileScript(descriptor, { id: name })
    const template = compileTemplate({
      source: descriptor.template!.content,
      id: name,
      filename,
      compilerOptions: { bindingMetadata: bindings, expressionPlugins: ['typescript'] },
    })
    assert.deepEqual(template.errors, [])
  }
})
