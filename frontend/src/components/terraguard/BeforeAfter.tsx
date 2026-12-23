"use client";

import { useMemo, useState } from "react";

import { API, type Overlay, type Ranking } from "@/lib/api";

import { danger } from "./ui";

const fmt = (s?: string) => (s ? new Date(s).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }) : "");

/**
 * Before / after comparison of the two Sentinel-1 radar images used for the run. Drag the divider to compare.
 * Zone outlines and danger % are drawn on top in the same red / yellow / green as the map.
 */
export default function BeforeAfter({ overlays, zones, rankings, preDate, postDate, selected, onSelect }: {
  overlays: Record<string, Overlay>; zones: GeoJSON.FeatureCollection; rankings: Ranking[];
  preDate?: string; postDate?: string; selected: string | null; onSelect: (z: string) => void;
}) {
  const [pos, setPos] = useState(50);
  const [water, setWater] = useState(true);
  const [[minLat, minLon], [maxLat, maxLon]] = overlays.post.bounds;
  const aspect = ((maxLon - minLon) * Math.cos((((minLat + maxLat) / 2) * Math.PI) / 180)) / (maxLat - minLat);
  const byId = useMemo(() => Object.fromEntries(rankings.map((r) => [r.zone_id, r])), [rankings]);
  const x = (lon: number) => ((lon - minLon) / (maxLon - minLon)) * 100;
  const y = (lat: number) => ((maxLat - lat) / (maxLat - minLat)) * 100;
  const shapes = zones.features.map((f) => {
    const ring = (f.geometry as GeoJSON.Polygon).coordinates[0];
    const pts = ring.slice(0, -1);
    const cx = pts.reduce((s, p) => s + p[0], 0) / pts.length;
    const cy = pts.reduce((s, p) => s + p[1], 0) / pts.length;
    return { id: f.properties!.zone_id as string, d: ring.map((p, i) => `${i ? "L" : "M"}${x(p[0]).toFixed(2)} ${y(p[1]).toFixed(2)}`).join(" ") + "Z", cx: x(cx), cy: y(cy) };
  });
  const img = (o: Overlay) => `${API}/overlays/${o.file}`;

  return (
    <div>
      <div className="relative w-full select-none overflow-hidden rounded-[18px] bg-black" style={{ aspectRatio: String(aspect) }}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={img(overlays.post)} alt={`Radar image after the flood, ${fmt(postDate)}`} className="absolute inset-0 h-full w-full" draggable={false} />
        {water && overlays.classes && (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={img(overlays.classes)} alt="" className="absolute inset-0 h-full w-full" draggable={false} />
        )}
        <div className="absolute inset-0" style={{ clipPath: `inset(0 ${100 - pos}% 0 0)` }}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={img(overlays.pre)} alt={`Radar image before the flood, ${fmt(preDate)}`} className="absolute inset-0 h-full w-full" draggable={false} />
        </div>

        <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="pointer-events-none absolute inset-0 h-full w-full">
          {shapes.map((s) => {
            const r = byId[s.id];
            const c = r ? danger(r).color : "#ffffff";
            return <path key={s.id} d={s.d} fill={r ? c : "none"} fillOpacity={selected === s.id ? 0.16 : 0.07} stroke={c}
              strokeWidth={selected === s.id ? 2.5 : 1.5} vectorEffect="non-scaling-stroke" />;
          })}
        </svg>

        <div className="pointer-events-none absolute inset-y-0 w-px bg-white/90" style={{ left: `${pos}%` }}>
          <div className="absolute left-1/2 top-1/2 grid h-9 w-9 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full border border-white/70 bg-[#15181b]/85 text-[11px] text-white backdrop-blur">
            ‹ ›
          </div>
        </div>
        <input type="range" min={0} max={100} step={0.5} value={pos} onChange={(e) => setPos(Number(e.target.value))}
          aria-label="Drag to compare the radar image before and after the flood"
          className="absolute inset-0 h-full w-full cursor-ew-resize opacity-0" />

        {shapes.map((s) => {
          const r = byId[s.id];
          if (!r) return null;
          const d = danger(r);
          return (
            <button key={s.id} onClick={() => onSelect(s.id)} style={{ left: `${s.cx}%`, top: `${s.cy}%` }}
              className="absolute z-10 -translate-x-1/2 -translate-y-1/2 rounded-lg border px-2.5 py-1 text-center backdrop-blur-md transition-transform hover:scale-105"
              aria-label={`${s.id} ${r.label}, danger ${d.pct}%`}>
              <span className="absolute inset-0 rounded-lg" style={{ background: "#0d1012", opacity: 0.7 }} />
              <span className="absolute inset-0 rounded-lg border" style={{ borderColor: d.color }} />
              <span className="relative block text-[17px] font-medium leading-tight tg-num" style={{ color: d.color }}>{d.pct}%</span>
              <span className="relative block text-[10px] leading-tight text-white/75">{s.id}</span>
            </button>
          );
        })}

        <span className="pointer-events-none absolute left-3 top-3 rounded-md bg-[#0d1012]/75 px-2 py-1 text-[11px] text-white">Before · {fmt(preDate)}</span>
        <span className="pointer-events-none absolute right-3 top-3 rounded-md bg-[#0d1012]/75 px-2 py-1 text-[11px] text-white">After · {fmt(postDate)}</span>
      </div>
      <div className="mt-3 flex flex-wrap items-center justify-between gap-3 text-[11px] text-[var(--tg-faint)]">
        <span>Sentinel-1 radar. Water is smooth and shows dark. Drag across the image to compare.</span>
        <label className="flex cursor-pointer items-center gap-2 text-[var(--tg-muted)]">
          <input type="checkbox" checked={water} onChange={(e) => setWater(e.target.checked)} className="accent-[#5eeaff]" />
          <span className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-sm bg-[#5eeaff]" />Show new water on the after image</span>
        </label>
      </div>
    </div>
  );
}
