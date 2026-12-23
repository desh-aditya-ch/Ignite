"""Danger alerts from verification answers.

When a local contact's answers report danger (people trapped, injured, needing rescue), an alert is raised for the
disaster control room. Two kinds of evidence, both shown to the operator with the contact's own words:
  1. claims the report agent extracted with a checked quote, of a life-safety type;
  2. danger words in the contact's own lines (English or Telugu), as a backup if extraction misses them.
"""
import uuid
from difflib import SequenceMatcher

from .db import audit, clean, db, now

LIFE_SAFETY = {"trapped_people": "People trapped", "medical_emergency": "Medical emergency", "evacuation_needed": "Evacuation needed"}

DANGER_WORDS = [
    # English
    "trapped", "stuck", "drowning", "drowned", "injured", "dead", "died", "rescue", "on the roof", "rooftop",
    "can't get out", "cannot get out", "can't leave", "cannot leave", "help us", "emergency", "washed away",
    # Telugu
    "చిక్కుకు", "ఇరుక్కు", "మునిగిపో", "కొట్టుకుపో", "గాయ", "చనిపో", "మరణ", "కాపాడ", "రక్షించ",
    "సహాయం కావాలి", "బయటకు రాలేక", "బయటకు రాలే", "పైకప్పు", "ఎమర్జెన్సీ", "ప్రాణాపాయ",
]


def _contact_lines(text: str) -> list[str]:
    lines = [ln.split(":", 1)[1].strip() for ln in text.splitlines() if ln.startswith("Local contact:")]
    return lines or [ln.strip() for ln in text.splitlines() if ln.strip() and not ln.startswith(("Caller:", "Verification result for"))]


def _agent_lines(text: str) -> list[str]:
    return [ln.split(":", 1)[1].strip() for ln in text.splitlines() if ln.startswith("Caller:")]


def _covers(quote: str, line: str) -> float:
    """Share of the quote found as one block in the line (tolerates small spelling differences elsewhere)."""
    q = quote.strip()
    if not q or not line:
        return 0.0
    m = SequenceMatcher(None, q, line, autojunk=False).find_longest_match(0, len(q), 0, len(line))
    return m.size / len(q)


def _from_contact(quote: str, text: str) -> bool:
    """A claim counts only if its quote comes from the contact, not from the voice agent's own question."""
    contact = max((_covers(quote, ln) for ln in _contact_lines(text)), default=0.0)
    agent = max((_covers(quote, ln) for ln in _agent_lines(text)), default=0.0)
    return contact >= 0.6 and contact >= agent


def check(task: dict, text: str, claims: list[dict]) -> dict | None:
    reasons, quotes = [], []
    for c in claims:
        if c.get("incident_type") in LIFE_SAFETY and _from_contact(c.get("excerpt") or "", text):
            n = c.get("reported_count")
            reasons.append(LIFE_SAFETY[c["incident_type"]] + (f", {n} reported" if n else ""))
            if c.get("excerpt"):
                quotes.append(c["excerpt"])
    words = []
    for line in _contact_lines(text):
        low = line.lower()
        hit = [w for w in DANGER_WORDS if w in low]
        if hit:
            words += hit
            quotes.append(line)
    if words:
        reasons.append("Danger words in the contact's answer: " + ", ".join(dict.fromkeys(words)))
    if not reasons:
        return None
    uniq = []
    for q in sorted(dict.fromkeys(q.strip()[:300] for q in quotes if q.strip()), key=len, reverse=True):
        if not any(q in u for u in uniq):
            uniq.append(q)
    quotes = uniq
    a = {"alert_id": f"alert_{uuid.uuid4().hex[:8]}", "scenario_id": task["scenario_id"], "task_id": task["task_id"],
         "zone_id": task["zone_id"], "zone_label": task["zone_label"], "reasons": list(dict.fromkeys(reasons)),
         "quotes": list(dict.fromkeys(q[:300] for q in quotes))[:4], "status": "active", "created_at": now()}
    db.alerts.insert_one(a)
    audit(task["scenario_id"], "danger_alert_raised", "system", {"alert_id": a["alert_id"], "zone_id": task["zone_id"], "reasons": a["reasons"]})
    return clean(a)


def active(sid: str) -> list[dict]:
    return [clean(a) for a in db.alerts.find({"scenario_id": sid, "status": "active"}).sort("created_at", -1)]


def acknowledge(alert_id: str, actor: str) -> dict:
    a = db.alerts.find_one({"alert_id": alert_id})
    if not a:
        raise ValueError("unknown alert")
    db.alerts.update_one({"_id": a["_id"]}, {"$set": {"status": "acknowledged", "acknowledged_by": actor, "acknowledged_at": now()}})
    audit(a["scenario_id"], "danger_alert_acknowledged", actor, {"alert_id": alert_id})
    return clean(db.alerts.find_one({"_id": a["_id"]}))

