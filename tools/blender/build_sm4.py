"""Build the synthetic four-pole teaching assembly in a private headless Blender process.
An axial extrusion of the electromagnetic section plus explicitly illustrative auxiliaries.
Only run as: blender --background --factory-startup --python-exit-code 1 --python <this file>
"""
from pathlib import Path
import json
from math import sin, cos, pi, radians, ceil
from collections import defaultdict

import bpy
from mathutils import Matrix, Vector

if not bpy.app.background:
    raise RuntimeError("Run with --background --factory-startup in a separate instance")
bpy.ops.wm.read_factory_settings(use_empty=True)
root = Path(__file__).resolve().parents[2]
out = root / "assets/machines/sm4"
plates = root / "docs/figures/engineering"
blends = root / "output/blender"
plates.mkdir(parents=True, exist_ok=True)
blends.mkdir(parents=True, exist_ok=True)
model = json.loads((out/"machine.json").read_text(encoding="utf8"))
assembly = json.loads((out/"assembly.json").read_text(encoding="utf8"))
assert model['machine_id']==assembly['machine_id']
g,w,h=(model[k] for k in ("geometry_mm","winding","angles_deg"))
assert w["poles"] == 4 and w["slots"] == 36
parts={p["id"]:p for p in assembly["parts"]}
scene=bpy.context.scene
scene.unit_settings.system='METRIC'
scene.unit_settings.length_unit='MILLIMETERS'
buffers=defaultdict(lambda:[[],[],[]])
materials={}


def make_material(name,color,metal,rough):
    mat=bpy.data.materials.new(name)
    mat.use_nodes=True
    rgb=[int(color[i:i+2],16)/255 for i in (0,2,4)]
    lin=tuple(x/12.92 if x<.04045 else ((x+.055)/1.055)**2.4 for x in rgb)+(1,)
    mat.diffuse_color=lin
    node=mat.node_tree.nodes.get("Principled BSDF")
    node.inputs["Base Color"].default_value=lin
    node.inputs["Metallic"].default_value=metal
    node.inputs["Roughness"].default_value=rough
    materials[name]=mat


for args in [
    ('blue','19569C',.42,.32),('blue2','2F76C1',.38,.29),('indigo','143B68',.45,.34),
    ('coil','D56622',.73,.24),('enamel','F58934',.67,.24),('cable','9B370E',.67,.31),
    ('alu','ABBACD',.75,.29),('steel','708199',.76,.30),('lam','455565',.77,.36),
    ('edge','CBD4E1',.85,.22),('brass','DDA04B',.72,.27),('carbon','1D2737',.18,.42),
    ('ivory','F0DBB8',.13,.48),('dark','102236',.26,.3)]:
    make_material(*args)


def at(r,a,z):
    return (r*cos(a),r*sin(a),z)


def add(part,mat,vertices,faces,smooth=None):
    assert part in parts
    v,f,style=buffers[part]
    i=len(v)
    v.extend(vertices)
    f.extend(tuple(i+j for j in face) for face in faces)
    style.extend((mat, bool(smooth and k in smooth)) for k in range(len(faces)))


def sector(part,m,ri,ro,z0,z1,a=0,b=360,origin=(0.,0.),n=0):
    """Closed axial extrusion. CCW polar perimeter, outward side normals."""
    assert ri>0 and ro>ri and z1>z0 and b>a
    closed=b-a==360
    steps=n or max(3,ceil((b-a)/2.5))
    v,f,sm=[],[],set()
    for j in range(steps+(not closed)):
        t=radians(a+(b-a)*j/steps)
        for r,z in ((ro,z0),(ro,z1),(ri,z1),(ri,z0)):
            v.append((origin[0]+r*cos(t),origin[1]+r*sin(t),z))
    for j in range(steps):
        s=4*j
        t=4*((j+1)%steps if closed else j+1)
        for idx in range(4):
            nxt=(idx+1)%4
            if idx in [0,2] and steps>5:
                sm.add(len(f))
            f.append((s+idx,t+idx,t+nxt,s+nxt))
    if not closed:
        f.extend([(0,1,2,3),(4*steps+3,4*steps+2,4*steps+1,4*steps)])
    add(part,m,v,f,sm)


def cylinder(part,m,r,z0,z1,offset=(0,0),n=80):
    v=[(r*cos(2*pi*i/n)+offset[0],r*sin(2*pi*i/n)+offset[1],z)
       for z in (z0,z1) for i in range(n)]
    f=[(i,(i+1)%n,(i+1)%n+n,i+n) for i in range(n)]
    f.extend([tuple(reversed(range(n))),tuple(range(n,2*n))])
    add(part,m,v,f,set(range(n)) if n>12 else set())


def block(part,m,c,size,angle=0,tilt=0):
    rot=Matrix.Rotation(angle,3,'Z') @ Matrix.Rotation(tilt,3,'X')
    v=[rot @ Vector((i*size[0]/2,j*size[1]/2,k*size[2]/2))+Vector(c)
       for k in (-1,1) for j in (-1,1) for i in (-1,1)]
    add(part,m,v,[(0,2,3,1),(4,5,7,6),(0,1,5,4),(1,3,7,5),(3,2,6,7),(2,0,4,6)])


# Magnetic stack. The same radii, angles and active length feed the TRI3 mesh.
L=g["stack"]/2
rs,ry,rn,rp,rb,rt,ro=(g[k] for k in ('shaft_r','rotor_yoke_r','pole_stem_r','pole_shoe_r',
                                    'stator_bore_r','slot_end_r','stator_outer_r'))
hs,hn,hc,hw=h['slot_half'],h['neck_half'],h['coil_outer'],h['shoe_half']
assert 0<hs<180/w['slots'] and 0<hn<hc<hw<180/w['poles']
assert 0<rs<ry<g['coil_inner_r']<g['coil_outer_r']<rn<rp<rb<rt<ro
cylinder("rotor.shaft","alu",rs,-177,197)
cylinder("rotor.shaft","steel",9,197,197.3)
cylinder("rotor.shaft","dark",3,197.3,197.5)
block("rotor.shaft","steel",(-10,6,173),(3,5,34))
sector("rotor.core","lam",rs,ry,-L,L)
for i in range(w['poles']):
    a=i*360/w['poles']
    sector("rotor.core","steel",ry,rn,-L,L,a-hn,a+hn)
    sector("rotor.core","lam",rn,rp-.07,-L,L,a-hw,a+hw)
    for i_end in [-1,1]:
        z=i_end*L
        sector("rotor.core","alu",rn+.12,rp-.25,z-.22,z+.22,a-hw,a+hw)
    # The slot sides are volumes. Narrow bands show axial end turns, not a 600-turn mesh.
    for side in [-1,1]:
        lo,hi=sorted([a+side*hn,a+side*hc])
        sector("rotor.field","coil",g['coil_inner_r'],g['coil_outer_r'],-L,L,lo,hi)
    for k in range(13):
        r=34.06+2*k
        for z0,z1 in [(-66,-60),(60,66)]:
            sector('rotor.field','enamel' if k%2 else 'coil',r,r+1.88,z0,z1,a-hc,a+hc)
    for j in range(24):
        z=-L+j*(2*L/24)
        sector("rotor.core","steel",rp-.07,rp,z,z+.17,a-hw,a+hw)
        sector("rotor.core","lam",rp-.07,rp,z+.17,z+2*L/24,a-hw,a+hw)
# Shaft rear excitation contact. Two continuous rings and stationary brush pair.
sector("rotor.rings","carbon",rs,17,-107,-76)
for z in [-99,-83]:
    sector("rotor.rings","brass",17,22,z-6,z+6)
    block("supply.brushes","carbon",(0,28,z),(9,12,9))
    block("supply.brushes","brass",(0,40,z),(14,13,12))
block("supply.brushes","indigo",(0,82,-91),(8,71,35))
sector('stator.core','steel',rt,ro,-L,L)
for i in range(w['slots']):
    a=i*360/w['slots']
    sector('stator.core','alu',rb,rt,-L,L,a+hs,a+360/w['slots']-hs)
    sector('stator.armature','ivory',rb+.25,rt-.25,-L,L,a-hs+.04,a+hs-.04)
    for rad in [73,83]:
        sector('stator.armature','coil',rad,rad+9.5,-L-1,L+1,a-hs+.22,a+hs-.22)
# Laced end-winding envelopes illustrate topology and clearances only.
for side in [-1,1]:
    for i in range(7):
        z=side*(L+1.8+1.64*i)
        sector('stator.armature','enamel' if i%2 else 'coil',77+i*.45,92-i*.2,z-.76,z+.76)
    for i in range(18):
        a=20*i
        sector('stator.armature','ivory',76.5,92.4,side*(L+6.5)-6.49,side*(L+6.5)+6.49,a-1,a+1)
# Mechanical support. These fixtures carry no solution parameters.
sector('frame.housing','blue',ro,118,-126,103)
for i in range(60):
    t=i*2*pi/60
    if sin(t)>.91:
        continue
    block('frame.housing','blue2',at(124,t,-11),(13,3.1,196),t)
for z in [-118,94]:
    sector('frame.housing','indigo',ro,130,z-8,z+8)
    sector('frame.housing','blue2',ro,128,z-4,z+4)
    sector('frame.housing','alu',116,126,z+8,z+8.5)
for x in [-1,1]:
    block("frame.feet","blue",(x*81,-115,-8),(25,62,164),-x*.3)
    block("frame.feet","indigo",(x*94,-143,-7),(62,12,206))
    for z in [-84,75]:
        block('frame.feet','steel',(x*111,-136,z),(13,2.5,14))
        block('frame.feet','dark',(x*111,-134,z),(9,1.5,9))
block("frame.terminal","indigo",(0,129,-13),(75,31,75))
block("frame.terminal","blue",(0,157,-13),(92,36,92))
block("frame.terminal","blue2",(0,177,-13),(99,6,99))
for x in [-25,0,25]:
    cylinder('frame.terminal','brass',8,33,44,(x,158),12)
    cylinder('frame.terminal','dark',5,44,44.5,(x,158),24)
for key,z,side in [('front',114,1),('rear',-137,-1)]:
    part=key+'.cover'
    sector(part,'blue',31,103,z-6,z+6)
    sector(part,'indigo',103,125,z-10,z+10)
    sector(part,'steel',109,123,z-11,z+11)
    sector(part,'blue2',31,50,z-12,z+12)
    for i in range(8):
        t=2*pi*(i+.5)/8
        block(part,'blue2',at(77,t,z+side*6),(52,7,11),t)
        x,y,_=at(116,t,z)
        cylinder(part,'edge',5,z+side*12-3,z+side*12+3,(x,y),6)
    br=key+'.bearing'
    sector(br,'edge',rs,20,z-9,z+9)
    sector(br,'carbon',20,27,z-8,z+8)
    sector(br,'alu',27,31,z-9,z+9)
sector('fan.impeller','steel',rs,25,-176,-153)
for i in range(10):
    t=i*pi/5
    block('fan.impeller','alu',at(65,t,-165),(82,3.5,26),t,.22)
sector('fan.guard','indigo',123,128,-195,-148)
for r in range(13,122,10):
    sector('fan.guard','blue',r,r+5,-196,-192)
for i in range(12):
    t=pi*i/6
    block("fan.guard","blue",at(62,t,-194),(124,3.5,4),t)

assert set(buffers)==set(parts)
objects={}
for part,(v,f,style) in buffers.items():
    mesh=bpy.data.meshes.new(part)
    mesh.from_pydata([tuple(x/1000 for x in xyz) for xyz in v],[],f)
    mesh.update()
    names=sorted({s[0] for s in style})
    for name in names:
        mesh.materials.append(materials[name])
    for face,(name,smooth) in zip(mesh.polygons,style):
        face.material_index=names.index(name)
        face.use_smooth=smooth
    ob=bpy.data.objects.new(part,mesh)
    scene.collection.objects.link(ob)
    ob['partId']=part
    ob['machineId']=assembly['machine_id']
    ob['revision']=assembly['revision']
    ob['labelZh']=parts[part]["name"]
    objects[part]=ob
# Export just the zero-offset assembly, in metres. glTF +Y corresponds to Blender +Z.
bpy.ops.export_scene.gltf(filepath=str(out/"sm4.glb"),export_format='GLB',
    export_extras=True,export_yup=True,export_cameras=False,export_lights=False,
    export_animations=False,export_apply=True)

scene.render.engine="CYCLES"
scene.cycles.samples=22
scene.cycles.max_bounces=5
scene.cycles.use_adaptive_sampling=True
scene.cycles.use_denoising=True
scene.render.film_transparent=True
scene.render.image_settings.file_format='PNG'
scene.render.image_settings.color_mode='RGBA'
scene.render.image_settings.color_depth='8'
scene.view_settings.view_transform='AgX'
scene.view_settings.look='AgX - Medium High Contrast'
scene.view_settings.exposure=.05
if bpy.context.preferences.addons.get("cycles"):
    try:
        device=bpy.context.preferences.addons["cycles"].preferences
        device.compute_device_type='CUDA'
        device.get_devices()
        for d in device.devices:
            d.use=(d.type=='CUDA')
        if any(d.use for d in device.devices):
            scene.cycles.device="GPU"
    except Exception as ex:
        print("Cycles CPU fallback",str(ex))
scene.world=bpy.data.worlds.new("Studio")
scene.world.use_nodes=True
scene.world.node_tree.nodes.get('Background').inputs[0].default_value=(.76,.86,1.,1.)
scene.world.node_tree.nodes.get('Background').inputs[1].default_value=.75
for xyz,watts,rgb,size in [((-.35,.67,-.45),6,(1,.95,.87),.75),((.6,.45,.58),8,(.85,.93,1),.68),
                             ((-.3,-.02,.7),3,(1,.94,.9),.48),((-.27,-.52,-.48),2,(.76,.88,1),.62)]:
    light=bpy.data.lights.new("Softbox",'AREA')
    light.shape='RECTANGLE'
    light.size=size
    light.size_y=size*.65
    light.energy=watts
    light.color=rgb
    ob=bpy.data.objects.new("Softbox",light)
    scene.collection.objects.link(ob)
    ob.location=xyz
    ob.rotation_euler=(-Vector(xyz)).to_track_quat('-Z','Y').to_euler()
cam=bpy.data.cameras.new('Orthographic')
cam.type='ORTHO'
cam.clip_start=.01
cam.clip_end=10
obj=bpy.data.objects.new("Camera",cam)
scene.collection.objects.link(obj)
scene.camera=obj


def pose(factor, hidden=()):
    for k,o in objects.items():
        o.location=Vector(parts[k]['explode_mm'])*(.001*factor)
        o.hide_render=k in hidden
    bpy.context.view_layer.update()


def view(name,xyz,wh,margin=1.05):
    ez=Vector(xyz).normalized()
    ex=Vector((0,1,0)).cross(ez).normalized()
    ey=ez.cross(ex)
    basis=Matrix((ex,ey,ez))
    pts=[basis @ (o.matrix_world @ v.co) for o in objects.values() if not o.hide_render for v in o.data.vertices]
    low=min(v.x for v in pts),min(v.y for v in pts)
    high=max(v.x for v in pts),max(v.y for v in pts)
    location=Vector(((low[0]+high[0])/2,(low[1]+high[1])/2,2.))
    obj.matrix_world=basis.transposed().to_4x4()
    obj.location=basis.transposed()@location
    scene.render.resolution_x,scene.render.resolution_y=wh
    scene.render.resolution_percentage=100
    cam.ortho_scale=max(high[0]-low[0],(high[1]-low[1])*wh[0]/wh[1])*margin
    scene.render.filepath=str(plates/(name+'.png'))
    bpy.ops.render.render(write_still=True)


pose(1)
view("sm4-exploded",(-1,.365,.51),(1760,690))
pose(0,[k for k in objects if not k.startswith('rotor.')])
view("sm4-rotor",(-1,.54,.90),(1060,660))
pose(0)
view("sm4-assembled",(-1,.60,.8),(1024,780),1.11)
scene.cycles.device='CPU'
scene.render.filepath='//sm4-assembled.png'
bpy.context.preferences.filepaths.save_version=0
bpy.ops.wm.save_as_mainfile(filepath=str(blends/"sm4.blend"))
