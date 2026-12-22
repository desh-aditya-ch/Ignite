"""Live multi-agent run (real Claude calls). Usage: test_agents.py <scenario_id> [--fresh]"""
import json
import os
import sys
import time

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
from app import pipeline  # noqa: E402
from app.agents.orchestrator import run_orchestrated  # noqa: E402
from app.db import db, ensure_indexes  # noqa: E402

ensure_indexes()
sid = sys.argv[1]
if "--fresh" in sys.argv:
    for c in ("claims", "tasks", "briefs"):
        db[c].delete_many({"scenario_id": sid})
    db.reports.update_many({"scenario_id": sid}, {"$set": {"extracted": False}})
pipeline.seed_scenario(sid)
run = pipeline.create_run(sid, "full", "test_agents")
t0 = time.time()
run_orchestrated(run["run_id"])
r = db.runs.find_one({"run_id": run["run_id"]})
print(f"status={r['status']} secs={time.time()-t0:.0f} completed={r.get('completed_agents')} error={r.get('error')}")
print("usage:", json.dumps(r.get("usage")))
for e in db.events.find({"run_id": run["run_id"]}).sort("seq", 1):
    d = e["data"]
    if e["kind"] in ("tool_call",):
        print(f"[{e['agent']}] CALL {d['tool']} {json.dumps(d['input'])[:160]}")
    elif e["kind"] == "tool_result":
        print(f"[{e['agent']}] RESULT {d['tool']} ok={d['ok']} {(d.get('error') or '')[:200]}")
    elif e["kind"] == "finish":
        print(f"[{e['agent']}] FINISH unsupported={d['unsupported_numbers']}\n   " + d["text"][:900].replace("\n", "\n   "))
    elif e["kind"] == "error":
        print(f"[{e['agent']}] ERROR {d}")
print("RUN_ID", run["run_id"])
