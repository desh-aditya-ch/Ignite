"use client";

import { ArrowLeft, ArrowRight, Check, Loader2, Moon, Play, Plus, Radar, Satellite, Square } from "lucide-react";
import Link from "next/link";
import dynamic from "next/dynamic";
import { useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";

import {
  AgentPipeline, AgentTimeline, BriefPanel, btnGhost, btnPrimary, ClaimsPanel, Section, TasksPanel, Worklists, ZonePanel,
} from "@/components/terraguard/panels";
import { type Alert, DangerAlarm, primeAudio } from "@/components/terraguard/DangerAlarm";
import { FieldBrief, FloodVsDry } from "@/components/terraguard/FieldPanels";
import { FloodTimeline } from "@/components/terraguard/FloodTimeline";
import { SiteFooter } from "@/components/terraguard/shell";
import { danger, DANGER, Logo, plain, Tabs, Tag, useEntrance } from "@/components/terraguard/ui";
import type { MapLayer } from "@/components/terraguard/ZoneMap";
import { api, post, type Claim, type Health, type Ranking, type Run, type ScenarioDetail, type Task } from "@/lib/api";

const ZoneMap = dynamic(() => import("@/components/terraguard/ZoneMap"), { ssr: false });
const BeforeAfter = dynamic(() => import("@/components/terraguard/BeforeAfter"), { ssr: false });

type Tab = "map" | "worklists" | "reports" | "verify" | "brief" | "agents";
const TABS: [Tab, string][] = [
  ["map", "Results"], ["worklists", "Zones"], ["reports", "Reports"], ["verify", "Verify"], ["brief", "Brief"], ["agents", "Activity"],
];
type Part = "overview" | "timeline" | "danger" | "field" | "proof";
const PARTS: Part[] = ["overview", "timeline", "danger", "field", "proof"];
const PREDICT_STEPS = ["Map data", "Radar water", "Population and facilities", "Ranking", "Evaluation"];
const mid = (r: Ranking) => (r.score_low + r.score_high) / 2;
const fmtDay = (s?: string) => (s ? new Date(s).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }) : "");
const ACTION = {
  red: { title: "Respond first", detail: "Send a response team, or confirm by phone if no one has reported from here yet." },
  yellow: { title: "Verify on the ground", detail: "Call someone in the zone before sending help. The radar shows some water but the picture is mixed." },
  green: { title: "Monitor", detail: "Little or no new water. Check again after the next satellite pass." },
} as const;
const METHOD: [string, string][] = [
  ["Find flood water", "Two Sentinel-1 radar images of the same orbit, one before the flood date and one after, are compared. Pixels that turned dark are new water."],
  ["Count people", "WorldPop 2024 population counts (1 km grid) are overlaid on the new water to estimate how many people live on it."],
  ["Find critical places", "OpenStreetMap supplies hospitals, schools, roads and settlement names for each zone."],
  ["Score each zone", "Danger = 25% flood water + 30% people + 30% field reports + 15% critical places. With no reports yet that part is unknown, so the % shown is the middle of the possible range."],
];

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
  const [part, setPart] = useState<Part>("overview");
  const goPart = useCallback((p: Part) => {
    setPart(p);
    // A new history entry per page, so the browser's Back and Forward buttons move between Results pages.
    if (location.hash !== `#${p}`) history.pushState(null, "", `${location.pathname}${location.search}#${p}`);
    window.scrollTo({ top: 0 });
  }, []);
  useEffect(() => {
    const fromUrl = () => {
      const h = location.hash.slice(1) as Part;
      setPart(PARTS.includes(h) ? h : "overview");
      setTab("map");
    };
    const id = setTimeout(() => { if (location.hash) fromUrl(); }, 0);
    window.addEventListener("popstate", fromUrl);
    window.addEventListener("hashchange", fromUrl);
    return () => { clearTimeout(id); window.removeEventListener("popstate", fromUrl); window.removeEventListener("hashchange", fromUrl); };
  }, []);
  const [layers] = useState<Set<MapLayer>>(new Set(["danger", "water", "zones", "claims"]));
  const [base, setBase] = useState<"dark" | "pre" | "post">("dark");
  const [err, setErr] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [alerts, setAlerts] = useState<Alert[]>([]);
  const [testAlarm, setTestAlarm] = useState<Alert | null>(null);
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

  useEffect(() => {
    // Deferred so the data load runs after this render commits, not inside the effect body.
    const t = setTimeout(() => { loadScenario().then(refresh); api<Health>("/health").then(setHealth).catch(() => {}); }, 0);
    return () => clearTimeout(t);
  }, [loadScenario, refresh]);
  // Watch for danger alerts, and check any call in progress so its answer is read as soon as it ends.
  useEffect(() => primeAudio(), []);
  // The backend watches live calls itself and raises the alarm the moment a call ends;
  // while a call is live the page checks every second so the siren starts within about a second of that.
  const calling = tasks.some((t) => t.status === "calling" || t.status === "reading_result");
  useEffect(() => {
    let stop = false;
    const tick = async () => {
      try {
        const a = await api<Alert[]>(`/scenarios/${sid}/alerts`);
        if (!stop) setAlerts(a);
        if (calling) refresh();
      } catch { /* next tick */ }
    };
    const t = setInterval(tick, calling ? 1000 : 3000);
    const first = setTimeout(tick, 0);
    return () => { stop = true; clearInterval(t); clearTimeout(first); };
  }, [sid, calling, refresh]);
  const ackAlert = async (a: Alert) => {
    if (a.test) { setTestAlarm(null); return; }
    setAlerts((l) => l.filter((x) => x.alert_id !== a.alert_id));
    await post(`/alerts/${a.alert_id}/ack`).catch(() => null);
  };

  useEffect(() => {
    if (run?.status !== "running" && run?.status !== "queued") return;
    const t = setInterval(refresh, 4000);
    return () => clearInterval(t);
  }, [run?.status, refresh]);

  useEntrance(scope, loaded && !!scn);

  const start = async (mode: "full") => {
    setErr(null);
    try { await post(`/scenarios/${sid}/runs`, { mode, trigger: "operator" }); setTab("agents"); await refresh(); }
    catch (e) { setErr((e as Error).message); }
  };
  const cancel = async () => { if (run) { await post(`/runs/${run.run_id}/cancel`); refresh(); } };
  const running = run?.status === "running" || run?.status === "queued";
  const rankRun = runs.find((r) => r.has_rankings) ?? run;
  const k = scn?.synthetic ? 0 : 1; // the timeline step only exists for real satellite data
  const sections: [Part, string][] = [
    ["overview", "Overview"], ...(k ? [["timeline", "Timeline"] as [Part, string]] : []),
    ["danger", "Danger and next steps"], ["field", "Field team"], ["proof", k ? "Is it real?" : "Method"],
  ];
  const partIdx = Math.max(0, sections.findIndex(([id]) => id === part));
  const overlays = runs.find((r) => r.hazard?.overlays)?.hazard?.overlays;
  const hz = rankRun?.hazard;
  const mapLayers = useMemo(() => { const s = new Set(layers); if (base !== "dark") s.add(base); return s; }, [layers, base]);

  const [title1, title2] = useMemo(() => {
    if (!scn) return ["Loading", "Flood priority"];
    // Real scenarios are named "<event> - <place>, <state>"; synthetic ones carry the place in the event part.
    const [event, where = ""] = scn.name.split(" - ");
    const place = scn.synthetic ? event.replace(/^Illustrative\s+/i, "").replace(/\s+flood$/i, "") : where.split(",")[0] || event;
    return [place, scn.synthetic ? "Test scenario" : "Flood priority"];
  }, [scn]);

  const aoiKm2 = hz?.pixels ? (hz.pixels * 400) / 1e6 : null;
  const newKm2 = hz?.new_water_m2 != null ? hz.new_water_m2 / 1e6 : null;
  const exposed = rankRun?.exposure?.pop_exposed_total_est ?? null;
  const aoiPop = rankRun?.exposure?.population_meta?.aoi_population_estimate ?? null;
  const levels = useMemo(() => {
    const c = { red: 0, yellow: 0, green: 0 };
    rankings.forEach((r) => { c[danger(r).level] += 1; });
    return c;
  }, [rankings]);
  const verdict = useMemo(() => {
    if (newKm2 == null || !rankings.length) return null;
    const share = aoiKm2 ? ` (${((newKm2 / aoiKm2) * 100).toFixed(1)}% of the area)` : "";
    const water = newKm2 >= 1 ? `Radar found ${newKm2.toFixed(2)} km² of new flood water${share}` : `Radar found very little new water, ${newKm2.toFixed(2)} km²${share}`;
    const people = exposed != null && exposed >= 1 ? `, with about ${Math.round(exposed).toLocaleString()} people living on it` : "";
    const top = [...rankings].sort((a, b) => mid(b) - mid(a))[0];
    const zones = levels.red
      ? `${levels.red} of ${rankings.length} zones are high danger. Start with ${top.label} at ${danger(top).pct}%.`
      : levels.yellow ? `No zone is high danger; ${levels.yellow} of ${rankings.length} are moderate and should be checked.` : `Every zone is low danger. No response is needed on this date.`;
    return `${water}${people}. ${zones}`;
  }, [newKm2, aoiKm2, exposed, rankings, levels]);

  return (
    <div className="relative min-h-screen overflow-x-clip">
      <div ref={scope} className="relative mx-auto max-w-[1520px] pb-8">
        <div data-a="frame">
          {/* Header: stays at the top, with the page links of the Results */}
          <div className="sticky top-0 z-[1100] border-b border-[var(--tg-line)] bg-[var(--tg-page)]/92 backdrop-blur-md">
          <header className="flex flex-wrap items-center justify-between gap-3 px-5 py-3 md:px-7">
            <div className="flex items-center gap-3">
              <Link href="/" className="flex items-center gap-3">
                <Logo size={36} />
                <span className="hidden text-[15px] font-medium tracking-tight text-[var(--tg-text)] sm:inline">TerraGuard</span>
              </Link>
            </div>
            <div className="order-3 w-full overflow-x-auto md:order-none md:w-auto"><Tabs items={TABS} value={tab} onChange={setTab} /></div>
            <div className="flex items-center gap-2">
              {running ? (
                <button onClick={cancel} className={btnGhost}><Square size={13} />Stop run</button>
              ) : (<>
                <button onClick={() => start("full")} className={btnGhost}
                  title="Run the eight agents: read reports, rank, plan verification calls and write the brief"><Play size={13} />Run agents</button>
                <Link href="/new" className={btnPrimary}><Plus size={13} />New area</Link>
              </>)}
            </div>
          </header>
          {tab === "map" && <PageNav items={sections} value={part} onChange={goPart} />}
          </div>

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
              {part === "overview" && (<>
              {/* Summary */}
              <div id="summary" className="scroll-mt-[130px] px-5 pb-8 pt-8 md:px-7">
                <div data-a="rise" className="flex flex-wrap items-end justify-between gap-4">
                  <div>
                    <h1 className="text-[40px] font-light leading-[1.08] tracking-tight text-[var(--tg-text)]">{title1}</h1>
                    <div className="text-[40px] font-light leading-[1.08] tracking-tight text-[var(--tg-faint)]">{title2}</div>
                  </div>
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-[var(--tg-faint)]">
                    {scn?.event_date && <span>Flood date <span className="text-[var(--tg-muted)]">{fmtDay(scn.event_date)}</span></span>}
                    {hz?.pre_datetime && <span>Radar <span className="text-[var(--tg-muted)]">{fmtDay(hz.pre_datetime)} and {fmtDay(hz.post_datetime)}</span></span>}
                    <Tag color={scn?.synthetic ? "var(--tg-orange)" : "var(--tg-green)"}>{scn?.synthetic ? "Synthetic scenario" : "Real satellite data"}</Tag>
                  </div>
                </div>
                {verdict && <p data-a="rise" className="mt-6 max-w-3xl text-[17px] leading-relaxed text-[var(--tg-muted)]">{verdict}</p>}
                <div data-a="rise" className="mt-7 grid grid-cols-2 border-y border-[var(--tg-line)] lg:grid-cols-4">
                  <Stat label="New flood water" value={newKm2 != null ? `${newKm2.toFixed(2)} km²` : "n/a"}
                    note={newKm2 != null && aoiKm2 ? `${((newKm2 / aoiKm2) * 100).toFixed(1)}% of the area` : "Waiting for radar"} color="var(--tg-cyan)" />
                  <Stat label="People on flood water" value={exposed != null ? `about ${Math.round(exposed).toLocaleString()}` : "n/a"}
                    note={aoiPop ? `of ${Math.round(aoiPop).toLocaleString()} living in the area` : "WorldPop 2024"} color="var(--tg-orange)" />
                  <Stat label="High-danger zones" value={rankings.length ? `${levels.red} of ${rankings.length}` : "n/a"}
                    note={rankings.length ? `${levels.yellow} moderate, ${levels.green} low` : "Waiting for ranking"} color={DANGER.red.color} />
                  <Stat label="Radar coverage" value={hz?.valid_fraction != null ? `${Math.round(hz.valid_fraction * 100)}%` : "n/a"}
                    note="of the area imaged on both dates" color="var(--tg-green)" />
                </div>
              </div>

              {/* 1. Before and after */}
              <Step n={1} id="saw" title="What the satellite saw" sub="Sentinel-1 radar sees through cloud. Calm water reflects the signal away, so it shows dark. Cyan marks water that was not there before the flood. Drag across the image to compare.">
                {overlays?.pre && overlays?.post && scn && rankings.length > 0 ? (
                  <div className="mx-auto max-w-4xl">
                    <BeforeAfter overlays={overlays} zones={scn.zones} rankings={rankings} preDate={hz?.pre_datetime} postDate={hz?.post_datetime}
                      selected={selected} onSelect={setSelected} />
                  </div>
                ) : <Waiting running={running} />}
              </Step>
              </>)}

              {/* 2. Danger by zone */}
              {part === "timeline" && !scn?.synthetic && (
                <Step n={2} id="timeline" title="How the flood changed over time" sub="Every radar pass of the same satellite track, before and after the flood date. Press play to watch the water spread and drain, and see which zones are still flooded.">
                  {rankRun && rankings.length > 0 ? <FloodTimeline runId={rankRun.run_id} zones={scn?.zones ?? null} /> : <Waiting running={running} />}
                </Step>
              )}

              {part === "danger" && (<>
              <Step n={2 + k} id="danger" title="Danger by zone" sub="The area is split into zones. Each gets a danger score out of 100 from flood water, people living on it, reports and nearby hospitals or schools. Click a zone for the evidence.">
                <div className="grid gap-6 lg:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]">
                  <div data-a="map" className="relative h-[520px] overflow-hidden rounded-[22px] bg-[#121518]">
                    {scn ? (
                      <ZoneMap bbox={scn.bbox} zones={scn.zones} rankings={rankings} overlays={overlays} claims={claims}
                        assets={scn.assets} selected={selected} onSelect={setSelected} layers={mapLayers} />
                    ) : <div className="h-full w-full animate-pulse bg-white/[0.02]" />}
                    {running && run?.mode === "predict" && (
                      <div className="tg-enter absolute inset-0 z-[650] grid place-items-center bg-[#121518]/55 backdrop-blur-[2px]">
                        <div className="w-[min(340px,calc(100%-32px))] rounded-2xl border border-white/10 bg-[#1b1f23]/95 p-5">
                          <div className="text-[15px] text-[var(--tg-text)]">Predicting</div>
                          <div className="mt-0.5 text-xs text-[var(--tg-faint)]">Live data for this area, usually one to three minutes</div>
                          <div className="mt-4 space-y-2.5">
                            {PREDICT_STEPS.map((label, i) => {
                              const cur = run.progress?.step ?? 0;
                              const state = i + 1 < cur ? "done" : i + 1 === cur ? "now" : "todo";
                              return (
                                <div key={label} className={`flex items-center gap-2.5 text-[13px] ${state === "todo" ? "text-[var(--tg-faint)]" : "text-[var(--tg-text)]"}`}>
                                  <span className={`grid h-5 w-5 place-items-center rounded-md ${state === "done" ? "bg-white text-[#111]" : "bg-[var(--tg-raised)]"}`}>
                                    {state === "done" ? <Check size={12} /> : state === "now" ? <Loader2 size={12} className="animate-spin text-[var(--tg-cyan)]" /> : null}
                                  </span>
                                  {label}
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      </div>
                    )}
                    {selected && (
                      <div className="tg-enter tg-scroll absolute inset-y-3 right-3 z-[600] w-[min(380px,calc(100%-24px))] overflow-auto rounded-2xl border border-white/10 bg-[#1b1f23]/95 p-5 backdrop-blur-md">
                        <ZonePanel runId={rankRun?.run_id ?? null} zoneId={selected} onClose={() => setSelected(null)} />
                      </div>
                    )}
                    <div className="absolute bottom-4 right-4 z-[500] flex gap-2 rounded-2xl bg-[#15181b]/70 p-1.5 backdrop-blur-md">
                      {([["dark", "Map", <Moon key="d" size={15} />], ["pre", "Radar before", <Radar key="p" size={15} />], ["post", "Radar after", <Satellite key="s" size={15} />]] as const).map(([b, label, icon]) => (
                        <button key={b} title={label} onClick={() => setBase(b)} disabled={b !== "dark" && !overlays}
                          className={`flex h-9 items-center gap-1.5 rounded-xl px-3 text-xs transition-colors disabled:opacity-30 ${base === b ? "bg-white text-[#111]" : "bg-[var(--tg-raised)] text-[var(--tg-muted)] hover:text-white"}`}>{icon}{label}</button>
                      ))}
                    </div>
                    <div className="absolute bottom-4 left-4 z-[500] hidden rounded-xl bg-[#15181b]/75 p-3 text-[11px] text-[var(--tg-muted)] backdrop-blur-md md:block">
                      <div className="space-y-1">
                        <span className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-sm" style={{ background: DANGER.red.color }} />High, 50 and above</span>
                        <span className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-sm" style={{ background: DANGER.yellow.color }} />Moderate, 30 to 49</span>
                        <span className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-sm" style={{ background: DANGER.green.color }} />Low, below 30</span>
                        <span className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-sm bg-[#5eeaff]" />New flood water</span>
                      </div>
                    </div>
                  </div>
                  <div>
                    {scn && rankings.length > 0 ? <ZoneTiles zones={scn.zones} rankings={rankings} selected={selected} onSelect={setSelected} /> : <Waiting running={running} />}
                  </div>
                </div>
              </Step>

              {/* 3. What to do */}
              <Step n={3 + k} id="next" title="What to do next" sub="Zones in order of danger, each with a suggested action for the response team. These are suggestions for a person to review, not automatic decisions.">
                {rankings.length > 0 ? (
                  <div className="border-t border-[var(--tg-line)]">
                    {[...rankings].sort((a, b) => mid(b) - mid(a)).map((r) => {
                      const d = danger(r);
                      const act = ACTION[r.life_safety ? "red" : d.level];
                      return (
                        <button key={r.zone_id} onClick={() => setSelected(r.zone_id)}
                          className="grid w-full grid-cols-[64px_minmax(0,1fr)] items-center gap-4 border-b border-[var(--tg-line)] py-4 text-left transition-colors hover:bg-white/[0.03] md:grid-cols-[64px_minmax(0,1fr)_minmax(0,1.3fr)]">
                          <span className="text-[26px] font-light tg-num" style={{ color: d.color }}>{d.pct}%</span>
                          <span className="min-w-0">
                            <span className="block truncate text-[15px] text-[var(--tg-text)]">{r.label}</span>
                            <span className="block text-xs text-[var(--tg-faint)]">{r.zone_id} · {d.label}{r.life_safety ? " · life-safety report" : ""}</span>
                          </span>
                          <span className="col-span-2 flex items-start gap-2.5 md:col-span-1">
                            <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full" style={{ background: d.color }} />
                            <span>
                              <span className="block text-[14px] text-[var(--tg-text)]">{act.title}</span>
                              <span className="block text-xs text-[var(--tg-faint)]">{act.detail}</span>
                            </span>
                          </span>
                        </button>
                      );
                    })}
                  </div>
                ) : <Waiting running={running} />}
              </Step>
              </>)}

              {part === "field" && (<>
              {/* 4. Field */}
              <Step n={4 + k} id="field" title="Tell the field team" sub="Turn the result into a Telugu brief for the district team, and plan phone calls to confirm the high-danger zones on the ground.">
                {rankings.length > 0 ? <FieldBrief runId={rankRun?.run_id ?? null} tasks={tasks} liveEnabled={!!health?.live_actions_enabled} onChange={refresh}
                  onTestAlarm={() => setTestAlarm({ alert_id: "test", zone_id: rankings[0]?.zone_id ?? "Z01", zone_label: rankings[0]?.label ?? "Test zone", test: true,
                    reasons: ["Alarm test: this is how a danger report from a verification call looks and sounds"], quotes: [], created_at: new Date().toISOString() })} /> : <Waiting running={running} />}
              </Step>
              </>)}

              {part === "proof" && (<>
              {/* 5. Flood vs dry */}
              {!scn?.synthetic && (
                <Step n={5 + k} id="real" title="Is it real? Flood date against a dry date" sub="The same area and the same method on a date with no flood. If the result comes from real radar data, the dry date should be mostly green.">
                  {rankings.length > 0 && rankRun ? (
                    <FloodVsDry scenarioId={sid} flood={{ date: scn?.event_date, run: rankRun, rankings, zones: scn?.zones ?? null }} />
                  ) : <Waiting running={running} />}
                </Step>
              )}

              {/* 6. Method */}
              <Step n={scn?.synthetic ? 5 : 7} id="method" title="How this was worked out" sub="Every number on this page comes from open data fetched for this area. Nothing is typed in by hand.">
                <div className="grid gap-y-6 md:grid-cols-4">
                  {METHOD.map(([title, body], i) => (
                    <div key={title} className={`px-0 md:px-5 ${i ? "md:border-l md:border-[var(--tg-line)]" : "md:pl-0"}`}>
                      <div className="text-xs text-[var(--tg-faint)] tg-num">{String(i + 1).padStart(2, "0")}</div>
                      <div className="mt-2 text-[15px] text-[var(--tg-text)]">{title}</div>
                      <p className="mt-1.5 text-[13px] leading-relaxed text-[var(--tg-muted)]">{body}</p>
                    </div>
                  ))}
                </div>
                {scn && (
                  <div className="mt-8 border-t border-[var(--tg-line)] pt-5">
                    <div className="text-[13px] text-[var(--tg-text)]">Limits to keep in mind</div>
                    <ul className="mt-2 list-disc space-y-1.5 pl-4 text-xs leading-relaxed text-[var(--tg-faint)]">
                      <li>The radar layer is an independent estimate, not an official flood map.</li>
                      {scn.limitations.map((l) => <li key={l}>{plain(l)}</li>)}
                    </ul>
                  </div>
                )}
              </Step>
              </>)}

              <PrevNext items={sections} index={partIdx} onGo={goPart} />
            </>
          ) : (
            <div key={tab} className="tg-enter space-y-5 p-5 md:p-7">
              {tab === "worklists" && (
                <Section title="Two worklists" sub="Score = 0.25F + 0.30P + 0.30I + 0.15X. An unknown indicator spans its full 0 to 100 range, so the score becomes an interval instead of a silent zero. Life-safety reports go to response review even when imagery disagrees.">
                  <Worklists rankings={rankings} selected={selected} onSelect={(z) => { setSelected(z); setTab("map"); goPart("danger"); }} />
                </Section>
              )}
              {tab === "agents" && (<>
                {run?.mode !== "predict" && (
                  <Section title="Agent pipeline" sub={run ? `Run ${run.run_id}, ${run.status}` : "No run yet"}
                    right={run?.usage && <span className="text-xs text-[var(--tg-faint)] tg-num">{Object.values(run.usage).reduce((a, u) => a + u.calls, 0)} model calls</span>}>
                    <AgentPipeline run={run} />
                  </Section>
                )}
                <div className="grid gap-5 lg:grid-cols-[1.4fr_1fr]">
                  <Section title="Live timeline" sub={run?.mode === "predict" ? "Prediction steps for this area. Run agents to add report reading, verification calls and a brief." : undefined}><AgentTimeline runId={run?.run_id ?? null} onRunChange={refresh} /></Section>
                  <Section title={run?.mode === "predict" ? "Radar pair" : "Orchestrator summary"}>
                    {run?.mode === "predict" ? (
                      <div className="space-y-1.5 text-[13px] text-[var(--tg-muted)]">
                        <div>Before: <span className="tg-num">{run.hazard?.pre_scene ?? "pending"}</span></div>
                        <div>After: <span className="tg-num">{run.hazard?.post_scene ?? "pending"}</span></div>
                        <p className="pt-2 text-xs text-[var(--tg-faint)]">{plain(scn?.event_summary)}</p>
                      </div>
                    ) : run?.summary ? <div className="tg-scroll max-h-[520px] overflow-auto whitespace-pre-wrap text-[13px] leading-relaxed text-[var(--tg-muted)]">{plain(run.summary)}</div>
                      : <p className="text-[13px] text-[var(--tg-faint)]">The orchestrator writes a summary when the run finishes.</p>}
                  </Section>
                </div>
              </>)}
              {tab === "reports" && <Section title="Reports and claims" sub="Claims extracted by the Report agent, with quotes checked against the source text"><ClaimsPanel scenarioId={sid} claims={claims} onChange={refresh} /></Section>}
              {tab === "verify" && <Section title="Verification calls" sub="Neutral questions for conflict, silent and life-safety zones. Every call needs operator approval."><TasksPanel tasks={tasks} liveEnabled={!!health?.live_actions_enabled} onChange={refresh} /></Section>}
              {tab === "brief" && <Section title="Operator brief" sub="Written by the Briefing agent from tool data, translated to Telugu with Sarvam"><BriefPanel runId={rankRun?.run_id ?? null} liveEnabled={!!health?.live_actions_enabled} /></Section>}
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
        <DangerAlarm alerts={testAlarm ? [testAlarm, ...alerts] : alerts} onAck={ackAlert} />
        <SiteFooter />
      </div>
    </div>
  );
}

function Step({ n, id, title, sub, children }: { n: number; id: string; title: string; sub: string; children: React.ReactNode }) {
  return (
    <section id={id} data-a="rise" className="scroll-mt-[130px] border-t border-[var(--tg-line)] px-5 py-9 md:px-7">
      <div className="mb-6 flex gap-4">
        <span className="pt-1 text-xs text-[var(--tg-faint)] tg-num">{String(n).padStart(2, "0")}</span>
        <div>
          <h2 className="text-[22px] font-light tracking-tight text-[var(--tg-text)]">{title}</h2>
          <p className="mt-1 max-w-2xl text-[13px] leading-relaxed text-[var(--tg-faint)]">{sub}</p>
        </div>
      </div>
      {children}
    </section>
  );
}

function Stat({ label, value, note, color }: { label: string; value: string; note: string; color: string }) {
  return (
    <div className="border-[var(--tg-line)] px-0 py-5 [&:nth-child(even)]:border-l [&:nth-child(even)]:pl-5 lg:border-l lg:px-5 lg:first:border-l-0 lg:first:pl-0">
      <div className="flex items-center gap-2 text-xs text-[var(--tg-muted)]"><span className="h-1.5 w-1.5 rounded-full" style={{ background: color }} />{label}</div>
      <div className="mt-2 text-[28px] font-light leading-none tracking-tight text-[var(--tg-text)] tg-num">{value}</div>
      <div className="mt-2 text-xs text-[var(--tg-faint)]">{note}</div>
    </div>
  );
}

function Waiting({ running }: { running: boolean }) {
  return <p className="text-[13px] text-[var(--tg-faint)]">{running ? "Prediction running. This fills in when it finishes." : "No result yet for this area."}</p>;
}

function Banner({ tone, children }: { tone: string; children: React.ReactNode }) {
  return <div className="rounded-xl p-3 text-[13px]" style={{ color: tone, background: `color-mix(in oklab, ${tone} 10%, transparent)` }}>{children}</div>;
}

const COMPASS: Record<string, string> = { "0,0": "North-west", "0,1": "North-east", "1,0": "South-west", "1,1": "South-east" };

/** Zone tiles in their map layout (rows north to south, columns west to east), coloured by danger. */
function ZoneTiles({ zones, rankings, selected, onSelect }: {
  zones: GeoJSON.FeatureCollection; rankings: Ranking[]; selected: string | null; onSelect: (z: string) => void;
}) {
  const byId = Object.fromEntries(rankings.map((r) => [r.zone_id, r]));
  const items = zones.features.map((f) => {
    const ys = (f.geometry as GeoJSON.Polygon).coordinates[0].map((p) => p[1]);
    return { id: f.properties!.zone_id as string, label: f.properties!.label as string, c: centroidOf(f), h: Math.max(...ys) - Math.min(...ys) };
  }).sort((a, b) => b.c[1] - a.c[1]);
  // Group into rows north to south: the radar grid is slightly rotated, so centres in one row differ a little in latitude.
  const rows: (typeof items)[] = [];
  for (const z of items) {
    const row = rows[rows.length - 1];
    if (row && Math.abs(row[0].c[1] - z.c[1]) < z.h / 2) row.push(z); else rows.push([z]);
  }
  rows.forEach((r) => r.sort((a, b) => a.c[0] - b.c[0]));
  const cols = Math.max(...rows.map((r) => r.length));
  const big = items.length <= 4;
  return (
    <div className="grid gap-2" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}>
      {rows.flatMap((row, ri) => row.map((z, ci) => {
        const r = byId[z.id];
        if (!r) return <div key={z.id} />;
        const d = danger(r);
        const sel = selected === z.id;
        return (
          <button key={z.id} onClick={() => onSelect(z.id)}
            className={`flex flex-col justify-between rounded-xl border text-left transition-colors ${big ? "min-h-[150px] p-4" : "min-h-[64px] p-2"}`}
            style={{ borderColor: sel ? d.color : `color-mix(in oklab, ${d.color} 45%, transparent)`, background: `color-mix(in oklab, ${d.color} ${sel ? 22 : 12}%, transparent)` }}>
            <span className="flex items-center justify-between gap-2">
              <span className={`truncate text-[var(--tg-muted)] ${big ? "text-xs" : "text-[10px]"}`}>{big && rows.length === 2 && cols === 2 ? COMPASS[`${ri},${ci}`] : z.id}</span>
              {big && <span className="text-[11px] tg-num text-[var(--tg-faint)]">{z.id}</span>}
            </span>
            <span>
              <span className={`block font-light leading-none tg-num ${big ? "text-[44px]" : "text-[18px]"}`} style={{ color: d.color }}>{d.pct}%</span>
              {big && (<>
                <span className="mt-2 block text-[13px]" style={{ color: d.color }}>{d.label}</span>
                <span className="mt-1 block truncate text-[13px] text-[var(--tg-text)]">{z.label}</span>
                <span className="mt-1 block text-[11px] tg-num text-[var(--tg-faint)]">
                  {r.new_water_m2 != null ? `${(r.new_water_m2 / 1e6).toFixed(2)} km² new water` : "Water n/a"} · {r.pop_exposed_est != null ? `${Math.round(r.pop_exposed_est).toLocaleString()} people` : "people n/a"}
                </span>
              </>)}
            </span>
          </button>
        );
      }))}
    </div>
  );
}

function centroidOf(f: GeoJSON.Feature): [number, number] {
  const pts = (f.geometry as GeoJSON.Polygon).coordinates[0].slice(0, -1);
  return [pts.reduce((s, p) => s + p[0], 0) / pts.length, pts.reduce((s, p) => s + p[1], 0) / pts.length];
}

export default function ConsolePage() {
  return (
    <Suspense fallback={<div className="flex min-h-screen items-center justify-center text-[var(--tg-faint)]">Loading console</div>}>
      <ConsoleInner />
    </Suspense>
  );
}

/** Page links of the Results. Each part is its own page; the current one is highlighted. */
function PageNav({ items, value, onChange }: { items: [Part, string][]; value: Part; onChange: (p: Part) => void }) {
  return (
    <nav aria-label="Pages of the results" className="overflow-x-auto px-5 md:px-7">
      <ol className="flex min-w-max items-center gap-2 pb-2.5">
        {items.map(([id, label], i) => {
          const on = id === value;
          return (
            <li key={id}>
              <a href={`#${id}`} aria-current={on ? "page" : undefined} onClick={(e) => { e.preventDefault(); onChange(id); }}
                className={`flex items-center gap-2 rounded-lg px-3.5 py-1.5 text-[13px] transition-colors ${on ? "bg-[var(--tg-raised)] text-[var(--tg-text)]" : "text-[var(--tg-faint)] hover:text-[var(--tg-muted)]"}`}>
                <span className="tg-num text-[11px] opacity-60">{i + 1}.</span>{" "}
                <span>{label}</span>
              </a>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

/** Back and next links at the bottom of each Results page. */
function PrevNext({ items, index, onGo }: { items: [Part, string][]; index: number; onGo: (p: Part) => void }) {
  const prev = items[index - 1], next = items[index + 1];
  return (
    <div className="flex items-stretch justify-between gap-3 border-t border-[var(--tg-line)] px-5 py-6 md:px-7">
      {prev ? (
        <button onClick={() => onGo(prev[0])} className="group flex flex-col items-start rounded-xl px-3 py-2 text-left hover:bg-[var(--tg-raised)]">
          <span className="flex items-center gap-1 text-xs text-[var(--tg-faint)]"><ArrowLeft size={13} />Back</span>
          <span className="mt-0.5 text-[15px] text-[var(--tg-text)]">{prev[1]}</span>
        </button>
      ) : <span />}
      {next && (
        <button onClick={() => onGo(next[0])} className="group flex flex-col items-end rounded-xl px-3 py-2 text-right hover:bg-[var(--tg-raised)]">
          <span className="flex items-center gap-1 text-xs text-[var(--tg-faint)]">Next<ArrowRight size={13} /></span>
          <span className="mt-0.5 text-[15px] text-[var(--tg-text)]">{next[1]}</span>
        </button>
      )}
    </div>
  );
}
