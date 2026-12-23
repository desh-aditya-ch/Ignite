"use client";

import { ArrowRight, Check, Globe2, Loader2, Moon, MousePointerSquareDashed, Radar, X } from "lucide-react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";

import type { BBox } from "@/components/terraguard/AreaPicker";
import { btnGhost, btnPrimary } from "@/components/terraguard/panels";
import { SiteFooter, SiteHeader } from "@/components/terraguard/shell";
import { Dot, plain, useEntrance } from "@/components/terraguard/ui";
import { api, post, type AoiCheck, type AoiCreated, type Scenario } from "@/lib/api";

const AreaPicker = dynamic(() => import("@/components/terraguard/AreaPicker"), { ssr: false });

// Real past floods, each checked against Sentinel-1 on 2026-12-23. The dry-season entry is a control:
// the same Vijayawada box on a date with no flood should show little new water.
const EXAMPLES: { label: string; sub: string; bbox: BBox; date: string }[] = [
  { label: "Vijayawada", sub: "Budameru breach, 31 Aug 2024", bbox: [80.58, 16.48, 80.72, 16.58], date: "2024-08-31" },
  { label: "Konaseema", sub: "Godavari flood, 14 Jul 2022", bbox: [81.8, 16.7, 81.95, 16.82], date: "2022-07-14" },
  { label: "Vijayawada, dry", sub: "Control date, 15 Jun 2024", bbox: [80.58, 16.48, 80.72, 16.58], date: "2024-06-15" },
];

const today = () => new Date().toISOString().slice(0, 10);
const fmt = (s: string) => new Date(s).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

function sideKm(b: BBox) {
  const lat = (((b[1] + b[3]) / 2) * Math.PI) / 180;
  return [(b[2] - b[0]) * 111.32 * Math.cos(lat), (b[3] - b[1]) * 110.57];
}

/** Same limits the backend enforces, so obvious problems show without a network call. */
function localProblem(b: BBox): string | null {
  const [w, h] = sideKm(b);
  if (b[2] < 76.76 || b[0] > 84.77 || b[3] < 12.62 || b[1] > 19.17) return "TerraGuard covers Andhra Pradesh only. Draw the area inside the state boundary.";
  if (Math.min(w, h) < 2) return `Too small (${w.toFixed(1)} x ${h.toFixed(1)} km). Each side must be at least 2 km.`;
  if (Math.max(w, h) > 30 || w * h > 600) return `Too large (${w.toFixed(1)} x ${h.toFixed(1)} km). Keep each side under 30 km.`;
  return null;
}

export default function NewAreaPage() {
  const router = useRouter();
  const scope = useRef<HTMLDivElement>(null);
  const [bbox, setBbox] = useState<BBox | null>(null);
  const [date, setDate] = useState("");
  const [drawing, setDrawing] = useState(false);
  const [base, setBase] = useState<"dark" | "imagery">("imagery");
  const [fly, setFly] = useState(0);
  // Result of the server check, tagged with the box and date it belongs to, so a stale answer is never shown.
  const [remote, setRemote] = useState<{ key: string; check?: AoiCheck; error?: string } | null>(null);
  const [startErr, setStartErr] = useState<{ key: string; msg: string } | null>(null);
  const [starting, setStarting] = useState(false);
  const [recent, setRecent] = useState<Scenario[]>([]);
  useEntrance(scope, true);

  useEffect(() => {
    api<Scenario[]>("/scenarios").then((s) => setRecent(s.filter((x) => !x.synthetic))).catch(() => {});
  }, []);

  const onDraw = useCallback((b: BBox) => { setBbox(b.map((v) => Math.round(v * 1e5) / 1e5) as BBox); setDrawing(false); }, []);

  // Check the area and find the radar pair whenever the box or the date changes.
  const key = bbox && date ? `${bbox.join(",")}|${date}` : "";
  const local = bbox ? localProblem(bbox) : null;
  useEffect(() => {
    if (!key || local) return;
    let alive = true;
    const [b, d] = key.split("|");
    const t = setTimeout(() => {
      post<AoiCheck>("/aoi/check", { bbox: b.split(",").map(Number), event_date: d })
        .then((c) => { if (alive) setRemote({ key, check: c }); })
        .catch((e) => { if (alive) setRemote({ key, error: (e as Error).message }); });
    }, 400);
    return () => { alive = false; clearTimeout(t); };
  }, [key, local]);
  const current = remote && remote.key === key ? remote : null;
  const check = !local && current?.check ? current.check : null;
  const checking = !!key && !local && !current;
  const problem = local ?? current?.error ?? (startErr?.key === key ? startErr.msg : null);

  const start = async () => {
    if (!check) return;
    setStartErr(null);
    setStarting(true);
    try {
      const r = await post<AoiCreated>("/aoi", { bbox: check.bbox, event_date: check.event_date });
      router.push(`/console?scenario=${r.scenario_id}`);
    } catch (e) { setStartErr({ key, msg: (e as Error).message }); setStarting(false); }
  };

  const [w, h] = bbox ? sideKm(bbox) : [0, 0];

  return (
    <div className="relative min-h-screen overflow-x-hidden">
      <div ref={scope} className="relative mx-auto max-w-[1520px] pb-8">
        <div data-a="frame">
          <SiteHeader />

          <div className="grid gap-5 p-5 md:p-7 xl:grid-cols-[380px_minmax(0,1fr)]">
            <div className="min-w-0 space-y-6">
              <div data-a="rise">
                <h1 className="text-[40px] font-light leading-[1.08] tracking-tight text-[var(--tg-text)]">New area</h1>
                <div className="text-[40px] font-light leading-[1.08] tracking-tight text-[var(--tg-faint)]">Flood priority</div>
                <p className="mt-4 text-[13px] leading-relaxed text-[var(--tg-muted)]">
                  Draw a box over a town or district in Andhra Pradesh and give the date of the flood. TerraGuard compares Sentinel-1 radar from just before and just after that date,
                  overlays WorldPop population and OpenStreetMap facilities, and ranks the zones inside the box.
                </p>
              </div>

              <Step n={1} title="Area" done={!!bbox && !localProblem(bbox)} data-a="rise">
                <button onClick={() => setDrawing((d) => !d)} className={drawing ? btnPrimary : btnGhost}>
                  <MousePointerSquareDashed size={14} />{drawing ? "Drag on the map" : bbox ? "Redraw area" : "Draw area"}
                </button>
                {bbox && (
                  <div className="mt-3 text-xs text-[var(--tg-faint)] tg-num">
                    {w.toFixed(1)} x {h.toFixed(1)} km · {bbox[1].toFixed(3)}° to {bbox[3].toFixed(3)}° N, {bbox[0].toFixed(3)}° to {bbox[2].toFixed(3)}° E
                  </div>
                )}
              </Step>

              <Step n={2} title="Flood date" done={!!date} data-a="rise">
                <input type="date" value={date} max={today()} min="2016-01-01" onChange={(e) => setDate(e.target.value)}
                  className="h-10 w-full rounded-lg border border-white/10 bg-[var(--tg-raised)] px-3 text-[13px] text-[var(--tg-text)] [color-scheme:dark] focus:border-white/30 focus:outline-none" />
                <p className="mt-2 text-[11px] leading-relaxed text-[var(--tg-faint)]">The day the flooding started or peaked. Radar from up to 60 days before and 14 days after is searched.</p>
              </Step>

              <Step n={3} title="Radar check" done={!!check} data-a="rise">
                {checking ? (
                  <div className="flex items-center gap-2 text-[13px] text-[var(--tg-muted)]"><Loader2 size={14} className="animate-spin" />Searching Sentinel-1 scenes</div>
                ) : problem ? (
                  <div className="flex gap-2 text-[13px] leading-relaxed text-[var(--tg-red)]"><X size={15} className="mt-0.5 shrink-0" />{plain(problem)}</div>
                ) : check ? (
                  <div className="space-y-2 text-[13px] text-[var(--tg-muted)]">
                    <div><Dot color="var(--tg-green)">Before: {fmt(check.pair.pre_datetime)}, {check.pair.days_before} {check.pair.days_before === 1 ? "day" : "days"} earlier</Dot></div>
                    <div><Dot color="var(--tg-cyan)">After: {fmt(check.pair.post_datetime)}, {check.pair.days_after} {check.pair.days_after === 1 ? "day" : "days"} later</Dot></div>
                    <div className="text-[11px] text-[var(--tg-faint)]">Orbit {check.pair.relative_orbit} {check.pair.orbit_state}, {check.pair.scenes_found} scenes found · split into {check.zones} zones</div>
                  </div>
                ) : (
                  <p className="text-[13px] text-[var(--tg-faint)]">Draw an area and pick a date.</p>
                )}
              </Step>

              <div data-a="rise">
                <button onClick={start} disabled={!check || starting} className={`${btnPrimary} h-11 w-full justify-center`}>
                  {starting ? <><Loader2 size={14} className="animate-spin" />Starting</> : <>Predict flood priority<ArrowRight size={14} /></>}
                </button>
                <p className="mt-2 text-[11px] leading-relaxed text-[var(--tg-faint)]">Takes about one to three minutes: the radar scenes are downloaded and processed on this server.</p>
              </div>
            </div>

            <div className="space-y-4">
              <div data-a="map" className="relative h-[560px] overflow-hidden rounded-[22px] bg-[#121518] xl:h-[640px]">
                <AreaPicker bbox={bbox} onDraw={onDraw} drawing={drawing} base={base} flyNonce={fly} valid={bbox ? !problem : null} />
                {drawing && (
                  <div className="pointer-events-none absolute left-1/2 top-4 z-[500] -translate-x-1/2 rounded-xl bg-[#15181b]/85 px-3 py-2 text-[13px] text-[var(--tg-text)] backdrop-blur-md">
                    Press and drag to draw the area
                  </div>
                )}
                <div className="absolute bottom-4 left-1/2 z-[500] flex -translate-x-1/2 gap-2 rounded-2xl bg-[#15181b]/70 p-1.5 backdrop-blur-md">
                  {([["imagery", "Satellite imagery", <Globe2 key="i" size={16} />], ["dark", "Dark basemap", <Moon key="d" size={16} />]] as const).map(([b, label, icon]) => (
                    <button key={b} aria-label={label} title={label} onClick={() => setBase(b)}
                      className={`grid h-10 w-10 place-items-center rounded-xl transition-colors ${base === b ? "bg-white text-[#111]" : "bg-[var(--tg-raised)] text-[var(--tg-muted)] hover:text-white"}`}>{icon}</button>
                  ))}
                </div>
              </div>

              <div data-a="rise">
                <div className="mb-2 text-xs text-[var(--tg-faint)]">Past floods to try</div>
                <div className="grid border-y border-[var(--tg-line)] md:grid-cols-3">
                {EXAMPLES.map((e, i) => (
                  <button key={e.label + e.date} onClick={() => { setBbox(e.bbox); setDate(e.date); setDrawing(false); setFly((n) => n + 1); }}
                    className={`flex items-center gap-3 px-1 py-3 text-left transition-colors hover:bg-white/[0.03] md:px-4 ${i > 0 ? "border-t border-[var(--tg-line)] md:border-l md:border-t-0" : ""}`}>
                    <Radar size={15} className="shrink-0 text-[var(--tg-muted)]" />
                    <span className="min-w-0">
                      <span className="block truncate text-[13px] text-[var(--tg-text)]">{e.label}</span>
                      <span className="block truncate text-[11px] text-[var(--tg-faint)]">{e.sub}</span>
                    </span>
                  </button>
                ))}
                </div>
              </div>

              {recent.length > 0 && (
                <div data-a="rise">
                  <div className="mb-2 text-xs text-[var(--tg-faint)]">Areas already analysed</div>
                  <div className="border-t border-[var(--tg-line)]">
                    {recent.map((s) => {
                      const r = s.latest_run;
                      const st = r?.status === "completed" ? ["var(--tg-green)", "Ready"] : r?.status === "running" || r?.status === "queued" ? ["var(--tg-orange)", "Running"] : r?.status === "failed" ? ["var(--tg-red)", "Failed"] : ["var(--tg-faint)", "Not run"];
                      return (
                        <Link key={s.scenario_id} href={`/console?scenario=${s.scenario_id}`}
                          className="flex items-center justify-between gap-3 border-b border-[var(--tg-line)] px-1 py-3 transition-colors hover:bg-white/[0.03]">
                          <span className="min-w-0">
                            <span className="block truncate text-[13px] text-[var(--tg-text)]">{plain(s.name.split(" - ").slice(1).join(" - ") || s.name).split(",")[0]}</span>
                            <span className="block truncate text-[11px] text-[var(--tg-faint)]">Flood date {fmt(s.event_date)}</span>
                          </span>
                          <Dot color={st[0]}>{st[1]}</Dot>
                        </Link>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
        <SiteFooter />
      </div>
    </div>
  );
}

function Step({ n, title, done, children, ...rest }: { n: number; title: string; done: boolean; children: React.ReactNode } & React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div {...rest}>
      <div className="mb-2.5 flex items-center gap-2.5 text-[15px] text-[var(--tg-text)]">
        <span className={`grid h-6 w-6 place-items-center rounded-md text-[12px] tg-num ${done ? "bg-white text-[#111]" : "bg-[var(--tg-raised)] text-[var(--tg-muted)]"}`}>
          {done ? <Check size={13} /> : n}
        </span>
        {title}
      </div>
      {children}
    </div>
  );
}
