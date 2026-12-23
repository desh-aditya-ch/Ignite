"""Agent runtime: a manual tool-calling loop on Groq (human approval gates live outside agents).

Every model step, the model's reasoning, tool calls and tool results are written to Mongo `events`
so the UI can replay the agent timeline live.
"""
from __future__ import annotations

import json
import re
import threading
import traceback
from dataclasses import dataclass, field
from typing import Callable

from .. import llm
from ..db import db, now


class Cancelled(Exception):
    pass


@dataclass
class RunContext:
    run_id: str
    scenario_id: str
    _lock: threading.Lock = field(default_factory=threading.Lock)
    _seq: int = 0

    def event(self, agent: str, kind: str, data):
        with self._lock:
            self._seq += 1
            seq = self._seq
        db.events.insert_one({"run_id": self.run_id, "seq": seq, "agent": agent, "kind": kind,
                              "data": data, "ts": now()})

    def add_usage(self, agent: str, usage: dict):
        inc = {f"usage.{agent}.input": usage.get("prompt_tokens", 0), f"usage.{agent}.output": usage.get("completion_tokens", 0),
               f"usage.{agent}.calls": 1}
        db.runs.update_one({"run_id": self.run_id}, {"$inc": inc})

    def check_cancel(self):
        r = db.runs.find_one({"run_id": self.run_id}, {"cancel": 1})
        if r and r.get("cancel"):
            raise Cancelled()


@dataclass
class Tool:
    name: str
    description: str
    properties: dict
    fn: Callable
    required: list[str] | None = None

    def schema(self):
        params = {"type": "object", "properties": self.properties, "additionalProperties": False}
        req = self.required if self.required is not None else list(self.properties)
        if self.properties:  # Groq rejects `required` on a parameterless schema
            params["required"] = req
        return {"type": "function", "function": {"name": self.name, "description": self.description,
                                                 "strict": bool(self.properties), "parameters": params}}


def _short(obj, limit=5000) -> str:
    s = json.dumps(obj, default=str, ensure_ascii=False)
    return s if len(s) <= limit else s[:limit] + '..."[truncated]"'


NUM_RE = re.compile(r"(?<![\w.])\d+(?:,\d+)*(?:\.\d+)?")
# Numbers in agent text. Thousands may be grouped with commas or with a space, no-break space or thin space
# ("8 416", "959 838.98"); a grouped number is read as one value, not as "8" and "416".
TEXT_NUM_RE = re.compile(r"(?<![\w.])\d{1,3}(?:[ \u00a0\u202f\u2009]\d{3})+(?:\.\d+)?(?![\d,])|(?<![\w.])\d+(?:,\d+)*(?:\.\d+)?")
# Numbers in tool results: also those glued to letters, as in "sha256" or "T18:51:47Z".
EVIDENCE_NUM_RE = re.compile(r"\d+(?:,\d+)*(?:\.\d+)?")
VAL = r"(-?\d+(?:\.\d+)?|null|unknown|none|n/?a)"
IND_RE = re.compile(r"\b([FPIX])\s*(?:=|:|is)\s*" + VAL, re.I)
SCORE_RE = re.compile(r"score[s]?(?:\s+(?:interval|range|of|is|=|:))*\s*(-?\d+(?:\.\d+)?)(?:\s*(?:[-\u2013\u2011\u2012\u2014]|to)\s*(-?\d+(?:\.\d+)?))?", re.I)


def fact_check(text: str, facts: dict[str, dict]) -> list[str]:
    """Compare per-zone indicator/score statements with ground truth. facts: {zone_id: {label, F,P,I,X, score_low, score_high}}."""
    if not facts:
        return []
    names = {}
    for zid, f in facts.items():
        names[zid] = zid
        if f.get("label"):
            names[f["label"]] = zid
    pat = re.compile(r"\b(" + "|".join(sorted(map(re.escape, names), key=len, reverse=True)) + r")\b")
    hits = list(pat.finditer(text))
    errors = []
    for i, m in enumerate(hits):
        zid = names[m.group(1)]
        seg = text[m.end(): hits[i + 1].start() if i + 1 < len(hits) else len(text)][:600]
        f = facts[zid]
        for k, v in IND_RE.findall(seg):
            k = k.upper()
            truth = f.get(k)
            if v.lower() in ("null", "unknown", "none", "n/a", "na"):
                if truth is not None:
                    errors.append(f"{zid}: {k} stated as unknown but is {round(truth, 2)}")
            elif truth is None:
                errors.append(f"{zid}: {k} stated as {v} but is unknown (null)")
            elif abs(float(v) - truth) > 0.6:
                errors.append(f"{zid}: {k} stated as {v} but is {round(truth, 2)}")
        for lo, hi in SCORE_RE.findall(seg)[:1]:
            lo_t, hi_t = f.get("score_low"), f.get("score_high")
            if lo_t is None:
                continue
            vals = [float(lo)] + ([float(hi)] if hi else [])
            if not all(min(abs(v - lo_t), abs(v - hi_t)) <= 0.06 for v in vals):
                errors.append(f"{zid}: score stated as {lo}{'-' + hi if hi else ''} but is {lo_t}-{hi_t}")
    return sorted(set(errors))


def unsupported_numbers(text: str, evidence: str) -> list[str]:
    """Numbers in the agent's text that never appear in its tool results (rounding-tolerant)."""
    ev_nums = set()
    for n in EVIDENCE_NUM_RE.findall(evidence):
        try:
            e = float(n.replace(",", ""))
            # The same value in the units people write: m² as km², and a 0-1 fraction as a percent.
            ev_nums.update({round(e, 1), round(e / 1e6, 2)} | ({round(e * 100, 1)} if 0 <= e <= 1 else set()))
        except ValueError:
            pass
    bad = []
    for n in TEXT_NUM_RE.findall(text):
        try:
            v = float(re.sub(r"[,\s\u00a0\u202f\u2009]", "", n))
        except ValueError:
            continue
        if v <= 10 and v == int(v):
            continue  # small integers (list numbering, "3 zones", ranks) are not audited
        if not any(abs(v - e) <= max(0.051, abs(e) * 0.005) for e in ev_nums):
            bad.append(n)
    return sorted(set(bad))


MAX_CONTEXT_CHARS = 16000  # ~4-5k tokens: keeps each request inside Groq's 8k tokens/minute free tier


def _fit_budget(messages: list[dict]):
    """Shrink the oldest tool results / assistant texts until the conversation fits the request budget."""
    def size():
        return sum(len(m.get("content") or "") + len(json.dumps(m.get("tool_calls") or "")) for m in messages)
    i = 2
    while size() > MAX_CONTEXT_CHARS and i < len(messages) - 1:
        m = messages[i]
        if m["role"] in ("tool", "assistant") and len(m.get("content") or "") > 400:
            m["content"] = m["content"][:400] + " ...[older output trimmed to fit request budget]"
        i += 1


class Agent:
    def __init__(self, key: str, title: str, system: str, tools: list[Tool], effort: str = "medium", max_steps: int = 14,
                 facts_fn: Callable[[], dict] | None = None, required_tools: list[str] | None = None):
        self.key, self.title, self.system, self.tools, self.effort, self.max_steps = key, title, system, tools, effort, max_steps
        self.facts_fn = facts_fn
        self.required_tools = required_tools or []
        self._by_name = {t.name: t for t in tools}

    def run(self, task: str, ctx: RunContext) -> dict:
        ctx.event(self.key, "start", {"title": self.title, "task": task})
        messages = [{"role": "system", "content": self.system}, {"role": "user", "content": task}]
        evidence_log = []
        final_text = ""
        tool_schemas = [t.schema() for t in self.tools] or None
        revised = False
        nudges = 0
        called_ok: set[str] = set()
        for _step in range(self.max_steps + 3):
            ctx.check_cancel()
            _fit_budget(messages)
            try:
                d = llm.chat(messages, tools=tool_schemas, effort=self.effort)
            except llm.LLMError as e:
                ctx.event(self.key, "error", {"message": str(e)[:500]})
                raise
            ctx.add_usage(self.key, d.get("usage") or {})
            ch = d["choices"][0]
            msg = ch["message"]
            if msg.get("reasoning"):
                ctx.event(self.key, "thinking", msg["reasoning"][:4000])
            text = (msg.get("content") or "").strip()
            calls = msg.get("tool_calls") or []
            if text and calls:
                ctx.event(self.key, "message", text)
            if not calls:
                final_text = text
                if ch.get("finish_reason") == "length" and not final_text:
                    final_text = "(stopped: output length limit)"
                missing = [t for t in self.required_tools if t not in called_ok]
                if missing and nudges < 2:
                    nudges += 1
                    ctx.event(self.key, "guard", {"message": f"answered without calling required tool(s) {missing}; sent back"})
                    messages.append({"role": "assistant", "content": final_text or "(no answer)"})
                    messages.append({"role": "user", "content": f"You must call {', '.join(missing)} and base your answer only on "
                                     "the results. Do not answer from assumptions."})
                    continue
                errs = fact_check(final_text, self.facts_fn()) if self.facts_fn else []
                errs += [f"number {n} does not appear in any tool result" for n in self._unsupported(final_text, task, evidence_log)]
                if errs and not revised:
                    revised = True
                    ctx.event(self.key, "fact_check", {"errors": errs, "action": "revision requested"})
                    messages.append({"role": "assistant", "content": final_text})
                    messages.append({"role": "user", "content": "A deterministic fact check found these errors in your report:\n- "
                                     + "\n- ".join(errs) + "\nRewrite the full report with the correct values from the tools. "
                                     "Do not mention the fact check."})
                    continue
                break
            messages.append({"role": "assistant", "content": msg.get("content") or "", "tool_calls": calls})
            for tc in calls:
                ctx.check_cancel()
                name = tc["function"]["name"]
                tool = self._by_name.get(name)
                try:
                    args = json.loads(tc["function"].get("arguments") or "{}")
                except json.JSONDecodeError:
                    args = None
                ctx.event(self.key, "tool_call", {"tool": name, "input": args, "id": tc["id"]})
                try:
                    if tool is None:
                        raise ValueError(f"unknown tool {name}")
                    if not isinstance(args, dict):
                        raise ValueError("tool arguments were not valid JSON")
                    ignored = [k for k in args if k not in tool.properties]
                    args = {k: v for k, v in args.items() if k in tool.properties}
                    out = tool.fn(**args)
                    if ignored:
                        out = {"note": f"ignored unknown argument(s) {ignored}", "result": out}
                    called_ok.add(name)
                    payload = _short(out)
                    evidence_log.append(payload)
                    ctx.event(self.key, "tool_result", {"tool": name, "id": tc["id"], "ok": True, "preview": payload[:3000]})
                except Cancelled:
                    raise
                except Exception as e:  # tool errors go back to the model as error results
                    payload = f"ERROR {type(e).__name__}: {e}"[:2000]
                    ctx.event(self.key, "tool_result", {"tool": name, "id": tc["id"], "ok": False, "error": payload[:800]})
                messages.append({"role": "tool", "tool_call_id": tc["id"], "content": payload})
        else:
            final_text = final_text or "(stopped: step limit reached)"
        fact_errors = fact_check(final_text, self.facts_fn()) if self.facts_fn else []
        bad = self._unsupported(final_text, task, evidence_log)
        missing = [t for t in self.required_tools if t not in called_ok]
        if missing:
            fact_errors.append(f"required tool(s) never called: {missing}")
        valid = not bad and not fact_errors
        ctx.event(self.key, "finish", {"text": final_text, "unsupported_numbers": bad, "fact_errors": fact_errors,
                                       "revised": revised, "validated": valid})
        return {"agent": self.key, "status": "ok" if valid else "failed_validation", "text": final_text,
                "unsupported_numbers": bad, "fact_errors": fact_errors}

    def _unsupported(self, text, task, evidence_log):
        return unsupported_numbers(text, "\n".join(evidence_log) + "\n" + task + "\n" + self.system
                                   + "\n".join(t.description for t in self.tools))


def safe_thread(target, *args):
    def wrap():
        try:
            target(*args)
        except Exception:  # noqa: BLE001
            traceback.print_exc()
    t = threading.Thread(target=wrap, daemon=True)
    t.start()
    return t
