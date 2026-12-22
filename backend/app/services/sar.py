"""Sentinel-1 RTC (Microsoft Planetary Computer) flood-candidate detection - works through cloud.

Data: `sentinel-1-rtc` = radiometrically terrain corrected gamma0, linear power, VV/VH, 10 m.
Method (standard SAR change detection, thresholds are configurable and reported in every run):
- Warp VV for a pre and a post scene (same relative orbit) onto the shared 20 m UTM grid
  (average resampling, which also reduces speckle).
- Convert to dB. Water candidate if VV_dB < water_db (default -16 dB).
- New water = water after AND not water before AND the backscatter dropped by >= drop_db (default 3 dB).
- No-data in either date = unknown (never dry).
"""
from __future__ import annotations

import hashlib
import json
import os
import time

import numpy as np
import rasterio
import requests
from rasterio.enums import Resampling
from rasterio.vrt import WarpedVRT

from .imagery import (CACHE_DIR, CLASS_DRY, CLASS_NEW_WATER, CLASS_PERSISTENT_WATER,
                      CLASS_UNKNOWN, GRID_RES, Grid)

STAC = "https://planetarycomputer.microsoft.com/api/stac/v1/search"
SAS = "https://planetarycomputer.microsoft.com/api/sas/v1/token/sentinel-1-rtc"
_token = {"value": None, "expires": 0.0}


def _sas_token() -> str:
    if _token["value"] and time.time() < _token["expires"] - 300:
        return _token["value"]
    r = requests.get(SAS, timeout=60)
    r.raise_for_status()
    _token["value"] = r.json()["token"]
    _token["expires"] = time.time() + 45 * 60
    return _token["value"]


def search_scenes(bbox_wgs84, datetime_range: str) -> list[dict]:
    body = {"collections": ["sentinel-1-rtc"], "bbox": list(bbox_wgs84), "datetime": datetime_range,
            "limit": 100, "sortby": [{"field": "properties.datetime", "direction": "asc"}]}
    r = requests.post(STAC, json=body, timeout=90)
    r.raise_for_status()
    return [{
        "id": f["id"], "datetime": f["properties"]["datetime"],
        "platform": f["properties"].get("platform"),
        "orbit_state": f["properties"].get("sat:orbit_state"),
        "relative_orbit": f["properties"].get("sat:relative_orbit"),
        "assets": {k: {"href": f["assets"][k]["href"]} for k in ("vv", "vh") if k in f["assets"]},
    } for f in r.json()["features"]]


def read_vv(scene: dict, grid: Grid) -> np.ndarray:
    key = hashlib.sha1(json.dumps(grid.to_dict(), sort_keys=True).encode()).hexdigest()[:12]
    os.makedirs(CACHE_DIR, exist_ok=True)
    path = os.path.join(CACHE_DIR, f"{scene['id']}_vv_{key}.npy")
    if os.path.exists(path):
        return np.load(path)
    href = f"{scene['assets']['vv']['href']}?{_sas_token()}"
    with rasterio.open(href) as src:
        with WarpedVRT(src, crs=grid.crs, transform=grid.transform, width=grid.width,
                       height=grid.height, resampling=Resampling.average, nodata=0) as vrt:
            arr = vrt.read(1).astype("float32")
    np.save(path, arr)
    return arr


def to_db(lin: np.ndarray) -> np.ndarray:
    out = np.full(lin.shape, np.nan, dtype="float32")
    ok = lin > 0
    out[ok] = 10.0 * np.log10(lin[ok])
    return out


def flood_change(pre: dict, post: dict, grid: Grid, water_db: float = -16.0, drop_db: float = 3.0) -> dict:
    db_pre, db_post = to_db(read_vv(pre, grid)), to_db(read_vv(post, grid))
    valid = np.isfinite(db_pre) & np.isfinite(db_post)
    w_pre = valid & (db_pre < water_db)
    w_post = valid & (db_post < water_db)
    cls = np.full(valid.shape, CLASS_UNKNOWN, dtype="uint8")
    cls[valid] = CLASS_DRY
    cls[w_post & w_pre] = CLASS_PERSISTENT_WATER
    cls[w_post & ~w_pre & ((db_pre - db_post) >= drop_db)] = CLASS_NEW_WATER
    px = GRID_RES * GRID_RES
    return {
        "classes": cls, "db_pre": db_pre, "db_post": db_post,
        "stats": {
            "sensor": "Sentinel-1 RTC VV", "pixels": int(cls.size), "valid_pixels": int(valid.sum()),
            "valid_fraction": float(valid.mean()),
            "new_water_m2": float((cls == CLASS_NEW_WATER).sum() * px),
            "persistent_water_m2": float((cls == CLASS_PERSISTENT_WATER).sum() * px),
            "water_db": water_db, "drop_db": drop_db,
            "pre_scene": pre["id"], "post_scene": post["id"],
            "vv_db_pre_median": float(np.nanmedian(db_pre)), "vv_db_post_median": float(np.nanmedian(db_post)),
        },
    }
