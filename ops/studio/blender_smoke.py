"""Deterministic CPU-only Blender smoke scene; invoke via Blender's CLI."""
import argparse
import json
from pathlib import Path
import sys

import bpy
from mathutils import Vector

parser = argparse.ArgumentParser()
parser.add_argument("--output", required=True, type=Path)
args = parser.parse_args(sys.argv[sys.argv.index("--") + 1:])
out = args.output.resolve()
out.mkdir(parents=True, exist_ok=False)

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.render.engine = "CYCLES"
scene.cycles.device = "CPU"
scene.cycles.samples = 8
scene.render.resolution_x = 320
scene.render.resolution_y = 180
scene.render.resolution_percentage = 100
scene.render.threads_mode = "FIXED"
scene.render.threads = 2
scene.world = bpy.data.worlds.new("Studio World")
scene.world.use_nodes = True
scene.world.node_tree.nodes["Background"].inputs[0].default_value = (0.12, 0.15, 0.2, 1)
scene.world.node_tree.nodes["Background"].inputs[1].default_value = 0.35

def material(name, color):
    mat = bpy.data.materials.new(name)
    mat.diffuse_color = (*color, 1)
    mat.use_nodes = True
    mat.node_tree.nodes.get("Principled BSDF").inputs["Base Color"].default_value = (*color, 1)
    return mat

def cube(name, location, size, mat):
    bpy.ops.mesh.primitive_cube_add(size=1, location=location)
    ob = bpy.context.object
    ob.name = name
    ob.scale = size
    ob.data.materials.append(mat)
    return ob

floor = material("Slate", (0.08, 0.12, 0.18))
jade = material("Jade", (0.02, 0.55, 0.37))
gold = material("Gold", (0.85, 0.48, 0.12))
cube("Base", (0, 0, -0.15), (6, 6, 0.3), floor)
for idx, h in enumerate((0.9, 1.6, 2.3, 1.2)):
    cube(f"Tower {idx+1}", (-1.8 + idx * 1.15, 0, h / 2), (0.8, 0.8, h), jade if idx % 2 == 0 else gold)

def aim(ob, target):
    ob.rotation_euler = (Vector(target) - ob.location).to_track_quat("-Z", "Y").to_euler()

bpy.ops.object.camera_add(location=(6, -8, 6))
scene.camera = bpy.context.object
scene.camera.data.type = "ORTHO"
scene.camera.data.ortho_scale = 8.5
aim(scene.camera, (0, 0, 0.7))
bpy.ops.object.light_add(type="AREA", location=(1, -3, 6))
light = bpy.context.object
light.data.energy = 900
light.data.shape = "DISK"
light.data.size = 5
aim(light, (0, 0, 0))

scene.render.image_settings.file_format = "PNG"
scene.render.filepath = str(out / "preview.png")
bpy.ops.wm.save_as_mainfile(filepath=str(out / "scene.blend"))
bpy.ops.render.render(write_still=True)

# Reopen the actual saved file to prove it remains editable, not merely a PNG.
bpy.ops.wm.open_mainfile(filepath=str(out / "scene.blend"))
scene = bpy.context.scene
meshes = sum(ob.type == "MESH" for ob in scene.objects)
image = bpy.data.images.load(str(out / "preview.png"), check_existing=False)
width, height = image.size
pixels = list(image.pixels)
# Ensure the image is not a flat color or completely transparent.
luminance = [sum(pixels[i:i+3]) / 3 for i in range(0, len(pixels), 4)]
assert scene.camera is not None and meshes >= 5
assert (width, height) == (320, 180)
assert max(luminance) - min(luminance) > 0.05
assert max(pixels[3::4]) > 0.9
report = {"passed": True, "blender": bpy.app.version_string, "meshes": meshes,
          "camera": scene.camera.name, "dimensions": [width, height],
          "files": ["scene.blend", "preview.png"], "device": "CPU",
          "limitations": "Smoke scene only; no GPU, animation, or artistic quality validation."}
(out / "report.json").write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
print(json.dumps(report))
