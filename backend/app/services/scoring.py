"""Transparent priority scoring (blueprint p.10-11). Deterministic; no LLM involved.

Priority = wF*F + wP*P + wI*I + wX*X, every indicator 0-100. Unknown indicators are NOT zero:
they contribute the full [0, 100] range, giving a score interval [score_low, score_high].
Confidence is computed separately from priority. Weights are demo policy, not validated guidance.
"""
from __future__ import annotations

DEFAULT_WEIGHTS = {"F": 0.25, "P": 0.30, "I": 0.30, "X": 0.15}
INDICATOR_LEGEND = {
    "F": "flood extent: % of the zone's valid area that is candidate new water (0-100)",
    "P": "population exposure: estimated people on candidate new water, normalised 0-100 (not a headcount)",
    "I": "incident urgency from report claims: 100 trapped/medical, 60 blocked/supply/evacuation, 20 flooding observed, 0 no impact; null = no reports",
    "X": "infrastructure/access disruption score 0-100 (health facilities, schools, major roads in water, or blocked access); NOT a count",
    "score_interval": "score = 0.25F + 0.30P + 0.30I + 0.15X. A score becomes an interval ONLY when an indicator is unknown (null): "
                      "the low end uses 0 and the high end uses 100 for that indicator. A known value of 0 (e.g. P=0) does NOT widen the interval.",
}

URGENCY = {  # incident_type -> I value (blueprint rubric)
    "trapped_people": 100, "medical_emergency": 100,
    "access_blocked": 60, "supply_shortage": 60, "evacuation_needed": 60,
    "flooding_observed": 20, "infrastructure_damage": 20, "other": 20,
    "no_impact_observed": 0,
}
WATER_CLAIMS = {"trapped_people", "flooding_observed", "access_blocked", "evacuation_needed"}


def indicator_I(claims: list[dict]) -> tuple[float | None, list[str]]:
    usable = [c for c in claims if c.get("review_status") != "rejected" and c.get("zone_id")]
    if not usable:
        return None, []
    best = max(usable, key=lambda c: URGENCY.get(c["incident_type"], 20))
    return float(URGENCY.get(best["incident_type"], 20)), [c["claim_id"] for c in usable]


def indicator_X(infra: dict | None, claims: list[dict], hazard_known: bool) -> tuple[float | None, str]:
    blocked = any(c.get("access_status") == "blocked" and c.get("review_status") != "rejected" for c in claims)
    geo, why = None, "hazard unknown"
    if infra is not None and hazard_known:
        road, health, schools = infra["road_overlap_m"], infra["health_in_or_adjacent"], infra["schools_in_or_adjacent"]
        if health or road >= 1000:
            geo, why = 80.0, f"severe: {len(health)} health facility(ies) in/adjacent to water, {road:.0f} m major road in water"
        elif road >= 300 or schools:
            geo, why = 70.0, f"substantial: {road:.0f} m major road in water, {len(schools)} school(s) in/adjacent"
        elif road > 0:
            geo, why = 40.0, f"moderate: {road:.0f} m major road in water"
        else:
            geo, why = 0.0, "no mapped health/school/major-road feature in candidate water (OSM is incomplete)"
    if blocked:
        if geo is None or geo < 80:
            return 80.0, (why + "; " if geo is not None else "") + "report states access blocked"
    return geo, why


def score(ind: dict, weights: dict) -> dict:
    lo = hi = 0.0
    contrib = {}
    for k, w in weights.items():
        v = ind.get(k)
        if v is None:
            contrib[k] = {"value": None, "weight": w, "low": 0.0, "high": round(100 * w, 2)}
            hi += 100 * w
        else:
            contrib[k] = {"value": round(v, 2), "weight": w, "low": round(v * w, 2), "high": round(v * w, 2)}
            lo += v * w
            hi += v * w
    return {"score_low": round(lo, 2), "score_high": round(hi, 2), "contributions": contrib}


def assess_zone(z: dict, hazard: dict | None, pop: dict | None, infra: dict | None, claims: list[dict], cfg: dict) -> dict:
    weights = cfg.get("weights", DEFAULT_WEIGHTS)
    coverage_ok = hazard is not None and hazard["valid_fraction"] >= cfg.get("coverage_gate", 0.8)
    F = hazard["flood_pct"] if coverage_ok else None
    P = None
    if pop is not None and pop.get("pop_exposed_est") is not None and coverage_ok:
        P = min(100.0, 100.0 * pop["pop_exposed_est"] / cfg["pop_norm"])
    if "override_indicators" in z:  # synthetic scenario: indicators given directly, clearly flagged
        o = z["override_indicators"]
        F, P = o.get("F"), o.get("P")
        X, x_why = o.get("X"), o.get("X_reason", "synthetic value")
    else:
        X, x_why = indicator_X(infra, claims, coverage_ok)
    I, claim_ids = indicator_I(claims)
    if "override_indicators" in z and z["override_indicators"].get("I_from_claims") is False:
        I = z["override_indicators"].get("I")
    ind = {"F": F, "P": P, "I": I, "X": X}
    s = score(ind, weights)

    usable = [c for c in claims if c.get("review_status") != "rejected"]
    water_claims = [c for c in usable if c["incident_type"] in WATER_CLAIMS]
    absence = [c for c in usable if c["incident_type"] == "no_impact_observed"]
    conflicts = []
    if F is not None and water_claims and F < cfg.get("conflict_f_max", 5):
        conflicts.append(f"{len(water_claims)} report claim(s) describe flooding/trapped/blocked access, "
                         f"but measured candidate new water is only {F:.1f}% of valid area")
    if F is not None and absence and F >= cfg.get("silent_f_threshold", 70):
        conflicts.append(f"report states no impact, but candidate new water is {F:.1f}%")
    silent = F is not None and F >= cfg.get("silent_f_threshold", 70) and I is None

    unknowns = [k for k, v in ind.items() if v is None]
    sources = {c.get("source_id") for c in usable}
    verified = any(c.get("review_status") == "confirmed" for c in usable)
    reasons = []
    if conflicts or len(unknowns) >= 2 or not coverage_ok:
        band = "low"
    elif unknowns or (usable and not verified and len(sources) < 2):
        band = "medium"
    else:
        band = "high"
    if not coverage_ok:
        reasons.append("hazard coverage gate failed or imagery missing")
    if unknowns:
        reasons.append("unknown indicator(s): " + ", ".join(unknowns))
    if usable and not verified:
        reasons.append(f"{len(usable)} unverified report claim(s) from {len(sources)} source(s)")
    if conflicts:
        reasons.append("unresolved disagreement between modalities")

    life_safety = I is not None and I >= 100
    # Blueprint p.10: a credible life-safety report overrides a low numeric score -> urgent human review,
    # even when it conflicts with imagery (the conflict is still flagged and a verification task is raised).
    if life_safety:
        queue = "response_review"
    elif conflicts or silent:
        queue = "verification"
    elif I is not None and s["score_low"] >= cfg.get("response_score_min", 40):
        queue = "response_review"
    elif I is None and s["score_high"] >= cfg.get("verification_score_min", 50):
        queue = "verification"
    else:
        queue = "monitor"

    return {
        "zone_id": z["zone_id"], "label": z["label"], "indicators": ind, **s,
        "x_reason": x_why, "claim_ids": claim_ids, "conflicts": conflicts, "silent_zone": silent,
        "life_safety": life_safety,
        "needs_verification": bool(conflicts or silent or (life_safety and not verified)),
        "confidence": band, "confidence_reasons": reasons,
        "queue": queue, "weights": weights, "weight_version": cfg.get("weight_version", "demo-v1"),
    }


def rank(assessments: list[dict]) -> list[dict]:
    resp = sorted([a for a in assessments if a["queue"] == "response_review"],
                  key=lambda a: (not a["life_safety"], -a["score_low"], -a["score_high"]))
    ver = sorted([a for a in assessments if a["queue"] == "verification"],
                 key=lambda a: (-a["score_high"], -a["score_low"]))
    mon = sorted([a for a in assessments if a["queue"] == "monitor"], key=lambda a: -a["score_high"])
    for lst in (resp, ver, mon):
        for i, a in enumerate(lst, 1):
            a["queue_rank"] = i
    ordered = resp + ver + mon
    for i, a in enumerate(ordered, 1):
        a["overall_rank"] = i
    return ordered
