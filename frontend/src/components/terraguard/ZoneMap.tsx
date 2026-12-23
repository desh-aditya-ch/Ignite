"use client";

import L from "leaflet";
import { Minus, Plus } from "lucide-react";
import { useEffect, useMemo, useRef } from "react";
import { CircleMarker, GeoJSON, ImageOverlay, LayerGroup, MapContainer, Marker, Pane, TileLayer, Tooltip, useMap } from "react-leaflet";

import { API, type Claim, type Overlay, type Ranking } from "@/lib/api";

import { danger } from "./ui";

export type MapLayer = "danger" | "heat" | "water" | "pre" | "post" | "zones" | "health" | "claims";

const ESRI = "https://server.arcgisonline.com/ArcGIS/rest/services";
const STOPS: [number, [number, number, number]][] = [
  [0, [16, 58, 60]], [18, [27, 104, 76]], [32, [70, 150, 64]], [46, [170, 190, 60]],
  [58, [232, 186, 58]], [70, [239, 132, 44]], [84, [224, 70, 46]], [100, [196, 40, 40]],
];

function colorAt(v: number): [number, number, number] {
  for (let i = 1; i < STOPS.length; i++) {
    const [b, cb] = STOPS[i];
    const [a, ca] = STOPS[i - 1];
    if (v <= b) {
      const t = (v - a) / (b - a);
      return [0, 1, 2].map((k) => Math.round(ca[k] + (cb[k] - ca[k]) * t)) as [number, number, number];
    }
  }
  return STOPS[STOPS.length - 1][1];
}

function centroid(f: GeoJSON.Feature): [number, number] {
  const ring = (f.geometry as GeoJSON.Polygon).coordinates[0];
  const pts = ring.slice(0, -1);
  return [pts.reduce((s, p) => s + p[0], 0) / pts.length, pts.reduce((s, p) => s + p[1], 0) / pts.length];
}

/**
 * Smooth priority surface: Gaussian-weighted interpolation of each zone's mid score (midpoint of its interval)
 * across the area of interest, with contour lines every 8 points. It only renders the ranking data.
 */
function buildHeat(zones: GeoJSON.FeatureCollection, rankings: Ranking[], bbox: [number, number, number, number]) {
  if (typeof document === "undefined" || !rankings.length) return null;
  const byZone = new Map(rankings.map((r) => [r.zone_id, (r.score_low + r.score_high) / 2]));
  const pts = zones.features
    .filter((f) => byZone.has(f.properties?.zone_id))
    .map((f) => ({ c: centroid(f), v: byZone.get(f.properties!.zone_id)! }));
  if (!pts.length) return null;
  const [x0, y0, x1, y1] = bbox;
  const W = 480, H = Math.max(80, Math.round((W * (y1 - y0)) / (x1 - x0)));
  const sigma = Math.max((x1 - x0) / 9, (y1 - y0) / 7.5);
  const field = new Float32Array(W * H);
  for (let j = 0; j < H; j++) {
    const lat = y1 - ((j + 0.5) / H) * (y1 - y0);
    for (let i = 0; i < W; i++) {
      const lon = x0 + ((i + 0.5) / W) * (x1 - x0);
      let ws = 0, vs = 0;
      for (const p of pts) {
        const dx = lon - p.c[0], dy = lat - p.c[1];
        const w = Math.exp(-(dx * dx + dy * dy) / (2 * sigma * sigma));
        ws += w; vs += w * p.v;
      }
      field[j * W + i] = vs / ws;
    }
  }
  const cv = document.createElement("canvas");
  cv.width = W; cv.height = H;
  const ctx = cv.getContext("2d")!;
  const img = ctx.createImageData(W, H);
  const band = (v: number) => Math.floor(v / 8);
  for (let j = 0; j < H; j++) {
    for (let i = 0; i < W; i++) {
      const k = j * W + i, v = field[k];
      const [r, g, b] = colorAt(v);
      const edge = (i < W - 1 && band(field[k + 1]) !== band(v)) || (j < H - 1 && band(field[k + W]) !== band(v));
      const o = k * 4;
      img.data[o] = edge ? r * 0.55 : r;
      img.data[o + 1] = edge ? g * 0.55 : g;
      img.data[o + 2] = edge ? b * 0.55 : b;
      img.data[o + 3] = edge ? 210 : 150;
    }
  }
  ctx.putImageData(img, 0, 0);
  return cv.toDataURL("image/png");
}

function Fit({ bbox }: { bbox: [number, number, number, number] }) {
  const map = useMap();
  useEffect(() => {
    let alive = true;
    // Leaflet throws if a removed map instance (React dev double-mount, fast refresh) is asked to move.
    const live = () => alive && !!(map as unknown as { _mapPane?: HTMLElement })._mapPane?.isConnected;
    const fit = () => { if (live()) map.fitBounds([[bbox[1], bbox[0]], [bbox[3], bbox[2]]], { padding: [12, 12] }); };
    fit();
    const ro = new ResizeObserver(() => { if (live()) { map.invalidateSize(); fit(); } });
    ro.observe(map.getContainer());
    return () => { alive = false; ro.disconnect(); };
  }, [map, bbox]);
  return null;
}

function ZoomButtons() {
  const map = useMap();
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => { if (ref.current) { L.DomEvent.disableClickPropagation(ref.current); L.DomEvent.disableScrollPropagation(ref.current); } }, []);
  const cls = "grid h-9 w-9 place-items-center rounded-lg bg-[#22272c]/90 text-[#9aa1a9] backdrop-blur-md transition-colors hover:text-white";
  return (
    <div ref={ref} className="absolute left-4 top-4 z-[500] flex flex-col gap-1.5">
      <button aria-label="Zoom in" title="Zoom in" className={cls} onClick={() => map.zoomIn()}><Plus size={16} /></button>
      <button aria-label="Zoom out" title="Zoom out" className={cls} onClick={() => map.zoomOut()}><Minus size={16} /></button>
    </div>
  );
}

const PIN_SVG = {
  life: '<svg viewBox="0 0 24 24" fill="none" stroke="#ef4b3f" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M12 9v4"/><path d="M12 17h.01"/><path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/></svg>',
  other: '<svg viewBox="0 0 24 24" fill="none" stroke="#f59a2f" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M2 12c2-2 4-2 6 0s4 2 6 0 4-2 6 0"/><path d="M2 18c2-2 4-2 6 0s4 2 6 0 4-2 6 0"/></svg>',
};

export default function ZoneMap({
  bbox, zones, rankings, overlays, claims, assets, selected, onSelect, layers,
}: {
  bbox: [number, number, number, number];
  zones: GeoJSON.FeatureCollection;
  rankings: Ranking[];
  overlays?: Record<string, Overlay>;
  claims: Claim[];
  assets: Record<string, { name: string | null; lon: number; lat: number }[]>;
  selected: string | null;
  onSelect: (zoneId: string) => void;
  layers: Set<MapLayer>;
}) {
  const byZone = useMemo(() => Object.fromEntries(rankings.map((r) => [r.zone_id, r])), [rankings]);
  const heat = useMemo(() => buildHeat(zones, rankings, bbox), [zones, rankings, bbox]);
  const bounds: [[number, number], [number, number]] = [[bbox[1], bbox[0]], [bbox[3], bbox[2]]];
  const located = claims.filter((c) => c.geolocation?.lon != null && c.geolocation?.lat != null);
  const radar = layers.has("pre") ? overlays?.pre : layers.has("post") ? overlays?.post : undefined;
  const zoneKey = rankings.map((r) => r.zone_id + r.queue).join() + selected;

  return (
    <MapContainer className="h-full w-full" center={[(bbox[1] + bbox[3]) / 2, (bbox[0] + bbox[2]) / 2]} zoom={12}
      zoomControl={false} scrollWheelZoom={false} attributionControl preferCanvas zoomSnap={0.25} zoomDelta={0.5}>
      <ZoomButtons />
      <Fit bbox={bbox} />
      <TileLayer url={`${ESRI}/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}`} maxZoom={16}
        attribution="Esri, HERE, Garmin, USGS, &copy; OpenStreetMap contributors" />
      <TileLayer url={`${ESRI}/Elevation/World_Hillshade_Dark/MapServer/tile/{z}/{y}/{x}`} maxZoom={16} opacity={0.55} className="tg-hillshade" />
      {radar && <ImageOverlay url={`${API}/overlays/${radar.file}`} bounds={radar.bounds} opacity={0.9} />}
      {layers.has("heat") && heat && <ImageOverlay url={heat} bounds={bounds} opacity={0.92} className="tg-heat" />}
      {layers.has("water") && overlays?.classes && <ImageOverlay url={`${API}/overlays/${overlays.classes.file}`} bounds={overlays.classes.bounds} opacity={1} />}
      <Pane name="labels" style={{ zIndex: 450, pointerEvents: "none" }}>
        <TileLayer url={`${ESRI}/Canvas/World_Dark_Gray_Reference/MapServer/tile/{z}/{y}/{x}`} maxZoom={16} pane="labels" />
      </Pane>
      {layers.has("danger") && rankings.length > 0 && (
        <GeoJSON key={"d" + zoneKey} data={zones} interactive={false}
          style={(f) => {
            const r = byZone[f?.properties?.zone_id];
            const c = r ? danger(r).color : "#646b73";
            return { color: c, weight: 1.6, opacity: 0.9, fillColor: c, fillOpacity: f?.properties?.zone_id === selected ? 0.34 : 0.22 };
          }} />
      )}
      {layers.has("danger") && rankings.length > 0 && zones.features.length <= 9 && zones.features.map((f) => {
        const r = byZone[f.properties!.zone_id];
        if (!r) return null;
        const d = danger(r);
        const [lon, lat] = centroid(f);
        const icon = L.divIcon({
          className: "", iconSize: [64, 40], iconAnchor: [32, 20],
          html: `<div class="tg-danger" style="--c:${d.color}"><b>${d.pct}%</b><span>${f.properties!.zone_id}</span></div>`,
        });
        return <Marker key={"lbl" + f.properties!.zone_id} position={[lat, lon]} icon={icon}
          eventHandlers={{ click: () => onSelect(f.properties!.zone_id) }} />;
      })}
      {layers.has("zones") && (
        <GeoJSON key={zoneKey} data={zones}
          style={(f) => {
            const sel = f?.properties?.zone_id === selected;
            return { color: sel ? "#ffffff" : "rgba(255,255,255,0.28)", weight: sel ? 2.2 : 0.8, fillOpacity: 0, dashArray: sel ? undefined : "2 4" };
          }}
          onEachFeature={(f, l) => {
            const r = byZone[f.properties.zone_id];
            const s = r ? (r.score_low === r.score_high ? r.score_low.toFixed(1) : `${r.score_low.toFixed(1)} to ${r.score_high.toFixed(1)}`) : "";
            l.bindTooltip(`<b>${f.properties.zone_id}</b> ${f.properties.label}${r ? `<br/>Rank ${r.overall_rank} &middot; score ${s}` : ""}`, { sticky: true, direction: "top" });
            l.on("click", () => onSelect(f.properties.zone_id));
          }} />
      )}
      {layers.has("health") && (
        <LayerGroup>
          {(assets.health ?? []).map((p, i) => (
            <CircleMarker key={i} center={[p.lat, p.lon]} radius={2} pathOptions={{ color: "#3ecf8e", weight: 0, fillOpacity: 0.85 }}>
              <Tooltip direction="top">{p.name ?? "Health facility (unnamed)"}</Tooltip>
            </CircleMarker>
          ))}
        </LayerGroup>
      )}
      {layers.has("claims") && located.map((c) => {
        const life = c.incident_type === "trapped_people" || c.incident_type === "medical_emergency";
        const icon = L.divIcon({
          className: "", iconSize: [34, 34], iconAnchor: [17, 17],
          html: `<div class="tg-pin${c.zone_id === selected ? " sel" : ""}"><span>${life ? PIN_SVG.life : PIN_SVG.other}</span></div>`,
        });
        return (
          <Marker key={c.claim_id} position={[c.geolocation.lat!, c.geolocation.lon!]} icon={icon}
            eventHandlers={{ click: () => { if (c.zone_id) onSelect(c.zone_id); } }}>
            <Tooltip direction="top" offset={[0, -14]}>
              {c.incident_type.replace(/_/g, " ")}{c.reported_count != null ? `, ${c.reported_count} reported` : ""} &middot; {c.location_text ?? c.zone_id}
            </Tooltip>
          </Marker>
        );
      })}
    </MapContainer>
  );
}
