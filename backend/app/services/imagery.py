"""Sentinel-2 L2A acquisition and MNDWI flood-candidate detection.

Method (blueprint pages 6-7):
- Search Earth Search STAC for sentinel-2-l2a over the AOI.
- Read B03 (green), B11 (swir16) and SCL windows straight from the COGs, warped onto one
  shared 20 m grid in the AOI's UTM zone (bilinear for reflectance, nearest for SCL).
- Valid pixels = SCL classes 4 (vegetation), 5 (bare soil), 6 (water) in BOTH dates.
- MNDWI = (G - S) / (G + S); water candidate if MNDWI > threshold (default 0).
- New water = water after AND not water before. Unknown stays unknown, never "dry".

Reflectance scaling: Earth Search records with `earthsearch:boa_offset_applied = True`
have the BOA offset already removed, even though raster:bands still lists offset -0.1
(Element84/earth-search issue #9). We apply scale only in that case so the offset is not
subtracted twice.
"""
from __future__ import annotations

import hashlib
import json
import math
import os
from dataclasses import dataclass

import numpy as np
import rasterio
import requests
from pyproj import CRS, Transformer
from rasterio.enums import Resampling
from rasterio.transform import from_origin
from rasterio.vrt import WarpedVRT

STAC_URL = "https://earth-search.aws.element84.com/v1/search"
VALID_SCL = (4, 5, 6)
GRID_RES = 20.0
CLASS_UNKNOWN, CLASS_DRY, CLASS_NEW_WATER, CLASS_PERSISTENT_WATER = 0, 1, 2, 3

CACHE_DIR = os.path.join(os.path.dirname(__file__), "..", "..", "data", "cache")
os.environ.setdefault("GDAL_DISABLE_READDIR_ON_OPEN", "EMPTY_DIR")
os.environ.setdefault("CPL_VSIL_CURL_ALLOWED_EXTENSIONS", ".tif,.tiff,.TIF")
os.environ.setdefault("GDAL_HTTP_MAX_RETRY", "5")
os.environ.setdefault("GDAL_HTTP_RETRY_DELAY", "2")


@dataclass
class Grid:
    crs: CRS
    transform: rasterio.Affine
    width: int
    height: int
    bbox_wgs84: tuple

    def to_dict(self):
        return {"crs": self.crs.to_string(), "transform": list(self.transform)[:6],
                "width": self.width, "height": self.height, "bbox_wgs84": list(self.bbox_wgs84)}


def utm_crs_for(lon: float, lat: float) -> CRS:
    zone = int((lon + 180) // 6) + 1
    return CRS.from_epsg((32600 if lat >= 0 else 32700) + zone)


def make_grid(bbox_wgs84) -> Grid:
    minlon, minlat, maxlon, maxlat = bbox_wgs84
    crs = utm_crs_for((minlon + maxlon) / 2, (minlat + maxlat) / 2)
    t = Transformer.from_crs("EPSG:4326", crs, always_xy=True)
    xs, ys = t.transform([minlon, maxlon, minlon, maxlon], [minlat, minlat, maxlat, maxlat])
    minx = math.floor(min(xs) / GRID_RES) * GRID_RES
    maxx = math.ceil(max(xs) / GRID_RES) * GRID_RES
    miny = math.floor(min(ys) / GRID_RES) * GRID_RES
    maxy = math.ceil(max(ys) / GRID_RES) * GRID_RES
    w, h = int((maxx - minx) / GRID_RES), int((maxy - miny) / GRID_RES)
    return Grid(crs, from_origin(minx, maxy, GRID_RES, GRID_RES), w, h, tuple(bbox_wgs84))


def search_scenes(bbox_wgs84, datetime_range: str, limit: int = 100) -> list[dict]:
    body = {"collections": ["sentinel-2-l2a"], "bbox": list(bbox_wgs84), "datetime": datetime_range,
            "limit": limit, "sortby": [{"field": "properties.datetime", "direction": "asc"}]}
    r = requests.post(STAC_URL, json=body, timeout=90)
    r.raise_for_status()
    out = []
    for f in r.json()["features"]:
        p = f["properties"]
        out.append({
            "id": f["id"], "datetime": p["datetime"], "tile_cloud_pct": p.get("eo:cloud_cover"),
            "offset_applied": bool(p.get("earthsearch:boa_offset_applied")),
            "processing_baseline": p.get("s2:processing_baseline"),
            "assets": {k: {"href": f["assets"][k]["href"], "raster:bands": f["assets"][k].get("raster:bands")}
                       for k in ("green", "swir16", "scl", "red", "blue", "nir") if k in f["assets"]},
        })
    return out


def _cache_path(scene_id: str, band: str, grid: Grid) -> str:
    key = hashlib.sha1(json.dumps(grid.to_dict(), sort_keys=True).encode()).hexdigest()[:12]
    os.makedirs(CACHE_DIR, exist_ok=True)
    return os.path.join(CACHE_DIR, f"{scene_id}_{band}_{key}.npy")


def read_band(scene: dict, band: str, grid: Grid) -> np.ndarray:
    """Read one band warped onto the grid; cached on disk as .npy."""
    path = _cache_path(scene["id"], band, grid)
    if os.path.exists(path):
        return np.load(path)
    href = scene["assets"][band]["href"]
    resampling = Resampling.nearest if band == "scl" else Resampling.bilinear
    with rasterio.open(href) as src:
        with WarpedVRT(src, crs=grid.crs, transform=grid.transform, width=grid.width,
                       height=grid.height, resampling=resampling, nodata=0) as vrt:
            arr = vrt.read(1)
    np.save(path, arr)
    return arr


def reflectance(scene: dict, band: str, dn: np.ndarray) -> np.ndarray:
    rb = (scene["assets"][band].get("raster:bands") or [{}])[0]
    scale = rb.get("scale", 0.0001)
    offset = 0.0 if scene["offset_applied"] else rb.get("offset", 0.0)
    out = dn.astype("float32") * scale + offset
    out[dn == 0] = np.nan
    return out


def scene_valid_fraction(scene: dict, grid: Grid) -> float:
    scl = read_band(scene, "scl", grid)
    return float(np.isin(scl, VALID_SCL).mean())


def mndwi(scene: dict, grid: Grid) -> np.ndarray:
    g = reflectance(scene, "green", read_band(scene, "green", grid))
    s = reflectance(scene, "swir16", read_band(scene, "swir16", grid))
    with np.errstate(invalid="ignore", divide="ignore"):
        return (g - s) / (g + s)


def flood_change(pre: dict, post: dict, grid: Grid, threshold: float = 0.0) -> dict:
    """Classify each grid pixel. Returns class raster + summary stats (all measured, nothing assumed)."""
    scl_pre, scl_post = read_band(pre, "scl", grid), read_band(post, "scl", grid)
    valid = np.isin(scl_pre, VALID_SCL) & np.isin(scl_post, VALID_SCL)
    m_pre, m_post = mndwi(pre, grid), mndwi(post, grid)
    valid &= np.isfinite(m_pre) & np.isfinite(m_post)
    w_pre, w_post = m_pre > threshold, m_post > threshold
    cls = np.full(valid.shape, CLASS_UNKNOWN, dtype="uint8")
    cls[valid & ~w_post] = CLASS_DRY
    cls[valid & w_post & ~w_pre] = CLASS_NEW_WATER
    cls[valid & w_post & w_pre] = CLASS_PERSISTENT_WATER
    px_area = GRID_RES * GRID_RES
    return {
        "classes": cls,
        "mndwi_pre": m_pre, "mndwi_post": m_post,
        "stats": {
            "pixels": int(cls.size), "valid_pixels": int(valid.sum()),
            "valid_fraction": float(valid.mean()),
            "new_water_m2": float((cls == CLASS_NEW_WATER).sum() * px_area),
            "persistent_water_m2": float((cls == CLASS_PERSISTENT_WATER).sum() * px_area),
            "threshold": threshold, "pre_scene": pre["id"], "post_scene": post["id"],
        },
    }
