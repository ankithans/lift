"""Lift • 24-hour orrery. Run in Blender 5.2 with --background --factory-startup."""

import argparse
import json
import math
import sys
from math import cos, sin, tau
from pathlib import Path

import bpy
from mathutils import Vector

args = argparse.ArgumentParser()
args.add_argument("--style", choices=["raised", "titanium"], default="raised")
args.add_argument("--size", type=int, default=1000)
args.add_argument("--samples", type=int, default=16)
args.add_argument("--minute", type=int, choices=range(1440), default=652, metavar="0..1439")
args.add_argument("--schedule", type=Path)
args.add_argument("--font", default="inter.ttf")
args.add_argument("--out", type=Path, default=Path("."))
args.add_argument("--passes", nargs="+", default=["hero", "blend"])
args.add_argument("--metal", action="store_true")
opt = args.parse_args(sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else [])
raised = opt.style == "raised"
opt.out.mkdir(parents=True, exist_ok=True)
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.render.engine = "CYCLES"
if opt.metal:
    prefs = bpy.context.preferences.addons["cycles"].preferences
    prefs.compute_device_type = "METAL"
    prefs.refresh_devices()
    for dev in prefs.devices:
        dev.use = dev.type == "METAL"
    scene.cycles.device = "GPU"
scene.cycles.samples = opt.samples
scene.cycles.use_denoising = True
scene.cycles.max_bounces = 6
scene.cycles.adaptive_threshold = 0.005
scene.render.film_transparent = True
scene.render.resolution_percentage = 100
scene.render.image_settings.color_mode = "RGBA"
scene.render.image_settings.color_depth = "16"
scene.render.image_settings.file_format = "PNG"
scene.render.image_settings.compression = 24
scene.view_settings.view_transform = "AgX"
scene.view_settings.look = "AgX - Medium High Contrast"
scene.render.fps = 24
scene.frame_start, scene.frame_end = 0, 1439


def collection(name):
    col = bpy.data.collections.new(name)
    scene.collection.children.link(col)
    return col


studio = collection("01  /  Softboxes & cameras")
case = collection("02  /  Turned titanium")
dial = collection("03  /  Lacquer and applied indices")
sub = collection("04  /  Countdown register")
agenda = collection("05  /  Schedule inlays")
hands = collection("06  /  Solar carriage")
readout = collection("07  /  Time and block lettering")
parts = [case, dial, sub, agenda, hands, readout]


def attach(col, name, data=None):
    ob = bpy.data.objects.new(name, data)
    col.objects.link(ob)
    return ob


def rgb(value):
    def lin(v):
        return v / 12.92 if v <= 0.04045 else ((v + 0.055) / 1.055) ** 2.4

    return tuple(lin(int(value[k : k + 2], 16) / 255) for k in (0, 2, 4)) + (1,)


def material(name, color, metal=0.0, rough=0.32, glow=0.0, coat=0.0, grain=None):
    mat = bpy.data.materials.new(name)
    mat.diffuse_color = rgb(color)
    nt = mat.node_tree
    bs = nt.nodes.get("Principled BSDF")
    bs.inputs["Base Color"].default_value = rgb(color)
    bs.inputs["Metallic"].default_value = metal
    bs.inputs["Roughness"].default_value = rough
    bs.inputs["Coat Weight"].default_value = coat
    bs.inputs["Coat Roughness"].default_value = 0.15
    bs.inputs["Emission Color"].default_value = rgb(color)
    bs.inputs["Emission Strength"].default_value = glow
    if grain:
        coords = nt.nodes.new("ShaderNodeTexCoord")
        coords.location = (-890, -120)
        tex = nt.nodes.new("ShaderNodeTexNoise")
        tex.location = (-640, -120)
        tex.inputs["Scale"].default_value = grain[0]
        tex.inputs["Detail"].default_value = 3.0
        bump = nt.nodes.new("ShaderNodeBump")
        bump.location = (-280, -120)
        bump.inputs["Strength"].default_value = grain[1]
        bump.inputs["Distance"].default_value = grain[2]
        nt.links.new(coords.outputs["Object"], tex.inputs["Vector"])
        nt.links.new(tex.outputs["Fac"], bump.inputs["Height"])
        nt.links.new(bump.outputs["Normal"], bs.inputs["Normal"])
    return mat


titanium = material("Titanium • satin", "798693", 0.96, 0.225, grain=(125, 0.3, 0.006))
edge = material("Rhodium • polished", "dbe7eb", 0.98, 0.16)
gun = material("Gunmetal • bead blasted", "2d3a4c", 0.86, 0.35, grain=(123, 0.2, 0.004))
black = material("Oxide • blue black", "111a26", 0.53, 0.28)
rubber = material("Recess • carbon", "070c14", 0.24, 0.44)
gold = material("Champagne • polished", "dda96b", 0.94, 0.2)
ink = material("Midnight • grained blue lacquer", "0b172a", 0.53, 0.4, coat=0.085, grain=(96, 0.23, 0.008))
chapter = material("Chapter • ink ceramic", "101a28", 0.32, 0.39, grain=(142, 0.18, 0.005))
silver = material("Applied silver", "9ab3c8", 0.38, 0.31, 0.18)
lume = material("Opal lume", "e1f5ff", 0.20, 0.28, 0.8)
muted = material("Printed minute rail", "889daf", 0.43, 0.32, 0.13)
white = material("Porcelain numerals", "ecf6ff", 0.05, 0.32, 1.45)
glow = material("Ice • luminous enamel", "91e8ff", 0.17, 0.26, 2.1)
font = bpy.data.fonts.load(str(Path(opt.font).resolve()))


def mesh(col, name, vertices, faces, mat, bevel=0, smooth=True):
    data = bpy.data.meshes.new(name)
    data.from_pydata(vertices, [], faces)
    data.update()
    ob = attach(col, name, data)
    data.materials.append(mat)
    if smooth:
        data.polygons.foreach_set("use_smooth", [True] * len(data.polygons))
    if bevel:
        mod = ob.modifiers.new("Edge catch", "BEVEL")
        mod.width = bevel
        mod.segments = 4
        mod.harden_normals = True
        mod = ob.modifiers.new("Surface normals", "WEIGHTED_NORMAL")
        mod.keep_sharp = True
    return ob


def point(a, r, z):
    return (sin(a) * r, cos(a) * r, z)


def angle(m):
    return tau * (m / 1440 - 0.5)


# Cross sections run from the inside edge along the top, then back underneath.
def turn(col, name, profile, mat, bevel=0, n=512, center=(0, 0), span=None):
    k = len(profile)
    a, b = span or (0, tau)
    count = n + 1 if span else n
    verts = [point(a + (b - a) * j / n, r, z) for j in range(count) for r, z in profile]
    faces = []
    for j in range(n):
        u, v = j * k, ((j + 1) % count) * k
        for i in range(k):
            h = (i + 1) % k
            faces.append((u + i, v + i, v + h, u + h))
    if span:
        faces += [tuple(range(k)), tuple(reversed(range(n * k, n * k + k)))]
    ob = mesh(col, name, verts, faces, mat, bevel)
    ob.location.xy = center
    return ob


def ring(col, name, ri, ro, top, depth, mat, bevel=0.006, center=(0, 0), n=512):
    return turn(col, name, [(ri, top), (ro, top), (ro, top - depth), (ri, top - depth)], mat, bevel, n, center)


def disc(col, name, r, z, depth, mat, center=(0, 0), n=384):
    verts = [point(i * tau / n, r, height) for height in (z, z - depth) for i in range(n)]
    faces = [tuple(reversed(range(n))), tuple(range(n, n * 2))]
    faces += [(i, (i + 1) % n, n + (i + 1) % n, n + i) for i in range(n)]
    ob = mesh(col, name, verts, faces, mat, 0.003)
    ob.location.xy = center
    return ob


def marks(col, name, angles, ri, ro, w1, w2, z, depth, mat, bevel, center=(0, 0)):
    verts, faces = [], []
    for a in angles:
        i = len(verts)
        verts.extend(
            (x * cos(a) + y * sin(a), y * cos(a) - x * sin(a), height)
            for height in (z, z - depth)
            for x, y in [(-w1 / 2, ri), (w1 / 2, ri), (w2 / 2, ro), (-w2 / 2, ro)]
        )
        faces += [
            tuple(i + j for j in f)
            for f in [(0, 1, 2, 3), (7, 6, 5, 4), (0, 4, 5, 1), (1, 5, 6, 2), (2, 6, 7, 3), (3, 7, 4, 0)]
        ]
    ob = mesh(col, name, verts, faces, mat, bevel)
    ob.location.xy = center
    return ob


def lettering(col, name, label, x, y, z, size, mat, depth=0.009, bevel=0.002, spacing=1.0):
    txt = bpy.data.curves.new(name, "FONT")
    txt.font = font
    txt.body = label
    txt.align_x, txt.align_y = "CENTER", "CENTER"
    txt.size = size
    txt.space_character = spacing
    txt.extrude = depth
    txt.bevel_depth = bevel
    txt.bevel_resolution = 3
    txt.resolution_u = 10
    txt.materials.append(mat)
    ob = attach(col, name, txt)
    ob.location = (x, y, z)
    return ob


def light(name, pos, power, size, height, color, aim=(0, 0, 0)):
    data = bpy.data.lights.new(name, "AREA")
    data.shape = "RECTANGLE"
    data.size, data.size_y = size, height
    data.energy, data.color = power, color
    ob = attach(studio, name, data)
    ob.location = pos
    ob.rotation_euler = (Vector(aim) - ob.location).to_track_quat("-Z", "Y").to_euler()


world = bpy.data.worlds.new("Slate studio")
world.node_tree.nodes.get("Background").inputs[0].default_value = (0.115, 0.15, 0.2, 1)
scene.world = world
light("Silk • north west", (-5.8, 5.5, 7.6), 900, 5, 3.5, (0.86, 0.94, 1))
light("Strip • right", (6.9, 1.1, 3.6), 650, 1.2, 7, (0.61, 0.77, 1))
light("Strip • warm edge", (-5.5, -4, 2), 490, 4, 0.85, (1, 0.68, 0.4))
light("Strip • south", (1, -7, 4), 320, 5, 0.65, (0.8, 0.94, 1))
light("Horizon", (0, 7, 1.4), 520, 5, 0.48, (1, 0.88, 0.69))
camera = attach(studio, "Orthographic • 24 h", bpy.data.cameras.new("Orthographic"))
camera.location = (0, 0, 22)
camera.data.type = "ORTHO"
camera.data.ortho_scale = 10
scene.camera = camera

register = (0, -1.822)
if not raised:
    disc(case, "Back plate", 4.815, -0.28, 0.46, gun)
    ring(case, "Case band", 4.50, 4.87, -0.04, 0.52, titanium, 0.046)
    ring(case, "Gasket", 4.69, 4.895, -0.09, 0.085, rubber, 0.015)
    ring(case, "Lower bevel", 4.79, 4.89, -0.23, 0.055, edge, 0.011)
    marks(
        case,
        "Knurled case • 240 flutes",
        [i * tau / 240 for i in range(240)],
        4.83,
        4.956,
        0.099,
        0.066,
        0.055,
        0.29,
        gun,
        0.014,
    )
    turn(
        case,
        "Bezel • rolled rim",
        [
            (4.64, 0.16),
            (4.69, 0.288),
            (4.75, 0.327),
            (4.84, 0.324),
            (4.925, 0.227),
            (4.93, 0.09),
            (4.90, 0.02),
            (4.6, -0.05),
        ],
        titanium,
        0.017,
    )
    ring(case, "Mirror outer lip", 4.817, 4.86, 0.319, 0.04, edge, 0.009)
    ring(case, "Hairline bevel", 4.724, 4.746, 0.33, 0.03, gold, 0.005)
    ring(case, "Under rehaut", 4.62, 4.71, 0.268, 0.14, black, 0.013)
    turn(
        case,
        "Sloped chapter",
        [(4.089, 0.148), (4.16, 0.166), (4.64, 0.233), (4.672, 0.242), (4.68, -0.14), (4.089, -0.14)],
        chapter,
        0.014,
    )
    ring(case, "Chapter bright cut", 4.648, 4.674, 0.248, 0.037, edge, 0.004)
    ring(case, "Guide rail", 4.085, 4.12, 0.182, 0.196, edge, 0.008)
    ring(case, "Inlay bed", 3.452, 4.086, 0.05, 0.24, rubber, 0.008)
    ring(case, "Inner guide rail", 3.411, 3.465, 0.187, 0.21, titanium, 0.012)
    ring(case, "Inner gold fillet", 3.402, 3.421, 0.187, 0.052, gold, 0.004)
    disc(dial, "Midnight dial", 3.411, 0.095, 0.29, ink)
    ring(dial, "Perimeter", 3.207, 3.397, 0.103, 0.042, black, 0.005)
    ring(dial, "Line of latitude", 3.195, 3.21, 0.108, 0.015, muted, 0.002)
    for i in range(14):
        ring(dial, f"Turned circle {i:02d}", 3.22 + 0.012 * i, 3.226 + 0.012 * i, 0.11, 0.01, gun, 0.0015)
    marks(
        dial,
        "Minutes • 288 divisions",
        [i * tau / 288 for i in range(288) if i % 3],
        4.14,
        4.193,
        0.011,
        0.011,
        0.18,
        0.022,
        muted,
        0.001,
    )
    marks(
        dial,
        "Quarter hours",
        [i * tau / 96 for i in range(96) if i % 4],
        4.14,
        4.268,
        0.022,
        0.024,
        0.194,
        0.033,
        silver,
        0.003,
    )
    hours = [i * tau / 24 for i in range(24)]
    marks(dial, "Hour surround", hours, 4.143, 4.302, 0.079, 0.108, 0.233, 0.077, edge, 0.012)
    marks(dial, "Hour lume", hours, 4.164, 4.282, 0.04, 0.061, 0.238, 0.012, lume, 0.004)
    for h in range(24):
        a = angle(h * 60)
        x, y, z = point(a, 4.495, 0.252)
        major = h % 3 == 0
        lettering(
            dial,
            f"Hour {h:02d}",
            str(h),
            x,
            y,
            z,
            0.327 if major else 0.244,
            lume if major else silver,
            0.012,
            0.002,
            1.06,
        )
    disc(sub, "Recess for the remaining minutes", 1.167, 0.115, 0.05, rubber, register)
    ring(sub, "Register bevel", 1.078, 1.153, 0.158, 0.063, edge, 0.016, register)
    ring(sub, "Register bezel", 1.016, 1.109, 0.168, 0.066, gun, 0.01, register)
    ring(sub, "Register inlay", 1.012, 1.03, 0.17, 0.025, gold, 0.004, register)
    disc(sub, "Countdown enamel", 1.016, 0.129, 0.035, chapter, register)
    ring(sub, "Countdown channel", 0.898, 1.004, 0.141, 0.018, rubber, 0.005, register)
    for i in range(10):
        ring(
            sub,
            f"Register grooves {i:02d}",
            0.78 + 0.011 * i,
            0.785 + 0.011 * i,
            0.14,
            0.011,
            black,
            0.001,
            register,
            256,
        )
    marks(
        sub,
        "Register • minutes",
        [tau * i / 60 for i in range(60) if i % 5],
        1.063,
        1.093,
        0.008,
        0.009,
        0.173,
        0.01,
        silver,
        0.001,
        register,
    )
    marks(
        sub,
        "Register • five minutes",
        [tau * i / 12 for i in range(12)],
        1.04,
        1.099,
        0.018,
        0.02,
        0.174,
        0.011,
        lume,
        0.002,
        register,
    )


def render(name, visible, w=None, h=None):
    for col in parts:
        col.hide_render = col not in visible
    scene.render.resolution_x = w or opt.size
    scene.render.resolution_y = h or opt.size
    scene.render.filepath = str((opt.out / (name + ".png")).resolve())
    bpy.ops.render.render(write_still=True)


# Engine turning: two families of fine intersecting eccentric circles.
def engine_turning():
    alloy = material("Rose engine • cobalt", "243c55", 0.66, 0.35)
    verts, faces = [], []
    for i in range(144):
        a = tau * i / 144
        for j in range(241):
            b = a + tau * j / 240
            for delta in (-0.0022, 0.0022):
                verts.append(
                    ((1.515 + delta) * cos(b) + 1.66 * cos(a), (1.515 + delta) * sin(b) + 1.66 * sin(a), 0.097)
                )
            n = len(verts)
            if j:
                faces.append((n - 4, n - 3, n - 1, n - 2))
    mesh(dial, "Guilloché • 144 petals", verts, faces, alloy)


if not raised:
    engine_turning()


def sphere(col, name, center, radius, mat):
    bpy.ops.mesh.primitive_uv_sphere_add(segments=112, ring_count=64, radius=radius, location=center)
    ob = bpy.context.object
    ob.name = name
    ob.data.materials.append(mat)
    for old in list(ob.users_collection):
        old.objects.unlink(ob)
    col.objects.link(ob)
    for p in ob.data.polygons:
        p.use_smooth = True
    return ob


def planet(lunar):
    mat = material("Lunar basalt" if lunar else "Solar photosphere", "ffffff", 0.08, 0.45)
    nt = mat.node_tree

    def node(t, x, y):
        nd = nt.nodes.new(t)
        nd.location = (x, y)
        return nd

    coords = node("ShaderNodeTexCoord", -1160, 40)
    noise = node("ShaderNodeTexNoise", -950, 80)
    noise.inputs["Scale"].default_value = 4.3 if lunar else 6.5
    noise.inputs["Detail"].default_value = 7.0
    noise.inputs["Roughness"].default_value = 0.67
    noise.inputs["Distortion"].default_value = 0.38
    nt.links.new(coords.outputs["Generated"], noise.inputs["Vector"])
    ramp = node("ShaderNodeValToRGB", -660, 160)
    nt.links.new(noise.outputs["Fac"], ramp.inputs["Fac"])
    rc = ramp.color_ramp
    rc.elements.remove(rc.elements[1])
    vals = (
        [(0.29, "263340"), (0.43, "5f7186"), (0.53, "a6b5c3"), (0.65, "f9faff")]
        if lunar
        else [(0.26, "aa2501"), (0.43, "e95703"), (0.56, "ff9a0b"), (0.70, "fff4a3")]
    )
    for i, (pos, c) in enumerate(vals):
        e = rc.elements.new(pos) if i else rc.elements[0]
        e.position, e.color = pos, rgb(c)
    bs = nt.nodes.get("Principled BSDF")
    nt.links.new(ramp.outputs[0], bs.inputs["Base Color"])
    if not lunar:
        nt.links.new(ramp.outputs[0], bs.inputs["Emission Color"])
        bs.inputs["Emission Strength"].default_value = 1.15
    else:
        vor = node("ShaderNodeTexVoronoi", -950, -295)
        vor.inputs["Scale"].default_value = 8.3
        nt.links.new(coords.outputs["Generated"], vor.inputs["Vector"])
        pits = node("ShaderNodeValToRGB", -660, -295)
        rc = pits.color_ramp
        rc.elements[0].position = 0.055
        rc.elements[1].position = 0.175
        rc.elements.new(0.22).color = (0.51, 0.51, 0.51, 1)
        nt.links.new(vor.outputs["Distance"], pits.inputs["Fac"])
        craters = node("ShaderNodeBump", -410, -280)
        craters.inputs["Strength"].default_value = 0.55
        craters.inputs["Distance"].default_value = 0.026
        nt.links.new(pits.outputs[0], craters.inputs["Height"])
    surface = node("ShaderNodeBump", -205, -105)
    surface.inputs["Strength"].default_value = 0.28
    surface.inputs["Distance"].default_value = 0.028
    nt.links.new(noise.outputs["Fac"], surface.inputs["Height"])
    if lunar:
        nt.links.new(craters.outputs["Normal"], surface.inputs["Normal"])
    nt.links.new(surface.outputs["Normal"], bs.inputs["Normal"])
    if lunar:
        # The day/night terminator follows the studio light in world space.
        geo = node("ShaderNodeNewGeometry", -1170, -590)
        dot = node("ShaderNodeVectorMath", -880, -590)
        dot.operation = "DOT_PRODUCT"
        dot.inputs[1].default_value = (-0.79, 0.58, -0.12)
        local = node("ShaderNodeVectorTransform", -1060, -810)
        local.vector_type = "NORMAL"
        local.convert_from = "WORLD"
        local.convert_to = "OBJECT"
        nt.links.new(geo.outputs["Normal"], local.inputs[0])
        nt.links.new(local.outputs[0], dot.inputs[0])
        phase = node("ShaderNodeValToRGB", -620, -660)
        phase.color_ramp.elements[0].color = (0.026, 0.038, 0.072, 1)
        phase.color_ramp.elements[1].position = 0.24
        nt.links.new(dot.outputs["Value"], phase.inputs["Fac"])
        shade = node("ShaderNodeMixRGB", -260, 260)
        shade.blend_type = "MULTIPLY"
        shade.inputs[0].default_value = 1
        nt.links.new(ramp.outputs[0], shade.inputs[1])
        nt.links.new(phase.outputs[0], shade.inputs[2])
        nt.links.new(shade.outputs[0], bs.inputs["Base Color"])
    return mat


def open_dial():
    # Only the schedule has relief. The rest of the dial floats over the sky.
    mist = material("Frost • minute track", "0a1526", 0.02, 0.78, 0.11)
    moonlight = material("Blue white • hours", "d8ebff", 0, 0.32, 1.1)
    hand = material("Mint • now", "69f9e8", 0.05, 0.29, 1.8)
    ring(dial, "Open schedule track", 3.67, 4.25, -0.02, 0.09, mist, 0.026)
    ring(
        sub,
        "Countdown track",
        0.91,
        0.998,
        0.072,
        0.045,
        material("Reserve • dusk", "32435b", 0, 0.36, 0.28),
        0.012,
        register,
    )
    for k in range(96):
        thick = k % 12 == 0
        a = tau * k / 96
        w = 0.038 if thick else 0.023 if k % 4 == 0 else 0.015
        marks(
            dial,
            f"Quarter hour {k:02d}",
            [a],
            4.42,
            4.64 if thick else 4.575 if k % 4 == 0 else 4.48,
            w,
            w,
            0.03,
            0.058,
            moonlight if thick else silver,
            0.005,
        )
        if thick:
            lettering(dial, f"Hour {k:02d}", str((k // 4 + 12) % 24), *point(a, 4.846, 0.027), 0.357, moonlight)
    axis = attach(hands, "24 h • minute pointer")
    bar = marks(hands, "Needle", [0], 3.23, 4.57, 0.057, 0.057, 0.5, 0.045, hand, 0.016)
    bar.parent = axis
    ob = disc(hands, "Now", 0.115, 0.506, 0.06, hand, (0, 4.57))
    ob.parent = axis
    return axis


def lift_block(name, start, end, mat, span):
    n = max(8, math.ceil((span[1] - span[0]) * 108))
    # A dark inner wall under a translucent-looking convex lip.
    side = mat.copy()
    side.name = "Shadow • " + name
    bs = side.node_tree.nodes.get("Principled BSDF")
    side.node_tree.animation_data_clear()
    bs.inputs["Emission Strength"].default_value = 0.09
    bs.inputs["Base Color"].default_value = tuple(c * 0.16 for c in bs.inputs["Base Color"].default_value)
    body = turn(
        agenda,
        name + " • underside",
        [(3.405, -0.012), (3.669, 0.195), (4.24, 0.195), (4.24, -0.014)],
        side,
        0.015,
        n,
        span=span,
    )
    top = turn(
        agenda,
        name,
        [
            (3.652, 0.207),
            (3.679, 0.239),
            (3.756, 0.254),
            (4.186, 0.254),
            (4.246, 0.23),
            (4.259, 0.194),
            (4.236, 0.18),
            (3.664, 0.18),
        ],
        mat,
        0.022,
        n,
        span=span,
    )
    body.parent = top
    visible(body, f"{start} <= frame < {end}")
    active = f"{start} <= frame < {end}"
    for i in (0, 1):
        driver(top, "scale", f"1.036 if {active} else 1", i)
    driver(top, "scale", f"1.31 if {active} else .15", 2)


if raised:
    carriage = open_dial()
else:
    carriage = attach(hands, "24 h • solar axis")
    pivot = (0, 3.634)
    marks(hands, "Pointer • lower blade", [0], 3.09, 3.61, 0.025, 0.35, 0.317, 0.084, gold, 0.012)
    marks(hands, "Pointer • sight", [0], 3.11, 3.55, 0.009, 0.055, 0.321, 0.013, lume, 0.003)
    marks(hands, "Pointer • upper blade", [0], 3.73, 4.365, 0.385, 0.009, 0.318, 0.105, gold, 0.016)
    marks(hands, "Pointer • central recess", [0], 3.793, 4.25, 0.227, 0.009, 0.326, 0.009, black, 0.005)
    marks(hands, "Pointer • luminous needle", [0], 3.78, 4.32, 0.055, 0.01, 0.34, 0.017, glow, 0.004)
    disc(hands, "Floating bezel", 0.358, 0.345, 0.096, black, pivot)
    ring(hands, "Outer gilding", 0.308, 0.342, 0.379, 0.048, gold, 0.009, pivot)
    ring(hands, "Orbital seat", 0.255, 0.307, 0.405, 0.082, gun, 0.009, pivot)
    ring(hands, "Cradle • satin", 0.233, 0.261, 0.415, 0.03, edge, 0.005, pivot)
    marks(
        hands,
        "Corona",
        [tau * i / 32 for i in range(32)],
        0.272,
        0.299,
        0.011,
        0.014,
        0.411,
        0.018,
        gold,
        0.002,
        pivot,
    )
    sun = sphere(hands, "Day • sun", (*pivot, 0.403), 0.239, planet(False))
    moon = sphere(hands, "Night • moon", (*pivot, 0.403), 0.239, planet(True))
    for ob in hands.objects:
        if ob != carriage:
            ob.parent = carriage


def inlay(name, span, mat):
    n = max(8, math.ceil((span[1] - span[0]) * 98))
    return turn(
        agenda,
        name,
        [
            (3.495, 0.112),
            (3.514, 0.15),
            (3.545, 0.163),
            (3.74, 0.17),
            (4.006, 0.163),
            (4.033, 0.145),
            (4.049, 0.105),
            (4.049, 0.067),
            (3.495, 0.067),
        ],
        mat,
        0.014,
        n,
        span=span,
    )


def driver(ob, prop, expression, index=None):
    fc = ob.driver_add(prop) if index is None else ob.driver_add(prop, index)
    fc.driver.expression = expression


def visible(ob, condition):
    for prop in ["hide_viewport", "hide_render"]:
        driver(ob, prop, "not (" + condition + ")")


def digits(name, values, positions, y, size, mat, depth, bevel):
    for i, (expr, count) in enumerate(values):
        for digit in range(count):
            char = lettering(
                readout,
                name + " " + str(i) + " • " + str(digit),
                str(digit),
                positions[i],
                y,
                0.155,
                size,
                mat,
                depth,
                bevel,
            )
            visible(char, expr + " == " + str(digit))


def title(name, mat, condition):
    cap = name.upper()
    if len(cap) > 22:
        cap = cap[:21].rstrip() + "…"
    letters = []
    for char in cap:
        ob = lettering(readout, "Legend • " + char, char, 0, 0, 0.149, 0.45, mat)
        letters.append(ob)
    bpy.context.view_layer.update()
    widths = [ob.dimensions.x + 0.064 if ob.data.body != " " else 0.165 for ob in letters]
    scale = min(1, 4.83 / sum(widths))
    x = -sum(widths) / 2
    for ob, w in zip(letters, widths):
        a = (x + w / 2) * scale / 2.57
        ob.location = point(a, 2.57, 0.149)
        ob.rotation_euler.z = -a
        ob.scale = (scale,) * 3
        visible(ob, condition)
        x += w


def countdown(label, begin, end, color):
    cond = f"{begin} <= frame < {end}"
    track = bpy.data.curves.new(label + " • reserve", "CURVE")
    track.dimensions = "3D"
    track.bevel_depth = 0.041
    track.bevel_resolution = 5
    track.use_fill_caps = True
    curve = track.splines.new("POLY")
    curve.points.add(300)
    for i, p in enumerate(curve.points):
        p.co = (*point(i * tau / 300, 0.954, 0.165), 1)
    track.materials.append(color)
    ring_ob = attach(readout, label + " • time remaining", track)
    ring_ob.location.xy = register
    visible(ring_ob, cond)
    driver(track, "bevel_factor_end", f"min(1,max(0,({end}-frame)/{end - begin}))")


def draw_time():
    schedule = json.loads((opt.schedule or Path(__file__).with_name("day.json")).read_text())
    blocks = sorted(schedule["blocks"])
    driver(carriage, "rotation_euler", "pi - frame * pi / 720", 2)
    if not raised:
        visible(sun, "360 <= frame < 1080")
        visible(moon, "frame < 360 or frame >= 1080")
        # Keep the moon facing the same light at every hour.
        driver(moon, "rotation_euler", "frame * pi / 720 - pi", 2)
    lettering(readout, "Date", schedule["date"], 0, 1.323, 0.145, 0.309, silver, spacing=1.14)
    lettering(readout, "Colon", ":", 0, 0.315, 0.155, 1.435, white, 0.025, 0.006)
    digits(
        "24-hour time",
        [("floor(frame/600)", 3), ("floor(frame/60)%10", 10), ("floor(frame/10)%6", 6), ("floor(frame)%10", 10)],
        [-1.45, -0.61, 0.61, 1.45],
        0.315,
        1.46,
        white,
        0.025,
        0.006,
    )
    last = 0
    minutes = []
    next_ranges = []
    for start, end, name, hue in blocks:
        if not (last <= start < end <= 1440):
            raise ValueError("Use sequential, non-overlapping blocks inside one day")
        gap = min(2, (end - start) * 0.14)
        mat = material("Enamel • " + name, hue, 0.38, 0.22, 0.22, 0.46)
        bs = mat.node_tree.nodes.get("Principled BSDF")
        for k, rate in enumerate(rgb(hue)[:3]):
            driver(bs.inputs["Base Color"], "default_value", f"{rate} * (0.18 if frame >= {end} else 1)", k)
        driver(
            bs.inputs["Emission Strength"],
            "default_value",
            f"0.01 if frame >= {end} else (0.76 if frame >= {start} else 0.18)",
        )
        span = (angle(start + gap), angle(end - gap))
        if raised:
            lift_block(name, start, end, mat, span)
        else:
            inlay(name, span, mat)
        cap = material("Illuminated name • " + name, hue, 0.15, 0.2, 0.92)
        title(name, cap, f"{start} <= frame < {end}")
        scene.timeline_markers.new(name, frame=start)
        if last < start:
            title("Free time", cap, f"{last} <= frame < {start}")
            countdown("Until " + name, last, start, cap)
            minutes.extend(range(start - last, 0, -1))
            next_ranges.append((last, start))
        countdown(name, start, end, cap)
        minutes.extend(range(end - start, 0, -1))
        last = end
    if last < 1440:
        title("Day done" if blocks else "Free time", lume, f"frame >= {last}")
        scene.timeline_markers.new("Rest", frame=last)

    # Numeric keys are baked. Opening the model never requires enabling Python execution.
    def toggles(ob, values):
        previous = None
        for frame, on in enumerate(values):
            if on != previous:
                for key in ["hide_render", "hide_viewport"]:
                    setattr(ob, key, not on)
                    ob.keyframe_insert(data_path=key, frame=frame)
                previous = on

    texts = [str(t) for t in minutes] + [""] * (1440 - last)
    for places in {len(t) for t in texts if t}:
        for i in range(places):
            for char in sorted({t[i] for t in texts if len(t) == places}):
                size = min(0.71, 2.06 / places)
                ob = lettering(
                    readout,
                    "Minutes • " + char,
                    str(char),
                    (i - (places - 1) / 2) * size * 0.565,
                    -1.69,
                    0.159,
                    size,
                    white,
                )
                toggles(ob, (len(t) == places and t[i] == char for t in texts))
    if blocks:
        for flag, name in [(True, "MIN TO GO"), (False, "MIN LEFT")]:
            ob = lettering(readout, name, name, 0, -2.174, 0.157, 0.192, silver, spacing=1.12)
            toggles(ob, (f < last and any(a <= f < b for a, b in next_ranges) == flag for f in range(1440)))
    for i in range(0 if raised else 2):
        ob = marks(
            readout,
            "Rest • compass",
            [tau * (j * 2 + i) / 8 for j in range(4)],
            0.025,
            0.5 / (i + 1),
            0.111,
            0.001,
            0.183,
            0.022,
            gold,
            0.003,
            register,
        )
        visible(ob, f"frame >= {last}")
    scene.frame_set(opt.minute)


def studio_camera():
    cam = attach(studio, "Three-quarter • product", bpy.data.cameras.new("Studio"))
    cam.location = (2.15, -9, 15) if raised else (3.4, -10.3, 14)
    cam.rotation_euler = (-cam.location).to_track_quat("-Z", "Y").to_euler()
    cam.data.lens = 54 if raised else 55
    return cam


def closeup_camera():
    cam = attach(studio, "Macro • solar carriage", bpy.data.cameras.new("Macro"))
    target = Vector((-1.45, 2.86, 0.14))
    cam.location = (0.86, -4.6, 7.2)
    cam.rotation_euler = (target - cam.location).to_track_quat("-Z", "Y").to_euler()
    cam.data.lens = 62
    cam.data.dof.use_dof = True
    cam.data.dof.focus_distance = (target - cam.location).length - 0.23
    cam.data.dof.aperture_fstop = 0.24
    cam.data.dof.aperture_blades = 9
    return cam


if raised and {"pointer", "face", "lens"}.intersection(opt.passes):
    raise ValueError("Texture passes require --style titanium")
if "face" in opt.passes:
    render("face", [case, dial, sub])
if "pointer" in opt.passes:
    camera.data.ortho_scale = 1.5
    camera.location.y = 3.75
    lights = [(ob, ob.matrix_world.copy()) for ob in studio.objects if ob.type == "LIGHT"]
    from mathutils import Matrix

    for hour in range(24):
        a = angle(hour * 60 + 30)
        for ob, original in lights:
            ob.matrix_world = Matrix.Rotation(a, 4, "Z") @ original
        moon.rotation_euler.z = a
        sun.hide_render = not 6 <= hour < 18
        moon.hide_render = not sun.hide_render
        render(f"marker-{hour:02d}", [hands], opt.size // 6, opt.size // 6)
    for ob, original in lights:
        ob.matrix_world = original
    camera.location.y = 0
    camera.data.ortho_scale = 10

if "lens" in opt.passes:
    turn(
        agenda,
        "Neutral • enamel",
        [
            (3.495, 0.112),
            (3.514, 0.15),
            (3.545, 0.163),
            (3.74, 0.17),
            (4.006, 0.163),
            (4.033, 0.145),
            (4.049, 0.105),
            (3.495, 0.067),
        ],
        material("Clear", "888888", 0.54, 0.235, 0.08, 0.55),
        0.012,
    )
    render("lens", [agenda])
    for ob in list(agenda.objects):
        bpy.data.objects.remove(ob, do_unlink=True)
if {"beauty", "hero", "blend", "hours", "macro"}.intersection(opt.passes):
    draw_time()
    product = studio_camera()
    macro = closeup_camera()
    base = collection("08  /  Slate • optional plinth")
    disc(
        base,
        "Slate",
        50,
        -0.742,
        0.1,
        material(
            "Slate • charcoal",
            "071125" if raised else "101b28",
            0.09 if raised else 0.37,
            0.92 if raised else 0.59,
            grain=(32, 0.32, 0.012),
        ),
    )
    base.hide_viewport = True
    base.hide_render = True
    if "hero" in opt.passes:
        render("hero", parts)
    if "beauty" in opt.passes:
        scene.camera = product
        base.hide_render = False
        render("beauty", parts)
        base.hide_render = True
        scene.camera = camera
    if "macro" in opt.passes:
        scene.camera = macro
        base.hide_render = False
        render("macro", parts, opt.size, int(opt.size * 0.625))
        base.hide_render = True
        scene.camera = camera
    if "hours" in opt.passes:
        for h in range(24):
            scene.frame_set(h * 60 + 23)
            render(f"hour-{h:02d}", parts)
        scene.frame_set(opt.minute)
    if "blend" in opt.passes:
        for col in parts:
            col.hide_render = False
        for screen in bpy.data.screens:
            for area in screen.areas:
                if area.type == "VIEW_3D":
                    view = area.spaces.active
                    view.region_3d.view_perspective = "CAMERA"
                    view.overlay.show_overlays = False
                    view.shading.color_type = "MATERIAL"
                    view.shading.light = "STUDIO"
                    view.shading.show_cavity = True
                    view.shading.cavity_type = "WORLD"
        bpy.ops.file.pack_all()
        scene.render.resolution_x = scene.render.resolution_y = opt.size
        scene.render.filepath = "//renders/clock-"
        scene.cycles.device = "CPU"
        bpy.ops.wm.save_as_mainfile(
            filepath=str((opt.out / ("Lift-24-" + opt.style + ".blend")).resolve()), compress=True
        )
