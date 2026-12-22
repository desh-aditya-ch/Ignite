"""Deterministic pipeline end-to-end on both scenarios (no agents yet): seed -> hazard -> exposure -> extract -> rank -> eval."""
import json
import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
from app import pipeline  # noqa: E402
from app.db import db, ensure_indexes  # noqa: E402

ensure_indexes()
which = sys.argv[1]
for coll in ("scenarios", "zones", "reports", "claims", "runs", "hazard", "exposure", "rankings", "tasks", "evaluations"):
    db[coll].delete_many({"scenario_id": which} if coll not in ("hazard", "exposure") else {})
s = pipeline.seed_scenario(which, force=True)
print("seeded", s["scenario_id"], "zones:", db.zones.count_documents({"scenario_id": which}), "reports:", len(pipeline.list_reports(which)))
run = pipeline.create_run(which, "full", "test")
rid = run["run_id"]
if which == "vijayawada_2024":
    print(json.dumps(pipeline.run_hazard(rid, "S1A_IW_GRDH_1SDV_20240820T003107_20240820T003132_055289_06BD9B_rtc",
                                         "S1A_IW_GRDH_1SDV_20240901T003107_20240901T003132_055464_06C415_rtc"), default=str)[:700])
else:
    print(pipeline.run_hazard(rid))
print(json.dumps(pipeline.run_exposure(rid), default=str)[:400])
for r in pipeline.list_reports(which):
    if r["kind"] == "official":
        continue
    out = pipeline.extract_report(which, r["report_id"])
    for c in out["claims"]:
        print(f"  {c['claim_id']:40} {c['incident_type']:18} zone={c['zone_id']} geo={c['geolocation_status']} count={c['reported_count']} flags={c['flags']}")
print(json.dumps(pipeline.rank_run(rid), indent=1)[:2500])
print(json.dumps(pipeline.evaluate_run(rid), indent=1, default=str)[:1500])
db.runs.update_one({"run_id": rid}, {"$set": {"status": "completed", "trigger": "deterministic test (no agents)"}})
