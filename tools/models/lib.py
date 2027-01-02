"""Helpers for the model scripts: collects simple solids into one mesh, bakes its look into two textures.

Axes while modelling: x is forward (east for buildings), y is left (north), z is up.
Every vertex carries `ex` = (part, kind, value). Parts: 0 body, 1 turret, 2 load.
Kinds: 1 track (value = position along the belt), 2 and 3 left and right leg (value = height of the hip).
"""
import math, struct, time
import bpy, bmesh
from mathutils import Matrix, Vector

pi = math.pi
rad = math.radians


class Model:
    def __init__(self):
        self.v, self.f, self.m, self.s, self.ex, self.mats = [], [], [], [], [], []
        self.part, self.kind, self.M, self.stack = 0, (0, 0), Matrix(), []

    def push(self, loc=(0, 0, 0), rot=(0, 0, 0), scale=(1, 1, 1)):
        self.stack.append(self.M)
        r = Matrix.Rotation(rot[2], 4, 'Z') @ Matrix.Rotation(rot[1], 4, 'Y') @ Matrix.Rotation(rot[0], 4, 'X')
        self.M = self.M @ Matrix.Translation(loc) @ r @ Matrix.Diagonal((*scale, 1))

    def pop(self):
        self.M = self.stack.pop()

    def add(self, v, f, mat, smooth=None, kinds=None):
        o = len(self.v)
        self.v += [tuple(self.M @ Vector(p)) for p in v]
        self.ex += [(self.part, *(kinds[i] if kinds else self.kind)) for i in range(len(v))]
        if mat not in self.mats: self.mats.append(mat)
        k = self.mats.index(mat)
        for i, q in enumerate(f):
            self.f.append([o + j for j in q]); self.m.append(k); self.s.append(bool(smooth and smooth[i]))

    def box(self, x, y, z, a, b, c, mat, rot=(0, 0, 0), top=1):
        """Centre, size, and how much smaller the top is."""
        self.push((x, y, z), rot)
        a, b, c = a / 2, b / 2, c / 2
        v = [(i * a * (top if k > 0 else 1), j * b * (top if k > 0 else 1), k * c) for i in (-1, 1) for j in (-1, 1) for k in (-1, 1)]
        self.add(v, [(0, 1, 3, 2), (4, 5, 7, 6), (0, 1, 5, 4), (2, 3, 7, 6), (0, 2, 6, 4), (1, 3, 7, 5)], mat)
        self.pop()

    def block(self, x0, y0, x1, y1, z0, z1, mat, top=1):
        self.box((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2, x1 - x0, y1 - y0, z1 - z0, mat, top=top)

    def prism(self, pts, y0, y1, mat):
        """A profile in x, z, pulled from y0 to y1."""
        n = len(pts)
        v = [(x, y0, z) for x, z in pts] + [(x, y1, z) for x, z in pts]
        self.add(v, [tuple(range(n)), tuple(range(n, 2 * n))] + [(i, (i + 1) % n, (i + 1) % n + n, i + n) for i in range(n)], mat)

    def loft(self, secs, mat):
        """Outlines in x, y at rising heights."""
        n = len(secs[0][0])
        v = [(x, y, z) for p, z in secs for x, y in p]
        f = [tuple(range(n)), tuple(range(n * (len(secs) - 1), n * len(secs)))]
        for s in range(len(secs) - 1): f += [(s * n + i, s * n + (i + 1) % n, (s + 1) * n + (i + 1) % n, (s + 1) * n + i) for i in range(n)]
        self.add(v, f, mat)

    def lathe(self, x, y, z, prof, mat, ax='z', n=14, rot=None, caps=True):
        """A profile of (position, radius) turned around an axis. Painted bands have no caps."""
        self.push((x, y, z), rot or {'z': (0, 0, 0), 'x': (0, pi / 2, 0), 'y': (-pi / 2, 0, 0)}[ax])
        v = [(r * math.cos(2 * pi * i / n), r * math.sin(2 * pi * i / n), p) for p, r in prof for i in range(n)]
        f = [(s * n + i, s * n + (i + 1) % n, (s + 1) * n + (i + 1) % n, (s + 1) * n + i) for s in range(len(prof) - 1) for i in range(n)]
        ends = [tuple(range(n)), tuple(range(len(v) - n, len(v)))] if caps else []
        self.add(v, f + ends, mat, [True] * len(f) + [False] * len(ends))
        self.pop()

    def cyl(self, x, y, z, r, d, mat, ax='z', n=14):
        self.lathe(x, y, z, [(-d / 2, r), (d / 2, r)], mat, ax, n)

    def rod(self, p, q, r, mat, n=5):
        p, q = Vector(p), Vector(q)
        e = (q - p).to_track_quat('Z', 'Y').to_euler()
        self.lathe(*p, [(0, r), ((q - p).length, r)], mat, n=n, rot=(e.x, e.y, e.z))

    def rods(self, pts, r, mat, n=5):
        for p, q in zip(pts, pts[1:]): self.rod(p, q, r, mat, n)

    def tracks(self, wheels, R, idler, sprocket, y, width, mat, th=.07):
        """The belt around the wheels on both sides, as a closed band."""
        circ = [(x, R + th, R) for x in wheels] + [idler, sprocket]
        pts = sorted({(round(x + (r + th / 2) * math.cos(a * pi / 12), 4), round(z + (r + th / 2) * math.sin(a * pi / 12), 4)) for x, z, r in circ for a in range(24)})

        def half(ps):
            h = []
            for q in ps:
                while len(h) > 1 and (h[-1][0] - h[-2][0]) * (q[1] - h[-2][1]) - (h[-1][1] - h[-2][1]) * (q[0] - h[-2][0]) <= 1e-4: h.pop()
                h.append(q)
            return h[:-1]
        belt = half(pts) + half(pts[::-1])
        n = len(belt)
        for s in (-1, 1):
            d, at = 0, []
            for i in range(n + 1):
                at.append(d); d += math.dist(belt[i % n], belt[(i + 1) % n])
            links = round(at[n] / .13) / at[n]
            cx = sum(p[0] for p in belt) / n; cz = sum(p[1] for p in belt) / n
            v, k, f = [], [], []
            for i in range(n + 1):
                px, pz = belt[i % n]; l = math.hypot(px - cx, pz - cz)
                ix, iz = px - (px - cx) / l * th, pz - (pz - cz) / l * th
                for yy, (qx, qz) in ((-1, (px, pz)), (1, (px, pz)), (1, (ix, iz)), (-1, (ix, iz))):
                    v.append((qx, s * y + yy * width / 2, qz)); k.append((1, at[i] * links))
                if i: f += [((i - 1) * 4 + j, (i - 1) * 4 + (j + 1) % 4, i * 4 + (j + 1) % 4, i * 4 + j) for j in range(4)]
            self.add(v, f, mat, kinds=k)


class Look:
    """Materials. Each one can show its colour, its team mask, its glow or its surface normal for the bake."""

    def __init__(self, size):
        self.k, self.all = size, {}

    def get(self, name, col, team=0, wear=1, dust=1, glow=0, pattern=None, edge=(.42, .43, .43), vary=.2):
        m = bpy.data.materials.new(name); m.use_nodes = True
        t = m.node_tree; t.nodes.clear(); L = t.links; k = self.k

        def nd(kind, **kw):
            n = t.nodes.new('ShaderNode' + kind)
            for a, v in kw.items(): setattr(n, a, v)
            return n

        def put(s, v):
            if isinstance(v, (int, float)): s.default_value = v
            elif isinstance(v, tuple): s.default_value = (*v, 1)
            else: L.new(v, s)

        def calc(op, a, b):
            n = nd('Math', operation=op, use_clamp=op != 'SINE'); put(n.inputs[0], a); put(n.inputs[1], b); return n.outputs[0]

        def ramp(f, lo, hi):
            n = nd('MapRange', clamp=True); put(n.inputs[0], f); n.inputs[1].default_value = lo; n.inputs[2].default_value = hi; return n.outputs[0]

        def mix(f, a, b):
            n = nd('Mix', data_type='RGBA'); put(n.inputs[0], f); put(n.inputs[6], a); put(n.inputs[7], b); return n.outputs[2]
        tc, geo = nd('TexCoord'), nd('NewGeometry')

        def noise(scale, detail):
            n = nd('TexNoise'); n.inputs['Scale'].default_value = scale * k; n.inputs['Detail'].default_value = detail
            L.new(tc.outputs['Object'], n.inputs['Vector']); return n.outputs['Fac']
        fine = noise(14, 8)
        c = mix(ramp(noise(1.7, 5), .3, .7), tuple(v * (1 - vary) for v in col), tuple(min(1, v * (1 + vary)) for v in col))
        mask = float(team); height = noise(50, 3); hs = .1
        sep = nd('SeparateXYZ'); L.new(tc.outputs['Object'], sep.inputs[0])
        if pattern == 'hazard':
            s = calc('GREATER_THAN', calc('FRACT', nd_add(nd, L, sep.outputs['X'], sep.outputs['Z'], 7), 0), .5)
            c = mix(s, c, (.02, .02, .018))
        if pattern == 'sheet':
            w = nd('Math', operation='SINE'); L.new(nd_add(nd, L, sep.outputs['X'], sep.outputs['Y'], 75), w.inputs[0]); height = calc('ADD', calc('MULTIPLY', w.outputs[0], .5), .5); hs = .8
        if pattern == 'slab':
            br = nd('TexBrick'); br.inputs['Scale'].default_value = 1; br.offset = 0; br.inputs['Mortar Size'].default_value = .012; br.inputs['Brick Width'].default_value = .5; br.inputs['Row Height'].default_value = .5
            br.inputs['Color1'].default_value = br.inputs['Color2'].default_value = (1, 1, 1, 1); br.inputs['Mortar'].default_value = (.35, .35, .35, 1); L.new(tc.outputs['Object'], br.inputs['Vector'])
            n = nd('Mix', data_type='RGBA', blend_type='MULTIPLY'); n.inputs[0].default_value = 1; put(n.inputs[6], c); put(n.inputs[7], br.outputs['Color']); c = n.outputs[2]
            c = mix(calc('MULTIPLY', ramp(noise(2.2, 7), .5, .72), .55), c, (.09, .08, .065))
        bv = nd('Bevel', samples=6); bv.inputs[0].default_value = .035 / k
        if wear:
            d = nd('VectorMath', operation='DOT_PRODUCT'); L.new(bv.outputs[0], d.inputs[0]); L.new(geo.outputs['True Normal'], d.inputs[1])
            e = ramp(calc('SUBTRACT', 1.0, d.outputs['Value']), .015, .12)
            c = mix(calc('MULTIPLY', e, .5), c, tuple(min(1, v * 1.8 + .04) for v in col))
            chip = calc('MULTIPLY', calc('MULTIPLY', e, ramp(fine, .5, .57)), float(wear))
            c = mix(chip, c, edge)
            if team: mask = calc('MULTIPLY', calc('SUBTRACT', 1.0, chip), mask)
        if dust:
            ao = nd('AmbientOcclusion', samples=6); ao.inputs['Distance'].default_value = .2 / k
            cav = calc('MULTIPLY', ramp(calc('SUBTRACT', 1.0, ao.outputs['AO']), .25, .9), .6)
            c = mix(cav, c, (.02, .017, .013))
            low = ramp(sep.outputs['Z'], 1.0 / k, .1 / k)
            du = calc('MULTIPLY', calc('MULTIPLY', calc('ADD', calc('MULTIPLY', low, .8), .08), ramp(noise(5, 7), .36, .66)), float(dust))
            c = mix(du, c, (.23, .17, .105))
            if team: mask = calc('MULTIPLY', calc('SUBTRACT', 1.0, du), mask)
        bp = nd('Bump'); bp.inputs['Strength'].default_value = hs; bp.inputs['Distance'].default_value = .03 / k
        L.new(height, bp.inputs['Height']); L.new(bv.outputs[0], bp.inputs['Normal'])
        em, out, df = nd('Emission'), nd('OutputMaterial'), nd('BsdfDiffuse')
        L.new(bp.outputs[0], df.inputs['Normal'])
        img = nd('TexImage'); t.nodes.active = img

        def show(what, image):
            img.image = image
            if what == 'normal': L.new(df.outputs[0], out.inputs[0]); return
            for l in list(em.inputs[0].links): L.remove(l)
            if what == 'col': put(em.inputs[0], c)
            else:
                x = mask if what == 'mask' else float(glow)
                if isinstance(x, float): em.inputs[0].default_value = (x, x, x, 1)
                else: L.new(x, em.inputs[0])
            L.new(em.outputs[0], out.inputs[0])
        self.all[name] = (m, show)
        return name


def nd_add(nd, L, a, b, f):
    s = nd('Math', operation='ADD'); L.new(a, s.inputs[0]); L.new(b, s.inputs[1])
    m = nd('Math', operation='MULTIPLY'); L.new(s.outputs[0], m.inputs[0]); m.inputs[1].default_value = f
    return m.outputs[0]


def palette(size):
    """The paints that vehicles and buildings share. Team paint is grey here and coloured in the game."""
    K = Look(size); g = K.get
    g('team', (.5, .5, .5), team=1, vary=.12); g('hull', (.17, .18, .175), team=.22); g('dark', (.04, .042, .043))
    g('steel', (.2, .2, .195), dust=.5); g('track', (.085, .076, .066), dust=.5); g('rubber', (.022, .022, .022), wear=0, dust=.8)
    g('canvas', (.2, .17, .1), wear=0); g('glass', (.03, .09, .13), wear=0, dust=0, glow=.15); g('lamp', (1, .82, .5), wear=0, dust=0, glow=1)
    g('white', (.68, .68, .64)); g('concrete', (.36, .34, .295), wear=.3, edge=(.5, .48, .43)); g('slab', (.31, .295, .26), wear=.3, edge=(.45, .43, .39), pattern='slab')
    g('sheet', (.33, .34, .325), pattern='sheet', wear=.4); g('roof', (.155, .16, .155)); g('yellow', (.62, .36, .045)); g('hazard', (.66, .42, .05), pattern='hazard')
    g('window', (1, .74, .36), wear=0, dust=0, glow=1); g('cyan', (.35, .85, 1), wear=0, dust=0, glow=1); g('green', (.3, 1, .5), wear=0, dust=0, glow=1)
    g('crystal', (1, .46, .05), wear=0, dust=0, glow=.45); g('skin', (.5, .29, .18), wear=0, dust=0); g('cloth', (.13, .135, .085), wear=0, team=.2); g('bags', (.34, .27, .15), wear=0)
    g('hot', (1, .4, .08), wear=0, dust=0, glow=1)
    return K


def finish(md, look, name, out, scale, pivots, tex, spp):
    """One mesh, one set of texture coordinates, baked textures and the numbers for the game."""
    t0 = time.time()
    me = bpy.data.meshes.new(name); me.from_pydata(md.v, [], md.f)
    me.polygons.foreach_set('material_index', md.m); me.polygons.foreach_set('use_smooth', md.s)
    for m in md.mats: me.materials.append(look.all[m][0])
    a = me.attributes.new('ex', 'FLOAT_VECTOR', 'POINT'); a.data.foreach_set('vector', [c for e in md.ex for c in e])
    me.set_sharp_from_angle(angle=rad(50))
    bm = bmesh.new(); bm.from_mesh(me); bmesh.ops.recalc_face_normals(bm, faces=bm.faces); bm.normal_update()
    bmesh.ops.delete(bm, geom=[f for f in bm.faces if f.normal.z < -.9], context='FACES')  # never seen from above
    bm.to_mesh(me); bm.free()
    ob = bpy.data.objects.new(name, me); sc = bpy.context.scene; sc.collection.objects.link(ob)
    bpy.context.view_layer.objects.active = ob; ob.select_set(True)
    bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.uv.smart_project(angle_limit=rad(66), island_margin=.0015, scale_to_bounds=False)
    bpy.ops.object.mode_set(mode='OBJECT')

    sc.render.engine = 'CYCLES'; sc.cycles.samples = spp; sc.cycles.use_denoising = False; sc.render.bake.margin = 4
    sc.world = bpy.data.worlds.new('w'); sc.world.light_settings.distance = 1.6 / look.k
    import numpy as np
    got = {}
    for what in ('col', 'mask', 'glow', 'ao', 'normal'):
        size = tex // 2 if what in ('normal', 'glow') else tex
        im = bpy.data.images.new(what, size, size, float_buffer=True); im.colorspace_settings.name = 'Non-Color'
        for m in md.mats: look.all[m][1]('normal' if what in ('ao', 'normal') else what, im)
        bpy.ops.object.bake(type={'ao': 'AO', 'normal': 'NORMAL'}.get(what, 'EMIT'))
        p = np.empty(size * size * 4, np.float32); im.pixels.foreach_get(p); got[what] = p.reshape(size, size, 4)
    lin = np.clip(got['col'][..., :3] * (.35 + .65 * got['ao'][..., :1]), 0, 1)
    srgb = np.where(lin <= .0031308, lin * 12.92, 1.055 * lin ** (1 / 2.4) - .055)

    def save(rgb, alpha, file):  # alpha never falls to zero, or the encoder would drop the colour there
        h = rgb.shape[0]
        im = bpy.data.images.new(file, h, h, alpha=True); im.colorspace_settings.name = 'Non-Color'; im.alpha_mode = 'CHANNEL_PACKED'
        im.pixels.foreach_set(np.concatenate([rgb, .3 + .7 * np.clip(alpha, 0, 1)], 2).astype(np.float32).ravel())
        im.filepath_raw = f'{out}/{file}.png'; im.file_format = 'PNG'; im.save()
    save(srgb, got['mask'][..., :1], name + '_c'); save(got['normal'][..., :3], got['glow'][..., :1], name + '_n')

    # Geometry: split by part, axes turned to x east, y up, z south.
    me.calc_loop_triangles(); uv = me.uv_layers.active.data; ex = me.attributes['ex'].data; nr = me.corner_normals
    parts = {}
    for t in me.loop_triangles:
        for l in t.loops:
            vi = me.loops[l].vertex_index; e = ex[vi].vector; part = round(e[0]); pv = pivots.get(part, (0, 0, 0))
            p = (me.vertices[vi].co - Vector(pv)) * scale; n = nr[l].vector; u = uv[l].uv
            kind = round(e[1]); val = e[2] * (scale if kind > 1 else 1)
            key = struct.pack('<3f4b2H2f', p.x, p.z, -p.y, *(round(max(-1, min(1, c)) * 127) for c in (n.x, n.z, -n.y)), 0, *(round(max(0, min(1, c)) * 65535) for c in (u.x, 1 - u.y)), kind, val)
            d = parts.setdefault(part, ({}, [])); d[1].append(d[0].setdefault(key, len(d[0])))
    with open(f'{out}/{name}.mesh', 'wb') as f:
        f.write(struct.pack('<I', len(parts)))
        for k, (vs, ix) in sorted(parts.items()):
            pv = pivots.get(k, (0, 0, 0))
            f.write(struct.pack('<3I3f', k, len(vs), len(ix), pv[0] * scale, pv[2] * scale, -pv[1] * scale)); f.write(b''.join(vs)); f.write(struct.pack(f'<{len(ix)}I', *ix))
    print('BAKED', name, 'triangles', sum(len(i) for _, i in parts.values()) // 3, f'{time.time() - t0:.0f}s', flush=True)
