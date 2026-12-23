"""Field outputs for a finished prediction run.

- field_brief: an operator brief built only from the run's own numbers (no model writes free text), translated to Telugu by Sarvam.
- plan_calls: verification call tasks for high-danger zones that have no ground report yet. Calls still need operator approval.
- dry_control: the same area on a dry-season date, so flood and dry results can be compared side by side.
"""
import uuid
from concurrent.futures import ThreadPoolExecutor
from datetime import date

from . import aoi
from .db import audit, clean, db, now
from .services import translate

RED, YELLOW = 50, 30  # same bands as the results page (ui.tsx DANGER)


def _danger(r: dict) -> int:
    return round((r["score_low"] + r["score_high"]) / 2)


def _level(pct: int) -> str:
    return "red" if pct >= RED else "yellow" if pct >= YELLOW else "green"


def _zone_rows(run_id: str) -> list[dict]:
    rows = []
    for r in db.rankings.find({"run_id": run_id}):
        ev = r.get("evidence") or {}
        pct = _danger(r)
        rows.append({"zone_id": r["zone_id"], "label": r["label"], "pct": pct, "level": _level(pct),
                     "life_safety": r.get("life_safety", False),
                     "water_km2": ((ev.get("hazard") or {}).get("new_water_m2") or 0) / 1e6,
                     "people": (ev.get("exposure") or {}).get("pop_exposed_est")})
    return sorted(rows, key=lambda z: -z["pct"])


def _place(s: dict) -> str:
    parts = s["name"].split(" - ", 1)
    return (parts[1] if len(parts) > 1 else parts[0]).split(",")[0]


def _fmt_day(iso: str | None) -> str:
    return date.fromisoformat(iso[:10]).strftime("%d %b %Y").lstrip("0") if iso else "unknown"


def _people(n) -> str:
    return f"about {round(n):,} people" if n else "no people estimated"


def _english_brief(run: dict, s: dict, zones: list[dict]) -> str:
    hz = run.get("hazard") or {}
    area_km2 = (hz.get("pixels") or 0) * 400 / 1e6
    water = (hz.get("new_water_m2") or 0) / 1e6
    share = f" ({water / area_km2 * 100:.1f}% of the area)" if area_km2 else ""
    exposed = (run.get("exposure") or {}).get("pop_exposed_total_est")
    lines = [
        f"TerraGuard flood brief: {_place(s)}, flood date {_fmt_day(s.get('event_date'))}.",
        f"Source: Sentinel-1 radar images of {_fmt_day(hz.get('pre_datetime'))} and {_fmt_day(hz.get('post_datetime'))}. "
        "This is an independent estimate, not an official flood map.",
        "",
        "SITUATION",
        f"New flood water: {water:.2f} square kilometres{share}. {_people(exposed).capitalize()} live on it.",
    ]
    groups = [("red", "RESPOND FIRST (high danger)"), ("yellow", "VERIFY ON THE GROUND (moderate danger)"), ("green", "MONITOR (low danger)")]
    for level, title in groups:
        sel = [z for z in zones if z["level"] == level]
        if not sel:
            continue
        lines += ["", title]
        for z in sel:
            lines.append(f"- {z['label']} (zone {z['zone_id']}): danger {z['pct']} out of 100, "
                         f"{z['water_km2']:.2f} square kilometres of new water, {_people(z['people'])}.")
    lines += ["", "NEXT STEP"]
    if any(z["level"] == "red" for z in zones):
        lines.append("No field reports have been received yet. Before sending teams, confirm by phone the places marked high danger.")
    elif any(z["level"] == "yellow" for z in zones):
        lines.append("No zone is high danger. Check the moderate zones by phone.")
    else:
        lines.append("All zones are low danger. No response is needed now; check again after the next satellite pass.")
    return "\n".join(lines)


def _translate_lines(text: str, language: str) -> str:
    """Translate line by line so headings and list items keep their layout (Sarvam joins lines otherwise)."""
    lines = text.split("\n")
    with ThreadPoolExecutor(max_workers=4) as pool:
        out = list(pool.map(lambda ln: translate.translate(ln, language).strip() if ln.strip() else "", lines))
    return "\n".join(("- " + o.lstrip("-• ").strip()) if ln.startswith("- ") else o for ln, o in zip(lines, out))


def field_brief(run_id: str, language: str = "te-IN") -> list[dict]:
    run = db.runs.find_one({"run_id": run_id})
    if not run or not db.rankings.find_one({"run_id": run_id}):
        raise ValueError("run has no ranking yet")
    s = db.scenarios.find_one({"scenario_id": run["scenario_id"]})
    text = _english_brief(run, s, _zone_rows(run_id))
    doc = {"run_id": run_id, "scenario_id": s["scenario_id"], "language": "en-IN", "text": text, "created_at": now(), "by": "template"}
    db.briefs.delete_many({"run_id": run_id})
    db.briefs.insert_one(dict(doc))
    if language and language != "en-IN":
        db.briefs.insert_one(doc | {"language": language, "text": _translate_lines(text, language), "translated_by": "sarvam"})
    audit(s["scenario_id"], "field_brief_created", "operator", {"run_id": run_id, "language": language})
    return [clean(b) for b in db.briefs.find({"run_id": run_id})]


def plan_calls(run_id: str) -> dict:
    run = db.runs.find_one({"run_id": run_id})
    if not run or not db.rankings.find_one({"run_id": run_id}):
        raise ValueError("run has no ranking yet")
    sid = run["scenario_id"]
    made, skipped = [], []
    for z in _zone_rows(run_id):
        if z["level"] != "red" and not z["life_safety"]:
            continue
        key = f"{sid}:{z['zone_id']}:open"
        existing = db.tasks.find_one({"dedupe_key": key})
        if existing:
            skipped.append(existing["task_id"])
            continue
        zone = db.zones.find_one({"scenario_id": sid, "zone_id": z["zone_id"]}) or {}
        near = (zone.get("localities") or [z["label"]])[0]
        t = {"task_id": f"task_{uuid.uuid4().hex[:8]}", "scenario_id": sid, "run_id": run_id, "zone_id": z["zone_id"],
             "zone_label": z["label"],
             "reason": f"High danger ({z['pct']} out of 100) from radar water and population, and no ground report yet.",
             "questions": [f"Is there water in the streets near {near} now?",
                           "Is the water rising, steady or going down?",
                           "Are any people unable to leave their homes? Roughly how many?"],
             "status": "pending_approval", "dedupe_key": key, "created_at": now(), "created_by": "results_page", "call": None}
        db.tasks.insert_one(t)
        made.append(t["task_id"])
    audit(sid, "call_plan_created", "operator", {"run_id": run_id, "created": made})
    return {"created": made, "existing": skipped}


def dry_date_for(event_date: str) -> str:
    """Mid-April is the driest part of the year in Andhra Pradesh, before the monsoon."""
    d = date.fromisoformat(event_date)
    year = d.year if d >= date(d.year, 6, 1) else d.year - 1
    return f"{year}-04-15"


def _status(sid: str | None) -> dict | None:
    if not sid:
        return None
    r = db.runs.find_one({"scenario_id": sid}, sort=[("created_at", -1)])
    return {"scenario_id": sid, "run_id": r and r["run_id"], "status": r and r["status"],
            "progress": r and r.get("progress"), "error": r and r.get("error")}


def control_info(sid: str) -> dict:
    s = db.scenarios.find_one({"scenario_id": sid})
    if not s:
        raise ValueError("unknown scenario")
    c = s.get("dry_control") or {}
    return {"suggested_date": dry_date_for(s["event_date"]), "date": c.get("date"), "control": _status(c.get("scenario_id"))}


def start_control(sid: str, event_date: str | None = None) -> dict:
    s = db.scenarios.find_one({"scenario_id": sid})
    if not s:
        raise ValueError("unknown scenario")
    d = event_date or dry_date_for(s["event_date"])
    if d == s["event_date"][:10]:
        raise ValueError("pick a date other than the flood date")
    old = s.get("dry_control") or {}
    if old.get("date") == d:
        st = _status(old.get("scenario_id"))
        if st and st["status"] in ("completed", "queued", "running"):
            return {"scenario_id": old["scenario_id"], "run_id": st["run_id"], "reused": True}
    out = aoi.create(s["bbox"], d, label=_place(s))
    db.scenarios.update_one({"scenario_id": sid}, {"$set": {"dry_control": {"scenario_id": out["scenario_id"], "date": d}}})
    audit(sid, "dry_control_started", "operator", {"control": out["scenario_id"], "date": d})
    return out
