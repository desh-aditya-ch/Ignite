"""Orchestrator agent: an LLM agent (Groq) whose tools are the specialist agents.

It plans the run, delegates, reads each specialist's report and decides the next step. Deterministic
guards prevent out-of-order work (e.g. ranking before hazard) regardless of what the model asks for.
"""
from __future__ import annotations

import traceback

from .. import pipeline
from ..db import audit, db, now
from .base import Agent, Cancelled, RunContext, Tool
from .specialists import COMMON, SPECIALISTS

PREREQ = {"exposure": ["hazard"], "ranking": ["hazard", "exposure"], "verification": ["ranking"],
          "evaluation": ["ranking"], "briefing": ["ranking"]}


def _done(run_id):
    return set((db.runs.find_one({"run_id": run_id}) or {}).get("completed_agents", []))


def make_delegate(ctx: RunContext, key: str):
    def call(instructions: str):
        missing = [p for p in PREREQ.get(key, []) if p not in _done(ctx.run_id)]
        if missing:
            raise ValueError(f"cannot run {key} before {missing}")
        res = SPECIALISTS[key](ctx).run(instructions, ctx)
        if key == "verification":
            guard = pipeline.ensure_life_safety_tasks(ctx.scenario_id, ctx.run_id)
            if guard:
                ctx.event("orchestrator", "guard", {"message": "verification agent missed unverified life-safety zone(s); tasks created by system guard",
                                                     "zones": [t["zone_id"] for t in guard]})
                res["text"] += "\n[SYSTEM GUARD] The agent missed life-safety zone(s) " + ", ".join(t["zone_id"] for t in guard) + "; tasks were created automatically."
        if res["status"] in ("ok", "failed_validation"):
            db.runs.update_one({"run_id": ctx.run_id}, {"$addToSet": {"completed_agents": key}})
        if res["status"] == "failed_validation":
            db.runs.update_one({"run_id": ctx.run_id}, {"$addToSet": {"validation_failures": key}})
        return {"agent": key, "status": res["status"], "report": res["text"][:2500],
                "unsupported_numbers_flagged": res.get("unsupported_numbers", []), "fact_errors": res.get("fact_errors", [])}
    return call


ORCH_SYSTEM = COMMON + """
Role: Orchestrator of the TerraGuard multi-agent system. You coordinate specialist agents; you do not compute anything yourself.
Specialists (call each through its delegate tool with clear instructions):
- hazard: finds imagery and maps candidate flood water
- exposure: population and critical-infrastructure overlay (needs hazard)
- reports: extracts and geolocates incident-report claims (independent of imagery; can run any time)
- ranking: fuses everything into transparent priority scores and two worklists (needs hazard + exposure; run after reports)
- verification: drafts verification tasks for conflict/silent/unverified life-safety zones (needs ranking)
- evaluation: metrics and ablation (needs ranking)
- briefing: writes and translates the operator brief (needs ranking; run last)
For a full run use all seven in a sensible order. For an update run (new evidence arrived) reuse what is valid: re-run reports, then ranking,
verification, evaluation and briefing. If a specialist fails, decide whether to retry once or continue and record the gap.
Never invent formulas, thresholds, data or report contents in your instructions: specialists have their own tools and fixed methods.
If a specialist returns status failed_validation, its narrative is unreliable: retry it once with "use only your tool results".
End with a short operator-facing summary: top response-review zones, verification needs, and key limitations."""


def run_orchestrated(run_id: str):
    run = db.runs.find_one({"run_id": run_id})
    ctx = RunContext(run_id=run_id, scenario_id=run["scenario_id"])
    db.runs.update_one({"run_id": run_id}, {"$set": {"status": "running", "started_at": now()}})
    s = db.scenarios.find_one({"scenario_id": run["scenario_id"]})
    try:
        tools = [Tool(f"delegate_{k}", f"Run the {k} specialist agent with the given instructions and return its report.",
                      {"instructions": {"type": "string"}}, make_delegate(ctx, k)) for k in SPECIALISTS]
        tools.append(Tool("run_status", "Which specialists have completed in this run.", {},
                          lambda: {"completed": sorted(_done(run_id))}, required=[]))
        orch = Agent("orchestrator", "Orchestrator", ORCH_SYSTEM, tools, effort="low", max_steps=24)
        if run["mode"] == "update" and run.get("parent_run_id"):
            parent = run["parent_run_id"]
            _copy_layers(parent, run_id)
            task = (f"Update run for scenario '{s['name']}' (id {s['scenario_id']}, synthetic={s['synthetic']}). New evidence: {run.get('trigger')}. "
                    f"Hazard and exposure layers were reused from run {parent} (already marked complete). Re-run reports, ranking, verification, evaluation and briefing.")
            db.runs.update_one({"run_id": run_id}, {"$addToSet": {"completed_agents": {"$each": ["hazard", "exposure"]}}})
        else:
            task = (f"Full analysis run for scenario '{s['name']}' (id {s['scenario_id']}, synthetic={s['synthetic']}). "
                    f"Event: {s['event_summary']} Event date: {s['event_date']}. AOI bbox (lon/lat): {s['bbox']}.")
        res = orch.run(task, ctx)
        # Completeness guard: the orchestrator plans freely, but every required specialist must have run.
        order = ["hazard", "exposure", "reports", "ranking", "verification", "evaluation", "briefing"]
        missing = [k for k in order if k not in _done(run_id)]
        if missing:
            ctx.event("orchestrator", "guard", {"message": f"orchestrator finished without {missing}; running them in order", "agents": missing})
            for k in missing:
                try:
                    out = make_delegate(ctx, k)(f"Complete the {k} step for this run (the orchestrator did not schedule it).")
                    res["text"] += f"\n[SYSTEM GUARD] {k} ran after the orchestrator finished: {out['status']}."
                except Exception as e:  # noqa: BLE001
                    ctx.event("orchestrator", "error", {"message": f"guard could not run {k}: {e}"[:500]})
        db.runs.update_one({"run_id": run_id}, {"$set": {"status": "completed", "finished_at": now(), "summary": res["text"]}})
        audit(run["scenario_id"], "run_completed", "orchestrator", {"run_id": run_id})
    except Cancelled:
        db.runs.update_one({"run_id": run_id}, {"$set": {"status": "cancelled", "finished_at": now()}})
        ctx.event("orchestrator", "error", {"message": "run cancelled by operator"})
    except Exception as e:  # noqa: BLE001
        traceback.print_exc()
        db.runs.update_one({"run_id": run_id}, {"$set": {"status": "failed", "finished_at": now(), "error": f"{type(e).__name__}: {e}"[:1000]}})
        ctx.event("orchestrator", "error", {"message": f"{type(e).__name__}: {e}"[:1000]})


def _copy_layers(parent: str, run_id: str):
    import os
    import shutil
    p = db.runs.find_one({"run_id": parent})
    for coll in ("hazard", "exposure"):
        db[coll].delete_many({"run_id": run_id})
        for d in db[coll].find({"run_id": parent}):
            d.pop("_id"); d["run_id"] = run_id
            db[coll].insert_one(d)
    db.runs.update_one({"run_id": run_id}, {"$set": {"hazard": p.get("hazard"), "exposure": p.get("exposure")}})
    src = os.path.join(pipeline.RUN_DIR, parent)
    if os.path.isdir(src):
        shutil.copytree(src, os.path.join(pipeline.RUN_DIR, run_id), dirs_exist_ok=True)
