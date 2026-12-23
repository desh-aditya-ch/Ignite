"use client";

import { AlertTriangle, Check, CircleSlash, MessageSquare, Phone, Send, X as XIcon } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";

import {
  api, post, type AgentEvent, type Brief, type Claim, type Evaluation, type Ranking, type Run, type Task, type ZoneEvidence,
} from "@/lib/api";

import { Dot, Line, Panel, plain, QUEUE, Tag } from "./ui";

const AGENTS = ["orchestrator", "hazard", "exposure", "reports", "ranking", "verification", "evaluation", "briefing"];
export const fmtScore = (r: { score_low: number; score_high: number }) =>
  r.score_low === r.score_high ? r.score_low.toFixed(1) : `${r.score_low.toFixed(1)} to ${r.score_high.toFixed(1)}`;
const ind = (v: number | null) => (v == null ? "unknown" : Number.isInteger(v) ? String(v) : v.toFixed(1));

const btn = "inline-flex h-9 items-center justify-center gap-2 rounded-lg px-3.5 text-[13px] transition-colors duration-200 disabled:cursor-not-allowed disabled:opacity-40";
export const btnPrimary = `${btn} bg-white font-medium text-[#111] hover:bg-white/90`;
export const btnGhost = `${btn} border border-[var(--tg-line)] bg-[var(--tg-raised)] text-[var(--tg-text)] hover:border-white/20`;
const field = "w-full rounded-lg border border-[var(--tg-line)] bg-black/25 px-3 py-2 text-[13px] text-[var(--tg-text)] outline-none placeholder:text-[var(--tg-faint)] focus:border-white/25";

export function Section({ title, sub, right, children, className = "" }: {
  title: string; sub?: string; right?: React.ReactNode; children: React.ReactNode; className?: string;
}) {
  return (
    <section className={`border-t border-[var(--tg-line)] pt-5 first:border-t-0 first:pt-0 ${className}`} data-a="rise">
      <div className="mb-4 flex items-start justify-between gap-3">
        <div>
          <h3 className="text-[15px] font-medium text-[var(--tg-text)]">{title}</h3>
          {sub && <p className="mt-0.5 text-xs text-[var(--tg-faint)]">{sub}</p>}
        </div>
        {right}
      </div>
      {children}
    </section>
  );
}

const Empty = ({ children }: { children: React.ReactNode }) => <p className="text-[13px] text-[var(--tg-faint)]">{children}</p>;

/* ------------------------------------------------------------------ Agent pipeline + live timeline */
export function AgentPipeline({ run }: { run: Run | null }) {
  const done = new Set(run?.completed_agents ?? []);
  const running = run?.status === "running" || run?.status === "queued";
  const next = AGENTS.slice(1).find((a) => !done.has(a));
  if (run && run.status === "completed" && done.size === 0)
    return <Empty>Run {run.run_id} came from the deterministic pipeline, so no agents ran. Start a multi-agent run to follow each agent.</Empty>;
  return (
    <div className="grid grid-cols-4 gap-2 md:grid-cols-8">
      {AGENTS.map((a) => {
        const ok = a === "orchestrator" ? run?.status === "completed" : done.has(a);
        const failed = run?.validation_failures?.includes(a);
        const active = running && (a === next || a === "orchestrator");
        const color = failed ? "var(--tg-orange)" : ok ? "var(--tg-green)" : active ? "var(--tg-cyan)" : "rgba(255,255,255,0.1)";
        return (
          <div key={a} className="rounded-xl bg-[var(--tg-raised)] p-3">
            <div className="h-[3px] rounded-full" style={{ background: color }} />
            <div className="mt-2.5 text-[13px] capitalize text-[var(--tg-text)]">{a}</div>
            <div className="mt-0.5 text-[11px]" style={{ color: ok || failed || active ? color : "var(--tg-faint)" }}>
              {failed ? "Check text" : ok ? "Done" : active ? "Working" : running ? "Waiting" : "Not run"}
            </div>
          </div>
        );
      })}
    </div>
  );
}

export function AgentTimeline({ runId, onRunChange }: { runId: string | null; onRunChange: () => void }) {
  const [events, setEvents] = useState<AgentEvent[]>([]);
  const last = useRef(0);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    setEvents([]);
    last.current = 0;
    if (!runId) return;
    let stop = false;
    const tick = async () => {
      try {
        const ev = await api<AgentEvent[]>(`/runs/${runId}/events?after=${last.current}`);
        if (stop) return;
        if (ev.length) {
          last.current = Math.max(last.current, ev[ev.length - 1].seq);
          setEvents((p) => {
            const seen = new Set(p.map((e) => e.seq));
            return [...p, ...ev.filter((e) => !seen.has(e.seq))].slice(-400);
          });
          if (ev.some((e) => e.kind === "finish" || e.kind === "error" || e.kind === "guard")) onRunChange();
        }
      } catch { /* backend restarting: keep polling */ }
      if (!stop) setTimeout(tick, 1500);
    };
    tick();
    return () => { stop = true; };
  }, [runId, onRunChange]);
  useEffect(() => { box.current?.scrollTo({ top: box.current.scrollHeight, behavior: "smooth" }); }, [events.length]);

  const visible = events.filter((e) => e.kind !== "thinking" || (e.data as string)?.length > 0);
  if (!runId) return <Empty>No run yet.</Empty>;
  return (
    <div ref={box} className="tg-scroll max-h-[520px] space-y-1.5 overflow-auto pr-1">
      {visible.length === 0 && <Empty>Waiting for events.</Empty>}
      {visible.map((e) => {
        const d = detail(e);
        const tone = e.kind === "error" ? "var(--tg-red)" : e.kind === "fact_check" || e.kind === "guard" ? "var(--tg-orange)"
          : e.kind === "finish" ? "var(--tg-green)" : "var(--tg-muted)";
        return (
          <div key={e.seq} className="tg-enter grid grid-cols-[92px_1fr] gap-3 rounded-lg px-2 py-2 text-xs hover:bg-white/[0.02]">
            <div>
              <div className="capitalize text-[var(--tg-text)]">{e.agent}</div>
              <div className="text-[11px] text-[var(--tg-faint)] tg-num">{e.ts.slice(11, 19)}</div>
            </div>
            <div className="min-w-0">
              <div style={{ color: tone }}>{label(e)}</div>
              {d && <div className="mt-1 whitespace-pre-wrap break-words text-[var(--tg-muted)]">{plain(d)}</div>}
            </div>
          </div>
        );
      })}
    </div>
  );
}
function label(e: AgentEvent) {
  switch (e.kind) {
    case "start": return `Started: ${e.data.title}`;
    case "tool_call": return `Calls ${e.data.tool}(${JSON.stringify(e.data.input ?? {}).slice(0, 90)})`;
    case "tool_result": return e.data.ok ? `${e.data.tool} returned` : `${e.data.tool} failed`;
    case "thinking": return "Reasoning";
    case "message": return "Note";
    case "finish": return e.data.validated === false ? "Finished, failed validation" : "Finished";
    case "fact_check": return "Fact check asked for a revision";
    case "guard": return "System guard";
    case "error": return "Error";
  }
}
function detail(e: AgentEvent): string | null {
  if (e.kind === "thinking") return String(e.data).slice(0, 280);
  if (e.kind === "message") return String(e.data).slice(0, 400);
  if (e.kind === "tool_result") return e.data.ok ? String(e.data.preview ?? "").slice(0, 220) : String(e.data.error ?? "");
  if (e.kind === "finish") {
    const warn = [...(e.data.fact_errors ?? []), ...(e.data.unsupported_numbers ?? []).map((n: string) => `unsupported number ${n}`)];
    return (warn.length ? `Warnings: ${warn.join("; ")}\n` : "") + String(e.data.text ?? "").slice(0, 700);
  }
  if (e.kind === "fact_check") return (e.data.errors ?? []).join("; ");
  if (e.kind === "guard" || e.kind === "error") return String(e.data.message ?? JSON.stringify(e.data));
  return null;
}

/* ------------------------------------------------------------------ Worklists */
export function Worklists({ rankings, selected, onSelect }: { rankings: Ranking[]; selected: string | null; onSelect: (z: string) => void }) {
  if (!rankings.length) return <Empty>No ranking yet. Start a run.</Empty>;
  return (
    <div className="grid gap-4 lg:grid-cols-3">
      {(Object.keys(QUEUE) as Ranking["queue"][]).map((q) => {
        const rows = rankings.filter((r) => r.queue === q);
        return (
          <div key={q}>
            <div className="mb-2 flex items-center justify-between">
              <Dot color={QUEUE[q].color}>{QUEUE[q].label}</Dot>
              <span className="text-xs text-[var(--tg-faint)] tg-num">{rows.length} zones</span>
            </div>
            <div className="space-y-1.5">
              {rows.length === 0 && <Empty>None.</Empty>}
              {rows.map((r) => (
                <button key={r.zone_id} onClick={() => onSelect(r.zone_id)}
                  className={`w-full rounded-xl border px-3 py-2.5 text-left transition-colors ${selected === r.zone_id ? "border-white/40 bg-white/[0.06]" : "border-transparent bg-[var(--tg-raised)] hover:border-white/10"}`}>
                  <div className="flex items-center justify-between gap-2 text-[13px]">
                    <span className="truncate"><span className="text-[var(--tg-faint)] tg-num">{r.overall_rank}.</span> {r.zone_id} <span className="text-[var(--tg-muted)]">{r.label}</span></span>
                    <span className="shrink-0 tg-num">{fmtScore(r)}</span>
                  </div>
                  <div className="mt-1.5 flex flex-wrap gap-x-2.5 gap-y-1 text-[11px] text-[var(--tg-faint)] tg-num">
                    <span>F {ind(r.indicators.F)}</span><span>P {ind(r.indicators.P)}</span><span>I {ind(r.indicators.I)}</span><span>X {ind(r.indicators.X)}</span>
                    <span style={{ color: r.confidence === "low" ? "var(--tg-red)" : r.confidence === "medium" ? "var(--tg-orange)" : "var(--tg-green)" }}>{r.confidence} confidence</span>
                    {r.life_safety && <span className="text-[var(--tg-red)]">life safety</span>}
                    {r.silent_zone && <span className="text-[var(--tg-cyan)]">silent</span>}
                    {r.conflicts.length > 0 && <span className="text-[var(--tg-yellow)]">conflict</span>}
                  </div>
                </button>
              ))}
            </div>
          </div>
        );
      })}
    </div>
  );
}

/* ------------------------------------------------------------------ Zone evidence */
export function ZonePanel({ runId, zoneId, onClose }: { runId: string | null; zoneId: string | null; onClose?: () => void }) {
  const [z, setZ] = useState<ZoneEvidence | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    setZ(null); setErr(null);
    if (runId && zoneId) api<ZoneEvidence>(`/runs/${runId}/zones/${zoneId}`).then(setZ).catch((e) => setErr(e.message));
  }, [runId, zoneId]);
  if (!zoneId) return <Empty>Select a zone on the map.</Empty>;
  if (err) return <p className="text-[13px] text-[var(--tg-red)]">{err}</p>;
  if (!z) return <Empty>Loading zone evidence.</Empty>;
  const hz = z.evidence.hazard as Record<string, number | string | null> | null;
  const ex = z.evidence.exposure as Record<string, unknown> | null;
  const infra = (ex?.infra ?? null) as null | { health_in_or_adjacent: { name: string | null }[]; schools_in_or_adjacent: unknown[]; road_overlap_m: number };
  return (
    <div className="space-y-4 text-[13px]">
      <div className="flex items-start justify-between gap-3">
        <div>
          <div className="text-xs text-[var(--tg-faint)]">Rank {z.overall_rank} · {QUEUE[z.queue].label}</div>
          <div className="mt-0.5 text-lg text-[var(--tg-text)]">{z.zone_id} {z.label}</div>
        </div>
        {onClose && <button aria-label="Close zone" onClick={onClose} className="grid h-8 w-8 place-items-center rounded-lg bg-[var(--tg-raised)] text-[var(--tg-muted)] hover:text-white"><XIcon size={15} /></button>}
      </div>
      <div className="flex items-baseline gap-2">
        <span className="text-[34px] font-light leading-none tg-num">{fmtScore(z)}</span>
        <span className="text-xs text-[var(--tg-faint)]">/100</span>
      </div>
      <div className="grid grid-cols-4 gap-2">
        {(["F", "P", "I", "X"] as const).map((k) => {
          const c = z.contributions[k];
          return (
            <div key={k} className="rounded-lg bg-[var(--tg-raised)] p-2.5" title={z.indicator_legend[k]}>
              <div className="text-[11px] text-[var(--tg-faint)]">{k} · weight {c.weight}</div>
              <div className="mt-1 text-[15px] tg-num">{ind(c.value)}</div>
              <div className="mt-1.5"><Line value={(c.value ?? 0) / 100} color={c.value == null ? "var(--tg-faint)" : QUEUE[z.queue].color} /></div>
            </div>
          );
        })}
      </div>
      <div className="text-xs text-[var(--tg-muted)]">Confidence <span className="text-[var(--tg-text)]">{z.confidence}</span>{z.confidence_reasons.length > 0 && <>: {z.confidence_reasons.join("; ")}</>}</div>
      {z.conflicts.map((c) => <div key={c} className="rounded-lg bg-[color-mix(in_oklab,var(--tg-yellow)_10%,transparent)] p-2.5 text-xs text-[var(--tg-yellow)]">Conflict: {c}</div>)}
      {z.silent_zone && <div className="rounded-lg bg-[color-mix(in_oklab,var(--tg-cyan)_10%,transparent)] p-2.5 text-xs text-[var(--tg-cyan)]">Silent zone: high candidate water and no reports. Silence is not safety.</div>}
      <dl className="space-y-1.5 text-xs">
        <Row k="Hazard" v={hz ? `${hz.flood_pct != null ? `${Number(hz.flood_pct).toFixed(2)}% new water` : "no valid pixels"}, ${(Number(hz.valid_fraction) * 100).toFixed(1)}% valid, ${String(hz.method)}` : "none"} />
        <Row k="Exposure" v={ex ? (ex.synthetic ? `synthetic ${ex.pop_exposed_est}` : `${Math.round(Number(ex.pop_exposed_est)).toLocaleString()} people on candidate water (est.) of ${Math.round(Number(ex.pop_total_est)).toLocaleString()} in zone`) : "none"} />
        {infra && <Row k="Facilities" v={`${infra.health_in_or_adjacent.length} health and ${infra.schools_in_or_adjacent.length} schools in or next to water, ${Math.round(infra.road_overlap_m)} m of major road in water`} />}
        <Row k="X reason" v={z.x_reason} />
      </dl>
      <div>
        <div className="mb-1.5 text-xs text-[var(--tg-faint)]">Report claims ({z.evidence.claims.length})</div>
        {z.evidence.claims.length === 0 && <Empty>None.</Empty>}
        {z.evidence.claims.map((c) => (
          <div key={c.claim_id} className="mb-1.5 rounded-lg bg-[var(--tg-raised)] p-2.5 text-xs">
            <div className="text-[var(--tg-text)]">{c.incident_type.replace(/_/g, " ")}{c.reported_count != null && `, ${c.reported_count}`} <span className="text-[var(--tg-faint)]">· {c.review_status}</span></div>
            <div className="mt-1 text-[var(--tg-muted)]">&ldquo;{c.excerpt}&rdquo;</div>
          </div>
        ))}
      </div>
    </div>
  );
}
const Row = ({ k, v }: { k: string; v: string }) => (
  <div className="grid grid-cols-[72px_1fr] gap-2"><dt className="text-[var(--tg-faint)]">{k}</dt><dd className="text-[var(--tg-muted)]">{plain(v)}</dd></div>
);

/* ------------------------------------------------------------------ Claims review */
export function ClaimsPanel({ scenarioId, claims, onChange }: { scenarioId: string; claims: Claim[]; onChange: () => void }) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const review = async (c: Claim, decision: string) => {
    const rationale = window.prompt(`Rationale for marking ${c.claim_id} as ${decision}:`);
    if (!rationale) return;
    try { await post(`/scenarios/${scenarioId}/claims/${c.claim_id}/review`, { decision, rationale }); onChange(); }
    catch (e) { setMsg((e as Error).message); }
  };
  const add = async () => {
    setBusy(true); setMsg(null);
    try {
      const r = await post<{ report_id: string }>(`/scenarios/${scenarioId}/reports`, { text });
      setMsg(`Added ${r.report_id}. Start an update run to extract and re-rank.`); setText("");
    } catch (e) { setMsg((e as Error).message); }
    setBusy(false);
  };
  return (
    <div className="grid gap-5 lg:grid-cols-[1.4fr_1fr]">
      <div className="tg-scroll max-h-[560px] space-y-1.5 overflow-auto pr-1">
        {claims.length === 0 && <Empty>No claims extracted yet.</Empty>}
        {claims.map((c) => (
          <div key={c.claim_id} className="rounded-xl bg-[var(--tg-raised)] p-3 text-xs">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[13px] text-[var(--tg-text)]">{c.incident_type.replace(/_/g, " ")}{c.reported_count != null && `, ${c.reported_count}`}
                <span className="text-[var(--tg-faint)]"> · {c.zone_id ?? c.geolocation.status}</span></span>
              <Tag color="var(--tg-muted)">{c.source_kind}</Tag>
            </div>
            <div className="mt-1.5 text-[var(--tg-muted)]">&ldquo;{c.evidence_excerpt.slice(0, 200)}&rdquo;</div>
            {c.validation_flags.length > 0 && <div className="mt-1 text-[var(--tg-orange)]">Flags: {c.validation_flags.join(", ")}</div>}
            {c.geolocation.note && <div className="mt-0.5 text-[var(--tg-faint)]">{c.geolocation.note}</div>}
            <div className="mt-2 flex items-center gap-3">
              <span className="text-[var(--tg-faint)]">{c.review_status}</span>
              {c.review_status === "unreviewed" && (<>
                <button className="inline-flex items-center gap-1 text-[var(--tg-green)] hover:underline" onClick={() => review(c, "confirmed")}><Check size={13} />Confirm</button>
                <button className="inline-flex items-center gap-1 text-[var(--tg-red)] hover:underline" onClick={() => review(c, "rejected")}><CircleSlash size={13} />Reject</button>
              </>)}
            </div>
          </div>
        ))}
      </div>
      <div className="space-y-2.5">
        <div className="text-[13px] text-[var(--tg-text)]">Add a field report</div>
        <p className="text-xs text-[var(--tg-faint)]">Report text is treated as untrusted data. The Report agent extracts claims, checks quotes against the source and geolocates them with OpenStreetMap.</p>
        <textarea value={text} onChange={(e) => setText(e.target.value)} rows={7} placeholder="Paste the report text" className={field} />
        <button disabled={!text.trim() || busy} onClick={add} className={btnPrimary}>Add report</button>
        {msg && <p className="text-xs text-[var(--tg-muted)]">{msg}</p>}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ Verification tasks */
export const TASK_STATUS: Record<string, { label: string; color: string }> = {
  pending_approval: { label: "Needs approval", color: "var(--tg-orange)" },
  calling: { label: "Calling", color: "var(--tg-cyan)" },
  no_response: { label: "No response", color: "var(--tg-red)" },
  result_received: { label: "Result in", color: "var(--tg-green)" },
  completed: { label: "Done", color: "var(--tg-green)" },
};
export const taskStatus = (s: string) => TASK_STATUS[s] ?? { label: s.replace(/_/g, " "), color: "var(--tg-muted)" };

export function TasksPanel({ tasks, liveEnabled, onChange, single = false }: { tasks: Task[]; liveEnabled: boolean; onChange: () => void; single?: boolean }) {
  const [msg, setMsg] = useState<string | null>(null);
  const [manual, setManual] = useState<Record<string, string>>({});
  const [callLang, setCallLang] = useState<"te" | "en">("te");
  const act = async (fn: () => Promise<unknown>) => {
    setMsg(null);
    try { await fn(); onChange(); } catch (e) { setMsg((e as Error).message); }
  };
  if (!tasks.length) return <Empty>No verification tasks yet.</Empty>;
  return (
    <div className={`grid gap-3 ${single ? "" : "lg:grid-cols-2"}`}>
      {tasks.map((t) => {
        const st = taskStatus(t.status);
        return (
          <div key={t.task_id} className="rounded-xl bg-[var(--tg-raised)] p-4 text-[13px]">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[var(--tg-text)]">{t.zone_id} {t.zone_label}</span>
              <Dot color={st.color}>{st.label}</Dot>
            </div>
            <div className="mt-1 text-xs text-[var(--tg-faint)]">{plain(t.reason)} · by {t.created_by}</div>
            <ol className="mt-3 list-decimal space-y-1 pl-5 text-xs text-[var(--tg-muted)]">{t.questions.map((q) => <li key={q}>{plain(q)}</li>)}</ol>
            {(t.status === "pending_approval" || t.status === "no_response" || t.status === "call_failed" || t.status === "result_received") && (
              <div className="mt-4 space-y-2">
                <div className="flex items-center gap-1.5 text-[11px] text-[var(--tg-faint)]">
                  Call language
                  {(["te", "en"] as const).map((l) => (
                    <button key={l} onClick={() => setCallLang(l)}
                      className={`h-7 rounded-lg px-2.5 text-[11px] ${callLang === l ? "bg-white text-[#111]" : "bg-black/25 text-[var(--tg-muted)] hover:text-white"}`}>
                      {l === "te" ? "తెలుగు Telugu" : "English"}
                    </button>
                  ))}
                </div>
                <button disabled={!liveEnabled} className={btnGhost}
                  title={liveEnabled ? "" : "Live calls are off on the server (LIVE_ACTIONS_ENABLED=false)"}
                  onClick={() => window.confirm(`Place a real phone call in ${callLang === "te" ? "Telugu" : "English"} for ${t.zone_label} to the configured consenting number?`) &&
                    act(() => post(`/tasks/${t.task_id}/approve`, { confirm_live_call: true, language: callLang }))}>
                  <Phone size={14} /> {t.status === "result_received" ? "Call again" : "Approve and call"}
                </button>
                <div className="text-[11px] text-[var(--tg-faint)]">{liveEnabled ? "Calls go only to the configured consenting number." : "Live calls are off on the server. Enter the result by hand below."}</div>
                {t.status !== "result_received" && <>
                <textarea rows={2} value={manual[t.task_id] ?? ""} onChange={(e) => setManual({ ...manual, [t.task_id]: e.target.value })}
                  placeholder="What the local contact said" className={field} />
                <button disabled={!manual[t.task_id]?.trim()} className={btnGhost}
                  onClick={() => act(() => post(`/tasks/${t.task_id}/manual-result`, { text: manual[t.task_id] }))}>Save as evidence</button>
                </>}
              </div>
            )}
            {t.status === "call_failed" && (
              <div className="mt-3 rounded-lg bg-[color-mix(in_oklab,var(--tg-red)_10%,transparent)] p-2.5 text-xs text-[var(--tg-red)]">
                Call not placed: {plain(t.call?.error_detail ?? t.call?.message ?? "unknown error")}
              </div>
            )}
            {t.status === "calling" && (
              <button className={`${btnGhost} mt-3`} onClick={() => act(() => post(`/tasks/${t.task_id}/poll`))}>Check call status</button>
            )}
            {t.call?.conversation?.transcript && (
              <div className="tg-scroll mt-3 max-h-40 space-y-1 overflow-auto rounded-lg bg-black/25 p-2.5 text-xs">
                {t.call.conversation.transcript.map((m, i) => <div key={i}><span className="capitalize text-[var(--tg-faint)]">{m.role}:</span> <span className="text-[var(--tg-muted)]">{m.message}</span></div>)}
              </div>
            )}
            {t.result_text && <div className="mt-3 rounded-lg bg-[color-mix(in_oklab,var(--tg-green)_10%,transparent)] p-2.5 text-xs text-[var(--tg-green)]">Result: {t.result_text}</div>}
          </div>
        );
      })}
      {msg && <p className="text-xs text-[var(--tg-red)] lg:col-span-2">{msg}</p>}
      <p className="text-xs text-[var(--tg-faint)] lg:col-span-2">After a result is saved, start an update run to re-extract and re-rank.</p>
    </div>
  );
}

/* ------------------------------------------------------------------ Evaluation */
export function EvalPanel({ runId, zoneIds, scenarioId }: { runId: string | null; zoneIds: string[]; scenarioId: string }) {
  const [ev, setEv] = useState<Evaluation | null>(null);
  const [order, setOrder] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  useEffect(() => { setEv(null); if (runId) api<Evaluation>(`/runs/${runId}/evaluation`).then(setEv).catch(() => {}); }, [runId]);
  if (!runId) return <Empty>No run.</Empty>;
  if (!ev) return <Empty>No evaluation for this run yet.</Empty>;
  const save = async () => {
    try { await post(`/scenarios/${scenarioId}/reference-ranks`, { order: order.split(/[\s,]+/).filter(Boolean) }); setMsg("Saved. The next run evaluates against it."); }
    catch (e) { setMsg((e as Error).message); }
  };
  const moved = Object.entries(ev.ablation.rank_changes).sort((a, b) => Math.abs(b[1]) - Math.abs(a[1])).slice(0, 8);
  return (
    <div className="grid gap-5 lg:grid-cols-2">
      <div className="space-y-3">
        <Stat label="Reference ranking" value={ev.reference_ranks_source ?? "None provided"} />
        <Stat label="Spearman rank correlation" value={ev.spearman?.rho != null ? `${ev.spearman.rho} (n=${ev.spearman.n})` : "Not available"} note={ev.spearman?.rho == null ? ev.ranking_note : undefined} />
        {ev.top_k && <Stat label={`Top ${ev.top_k.k} overlap`} value={`${ev.top_k.overlap} of ${ev.top_k.k}`} />}
        <Stat label="Pixel metrics" value="Not available" note={ev.pixel_reference_note} />
      </div>
      <div className="space-y-3">
        <div className="rounded-xl bg-[var(--tg-raised)] p-4 text-xs">
          <div className="text-[13px] text-[var(--tg-text)]">Ablation: image only vs multimodal</div>
          <p className="mt-1 text-[var(--tg-faint)]">Rank correlation between them {ev.ablation.spearman_image_only_vs_multimodal.rho ?? "not available"}. Zones that moved when reports were added:</p>
          <div className="mt-3 space-y-1.5">
            {moved.length === 0 && <Empty>No zone moved.</Empty>}
            {moved.map(([z, d]) => (
              <div key={z} className="flex items-center justify-between tg-num">
                <span className="text-[var(--tg-muted)]">{z}</span>
                <span style={{ color: d > 0 ? "var(--tg-orange)" : "var(--tg-muted)" }}>{d > 0 ? `up ${d}` : `down ${-d}`}</span>
              </div>
            ))}
          </div>
        </div>
        <div className="text-xs text-[var(--tg-faint)]">Enter an independent reference ranking (for example from district officials), highest priority first:</div>
        <input value={order} onChange={(e) => setOrder(e.target.value)} placeholder={zoneIds.slice(0, 5).join(", ")} className={field} />
        <button onClick={save} disabled={!order.trim()} className={btnGhost}>Save reference</button>
        {msg && <p className="text-xs text-[var(--tg-muted)]">{msg}</p>}
      </div>
    </div>
  );
}
const Stat = ({ label, value, note }: { label: string; value: string; note?: string }) => (
  <div className="rounded-xl bg-[var(--tg-raised)] p-4">
    <div className="text-xs text-[var(--tg-faint)]">{label}</div>
    <div className="mt-1 text-[17px] text-[var(--tg-text)] tg-num">{value}</div>
    {note && <div className="mt-1 text-xs text-[var(--tg-faint)]">{plain(note)}</div>}
  </div>
);

/* ------------------------------------------------------------------ Brief + WhatsApp */
export function BriefPanel({ runId, liveEnabled }: { runId: string | null; liveEnabled: boolean }) {
  const [briefs, setBriefs] = useState<Brief[]>([]);
  const [lang, setLang] = useState("en-IN");
  const [msg, setMsg] = useState<string | null>(null);
  useEffect(() => { setBriefs([]); if (runId) api<Brief[]>(`/runs/${runId}/brief`).then(setBriefs).catch(() => {}); }, [runId]);
  const b = briefs.find((x) => x.language === lang) ?? briefs[0];
  if (!b) return <Empty>No brief yet. The Briefing agent writes it at the end of a run.</Empty>;
  const send = async () => {
    if (!window.confirm("Send this brief by WhatsApp to the configured consenting number?")) return;
    try { const r = await post<{ sid: string; status: string }>(`/runs/${runId}/whatsapp`, { confirm_send: true, language: b.language }); setMsg(`Sent: ${r.status} (${r.sid})`); }
    catch (e) { setMsg((e as Error).message); }
  };
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-1.5">
        {briefs.map((x) => (
          <button key={x.language} onClick={() => setLang(x.language)}
            className={`h-8 rounded-lg px-3 text-xs ${b.language === x.language ? "bg-white text-[#111]" : "bg-[var(--tg-raised)] text-[var(--tg-muted)]"}`}>
            {x.language === "te-IN" ? "Telugu" : x.language === "en-IN" ? "English" : x.language}{x.translated_by ? ` (${x.translated_by})` : ""}
          </button>
        ))}
      </div>
      <div className="tg-scroll max-h-[520px] overflow-auto whitespace-pre-wrap rounded-xl bg-[var(--tg-raised)] p-5 text-[13px] leading-relaxed text-[var(--tg-text)]">{plain(b.text)}</div>
      <div className="flex items-center gap-3">
        <button onClick={send} disabled={!liveEnabled} title={liveEnabled ? "" : "Live messaging is off on the server"} className={btnGhost}><Send size={14} />Send by WhatsApp</button>
        {!liveEnabled && <span className="text-xs text-[var(--tg-faint)]">Live messaging is off on the server.</span>}
      </div>
      {msg && <p className="text-xs text-[var(--tg-muted)]">{msg}</p>}
    </div>
  );
}

/* ------------------------------------------------------------------ Copilot */
export function CopilotPanel({ runId }: { runId: string | null }) {
  const [history, setHistory] = useState<{ role: string; content: string; warn?: string[] }[]>([]);
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState(false);
  const ask = async () => {
    if (!runId || !q.trim()) return;
    const question = q; setQ(""); setBusy(true);
    const h = [...history, { role: "user", content: question }];
    setHistory(h);
    try {
      const r = await post<{ answer: string; unsupported_numbers: string[] }>(`/runs/${runId}/copilot`, { message: question, history: history.map(({ role, content }) => ({ role, content })) });
      setHistory([...h, { role: "assistant", content: r.answer, warn: r.unsupported_numbers }]);
    } catch (e) { setHistory([...h, { role: "assistant", content: `Error: ${(e as Error).message}` }]); }
    setBusy(false);
  };
  const examples = ["Why is the first zone ranked first?", "Which zones have no reports?", "Which zones have conflicting evidence?"];
  return (
    <div className="flex flex-col gap-3">
      <div className="tg-scroll max-h-[480px] min-h-[240px] space-y-3 overflow-auto pr-1 text-[13px]">
        {history.length === 0 && (
          <div className="space-y-2">
            <Empty>The copilot answers from this run&apos;s tool data only. Numbers it cannot find in tool results are flagged.</Empty>
            <div className="flex flex-wrap gap-1.5">
              {examples.map((x) => <button key={x} onClick={() => setQ(x)} className="h-8 rounded-lg bg-[var(--tg-raised)] px-3 text-xs text-[var(--tg-muted)] hover:text-white">{x}</button>)}
            </div>
          </div>
        )}
        {history.map((m, i) => (
          <div key={i} className={`tg-enter rounded-xl p-3 ${m.role === "user" ? "ml-auto max-w-[80%] bg-white/[0.07]" : "bg-[var(--tg-raised)]"}`}>
            <div className="mb-1 text-[11px] text-[var(--tg-faint)]">{m.role === "user" ? "You" : "Copilot"}</div>
            <div className="whitespace-pre-wrap text-[var(--tg-text)]">{plain(m.content)}</div>
            {m.warn && m.warn.length > 0 && <div className="mt-1.5 flex items-center gap-1.5 text-xs text-[var(--tg-orange)]"><AlertTriangle size={13} />Numbers not found in tool results: {m.warn.join(", ")}</div>}
          </div>
        ))}
        {busy && <Empty>Working through the run&apos;s tools.</Empty>}
      </div>
      <div className="flex gap-2">
        <input value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === "Enter" && ask()} disabled={!runId}
          placeholder="Ask about this run" className={field} />
        <button onClick={ask} disabled={busy || !runId || !q.trim()} className={btnPrimary}><MessageSquare size={14} />Ask</button>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ helpers shared with the console */
export function useQueueStats(rankings: Ranking[], claims: Claim[]) {
  return useMemo(() => {
    const by = (q: Ranking["queue"]) => rankings.filter((r) => r.queue === q);
    const stat = (rows: Ranking[]) => ({
      zones: rows.length,
      claims: claims.filter((c) => rows.some((r) => r.zone_id === c.zone_id)).length,
      conflicts: rows.filter((r) => r.conflicts.length > 0).length,
    });
    const silent = rankings.filter((r) => r.silent_zone);
    return {
      response_review: stat(by("response_review")),
      verification: stat(by("verification")),
      monitor: stat(by("monitor")),
      silent: stat(silent),
    };
  }, [rankings, claims]);
}
