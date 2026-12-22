"""Sarvam AI translation (Indian languages). Tested live 2026-12-23 (en-IN -> te-IN)."""
import requests

from .. import config

LANGS = {"te-IN": "Telugu", "hi-IN": "Hindi", "ta-IN": "Tamil", "kn-IN": "Kannada", "mr-IN": "Marathi", "en-IN": "English"}


def translate(text: str, target: str, source: str = "en-IN") -> str:
    if target not in LANGS:
        raise ValueError(f"unsupported language {target}")
    chunks, out = [], []
    buf = ""
    for para in text.split("\n"):
        if len(buf) + len(para) > 900:
            chunks.append(buf); buf = ""
        buf += para + "\n"
    chunks.append(buf)
    for ch in chunks:
        if not ch.strip():
            out.append(ch); continue
        r = requests.post("https://api.sarvam.ai/translate", timeout=60,
                          headers={"api-subscription-key": config.env("SARVAM_KEY")},
                          json={"input": ch, "source_language_code": source, "target_language_code": target})
        r.raise_for_status()
        out.append(r.json()["translated_text"])
    return "\n".join(out)
