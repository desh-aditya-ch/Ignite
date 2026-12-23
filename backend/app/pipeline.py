"""Deterministic pipeline operations. Agents call these as tools; every number shown in the app comes from here."""
from __future__ import annotations

import json
import os
import threading
import uuid

import numpy as np
from PIL import Image
from rasterio.transform import from_bounds as tf_from_bounds
from rasterio.warp import Resampling, reproject

from . import config, llm
from .db import audit, clean, db, now
from .services import evaluation, exposure, imagery, osm, reports, sar, scoring, zones

RUN_DIR = os.path.join(config.DATA_DIR, "runs")
CONF_ORDER = {"low": 0, "medium": 1, "high": 2}


# ----------------------------------------------------------------------------- scenarios
def load_manifest(sid: str) -> dict:
    with open(os.path.join(config.SCENARIO_DIR, sid, "manifest.json"), encoding="utf-8") as f:
        return json.load(f)


def list_manifests() -> list[str]:
    return sorted(d for d in os.listdir(config.SCENARIO_DIR)
                  if os.path.exists(os.path.join(config.SCENARIO_DIR, d, "manifest.json")))


def _bbox_poly(b):
    return {"type": "Polygon", "coordinates": [[[b[0], b[1]], [b[2], b[1]], [b[2], b[3]], [b[0], b[3]], [b[0], b[1]]]]}


_SEED_LOCK = threading.Lock()


def seed_scenario(sid: str, force: bool = False) -> dict:
    # The console and a prediction thread can seed the same new area at once; serialise so zones are written once.
    with _SEED_LOCK:
        return _seed_scenario(sid, force)


def _seed_scenario(sid: str, force: bool = False) -> dict:
    existing = db.scenarios.find_one({"scenario_id": sid})
    if existing and not force:
        return clean(existing)
    m = load_manifest(sid)
    doc = {k: m[k] for k in ("scenario_id", "name", "kind", "synthetic", "event_date", "event_summary",
                             "bbox", "hazard", "scoring", "references", "limitations")}
    db.zones.delete_many({"scenario_id": sid})
    if m["synthetic"]:
        zs = [{"zone_id": z["zone_id"], "label": z["label"], "context": z["context"], "localities": [z["label"]],
               "geometry": _bbox_poly(z["bbox"]), "override_indicators": z["override_indicators"],
               "synthetic_pop_exposed_est": z["pop_exposed_est"], "area_m2": None} for z in m["synthetic_zones"]]
        gaz = [{"name": z["label"], "key": z["label"].replace(" ", "").lower(), "zone_id": z["zone_id"]} for z in zs]
        doc["grid"] = None
        doc["osm_source"] = None
    else:
        grid = imagery.make_grid(m["bbox"])
        feats = osm.fetch_features(m["bbox"])
        zs = zones.build_grid_zones(grid, m["zone_grid"]["cols"], m["zone_grid"]["rows"], feats["places"])
        gaz = reports.build_gazetteer(zs, feats["places"], lambda lon, lat: zones.zone_for_point(zs, grid, lon, lat))
        doc["grid"] = grid.to_dict()
        doc["osm_source"] = feats["source"] | {"counts": {k: len(v) for k, v in feats.items() if isinstance(v, list)}}
        doc["assets"] = {"health": feats["health"], "schools": feats["schools"]}
    for z in zs:
        db.zones.insert_one(z | {"scenario_id": sid})
    doc["gazetteer"] = gaz
    doc["created_at"] = now()
    db.scenarios.replace_one({"scenario_id": sid}, doc, upsert=True)
    register_reports(sid)
    audit(sid, "scenario_seeded", "system", {"zones": len(zs)})
    return clean(db.scenarios.find_one({"scenario_id": sid}))


def register_reports(sid: str):
    m = load_manifest(sid)
    rdir = os.path.join(config.SCENARIO_DIR, sid, m["reports_dir"])
    for fn in sorted(os.listdir(rdir)):
        path = os.path.join(rdir, fn)
        sha = reports.sha256_file(path)
        if db.reports.find_one({"scenario_id": sid, "sha256": sha}):
            continue
        kind = "official" if "OFFICIAL" in fn else ("synthetic" if m["synthetic"] else "prepared")
        text = reports.load_text(path)
        db.reports.insert_one({"report_id": f"{sid}:{os.path.splitext(fn)[0]}", "scenario_id": sid,
                               "source_id": os.path.splitext(fn)[0], "file": fn, "path": path, "sha256": sha,
                               "kind": kind, "chars": len(text), "preview": text[:600],
                               "extracted": False, "created_at": now()})


def add_report_text(sid: str, text: str, source_id: str, kind: str = "operator") -> dict:
    rid = f"{sid}:{source_id}"
    path = os.path.join(config.UPLOAD_DIR, f"{sid}_{source_id}.txt")
    with open(path, "w", encoding="utf-8") as f:
        f.write(text)
    doc = {"report_id": rid, "scenario_id": sid, "source_id": source_id, "file": os.path.basename(path),
           "path": path, "sha256": reports.sha256_file(path), "kind": kind, "chars": len(text),
           "preview": text[:600], "extracted": False, "created_at": now()}
    db.reports.replace_one({"report_id": rid}, doc, upsert=True)
    audit(sid, "report_added", kind, {"report_id": rid})
    return clean(doc)


# ----------------------------------------------------------------------------- runs
def create_run(sid: str, mode: str, trigger: str, parent_run_id: str | None = None) -> dict:
    run = {"run_id": f"run_{uuid.uuid4().hex[:10]}", "scenario_id": sid, "mode": mode, "trigger": trigger,
           "parent_run_id": parent_run_id, "status": "queued", "created_at": now(), "usage": {}}
    db.runs.insert_one(run)
    return clean(run)


def _scenario(sid):
    s = db.scenarios.find_one({"scenario_id": sid})
    if not s:
        raise ValueError(f"scenario {sid} not seeded")
    return s


def _grid(s) -> imagery.Grid:
    g = s["grid"]
    from pyproj import CRS
    from affine import Affine
    return imagery.Grid(CRS.from_string(g["crs"]), Affine(*g["transform"]), g["width"], g["height"], tuple(g["bbox_wgs84"]))


def _run(run_id):
    r = db.runs.find_one({"run_id": run_id})
    if not r:
        raise ValueError(f"unknown run {run_id}")
    return r


# ----------------------------------------------------------------------------- hazard
def search_sar(sid: str) -> list[dict]:
    s = _scenario(sid)
    if s["synthetic"]:
        return {"synthetic": True, "scenes": [], "note": "Synthetic scenario: no real imagery. Call run_sar_change_detection with empty scene ids to load the manifest's synthetic F values."}
    return [{k: v for k, v in sc.items() if k != "assets"} for sc in sar.search_scenes(s["bbox"], s["hazard"]["search_range"])]


def search_optical(sid: str, max_scenes: int = 20) -> list[dict]:
    s = _scenario(sid)
    if s["synthetic"]:
        return {"synthetic": True, "scenes": [], "note": "Synthetic scenario: no real imagery exists for it."}
    grid = _grid(s)
    out = []
    for sc in imagery.search_scenes(s["bbox"], s["hazard"]["optical_search_range"])[:max_scenes]:
        try:
            v = imagery.scene_valid_fraction(sc, grid)
        except Exception as e:  # noqa: BLE001
            v = None
            sc["error"] = f"{type(e).__name__}"
        out.append({"id": sc["id"], "datetime": sc["datetime"], "tile_cloud_pct": sc["tile_cloud_pct"],
                    "aoi_valid_pct": None if v is None else round(100 * v, 2)})
    return out


def _png_overlay(run_id: str, name: str, arr: np.ndarray, grid: imagery.Grid, rgba_fn) -> dict:
    minlon, minlat, maxlon, maxlat = grid.bbox_wgs84
    res = 0.00018
    w, h = int(round((maxlon - minlon) / res)), int(round((maxlat - minlat) / res))
    dst_t = tf_from_bounds(minlon, minlat, maxlon, maxlat, w, h)
    dst = np.zeros((h, w), dtype=arr.dtype)
    reproject(arr, dst, src_transform=grid.transform, src_crs=grid.crs, dst_transform=dst_t,
              dst_crs="EPSG:4326", resampling=Resampling.nearest)
    img = Image.fromarray(rgba_fn(dst), "RGBA")
    fn = f"{run_id}_{name}.png"
    img.save(os.path.join(config.OVERLAY_DIR, fn))
    return {"file": fn, "bounds": [[minlat, minlon], [maxlat, maxlon]]}


def _classes_rgba(c):
    out = np.zeros(c.shape + (4,), dtype="uint8")
    out[c == 0] = [120, 120, 120, 90]    # unknown (grey)
    out[c == 2] = [94, 234, 255, 230]    # new water candidate (cyan)
    out[c == 3] = [37, 99, 235, 190]     # persistent water (deep blue)
    return out


def _gray_rgba(db_arr_u8):
    out = np.zeros(db_arr_u8.shape + (4,), dtype="uint8")
    out[..., 0] = out[..., 1] = out[..., 2] = db_arr_u8
    out[..., 3] = np.where(db_arr_u8 > 0, 255, 0)
    return out


def run_hazard(run_id: str, pre_scene_id: str | None = None, post_scene_id: str | None = None) -> dict:
    run = _run(run_id)
    s = _scenario(run["scenario_id"])
    zs = list(db.zones.find({"scenario_id": s["scenario_id"]}))
    db.hazard.delete_many({"run_id": run_id})
    if s["synthetic"]:
        for z in zs:
            db.hazard.insert_one({"run_id": run_id, "zone_id": z["zone_id"], "flood_pct": z["override_indicators"]["F"],
                                  "valid_fraction": 1.0, "method": "synthetic value from scenario manifest",
                                  "synthetic": True})
        summary = {"sensor": "synthetic", "zones": len(zs),
                   "note": "F values are synthetic scenario inputs from the manifest, not measured from imagery."}
        db.runs.update_one({"run_id": run_id}, {"$set": {"hazard": summary}})
        return summary | {"per_zone_flood_pct": {z["zone_id"]: z["override_indicators"]["F"] for z in zs}}
    grid = _grid(s)
    scenes = {sc["id"]: sc for sc in sar.search_scenes(s["bbox"], s["hazard"]["search_range"])}
    if pre_scene_id not in scenes or post_scene_id not in scenes:
        raise ValueError(f"scene ids must come from search_sar results; got {pre_scene_id}, {post_scene_id}")
    pre, post = scenes[pre_scene_id], scenes[post_scene_id]
    if pre["datetime"] >= post["datetime"]:
        raise ValueError("pre scene must be earlier than post scene")
    res = sar.flood_change(pre, post, grid, s["hazard"]["water_db"], s["hazard"]["drop_db"])
    cls = res["classes"]
    os.makedirs(os.path.join(RUN_DIR, run_id), exist_ok=True)
    np.save(os.path.join(RUN_DIR, run_id, "classes.npy"), cls)
    per_zone = []
    for z in zs:
        w = z["window"]
        c = cls[w["row0"]:w["row1"], w["col0"]:w["col1"]]
        valid = int((c != 0).sum())
        rec = {"run_id": run_id, "zone_id": z["zone_id"], "valid_fraction": valid / c.size,
               "flood_pct": 100.0 * int((c == 2).sum()) / valid if valid else None,
               "new_water_m2": float((c == 2).sum() * 400), "persistent_water_m2": float((c == 3).sum() * 400),
               "unknown_m2": float((c == 0).sum() * 400), "method": "Sentinel-1 RTC VV change detection",
               "water_db": s["hazard"]["water_db"], "drop_db": s["hazard"]["drop_db"],
               "pre_scene": pre_scene_id, "post_scene": post_scene_id, "synthetic": False}
        db.hazard.insert_one(rec)
        per_zone.append(rec)

    def to_u8(dbv):
        x = np.nan_to_num(np.clip((dbv + 25) / 25, 0, 1) * 254 + 1, nan=0)
        return x.astype("uint8")
    overlays = {"classes": _png_overlay(run_id, "classes", cls, grid, _classes_rgba),
                "pre": _png_overlay(run_id, "pre", to_u8(res["db_pre"]), grid, _gray_rgba),
                "post": _png_overlay(run_id, "post", to_u8(res["db_post"]), grid, _gray_rgba)}
    summary = res["stats"] | {"overlays": overlays, "pre_datetime": pre["datetime"], "post_datetime": post["datetime"],
                              "relative_orbit": [pre["relative_orbit"], post["relative_orbit"]]}
    db.runs.update_one({"run_id": run_id}, {"$set": {"hazard": summary}})
    top = sorted([p for p in per_zone if p["flood_pct"] is not None], key=lambda p: -p["flood_pct"])[:5]
    return {**{k: v for k, v in summary.items() if k != "overlays"},
            "top_zones_by_flood_pct": [{"zone_id": p["zone_id"], "flood_pct": round(p["flood_pct"], 2)} for p in top]}


# ----------------------------------------------------------------------------- exposure
def run_exposure(run_id: str) -> dict:
    run = _run(run_id)
    s = _scenario(run["scenario_id"])
    zs = list(db.zones.find({"scenario_id": s["scenario_id"]}))
    db.exposure.delete_many({"run_id": run_id})
    if s["synthetic"]:
        for z in zs:
            db.exposure.insert_one({"run_id": run_id, "zone_id": z["zone_id"], "pop_exposed_est": z["synthetic_pop_exposed_est"],
                                    "synthetic": True, "infra": None})
        summary = {"synthetic": True, "pop_exposed_total_est": sum(z["synthetic_pop_exposed_est"] for z in zs),
                   "note": "Synthetic exposure values from the scenario manifest; no WorldPop/OSM overlay for synthetic scenarios."}
        db.runs.update_one({"run_id": run_id}, {"$set": {"exposure": summary}})
        return summary | {"per_zone": {z["zone_id"]: {"pop_exposed_est": z["synthetic_pop_exposed_est"],
                                                      "X_infrastructure_disruption_score_0_100": z["override_indicators"]["X"],
                                                      "X_reason": z["override_indicators"]["X_reason"]}
                                       for z in zs}}
    path = os.path.join(RUN_DIR, run_id, "classes.npy")
    if not os.path.exists(path):
        raise ValueError("run_hazard must succeed before run_exposure")
    cls = np.load(path)
    grid = _grid(s)
    pop, meta = exposure.population_grid(grid)
    feats = osm.fetch_features(s["bbox"])
    infra = exposure.infrastructure(grid, cls, zs, feats)
    tot = 0.0
    for z in zs:
        p = exposure.zone_population(pop, cls, z["window"])
        tot += p["pop_exposed_est"]
        db.exposure.insert_one({"run_id": run_id, "zone_id": z["zone_id"], **p, "infra": infra[z["zone_id"]],
                                "pop_source": meta["source"], "synthetic": False})
    summary = {"population_meta": meta, "pop_exposed_total_est": round(tot), "osm_source": feats["source"]}
    db.runs.update_one({"run_id": run_id}, {"$set": {"exposure": summary}})
    return summary


# ----------------------------------------------------------------------------- reports & claims
def list_reports(sid: str) -> list[dict]:
    return [{k: r.get(k) for k in ("report_id", "source_id", "kind", "chars", "extracted", "file")}
            for r in db.reports.find({"scenario_id": sid}).sort("source_id", 1)]


def extract_report(sid: str, report_id: str, focus: str | None = None) -> dict:
    s = _scenario(sid)
    rep = db.reports.find_one({"report_id": report_id, "scenario_id": sid})
    if not rep:
        raise ValueError(f"unknown report {report_id}")
    if rep.get("extracted"):
        claims = list(db.claims.find({"report_id": report_id}))
        return {"report_id": report_id, "cached": True, "claims": [_claim_brief(c) for c in claims]}
    text = reports.load_text(rep["path"])
    if rep["kind"] == "official" and not focus:
        focus = "impacts in or around the scenario area; keep district/state totals at that level"
    kws = ["vijayawada", "ntr", "budameru", "krishna", "singh nagar"] if sid == "vijayawada_2024" else None
    out = reports.extract_claims(text, focus, kws)
    inserted = []
    for i, c in enumerate(out["claims"], 1):
        geo = reports.geolocate(c["location_text"], c["admin_level"], s["gazetteer"])
        doc = {"claim_id": f"{rep['source_id']}-c{i}", "scenario_id": sid, "report_id": report_id,
               "source_id": rep["source_id"], "source_kind": rep["kind"], "model_output": dict(c),
               "incident_type": c["incident_type"], "reported_count": c["reported_count"],
               "access_status": c["access_status"], "location_text": c["location_text"],
               "evidence_excerpt": c["evidence_excerpt"], "validation_flags": c["validation_flags"],
               "geolocation": geo, "zone_id": geo["zone_id"], "review_status": "unreviewed",
               "verification_status": "unverified", "duplicate_group": None, "created_at": now(),
               "extraction": {"model": llm.MODEL, "provider": llm.PROVIDER, "request_id": out["request_id"]}}
        db.claims.insert_one(doc)
        inserted.append(doc)
    db.reports.update_one({"report_id": report_id}, {"$set": {"extracted": True, "extracted_at": now(), "usage": out["usage"],
                                                             "condensed": out["condensed"], "chars_sent": out["chars_sent"]}})
    audit(sid, "report_extracted", "report_agent", {"report_id": report_id, "claims": len(inserted)})
    return {"report_id": report_id, "cached": False, "usage": out["usage"], "claims": [_claim_brief(c) for c in inserted]}


def _claim_brief(c):
    return {"claim_id": c["claim_id"], "incident_type": c["incident_type"], "location_text": c["location_text"],
            "zone_id": c["zone_id"], "geolocation_status": c["geolocation"]["status"],
            "reported_count": c["reported_count"], "access_status": c["access_status"],
            "flags": c["validation_flags"], "excerpt": c["evidence_excerpt"][:200],
            "duplicate_group": c.get("duplicate_group"), "review_status": c.get("review_status")}


def list_claims(sid: str) -> list[dict]:
    return [_claim_brief(c) for c in db.claims.find({"scenario_id": sid}).sort("claim_id", 1)]


def group_duplicates(sid: str, claim_ids: list[str], rationale: str) -> dict:
    found = db.claims.count_documents({"scenario_id": sid, "claim_id": {"$in": claim_ids}})
    if found != len(claim_ids) or len(claim_ids) < 2:
        raise ValueError("need >=2 existing claim ids")
    gid = "dup-" + "-".join(sorted(claim_ids))[:60]
    db.claims.update_many({"scenario_id": sid, "claim_id": {"$in": claim_ids}},
                          {"$set": {"duplicate_group": gid, "duplicate_rationale": rationale}})
    audit(sid, "duplicates_grouped", "report_agent", {"claims": claim_ids, "rationale": rationale})
    return {"duplicate_group": gid, "claims": claim_ids, "note": "claims kept separate; counts are not merged"}


def review_claim(sid: str, claim_id: str, decision: str, rationale: str, actor: str, zone_id: str | None = None) -> dict:
    c = db.claims.find_one({"scenario_id": sid, "claim_id": claim_id})
    if not c:
        raise ValueError("unknown claim")
    upd = {"review_status": decision, "review": {"by": actor, "rationale": rationale, "at": now()}}
    if decision == "confirmed":
        upd["verification_status"] = "human_confirmed"
    if zone_id:
        upd["zone_id"] = zone_id
        upd["geolocation_override"] = {"zone_id": zone_id, "by": actor, "at": now()}
    db.claims.update_one({"_id": c["_id"]}, {"$set": upd})
    audit(sid, "claim_reviewed", actor, {"claim_id": claim_id, "decision": decision, "rationale": rationale,
                                         "prior_status": c.get("review_status"), "zone_override": zone_id})
    return _claim_brief(db.claims.find_one({"_id": c["_id"]}))


# ----------------------------------------------------------------------------- fusion & ranking
def rank_run(run_id: str) -> dict:
    run = _run(run_id)
    s = _scenario(run["scenario_id"])
    cfg = s["scoring"]
    hz = {h["zone_id"]: h for h in db.hazard.find({"run_id": run_id})}
    ex = {e["zone_id"]: e for e in db.exposure.find({"run_id": run_id})}
    claims = list(db.claims.find({"scenario_id": s["scenario_id"]}))
    out = []
    for z in db.zones.find({"scenario_id": s["scenario_id"]}):
        zc = [c for c in claims if c.get("zone_id") == z["zone_id"]]
        a = scoring.assess_zone(z, hz.get(z["zone_id"]), ex.get(z["zone_id"]),
                                (ex.get(z["zone_id"]) or {}).get("infra"), zc, cfg)
        a["evidence"] = {"hazard": clean(hz.get(z["zone_id"])), "exposure": clean(ex.get(z["zone_id"])),
                         "claims": [_claim_brief(c) for c in zc]}
        out.append(a)
    ranked = scoring.rank(out)
    db.rankings.delete_many({"run_id": run_id})
    for a in ranked:
        db.rankings.insert_one(a | {"run_id": run_id, "scenario_id": s["scenario_id"], "created_at": now()})
    unresolved = db.claims.count_documents({"scenario_id": s["scenario_id"], "zone_id": None,
                                            "geolocation.status": {"$in": ["unresolved", "ambiguous"]}})
    summary = {"indicator_legend": scoring.INDICATOR_LEGEND, "policy": {k: cfg.get(k) for k in (
                   "weights", "pop_norm", "silent_f_threshold", "conflict_f_max", "response_score_min", "verification_score_min")},
               "zones": len(ranked), "unresolved_claims": unresolved,
               "queues": {q: [a["zone_id"] for a in ranked if a["queue"] == q]
                          for q in ("response_review", "verification", "monitor")},
               "conflict_zones": [a["zone_id"] for a in ranked if a["conflicts"]],
               "silent_zones": [a["zone_id"] for a in ranked if a["silent_zone"]],
               "top": [{"zone_id": a["zone_id"], "label": a["label"], "queue": a["queue"],
                        "score": [a["score_low"], a["score_high"]], "confidence": a["confidence"]} for a in ranked[:6]]}
    db.runs.update_one({"run_id": run_id}, {"$set": {"ranking_summary": summary}})
    return summary


def zone_evidence(run_id: str, zone_id: str) -> dict:
    r = db.rankings.find_one({"run_id": run_id, "zone_id": zone_id})
    if not r:
        raise ValueError("no ranking for that zone in this run")
    return clean(r) | {"indicator_legend": scoring.INDICATOR_LEGEND}


# ----------------------------------------------------------------------------- verification
def create_verification_task(sid: str, run_id: str, zone_id: str, reason: str, questions: list[str]) -> dict:
    r = db.rankings.find_one({"run_id": run_id, "zone_id": zone_id})
    if not r:
        raise ValueError("zone not ranked in this run")
    if not r.get("needs_verification"):
        raise ValueError("zone does not meet verification criteria (conflict, silent zone or unverified life-safety)")
    key = f"{sid}:{zone_id}:open"
    if db.tasks.find_one({"dedupe_key": key}):
        return clean(db.tasks.find_one({"dedupe_key": key})) | {"deduplicated": True}
    t = {"task_id": f"task_{uuid.uuid4().hex[:8]}", "scenario_id": sid, "run_id": run_id, "zone_id": zone_id,
         "zone_label": r["label"], "reason": reason, "questions": questions[:5], "status": "pending_approval",
         "dedupe_key": key, "created_at": now(), "created_by": "verification_agent", "call": None}
    db.tasks.insert_one(t)
    audit(sid, "verification_task_created", "verification_agent", {"task_id": t["task_id"], "zone_id": zone_id})
    return clean(t)


def verification_reasons(r: dict) -> list[str]:
    out = []
    if r.get("life_safety") and any(c.get("review_status") != "confirmed" for c in (r.get("evidence") or {}).get("claims", [])):
        out.append("UNVERIFIED LIFE-SAFETY CLAIM (trapped people / medical emergency) - highest verification priority")
    if r.get("conflicts"):
        out.append("CONFLICT between reports and imagery: " + "; ".join(r["conflicts"]))
    if r.get("silent_zone"):
        out.append("SILENT ZONE: high candidate flood extent but no incident reports")
    return out


def ensure_life_safety_tasks(sid: str, run_id: str) -> list[dict]:
    """Deterministic guard run after the verification agent: every unverified life-safety zone gets a task."""
    created = []
    for r in db.rankings.find({"run_id": run_id, "life_safety": True, "needs_verification": True}):
        if db.tasks.find_one({"dedupe_key": f"{sid}:{r['zone_id']}:open"}):
            continue
        t = create_verification_task(sid, run_id, r["zone_id"], "Unverified life-safety report (guard-created: agent did not create one)",
                                     [f"Are people currently unable to leave their homes near {r['label']}?",
                                      "Is there water in the streets there now?", "Roughly how many people need help?"])
        db.tasks.update_one({"task_id": t["task_id"]}, {"$set": {"created_by": "system_guard"}})
        created.append(t)
    return created


# ----------------------------------------------------------------------------- evaluation
def evaluate_run(run_id: str) -> dict:
    run = _run(run_id)
    s = _scenario(run["scenario_id"])
    ranked = list(db.rankings.find({"run_id": run_id}).sort("overall_rank", 1))
    pred = [a["zone_id"] for a in ranked]
    ref_doc = db.reference_ranks.find_one({"scenario_id": s["scenario_id"]}, sort=[("created_at", -1)])
    ref = (ref_doc or {}).get("order") or s["references"].get("reference_ranks")
    ref_src = "operator-entered" if ref_doc else ("manifest (synthetic)" if ref else None)
    res = {"run_id": run_id, "reference_ranks_source": ref_src,
           "pixel_metrics": None, "pixel_reference_note": s["references"].get("pixel_reference_note")}
    if ref:
        res["spearman"] = evaluation.spearman(ref, pred)
        res["top_k"] = evaluation.top_k_overlap(ref, pred, min(3, len(ref)))
    else:
        res["spearman"] = None
        res["ranking_note"] = "No independent reference ranking yet: an operator can enter one before viewing scores."
    # Ablation: imagery/exposure only (I removed) vs multimodal
    cfg = s["scoring"]
    w_no_i = {**cfg["weights"], "I": 0.0}
    abl = []
    for a in ranked:
        ind = dict(a["indicators"]); ind["I"] = 0.0
        sc = scoring.score(ind, w_no_i)
        abl.append((a["zone_id"], sc["score_low"], sc["score_high"]))
    image_only = [z for z, lo, hi in sorted(abl, key=lambda t: (-t[1], -t[2]))]
    multimodal = [a["zone_id"] for a in sorted(ranked, key=lambda a: (-a["score_low"], -a["score_high"]))]
    res["ablation"] = {"image_only_order": image_only, "multimodal_score_order": multimodal,
                       "rank_changes": {z: image_only.index(z) - multimodal.index(z) for z in multimodal
                                        if image_only.index(z) != multimodal.index(z)},
                       "spearman_image_only_vs_multimodal": evaluation.spearman(multimodal, image_only)}
    db.evaluations.replace_one({"run_id": run_id}, res | {"created_at": now()}, upsert=True)
    return res


def compare_runs(run_id: str, base_run_id: str) -> dict:
    cur = {r["zone_id"]: r for r in db.rankings.find({"run_id": run_id})}
    base = {r["zone_id"]: r for r in db.rankings.find({"run_id": base_run_id})}
    diff = []
    for zid, r in cur.items():
        b = base.get(zid)
        if not b:
            continue
        if (b["overall_rank"], b["score_low"], b["score_high"], b["queue"]) != (r["overall_rank"], r["score_low"], r["score_high"], r["queue"]):
            diff.append({"zone_id": zid, "label": r["label"], "rank": [b["overall_rank"], r["overall_rank"]],
                         "score": [[b["score_low"], b["score_high"]], [r["score_low"], r["score_high"]]],
                         "queue": [b["queue"], r["queue"]], "I": [b["indicators"]["I"], r["indicators"]["I"]],
                         "confidence": [b["confidence"], r["confidence"]]})
    return {"run_id": run_id, "base_run_id": base_run_id, "changes": sorted(diff, key=lambda d: d["rank"][1])}


# ----------------------------------------------------------------------------- export
def export_rows(run_id: str, min_confidence: str = "low") -> list[dict]:
    s = _scenario(_run(run_id)["scenario_id"])
    zones_geo = {z["zone_id"]: z["geometry"] for z in db.zones.find({"scenario_id": s["scenario_id"]})}
    rows = []
    for a in db.rankings.find({"run_id": run_id}).sort("overall_rank", 1):
        if CONF_ORDER[a["confidence"]] < CONF_ORDER[min_confidence]:
            continue
        ind = a["indicators"]
        rows.append({
            "scenario": s["scenario_id"], "synthetic": s["synthetic"], "run_id": run_id, "zone": a["zone_id"],
            "label": a["label"], "rank": a["overall_rank"], "queue": a["queue"], "queue_rank": a["queue_rank"],
            "score_low": a["score_low"], "score_high": a["score_high"], "confidence": a["confidence"],
            "F_flood_pct": ind["F"], "P_pop": ind["P"], "I_incident": ind["I"], "X_infra": ind["X"],
            "life_safety": a["life_safety"], "needs_verification": a["needs_verification"],
            "conflict": "; ".join(a["conflicts"]), "silent_zone": a["silent_zone"],
            "claim_ids": ",".join(a["claim_ids"]), "weight_version": a["weight_version"],
            "uncertainty": "; ".join(a["confidence_reasons"]),
            "hazard_source": "synthetic" if s["synthetic"] else "independent Sentinel-1 detection (not official)",
            "exported_at": now().isoformat(), "geometry": zones_geo.get(a["zone_id"]),
        })
    return rows
