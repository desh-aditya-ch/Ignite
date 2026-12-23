"""Danger alerts from verification answers.

When a local contact's answers report danger (people trapped, injured, needing rescue), an alert is raised for the
disaster control room. Two kinds of evidence, both shown to the operator with the contact's own words:
  1. claims the report agent extracted with a checked quote, of a life-safety type;
  2. danger words in the contact's own lines (English or Telugu), as a backup if extraction misses them;
  3. a "yes" to the voice agent's danger question ("Is anyone trapped?" -> "Yes, one person"). Contacts often
     confirm rather than repeat the words, so this check pairs each danger question with the reply that follows it.
Checks 2 and 3 need no AI, so an alarm still goes off when the AI model is rate-limited or misses the answer.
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


# Words in the voice agent's question that make it a life-safety question.
DANGER_QUESTION = ["trapped", "stuck", "unable to leave", "can't leave", "cannot leave", "injured", "hurt",
                   "చిక్కుకు", "విడిచి వెళ్లలేక", "వెళ్లలేక", "బయటకు రాలే", "గాయ"]
# Replies: "yes" forms (Telugu, Hindi, English) and a stated count mean yes; "no" forms mean no.
YES = ["అవును", "అవునండి", "ఉన్నారు", "ఉన్నాం", "ఉన్నాండి", "ఉన్నారండి", "ఉంది", "ఉన్నాయి", "హా", "మెంబర్", "మంది",
       "ఒకరు", "ఇద్దరు", "ముగ్గురు", "నలుగురు", "ఐదుగురు", "వన్", "టూ", "త్రీ",
       "yes", "yeah", "haan", "ha ", "member", "people", "person", "one", "two", "three", "four", "five"]
NO = ["లేదు", "లేదండి", "లేరు", "లేరండి", "ఎవరూ", "no ", "no,", "no.", "nobody", "nahi", "నహీ"]
RISING_Q = ["పెరుగు", "rising", "rise"]


def _turns(text: str) -> list[tuple[str, str]]:
    out = []
    for ln in text.splitlines():
        if ln.startswith("Caller:"):
            out.append(("agent", ln.split(":", 1)[1].strip()))
        elif ln.startswith("Local contact:"):
            out.append(("contact", ln.split(":", 1)[1].strip()))
    return out


def _is_yes(reply: str) -> bool:
    r = " " + reply.lower().strip() + " "
    if any(n in r for n in NO) and not any(ch.isdigit() for ch in r):
        return False
    return reply.strip().startswith(("ఆ", "హా")) or any(y in r for y in YES) or any(ch.isdigit() for ch in r)


def _confirmed_danger(text: str) -> list[tuple[str, str]]:
    """(question, reply) pairs where the contact said yes to a life-safety question."""
    turns, hits = _turns(text), []
    for i, (role, line) in enumerate(turns):
        if role != "agent" or not any(w in line.lower() for w in DANGER_QUESTION):
            continue
        reply = next((l for r, l in turns[i + 1:] if r == "contact"), None)
        if reply and _is_yes(reply):
            hits.append((line, reply))
    return hits


def _water_rising(text: str) -> bool:
    turns = _turns(text)
    for i, (role, line) in enumerate(turns):
        if role == "contact" and any(w in line.lower() for w in RISING_Q) and not any(n in " " + line.lower() + " " for n in NO):
            return True
    return False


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


def check(task: dict, text: str, claims: list[dict], call_id: str | None = None) -> dict | None:
    """Raise a danger alert for this answer. With call_id, later checks of the same call (the instant
    word check at hang-up, then the AI reading) add their reasons to that call's one alert."""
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
    for q, reply in _confirmed_danger(text):
        reasons.append("The contact said yes when asked if anyone is trapped or hurt")
        quotes.append(f"Asked: {q[:160]}  Answer: {reply}")
    if not reasons:
        return None
    if _water_rising(text):
        reasons.append("The contact says the water is still rising")
    uniq = []
    for q in sorted(dict.fromkeys(q.strip()[:300] for q in quotes if q.strip()), key=len, reverse=True):
        if not any(q in u for u in uniq):
            uniq.append(q)
    quotes = uniq
    prev = db.alerts.find_one({"task_id": task["task_id"], "call_id": call_id}) if call_id else None
    if prev:
        merged_r = list(dict.fromkeys(prev["reasons"] + reasons))
        merged_q = list(dict.fromkeys(prev["quotes"] + [q[:300] for q in quotes]))[:4]
        if merged_r != prev["reasons"] or merged_q != prev["quotes"]:
            db.alerts.update_one({"_id": prev["_id"]}, {"$set": {"reasons": merged_r, "quotes": merged_q}})
        return clean(db.alerts.find_one({"_id": prev["_id"]}))
    a = {"alert_id": f"alert_{uuid.uuid4().hex[:8]}", "scenario_id": task["scenario_id"], "task_id": task["task_id"],
         "zone_id": task["zone_id"], "zone_label": task["zone_label"], "reasons": list(dict.fromkeys(reasons)),
         "quotes": list(dict.fromkeys(q[:300] for q in quotes))[:4], "status": "active", "created_at": now(),
         "call_id": call_id}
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

