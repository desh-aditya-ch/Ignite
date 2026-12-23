"""Flood timeline: new water on every Sentinel-1 pass of the same orbit across the event.

Every frame is compared with the same before-flood image (the run's pre scene), with the same thresholds as the run,
so frames are directly comparable. Sentinel-1 revisits a place only every several days, so the timeline is a set of
snapshots: a flood that rises and drains between two passes is not seen.
"""
from __future__ import annotations

import traceback
from datetime import date, datetime, timedelta, timezone

import numpy as np

from . import pipeline
from .db import audit, clean, db, now
from .services import sar

AFTER_DAYS = 60   # how long after the flood date to follow the water
MAX_FRAMES = 7    # including the before-flood frame
PX_M2 = 400       # 20 m grid


def _d(s: str) -> date:
    return datetime.fromisoformat(s.replace("Z", "+00:00")).date()


def _trend(series: list[float | None]) -> dict:
    """Trend of one zone's new-water share (%) over the frames after the flood date."""
    pts = [(i, v) for i, v in enumerate(series) if v is not None]
    if len(pts) < 2:
        return {"label": "Not enough passes", "key": "unknown"}
    peak_i, peak = max(pts, key=lambda p: p[1])
    last_i, last = pts[-1]
    prev = pts[-2][1]
    if peak < 3:
        return {"label": "Little flood water", "key": "low", "peak_i": peak_i}
    if last <= 0.25 * peak:
        return {"label": "Drained", "key": "drained", "peak_i": peak_i}
    if last - prev >= 2:
        return {"label": "Rising", "key": "rising", "peak_i": peak_i}
    if prev - last >= 2:
        return {"label": "Falling", "key": "falling", "peak_i": peak_i}
    return {"label": "Still flooded", "key": "stuck", "peak_i": peak_i}


def _shared(run: dict) -> dict | None:
    """Runs of the same area with the same before-flood scene and thresholds share one timeline."""
    s = db.scenarios.find_one({"scenario_id": run["scenario_id"]}) or {}
    hz = s.get("hazard") or {}
    return db.timelines.find_one({"scenario_id": run["scenario_id"], "baseline.scene": (run.get("hazard") or {}).get("pre_scene"),
                                  "water_db": hz.get("water_db"), "drop_db": hz.get("drop_db"), "status": {"$ne": "failed"}},
                                 sort=[("created_at", -1)])


def info(run_id: str) -> dict | None:
    t = db.timelines.find_one({"run_id": run_id})
    if not t:
        run = db.runs.find_one({"run_id": run_id})
        t = run and _shared(run)
    return clean(t) if t else None


def start(run_id: str) -> dict:
    run = db.runs.find_one({"run_id": run_id})
    if not run or not (run.get("hazard") or {}).get("pre_scene"):
        raise ValueError("this run has no radar result yet")
    s = db.scenarios.find_one({"scenario_id": run["scenario_id"]})
    if s.get("synthetic"):
        raise ValueError("a timeline needs real satellite data")
    old = db.timelines.find_one({"run_id": run_id}) or _shared(run)
    if old and old["status"] in ("running", "completed"):
        return clean(old)
    db.timelines.delete_many({"run_id": run_id})
    doc = {"run_id": run_id, "scenario_id": s["scenario_id"], "status": "running", "frames": [], "planned": None,
           "baseline": {"scene": run["hazard"]["pre_scene"]}, "water_db": s["hazard"]["water_db"], "drop_db": s["hazard"]["drop_db"],
           "created_at": now(), "error": None}
    db.timelines.insert_one(doc)
    audit(s["scenario_id"], "timeline_started", "operator", {"run_id": run_id})
    return clean(db.timelines.find_one({"run_id": run_id})) | {"started": True}


def build(run_id: str):
    try:
        _build(run_id)
    except Exception as e:  # noqa: BLE001
        traceback.print_exc()
        db.timelines.update_one({"run_id": run_id}, {"$set": {"status": "failed", "error": f"{type(e).__name__}: {e}"}})


def _build(run_id: str):
    run = db.runs.find_one({"run_id": run_id})
    hz = run["hazard"]
    s = db.scenarios.find_one({"scenario_id": run["scenario_id"]})
    grid = pipeline._grid(s)
    zs = sorted(db.zones.find({"scenario_id": s["scenario_id"]}), key=lambda z: z["zone_id"])
    event = _d(s["event_date"] + "T00:00:00Z") if len(s["event_date"]) == 10 else _d(s["event_date"])
    pre_d = _d(hz["pre_datetime"])
    end = min(event + timedelta(days=AFTER_DAYS), datetime.now(timezone.utc).date())
    rng = f"{pre_d.isoformat()}T00:00:00Z/{end.isoformat()}T23:59:59Z"
    orbit = hz["relative_orbit"][0]
    scenes = [sc for sc in sar.search_scenes(s["bbox"], rng) if sc.get("relative_orbit") == orbit and "vv" in sc["assets"]]
    pre = next((sc for sc in scenes if sc["id"] == hz["pre_scene"]), None)
    if not pre:
        raise ValueError("the run's before-flood radar scene was not found again")
    # One scene per pass date (a pass can be split into two scene ids at frame edges; keep the first).
    later, seen = [], set()
    for sc in scenes:
        d = sc["datetime"][:10]
        if sc["datetime"] > pre["datetime"] and d not in seen:
            seen.add(d)
            later.append(sc)
    later = later[: MAX_FRAMES - 1]
    if not later:
        raise ValueError("no later radar pass of the same orbit was found")
    db.timelines.update_one({"run_id": run_id}, {"$set": {
        "planned": 1 + len(later), "orbit": orbit, "event_date": event.isoformat(),
        "baseline": {"scene": pre["id"], "date": pre["datetime"][:10]},
        "water_db": s["hazard"]["water_db"], "drop_db": s["hazard"]["drop_db"]}})

    base_frame = None
    for i, sc in enumerate(later):
        res = sar.flood_change(pre, sc, grid, s["hazard"]["water_db"], s["hazard"]["drop_db"])
        cls = res["classes"]
        tag = f"tl{i + 1}_{sc['datetime'][:10]}"
        to_u8 = lambda dbv: np.nan_to_num(np.clip((dbv + 25) / 25, 0, 1) * 254 + 1, nan=0).astype("uint8")  # noqa: E731
        if base_frame is None:
            base_frame = {"date": pre["datetime"][:10], "scene": pre["id"], "baseline": True,
                          "new_water_m2": 0.0, "valid_fraction": None, "zones": {z["zone_id"]: {"pct": 0.0, "new_water_m2": 0.0} for z in zs},
                          "overlays": {"radar": pipeline._png_overlay(run_id, "tl0_radar", to_u8(res["db_pre"]), grid, pipeline._gray_rgba)}}
            db.timelines.update_one({"run_id": run_id}, {"$push": {"frames": base_frame}})
        zones = {}
        for z in zs:
            w = z["window"]
            c = cls[w["row0"]:w["row1"], w["col0"]:w["col1"]]
            valid = int((c != 0).sum())
            nw = int((c == 2).sum())
            zones[z["zone_id"]] = {"pct": round(100.0 * nw / valid, 2) if valid else None,
                                   "new_water_m2": float(nw * PX_M2), "valid_fraction": round(valid / c.size, 3)}
        frame = {"date": sc["datetime"][:10], "scene": sc["id"], "baseline": False,
                 "days_from_event": (_d(sc["datetime"]) - event).days,
                 "new_water_m2": res["stats"]["new_water_m2"], "valid_fraction": round(res["stats"]["valid_fraction"], 3),
                 "zones": zones,
                 "overlays": {"radar": pipeline._png_overlay(run_id, f"{tag}_radar", to_u8(res["db_post"]), grid, pipeline._gray_rgba),
                              "water": pipeline._png_overlay(run_id, f"{tag}_water", cls, grid, pipeline._classes_rgba)}}
        db.timelines.update_one({"run_id": run_id}, {"$push": {"frames": frame}})

    t = db.timelines.find_one({"run_id": run_id})
    after = [f for f in t["frames"] if not f["baseline"] and f["days_from_event"] >= 0]
    trends = {}
    for z in zs:
        tr = _trend([f["zones"][z["zone_id"]]["pct"] for f in after])
        if "peak_i" in tr:
            tr["peak_date"] = after[tr.pop("peak_i")]["date"]
        tr["label_zone"] = z.get("label") or z["zone_id"]
        trends[z["zone_id"]] = tr
    area_m2 = grid.width * grid.height * PX_M2
    total = [100.0 * f["new_water_m2"] / area_m2 for f in after]
    peak = max(after, key=lambda f: f["new_water_m2"]) if after else None
    db.timelines.update_one({"run_id": run_id}, {"$set": {
        "status": "completed", "finished_at": now(), "trends": trends,
        "overall": {k: v for k, v in _trend(total).items() if k != "peak_i"} | ({"peak_date": peak["date"], "peak_km2": round(peak["new_water_m2"] / 1e6, 2)} if peak else {}),
    }})
