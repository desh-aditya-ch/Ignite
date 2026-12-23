"""ElevenLabs outbound verification calls (via the Twilio number linked in ElevenLabs).

Endpoints checked against the ElevenLabs API reference (2026-12-23):
  POST /v1/convai/twilio/outbound-call  {agent_id, agent_phone_number_id, to_number, conversation_initiation_client_data}
       -> {success, message, conversation_id, callSid}
  GET  /v1/convai/conversations/{id}    -> {status: initiated|in-progress|processing|done|failed, transcript[{role, message,
       time_in_call_secs}], metadata{call_duration_secs, ...}, analysis{transcript_summary, ...}}
Auth header `xi-api-key` (verified live by scripts/check_services.py).
Live calls are only placed when LIVE_ACTIONS_ENABLED=true AND an operator approves the task in the UI.

Two accounts: "primary" (ELEVENLABS_API_KEY, ELEVENLABS_VERIFIER_AGENT_ID, ELEVENLABS_PHONE_NUMBER_ID) and an optional
"backup" (ELEVENLABS_BACKUP_API_KEY, ELEVENLABS_BACKUP_AGENT_ID, ELEVENLABS_BACKUP_PHONE_NUMBER_ID). A call goes through
the primary account; only if that account is out of credits is the same call placed through the backup. The account that
placed a call is stored with it, because its transcript can only be read with that account's key.
"""
from __future__ import annotations

import re

import requests

from .. import config

BASE = "https://api.elevenlabs.io/v1/convai"


def _account(name: str = "primary") -> dict | None:
    if name == "backup":
        a = {"key": config.env("ELEVENLABS_BACKUP_API_KEY"), "agent_id": config.env("ELEVENLABS_BACKUP_AGENT_ID"),
             "phone_id": config.env("ELEVENLABS_BACKUP_PHONE_NUMBER_ID")}
    else:
        a = {"key": config.env("ELEVENLABS_API_KEY"),
             "agent_id": config.env("ELEVENLABS_VERIFIER_AGENT_ID") or config.env("ELEVENLABS_AGENT_ID"),
             "phone_id": config.env("ELEVENLABS_PHONE_NUMBER_ID")}
    return a if all(a.values()) else None


def _h(name: str = "primary"):
    a = _account(name) or {"key": config.env("ELEVENLABS_API_KEY")}
    return {"xi-api-key": a["key"], "Content-Type": "application/json"}


def _out_of_credits(status: int, text: str) -> bool:
    t = text.lower()
    return status in (401, 402, 429) and any(w in t for w in ("quota", "credit", "insufficient", "limit", "payment", "subscription"))


def live_enabled() -> bool:
    return (config.env("LIVE_ACTIONS_ENABLED", "false") or "").lower() == "true"


def normalise_number(raw: str) -> str:
    digits = re.sub(r"[^\d+]", "", raw or "")
    if digits.startswith("+"):
        return digits
    cc = config.env("DEFAULT_COUNTRY_CODE", "+91")
    return cc + digits.lstrip("0")


def place_call(to_number: str, dynamic_variables: dict, first_message: str | None = None, language: str | None = None) -> dict:
    out = _place(to_number, dynamic_variables, first_message, language, "primary")
    if not out.get("success") and out.get("out_of_credits") and _account("backup"):
        out = _place(to_number, dynamic_variables, first_message, language, "backup") | {"primary_error": out.get("detail") or out.get("message")}
    return out


def _place(to_number: str, dynamic_variables: dict, first_message: str | None, language: str | None, account: str) -> dict:
    acc = _account(account)
    if not acc:
        return {"success": False, "message": f"ElevenLabs {account} account is not configured", "account": account}
    agent_id = acc["agent_id"]
    client_data: dict = {"dynamic_variables": dynamic_variables}
    override = {}
    if first_message:
        override["first_message"] = first_message
    if language:
        override["language"] = language
    if override:
        client_data["conversation_config_override"] = {"agent": override}
    body = {"agent_id": agent_id, "agent_phone_number_id": acc["phone_id"],
            "to_number": normalise_number(to_number), "conversation_initiation_client_data": client_data}
    r = requests.post(f"{BASE}/twilio/outbound-call", headers=_h(account), json=body, timeout=30)
    out = {"http_status": r.status_code}
    try:
        out |= r.json()
    except ValueError:
        out["raw"] = r.text[:500]
    out["agent_id"] = agent_id
    out["account"] = account
    out["out_of_credits"] = (not r.ok or not out.get("success")) and _out_of_credits(r.status_code if not r.ok else 402, r.text)
    return out


def get_conversation(conversation_id: str, account: str = "primary") -> dict:
    r = requests.get(f"{BASE}/conversations/{conversation_id}", headers=_h(account), timeout=30)
    r.raise_for_status()
    d = r.json()
    return {"status": d.get("status"),
            "transcript": [{"role": t.get("role"), "message": t.get("message"), "t": t.get("time_in_call_secs")}
                           for t in d.get("transcript", []) if t.get("message")],
            "duration_secs": (d.get("metadata") or {}).get("call_duration_secs"),
            "call_result": ((d.get("metadata") or {}).get("phone_call") or {}).get("call_result"),
            "summary": (d.get("analysis") or {}).get("transcript_summary")}


def transcript_text(conv: dict) -> str:
    return "\n".join(f"{'Caller' if t['role'] == 'agent' else 'Local contact'}: {t['message']}" for t in conv["transcript"])
