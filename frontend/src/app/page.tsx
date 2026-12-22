"use client";

import { useGSAP } from "@gsap/react";
import gsap from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { ArrowRight, Database, FileSearch, Map, Phone, Radar, Scale, ShieldCheck, Users } from "lucide-react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";

import { Backdrop, SiteFooter } from "@/components/terraguard/shell";
import { Dot, Logo, Panel, Tag, useEntrance } from "@/components/terraguard/ui";
import { api, type Health, type Scenario } from "@/lib/api";

gsap.registerPlugin(ScrollTrigger, useGSAP);

const FloodScene = dynamic(() => import("@/components/terraguard/FloodScene"), { ssr: false });

const AGENTS: [string, string, React.ReactNode][] = [
  ["Orchestrator", "Plans the run, hands work to each specialist in order and checks that every step finished.", <ShieldCheck key="o" size={17} />],
  ["Hazard mapping", "Picks a Sentinel-1 radar pair and maps candidate new water on a 20 m grid by backscatter change.", <Radar key="h" size={17} />],
  ["Exposure", "Overlays WorldPop 2024 population and OpenStreetMap health sites, schools and major roads.", <Users key="e" size={17} />],
  ["Report intelligence", "Extracts claims from field reports, checks every quote against the source and geolocates places.", <FileSearch key="r" size={17} />],
  ["Fusion and ranking", "Scores each zone with a fixed formula. Unknown inputs widen the score into an interval.", <Scale key="f" size={17} />],
  ["Verification", "Writes neutral questions for conflicting, silent and life-safety zones. Calls wait for an operator.", <Phone key="v" size={17} />],
  ["Evaluation", "Compares the ranking with an independent reference when one exists, and runs an image-only ablation.", <Database key="ev" size={17} />],
  ["Briefing", "Writes the operator brief from tool results and translates it into Telugu.", <Map key="b" size={17} />],
];

const INDICATORS: [string, string, string, string][] = [
  ["F", "0.25", "Flood", "Share of the zone's valid area that is candidate new water in the radar change map."],
  ["P", "0.30", "People", "Estimated people on candidate water from WorldPop 2024, scaled 0 to 100."],
  ["I", "0.30", "Incidents", "Urgency of report claims in the zone: 100 for trapped people or medical need, 60 for blocked access or supplies, 20 for observed flooding."],
  ["X", "0.15", "Access", "Disruption to health sites, schools and major roads in or next to the water, or reported blocked access."],
];

export default function Home() {
  const [scenarios, setScenarios] = useState<Scenario[]>([]);
  const [health, setHealth] = useState<Health | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const scope = useRef<HTMLDivElement>(null);

  useEffect(() => {
    Promise.all([
      api<Scenario[]>("/scenarios").then(setScenarios).catch((e) => setErr(String(e.message ?? e))),
      api<Health>("/health").then(setHealth).catch(() => {}),
    ]).finally(() => setReady(true));
  }, []);

  useEntrance(scope, ready);
  useGSAP(() => {
    if (!ready) return;
    const mm = gsap.matchMedia();
    mm.add("(prefers-reduced-motion: no-preference)", () => {
      gsap.utils.toArray<HTMLElement>("[data-reveal]").forEach((el) => {
        gsap.from(el.children, {
          opacity: 0, y: 12, filter: "blur(6px)", duration: 0.6, stagger: 0.05, ease: "power3.out",
          scrollTrigger: { trigger: el, start: "top 85%", once: true },
        });
      });
    });
  }, { scope, dependencies: [ready] });

  return (
    <div className="relative min-h-screen overflow-x-hidden">
      <Backdrop />
      <div ref={scope} className="relative mx-auto max-w-[1520px] px-3 py-6 md:px-8 md:py-10">
        <div data-a="frame" className="overflow-hidden rounded-[28px] border border-white/[0.06] bg-[var(--tg-frame)] shadow-[0_40px_120px_rgba(0,0,0,0.45)]">
          <header className="flex items-center justify-between gap-3 px-5 pt-5 md:px-7">
            <div className="flex items-center gap-3">
              <Logo size={40} />
              <span className="text-[15px] text-[var(--tg-text)]">TerraGuard</span>
            </div>
            <nav className="hidden items-center gap-1.5 md:flex">
              {[["#scenarios", "Scenarios"], ["#agents", "Agents"], ["#scoring", "Scoring"], ["#data", "Data"]].map(([h, l]) => (
                <a key={h} href={h} className="h-9 rounded-lg bg-[var(--tg-raised)] px-3.5 text-[13px] leading-9 text-[var(--tg-muted)] transition-colors hover:text-white">{l}</a>
              ))}
            </nav>
            <Link href="/console?scenario=vijayawada_2024" className="inline-flex h-9 items-center gap-2 rounded-lg bg-white px-3.5 text-[13px] font-medium text-[#111] hover:bg-white/90">
              Open console <ArrowRight size={14} />
            </Link>
          </header>

          {/* Hero */}
          <section className="grid items-center gap-6 px-5 pb-4 pt-10 md:px-7 lg:grid-cols-[1fr_1.1fr] lg:pt-6">
            <div className="lg:pl-14">
              <div data-a="rise">
                <h1 className="text-[44px] font-light leading-[1.06] tracking-tight text-[var(--tg-text)] md:text-[60px]">Which flooded zones</h1>
                <div className="text-[44px] font-light leading-[1.06] tracking-tight text-[var(--tg-faint)] md:text-[60px]">need help first</div>
              </div>
              <p data-a="rise" className="mt-6 max-w-[520px] text-[15px] leading-relaxed text-[var(--tg-muted)]">
                TerraGuard ranks the zones of a flooded district using Sentinel-1 radar, WorldPop population, OpenStreetMap facilities and field reports.
                It splits them into zones to send help to now and zones to verify first, and every score shows the evidence behind it.
              </p>
              <div data-a="rise" className="mt-8 flex flex-wrap gap-2.5">
                <Link href="/console?scenario=vijayawada_2024" className="inline-flex h-11 items-center gap-2 rounded-lg bg-white px-5 text-sm font-medium text-[#111] hover:bg-white/90">
                  Open Vijayawada 2024 <ArrowRight size={15} />
                </Link>
                <Link href="/console?scenario=vizag_demo" className="inline-flex h-11 items-center rounded-lg border border-[var(--tg-line)] bg-[var(--tg-raised)] px-5 text-sm text-[var(--tg-text)] hover:border-white/20">
                  Synthetic Vizag test case
                </Link>
              </div>
              <div data-a="rise" className="mt-6 text-xs text-[var(--tg-faint)]">
                {health ? (
                  <span className="flex flex-wrap items-center gap-x-4 gap-y-1">
                    <Dot color="var(--tg-green)">Backend online</Dot>
                    <span>Model {health.model}</span>
                    <span>Database {health.mongo ? "connected" : "down"}</span>
                    <span>Live calls {health.live_actions_enabled ? "on" : "off"}</span>
                  </span>
                ) : err ? <Dot color="var(--tg-red)">Backend unreachable: {err}</Dot> : "Connecting to the backend"}
              </div>
            </div>
            <div data-a="map" className="relative">
              <FloodScene className="h-[380px] w-full md:h-[540px]" />
              <span className="absolute bottom-3 right-4 text-[11px] text-[var(--tg-faint)]">Illustration, not elevation data</span>
            </div>
          </section>

          {/* Scenarios */}
          <section id="scenarios" className="border-t border-[var(--tg-line)] bg-black/[0.12] px-5 py-10 md:px-7">
            <div className="lg:pl-14">
              <h2 className="text-[26px] font-light text-[var(--tg-text)]">Scenarios</h2>
              <p className="mt-1 text-[13px] text-[var(--tg-faint)]">One real event with downloaded satellite data, and one synthetic test case with known answers.</p>
              <div data-reveal className="mt-6 grid gap-3 md:grid-cols-2">
                {scenarios.length === 0 && <p className="text-[13px] text-[var(--tg-faint)]">{err ? "Scenarios load when the backend is running." : "Loading scenarios"}</p>}
                {scenarios.map((s) => (
                  <Link key={s.scenario_id} href={`/console?scenario=${s.scenario_id}`} className="group">
                    <Panel className="h-full bg-[var(--tg-raised)] p-6 transition-colors group-hover:border-white/15">
                      <div className="flex items-center justify-between gap-2">
                        <Tag color={s.synthetic ? "var(--tg-orange)" : "var(--tg-green)"}>{s.synthetic ? "Synthetic" : "Real data"}</Tag>
                        <span className="text-xs text-[var(--tg-faint)] tg-num">Event {s.event_date}</span>
                      </div>
                      <h3 className="mt-4 text-[19px] font-normal text-[var(--tg-text)]">{s.name.replace(/\s+-\s+/, ", ")}</h3>
                      <p className="mt-2 text-[13px] leading-relaxed text-[var(--tg-muted)]">{s.event_summary.replace(/\s*\u2014\s*/g, ", ")}</p>
                      <div className="mt-5 flex items-center justify-between text-xs text-[var(--tg-faint)]">
                        <span>{s.latest_run ? `Latest run ${s.latest_run.run_id}, ${s.latest_run.status}` : "No runs yet"}</span>
                        <ArrowRight size={14} className="transition-transform group-hover:translate-x-0.5" />
                      </div>
                    </Panel>
                  </Link>
                ))}
              </div>
            </div>
          </section>

          {/* Agents */}
          <section id="agents" className="border-t border-[var(--tg-line)] px-5 py-10 md:px-7">
            <div className="lg:pl-14">
              <h2 className="text-[26px] font-light text-[var(--tg-text)]">One orchestrator, seven specialists</h2>
              <p className="mt-1 max-w-2xl text-[13px] text-[var(--tg-faint)]">Each agent works only through tools that return measured data. Its text is checked against those results before it is saved.</p>
              <div data-reveal className="mt-6 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                {AGENTS.map(([name, desc, icon], i) => (
                  <div key={name} className="rounded-2xl bg-[var(--tg-raised)] p-5">
                    <div className="flex items-center justify-between">
                      <span className="grid h-9 w-9 place-items-center rounded-lg bg-white/[0.06] text-[var(--tg-muted)]">{icon}</span>
                      <span className="text-[11px] text-[var(--tg-faint)] tg-num">{String(i).padStart(2, "0")}</span>
                    </div>
                    <div className="mt-4 text-[15px] text-[var(--tg-text)]">{name}</div>
                    <p className="mt-1.5 text-[13px] leading-relaxed text-[var(--tg-muted)]">{desc}</p>
                  </div>
                ))}
              </div>
            </div>
          </section>

          {/* Scoring */}
          <section id="scoring" className="border-t border-[var(--tg-line)] bg-black/[0.12] px-5 py-10 md:px-7">
            <div className="grid gap-8 lg:grid-cols-[1fr_1.4fr] lg:pl-14">
              <div>
                <h2 className="text-[26px] font-light text-[var(--tg-text)]">A score you can audit</h2>
                <p className="mt-3 max-w-md text-[13px] leading-relaxed text-[var(--tg-muted)]">
                  Ranking is deterministic. Language models extract claims and write text, but the score itself comes from a fixed formula. When an indicator is unknown,
                  the score becomes a range from 0 to 100 for that input, so a missing report never reads as a safe zone.
                </p>
                <div className="mt-6 rounded-2xl bg-[var(--tg-raised)] p-5 font-mono text-[15px] text-[var(--tg-text)] tg-num">
                  score = 0.25F + 0.30P + 0.30I + 0.15X
                </div>
              </div>
              <div data-reveal className="grid gap-3 sm:grid-cols-2">
                {INDICATORS.map(([k, w, name, desc]) => (
                  <div key={k} className="rounded-2xl bg-[var(--tg-raised)] p-5">
                    <div className="flex items-baseline justify-between">
                      <span className="text-[32px] font-light leading-none text-[var(--tg-text)]">{k}</span>
                      <span className="text-xs text-[var(--tg-faint)] tg-num">weight {w}</span>
                    </div>
                    <div className="mt-3 text-[15px] text-[var(--tg-text)]">{name}</div>
                    <p className="mt-1 text-[13px] leading-relaxed text-[var(--tg-muted)]">{desc}</p>
                  </div>
                ))}
              </div>
            </div>
          </section>

          {/* Data */}
          <section id="data" className="border-t border-[var(--tg-line)] px-5 py-10 md:px-7">
            <div className="lg:pl-14">
              <h2 className="text-[26px] font-light text-[var(--tg-text)]">Data sources</h2>
              <div data-reveal className="mt-6 grid gap-x-10 gap-y-4 text-[13px] md:grid-cols-2">
                {[
                  ["Copernicus Sentinel-1 RTC", "Radar backscatter before and after the event, from Microsoft Planetary Computer."],
                  ["WorldPop 2024 (R2025A)", "Constrained population estimates on a 1 km grid for India."],
                  ["OpenStreetMap", "Health facilities, schools and major roads, fetched through Overpass. © OpenStreetMap contributors, ODbL."],
                  ["Field reports", "Situation reports and messages pasted by operators. Treated as untrusted text and quote-checked."],
                ].map(([t, d]) => (
                  <div key={t} className="border-t border-[var(--tg-line)] pt-4">
                    <div className="text-[var(--tg-text)]">{t}</div>
                    <p className="mt-1 text-[var(--tg-muted)]">{d}</p>
                  </div>
                ))}
              </div>
              <p className="mt-8 max-w-3xl text-xs leading-relaxed text-[var(--tg-faint)]">
                TerraGuard supports decisions and never makes them. It does not dispatch resources, and it does not call or message anyone until an operator approves that action.
              </p>
            </div>
          </section>
        </div>
        <SiteFooter />
      </div>
    </div>
  );
}
