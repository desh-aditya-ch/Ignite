"""For every scene over an AOI, read the real SCL window and print AOI-level valid coverage."""
import os
import sys
import time

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
from app.services import imagery  # noqa: E402

bbox = [float(x) for x in sys.argv[1].split(",")]
grid = imagery.make_grid(bbox)
print("grid", grid.crs.to_string(), grid.width, "x", grid.height, "px @20m")
scenes = imagery.search_scenes(bbox, sys.argv[2])
for s in scenes:
    t = time.time()
    try:
        v = imagery.scene_valid_fraction(s, grid)
        print(f"{s['datetime'][:10]} tile_cloud={s['tile_cloud_pct']:6.2f} AOI_valid={v*100:6.2f}%  ({time.time()-t:.1f}s) {s['id']}")
    except Exception as e:
        print(f"{s['datetime'][:10]} ERROR {type(e).__name__}: {e}")
