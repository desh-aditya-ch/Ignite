"""Population and infrastructure exposure on the shared 20 m grid.

Population (WorldPop 2024, 1 km constrained, R2025A): each WorldPop cell's count is spread
uniformly over the 20 m pixels whose centres fall in it (count x pixel_area / cell_area). Exposed
population = sum over pixels classified as new water. This is the blueprint's "cell count x
overlapping fraction" estimate; it is an exposure estimate, not a headcount.
"""
from __future__ import annotations

import math

import numpy as np
import rasterio
from pyproj import Transformer
from rasterio.windows import from_bounds

from .. import config
from .imagery import CLASS_NEW_WATER, CLASS_UNKNOWN, GRID_RES, Grid

EARTH_R = 6371008.8


def population_grid(grid: Grid, path: str = config.WORLDPOP_2024_1KM) -> tuple[np.ndarray, dict]:
    to_wgs = Transformer.from_crs(grid.crs, "EPSG:4326", always_xy=True)
    cols = np.arange(grid.width) + 0.5
    rows = np.arange(grid.height) + 0.5
    cc, rr = np.meshgrid(cols, rows)
    xs = grid.transform.c + cc * grid.transform.a
    ys = grid.transform.f + rr * grid.transform.e
    lon, lat = to_wgs.transform(xs, ys)
    with rasterio.open(path) as src:
        pad = 0.02
        minlon, minlat, maxlon, maxlat = grid.bbox_wgs84
        win = from_bounds(minlon - pad, minlat - pad, maxlon + pad, maxlat + pad, src.transform).round_offsets().round_lengths()
        arr = src.read(1, window=win, boundless=True, fill_value=src.nodata if src.nodata is not None else 0).astype("float64")
        wt = src.window_transform(win)
        nodata = src.nodata
    inv = ~wt
    pc, pr = inv * (lon, lat)
    pr, pc = np.floor(pr).astype(int), np.floor(pc).astype(int)
    inside = (pr >= 0) & (pr < arr.shape[0]) & (pc >= 0) & (pc < arr.shape[1])
    cell = np.where(inside, arr[np.clip(pr, 0, arr.shape[0] - 1), np.clip(pc, 0, arr.shape[1] - 1)], np.nan)
    if nodata is not None:
        cell = np.where(cell == nodata, np.nan, cell)
    cell = np.where(cell < 0, np.nan, cell)
    dlat = abs(wt.e)
    dlon = wt.a
    cell_area = (EARTH_R * math.radians(dlon) * np.cos(np.radians(lat))) * (EARTH_R * math.radians(dlat))
    pop = cell * (GRID_RES * GRID_RES) / cell_area
    meta = {"source": "WorldPop Global2 R2025A India 2024 constrained, 1 km (30 arcsec)",
            "doi_note": "WorldPop R2025A; dataset-specific licence/attribution applies",
            "file_sha256": config.WORLDPOP_2024_1KM_SHA256,
            "cell_size_deg": dlon, "nodata_pixels": int(np.isnan(pop).sum()),
            "aoi_population_estimate": float(np.nansum(pop))}
    return pop, meta


def zone_population(pop: np.ndarray, cls: np.ndarray, w: dict) -> dict:
    sl = (slice(w["row0"], w["row1"]), slice(w["col0"], w["col1"]))
    p, c = pop[sl], cls[sl]
    return {
        "pop_total_est": float(np.nansum(p)),
        "pop_exposed_est": float(np.nansum(np.where(c == CLASS_NEW_WATER, p, 0))),
        "pop_on_unknown_pixels": float(np.nansum(np.where(c == CLASS_UNKNOWN, p, 0))),
        "pop_nodata_pixels": int(np.isnan(p).sum()),
    }


def _pixel(grid: Grid, to_utm: Transformer, lon: float, lat: float):
    x, y = to_utm.transform(lon, lat)
    c, r = ~grid.transform * (x, y)
    return int(math.floor(r)), int(math.floor(c))


def point_flood_status(cls: np.ndarray, r: int, c: int) -> str:
    """in_water = pixel itself is new water; adjacent = within 1 pixel (~20-28 m)."""
    if not (0 <= r < cls.shape[0] and 0 <= c < cls.shape[1]):
        return "outside"
    if cls[r, c] == CLASS_NEW_WATER:
        return "in_water"
    win = cls[max(r - 1, 0):r + 2, max(c - 1, 0):c + 2]
    if (win == CLASS_NEW_WATER).any():
        return "adjacent"
    if cls[r, c] == CLASS_UNKNOWN:
        return "unknown"
    return "dry"


def infrastructure(grid: Grid, cls: np.ndarray, zones: list[dict], feats: dict) -> dict:
    to_utm = Transformer.from_crs("EPSG:4326", grid.crs, always_xy=True)
    out = {z["zone_id"]: {"health_in_or_adjacent": [], "schools_in_or_adjacent": [],
                          "health_total": 0, "schools_total": 0, "road_overlap_m": 0.0,
                          "road_total_m": 0.0} for z in zones}

    def zone_of(r, c):
        for z in zones:
            w = z["window"]
            if w["row0"] <= r < w["row1"] and w["col0"] <= c < w["col1"]:
                return z["zone_id"]
        return None

    for kind, items in (("health", feats["health"]), ("schools", feats["schools"])):
        for f in items:
            r, c = _pixel(grid, to_utm, f["lon"], f["lat"])
            zid = zone_of(r, c)
            if not zid:
                continue
            out[zid][f"{kind}_total"] += 1
            st = point_flood_status(cls, r, c)
            if st in ("in_water", "adjacent"):
                out[zid][f"{kind}_in_or_adjacent"].append(
                    {"osm_id": f["osm_id"], "name": f.get("name"), "status": st, "lon": f["lon"], "lat": f["lat"]})

    step = 10.0  # metres between samples along each road
    for rd in feats["roads"]:
        xy = [to_utm.transform(lon, lat) for lon, lat in rd["coords"]]
        for (x0, y0), (x1, y1) in zip(xy[:-1], xy[1:]):
            seg = math.hypot(x1 - x0, y1 - y0)
            n = max(1, int(seg // step))
            for i in range(n):
                t = (i + 0.5) / n
                x, y = x0 + t * (x1 - x0), y0 + t * (y1 - y0)
                c, r = ~grid.transform * (x, y)
                r, c = int(math.floor(r)), int(math.floor(c))
                zid = zone_of(r, c)
                if not zid:
                    continue
                out[zid]["road_total_m"] += seg / n
                if cls[r, c] == CLASS_NEW_WATER:
                    out[zid]["road_overlap_m"] += seg / n
    return out
