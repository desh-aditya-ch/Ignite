"""Operator copilot: a read-only LLM agent (Groq) that answers questions about a run using tools only."""
from __future__ import annotations

from .. import pipeline
from ..db import clean, db
from ..services import scoring
from .base import Agent, RunContext, Tool
from .specialists import COMMON


def copilot_answer(run_id: str, question: str, history: list[dict]) -> dict:
    run = db.runs.find_one({"run_id": run_id})
    if not run:
        raise ValueError("unknown run")
    sid = run["scenario_id"]
    ctx = RunContext(run_id=run_id, scenario_id=sid)

    def ranking():
        return [{"rank": r["overall_rank"], "zone": r["zone_id"], "label": r["label"], "queue": r["queue"],
                 "score": [r["score_low"], r["score_high"]], "confidence": r["confidence"], "indicators": r["indicators"],
                 "conflicts": r["conflicts"], "silent": r["silent_zone"]} for r in db.rankings.find({"run_id": run_id}).sort("overall_rank", 1)]
    tools = [
        Tool("get_ranking", "All zones in rank order with score interval, queue, confidence and indicators (see legend).", {},
             lambda: {"indicator_legend": scoring.INDICATOR_LEGEND, "zones": ranking()}, required=[]),
        Tool("get_zone_evidence", "Full evidence package for one zone.", {"zone_id": {"type": "string"}},
             lambda zone_id: pipeline.zone_evidence(run_id, zone_id)),
        Tool("get_claims", "All extracted report claims.", {}, lambda: pipeline.list_claims(sid), required=[]),
        Tool("get_tasks", "Verification tasks and their status/results.", {},
             lambda: [clean(t) for t in db.tasks.find({"scenario_id": sid})], required=[]),
        Tool("get_run_summary", "Hazard/exposure summaries, scenario limitations and evaluation for this run.", {},
             lambda: {"hazard": {k: v for k, v in (run.get("hazard") or {}).items() if k != "overlays"},
                      "exposure": run.get("exposure"), "summary": run.get("summary"),
                      "evaluation": clean(db.evaluations.find_one({"run_id": run_id})),
                      "limitations": (db.scenarios.find_one({"scenario_id": sid}) or {}).get("limitations")}, required=[]),
    ]
    convo = "\n".join(f"{m['role'].upper()}: {m['content']}" for m in history[-8:])
    task = (f"Previous conversation:\n{convo}\n\n" if convo else "") + f"Operator question: {question}"
    agent = Agent("copilot", "Operator Copilot", COMMON + """
Role: Operator Copilot. Answer the operator's question about this run briefly (under 150 words) using your tools.
You are read-only: you cannot change scores, approve tasks or contact anyone; tell the operator which button to use instead.""",
                  tools, effort="low", max_steps=8)
    ctx.run_id = run_id
    res = agent.run(task, ctx)
    return {"answer": res["text"], "unsupported_numbers": res.get("unsupported_numbers", [])}
