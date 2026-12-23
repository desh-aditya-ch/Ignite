"use client";

import { BellRing, Copy, FileText, Loader2, PhoneCall, Play } from "lucide-react";
import { useCallback, useEffect, useState } from "react";

import { API, api, post, type Brief, type Overlay, type Ranking, type Run, type ScenarioDetail, type Task } from "@/lib/api";

import { btnGhost, btnPrimary, TasksPanel } from "./panels";
import { danger, plain } from "./ui";

const fmtDay = (s?: string | null) => (s ? new Date(s).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }) : "");

/* ------------------------------------------------------------------ Telugu brief + verification calls */

export function FieldBrief({ runId, tasks, liveEnabled, onChange, onTestAlarm }: {
  runId: string | null; tasks: Task[]; liveEnabled: boolean; onChange: () => void; onTestAlarm?: () => void;
}) {
  const [briefs, setBriefs] = useState<Brief[]>([]);
  const [lang, setLang] = useState("te-IN");
  const [busy, setBusy] = useState<"brief" | "calls" | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!runId) return;
    let live = true;
    api<Brief[]>(`/runs/${runId}/brief`).then((b) => { if (live) setBriefs(b); }).catch(() => {});
    return () => { live = false; };
  }, [runId]);

  const make = async () => {
    if (!runId) return;
    setBusy("brief"); setMsg(null);
    try { setBriefs(await post<Brief[]>(`/runs/${runId}/field-brief`, { language: "te-IN" })); setLang("te-IN"); }
    catch (e) { setMsg((e as Error).message); }
    setBusy(null);
  };
  const plan = async () => {
    if (!runId) return;
    setBusy("calls"); setMsg(null);
    try {
      const r = await post<{ created: string[]; existing: string[] }>(`/runs/${runId}/call-plan`);
      if (!r.created.length && !r.existing.length) setMsg("No zone is high danger, so no call is needed.");
      onChange();
    } catch (e) { setMsg((e as Error).message); }
    setBusy(null);
  };
  const b = briefs.find((x) => x.language === lang) ?? briefs[0];
  const open = tasks.filter((t) => t.status !== "closed");

  return (
    <div className="grid gap-10 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
      <div>
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="text-[15px] text-[var(--tg-text)]">Brief for the district team</div>
            <div className="mt-0.5 text-xs text-[var(--tg-faint)]">Written from this page&apos;s numbers only, then translated to Telugu by Sarvam.</div>
          </div>
          <button onClick={make} disabled={!runId || busy === "brief"} className={b ? btnGhost : btnPrimary}>
            {busy === "brief" ? <Loader2 size={14} className="animate-spin" /> : <FileText size={14} />}{b ? "Write again" : "Write Telugu brief"}
          </button>
        </div>
        {b ? (<>
          <div className="mb-2 flex items-center gap-1.5">
            {[...briefs].sort((x) => (x.language === "te-IN" ? -1 : 1)).map((x) => (
              <button key={x.language} onClick={() => setLang(x.language)}
                className={`h-8 rounded-lg px-3 text-xs ${b.language === x.language ? "bg-white text-[#111]" : "bg-[var(--tg-raised)] text-[var(--tg-muted)] hover:text-white"}`}>
                {x.language === "te-IN" ? "తెలుగు Telugu" : x.language === "en-IN" ? "English" : x.language}
              </button>
            ))}
            <button onClick={() => { navigator.clipboard.writeText(b.text); setCopied(true); setTimeout(() => setCopied(false), 1500); }}
              className="ml-auto flex h-8 items-center gap-1.5 rounded-lg px-3 text-xs text-[var(--tg-muted)] hover:text-white"><Copy size={13} />{copied ? "Copied" : "Copy"}</button>
          </div>
          <div className="tg-scroll max-h-[440px] overflow-auto whitespace-pre-wrap rounded-xl border border-[var(--tg-line)] p-5 text-[14px] leading-relaxed text-[var(--tg-text)]">{plain(b.text)}</div>
        </>) : (
          <p className="rounded-xl border border-dashed border-[var(--tg-line)] p-5 text-[13px] text-[var(--tg-faint)]">
            One click turns the results for this area into a short brief: the situation, which places to respond to first, which to verify, and the next step.
          </p>
        )}
      </div>

      <div>
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="text-[15px] text-[var(--tg-text)]">Verification calls</div>
            <div className="mt-0.5 text-xs text-[var(--tg-faint)]">An AI voice agent asks a local contact three neutral questions. Every call needs your approval. If the answer reports danger, a loud alarm goes off here for the control room.</div>
          </div>
          {onTestAlarm && <button onClick={onTestAlarm} className={btnGhost} title="Play the danger alarm so you can check the speaker volume"><BellRing size={14} />Test alarm</button>}
          {open.length === 0 && (
            <button onClick={plan} disabled={!runId || busy === "calls"} className={btnGhost}>
              {busy === "calls" ? <Loader2 size={14} className="animate-spin" /> : <PhoneCall size={14} />}Plan calls
            </button>
          )}
        </div>
        {open.length > 0 ? <div className="tg-scroll max-h-[520px] overflow-auto pr-1"><TasksPanel tasks={open} liveEnabled={liveEnabled} onChange={onChange} single /></div> : (
          <p className="rounded-xl border border-dashed border-[var(--tg-line)] p-5 text-[13px] text-[var(--tg-faint)]">
            Plans one call for each high-danger zone that has no report from the ground yet. Nothing is dialled until you approve it.
          </p>
        )}
        {msg && <p className="mt-3 text-xs text-[var(--tg-muted)]">{msg}</p>}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ Flood vs dry */

type Side = { date?: string; run: Run | null; rankings: Ranking[]; zones: GeoJSON.FeatureCollection | null };
type ControlInfo = { suggested_date: string; date: string | null; control: null | { scenario_id: string; run_id: string | null; status: string | null; progress?: { label: string; step: number } | null; error?: string | null } };

export function FloodVsDry({ scenarioId, flood }: { scenarioId: string; flood: Side }) {
  const [info, setInfo] = useState<ControlInfo | null>(null);
  const [dry, setDry] = useState<Side | null>(null);
  const [date, setDate] = useState("");
  const [err, setErr] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const i = await api<ControlInfo>(`/scenarios/${scenarioId}/dry-control`);
      setInfo(i);
      setDate((d) => d || i.date || i.suggested_date);
      if (i.control?.status === "completed" && i.control.run_id) {
        const csid = i.control.scenario_id;
        const [s, runs, rk] = await Promise.all([
          api<ScenarioDetail>(`/scenarios/${csid}`), api<Run[]>(`/scenarios/${csid}/runs`), api<Ranking[]>(`/runs/${i.control.run_id}/rankings`),
        ]);
        setDry({ date: i.date ?? undefined, run: runs.find((r) => r.run_id === i.control!.run_id) ?? runs[0] ?? null, rankings: rk, zones: s.zones });
      }
    } catch (e) { setErr((e as Error).message); }
  }, [scenarioId]);

  useEffect(() => {
    const t = setTimeout(load, 0);
    return () => clearTimeout(t);
  }, [load]);
  const running = info?.control?.status === "queued" || info?.control?.status === "running";
  useEffect(() => {
    if (!running) return;
    const t = setInterval(load, 4000);
    return () => clearInterval(t);
  }, [running, load]);

  const start = async () => {
    setErr(null);
    try { await post(`/scenarios/${scenarioId}/dry-control`, { date }); setDry(null); load(); }
    catch (e) { setErr((e as Error).message); }
  };

  const fw = water(flood.run), dw = water(dry?.run ?? null);
  return (
    <div>
      <div className="mb-6 flex flex-wrap items-end gap-3">
        <label className="text-xs text-[var(--tg-muted)]">
          <span className="mb-1.5 block">Dry date to compare</span>
          <input type="date" value={date} max={flood.date?.slice(0, 10)} min="2016-01-01" onChange={(e) => setDate(e.target.value)}
            className="h-10 rounded-xl border border-[var(--tg-line)] bg-[var(--tg-raised)] px-3 text-[13px] text-[var(--tg-text)] [color-scheme:dark]" />
        </label>
        <button onClick={start} disabled={!date || running} className={dry ? btnGhost : btnPrimary}>
          {running ? <Loader2 size={14} className="animate-spin" /> : <Play size={13} />}{dry ? "Run this date" : "Run dry date"}
        </button>
        <span className="text-xs text-[var(--tg-faint)]">Mid-April is the driest time in Andhra Pradesh, before the monsoon.</span>
      </div>
      {running && <p className="mb-6 text-[13px] text-[var(--tg-muted)]">Predicting the dry date: {info?.control?.progress?.label ?? "queued"}. About one to three minutes.</p>}
      {info?.control?.status === "failed" && <p className="mb-6 text-[13px] text-[var(--tg-red)]">{plain(info.control.error)}</p>}
      {err && <p className="mb-6 text-[13px] text-[var(--tg-red)]">{err}</p>}

      <div className="grid gap-8 md:grid-cols-2">
        <SideView title="Flood date" side={flood} />
        {dry ? <SideView title="Dry date" side={dry} /> : (
          <div className="grid min-h-[240px] place-items-center rounded-[18px] border border-dashed border-[var(--tg-line)] p-6 text-center text-[13px] text-[var(--tg-faint)]">
            {running ? "Waiting for the dry-date result." : "Run the same area on a dry date to see what the radar finds when there is no flood."}
          </div>
        )}
      </div>
      {dry && fw != null && dw != null && (
        <p className="mt-6 max-w-3xl text-[15px] leading-relaxed text-[var(--tg-muted)]">
          {dw < fw
            ? <>Same area, same method. The radar finds <span className="text-[var(--tg-text)]">{fw.toFixed(2)} km²</span> of new water on the flood date and <span className="text-[var(--tg-text)]">{dw.toFixed(2)} km²</span> on the dry date{dw > 0 ? `, about ${Math.round(fw / dw)} times less` : ""}. The colours come from the data, not from the method.</>
            : <>The dry date shows as much new water as the flood date ({dw.toFixed(2)} against {fw.toFixed(2)} km²). Pick another dry date or check the radar images.</>}
        </p>
      )}
    </div>
  );
}

function water(run: Run | null) {
  return run?.hazard?.new_water_m2 != null ? run.hazard.new_water_m2 / 1e6 : null;
}

function SideView({ title, side }: { title: string; side: Side }) {
  const hz = side.run?.hazard;
  const ov = hz?.overlays as Record<string, Overlay> | undefined;
  const w = water(side.run);
  const people = side.run?.exposure?.pop_exposed_total_est;
  const red = side.rankings.filter((r) => danger(r).level === "red").length;
  return (
    <div>
      <div className="mb-3 flex items-baseline justify-between">
        <span className="text-[15px] text-[var(--tg-text)]">{title}</span>
        <span className="text-xs text-[var(--tg-faint)]">{fmtDay(side.date)} · radar {fmtDay(hz?.post_datetime)}</span>
      </div>
      {ov?.post && <RadarAfter post={ov.post} classes={ov.classes} zones={side.zones} rankings={side.rankings} />}
      <div className="mt-4 grid grid-cols-3 border-y border-[var(--tg-line)]">
        <Mini label="New water" value={w != null ? `${w.toFixed(2)} km²` : "n/a"} />
        <Mini label="People on it" value={people != null ? Math.round(people).toLocaleString() : "n/a"} />
        <Mini label="High danger" value={side.rankings.length ? `${red} of ${side.rankings.length}` : "n/a"} />
      </div>
    </div>
  );
}

function Mini({ label, value }: { label: string; value: string }) {
  return (
    <div className="border-[var(--tg-line)] py-3 pl-3 first:pl-0 [&:not(:first-child)]:border-l">
      <div className="text-[11px] text-[var(--tg-faint)]">{label}</div>
      <div className="mt-1 text-[18px] font-light tg-num text-[var(--tg-text)]">{value}</div>
    </div>
  );
}

/** The after-flood radar image with new water and each zone's danger %, as a static picture. */
function RadarAfter({ post, classes, zones, rankings }: { post: Overlay; classes?: Overlay; zones: GeoJSON.FeatureCollection | null; rankings: Ranking[] }) {
  const [[minLat, minLon], [maxLat, maxLon]] = post.bounds;
  const aspect = ((maxLon - minLon) * Math.cos((((minLat + maxLat) / 2) * Math.PI) / 180)) / (maxLat - minLat);
  const x = (lon: number) => ((lon - minLon) / (maxLon - minLon)) * 100;
  const y = (lat: number) => ((maxLat - lat) / (maxLat - minLat)) * 100;
  const byId = Object.fromEntries(rankings.map((r) => [r.zone_id, r]));
  return (
    <div className="relative w-full overflow-hidden rounded-[18px] bg-black" style={{ aspectRatio: String(aspect) }}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={`${API}/overlays/${post.file}`} alt="Radar image after the date" className="absolute inset-0 h-full w-full" />
      {classes && (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={`${API}/overlays/${classes.file}`} alt="" className="absolute inset-0 h-full w-full" />
      )}
      {zones && zones.features.length <= 9 && zones.features.map((f) => {
        const id = f.properties!.zone_id as string;
        const r = byId[id];
        if (!r) return null;
        const d = danger(r);
        const ring = (f.geometry as GeoJSON.Polygon).coordinates[0].slice(0, -1);
        const cx = ring.reduce((s, p) => s + p[0], 0) / ring.length, cy = ring.reduce((s, p) => s + p[1], 0) / ring.length;
        return (
          <span key={id} className="absolute -translate-x-1/2 -translate-y-1/2 rounded-lg border bg-[#0d1012]/75 px-2 py-0.5 text-[15px] tg-num backdrop-blur"
            style={{ left: `${x(cx)}%`, top: `${y(cy)}%`, borderColor: d.color, color: d.color }}>{d.pct}%</span>
        );
      })}
    </div>
  );
}
