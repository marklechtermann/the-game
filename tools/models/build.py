"""Builds models for the game.  blender -b -P build.py -- OUT [name ...] [tex=0.25] [spp=4]"""
import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
sys.dont_write_bytecode = True
import bpy
import lib, models

args = sys.argv[sys.argv.index('--') + 1:]
opt = dict(a.split('=') for a in args[1:] if '=' in a)
for name in [a for a in args[1:] if '=' not in a] or models.LIST:
    fn, scale, size, pivots, tex = models.LIST[name]
    bpy.ops.wm.read_factory_settings(use_empty=True)
    look = lib.palette(size); m = lib.Model(); fn(m)
    lib.finish(m, look, name, args[0], scale, pivots, int(tex * float(opt.get('tex', 1))), int(opt.get('spp', 16)))
