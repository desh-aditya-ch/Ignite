"use client";

import {
  ChevronRight, FileText, Flame, Grid2x2, Hospital, MapPinned, Moon, Phone, Play, Radar, RefreshCw, Satellite, Square, Waves,
} from "lucide-react";
import dynamic from "next/dynamic";
import { useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";

import {
  AgentPipeline, AgentTimeline, BriefPanel, btnGhost, btnPrimary, ClaimsPanel, CopilotPanel, EvalPanel, fmtScore, Section, TasksPanel,
  taskStatus, useQueueStats, Worklists, ZonePanel,
} from "@/components/terraguard/panels";
import { Backdrop, SiteFooter } from "@/components/terraguard/shell";
import { Dot, Histogram, IconButton, Line, Logo, Num, Panel, plain, QUEUE, Ring, SparkBars, Tabs, Tag, useEntrance } from "@/components/terraguard/ui";
import type { MapLayer } from "@/components/terraguard/ZoneMap";
import { api, post, type Claim, type Health, type Ranking, type Run, type ScenarioDetail, type Task } from "@/lib/api";

const ZoneMap = dynamic(() => import("@/components/terraguard/ZoneMap"), { ssr: false });

type Tab = "map" | "worklists" | "agents" | "reports" | "verify" | "eval" | "brief" | "copilot";
const TABS: [Tab, string][] = [
  ["map", "Live map"], ["worklists", "Worklists"], ["agents", "Agents"], ["reports", "Reports"],
  ["verify", "Verify"], ["eval", "Evaluation"], ["brief", "Brief"], ["copilot", "Copilot"],
];
const LAYER_BTNS: [MapLayer, string, React.ReactNode][] = [
  ["heat", "Priority surface", <Flame key="h" size={17} />],
  ["water", "Radar water change", <Waves key="w" size={17} />],
  ["zones", "Zone outlines", <Grid2x2 key="z" size={17} />],
  ["health", "Health facilities (OSM)", <Hospital key="f" size={17} />],
  ["claims", "Located report claims", <MapPinned key="c" size={17} />],
];
const fmtDate = (s?: string) => (s ? new Date(s).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" }) : "");
const mid = (r: Ranking) => (r.score_low + r.score_high) / 2;
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

function ConsoleInner() {
  const sid = useSearchParams().get("scenario") ?? "vijayawada_2024";
  const [scn, setScn] = useState<ScenarioDetail | null>(null);
  const [runs, setRuns] = useState<Run[]>([]);
  const [run, setRun] = useState<Run | null>(null);
  const [rankings, setRankings] = useState<Ranking[]>([]);
  const [claims, setClaims] = useState<Claim[]>([]);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [health, setHealth] = useState<Health | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>("map");
  const [layers, setLayers] = useState<Set<MapLayer>>(new Set(["heat", "water", "zones", "claims"]));
  const [base, setBase] = useState<"dark" | "pre" | "post">("dark");
  const [err, setErr] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const scope = useRef<HTMLDivElement>(null);

  const loadScenario = useCallback(async () => {
    try {
      await post(`/scenarios/${sid}/seed`);
      setScn(await api<ScenarioDetail>(`/scenarios/${sid}`));
    } catch (e) { setErr((e as Error).message); }
  }, [sid]);

  const refresh = useCallback(async () => {
    try {
      const list = await api<Run[]>(`/scenarios/${sid}/runs`);
      setRuns(list);
      setRun(list[0] ?? null);
      const withRank = list.find((r) => r.has_rankings);
      const [rk, cl, tk] = await Promise.all([
        withRank ? api<Ranking[]>(`/runs/${withRank.run_id}/rankings`) : Promise.resolve([]),
        api<Claim[]>(`/scenarios/${sid}/claims`),
        api<Task[]>(`/scenarios/${sid}/tasks`),
      ]);
      setRankings(rk); setClaims(cl); setTasks(tk);
    } catch (e) { setErr((e as Error).message); }
    setLoaded(true);
  }, [sid]);

  useEffect(() => { loadScenario().then(refresh); api<Health>("/health").then(setHealth).catch(() => {}); }, [loadScenario, refresh]);
  useEffect(() => {
    if (run?.status !== "running" && run?.status !== "queued") return;
    const t = setInterval(refresh, 4000);
    return () => clearInterval(t);
  }, [run?.status, refresh]);

  useEntrance(scope, loaded && !!scn);

  const start = async (mode: "full" | "update") => {
    setErr(null);
    try { await post(`/scenarios/${sid}/runs`, { mode, trigger: mode === "update" ? "operator: new evidence" : "operator" }); setTab("agents"); await refresh(); }
    catch (e) { setErr((e as Error).message); }
  };
  const cancel = async () => { if (run) { await post(`/runs/${run.run_id}/cancel`); refresh(); } };
  const running = run?.status === "running" || run?.status === "queued";
  const rankRun = runs.find((r) => r.has_rankings) ?? run;
  const overlays = runs.find((r) => r.hazard?.overlays)?.hazard?.overlays;
  const hz = rankRun?.hazard;
  const stats = useQueueStats(rankings, claims);
  const toggle = (l: MapLayer) => setLayers((s) => { const n = new Set(s); if (n.has(l)) n.delete(l); else n.add(l); return n; });
  const mapLayers = useMemo(() => { const s = new Set(layers); if (base !== "dark") s.add(base); return s; }, [layers, base]);

  const [title1, title2] = useMemo(() => {
    if (!scn) return ["Loading", "Flood priority"];
    // Real scenarios are named "<event> - <place>, <state>"; synthetic ones carry the place in the event part.
    const [event, where = ""] = scn.name.split(" - ");
    const place = scn.synthetic ? event.replace(/^Illustrative\s+/i, "").replace(/\s+flood$/i, "") : where.split(",")[0] || event;
    return [place, scn.synthetic ? "Test scenario" : "Flood priority"];
  }, [scn]);

  const byZoneId = useMemo(() => [...rankings].sort((a, b) => a.zone_id.localeCompare(b.zone_id, undefined, { numeric: true })), [rankings]);
  const lo = byZoneId.length ? byZoneId.reduce((m, r, i) => (mid(r) < mid(byZoneId[m]) ? i : m), 0) : 0;
  const hi = byZoneId.length ? byZoneId.reduce((m, r, i) => (mid(r) > mid(byZoneId[m]) ? i : m), 0) : 0;
  const top = rankings[0];
  const aoiKm2 = hz?.pixels ? (hz.pixels * 400) / 1e6 : null;
  const newKm2 = hz?.new_water_m2 != null ? hz.new_water_m2 / 1e6 : null;
  const exposed = rankRun?.exposure?.pop_exposed_total_est ?? null;
  const aoiPop = rankRun?.exposure?.population_meta?.aoi_population_estimate ?? null;
  const pending = tasks.filter((t) => t.status === "pending_approval").length;

  return (
    <div className="relative min-h-screen overflow-x-hidden">
      <Backdrop />
      <div ref={scope} className="relative mx-auto max-w-[1520px] px-3 py-6 md:px-8 md:py-10">
        <div data-a="frame" className="overflow-hidden rounded-[28px] border border-white/[0.06] bg-[var(--tg-frame)] shadow-[0_40px_120px_rgba(0,0,0,0.45)]">
          {/* Header */}
          <header className="flex flex-wrap items-center justify-between gap-3 px-5 pt-5 md:px-7">
            <div className="flex items-center gap-3">
              <IconButton label="Home" href="/"><Logo size={40} /></IconButton>
            </div>
            <div className="order-3 w-full overflow-x-auto md:order-none md:w-auto"><Tabs items={TABS} value={tab} onChange={setTab} /></div>
            <div className="flex items-center gap-2">
              {running ? (
                <button onClick={cancel} className={btnGhost}><Square size={13} />Stop run</button>
              ) : (<>
                <button onClick={() => start("update")} disabled={!runs.some((r) => r.status === "completed")} className={btnGhost}
                  title="Re-extract reports and re-rank using the latest evidence"><RefreshCw size={13} />Update</button>
                <button onClick={() => start("full")} className={btnPrimary}><Play size={13} />Run analysis</button>
              </>)}
            </div>
          </header>

          {(err || run?.status === "failed" || (run?.validation_failures?.length ?? 0) > 0) && (
            <div className="mx-5 mt-4 space-y-2 md:mx-7">
              {err && <Banner tone="var(--tg-red)">{err}</Banner>}
              {run?.status === "failed" && <Banner tone="var(--tg-red)">Run failed: {plain(run.error)}</Banner>}
              {run?.validation_failures && run.validation_failures.length > 0 && (
                <Banner tone="var(--tg-orange)">Agent text failed validation for {run.validation_failures.join(", ")}. Scores and worklists are computed deterministically and are not affected.</Banner>
              )}
            </div>
          )}

          {tab === "map" ? (
            <>
              <div className="grid gap-5 p-5 md:p-7 xl:grid-cols-[300px_minmax(0,1fr)_330px]">
                {/* Left column */}
                <div className="min-w-0">
                  <div data-a="rise" className="pl-0 xl:pl-14">
                    <h1 className="text-[40px] font-light leading-[1.08] tracking-tight text-[var(--tg-text)]">{title1}</h1>
                    <div className="text-[40px] font-light leading-[1.08] tracking-tight text-[var(--tg-faint)]">{title2}</div>
                    <div className="mt-3 flex flex-wrap items-center gap-2 text-xs text-[var(--tg-faint)]">
                      <Tag color={scn?.synthetic ? "var(--tg-orange)" : "var(--tg-green)"}>{scn?.synthetic ? "Synthetic scenario" : "Real data"}</Tag>
                      {rankRun && <span className="tg-num">Run {rankRun.run_id}</span>}
                    </div>
                  </div>
                  <div className="mt-7 flex gap-4">
                    <div data-a="rise" className="flex flex-col gap-2.5">
                      {LAYER_BTNS.map(([l, label, icon]) => (
                        <IconButton key={l} label={label} active={layers.has(l)} onClick={() => toggle(l)}>{icon}</IconButton>
                      ))}
                    </div>
                    <div className="min-w-0 flex-1 space-y-5">
                      <div data-a="rise">
                        <div className="mb-3 text-[15px] text-[var(--tg-text)]">Priority by zone</div>
                        {byZoneId.length ? (
                          <Histogram values={byZoneId.map(mid)} colors={byZoneId.map((r) => QUEUE[r.queue].hex)}
                            labels={[mid(byZoneId[lo]).toFixed(1), mid(byZoneId[hi]).toFixed(1), lo, hi]} />
                        ) : <p className="text-xs text-[var(--tg-faint)]">No ranking yet.</p>}
                      </div>
                      <Panel data-a="rise" className="bg-[var(--tg-raised)]/60">
                        <div className="p-4">
                          <div className="flex items-center justify-between">
                            <span className="text-[13px] text-[var(--tg-text)]">Response review</span>
                            {rankings.some((r) => r.life_safety) && <Tag color="var(--tg-red)">{rankings.filter((r) => r.life_safety).length} life safety</Tag>}
                          </div>
                          <div className="mt-2 flex items-baseline gap-2">
                            <Num value={stats.response_review.zones} className="text-[40px] font-light leading-none" />
                            <span className="text-xs text-[var(--tg-faint)]">of {rankings.length} zones</span>
                          </div>
                          <div className="mt-4">
                            <SparkBars items={[...rankings].slice(0, 12).reverse().map((r) => ({
                              v: mid(r), color: r.queue === "monitor" ? "#3a3f45" : QUEUE[r.queue].hex, title: `${r.zone_id} rank ${r.overall_rank}, ${fmtScore(r)}`,
                            }))} />
                          </div>
                          <div className="mt-1.5 flex justify-between text-[11px] text-[var(--tg-faint)]"><span>Rank {Math.min(12, rankings.length)}</span><span>Rank 1</span></div>
                        </div>
                        <div className="grid grid-cols-2 border-t border-[var(--tg-line)]">
                          <div className="border-r border-[var(--tg-line)] p-4">
                            <div className="text-xs text-[var(--tg-muted)]">New water</div>
                            <div className="mt-1.5 flex items-baseline gap-1">
                              {newKm2 != null ? <Num value={newKm2} decimals={2} className="text-[22px] font-light" /> : <span className="text-[22px] font-light text-[var(--tg-faint)]">n/a</span>}
                              <span className="text-[11px] text-[var(--tg-faint)]">km²</span>
                            </div>
                            <div className="mt-2"><Line value={newKm2 && aoiKm2 ? newKm2 / aoiKm2 : 0} color="var(--tg-cyan)" /></div>
                            <div className="mt-1.5 text-[11px] text-[var(--tg-cyan)]">{newKm2 && aoiKm2 ? `${((newKm2 / aoiKm2) * 100).toFixed(1)}% of area` : "no radar run"}</div>
                          </div>
                          <div className="p-4">
                            <div className="text-xs text-[var(--tg-muted)]">People exposed</div>
                            <div className="mt-1.5 flex items-baseline gap-1">
                              {exposed != null ? <Num value={exposed} className="text-[22px] font-light" /> : <span className="text-[22px] font-light text-[var(--tg-faint)]">n/a</span>}
                              <span className="text-[11px] text-[var(--tg-faint)]">est.</span>
                            </div>
                            <div className="mt-2"><Line value={exposed && aoiPop ? Math.max(0.03, exposed / aoiPop) : 0} color="var(--tg-orange)" /></div>
                            <div className="mt-1.5 text-[11px] text-[var(--tg-orange)]">{exposed && aoiPop ? `of ${Math.round(aoiPop).toLocaleString()} in area` : "WorldPop 2024"}</div>
                          </div>
                        </div>
                      </Panel>
                    </div>
                  </div>
                </div>

                {/* Map */}
                <div data-a="map" className="relative min-h-[520px] overflow-hidden rounded-[22px] bg-[#121518] xl:min-h-0">
                  {scn ? (
                    <ZoneMap bbox={scn.bbox} zones={scn.zones} rankings={rankings} overlays={overlays} claims={claims}
                      assets={scn.assets} selected={selected} onSelect={setSelected} layers={mapLayers} />
                  ) : <div className="h-full w-full animate-pulse bg-white/[0.02]" />}
                  {top && !selected && (
                    <button onClick={() => setSelected(top.zone_id)}
                      className="absolute right-4 top-4 z-[500] flex items-center gap-2.5 rounded-xl border border-white/10 bg-[#1b1f23]/85 py-2 pl-2 pr-3 text-[13px] text-[var(--tg-text)] backdrop-blur-md transition-colors hover:border-white/25">
                      <span className="grid h-7 w-7 place-items-center rounded-lg" style={{ background: `color-mix(in oklab, ${QUEUE[top.queue].color} 22%, transparent)`, color: QUEUE[top.queue].color }}><Flame size={14} /></span>
                      {top.zone_id} ranks first, score {fmtScore(top)}
                      <ChevronRight size={14} className="text-[var(--tg-faint)]" />
                    </button>
                  )}
                  {selected && (
                    <div className="tg-enter tg-scroll absolute inset-y-3 right-3 z-[600] w-[min(380px,calc(100%-24px))] overflow-auto rounded-2xl border border-white/10 bg-[#1b1f23]/95 p-5 backdrop-blur-md">
                      <ZonePanel runId={rankRun?.run_id ?? null} zoneId={selected} onClose={() => setSelected(null)} />
                    </div>
                  )}
                  <div className="absolute bottom-4 left-1/2 z-[500] flex -translate-x-1/2 gap-2 rounded-2xl bg-[#15181b]/70 p-1.5 backdrop-blur-md">
                    {([["dark", "Dark basemap", <Moon key="d" size={16} />], ["pre", "Radar before (Sentinel-1)", <Radar key="p" size={16} />], ["post", "Radar after (Sentinel-1)", <Satellite key="s" size={16} />]] as const).map(([b, label, icon]) => (
                      <button key={b} aria-label={label} title={label} onClick={() => setBase(b)} disabled={b !== "dark" && !overlays}
                        className={`grid h-10 w-10 place-items-center rounded-xl transition-colors disabled:opacity-30 ${base === b ? "bg-white text-[#111]" : "bg-[var(--tg-raised)] text-[var(--tg-muted)] hover:text-white"}`}>{icon}</button>
                    ))}
                  </div>
                  <div className="absolute bottom-4 left-4 z-[500] hidden rounded-xl bg-[#15181b]/75 p-3 text-[11px] text-[var(--tg-muted)] backdrop-blur-md md:block">
                    <div className="mb-1.5">Priority score</div>
                    <div className="h-1.5 w-36 rounded-full" style={{ background: "linear-gradient(90deg,#103a3c,#1b684c,#46963f,#aabe3c,#e8ba3a,#ef842c,#e0462e,#c42828)" }} />
                    <div className="mt-1 flex w-36 justify-between tg-num text-[var(--tg-faint)]"><span>0</span><span>100</span></div>
                    <div className="mt-2 flex items-center gap-3">
                      <span className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-sm bg-[#5eeaff]" />New water</span>
                      <span className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-sm bg-[#2563eb]" />Persistent</span>
                    </div>
                  </div>
                </div>

                {/* Right column */}
                <div className="min-w-0 space-y-5">
                  <div data-a="rise" className="grid grid-cols-2 gap-3">
                    <div className="flex flex-col items-center">
                      <Ring value={top ? mid(top) : 0} color={top ? QUEUE[top.queue].hex : "#646b73"} />
                      <div className="mt-1 text-xs text-[var(--tg-muted)]">Top zone score</div>
                    </div>
                    <div className="flex flex-col items-center">
                      <Ring value={(hz?.valid_fraction ?? 0) * 100} color="#3ecf8e" />
                      <div className="mt-1 text-xs text-[var(--tg-muted)]">Radar coverage</div>
                    </div>
                    <Panel className="bg-[var(--tg-raised)] p-4">
                      <div className="flex items-baseline gap-1"><span className="text-[24px] font-light tg-num">{top ? fmtScore(top) : "n/a"}</span><span className="text-[11px] text-[var(--tg-faint)]">/100</span></div>
                      {top && <div className="mt-1"><Dot color={QUEUE[top.queue].color}>{top.zone_id}, {QUEUE[top.queue].label.toLowerCase()}</Dot></div>}
                    </Panel>
                    <Panel className="bg-[var(--tg-raised)] p-4">
                      <div className="text-[24px] font-light tg-num">{hz?.valid_fraction != null ? `${(hz.valid_fraction * 100).toFixed(0)}%` : "n/a"}</div>
                      <div className="mt-1">{hz?.valid_fraction != null ? <Dot color="var(--tg-green)">Valid pixels</Dot> : <Dot color="var(--tg-faint)">No radar run</Dot>}</div>
                    </Panel>
                  </div>

                  <div data-a="rise">
                    {tasks.length > 0 ? (<>
                      <div className="mb-3 flex items-center justify-between">
                        <span className="text-[15px] text-[var(--tg-text)]">Verification calls</span>
                        <button onClick={() => setTab("verify")} className="text-xs text-[var(--tg-muted)] hover:text-white">View all{pending ? ` (${pending} waiting)` : ""}</button>
                      </div>
                      <div className="space-y-2">
                        {tasks.slice(0, 4).map((t) => {
                          const st = taskStatus(t.status);
                          return (
                            <button key={t.task_id} onClick={() => setTab("verify")}
                              className="flex w-full items-center gap-3 rounded-xl bg-[var(--tg-raised)] p-3 text-left transition-colors hover:bg-white/[0.06]">
                              <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg" style={{ background: `color-mix(in oklab, ${st.color} 16%, transparent)`, color: st.color }}><Phone size={15} /></span>
                              <span className="min-w-0 flex-1">
                                <span className="block truncate text-[13px] text-[var(--tg-text)]">{t.zone_id} {t.zone_label}</span>
                                <span className="block truncate text-[11px] text-[var(--tg-faint)]">{plain(t.reason)}</span>
                              </span>
                              <Dot color={st.color}>{st.label}</Dot>
                            </button>
                          );
                        })}
                      </div>
                    </>) : (<>
                      <div className="mb-3 flex items-center justify-between">
                        <span className="text-[15px] text-[var(--tg-text)]">Highest priority</span>
                        <button onClick={() => setTab("worklists")} className="text-xs text-[var(--tg-muted)] hover:text-white">View all</button>
                      </div>
                      <div className="space-y-2">
                        {rankings.length === 0 && <p className="text-xs text-[var(--tg-faint)]">No ranking yet. Start a run.</p>}
                        {rankings.slice(0, 4).map((r) => (
                          <button key={r.zone_id} onClick={() => setSelected(r.zone_id)}
                            className="flex w-full items-center gap-3 rounded-xl bg-[var(--tg-raised)] p-3 text-left transition-colors hover:bg-white/[0.06]">
                            <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg text-[13px] tg-num" style={{ background: `color-mix(in oklab, ${QUEUE[r.queue].color} 16%, transparent)`, color: QUEUE[r.queue].color }}>{r.overall_rank}</span>
                            <span className="min-w-0 flex-1">
                              <span className="block truncate text-[13px] text-[var(--tg-text)]">{r.zone_id} {r.label}</span>
                              <span className="block truncate text-[11px] text-[var(--tg-faint)] tg-num">Score {fmtScore(r)}</span>
                            </span>
                            <Dot color={QUEUE[r.queue].color}>{QUEUE[r.queue].label}</Dot>
                          </button>
                        ))}
                      </div>
                    </>)}
                  </div>

                  <div data-a="rise" className="grid grid-cols-3 gap-2">
                    <Chip icon={<FileText size={15} />} value={String(claims.length)} label="Claims" />
                    <Chip icon={<Hospital size={15} />} value={String(scn?.assets.health?.length ?? 0)} label="Health sites" />
                    <Chip icon={<Satellite size={15} />} value={hz?.pre_datetime ? `${fmtDate(hz.pre_datetime)}` : "n/a"} label={hz?.post_datetime ? `to ${fmtDate(hz.post_datetime)}` : "Scenes"} />
                  </div>
                </div>
              </div>

              {/* Lower band */}
              <div className="grid gap-8 border-t border-[var(--tg-line)] bg-black/[0.12] p-5 md:p-7 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.35fr)]">
                <div data-a="rise">
                  <div className="text-[15px] text-[var(--tg-text)]">Zones on the ground</div>
                  <div className="mt-0.5 text-xs text-[var(--tg-faint)]">Each dot is a point in the area, coloured by the queue of the nearest zone</div>
                  {scn && <DotMatrix zones={scn.zones} rankings={rankings} bbox={scn.bbox} claims={claims} selected={selected} onSelect={setSelected} />}
                </div>
                <div data-a="rise">
                  <div className="flex items-start justify-between">
                    <div>
                      <div className="text-[15px] text-[var(--tg-text)]">Zones by queue</div>
                      <div className="mt-0.5 text-xs text-[var(--tg-faint)]">{rankings.length} zones ranked, {claims.length} report claims</div>
                    </div>
                    {rankRun && <span className="text-xs text-[var(--tg-faint)]">Run <span className="text-[var(--tg-muted)]">{fmtDate(rankRun.created_at)}</span></span>}
                  </div>
                  <div className="mt-6 grid grid-cols-2 gap-y-6 md:grid-cols-4">
                    {([
                      ["response_review", "Response review", QUEUE.response_review.color],
                      ["verification", "Verify first", QUEUE.verification.color],
                      ["monitor", "Monitor", "var(--tg-muted)"],
                      ["silent", "Silent zones", "var(--tg-cyan)"],
                    ] as const).map(([k, label, color], i) => (
                      <div key={k} className={`flex min-h-[170px] flex-col justify-between px-4 ${i > 0 ? "md:border-l md:border-[var(--tg-line)]" : ""}`}>
                        <div className="flex items-center gap-2 text-[15px]" style={{ color }}>
                          <span className="h-2 w-2 rounded-full" style={{ background: color }} /><span className="text-[var(--tg-text)]">{label}</span>
                        </div>
                        <div>
                          <div className="flex items-baseline gap-1.5">
                            <Num value={stats[k].zones} className="text-[34px] font-light leading-none" />
                            <span className="text-xs text-[var(--tg-faint)]">/ {rankings.length}</span>
                          </div>
                          <div className="mt-2 text-xs text-[var(--tg-faint)]">{plural(stats[k].claims, "claim")} · {plural(stats[k].conflicts, "conflict")}</div>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </>
          ) : (
            <div key={tab} className="tg-enter space-y-5 p-5 md:p-7">
              {tab === "worklists" && (
                <Section title="Two worklists" sub="Score = 0.25F + 0.30P + 0.30I + 0.15X. An unknown indicator spans its full 0 to 100 range, so the score becomes an interval instead of a silent zero. Life-safety reports go to response review even when imagery disagrees.">
                  <Worklists rankings={rankings} selected={selected} onSelect={(z) => { setSelected(z); setTab("map"); }} />
                </Section>
              )}
              {tab === "agents" && (<>
                <Section title="Agent pipeline" sub={run ? `Run ${run.run_id}, ${run.status}` : "No run yet"}
                  right={run?.usage && <span className="text-xs text-[var(--tg-faint)] tg-num">{Object.values(run.usage).reduce((a, u) => a + u.calls, 0)} model calls</span>}>
                  <AgentPipeline run={run} />
                </Section>
                <div className="grid gap-5 lg:grid-cols-[1.4fr_1fr]">
                  <Section title="Live timeline"><AgentTimeline runId={run?.run_id ?? null} onRunChange={refresh} /></Section>
                  <Section title="Orchestrator summary">
                    {run?.summary ? <div className="tg-scroll max-h-[520px] overflow-auto whitespace-pre-wrap text-[13px] leading-relaxed text-[var(--tg-muted)]">{plain(run.summary)}</div>
                      : <p className="text-[13px] text-[var(--tg-faint)]">The orchestrator writes a summary when the run finishes.</p>}
                  </Section>
                </div>
              </>)}
              {tab === "reports" && <Section title="Reports and claims" sub="Claims extracted by the Report agent, with quotes checked against the source text"><ClaimsPanel scenarioId={sid} claims={claims} onChange={refresh} /></Section>}
              {tab === "verify" && <Section title="Verification calls" sub="Neutral questions for conflict, silent and life-safety zones. Every call needs operator approval."><TasksPanel tasks={tasks} liveEnabled={!!health?.live_actions_enabled} onChange={refresh} /></Section>}
              {tab === "eval" && <Section title="Evaluation"><EvalPanel runId={rankRun?.run_id ?? null} zoneIds={rankings.map((r) => r.zone_id)} scenarioId={sid} /></Section>}
              {tab === "brief" && <Section title="Operator brief" sub="Written by the Briefing agent from tool data, translated to Telugu with Sarvam"><BriefPanel runId={rankRun?.run_id ?? null} liveEnabled={!!health?.live_actions_enabled} /></Section>}
              {tab === "copilot" && <Section title="Operator copilot"><CopilotPanel runId={rankRun?.run_id ?? null} /></Section>}
              {scn && (
                <Section title="Data and limitations">
                  <ul className="list-disc space-y-1.5 pl-4 text-xs text-[var(--tg-muted)]">
                    {scn.limitations.map((l) => <li key={l}>{plain(l)}</li>)}
                    <li>{plain(scn.scoring.policy_note)}</li>
                  </ul>
                </Section>
              )}
            </div>
          )}
        </div>
        {hz?.pre_datetime && !scn?.synthetic && tab === "map" && (
          <p className="mx-auto mt-4 max-w-4xl text-center text-[11px] leading-relaxed text-white/55">
            Hazard layer: Sentinel-1 RTC VV change detection, {fmtDate(hz.pre_datetime)} to {fmtDate(hz.post_datetime)} 2024. It is an independent candidate layer, not an official flood map.
            C-band radar under-detects water between dense buildings, so low values in the urban core are not evidence of dry streets.
          </p>
        )}
        <SiteFooter />
      </div>
    </div>
  );
}

function Banner({ tone, children }: { tone: string; children: React.ReactNode }) {
  return <div className="rounded-xl p-3 text-[13px]" style={{ color: tone, background: `color-mix(in oklab, ${tone} 10%, transparent)` }}>{children}</div>;
}

function Chip({ icon, value, label }: { icon: React.ReactNode; value: string; label: string }) {
  return (
    <div className="flex items-center gap-2.5 rounded-xl bg-[var(--tg-raised)] p-3">
      <span className="text-[var(--tg-muted)]">{icon}</span>
      <span className="min-w-0">
        <span className="block truncate text-[13px] text-[var(--tg-text)] tg-num">{value}</span>
        <span className="block truncate text-[11px] text-[var(--tg-faint)]">{label}</span>
      </span>
    </div>
  );
}

function centroidOf(f: GeoJSON.Feature): [number, number] {
  const pts = (f.geometry as GeoJSON.Polygon).coordinates[0].slice(0, -1);
  return [pts.reduce((s, p) => s + p[0], 0) / pts.length, pts.reduce((s, p) => s + p[1], 0) / pts.length];
}

function DotMatrix({ zones, rankings, bbox, claims, selected, onSelect }: {
  zones: GeoJSON.FeatureCollection; rankings: Ranking[]; bbox: [number, number, number, number]; claims: Claim[];
  selected: string | null; onSelect: (z: string) => void;
}) {
  const COLS = 30, ROWS = 9;
  const byId = useMemo(() => Object.fromEntries(rankings.map((r) => [r.zone_id, r])), [rankings]);
  const cents = useMemo(() => zones.features.map((f) => ({ id: f.properties!.zone_id as string, label: f.properties!.label as string, c: centroidOf(f) })), [zones]);
  const [x0, y0, x1, y1] = bbox;
  const cell = (lon: number, lat: number) => [Math.min(COLS - 1, Math.floor(((lon - x0) / (x1 - x0)) * COLS)), Math.min(ROWS - 1, Math.floor(((y1 - lat) / (y1 - y0)) * ROWS))];
  const nearest = (lon: number, lat: number) => cents.reduce((b, z) => {
    const d = (z.c[0] - lon) ** 2 + (z.c[1] - lat) ** 2;
    return d < b.d ? { id: z.id, d } : b;
  }, { id: "", d: Infinity }).id;
  const grid = useMemo(() => Array.from({ length: ROWS }, (_, j) => Array.from({ length: COLS }, (_, i) =>
    nearest(x0 + ((i + 0.5) / COLS) * (x1 - x0), y1 - ((j + 0.5) / ROWS) * (y1 - y0)))), [cents, bbox]); // eslint-disable-line react-hooks/exhaustive-deps
  const centreCells = useMemo(() => Object.fromEntries(cents.map((z) => [z.id, cell(z.c[0], z.c[1])])), [cents, bbox]); // eslint-disable-line react-hooks/exhaustive-deps
  const focus = selected ?? rankings[0]?.zone_id ?? null;
  const box = useMemo(() => {
    if (!focus) return null;
    let a = COLS, b = ROWS, c = -1, d = -1;
    grid.forEach((row, j) => row.forEach((z, i) => { if (z === focus) { a = Math.min(a, i); b = Math.min(b, j); c = Math.max(c, i); d = Math.max(d, j); } }));
    return c < 0 ? null : { a, b, c, d };
  }, [grid, focus]);
  const focusRank = focus ? byId[focus] : undefined;
  const focusClaims = focus ? claims.filter((c) => c.zone_id === focus).length : 0;
  const lat = (j: number) => (y1 - ((j + 0.5) / ROWS) * (y1 - y0)).toFixed(3);

  return (
    <div className="mt-6 grid grid-cols-[64px_1fr] gap-3">
      <div className="flex flex-col justify-between py-1 text-[11px] text-[var(--tg-faint)] tg-num">
        {[0, Math.floor(ROWS / 3), Math.floor((2 * ROWS) / 3), ROWS - 1].map((j) => <span key={j}>{lat(j)}° N</span>)}
      </div>
      <div className="relative">
        <div className="grid gap-y-[10px]" style={{ gridTemplateColumns: `repeat(${COLS}, minmax(0, 1fr))` }}>
          {grid.map((row, j) => row.map((z, i) => {
            const r = byId[z];
            const isCentre = centreCells[z]?.[0] === i && centreCells[z]?.[1] === j;
            const inFocus = z === focus;
            const col = !r ? "rgba(255,255,255,0.12)" : r.queue === "monitor" ? "rgba(255,255,255,0.14)" : QUEUE[r.queue].hex;
            return (
              <button key={`${i}-${j}`} onClick={() => onSelect(z)} title={`${z} ${r ? `rank ${r.overall_rank}, ${QUEUE[r.queue].label}` : ""}`}
                className="flex h-3 items-center justify-center">
                {isCentre && r && r.queue !== "monitor" ? (
                  <span className="relative grid h-5 w-5 place-items-center rounded-full" style={{ background: `color-mix(in oklab, ${col} 30%, transparent)` }}>
                    <span className="h-2.5 w-2.5 rounded-full" style={{ background: col, boxShadow: `0 0 0 2px #15181b, 0 0 12px ${col}` }} />
                  </span>
                ) : (
                  <span className="rounded-full" style={{ width: inFocus ? 4 : 3, height: inFocus ? 4 : 3, background: col, opacity: inFocus ? 1 : r && r.queue !== "monitor" ? 0.55 : 1 }} />
                )}
              </button>
            );
          }))}
        </div>
        {box && (
          <div className="pointer-events-none absolute rounded-md border border-dashed border-white/25"
            style={{ left: `${(box.a / COLS) * 100}%`, top: `${(box.b / ROWS) * 100}%`, width: `${((box.c - box.a + 1) / COLS) * 100}%`, height: `${((box.d - box.b + 1) / ROWS) * 100}%` }} />
        )}
        {focusRank && (
          <div className="mt-4 text-xs text-[var(--tg-muted)]">
            {focusRank.zone_id} {focusRank.label} · <span style={{ color: QUEUE[focusRank.queue].color }}>{QUEUE[focusRank.queue].label}</span> · {focusClaims} {focusClaims === 1 ? "claim" : "claims"}
          </div>
        )}
      </div>
    </div>
  );
}

export default function ConsolePage() {
  return (
    <Suspense fallback={<div className="flex min-h-screen items-center justify-center text-[var(--tg-faint)]">Loading console</div>}>
      <ConsoleInner />
    </Suspense>
  );
}
