"use client";

import { ChevronLeft, ChevronRight, Loader2, Pause, Play } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";

import { API, api, post, type Overlay } from "@/lib/api";

import { btnGhost, btnPrimary } from "./panels";

type ZoneVal = { pct: number | null; new_water_m2: number; valid_fraction?: number };
type Frame = {
  date: string; scene: string; baseline: boolean; days_from_event?: number; new_water_m2: number;
  valid_fraction: number | null; zones: Record<string, ZoneVal>; overlays: { radar: Overlay; water?: Overlay };
};
type Trend = { label: string; key: string; peak_date?: string; label_zone?: string; peak_km2?: number };
type Timeline = {
  run_id: string; status: "running" | "completed" | "failed"; planned: number | null; frames: Frame[]; error: string | null;
  event_date?: string; trends?: Record<string, Trend>; overall?: Trend;
};

const WATER = "#5eeaff";
const TREND_COLOR: Record<string, string> = {
  rising: "var(--tg-red)", stuck: "var(--tg-orange)", falling: "var(--tg-yellow)", drained: "var(--tg-green)", low: "var(--tg-green)", unknown: "var(--tg-faint)",
};
const TREND_ACTION: Record<string, string> = {
  rising: "Act now: water is still spreading",
  stuck: "Water is not going down: check for waterlogging and disease",
  falling: "Shift to relief and recovery",
  drained: "Water has drained: assess damage",
  low: "Little flood water seen",
  unknown: "Not enough radar passes to tell",
};
const day = (s: string) => new Date(s + "T00:00:00Z").toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
const km2 = (m2: number) => (m2 / 1e6).toFixed(m2 >= 1e7 ? 1 : 2);

export function FloodTimeline({ runId, zones }: { runId: string; zones: GeoJSON.FeatureCollection | null }) {
  const [t, setT] = useState<Timeline | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [i, setI] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const load = useCallback(async () => {
    const x = await api<Timeline | null>(`/runs/${runId}/timeline`).catch(() => null);
    setT(x);
    setLoaded(true);
    return x;
  }, [runId]);

  useEffect(() => { const id = setTimeout(load, 0); return () => clearTimeout(id); }, [load]);
  useEffect(() => {
    if (t?.status !== "running") return;
    const id = setInterval(load, 4000);
    return () => clearInterval(id);
  }, [t?.status, load]);

  const frames = useMemo(() => t?.frames ?? [], [t]);
  const n = frames.length;
  const cur = frames[Math.min(i, Math.max(n - 1, 0))];

  useEffect(() => {
    if (!playing || n < 2) return;
    const id = setInterval(() => setI((k) => (k + 1) % n), 1400);
    return () => clearInterval(id);
  }, [playing, n]);

  // Preload every frame image so playback does not flicker.
  useEffect(() => {
    frames.forEach((f) => [f.overlays.radar, f.overlays.water].forEach((o) => { if (o) { const im = new Image(); im.src = `${API}/overlays/${o.file}`; } }));
  }, [frames]);

  const startBuild = async () => {
    setErr(null);
    try { await post(`/runs/${runId}/timeline`); await load(); } catch (e) { setErr((e as Error).message); }
  };

  if (!loaded) return null;
  if (!t || t.status === "failed") {
    return (
      <div className="flex flex-wrap items-center justify-between gap-4">
        <p className="max-w-xl text-[13px] leading-relaxed text-[var(--tg-muted)]">
          Fetch every Sentinel-1 radar pass over this area for about two months after the flood date and measure the new water on each one.
          It downloads one radar image per pass, so the first build takes a few minutes.
          {t?.error && <span className="mt-2 block text-[var(--tg-red)]">Last attempt failed: {t.error}</span>}
          {err && <span className="mt-2 block text-[var(--tg-red)]">{err}</span>}
        </p>
        <button onClick={startBuild} className={btnPrimary}><Play size={14} />Build the timeline</button>
      </div>
    );
  }

  const max = Math.max(...frames.map((f) => f.new_water_m2), 1);
  const peakIdx = frames.reduce((b, f, k) => (f.new_water_m2 > frames[b].new_water_m2 ? k : b), 0);
  const building = t.status === "running";
  const trendKeys = Object.keys(t.trends ?? {}).sort();

  return (
    <div>
      {building && (
        <div className="mb-4 flex items-center gap-2 text-[13px] text-[var(--tg-muted)]">
          <Loader2 size={14} className="animate-spin" />
          Reading radar pass {Math.min(n + 1, t.planned ?? n + 1)} of {t.planned ?? "?"}. Passes appear below as they finish.
        </div>
      )}

      {t.overall && (
        <p className="mb-5 max-w-3xl text-[17px] font-light leading-relaxed text-[var(--tg-text)]">
          Flood water peaked on the radar pass of <b className="font-medium">{day(t.overall.peak_date!)}</b> at <b className="font-medium tg-num">{t.overall.peak_km2} km²</b>.
          {" "}On the latest pass the area overall is <b className="font-medium" style={{ color: TREND_COLOR[t.overall.key] }}>{t.overall.label.toLowerCase()}</b>.
        </p>
      )}

      {cur && (
        <div className="grid gap-6 lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
          <div>
            <FramePicture frame={cur} zones={zones} />
            <div className="mt-3 flex items-center gap-2">
              <button onClick={() => setPlaying((p) => !p)} disabled={n < 2} className={btnGhost} aria-label={playing ? "Pause" : "Play the timeline"}>
                {playing ? <Pause size={14} /> : <Play size={14} />}{playing ? "Pause" : "Play"}
              </button>
              <button onClick={() => { setPlaying(false); setI((k) => (k - 1 + n) % n); }} className={btnGhost} aria-label="Previous pass"><ChevronLeft size={14} /></button>
              <button onClick={() => { setPlaying(false); setI((k) => (k + 1) % n); }} className={btnGhost} aria-label="Next pass"><ChevronRight size={14} /></button>
              <span className="ml-2 text-[13px] text-[var(--tg-muted)]">
                {cur.baseline ? `${day(cur.date)} · before the flood, the reference image` :
                  `${day(cur.date)} · ${cur.days_from_event! >= 0 ? `${cur.days_from_event} days after` : `${-cur.days_from_event!} days before`} the flood date`}
              </span>
            </div>
          </div>

          <div>
            <div className="mb-2 text-xs text-[var(--tg-faint)]">New flood water on each radar pass, km²</div>
            <div className="flex h-[180px] items-end gap-[2px] border-b border-[var(--tg-line)]" role="list">
              {frames.map((f, k) => {
                const h = Math.max(2, (f.new_water_m2 / max) * 150);
                const on = k === Math.min(i, n - 1);
                return (
                  <button key={f.date} role="listitem" onClick={() => { setPlaying(false); setI(k); }}
                    title={`${day(f.date)}: ${km2(f.new_water_m2)} km² new water`}
                    aria-label={`${day(f.date)}: ${km2(f.new_water_m2)} square kilometres of new water`}
                    className="group relative flex h-full flex-1 flex-col items-center justify-end">
                    {(on || k === peakIdx) && <span className="mb-1 text-[11px] tg-num text-[var(--tg-text)]">{km2(f.new_water_m2)}</span>}
                    <span className="w-full max-w-[34px] rounded-t-[4px] transition-opacity group-hover:opacity-100"
                      style={{ height: h, background: WATER, opacity: on ? 1 : 0.4 }} />
                  </button>
                );
              })}
              {building && t.planned && Array.from({ length: Math.max(0, t.planned - n) }).map((_, k) => (
                <span key={k} className="flex h-full flex-1 items-end justify-center"><span className="h-[2px] w-full max-w-[34px] bg-[var(--tg-line)]" /></span>
              ))}
            </div>
            <div className="mt-1 flex gap-[2px]">
              {frames.map((f) => <span key={f.date} className="flex-1 text-center text-[10px] text-[var(--tg-faint)] tg-num">{day(f.date)}</span>)}
              {building && t.planned && Array.from({ length: Math.max(0, t.planned - n) }).map((_, k) => <span key={k} className="flex-1" />)}
            </div>

            {trendKeys.length > 0 && (
              <div className="mt-6">
                <div className="mb-2 text-xs text-[var(--tg-faint)]">Each zone on the latest pass</div>
                <table className="w-full text-[13px]">
                  <thead className="sr-only"><tr><th>Zone</th><th>Trend</th><th>What it means</th></tr></thead>
                  <tbody>
                    {trendKeys.map((z) => {
                      const tr = t.trends![z];
                      return (
                        <tr key={z} className="border-t border-[var(--tg-line)]">
                          <td className="py-2 pr-3 text-[var(--tg-text)]">{tr.label_zone}</td>
                          <td className="py-2 pr-3 whitespace-nowrap">
                            <span className="mr-1.5 inline-block h-2 w-2 rounded-full align-middle" style={{ background: TREND_COLOR[tr.key] }} />
                            <span className="text-[var(--tg-text)]">{tr.label}</span>
                          </td>
                          <td className="py-2 text-[var(--tg-muted)]">{TREND_ACTION[tr.key]}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      <p className="mt-6 max-w-3xl text-[11px] leading-relaxed text-[var(--tg-faint)]">
        Every pass is compared with the same before-flood image, using the same thresholds as the main result. Sentinel-1 passes over this area every 12 days,
        so these are snapshots: water that rises and drains between two passes is not seen.
      </p>
    </div>
  );
}

/** One radar pass with its new water and each zone's share of new water. */
function FramePicture({ frame, zones }: { frame: Frame; zones: GeoJSON.FeatureCollection | null }) {
  const [[minLat, minLon], [maxLat, maxLon]] = frame.overlays.radar.bounds;
  const aspect = ((maxLon - minLon) * Math.cos((((minLat + maxLat) / 2) * Math.PI) / 180)) / (maxLat - minLat);
  const x = (lon: number) => ((lon - minLon) / (maxLon - minLon)) * 100;
  const y = (lat: number) => ((maxLat - lat) / (maxLat - minLat)) * 100;
  return (
    <div className="relative mx-auto w-full overflow-hidden rounded-[18px] bg-black" style={{ aspectRatio: String(aspect), maxWidth: `${Math.round(480 * aspect)}px` }}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={`${API}/overlays/${frame.overlays.radar.file}`} alt={`Radar image of ${day(frame.date)}`} className="absolute inset-0 h-full w-full" />
      {frame.overlays.water && (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={`${API}/overlays/${frame.overlays.water.file}`} alt="" className="absolute inset-0 h-full w-full" />
      )}
      {!frame.baseline && zones && zones.features.length <= 9 && zones.features.map((f) => {
        const id = f.properties!.zone_id as string;
        const v = frame.zones[id]?.pct;
        const ring = (f.geometry as GeoJSON.Polygon).coordinates[0].slice(0, -1);
        const cx = ring.reduce((s, p) => s + p[0], 0) / ring.length, cy = ring.reduce((s, p) => s + p[1], 0) / ring.length;
        return (
          <span key={id} className="absolute -translate-x-1/2 -translate-y-1/2 rounded-lg border border-white/30 bg-[#0d1012]/75 px-2 py-0.5 text-[14px] tg-num text-white backdrop-blur"
            style={{ left: `${x(cx)}%`, top: `${y(cy)}%` }}>
            {v == null ? "no data" : `${v.toFixed(0)}% water`}
          </span>
        );
      })}
      <span className="absolute left-3 top-3 rounded-lg bg-[#0d1012]/80 px-2.5 py-1 text-[13px] text-white tg-num">{day(frame.date)}</span>
    </div>
  );
}
