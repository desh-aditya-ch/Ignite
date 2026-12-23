"use client";

import L from "leaflet";
import { Minus, Plus } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { GeoJSON, MapContainer, Pane, Rectangle, TileLayer, useMap } from "react-leaflet";

export type BBox = [number, number, number, number];

const ESRI = "https://server.arcgisonline.com/ArcGIS/rest/services";
// Andhra Pradesh extent from OSM relation 2022095 (see public/andhra_pradesh.geojson).
const STATE: L.LatLngBoundsExpression = [[12.62, 76.76], [19.17, 84.77]];
const STATE_LIMIT: L.LatLngBoundsExpression = [[11.4, 75.4], [20.4, 86.1]];

/** Dims everything outside the state and draws its boundary, so the usable region is obvious. */
function StateMask() {
  const [geo, setGeo] = useState<GeoJSON.FeatureCollection | null>(null);
  useEffect(() => { fetch("/andhra_pradesh.geojson").then((r) => r.json()).then(setGeo).catch(() => {}); }, []);
  if (!geo) return null;
  const g = geo.features[0].geometry as GeoJSON.Polygon | GeoJSON.MultiPolygon;
  const polys = g.type === "Polygon" ? [g.coordinates] : g.coordinates;
  const mask: GeoJSON.Feature = {
    type: "Feature", properties: {},
    geometry: { type: "Polygon", coordinates: [[[-180, -85], [180, -85], [180, 85], [-180, 85], [-180, -85]], ...polys.map((p) => p[0])] },
  };
  return (<>
    <GeoJSON data={mask} interactive={false} style={{ stroke: false, fillColor: "#0d1012", fillOpacity: 0.72 }} />
    <GeoJSON data={geo} interactive={false} style={{ color: "#eef0f2", weight: 1.2, opacity: 0.7, fill: false }} />
  </>);
}

/** Drag-to-draw rectangle. While drawing, map panning is paused so the drag draws instead of moving the map. */
function Draw({ drawing, onDraw }: { drawing: boolean; onDraw: (b: BBox) => void }) {
  const map = useMap();
  const start = useRef<L.LatLng | null>(null);
  const rect = useRef<L.Rectangle | null>(null);
  useEffect(() => {
    const el = map.getContainer();
    if (!drawing) { map.dragging.enable(); el.style.cursor = ""; return; }
    map.dragging.disable();
    el.style.cursor = "crosshair";
    const down = (e: L.LeafletMouseEvent) => {
      start.current = e.latlng;
      rect.current = L.rectangle(L.latLngBounds(e.latlng, e.latlng), { color: "#ffffff", weight: 1.5, dashArray: "4 4", fillOpacity: 0.06 }).addTo(map);
    };
    const move = (e: L.LeafletMouseEvent) => { if (start.current && rect.current) rect.current.setBounds(L.latLngBounds(start.current, e.latlng)); };
    const up = (e: L.LeafletMouseEvent) => {
      if (!start.current) return;
      const b = L.latLngBounds(start.current, e.latlng);
      start.current = null;
      rect.current?.remove(); rect.current = null;
      if (b.getNorth() - b.getSouth() > 1e-4 && b.getEast() - b.getWest() > 1e-4) onDraw([b.getWest(), b.getSouth(), b.getEast(), b.getNorth()]);
    };
    map.on("mousedown", down); map.on("mousemove", move); map.on("mouseup", up);
    return () => {
      map.off("mousedown", down); map.off("mousemove", move); map.off("mouseup", up);
      rect.current?.remove(); rect.current = null; start.current = null;
      map.dragging.enable(); el.style.cursor = "";
    };
  }, [drawing, map, onDraw]);
  return null;
}

function FlyTo({ bbox, nonce }: { bbox: BBox | null; nonce: number }) {
  const map = useMap();
  useEffect(() => {
    if (!bbox || !nonce) return;
    map.invalidateSize();
    map.flyToBounds([[bbox[1], bbox[0]], [bbox[3], bbox[2]]], { padding: [60, 60], duration: 0.9 });
  }, [nonce]); // eslint-disable-line react-hooks/exhaustive-deps
  return null;
}

function ZoomButtons() {
  const map = useMap();
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => { if (ref.current) { L.DomEvent.disableClickPropagation(ref.current); L.DomEvent.disableScrollPropagation(ref.current); } }, []);
  return (
    <div ref={ref} className="absolute left-4 top-4 z-[500] flex flex-col overflow-hidden rounded-xl border border-white/10 bg-[#1b1f23]/85 backdrop-blur-md">
      <button aria-label="Zoom in" onClick={() => map.zoomIn()} className="grid h-9 w-9 place-items-center text-[var(--tg-muted)] hover:text-white"><Plus size={15} /></button>
      <div className="h-px bg-white/10" />
      <button aria-label="Zoom out" onClick={() => map.zoomOut()} className="grid h-9 w-9 place-items-center text-[var(--tg-muted)] hover:text-white"><Minus size={15} /></button>
    </div>
  );
}

export default function AreaPicker({ bbox, onDraw, drawing, base, flyNonce, valid }: {
  bbox: BBox | null; onDraw: (b: BBox) => void; drawing: boolean; base: "dark" | "imagery"; flyNonce: number; valid: boolean | null;
}) {
  const color = valid === false ? "#ef4b3f" : "#5eeaff";
  return (
    <MapContainer bounds={STATE} maxBounds={STATE_LIMIT} maxBoundsViscosity={0.9} minZoom={6} zoomControl={false} scrollWheelZoom className="h-full w-full" style={{ background: "#121518" }} zoomSnap={0.25}>
      <ZoomButtons />
      {base === "imagery" ? (
        <TileLayer key="img" url={`${ESRI}/World_Imagery/MapServer/tile/{z}/{y}/{x}`} maxZoom={18} attribution="Esri, Maxar, Earthstar Geographics" />
      ) : (<>
        <TileLayer key="dark" url={`${ESRI}/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}`} maxZoom={16}
          attribution="Esri, HERE, Garmin, USGS, &copy; OpenStreetMap contributors" />
        <TileLayer url={`${ESRI}/Elevation/World_Hillshade_Dark/MapServer/tile/{z}/{y}/{x}`} maxZoom={16} opacity={0.55} className="tg-hillshade" />
      </>)}
      <Pane name="labels" style={{ zIndex: 450, pointerEvents: "none" }}>
        <TileLayer url={`${ESRI}/${base === "imagery" ? "Reference/World_Boundaries_and_Places" : "Canvas/World_Dark_Gray_Reference"}/MapServer/tile/{z}/{y}/{x}`} maxZoom={18} pane="labels" />
      </Pane>
      <StateMask />
      {bbox && (
        <Rectangle bounds={[[bbox[1], bbox[0]], [bbox[3], bbox[2]]]}
          pathOptions={{ color, weight: 2, fillColor: color, fillOpacity: 0.12 }} />
      )}
      <Draw drawing={drawing} onDraw={onDraw} />
      <FlyTo bbox={bbox} nonce={flyNonce} />
    </MapContainer>
  );
}
