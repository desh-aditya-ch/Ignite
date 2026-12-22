"""Live connectivity check for every external service. Read-only: no messages sent, no calls placed."""
import os
import sys

import requests
from dotenv import load_dotenv

load_dotenv(os.path.join(os.path.dirname(__file__), "..", ".env"))
results = {}


def check(name, fn):
    try:
        results[name] = ("OK", fn())
    except Exception as e:  # report every failure, never hide it
        results[name] = ("FAIL", f"{type(e).__name__}: {e}"[:300])


def mongo():
    from pymongo import MongoClient
    c = MongoClient(os.environ["MONGO_URI"], serverSelectionTimeoutMS=3000)
    return f"ping={c.admin.command('ping')['ok']} version={c.server_info()['version']}"


def claude():
    import anthropic
    client = anthropic.Anthropic()
    r = client.messages.create(
        model=os.environ["CLAUDE_MODEL"],
        max_tokens=64,
        output_config={"effort": "low"},
        messages=[{"role": "user", "content": "Reply with exactly: TERRAGUARD_OK"}],
    )
    text = "".join(b.text for b in r.content if b.type == "text")
    return f"model={r.model} stop={r.stop_reason} text={text.strip()!r}"


def twilio():
    r = requests.get(
        f"https://api.twilio.com/2010-04-01/Accounts/{os.environ['TWILIO_SID']}.json",
        auth=(os.environ["TWILIO_SID"], os.environ["TWILIO_TOKEN"]), timeout=20)
    r.raise_for_status()
    j = r.json()
    return f"status={j.get('status')} type={j.get('type')}"


def el_agent():
    r = requests.get(
        f"https://api.elevenlabs.io/v1/convai/agents/{os.environ['ELEVENLABS_AGENT_ID']}",
        headers={"xi-api-key": os.environ["ELEVENLABS_API_KEY"]}, timeout=20)
    r.raise_for_status()
    return f"agent name={r.json().get('name')!r}"


def el_phone():
    r = requests.get(
        f"https://api.elevenlabs.io/v1/convai/phone-numbers/{os.environ['ELEVENLABS_PHONE_NUMBER_ID']}",
        headers={"xi-api-key": os.environ["ELEVENLABS_API_KEY"]}, timeout=20)
    r.raise_for_status()
    j = r.json()
    return f"provider={j.get('provider')} label={j.get('label')!r} number_set={bool(j.get('phone_number'))}"


def sarvam():
    # Minimal translate call: validates the key without side effects.
    r = requests.post("https://api.sarvam.ai/translate",
                      headers={"api-subscription-key": os.environ["SARVAM_KEY"]},
                      json={"input": "Road blocked", "source_language_code": "en-IN",
                            "target_language_code": "te-IN"}, timeout=30)
    r.raise_for_status()
    return f"translated={r.json().get('translated_text')!r}"


for n, f in [("mongo", mongo), ("claude", claude), ("twilio", twilio),
             ("elevenlabs_agent", el_agent), ("elevenlabs_phone", el_phone), ("sarvam", sarvam)]:
    check(n, f)

for n, (s, d) in results.items():
    print(f"{n:18} {s:4}  {d}")
sys.exit(0 if all(s == "OK" for s, _ in results.values()) else 1)
