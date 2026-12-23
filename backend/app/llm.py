"""Single LLM client for every agent: Groq (OpenAI-compatible chat completions).

Verified live 2026-12-23: openai/gpt-oss-120b supports strict json_schema response_format and strict
function tools on Groq. Key/model come from backend/.env (GROQ_API_KEY, GROQ_MODEL).
"""
from __future__ import annotations

import json
import time

import requests

from . import config

URL = "https://api.groq.com/openai/v1/chat/completions"
MODEL = config.env("GROQ_MODEL") or "openai/gpt-oss-120b"
FALLBACK_MODELS = [m for m in (config.env("GROQ_FALLBACK_MODELS") or "qwen/qwen3.8-27b,openai/gpt-oss-20b").split(",") if m]
PROVIDER = "groq"
# Groq free tier: 100 requests/day and 8,000 tokens/minute PER MODEL PER KEY (measured 2026-12-23).
# Several keys (separate Groq accounts) are rotated; the best model on any key is preferred over a weaker model.
KEYS = [k for k in (config.env("GROQ_API_KEY"), config.env("GROQ_API_KEY_2"), config.env("GROQ_API_KEY_3")) if k]
_day_blocked: dict[tuple[int, str], float] = {}     # (key index, model) -> time it may be retried
_minute_blocked: dict[tuple[int, str], float] = {}


class LLMError(RuntimeError):
    pass


def _adapt(body: dict, effort: str):
    """reasoning_effort/include_reasoning values differ per model family on Groq.
    The effort is set again on every attempt: a retry can move between model families, so a value set for one
    family (qwen's "default") must not stay on the request for the next."""
    body["reasoning_effort"] = effort
    if body["model"].startswith("qwen/"):
        body.pop("include_reasoning", None)
        body["reasoning_effort"] = "default"
        body["reasoning_format"] = "parsed"
    else:
        body.pop("reasoning_format", None)
        body["include_reasoning"] = True


def _wait_secs(r, default):
    try:
        return float(r.headers.get("retry-after") or default)
    except ValueError:
        return default


def _routes():
    now = time.time()
    return [(k, m) for m in [MODEL, *FALLBACK_MODELS] for k in range(len(KEYS)) if _day_blocked.get((k, m), 0) <= now]


def chat(messages: list[dict], tools: list[dict] | None = None, effort: str = "medium",
         response_format: dict | None = None, max_tokens: int = 3000) -> dict:
    body = {"messages": messages, "max_completion_tokens": max_tokens, "reasoning_effort": effort}
    if tools:
        body["tools"] = tools
        body["tool_choice"] = "auto"
    if response_format:
        body["response_format"] = response_format
    last = None
    bad_tool_calls = 0
    for attempt in range(14):
        routes = _routes()
        if not routes:
            raise LLMError("every Groq key has reached its daily request limit on every model")
        # prefer a route that is not cooling down from a per-minute limit; otherwise wait for the soonest one
        now = time.time()
        ready = [rt for rt in routes if _minute_blocked.get(rt, 0) <= now]
        if not ready:
            # only wait if the best remaining model is cooling; never drop to a weaker model just for a per-minute limit
            soonest = min(routes, key=lambda rt: (_minute_blocked.get(rt, 0)))
            time.sleep(max(0.5, min(_minute_blocked.get(soonest, 0) - now, 60)))
            continue
        best_model = routes[0][1]
        ready_best = [rt for rt in ready if rt[1] == best_model]
        if not ready_best:  # best model only cooling per-minute: wait for it rather than degrade
            soonest = min((rt for rt in routes if rt[1] == best_model), key=lambda rt: _minute_blocked.get(rt, 0))
            time.sleep(max(0.5, min(_minute_blocked.get(soonest, 0) - now, 60)))
            continue
        key_i, model = ready_best[0]
        body["model"] = model
        _adapt(body, effort)
        try:
            r = requests.post(URL, headers={"Authorization": f"Bearer {KEYS[key_i]}"}, json=body, timeout=180)
        except requests.RequestException as e:
            last = type(e).__name__
            time.sleep(2)
            continue
        if r.status_code == 429 and "requests per day" in r.text:
            _day_blocked[(key_i, model)] = time.time() + _wait_secs(r, 3600)
            last = f"daily limit key{key_i + 1}/{model}"
            continue
        if r.status_code == 429 or r.status_code >= 500:
            _minute_blocked[(key_i, model)] = time.time() + min(_wait_secs(r, 10), 60)
            last = f"HTTP {r.status_code}: {r.text[:300]}"
            continue
        if r.status_code == 400 and "tool_use_failed" in r.text and bad_tool_calls < 2:
            bad_tool_calls += 1  # model emitted an invalid tool call; resample
            last = "tool_use_failed"
            continue
        if not r.ok:
            raise LLMError(f"Groq HTTP {r.status_code}: {r.text[:500]}")
        d = r.json()
        d["_request_id"] = r.headers.get("x-request-id")
        d["_key_index"] = key_i + 1
        return d
    raise LLMError(f"Groq request failed after retries: {last}")


def structured(system: str, user_content: str, schema: dict, effort: str = "low", max_tokens: int = 3500) -> dict:
    """One call constrained to a JSON schema. Returns the parsed object."""
    msgs = [{"role": "system", "content": system}, {"role": "user", "content": user_content}]
    fmt = {"type": "json_schema", "json_schema": {"name": "output", "strict": True, "schema": schema}}
    d = None
    for attempt in range(3):
        try:
            d = chat(msgs, effort=effort if attempt == 0 else "low", response_format=fmt, max_tokens=max_tokens + 1500 * attempt)
            break
        except LLMError as e:
            # Groq validates JSON after generation; on a schema failure, retry with the validator's message as feedback
            if "adjust your prompt" not in str(e) or attempt == 2:
                raise
            msgs = msgs[:2] + [{"role": "user", "content": "Your previous output was rejected by the schema validator: "
                                + str(e)[:600] + "\nReturn output that matches the schema exactly, using only the allowed enum values."}]
    ch = d["choices"][0]
    if ch.get("finish_reason") == "length":
        raise LLMError("structured output truncated (max tokens)")
    data = json.loads(ch["message"]["content"])
    u = d.get("usage") or {}
    return {"data": data, "usage": {"input": u.get("prompt_tokens"), "output": u.get("completion_tokens")},
            "request_id": d.get("_request_id")}
