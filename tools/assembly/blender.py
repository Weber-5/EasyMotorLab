"""Import and verify each generated GLB, save the assembled .blend, then render a cutaway thumbnail.
Run only with blender --background --factory-startup --disable-autoexec --python-exit-code 1 --python ...
"""
from pathlib import Path
import json
import sys

import bpy
from mathutils import Matrix, Vector

if not bpy.app.background or "--factory-startup" not in sys.argv:
    raise RuntimeError("A private factory-startup background process is required")

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / "output" / "models"
THUMBS = ROOT / "apps/workbench/src/assembly/thumbnails"
THUMBS.mkdir(parents=True, exist_ok=True)


def bounds(meshes):
    for obj in meshes:
        for corner in obj.bound_box:
            yield obj.matrix_world @ Vector(corner)


def verify(machine):
    meshes = [obj for obj in bpy.context.scene.objects if obj.type == "MESH"]
    expected = {node: part["id"] for part in machine["parts"] for node in part["nodes"]}
    assert expected.keys() == {obj["nodeId"] for obj in meshes}
    for obj in meshes:
        assert expected[obj["nodeId"]] == obj["partId"]
        assert obj["machineId"] == machine["id"] and obj["revision"] == machine["revision"]
        assert obj.data.materials and obj.data.polygons
    key = "core.center" if machine["kind"] == "transformer" else "rotor.core"
    points = list(bounds([obj for obj in meshes if obj["partId"] == key]))
    stack = max(p.z for p in points) - min(p.z for p in points)
    assert abs(stack * 1000 - machine["params"]["stack"]) < .001, (key, stack)
    print("VERIFIED", machine["kind"], len(meshes), "meshes", round(stack * 1000, 3), "mm")
    return meshes


def studio(scene, transformer):
    scene.render.engine = "CYCLES"
    scene.cycles.samples = 24
    scene.cycles.use_denoising = True
    scene.cycles.max_bounces = 4
    scene.render.film_transparent = True
    scene.render.resolution_x = 640
    scene.render.resolution_y = 490
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = "WEBP"
    scene.render.image_settings.color_mode = "RGBA"
    scene.render.image_settings.quality = 93
    scene.view_settings.view_transform = "AgX"
    scene.view_settings.look = "AgX - Medium High Contrast"
    scene.world = bpy.data.worlds.new("Studio")
    scene.world.use_nodes = True
    scene.world.node_tree.nodes["Background"].inputs[1].default_value = .65
    scene.world.node_tree.nodes["Background"].inputs[0].default_value = (.67, .75, .9, 1)
    scale = .47 if transformer else 1
    for location, energy, size, tint in [
        ((-.46, .75, .25), 8, .46, (1, .95, .91)),
        ((.45, .25, -.56), 10, .55, (.72, .85, 1)),
        ((.18, .62, .48), 5, .34, (1, .85, .65)),
        ((-.52, -.19, .28), 3, .43, (.73, .82, 1)),
    ]:
        light = bpy.data.lights.new("Studio", "AREA")
        light.shape = "RECTANGLE"
        light.energy = energy * scale**2
        light.color = tint
        light.size = size * scale
        light.size_y = light.size * .54
        obj = bpy.data.objects.new("Softbox", light)
        scene.collection.objects.link(obj)
        obj.location = Vector(location) * scale
        obj.rotation_euler = (-obj.location).to_track_quat("-Z", "Y").to_euler()
    cam = bpy.data.cameras.new("Orthographic")
    cam.type = "ORTHO"
    cam.clip_start = .005
    cam.clip_end = 10
    scene.camera = bpy.data.objects.new("Camera", cam)
    scene.collection.objects.link(scene.camera)


def frame(scene, meshes, transformer):
    z = Vector((.58, .46, .91) if transformer else (-.94, .50, .70)).normalized()
    x = Vector((0, 1, 0)).cross(z).normalized()
    y = z.cross(x)
    basis = Matrix((x, y, z))
    points = [basis @ p for p in bounds([obj for obj in meshes if not obj.hide_render])]
    lo = Vector((min(p.x for p in points), min(p.y for p in points), 0))
    hi = Vector((max(p.x for p in points), max(p.y for p in points), 0))
    camera = scene.camera
    camera.matrix_world = basis.transposed().to_4x4()
    camera.location = basis.transposed() @ ((hi + lo) * .5 + Vector((0, 0, 1.8)))
    camera.data.ortho_scale = max(hi.x - lo.x, (hi.y - lo.y) * 640 / 490) * 1.035


def process(kind):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.context.preferences.filepaths.save_version = 0
    machine = json.loads((OUT / (kind + ".json")).read_text(encoding="utf8"))
    bpy.ops.import_scene.gltf(filepath=str(OUT / (kind + ".glb")))
    scene = bpy.context.scene
    scene.unit_settings.system = "METRIC"
    scene.unit_settings.length_unit = "MILLIMETERS"
    bpy.context.view_layer.update()
    meshes = verify(machine)
    tx = kind == "transformer"
    studio(scene, tx)
    frame(scene, meshes, tx)
    scene.render.filepath = "//" + kind + ".webp"
    bpy.ops.wm.save_as_mainfile(filepath=str(OUT / (kind + ".blend")))
    # Thumbnail only. The editable project always retains the assembled zero positions.
    if not tx:
        for obj in meshes:
            part = obj["partId"]
            if part.startswith(("front.", "supply.")):
                obj.hide_render = True
            elif part.startswith("rotor."):
                obj.matrix_world = Matrix.Translation((0, 0, .141)) @ obj.matrix_world
    bpy.context.view_layer.update()
    frame(scene, meshes, tx)
    scene.render.filepath = str(THUMBS / (kind + ".webp"))
    bpy.ops.render.render(write_still=True)


for row in json.loads((ROOT / "assets/teaching/catalog.json").read_text(encoding="utf8")):
    process(row["kind"])
