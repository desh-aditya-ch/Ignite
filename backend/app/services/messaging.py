"""Twilio WhatsApp briefing (sandbox sender). Recipient must have joined the sandbox first.
Only sent when LIVE_ACTIONS_ENABLED=true and an operator presses Send in the UI."""
from __future__ import annotations

from twilio.rest import Client

from .. import config
from .voice import normalise_number


def send_whatsapp(to_number: str, body: str) -> dict:
    client = Client(config.env("TWILIO_SID"), config.env("TWILIO_TOKEN"))
    msg = client.messages.create(from_=config.env("TWILIO_FROM"), to="whatsapp:" + normalise_number(to_number), body=body[:1500])
    return {"sid": msg.sid, "status": msg.status}


def message_status(sid: str) -> dict:
    client = Client(config.env("TWILIO_SID"), config.env("TWILIO_TOKEN"))
    m = client.messages(sid).fetch()
    return {"sid": m.sid, "status": m.status, "error_code": m.error_code, "error_message": m.error_message}
