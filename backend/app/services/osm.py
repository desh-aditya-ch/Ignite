"""OpenStreetMap features via Overpass, with mirror fallback and an on-disk cache.

Tested 2026-12-23: overpass-api.de mirrors returned HTTP 502; maps.mail.ru answered in ~14 s.
OSM data is crowd-sourced: counts are mapped features, not complete inventories.
"""
from __future__ import annotations

import hashlib
import json
import os
import time

import requests

from .imagery import CACHE_DIR

ENDPOINTS = [
    "https://maps.mail.ru/osm/tools/overpass/api/interpreter",
    "https://overpass-api.de/api/interpreter",
    "https://lz4.overpass-api.de/api/interpreter",
]
HEADERS = {"User-Agent": "terraguard-hackathon/0.1"}


def _query(q: str) -> dict:
    key = hashlib.sha1(q.encode()).hexdigest()[:16]
    os.makedirs(CACHE_DIR, exist_ok=True)
    path = os.path.join(CACHE_DIR, f"osm_{key}.json")
    if os.path.exists(path):
        with open(path, encoding="utf-8") as f:
            return json.load(f)
    errors = []
    for attempt in range(6):
        ep = ENDPOINTS[attempt % len(ENDPOINTS)]
        try:
            r = requests.post(ep, data={"data": q}, timeout=240, headers=HEADERS)
            if r.ok and r.text.lstrip().startswith("{"):
                data = r.json()
                data["_source"] = {"endpoint": ep, "fetched_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
                                   "osm_base": data.get("osm3s", {}).get("timestamp_osm_base")}
                with open(path, "w", encoding="utf-8") as f:
                    json.dump(data, f)
                return data
            errors.append(f"{ep}: HTTP {r.status_code}")
        except requests.RequestException as e:
            errors.append(f"{ep}: {type(e).__name__}")
        time.sleep(3 * (attempt + 1))
    raise RuntimeError("All Overpass endpoints failed: " + "; ".join(errors))


def fetch_features(bbox_wgs84) -> dict:
    minlon, minlat, maxlon, maxlat = bbox_wgs84
    bb = f"{minlat},{minlon},{maxlat},{maxlon}"
    q = f"""[out:json][timeout:180];
(
 node["place"~"suburb|neighbourhood|quarter|village|hamlet|town"]({bb});
 nwr["amenity"~"^(hospital|clinic)$"]({bb});
 nwr["amenity"~"^(school|college)$"]({bb});
 way["highway"~"^(motorway|trunk|primary|secondary|tertiary)$"]({bb});
);
out geom tags qt;"""
    data = _query(q)
    places, health, schools, roads = [], [], [], []
    for e in data["elements"]:
        tags = e.get("tags", {})
        if e["type"] == "node":
            lon, lat = e["lon"], e["lat"]
        elif "geometry" in e and e["geometry"]:
            pts = e["geometry"]
            lon = sum(p["lon"] for p in pts) / len(pts)
            lat = sum(p["lat"] for p in pts) / len(pts)
        elif "bounds" in e:
            b = e["bounds"]
            lon, lat = (b["minlon"] + b["maxlon"]) / 2, (b["minlat"] + b["maxlat"]) / 2
        else:
            continue
        base = {"osm_id": f"{e['type']}/{e['id']}", "name": tags.get("name"), "lon": lon, "lat": lat}
        if "place" in tags:
            places.append(base | {"place": tags["place"]})
        elif tags.get("amenity") in ("hospital", "clinic"):
            health.append(base | {"amenity": tags["amenity"]})
        elif tags.get("amenity") in ("school", "college"):
            schools.append(base | {"amenity": tags["amenity"]})
        elif "highway" in tags and e["type"] == "way" and e.get("geometry"):
            roads.append(base | {"highway": tags["highway"],
                                 "coords": [[p["lon"], p["lat"]] for p in e["geometry"]]})
    return {"places": places, "health": health, "schools": schools, "roads": roads,
            "source": data.get("_source", {})}


def nearest_town(bbox_wgs84) -> str | None:
    """Name of the city or town nearest the box centre (searching 0.1 deg around the box), for labelling an area."""
    minlon, minlat, maxlon, maxlat = bbox_wgs84
    pad = 0.1
    bb = f"{minlat - pad},{minlon - pad},{maxlat + pad},{maxlon + pad}"
    data = _query(f'[out:json][timeout:60];node["place"~"^(city|town)$"]["name"]({bb});out body qt;')
    cx, cy = (minlon + maxlon) / 2, (minlat + maxlat) / 2
    best = None
    for el in data.get("elements", []):
        t = el.get("tags", {})
        name = t.get("name:en") or t.get("name")
        if not name:
            continue
        inside = minlon <= el["lon"] <= maxlon and minlat <= el["lat"] <= maxlat
        # A city inside the box wins over a town; otherwise the closest one to the centre.
        key = (0 if inside and t.get("place") == "city" else 1, (el["lon"] - cx) ** 2 + (el["lat"] - cy) ** 2)
        if best is None or key < best[0]:
            best = (key, name)
    return best[1] if best else None
