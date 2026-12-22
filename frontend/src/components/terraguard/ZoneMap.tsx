"use client";

import { useEffect, useMemo } from "react";
import { CircleMarker, GeoJSON, ImageOverlay, LayerGroup, LayersControl, MapContainer, Popup, TileLayer, Tooltip, useMap } from "react-leaflet";

import { API, type Claim, type Overlay, type Ranking } from "@/lib/api";

const QUEUE_COLOR: Record<string, string> = { response_review: "#ff453a", verification: "#ffd60a", monitor: "#64d2ff" };

function Fit({ bbox }: { bbox: [number, number, number, number] }) {
  const map = useMap();
  useEffect(() => {
    map.fitBounds([[bbox[1], bbox[0]], [bbox[3], bbox[2]]], { padding: [10, 10] });
  }, [map, bbox]);
  return null;
}

export default function ZoneMap({
  bbox, zones, rankings, overlays, claims, assets, selected, onSelect, layer,
}: {
  bbox: [number, number, number, number];
  zones: GeoJSON.FeatureCollection;
  rankings: Ranking[];
  overlays?: Record<string, Overlay>;
  claims: Claim[];
  assets: Record<string, { name: string | null; lon: number; lat: number }[]>;
  selected: string | null;
  onSelect: (zoneId: string) => void;
  layer: "classes" | "pre" | "post" | "none";
}) {
  const byZone = useMemo(() => Object.fromEntries(rankings.map((r) => [r.zone_id, r])), [rankings]);
  const key = useMemo(() => rankings.map((r) => `${r.zone_id}${r.queue}`).join() + selected, [rankings, selected]);
  const ov = overlays && layer !== "none" ? overlays[layer] : undefined;
  const located = claims.filter((c) => c.geolocation?.lon != null && c.geolocation?.lat != null);

  return (
    <MapContainer className="h-full w-full rounded-xl" center={[(bbox[1] + bbox[3]) / 2, (bbox[0] + bbox[2]) / 2]} zoom={12}
      zoomControl={false} preferCanvas>
      <Fit bbox={bbox} />
      <LayersControl position="topright">
        <LayersControl.BaseLayer checked name="Dark">
          <TileLayer url="https://tile.openstreetmap.org/{z}/{x}/{y}.png" className="tg-dark-tiles"
            attribution="&copy; OpenStreetMap contributors" />
        </LayersControl.BaseLayer>
        <LayersControl.BaseLayer name="OpenStreetMap">
          <TileLayer url="https://tile.openstreetmap.org/{z}/{x}/{y}.png" attribution="&copy; OpenStreetMap contributors" />
        </LayersControl.BaseLayer>
        <LayersControl.BaseLayer name="Satellite (Esri, not event-date)">
          <TileLayer url="https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}"
            attribution="Tiles &copy; Esri, Maxar, Earthstar Geographics" />
        </LayersControl.BaseLayer>
        <LayersControl.Overlay checked name="Health facilities (OSM)">
          <LayerGroupPoints points={assets.health ?? []} color="#30d158" />
        </LayersControl.Overlay>
        <LayersControl.Overlay name="Schools (OSM)">
          <LayerGroupPoints points={assets.schools ?? []} color="#bf5af2" />
        </LayersControl.Overlay>
      </LayersControl>
      {ov && <ImageOverlay url={`${API}/overlays/${ov.file}`} bounds={ov.bounds} opacity={layer === "classes" ? 0.85 : 0.9} />}
      <GeoJSON key={key} data={zones}
        style={(f) => {
          const r = byZone[f?.properties?.zone_id];
          const sel = f?.properties?.zone_id === selected;
          return {
            color: sel ? "#ffffff" : r ? QUEUE_COLOR[r.queue] : "#7cf3ff",
            weight: sel ? 3 : 1.2,
            fillOpacity: r ? (r.queue === "response_review" ? 0.16 : r.queue === "verification" ? 0.1 : 0.03) : 0.02,
            fillColor: r ? QUEUE_COLOR[r.queue] : "#7cf3ff",
            dashArray: r?.confidence === "low" ? "4 4" : undefined,
          };
        }}
        onEachFeature={(f, l) => {
          const id = f.properties.zone_id;
          const r = byZone[id];
          l.bindTooltip(`${id} · ${f.properties.label}${r ? ` · #${r.overall_rank} ${r.score_low === r.score_high ? r.score_low : `${r.score_low}–${r.score_high}`}` : ""}`, { sticky: true });
          l.on("click", () => onSelect(id));
        }} />
      {located.map((c) => (
        <CircleMarker key={c.claim_id} center={[c.geolocation.lat!, c.geolocation.lon!]} radius={7}
          pathOptions={{ color: c.incident_type === "trapped_people" || c.incident_type === "medical_emergency" ? "#ff375f" : "#ff9f0a", weight: 2, fillOpacity: 0.7 }}>
          <Tooltip>{c.incident_type.replace(/_/g, " ")} · {c.location_text}</Tooltip>
          <Popup>
            <div className="max-w-56 text-xs">
              <b>{c.claim_id}</b><br />{c.incident_type.replace(/_/g, " ")}{c.reported_count != null ? ` · count ${c.reported_count}` : ""}<br />
              <i>&ldquo;{c.evidence_excerpt}&rdquo;</i><br />source: {c.source_kind} · {c.review_status}
            </div>
          </Popup>
        </CircleMarker>
      ))}
    </MapContainer>
  );
}

function LayerGroupPoints({ points, color }: { points: { name: string | null; lon: number; lat: number }[]; color: string }) {
  return (
    <LayerGroup>
      {points.map((p, i) => (
        <CircleMarker key={i} center={[p.lat, p.lon]} radius={2} pathOptions={{ color, weight: 0, fillOpacity: 0.7 }}>
          <Tooltip>{p.name ?? "unnamed"}</Tooltip>
        </CircleMarker>
      ))}
    </LayerGroup>
  );
}
