"use client";

import { useEffect, useMemo, useRef, useState } from "react";

import AnimatedList from "@/components/AnimatedList";
import CountUp from "@/components/CountUp";
import DecryptedText from "@/components/DecryptedText";
import ElectricBorder from "@/components/ElectricBorder";
import GlareHover from "@/components/GlareHover";
import Stepper, { Step } from "@/components/Stepper";
import {
  api, post, type AgentEvent, type Brief, type Claim, type Evaluation, type Ranking, type Run, type Task, type ZoneEvidence,
} from "@/lib/api";

const AGENT_COLOR: Record<string, string> = {
  orchestrator: "#7cf3ff", hazard: "#2f8cff", exposure: "#30d158", reports: "#ff9f0a", ranking: "#ff453a",
  verification: "#ffd60a", evaluation: "#bf5af2", briefing: "#64d2ff", copilot: "#e5e5ea",
};
const fmtScore = (r: { score_low: number; score_high: number }) =>
  r.score_low === r.score_high ? r.score_low.toFixed(2) : `${r.score_low.toFixed(2)}–${r.score_high.toFixed(2)}`;
const ind = (v: number | null) => (v == null ? "unknown" : Number.isInteger(v) ? String(v) : v.toFixed(1));

export function Card({ title, right, children, className = "" }: { title: string; right?: React.ReactNode; children: React.ReactNode; className?: string }) {
  return (
    <section className={`tg-glass rounded-xl p-4 ${className}`}>
      <div className="mb-3 flex items-center justify-between gap-2">
        <h3 className="text-xs font-medium uppercase tracking-[0.2em] text-cyan-200/80">{title}</h3>
        {right}
      </div>
      {children}
    </section>
  );
}

/* ------------------------------------------------------------------ KPIs */
export function Kpis({ run, rankings, claims }: { run: Run | null; rankings: Ranking[]; claims: Claim[] }) {
  const h = run?.hazard;
  const items = [
    { label: "Candidate new water", value: h?.new_water_m2 != null ? h.new_water_m2 / 1e6 : null, suffix: " km²", decimals: 2 },
    { label: "Exposed population (est.)", value: run?.exposure?.pop_exposed_total_est ?? null, suffix: "", decimals: 0 },
    { label: "Response-review zones", value: rankings.filter((r) => r.queue === "response_review").length, suffix: "", decimals: 0 },
    { label: "Verify-first zones", value: rankings.filter((r) => r.queue === "verification").length, suffix: "", decimals: 0 },
    { label: "Report claims", value: claims.length, suffix: "", decimals: 0 },
  ];
  return (
    <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
      {items.map((k) => (
        <div key={k.label} className="tg-glass rounded-xl px-4 py-3">
          <div className="text-[11px] uppercase tracking-wider text-slate-400">{k.label}</div>
          <div className="mt-1 text-2xl font-semibold tabular-nums">
            {k.value == null ? <span className="text-slate-500">—</span> : <CountUp to={k.value} decimals={k.decimals} separator="," duration={1.2} suffix={k.suffix} />}
          </div>
        </div>
      ))}
    </div>
  );
}

/* ------------------------------------------------------------------ Agent timeline (live) */
export function AgentTimeline({ runId, onRunChange }: { runId: string | null; onRunChange: () => void }) {
  const [events, setEvents] = useState<AgentEvent[]>([]);
  const last = useRef(0);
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
      } catch { /* backend restart: keep polling */ }
      if (!stop) setTimeout(tick, 1500);
    };
    tick();
    return () => { stop = true; };
  }, [runId, onRunChange]);

  const visible = events.filter((e) => e.kind !== "thinking" || (e.data as string)?.length > 0);
  const items = visible.map((e) => ({
    id: e.seq,
    title: <span><b style={{ color: AGENT_COLOR[e.agent] ?? "#fff" }}>{e.agent}</b> · {label(e)}</span>,
    description: detail(e),
  }));
  return (
    <AnimatedList items={items} maxHeight={420} showGradients displayScrollbar animation="slide" accentColor="#7cf3ff"
      initialSelectedIndex={-1} renderItem={(item) => {
        const it = item as { title: React.ReactNode; description: React.ReactNode };
        return (
          <div className="px-3 py-2 text-xs">
            <div>{it.title}</div>
            {it.description && <div className="mt-1 whitespace-pre-wrap break-words text-slate-400">{it.description}</div>}
          </div>
        );
      }} />
  );
}
function label(e: AgentEvent) {
  switch (e.kind) {
    case "start": return `started — ${e.data.title}`;
    case "tool_call": return `→ ${e.data.tool}(${JSON.stringify(e.data.input ?? {}).slice(0, 90)})`;
    case "tool_result": return e.data.ok ? `✓ ${e.data.tool}` : `✗ ${e.data.tool}`;
    case "thinking": return "reasoning";
    case "message": return "note";
    case "finish": return e.data.validated === false ? "finished — FAILED VALIDATION" : "finished";
    case "fact_check": return "fact check → revision requested";
    case "guard": return "system guard";
    case "error": return "error";
  }
}
function detail(e: AgentEvent): string | null {
  if (e.kind === "thinking") return String(e.data).slice(0, 280);
  if (e.kind === "message") return String(e.data).slice(0, 400);
  if (e.kind === "tool_result") return e.data.ok ? String(e.data.preview ?? "").slice(0, 220) : String(e.data.error ?? "");
  if (e.kind === "finish") {
    const warn = [...(e.data.fact_errors ?? []), ...(e.data.unsupported_numbers ?? []).map((n: string) => `unsupported number ${n}`)];
    return (warn.length ? `⚠ ${warn.join("; ")}\n` : "") + String(e.data.text ?? "").slice(0, 700);
  }
  if (e.kind === "fact_check") return (e.data.errors ?? []).join("; ");
  if (e.kind === "guard" || e.kind === "error") return String(e.data.message ?? JSON.stringify(e.data));
  return null;
}

/* ------------------------------------------------------------------ Worklists */
export function Worklists({ rankings, selected, onSelect }: { rankings: Ranking[]; selected: string | null; onSelect: (z: string) => void }) {
  const queues: [Ranking["queue"], string, string][] = [
    ["response_review", "Response review", "#ff453a"],
    ["verification", "Verify first", "#ffd60a"],
    ["monitor", "Monitor", "#64d2ff"],
  ];
  if (!rankings.length) return <p className="text-sm text-slate-500">No ranking yet. Start a run.</p>;
  return (
    <div className="space-y-4">
      {queues.map(([q, name, color]) => {
        const rows = rankings.filter((r) => r.queue === q);
        if (!rows.length) return null;
        return (
          <div key={q}>
            <div className="mb-1 flex items-center gap-2 text-xs" style={{ color }}><span className="h-2 w-2 rounded-full" style={{ background: color }} />{name} · {rows.length}</div>
            <div className="space-y-1.5">
              {rows.map((r) => {
                const row = (
                  <button key={r.zone_id} onClick={() => onSelect(r.zone_id)}
                    className={`w-full rounded-lg border px-3 py-2 text-left text-sm transition ${selected === r.zone_id ? "border-white/60 bg-white/10" : "border-white/5 bg-white/[0.03] hover:border-white/20"}`}>
                    <div className="flex items-center justify-between gap-2">
                      <span><span className="text-slate-500">#{r.overall_rank}</span> <b>{r.zone_id}</b> {r.label}</span>
                      <span className="tabular-nums">{fmtScore(r)}</span>
                    </div>
                    <div className="mt-1 flex flex-wrap gap-1.5 text-[11px] text-slate-400">
                      <span>F {ind(r.indicators.F)}</span><span>P {ind(r.indicators.P)}</span><span>I {ind(r.indicators.I)}</span><span>X {ind(r.indicators.X)}</span>
                      <span className={`rounded px-1 ${r.confidence === "low" ? "bg-rose-500/20 text-rose-300" : r.confidence === "medium" ? "bg-amber-500/15 text-amber-300" : "bg-emerald-500/15 text-emerald-300"}`}>{r.confidence} confidence</span>
                      {r.life_safety && <span className="rounded bg-rose-600/30 px-1 text-rose-200">life-safety</span>}
                      {r.silent_zone && <span className="rounded bg-sky-500/20 px-1 text-sky-200">silent</span>}
                      {r.conflicts.length > 0 && <span className="rounded bg-fuchsia-500/20 px-1 text-fuchsia-200">conflict</span>}
                    </div>
                  </button>
                );
                return r.conflicts.length ? (
                  <ElectricBorder key={r.zone_id} color="#ff375f" speed={0.8} chaos={0.4} thickness={1} borderRadius={10}>{row}</ElectricBorder>
                ) : row;
              })}
            </div>
          </div>
        );
      })}
      <p className="text-[11px] leading-relaxed text-slate-500">
        Score = 0.25F + 0.30P + 0.30I + 0.15X (demo policy). An unknown indicator contributes its full 0–100 range, so the score is an interval, never a silent zero.
        Life-safety reports go to response review even when they conflict with imagery.
      </p>
    </div>
  );
}

/* ------------------------------------------------------------------ Zone evidence */
export function ZonePanel({ runId, zoneId }: { runId: string | null; zoneId: string | null }) {
  const [z, setZ] = useState<ZoneEvidence | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    setZ(null); setErr(null);
    if (runId && zoneId) api<ZoneEvidence>(`/runs/${runId}/zones/${zoneId}`).then(setZ).catch((e) => setErr(e.message));
  }, [runId, zoneId]);
  if (!zoneId) return <p className="text-sm text-slate-500">Select a zone on the map or in a worklist.</p>;
  if (err) return <p className="text-sm text-rose-400">{err}</p>;
  if (!z) return <p className="text-sm text-slate-500">Loading…</p>;
  const hz = z.evidence.hazard as Record<string, number | string | null> | null;
  const ex = z.evidence.exposure as Record<string, unknown> | null;
  const infra = (ex?.infra ?? null) as null | { health_in_or_adjacent: { name: string | null }[]; schools_in_or_adjacent: unknown[]; road_overlap_m: number };
  return (
    <div className="space-y-3 text-sm">
      <div className="flex items-baseline justify-between">
        <div className="text-lg font-semibold"><DecryptedText text={`${z.zone_id} · ${z.label}`} animateOn="view" speed={30} sequential /></div>
        <div className="tabular-nums text-xl">{fmtScore(z)}</div>
      </div>
      <div className="grid grid-cols-4 gap-2">
        {(["F", "P", "I", "X"] as const).map((k) => {
          const c = z.contributions[k];
          return (
            <div key={k} className="rounded-lg bg-white/[0.04] p-2" title={z.indicator_legend[k]}>
              <div className="text-[11px] text-slate-400">{k} · w {c.weight}</div>
              <div className="text-base font-medium">{ind(c.value)}</div>
              <div className="text-[11px] text-slate-500">adds {c.low === c.high ? c.low : `${c.low}–${c.high}`}</div>
            </div>
          );
        })}
      </div>
      <div className="text-xs text-slate-400">Queue <b className="text-slate-200">{z.queue.replace("_", " ")}</b> · confidence <b className="text-slate-200">{z.confidence}</b>
        {z.confidence_reasons.length > 0 && <> — {z.confidence_reasons.join("; ")}</>}</div>
      {z.conflicts.map((c) => <div key={c} className="rounded-lg border border-fuchsia-400/30 bg-fuchsia-500/10 p-2 text-xs text-fuchsia-100">Conflict: {c}</div>)}
      {z.silent_zone && <div className="rounded-lg border border-sky-400/30 bg-sky-500/10 p-2 text-xs text-sky-100">Silent zone: high candidate water and no reports. Silence is not safety.</div>}
      <div className="text-xs text-slate-400">
        <div>Hazard: {hz ? <>{hz.flood_pct != null ? `${Number(hz.flood_pct).toFixed(2)}% new water` : "no valid pixels"} · valid {(Number(hz.valid_fraction) * 100).toFixed(1)}% · {String(hz.method)}</> : "none"}</div>
        <div>Exposure: {ex ? (ex.synthetic ? `synthetic ${ex.pop_exposed_est}` : `${Math.round(Number(ex.pop_exposed_est))} people on candidate water (est.), ${Math.round(Number(ex.pop_total_est))} in zone`) : "none"}</div>
        {infra && <div>Infrastructure: {infra.health_in_or_adjacent.length} health / {infra.schools_in_or_adjacent.length} schools in or adjacent to water · {Math.round(infra.road_overlap_m)} m major road in water</div>}
        <div>X reason: {z.x_reason}</div>
      </div>
      <div>
        <div className="mb-1 text-xs uppercase tracking-wider text-slate-500">Report claims ({z.evidence.claims.length})</div>
        {z.evidence.claims.length === 0 && <div className="text-xs text-slate-500">None.</div>}
        {z.evidence.claims.map((c) => (
          <div key={c.claim_id} className="mb-1.5 rounded-lg bg-white/[0.04] p-2 text-xs">
            <div><b>{c.incident_type.replace(/_/g, " ")}</b>{c.reported_count != null && ` · ${c.reported_count}`} · {c.review_status} · <span className="text-slate-500">{c.claim_id}</span></div>
            <div className="mt-0.5 italic text-slate-400">&ldquo;{c.excerpt}&rdquo;</div>
          </div>
        ))}
      </div>
    </div>
  );
}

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
      setMsg(`Added ${r.report_id}. Run an update to extract and re-rank.`); setText("");
    } catch (e) { setMsg((e as Error).message); }
    setBusy(false);
  };
  return (
    <div className="space-y-3">
      <div className="tg-scroll max-h-72 space-y-1.5 overflow-auto pr-1">
        {claims.length === 0 && <p className="text-sm text-slate-500">No claims extracted yet.</p>}
        {claims.map((c) => (
          <div key={c.claim_id} className="rounded-lg bg-white/[0.04] p-2 text-xs">
            <div className="flex items-center justify-between gap-2">
              <span><b>{c.incident_type.replace(/_/g, " ")}</b>{c.reported_count != null && ` · ${c.reported_count}`} · {c.zone_id ?? <span className="text-amber-300">{c.geolocation.status}</span>}</span>
              <span className="text-slate-500">{c.source_kind}</span>
            </div>
            <div className="mt-0.5 italic text-slate-400">&ldquo;{c.evidence_excerpt.slice(0, 180)}&rdquo;</div>
            {c.validation_flags.length > 0 && <div className="mt-0.5 text-amber-300">flags: {c.validation_flags.join(", ")}</div>}
            {c.geolocation.note && <div className="text-slate-500">{c.geolocation.note}</div>}
            <div className="mt-1 flex gap-2">
              <span className="text-slate-500">{c.review_status}</span>
              {c.review_status === "unreviewed" && (<>
                <button className="text-emerald-300 hover:underline" onClick={() => review(c, "confirmed")}>confirm</button>
                <button className="text-rose-300 hover:underline" onClick={() => review(c, "rejected")}>reject</button>
              </>)}
            </div>
          </div>
        ))}
      </div>
      <textarea value={text} onChange={(e) => setText(e.target.value)} rows={3} placeholder="Paste a new field report (treated as untrusted data)…"
        className="w-full rounded-lg border border-white/10 bg-black/30 p-2 text-sm outline-none focus:border-cyan-300/40" />
      <button disabled={!text.trim() || busy} onClick={add}
        className="rounded-lg bg-cyan-400/15 px-3 py-1.5 text-sm text-cyan-100 hover:bg-cyan-400/25 disabled:opacity-40">Add report</button>
      {msg && <p className="text-xs text-slate-400">{msg}</p>}
    </div>
  );
}

/* ------------------------------------------------------------------ Verification tasks */
export function TasksPanel({ tasks, liveEnabled, onChange }: { tasks: Task[]; liveEnabled: boolean; onChange: () => void }) {
  const [msg, setMsg] = useState<string | null>(null);
  const [manual, setManual] = useState<Record<string, string>>({});
  const act = async (fn: () => Promise<unknown>) => {
    setMsg(null);
    try { await fn(); onChange(); } catch (e) { setMsg((e as Error).message); }
  };
  if (!tasks.length) return <p className="text-sm text-slate-500">No verification tasks yet.</p>;
  return (
    <div className="space-y-3">
      {tasks.map((t) => (
        <div key={t.task_id} className="rounded-xl border border-white/10 bg-white/[0.03] p-3 text-sm">
          <div className="flex items-center justify-between"><b>{t.zone_id} · {t.zone_label}</b><span className="text-xs text-slate-400">{t.status.replace(/_/g, " ")}</span></div>
          <div className="mt-1 text-xs text-slate-400">{t.reason} · by {t.created_by}</div>
          <ol className="mt-2 list-decimal space-y-0.5 pl-5 text-xs text-slate-300">{t.questions.map((q) => <li key={q}>{q}</li>)}</ol>
          {(t.status === "pending_approval" || t.status === "no_response") && (
            <div className="mt-3 space-y-2">
              <GlareHover width="auto" height="auto" background="rgba(255,69,58,0.15)" borderRadius="10px" borderColor="rgba(255,69,58,0.4)" glareColor="#ffffff">
                <button disabled={!liveEnabled} className="px-3 py-1.5 text-xs disabled:opacity-40"
                  title={liveEnabled ? "" : "Live calls are disabled on the server (LIVE_ACTIONS_ENABLED=false)"}
                  onClick={() => window.confirm(`Place a REAL phone call for ${t.zone_label} to the configured consenting number?`) &&
                    act(() => post(`/tasks/${t.task_id}/approve`, { confirm_live_call: true }))}>
                  Approve &amp; place voice call
                </button>
              </GlareHover>
              <div className="text-[11px] text-slate-500">{liveEnabled ? "Calls go only to the configured consenting number." : "Live calls disabled on server; enter the result manually below."}</div>
              <textarea rows={2} value={manual[t.task_id] ?? ""} onChange={(e) => setManual({ ...manual, [t.task_id]: e.target.value })}
                placeholder="Verification result (e.g. what the local contact said)…" className="w-full rounded-lg border border-white/10 bg-black/30 p-2 text-xs" />
              <button disabled={!manual[t.task_id]?.trim()} className="rounded-lg bg-white/10 px-3 py-1.5 text-xs disabled:opacity-40"
                onClick={() => act(() => post(`/tasks/${t.task_id}/manual-result`, { text: manual[t.task_id] }))}>Save result as evidence</button>
            </div>
          )}
          {t.status === "calling" && (
            <button className="mt-2 rounded-lg bg-white/10 px-3 py-1.5 text-xs" onClick={() => act(() => post(`/tasks/${t.task_id}/poll`))}>Check call status</button>
          )}
          {t.call?.conversation?.transcript && (
            <div className="mt-2 max-h-40 overflow-auto rounded bg-black/30 p-2 text-xs">
              {t.call.conversation.transcript.map((m, i) => <div key={i}><b>{m.role}:</b> {m.message}</div>)}
            </div>
          )}
          {t.result_text && <div className="mt-2 rounded bg-emerald-500/10 p-2 text-xs text-emerald-100">Result: {t.result_text}</div>}
        </div>
      ))}
      {msg && <p className="text-xs text-rose-400">{msg}</p>}
      <p className="text-[11px] text-slate-500">After a result is saved, start an <b>update run</b> to re-extract and re-rank.</p>
    </div>
  );
}

/* ------------------------------------------------------------------ Evaluation */
export function EvalPanel({ runId, zoneIds, scenarioId }: { runId: string | null; zoneIds: string[]; scenarioId: string }) {
  const [ev, setEv] = useState<Evaluation | null>(null);
  const [order, setOrder] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  useEffect(() => { setEv(null); if (runId) api<Evaluation>(`/runs/${runId}/evaluation`).then(setEv).catch(() => {}); }, [runId]);
  if (!runId) return <p className="text-sm text-slate-500">No run.</p>;
  if (!ev) return <p className="text-sm text-slate-500">No evaluation for this run yet.</p>;
  const save = async () => {
    try { await post(`/scenarios/${scenarioId}/reference-ranks`, { order: order.split(/[\s,]+/).filter(Boolean) }); setMsg("Saved. Evaluation uses it on the next run."); }
    catch (e) { setMsg((e as Error).message); }
  };
  return (
    <div className="space-y-2 text-sm">
      <div>Reference ranking: <b>{ev.reference_ranks_source ?? "none"}</b></div>
      {ev.spearman ? <div>Spearman ρ <b>{ev.spearman.rho ?? "N/A"}</b> (n={ev.spearman.n}){ev.top_k && <> · top-{ev.top_k.k} overlap {ev.top_k.overlap}/{ev.top_k.k}</>}</div>
        : <div className="text-slate-400">Spearman: N/A — {ev.ranking_note}</div>}
      <div className="text-slate-400">Pixel metrics: N/A — {ev.pixel_reference_note}</div>
      <div className="rounded-lg bg-white/[0.04] p-2 text-xs">
        <div className="mb-1 text-slate-300">Ablation: image-only (I removed) vs multimodal</div>
        <div>Image-only: {ev.ablation.image_only_order.slice(0, 8).join(" › ")}</div>
        <div>Multimodal: {ev.ablation.multimodal_score_order.slice(0, 8).join(" › ")}</div>
        <div>ρ between them: {ev.ablation.spearman_image_only_vs_multimodal.rho ?? "N/A"} · moved zones: {Object.keys(ev.ablation.rank_changes).length}</div>
      </div>
      <div className="text-xs text-slate-400">Enter an independent reference ranking (e.g. from district officials), best first:</div>
      <input value={order} onChange={(e) => setOrder(e.target.value)} placeholder={zoneIds.slice(0, 5).join(", ")}
        className="w-full rounded-lg border border-white/10 bg-black/30 p-2 text-xs" />
      <button onClick={save} disabled={!order.trim()} className="rounded-lg bg-white/10 px-3 py-1.5 text-xs disabled:opacity-40">Save reference</button>
      {msg && <p className="text-xs text-slate-400">{msg}</p>}
    </div>
  );
}

/* ------------------------------------------------------------------ Brief + WhatsApp */
export function BriefPanel({ runId, liveEnabled }: { runId: string | null; liveEnabled: boolean }) {
  const [briefs, setBriefs] = useState<Brief[]>([]);
  const [lang, setLang] = useState("en-IN");
  const [msg, setMsg] = useState<string | null>(null);
  useEffect(() => { setBriefs([]); if (runId) api<Brief[]>(`/runs/${runId}/brief`).then(setBriefs).catch(() => {}); }, [runId]);
  const b = briefs.find((x) => x.language === lang) ?? briefs[0];
  if (!b) return <p className="text-sm text-slate-500">No brief yet (the Briefing agent writes it at the end of a run).</p>;
  const send = async () => {
    if (!window.confirm("Send this brief by WhatsApp to the configured consenting number?")) return;
    try { const r = await post<{ sid: string; status: string }>(`/runs/${runId}/whatsapp`, { confirm_send: true, language: b.language }); setMsg(`Sent: ${r.status} (${r.sid})`); }
    catch (e) { setMsg((e as Error).message); }
  };
  return (
    <div className="space-y-2">
      <div className="flex gap-2 text-xs">
        {briefs.map((x) => (
          <button key={x.language} onClick={() => setLang(x.language)}
            className={`rounded-full px-2 py-0.5 ${b.language === x.language ? "bg-cyan-400/20 text-cyan-100" : "bg-white/5 text-slate-400"}`}>
            {x.language}{x.translated_by ? ` (${x.translated_by})` : ""}
          </button>
        ))}
      </div>
      <pre className="tg-scroll max-h-80 overflow-auto whitespace-pre-wrap rounded-lg bg-black/30 p-3 text-xs leading-relaxed text-slate-200">{b.text}</pre>
      <button onClick={send} disabled={!liveEnabled} title={liveEnabled ? "" : "Live messaging disabled on the server"}
        className="rounded-lg bg-emerald-400/15 px-3 py-1.5 text-xs text-emerald-100 disabled:opacity-40">Send via WhatsApp</button>
      {msg && <p className="text-xs text-slate-400">{msg}</p>}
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
  return (
    <div className="flex h-full flex-col gap-2">
      <div className="tg-scroll max-h-72 flex-1 space-y-2 overflow-auto pr-1 text-sm">
        {history.length === 0 && <p className="text-slate-500">Ask about this run, e.g. “Why is Z08 first?” or “Which zones lack reports?”</p>}
        {history.map((m, i) => (
          <div key={i} className={m.role === "user" ? "text-cyan-100" : "text-slate-200"}>
            <b>{m.role === "user" ? "You" : "Copilot"}:</b> <span className="whitespace-pre-wrap">{m.content}</span>
            {m.warn && m.warn.length > 0 && <div className="text-xs text-amber-300">⚠ numbers not found in tool results: {m.warn.join(", ")}</div>}
          </div>
        ))}
        {busy && <p className="text-slate-500">Thinking with tools…</p>}
      </div>
      <div className="flex gap-2">
        <input value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === "Enter" && ask()} disabled={!runId}
          placeholder="Ask the copilot…" className="flex-1 rounded-lg border border-white/10 bg-black/30 px-3 py-1.5 text-sm" />
        <button onClick={ask} disabled={busy || !runId} className="rounded-lg bg-cyan-400/15 px-3 text-sm disabled:opacity-40">Ask</button>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ How a run flows (Stepper) */
export function RunFlow({ run }: { run: Run | null }) {
  const steps = ["hazard", "exposure", "reports", "ranking", "verification", "evaluation", "briefing"];
  const done = useMemo(() => new Set(run?.completed_agents ?? []), [run]);
  const current = steps.findIndex((s) => !done.has(s));
  if (run && run.status === "completed" && done.size === 0)
    return <p className="text-sm text-slate-400">Run {run.run_id} was produced by the deterministic pipeline (no LLM agents). Start a multi-agent run to see each agent&apos;s progress.</p>;
  return (
    <Stepper step={current === -1 ? steps.length : current + 1} indicator="numbers" theme="dark" accentColor="#7cf3ff"
      disableStepIndicators showFooter={false} transition="fade">
      {steps.map((s) => (
        <Step key={s}>
          <div className="py-1 text-sm">
            <b className="capitalize">{s}</b> agent — {done.has(s) ? (run?.validation_failures?.includes(s) ? "completed, failed validation" : "completed") : run?.status === "running" ? "pending" : "not run"}
          </div>
        </Step>
      ))}
    </Stepper>
  );
}
