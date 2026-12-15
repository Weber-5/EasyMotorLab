import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {defaultWindings} from '../src/assembly'
import {fieldDefaults, defaultGeometry, validateField, scanAngles, withAngle, fieldRegions} from '../src/field'
import {makeEngine} from '../src/field/engine'
import {runField} from '../src/field/compute'
import {makeSection} from '../src/field/section'
import type {Input, SectionKind} from '../src/domain/types'

const binary=readFileSync(new URL('../../../target/wasm32-unknown-unknown/release/em_field.wasm',import.meta.url))
function fixture(kind:SectionKind):Input{
  const params={...defaultGeometry(kind),...fieldDefaults(kind)}
  return {params,windings:defaultWindings(kind,params),wires:[]}
}
const kinds = ['dc','im','round','sm','transformer'] as const
for(const kind of kinds) test(kind+' physical regions, integral currents and invalid edits',async()=>{
  const solve=await makeEngine(binary)
  const input=fixture(kind)
  assert.deepEqual(validateField(kind,input),[])
  const section=makeSection(kind,input)
  for(const id of fieldRegions(kind)) assert.ok(section.zones.some(z=>z.id===id),id)
  const a=runField(solve,kind,input,()=>{})
  assert.ok(a.residual<1e-8)
  assert.ok(a.currents.some(i=>i>0))
  assert.ok(Math.abs(a.currents.reduce((a,b)=>a+b,0))<1e-8)
  a.currents.forEach((i,n)=>assert.ok(Math.abs(i-a.zones[n].amp)<1e-7))
  if(kind==='sm'){
    assert.equal(a.tri.length/3,38880)
    assert.equal(a.zones.filter(z=>Math.abs(z.amp)===720).length,8)
  }
  const power=kind==='transformer'?'sourceHV':kind==='im'?'sourceA':'sourceField'
  input.params[power]=Number(input.params[power])*1.3
  const b=runField(solve,kind,input,()=>{})
  assert.ok(b.reused)
  assert.notDeepEqual(a.b,b.b)
  input.params[power]=''
  assert.ok(validateField(kind,input).some(d=>d.field===power))
  assert.throws(()=>runField(solve,kind,input,()=>{}))
  const invalid=fixture(kind)
  const key=kind==='transformer'?'windowWidth':'boreR'
  invalid.params[key]=kind==='transformer'?20:invalid.params.rotorR
  assert.ok(validateField(kind,invalid).length)
  assert.throws(()=>runField(solve,kind,invalid,()=>{}))
  const bad=fixture(kind)
  bad.windings[0].sign=0 as 1
  assert.ok(validateField(kind,bad).length)
  const missing=fixture(kind)
  delete missing.params.muIron
  assert.ok(validateField(kind,missing).length)
})

test('inclusive, exclusive, descending, invalid and excessive angle scans',async()=>{
  const input=fixture('sm')
  const scan={startDeg:5,endDeg:-5,stepDeg:-5,includeEnd:true}
  assert.deepEqual(scanAngles('sm',input.params,scan),[5,0,-5])
  assert.deepEqual(scanAngles('sm',input.params,{...scan,includeEnd:false}),[5,0])
  for(const bad of [0,5,-0.00001,Infinity])assert.throws(()=>scanAngles('sm',input.params,{...scan,stepDeg:bad}))
  assert.throws(()=>scanAngles('transformer',fixture('transformer').params,scan))
  assert.equal(withAngle(input,5).params.angleDeg,5)
  assert.equal(input.params.angleDeg,0)
  const solve=await makeEngine(binary)
  for(const kind of ['sm','round'] as const){
    const fields=scanAngles(kind,input.params,scan).map(a=>runField(solve,kind,withAngle(fixture(kind),a),()=>{}))
    assert.equal(fields[0].electricalDeg,kind==='sm'?10:5)
    assert.notDeepEqual(fields[0].b,fields[1].b)
    const independent=runField(await makeEngine(binary),kind,fixture(kind),()=>{})
    assert.deepEqual(fields[1].az,independent.az)
  }
})
