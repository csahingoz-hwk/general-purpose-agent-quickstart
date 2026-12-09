"""Build and verify a bounded editable scene with Blender's CPU renderer."""
import argparse
import hashlib
import json
import math
from pathlib import Path
import sys

import bpy
from mathutils import Vector

parser = argparse.ArgumentParser()
parser.add_argument("--output", required=True, type=Path)
parser.add_argument("--scene", type=Path, help="Optional declarative scene JSON")
parser.add_argument("--animate", action="store_true", help="Render a 12 fps H.264 motion preview")
args = parser.parse_args(sys.argv[sys.argv.index("--") + 1:])
out = args.output.resolve()
out.mkdir(parents=True, exist_ok=False)

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.render.engine = "CYCLES"
scene.cycles.device = "CPU"
scene.cycles.samples = 8
# CPU-only Blender builds may omit OpenImageDenoise.
scene.cycles.use_denoising = False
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

def add_mesh(kind, name, location, size, mat):
    if kind == "box":
        bpy.ops.mesh.primitive_cube_add(size=1, location=location)
    elif kind == "sphere":
        bpy.ops.mesh.primitive_uv_sphere_add(radius=0.5, location=location)
    else:
        bpy.ops.mesh.primitive_cylinder_add(radius=0.5, depth=1, location=location)
    ob = bpy.context.object
    ob.name = name
    ob.scale = size
    ob.data.materials.append(mat)
    if kind == "sphere":
        for polygon in ob.data.polygons:
            polygon.use_smooth = True
    return ob


def vector(value, lower, upper):
    if not isinstance(value, list) or len(value) != 3 or not all(
        type(component) in (int, float) and lower <= component <= upper
        for component in value
    ):
        raise ValueError(f"Expected three numeric components in [{lower}, {upper}]")
    return tuple(value)


def add_scene(spec):
    title = spec.get("title", "Studio scene")
    objects = spec.get("objects")
    if not isinstance(title, str) or not 1 <= len(title.strip()) <= 60:
        raise ValueError("Scene title must contain 1 to 60 characters")
    if not isinstance(objects, list) or not 1 <= len(objects) <= 20:
        raise ValueError("Scene must contain 1 to 20 objects")
    scene.name = title.strip()
    tracks = {}
    for entry in objects:
        name = entry["name"].strip()
        if not 1 <= len(name.encode()) <= 48 or name in bpy.data.objects:
            raise ValueError("Object name must be unique and contain 1 to 48 bytes")
        shape = entry["shape"]
        if shape not in ("box", "sphere", "cylinder"):
            raise ValueError("Object shape must be box, sphere, or cylinder")
        obj = add_mesh(
            shape, name, vector(entry["location"], -3, 3),
            vector(entry["size"], 0.1, 4), material(name, vector(entry["color"], 0, 1)),
        )
        keys = entry.get("keyframes", [])
        if not isinstance(keys, list) or len(keys) > 6 or len(keys) == 1:
            raise ValueError("An animated object needs 2 to 6 location keyframes")
        previous_frame = 0
        track = []
        for key in keys:
            frame = key["frame"]
            if type(frame) is not int or not previous_frame < frame <= 48:
                raise ValueError("Keyframes must increase strictly within frames 1 through 48")
            obj.location = vector(key["location"], -3, 3)
            obj.keyframe_insert(data_path="location", frame=frame)
            track.append((frame, tuple(obj.location)))
            previous_frame = frame
        if track:
            tracks[name] = track
    scene.render.fps = 24
    scene.frame_end = max((track[-1][0] for track in tracks.values()), default=1)
    return tracks


floor = material("Slate", (0.08, 0.12, 0.18))
add_mesh("box", "Base", (0, 0, -0.15), (6, 6, 0.3), floor)
if args.scene:
    scene_bytes = args.scene.read_bytes()
    tracks = add_scene(json.loads(scene_bytes))
    scene.cycles.samples = 16
else:
    tracks = {}
    jade = material("Jade", (0.02, 0.55, 0.37))
    gold = material("Gold", (0.85, 0.48, 0.12))
    for idx, h in enumerate((0.9, 1.6, 2.3, 1.2)):
        add_mesh("box", f"Tower {idx+1}", (-1.8 + idx * 1.15, 0, h / 2),
                 (0.8, 0.8, h), jade if idx % 2 == 0 else gold)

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
scene.frame_set(1)
scene.render.filepath = "//preview.png"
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
assert scene.camera is not None and meshes >= (2 if args.scene else 5)
assert (width, height) == (320, 180)
assert max(luminance) - min(luminance) > 0.05
assert max(pixels[3::4]) > 0.9
for name, track in tracks.items():
    for frame, expected in track:
        scene.frame_set(frame)
        actual = scene.objects[name].location
        assert all(math.isclose(a, b, abs_tol=1e-5) for a, b in zip(actual, expected))

report = {"passed": True, "blender": bpy.app.version_string, "meshes": meshes,
          "camera": scene.camera.name, "dimensions": [width, height],
          "files": ["scene.blend", "preview.png"], "device": "CPU",
          "animatedObjects": len(tracks), "keyframesVerified": sum(map(len, tracks.values())),
          "lastFrame": scene.frame_end,
          "limitations": "320x180 first-frame render. GPU and artistic quality are unverified."}
if args.scene:
    report["sha256"] = hashlib.sha256(scene_bytes).hexdigest()
if args.animate:
    if not tracks:
        raise ValueError("Motion preview requires at least one animated object")
    scene.frame_set(1)
    scene.frame_step = 2
    scene.render.fps = 12
    scene.render.image_settings.file_format = "FFMPEG"
    scene.render.ffmpeg.format = "MPEG4"
    scene.render.ffmpeg.codec = "H264"
    scene.render.filepath = str(out / "motion-")
    bpy.ops.render.render(animation=True)
    rendered, = out.glob("motion-*.mp4")
    rendered.rename(out / "motion.mp4")
    report["files"].append("motion.mp4")
    report["motionPreviewFps"] = scene.render.fps
    report["limitations"] = "320x180 still and 12 fps motion preview. GPU and artistic quality are unverified."
(out / "report.json").write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
print(json.dumps(report))
