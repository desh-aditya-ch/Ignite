"""Run real SAR flood change on an AOI and sanity-check it against a known permanent water body."""
import os
import sys

import numpy as np
from pyproj import Transformer

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
from app.services import imagery, sar  # noqa: E402

bbox = [float(x) for x in sys.argv[1].split(",")]
pre_id, post_id = sys.argv[2], sys.argv[3]
grid = imagery.make_grid(bbox)
scenes = {s["id"]: s for s in sar.search_scenes(bbox, "2024-08-01T00:00:00Z/2024-10-15T23:59:59Z")}
res = sar.flood_change(scenes[pre_id], scenes[post_id], grid)
st = res["stats"]
print({k: (round(v, 3) if isinstance(v, float) else v) for k, v in st.items()})
cls = res["classes"]
for c, name in [(0, "unknown"), (1, "dry"), (2, "NEW water"), (3, "persistent water")]:
    print(f"  {name:17} {(cls == c).sum():7d} px  {(cls == c).mean()*100:6.2f}%")

# Sanity probes at named points (lon, lat): river should be persistent water.
t = Transformer.from_crs("EPSG:4326", grid.crs, always_xy=True)
inv = ~grid.transform
for name, lon, lat in [(a, float(b), float(c)) for a, b, c in (p.split(":") for p in sys.argv[4:])]:
    x, y = t.transform(lon, lat)
    col, row = [int(v) for v in inv * (x, y)]
    if 0 <= row < grid.height and 0 <= col < grid.width:
        r0, r1, c0, c1 = max(row-2, 0), row+3, max(col-2, 0), col+3
        win = cls[r0:r1, c0:c1]
        print(f"  probe {name:14} pre={np.nanmean(res['db_pre'][r0:r1, c0:c1]):6.1f}dB "
              f"post={np.nanmean(res['db_post'][r0:r1, c0:c1]):6.1f}dB classes={np.bincount(win.ravel(), minlength=4).tolist()}")
    else:
        print(f"  probe {name} outside grid")
