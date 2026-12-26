# Builds a snowman in Blender 2.49. Blender runs this file when the demo starts.
import Blender
from Blender import Camera, Lamp, Material, Mesh, Scene, Window, World
from math import sin, cos, pi, radians
import random

scene = Scene.GetCurrent()
for ob in list(scene.objects): scene.objects.unlink(ob)

def material(name, r, g, b, spec=0.1):
    m = Material.New(name); m.rgbCol = [r, g, b]; m.spec = spec; m.ref = 0.9
    return m

def add(mesh, mat, loc, size=(1, 1, 1), rot=(0, 0, 0), smooth=True):
    mesh.materials = [mat]
    for f in mesh.faces: f.smooth = smooth
    ob = scene.objects.new(mesh)
    ob.setLocation(*loc); ob.setSize(*size); ob.setEuler([radians(a) for a in rot])
    return ob

snow, coal, carrot = material('snow', .93, .95, 1), material('coal', .04, .04, .05, .6), material('carrot', 1, .42, .08)
felt, red, wood, tree = material('felt', .08, .08, .11), material('red', .8, .07, .1), material('wood', .3, .17, .08), material('tree', .08, .3, .16)
ball = lambda: Mesh.Primitives.UVsphere(32, 20, 2)

# The ground, a little uneven
ground = Mesh.Primitives.Grid(40, 40, 40)
for v in ground.verts: v.co.z = .25 * sin(v.co.x * .7) * cos(v.co.y * .5)
add(ground, snow, (0, 0, -.3))

# Three snowballs
for z, r in ((.8, 1.15), (2.35, .82), (3.5, .56)): add(ball(), snow, (0, 0, z), (r, r, r))
# Eyes, mouth and buttons
for x in (-.2, .2): add(ball(), coal, (x, -.5, 3.65), (.07, .07, .07))
for i in range(5): add(ball(), coal, ((i - 2) * .1, -.52, 3.25 + .03 * (i - 2) ** 2), (.035, .035, .035))
for z in (2.0, 2.35, 2.7): add(ball(), coal, (0, -.8 + abs(z - 2.35) * .12, z), (.07, .07, .07))
add(Mesh.Primitives.Cone(24, .22, 1), carrot, (0, -.95, 3.5), rot=(-90, 0, 0))
# Hat and scarf
add(Mesh.Primitives.Cylinder(32, 1.5, .07), felt, (0, 0, 3.95), smooth=False)
add(Mesh.Primitives.Cylinder(32, .95, .75), felt, (0, 0, 4.3), smooth=False)
add(Mesh.Primitives.Cylinder(32, .97, .14), red, (0, 0, 4.06), smooth=False)
add(ball(), red, (0, 0, 3.03), (.66, .66, .2))
add(ball(), red, (.35, -.62, 2.72), (.13, .08, .36), (0, 12, 0))
# Arms
for s in (-1, 1): add(Mesh.Primitives.Cylinder(8, .09, 1.5), wood, (s * 1.35, 0, 2.75), rot=(0, s * 60, 0))
# Trees
random.seed(24)
for x, y, h in ((-5, 5, 1.3), (-2.8, 8, 1.1), (3.6, 6, 1.4), (6.2, 8.5, 1.2), (.6, 11, 1), (-8, 10, 1.5), (9.5, 12, 1.4)):
    for i in range(3): add(Mesh.Primitives.Cone(20, (2.6 - .7 * i) * h, 2 * h), tree, (x, y, (1.1 + 1.1 * i) * h), rot=(180, 0, 0), smooth=False)
# Falling snow
flake = material('flake', 1, 1, 1); flake.emit = .7
for i in range(70): add(Mesh.Primitives.Icosphere(1, .09), flake, (random.uniform(-7, 7), random.uniform(-3, 9), random.uniform(0, 8)))

# Light, sky and camera
def light(kind, loc, energy, col, rot=(0, 0, 0), dist=30):
    l = Lamp.New(kind); l.energy = energy; l.col = col; l.dist = dist
    if kind == 'Spot': l.mode |= Lamp.Modes['Shadows']; l.spotSize = 70; l.softness = 6; l.samples = 6
    ob = scene.objects.new(l); ob.setLocation(*loc); ob.setEuler([radians(a) for a in rot])
light('Spot', (-6, -9, 11), 1.5, (1, .88, .72), (45, 0, -34), 25)
light('Hemi', (0, 0, 10), .35, (.55, .65, 1))
world = World.New('evening'); world.setHor([.16, .2, .42]); world.setZen([.03, .04, .13]); world.setSkytype(1); scene.world = world
cam = Camera.New('persp'); cam.lens = 38
ob = scene.objects.new(cam); ob.setLocation(3, -11, 2.6); ob.setEuler([radians(90), 0, radians(15)]); scene.objects.camera = ob

Scene.Render.SetRenderWinPos(['C'])
r = scene.getRenderingContext(); r.sizeX = 640; r.sizeY = 480; r.oversampling = True; r.OSALevel = 5
scene.update(1)
try: Window.CameraView()
except RuntimeError: pass # Blender is still starting; Numpad 0 does the same later.
