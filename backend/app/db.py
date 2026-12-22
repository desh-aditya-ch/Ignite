"""MongoDB access. Raw source evidence is never overwritten: claims/reviews are appended, audit is append-only."""
from datetime import datetime, timezone

from bson import ObjectId
from pymongo import ASCENDING, DESCENDING, MongoClient

from . import config

_client = MongoClient(config.MONGO_URI, serverSelectionTimeoutMS=5000, tz_aware=True)
db = _client[config.MONGO_DB]


def now():
    return datetime.now(timezone.utc)


def ensure_indexes():
    db.scenarios.create_index([("scenario_id", ASCENDING)], unique=True)
    db.zones.create_index([("scenario_id", ASCENDING), ("zone_id", ASCENDING)], unique=True)
    db.runs.create_index([("scenario_id", ASCENDING), ("created_at", DESCENDING)])
    db.events.create_index([("run_id", ASCENDING), ("seq", ASCENDING)])
    db.reports.create_index([("scenario_id", ASCENDING)])
    db.claims.create_index([("scenario_id", ASCENDING), ("zone_id", ASCENDING)])
    db.rankings.create_index([("run_id", ASCENDING), ("zone_id", ASCENDING)])
    db.tasks.create_index([("scenario_id", ASCENDING), ("status", ASCENDING)])
    db.tasks.create_index([("dedupe_key", ASCENDING)], unique=True, sparse=True)
    db.audit.create_index([("scenario_id", ASCENDING), ("ts", DESCENDING)])


def clean(doc):
    """Make Mongo documents JSON-serialisable."""
    if isinstance(doc, list):
        return [clean(d) for d in doc]
    if isinstance(doc, dict):
        return {k: clean(v) for k, v in doc.items() if k != "_id"} | (
            {"id": str(doc["_id"])} if "_id" in doc and "id" not in doc else {})
    if isinstance(doc, ObjectId):
        return str(doc)
    if isinstance(doc, datetime):
        return doc.isoformat()
    return doc


def audit(scenario_id: str, action: str, actor: str, detail: dict):
    db.audit.insert_one({"scenario_id": scenario_id, "action": action, "actor": actor,
                         "detail": detail, "ts": now()})
