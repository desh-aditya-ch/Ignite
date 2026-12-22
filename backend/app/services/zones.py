"""Zone grid over the AOI: each zone is a block of the shared 20 m analysis grid."""
from __future__ import annotations

import math

from pyproj import Transformer

from .imagery import Grid

PLACE_RANK = {"suburb": 0, "town": 0, "neighbourhood": 1, "quarter": 1, "village": 2, "hamlet": 3}


def build_grid_zones(grid: Grid, cols: int, rows: int, places: list[dict]) -> list[dict]:
    to_wgs = Transformer.from_crs(grid.crs, "EPSG:4326", always_xy=True)
    to_utm = Transformer.from_crs("EPSG:4326", grid.crs, always_xy=True)
    inv = ~grid.transform
    place_px = []
    for p in places:
        if not p.get("name"):
            continue
        x, y = to_utm.transform(p["lon"], p["lat"])
        c, r = inv * (x, y)
        place_px.append((r, c, p))

    zones = []
    col_edges = [round(i * grid.width / cols) for i in range(cols + 1)]
    row_edges = [round(i * grid.height / rows) for i in range(rows + 1)]
    n = 0
    for ri in range(rows):
        for ci in range(cols):
            n += 1
            r0, r1, c0, c1 = row_edges[ri], row_edges[ri + 1], col_edges[ci], col_edges[ci + 1]
            corners = []
            for (cc, rr) in [(c0, r0), (c1, r0), (c1, r1), (c0, r1), (c0, r0)]:
                x, y = grid.transform * (cc, rr)
                corners.append(list(to_wgs.transform(x, y)))
            cr, ccen = (r0 + r1) / 2, (c0 + c1) / 2
            inside = [(PLACE_RANK.get(p["place"], 9), math.hypot(r - cr, c - ccen), p)
                      for r, c, p in place_px if r0 <= r < r1 and c0 <= c < c1]
            inside.sort(key=lambda t: (t[0], t[1]))
            names = [t[2]["name"] for t in sorted(inside, key=lambda t: t[1])]
            label = inside[0][2]["name"] if inside else None
            zones.append({
                "zone_id": f"Z{n:02d}", "label": label or f"Grid cell {n}",
                "localities": names,
                "window": {"row0": r0, "row1": r1, "col0": c0, "col1": c1},
                "area_m2": float((r1 - r0) * (c1 - c0) * grid.transform.a * -grid.transform.e),
                "geometry": {"type": "Polygon", "coordinates": [corners]},
            })
    return zones


def zone_for_point(zones: list[dict], grid: Grid, lon: float, lat: float) -> str | None:
    x, y = Transformer.from_crs("EPSG:4326", grid.crs, always_xy=True).transform(lon, lat)
    c, r = ~grid.transform * (x, y)
    for z in zones:
        w = z["window"]
        if w["row0"] <= r < w["row1"] and w["col0"] <= c < w["col1"]:
            return z["zone_id"]
    return None
