"""ElevenLabs outbound verification calls (via the Twilio number linked in ElevenLabs).

Endpoints checked against the ElevenLabs API reference (2026-12-23):
  POST /v1/convai/twilio/outbound-call  {agent_id, agent_phone_number_id, to_number, conversation_initiation_client_data}
       -> {success, message, conversation_id, callSid}
  GET  /v1/convai/conversations/{id}    -> {status: initiated|in-progress|processing|done|failed, transcript[{role, message,
       time_in_call_secs}], metadata{call_duration_secs, ...}, analysis{transcript_summary, ...}}
Auth header `xi-api-key` (verified live by scripts/check_services.py).
Live calls are only placed when LIVE_ACTIONS_ENABLED=true AND an operator approves the task in the UI.
"""
from __future__ import annotations

import re

import requests

from .. import config

BASE = "https://api.elevenlabs.io/v1/convai"


def _h():
    return {"xi-api-key": config.env("ELEVENLABS_API_KEY"), "Content-Type": "application/json"}


def live_enabled() -> bool:
    return (config.env("LIVE_ACTIONS_ENABLED", "false") or "").lower() == "true"


def normalise_number(raw: str) -> str:
    digits = re.sub(r"[^\d+]", "", raw or "")
    if digits.startswith("+"):
        return digits
    cc = config.env("DEFAULT_COUNTRY_CODE", "+91")
    return cc + digits.lstrip("0")


def place_call(to_number: str, dynamic_variables: dict, first_message: str | None = None, language: str | None = None) -> dict:
    agent_id = config.env("ELEVENLABS_VERIFIER_AGENT_ID") or config.env("ELEVENLABS_AGENT_ID")
    client_data: dict = {"dynamic_variables": dynamic_variables}
    override = {}
    if first_message:
        override["first_message"] = first_message
    if language:
        override["language"] = language
    if override:
        client_data["conversation_config_override"] = {"agent": override}
    body = {"agent_id": agent_id, "agent_phone_number_id": config.env("ELEVENLABS_PHONE_NUMBER_ID"),
            "to_number": normalise_number(to_number), "conversation_initiation_client_data": client_data}
    r = requests.post(f"{BASE}/twilio/outbound-call", headers=_h(), json=body, timeout=30)
    out = {"http_status": r.status_code}
    try:
        out |= r.json()
    except ValueError:
        out["raw"] = r.text[:500]
    out["agent_id"] = agent_id
    return out


def get_conversation(conversation_id: str) -> dict:
    r = requests.get(f"{BASE}/conversations/{conversation_id}", headers=_h(), timeout=30)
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
