"""Flask API for TerraGuard AI. Run: python -m app.server  (port 5000)."""
from __future__ import annotations

import csv
import io
import json
import threading
import uuid

from flask import Flask, Response, abort, jsonify, request, send_from_directory
from flask_cors import CORS

from . import config, llm, pipeline
from .agents.base import safe_thread
from .agents.copilot import copilot_answer
from .agents.orchestrator import run_orchestrated
from .db import audit, clean, db, ensure_indexes, now
from .services import messaging, translate, voice

app = Flask(__name__)
CORS(app, origins=[o.strip() for o in (config.FRONTEND_ORIGIN or "").split(",") if o.strip()])
ensure_indexes()
# Run threads do not survive a restart: mark anything left queued/running as interrupted.
db.runs.update_many({"status": {"$in": ["queued", "running"]}},
                    {"$set": {"status": "interrupted", "finished_at": now(), "error": "server restarted during run"}})
_seed_lock = threading.Lock()


def err(msg, code=400):
    return jsonify({"error": msg}), code


@app.errorhandler(ValueError)
def _value_error(e):
    return err(str(e), 400)


# --------------------------------------------------------------------- health & scenarios
@app.get("/api/health")
def health():
    ok = db.command("ping").get("ok") == 1.0
    return jsonify({"mongo": ok, "model": llm.MODEL, "provider": llm.PROVIDER, "live_actions_enabled": voice.live_enabled(),
                    "verifier_agent_configured": bool(config.env("ELEVENLABS_VERIFIER_AGENT_ID"))})


@app.get("/api/scenarios")
def scenarios():
    out = []
    for sid in pipeline.list_manifests():
        m = pipeline.load_manifest(sid)
        s = db.scenarios.find_one({"scenario_id": sid}, {"_id": 0, "scenario_id": 1})
        last = db.runs.find_one({"scenario_id": sid}, sort=[("created_at", -1)])
        out.append({"scenario_id": sid, "name": m["name"], "kind": m["kind"], "synthetic": m["synthetic"],
                    "event_date": m["event_date"], "event_summary": m["event_summary"], "bbox": m["bbox"],
                    "seeded": bool(s), "latest_run": clean(last) if last else None})
    return jsonify(out)


@app.post("/api/scenarios/<sid>/seed")
def seed(sid):
    with _seed_lock:
        return jsonify(pipeline.seed_scenario(sid, force=request.args.get("force") == "1") | {"gazetteer": None, "assets": None})


@app.get("/api/scenarios/<sid>")
def scenario(sid):
    s = db.scenarios.find_one({"scenario_id": sid})
    if not s:
        abort(404)
    zones = [{"type": "Feature", "geometry": z["geometry"],
              "properties": {"zone_id": z["zone_id"], "label": z["label"], "localities": z.get("localities", [])[:8]}}
             for z in db.zones.find({"scenario_id": sid})]
    s = clean(s)
    s.pop("gazetteer", None)
    assets = s.pop("assets", None) or {}
    s["assets"] = {k: [{"name": a.get("name"), "lon": a["lon"], "lat": a["lat"], "kind": a.get("amenity")} for a in v]
                   for k, v in assets.items()}
    s["zones"] = {"type": "FeatureCollection", "features": zones}
    return jsonify(s)


# --------------------------------------------------------------------- reports & claims
@app.get("/api/scenarios/<sid>/reports")
def reports_list(sid):
    return jsonify([clean(r) | {"path": None} for r in db.reports.find({"scenario_id": sid}).sort("source_id", 1)])


@app.post("/api/scenarios/<sid>/reports")
def reports_add(sid):
    b = request.get_json(force=True)
    text = (b.get("text") or "").strip()
    if not text or len(text) > 20000:
        return err("text required (max 20000 chars)")
    src = "OP-" + uuid.uuid4().hex[:6]
    return jsonify(pipeline.add_report_text(sid, text, src, kind="operator"))


@app.get("/api/scenarios/<sid>/claims")
def claims(sid):
    return jsonify([clean(c) for c in db.claims.find({"scenario_id": sid}).sort("claim_id", 1)])


@app.post("/api/scenarios/<sid>/claims/<cid>/review")
def claim_review(sid, cid):
    b = request.get_json(force=True)
    if b.get("decision") not in ("confirmed", "rejected", "needs_info"):
        return err("decision must be confirmed|rejected|needs_info")
    if not (b.get("rationale") or "").strip():
        return err("rationale required")
    return jsonify(pipeline.review_claim(sid, cid, b["decision"], b["rationale"], b.get("actor") or "operator", b.get("zone_id")))


# --------------------------------------------------------------------- runs
@app.post("/api/scenarios/<sid>/runs")
def start_run(sid):
    b = request.get_json(silent=True) or {}
    if not db.scenarios.find_one({"scenario_id": sid}):
        pipeline.seed_scenario(sid)
    if db.runs.find_one({"scenario_id": sid, "status": {"$in": ["queued", "running"]}}):
        return err("a run is already in progress for this scenario", 409)
    mode = b.get("mode", "full")
    parent = None
    if mode == "update":
        last = db.runs.find_one({"scenario_id": sid, "status": "completed"}, sort=[("created_at", -1)])
        if not last:
            return err("no completed run to update")
        parent = last["run_id"]
    run = pipeline.create_run(sid, mode, b.get("trigger") or "operator", parent)
    safe_thread(run_orchestrated, run["run_id"])
    return jsonify(run), 202


@app.get("/api/scenarios/<sid>/runs")
def list_runs(sid):
    out = []
    for r in db.runs.find({"scenario_id": sid}).sort("created_at", -1).limit(30):
        r = clean(r)
        r["has_rankings"] = db.rankings.count_documents({"run_id": r["run_id"]}, limit=1) > 0
        out.append(r)
    return jsonify(out)


@app.get("/api/runs/<rid>")
def get_run(rid):
    r = db.runs.find_one({"run_id": rid})
    if not r:
        abort(404)
    return jsonify(clean(r))


@app.get("/api/runs/<rid>/events")
def run_events(rid):
    after = int(request.args.get("after", 0))
    ev = db.events.find({"run_id": rid, "seq": {"$gt": after}}).sort("seq", 1).limit(500)
    return jsonify([clean(e) for e in ev])


@app.post("/api/runs/<rid>/cancel")
def cancel(rid):
    db.runs.update_one({"run_id": rid}, {"$set": {"cancel": True}})
    return jsonify({"ok": True})


@app.get("/api/runs/<rid>/rankings")
def rankings(rid):
    return jsonify([clean(r) for r in db.rankings.find({"run_id": rid}, {"evidence": 0}).sort("overall_rank", 1)])


@app.get("/api/runs/<rid>/zones/<zid>")
def zone(rid, zid):
    return jsonify(pipeline.zone_evidence(rid, zid))


@app.get("/api/runs/<rid>/evaluation")
def evaluation(rid):
    e = db.evaluations.find_one({"run_id": rid})
    return jsonify(clean(e) if e else pipeline.evaluate_run(rid))


@app.get("/api/runs/<rid>/compare")
def compare(rid):
    r = db.runs.find_one({"run_id": rid})
    if not r or not r.get("parent_run_id"):
        return jsonify({"changes": [], "note": "no parent run"})
    return jsonify(pipeline.compare_runs(rid, r["parent_run_id"]))


@app.get("/api/runs/<rid>/brief")
def brief(rid):
    return jsonify([clean(b) for b in db.briefs.find({"run_id": rid})])


@app.post("/api/scenarios/<sid>/reference-ranks")
def reference_ranks(sid):
    b = request.get_json(force=True)
    order = b.get("order") or []
    zones = {z["zone_id"] for z in db.zones.find({"scenario_id": sid})}
    if len(order) < 2 or any(z not in zones for z in order) or len(set(order)) != len(order):
        return err("order must be >=2 distinct zone ids of this scenario")
    db.reference_ranks.insert_one({"scenario_id": sid, "order": order, "by": b.get("actor") or "operator", "created_at": now()})
    audit(sid, "reference_ranks_entered", b.get("actor") or "operator", {"order": order})
    return jsonify({"ok": True})


@app.get("/api/runs/<rid>/export.<fmt>")
def export(rid, fmt):
    rows = pipeline.export_rows(rid, request.args.get("min_confidence", "low"))
    if fmt == "geojson":
        fc = {"type": "FeatureCollection", "features": [
            {"type": "Feature", "geometry": r.pop("geometry"), "properties": r} for r in rows]}
        return Response(json.dumps(fc), mimetype="application/geo+json",
                        headers={"Content-Disposition": f"attachment; filename=terraguard_{rid}.geojson"})
    if fmt == "csv":
        buf = io.StringIO()
        if rows:
            w = csv.DictWriter(buf, fieldnames=[k for k in rows[0] if k != "geometry"], extrasaction="ignore")
            w.writeheader(); w.writerows(rows)
        return Response(buf.getvalue(), mimetype="text/csv",
                        headers={"Content-Disposition": f"attachment; filename=terraguard_{rid}.csv"})
    abort(404)


@app.get("/api/overlays/<path:fn>")
def overlay(fn):
    return send_from_directory(config.OVERLAY_DIR, fn, max_age=3600)


@app.get("/api/scenarios/<sid>/audit")
def audit_log(sid):
    return jsonify([clean(a) for a in db.audit.find({"scenario_id": sid}).sort("ts", -1).limit(200)])


# --------------------------------------------------------------------- verification tasks & voice
@app.get("/api/scenarios/<sid>/tasks")
def tasks(sid):
    return jsonify([clean(t) for t in db.tasks.find({"scenario_id": sid}).sort("created_at", -1)])


@app.post("/api/tasks/<tid>/approve")
def approve_task(tid):
    """Operator approval. Places a real call only if LIVE_ACTIONS_ENABLED=true and confirm_live_call is true."""
    b = request.get_json(force=True)
    t = db.tasks.find_one({"task_id": tid})
    if not t or t["status"] not in ("pending_approval", "no_response"):
        return err("task not pending approval")
    actor = b.get("actor") or "operator"
    if not b.get("confirm_live_call"):
        return err("confirm_live_call must be true")
    if not voice.live_enabled():
        return err("live calls disabled on this server (LIVE_ACTIONS_ENABLED=false); use manual result entry", 403)
    to = config.env("CALL_TO_NUMBER")
    zone_doc = db.zones.find_one({"scenario_id": t["scenario_id"], "zone_id": t["zone_id"]}) or {}
    locality = (zone_doc.get("localities") or [t["zone_label"]])[0]
    dyn = {"greeting": f"Namaste, this is the TerraGuard flood desk checking conditions near {locality}.",
           "zone": t["zone_label"], "locality": locality, "questions": " | ".join(t["questions"])}
    res = voice.place_call(to, dyn, language=b.get("language"))
    status = "calling" if res.get("success") else "call_failed"
    db.tasks.update_one({"_id": t["_id"]}, {"$set": {"status": status, "approved_by": actor, "approved_at": now(),
                                                     "call": {k: res.get(k) for k in ("success", "message", "conversation_id", "callSid", "http_status", "agent_id")}}})
    audit(t["scenario_id"], "verification_call_approved", actor, {"task_id": tid, "result": status})
    return jsonify(clean(db.tasks.find_one({"_id": t["_id"]})))


def _ingest_task_result(t, text: str, source_kind: str):
    sid = t["scenario_id"]
    src = f"VERIFY-{t['task_id']}"
    header = f"Verification result for {t['zone_label']} (zone {t['zone_id']}). Locality context: {t['zone_label']}.\n"
    rep = pipeline.add_report_text(sid, header + text, src, kind=source_kind)
    out = pipeline.extract_report(sid, rep["report_id"])
    for c in db.claims.find({"report_id": rep["report_id"]}):
        if c.get("zone_id") is None:  # the call was about this zone; record the operator-known location
            db.claims.update_one({"_id": c["_id"]}, {"$set": {"zone_id": t["zone_id"], "geolocation.status": "task_zone"}})
    db.claims.update_many({"report_id": rep["report_id"]}, {"$set": {"verification_status": "verification_call"}})
    db.tasks.update_one({"_id": t["_id"]}, {"$set": {"status": "result_received", "result_report_id": rep["report_id"],
                                                     "result_text": text, "closed_at": now()}})
    return out


@app.post("/api/tasks/<tid>/poll")
def poll_task(tid):
    t = db.tasks.find_one({"task_id": tid})
    if not t or not (t.get("call") or {}).get("conversation_id"):
        return err("task has no call")
    conv = voice.get_conversation(t["call"]["conversation_id"])
    db.tasks.update_one({"_id": t["_id"]}, {"$set": {"call.conversation": conv}})
    if conv["status"] in ("done", "failed") and t["status"] == "calling":
        contact_spoke = any(m["role"] == "user" and (m["message"] or "").strip() for m in conv["transcript"])
        if conv["status"] == "done" and contact_spoke:
            _ingest_task_result(t, voice.transcript_text(conv), "voice_call")
        else:  # unanswered, hung up, or only the agent spoke: no evidence; operator may retry or enter a manual result
            db.tasks.update_one({"_id": t["_id"]}, {"$set": {"status": "no_response"}})
            audit(t["scenario_id"], "verification_call_no_response", "system", {"task_id": tid, "call_status": conv["status"]})
    return jsonify(clean(db.tasks.find_one({"_id": t["_id"]})))


@app.post("/api/tasks/<tid>/manual-result")
def manual_result(tid):
    b = request.get_json(force=True)
    t = db.tasks.find_one({"task_id": tid})
    text = (b.get("text") or "").strip()
    if not t or t["status"] in ("result_received",):
        return err("task not open")
    if not text:
        return err("text required")
    out = _ingest_task_result(t, text, "operator_verification")
    audit(t["scenario_id"], "verification_result_entered", b.get("actor") or "operator", {"task_id": tid})
    return jsonify({"task": clean(db.tasks.find_one({"_id": t["_id"]})), "extraction": out})


# --------------------------------------------------------------------- copilot, translate, whatsapp
@app.post("/api/runs/<rid>/copilot")
def copilot(rid):
    b = request.get_json(force=True)
    q = (b.get("message") or "").strip()
    if not q:
        return err("message required")
    return jsonify(copilot_answer(rid, q[:2000], b.get("history") or []))


@app.post("/api/translate")
def translate_ep():
    b = request.get_json(force=True)
    return jsonify({"text": translate.translate(b.get("text", "")[:4000], b.get("target", "te-IN"))})


@app.post("/api/runs/<rid>/whatsapp")
def whatsapp(rid):
    b = request.get_json(force=True)
    if not b.get("confirm_send"):
        return err("confirm_send must be true")
    if not voice.live_enabled():
        return err("live messaging disabled on this server (LIVE_ACTIONS_ENABLED=false)", 403)
    br = db.briefs.find_one({"run_id": rid, "language": b.get("language", "en-IN")})
    if not br:
        return err("no brief in that language for this run")
    res = messaging.send_whatsapp(config.env("CALL_TO_NUMBER"), br["text"])
    db.messages.insert_one({"run_id": rid, "channel": "whatsapp", "language": br["language"], **res, "sent_at": now()})
    audit(db.runs.find_one({"run_id": rid})["scenario_id"], "whatsapp_sent", b.get("actor") or "operator", res)
    return jsonify(res)


if __name__ == "__main__":
    app.run(host="127.0.0.1", port=int(config.env("PORT") or 5000), debug=False, threaded=True)
