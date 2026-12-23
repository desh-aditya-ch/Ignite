"""Operator-selected areas of interest (AOI): validate a drawn box, find a Sentinel-1 pair, create a scenario, predict.

Everything here uses live data: Sentinel-1 RTC from Microsoft Planetary Computer, WorldPop 2024 (India, 1 km)
and OpenStreetMap through Overpass. Nothing is synthetic. The prediction is the deterministic pipeline
(hazard -> exposure -> ranking -> evaluation); the multi-agent run can be started on the same scenario later.
"""
from __future__ import annotations

import hashlib
import json
import math
import os
import traceback
from datetime import date, datetime, timedelta, timezone

from . import config, pipeline
from .db import audit, db, now
from .services import osm, sar

# WorldPop file extent (India). Exposure is only defined inside it.
POP_BOUNDS = (68.19, 6.75, 97.39, 35.50)
MIN_SIDE_KM, MAX_SIDE_KM, MAX_AREA_KM2 = 2.0, 30.0, 600.0
PRE_WINDOW_DAYS, POST_WINDOW_DAYS = 60, 14

SCORING = {
    "weights": {"F": 0.25, "P": 0.30, "I": 0.30, "X": 0.15}, "weight_version": "demo-v1", "pop_norm": 1000,
    "coverage_gate": 0.8, "silent_f_threshold": 10, "conflict_f_max": 5, "response_score_min": 40,
    "verification_score_min": 50,
    "policy_note": "Weights, normalisation (P = 100 x exposed / 1,000) and thresholds are demo policy fixed before ranking; not validated emergency guidance.",
}
LIMITATIONS = [
    "C-band SAR under-detects flooding in dense built-up areas and under vegetation; low F is not evidence of dry ground.",
    "The radar pair is chosen automatically (same orbit, nearest dates around the event); check the scene dates before relying on it.",
    "WorldPop 2024 1 km is coarse for zones of a few km; exposure is a modelled estimate, not a headcount.",
    "OSM features are mapped features, not complete inventories.",
    "No field reports are loaded for a new area, so the incident indicator I is unknown and scores are intervals until reports are added.",
]


REGION_NAME = "Andhra Pradesh"
REGION_FILE = os.path.join(config.STATIC_DATA_DIR, "andhra_pradesh.geojson")  # OSM relation 2022095, simplified to ~100 m
MIN_REGION_SHARE = 0.25  # coastal boxes include sea, so a quarter of the box on land in the state is enough
_region = None


def region():
    global _region
    if _region is None:
        from shapely.geometry import shape
        from shapely.prepared import prep
        with open(REGION_FILE, encoding="utf-8") as f:
            g = shape(json.load(f)["features"][0]["geometry"])
        _region = (g, prep(g))
    return _region


def in_region(bbox) -> bool:
    """Centre inside the state and at least MIN_REGION_SHARE of the box inside it."""
    from shapely.geometry import Point, box
    g, pg = region()
    b = box(*bbox)
    return pg.contains(Point(b.centroid.x, b.centroid.y)) and b.intersection(g).area >= MIN_REGION_SHARE * b.area


def _side_km(bbox):
    minlon, minlat, maxlon, maxlat = bbox
    lat = math.radians((minlat + maxlat) / 2)
    return (maxlon - minlon) * 111.32 * math.cos(lat), (maxlat - minlat) * 110.57


def validate(bbox, event_date: str) -> tuple[list[float], date]:
    try:
        b = [float(x) for x in bbox]
    except (TypeError, ValueError):
        raise ValueError("bbox must be [min_lon, min_lat, max_lon, max_lat]")
    if len(b) != 4 or not (b[0] < b[2] and b[1] < b[3]):
        raise ValueError("bbox must be [min_lon, min_lat, max_lon, max_lat] with min < max")
    if b[0] < POP_BOUNDS[0] or b[1] < POP_BOUNDS[1] or b[2] > POP_BOUNDS[2] or b[3] > POP_BOUNDS[3]:
        raise ValueError("The area must lie inside India: population data (WorldPop 2024 India) is only loaded for India.")
    if not in_region(b):
        raise ValueError(f"TerraGuard covers {REGION_NAME} only. Draw the area inside the state boundary.")
    w, h = _side_km(b)
    if min(w, h) < MIN_SIDE_KM:
        raise ValueError(f"The area is too small ({w:.1f} x {h:.1f} km). Each side must be at least {MIN_SIDE_KM:.0f} km.")
    if max(w, h) > MAX_SIDE_KM or w * h > MAX_AREA_KM2:
        raise ValueError(f"The area is too large ({w:.1f} x {h:.1f} km). Keep each side under {MAX_SIDE_KM:.0f} km and the area under {MAX_AREA_KM2:.0f} km².")
    try:
        d = date.fromisoformat(event_date)
    except (TypeError, ValueError):
        raise ValueError("event_date must be YYYY-MM-DD")
    today = datetime.now(timezone.utc).date()
    if d < date(2016, 1, 1) or d > today:
        raise ValueError(f"event_date must be between 2016-01-01 and today ({today.isoformat()}).")
    return [round(x, 5) for x in b], d


def search_range(d: date) -> str:
    start = d - timedelta(days=PRE_WINDOW_DAYS)
    end = min(d + timedelta(days=POST_WINDOW_DAYS), datetime.now(timezone.utc).date())
    return f"{start.isoformat()}T00:00:00Z/{end.isoformat()}T23:59:59Z"


def choose_pair(scenes: list[dict], d: date) -> dict:
    """Same relative orbit; post = first pass on/after the event date, pre = last pass before it.
    Among orbits, prefer the shortest wait after the event, then the shortest gap before it."""
    ev = datetime(d.year, d.month, d.day, tzinfo=timezone.utc)
    by_orbit: dict[tuple, list[dict]] = {}
    for s in scenes:
        if "vv" not in s.get("assets", {}):
            continue
        by_orbit.setdefault((s.get("relative_orbit"), s.get("orbit_state")), []).append(s)
    best = None
    for key, lst in by_orbit.items():
        lst.sort(key=lambda s: s["datetime"])
        dt = lambda s: datetime.fromisoformat(s["datetime"].replace("Z", "+00:00"))  # noqa: E731
        post = next((s for s in lst if dt(s) >= ev), None)
        pre = next((s for s in reversed(lst) if dt(s) < ev), None)
        if not post or not pre:
            continue
        cand = (dt(post) - ev, ev - dt(pre), pre, post, key)
        if best is None or cand[:2] < best[:2]:
            best = cand
    if not best:
        n_after = sum(1 for s in scenes if s["datetime"][:10] >= d.isoformat())
        if n_after == 0:
            before = [s["datetime"][:10] for s in scenes if s["datetime"][:10] < d.isoformat()]
            last = f" The last pass before it was on {before[-1]}." if before else ""
            end = d + timedelta(days=POST_WINDOW_DAYS)
            if end >= datetime.now(timezone.utc).date():
                raise ValueError(f"Sentinel-1 has not imaged this area since {d.isoformat()} yet.{last} Try again after the next pass, usually within 12 days.")
            raise ValueError(f"Sentinel-1 did not image this area in the {POST_WINDOW_DAYS} days after {d.isoformat()}.{last} "
                             "Without an image after the event there is nothing to compare, so pick another date or area.")
        raise ValueError("No matching before/after Sentinel-1 pair (same orbit) was found around that date for this area.")
    wait, gap, pre, post, key = best
    return {"pre_scene": pre["id"], "post_scene": post["id"], "pre_datetime": pre["datetime"], "post_datetime": post["datetime"],
            "relative_orbit": key[0], "orbit_state": key[1], "days_before": gap.days, "days_after": wait.days,
            "scenes_found": len(scenes)}


def zone_grid(bbox) -> dict:
    """Operator areas are split into four quadrants (2 x 2), one danger figure per quadrant."""
    return {"cols": 2, "rows": 2}


def check(bbox, event_date: str) -> dict:
    b, d = validate(bbox, event_date)
    scenes = sar.search_scenes(b, search_range(d))
    pair = choose_pair(scenes, d)
    w, h = _side_km(b)
    g = zone_grid(b)
    return {"bbox": b, "event_date": d.isoformat(), "width_km": round(w, 1), "height_km": round(h, 1),
            "area_km2": round(w * h, 1), "zones": g["cols"] * g["rows"], "zone_grid": g, "pair": pair}


def _place_name(bbox) -> str | None:
    """Name the area after the most prominent OSM place nearest its centre (cached by osm.fetch_features)."""
    try:
        town = osm.nearest_town(bbox)
    except RuntimeError:
        town = None
    if town:
        return town
    feats = osm.fetch_features(bbox)
    cx, cy = (bbox[0] + bbox[2]) / 2, (bbox[1] + bbox[3]) / 2
    rank = {"city": 0, "town": 1, "suburb": 2, "village": 3, "quarter": 4, "neighbourhood": 5, "hamlet": 6}
    named = [p for p in feats["places"] if p.get("name")]
    if not named:
        return None
    named.sort(key=lambda p: (rank.get(p.get("place"), 9), (p["lon"] - cx) ** 2 + (p["lat"] - cy) ** 2))
    return named[0]["name"]


def create(bbox, event_date: str, label: str | None = None) -> dict:
    info = check(bbox, event_date)
    b, d = info["bbox"], info["event_date"]
    sid = "aoi_" + hashlib.sha1(json.dumps([b, d]).encode()).hexdigest()[:10]
    folder = os.path.join(config.SCENARIO_DIR, sid)
    os.makedirs(os.path.join(folder, "reports"), exist_ok=True)
    cy, cx = (b[1] + b[3]) / 2, (b[0] + b[2]) / 2
    place = (label or "").strip()[:60] or f"{cy:.3f}° N, {cx:.3f}° E"
    manifest = {
        "scenario_id": sid, "name": f"Flood check {d} - {place}", "kind": "operator_aoi", "synthetic": False,
        "event_date": d,
        "event_summary": f"Area of {info['area_km2']} km² selected by an operator. Radar pair chosen automatically: "
                         f"{info['pair']['pre_datetime'][:10]} and {info['pair']['post_datetime'][:10]}, orbit {info['pair']['relative_orbit']}.",
        "bbox": b, "zone_grid": info["zone_grid"],
        "hazard": {"sensor": "sentinel-1-rtc", "search_range": search_range(date.fromisoformat(d)),
                   "optical_search_range": search_range(date.fromisoformat(d)), "water_db": -16.0, "drop_db": 3.0,
                   "pair": info["pair"]},
        "scoring": SCORING,
        "references": {"pixel_reference": None, "reference_ranks": None,
                       "pixel_reference_note": "No independent flood polygons are loaded for operator-selected areas."},
        "reports_dir": "reports", "limitations": LIMITATIONS, "created_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
    }
    with open(os.path.join(folder, "manifest.json"), "w", encoding="utf-8") as f:
        json.dump(manifest, f, indent=1)
    busy = db.runs.find_one({"scenario_id": sid, "status": {"$in": ["queued", "running"]}})
    if busy:
        return {"scenario_id": sid, "run_id": busy["run_id"], "check": info, "reused": True}
    run = pipeline.create_run(sid, "predict", "operator: new area")
    db.runs.update_one({"run_id": run["run_id"]}, {"$set": {"progress": {"step": 0, "label": "Queued"}}})
    audit(sid, "aoi_created", "operator", {"bbox": b, "event_date": d, "pair": info["pair"]})
    return {"scenario_id": sid, "run_id": run["run_id"], "check": info, "reused": False}


STEPS = ["Map data", "Radar water", "Population and facilities", "Ranking", "Evaluation"]


class _Events:
    def __init__(self, run_id):
        self.run_id = run_id
        last = db.events.find_one({"run_id": run_id}, sort=[("seq", -1)])
        self.seq = last["seq"] if last else 0

    def emit(self, kind, data):
        self.seq += 1
        db.events.insert_one({"run_id": self.run_id, "seq": self.seq, "agent": "pipeline", "kind": kind, "data": data, "ts": now()})


def predict(run_id: str):
    run = db.runs.find_one({"run_id": run_id})
    sid = run["scenario_id"]
    ev = _Events(run_id)
    db.runs.update_one({"run_id": run_id}, {"$set": {"status": "running", "started_at": now()}})

    def step(i, msg):
        db.runs.update_one({"run_id": run_id}, {"$set": {"progress": {"step": i + 1, "of": len(STEPS), "label": STEPS[i]}}})
        ev.emit("tool_call", {"tool": STEPS[i].lower().replace(" ", "_"), "input": {}})
        ev.emit("message", msg)

    try:
        m = pipeline.load_manifest(sid)
        ev.emit("start", {"title": f"Prediction for {m['name']}"})
        step(0, "Fetching OpenStreetMap places, health sites, schools and roads, then building zones.")
        if not m["name"].split(" - ", 1)[1][0].isalpha():
            name = _place_name(m["bbox"])
            if name:
                m["name"] = m["name"].split(" - ")[0] + f" - {name}"
                with open(os.path.join(config.SCENARIO_DIR, sid, "manifest.json"), "w", encoding="utf-8") as f:
                    json.dump(m, f, indent=1)
        pipeline.seed_scenario(sid, force=True)
        p = m["hazard"]["pair"]
        step(1, f"Sentinel-1 change detection: {p['pre_datetime'][:10]} to {p['post_datetime'][:10]}, orbit {p['relative_orbit']}.")
        hz = pipeline.run_hazard(run_id, p["pre_scene"], p["post_scene"])
        ev.emit("tool_result", {"tool": "radar_water", "ok": True,
                                "preview": f"valid {hz['valid_fraction']*100:.1f}%, new water {hz['new_water_m2']/1e6:.2f} km²"})
        step(2, "Overlaying WorldPop 2024 population and OSM facilities on the water map.")
        ex = pipeline.run_exposure(run_id)
        ev.emit("tool_result", {"tool": "population_and_facilities", "ok": True,
                                "preview": f"about {ex['pop_exposed_total_est']:,} people on candidate new water"})
        step(3, "Scoring zones with 0.25F + 0.30P + 0.30I + 0.15X. No reports yet, so I is unknown and scores are intervals.")
        rk = pipeline.rank_run(run_id)
        ev.emit("tool_result", {"tool": "ranking", "ok": True, "preview": json.dumps(rk["queues"])})
        step(4, "Image-only vs multimodal ablation.")
        pipeline.evaluate_run(run_id)
        db.runs.update_one({"run_id": run_id}, {"$set": {"status": "completed", "finished_at": now(),
                                                         "progress": {"step": len(STEPS), "of": len(STEPS), "label": "Done"}}})
        ev.emit("finish", {"text": f"Ranked {rk['zones']} zones.", "validated": True})
    except Exception as e:  # noqa: BLE001
        traceback.print_exc()
        db.runs.update_one({"run_id": run_id}, {"$set": {"status": "failed", "finished_at": now(), "error": f"{type(e).__name__}: {e}"}})
        ev.emit("error", {"message": f"{type(e).__name__}: {e}"})
