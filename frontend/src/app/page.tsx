"use client";

import { useGSAP } from "@gsap/react";
import gsap from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { ArrowRight, ListOrdered, MousePointerSquareDashed, Radar } from "lucide-react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";

import { SiteFooter, SiteHeader } from "@/components/terraguard/shell";
import { Dot, plain, useEntrance } from "@/components/terraguard/ui";
import { api, type Scenario } from "@/lib/api";

gsap.registerPlugin(ScrollTrigger, useGSAP);

const FloodScene = dynamic(() => import("@/components/terraguard/FloodScene"), { ssr: false });

const STEPS: [string, string, React.ReactNode][] = [
  ["Pick an area and a date", "Draw a box over a town or district in Andhra Pradesh and enter the day the flooding started.", <MousePointerSquareDashed key="a" size={18} />],
  ["Radar finds the new water", "Sentinel-1 images from before and after that day are compared. Radar sees through cloud, so it works during monsoon rain.", <Radar key="r" size={18} />],
  ["Zones are ranked", "Water, people and facilities are combined per zone into two lists: zones to send help to now, and zones to check first.", <ListOrdered key="l" size={18} />],
];

const fmt = (s: string) => new Date(s).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

export default function Home() {
  const [areas, setAreas] = useState<Scenario[]>([]);
  const [err, setErr] = useState(false);
  const [ready, setReady] = useState(false);
  const scope = useRef<HTMLDivElement>(null);

  useEffect(() => {
    api<Scenario[]>("/scenarios").then((l) => setAreas(l.filter((x) => !x.synthetic))).catch(() => setErr(true)).finally(() => setReady(true));
  }, []);

  useEntrance(scope, ready);
  useGSAP(() => {
    if (!ready) return;
    const mm = gsap.matchMedia();
    mm.add("(prefers-reduced-motion: no-preference)", () => {
      gsap.utils.toArray<HTMLElement>("[data-reveal]").forEach((el) => {
        gsap.from(el.children, {
          opacity: 0, y: 12, filter: "blur(6px)", duration: 0.6, stagger: 0.06, ease: "power3.out", clearProps: "filter,transform,opacity",
          scrollTrigger: { trigger: el, start: "top 85%", once: true },
        });
      });
    });
  }, { scope, dependencies: [ready] });

  return (
    <div className="relative min-h-screen overflow-x-hidden">
      <div ref={scope} className="relative mx-auto max-w-[1360px] pb-8">
        <div data-a="frame">
          <SiteHeader />

          <section className="grid items-center gap-6 px-5 pb-8 pt-10 md:px-7 lg:grid-cols-[1fr_1.05fr] lg:pt-6">
            <div className="lg:pl-10">
              <div data-a="rise">
                <h1 className="text-[44px] font-light leading-[1.06] tracking-tight text-[var(--tg-text)] md:text-[58px]">Which flooded zones</h1>
                <div className="text-[44px] font-light leading-[1.06] tracking-tight text-[var(--tg-faint)] md:text-[58px]">need help first</div>
              </div>
              <p data-a="rise" className="mt-6 max-w-[500px] text-[15px] leading-relaxed text-[var(--tg-muted)]">
                Draw a box over any town in Andhra Pradesh and give the flood date. TerraGuard compares satellite radar from before and after it, counts the people
                and facilities on the new water, and ranks every zone. Each score shows the evidence behind it.
              </p>
              <div data-a="rise" className="mt-8 flex flex-wrap gap-2.5">
                <Link href="/new" className="inline-flex h-11 items-center gap-2 rounded-lg bg-white px-5 text-sm font-medium text-[#111] transition-colors hover:bg-white/90">
                  Analyse an area <ArrowRight size={15} />
                </Link>
                <Link href="/console?scenario=vijayawada_2024" className="inline-flex h-11 items-center rounded-lg border border-[var(--tg-line)] bg-[var(--tg-raised)] px-5 text-sm text-[var(--tg-text)] transition-colors hover:border-white/20">
                  See Vijayawada 2024
                </Link>
              </div>
              <p data-a="rise" className="mt-6 text-xs text-[var(--tg-faint)]">Data: Copernicus Sentinel-1, WorldPop 2024, OpenStreetMap</p>
            </div>
            <div data-a="map" className="relative">
              <FloodScene className="h-[360px] w-full [mask-image:radial-gradient(ellipse_70%_70%_at_50%_50%,#000_55%,transparent_100%)] md:h-[500px]" />
              <span className="absolute bottom-3 right-4 text-[11px] text-[var(--tg-faint)]">Illustration</span>
            </div>
          </section>

          <section id="how" className="scroll-mt-6 border-t border-[var(--tg-line)] px-5 py-12 md:px-7">
            <div className="lg:px-10">
              <h2 className="text-[26px] font-light text-[var(--tg-text)]">How it works</h2>
              <div data-reveal className="mt-8 grid md:grid-cols-3">
                {STEPS.map(([title, desc, icon], i) => (
                  <div key={title} className={`py-5 md:py-0 ${i > 0 ? "border-t border-[var(--tg-line)] md:border-l md:border-t-0 md:pl-8" : ""} md:pr-8`}>
                    <div className="flex items-center gap-3 text-[var(--tg-muted)]">
                      {icon}
                      <span className="text-xs text-[var(--tg-faint)] tg-num">Step {i + 1}</span>
                    </div>
                    <div className="mt-5 text-[16px] text-[var(--tg-text)]">{title}</div>
                    <p className="mt-2 text-[13px] leading-relaxed text-[var(--tg-muted)]">{desc}</p>
                  </div>
                ))}
              </div>
              <p className="mt-6 max-w-3xl text-xs leading-relaxed text-[var(--tg-faint)]">
                Field reports can be added to an area to raise or confirm a zone. Verification calls and messages are only sent after an operator approves them.
              </p>
            </div>
          </section>

          <section id="areas" className="scroll-mt-6 border-t border-[var(--tg-line)] px-5 py-12 md:px-7">
            <div className="lg:px-10">
              <div className="flex flex-wrap items-end justify-between gap-3">
                <h2 className="text-[26px] font-light text-[var(--tg-text)]">Areas analysed</h2>
                <Link href="/new" className="text-[13px] text-[var(--tg-muted)] transition-colors hover:text-white">Analyse a new area</Link>
              </div>
              <div data-reveal className="mt-6 border-t border-[var(--tg-line)]">
                {areas.length === 0 && <p className="py-4 text-[13px] text-[var(--tg-faint)]">{err ? "Areas load when the backend is running." : ready ? "No areas yet." : "Loading"}</p>}
                {areas.map((s) => {
                  const r = s.latest_run;
                  const st = r?.status === "completed" ? ["var(--tg-green)", "Ready"] : r?.status === "running" || r?.status === "queued" ? ["var(--tg-orange)", "Running"] : r?.status === "failed" ? ["var(--tg-red)", "Failed"] : ["var(--tg-faint)", "Not run"];
                  const place = plain(s.name.split(" - ").slice(1).join(" - ")).split(",")[0] || s.name;
                  return (
                    <Link key={s.scenario_id} href={`/console?scenario=${s.scenario_id}`}
                      className="group flex items-center justify-between gap-4 border-b border-[var(--tg-line)] px-1 py-4 transition-colors hover:bg-white/[0.03]">
                      <span className="min-w-0">
                        <span className="block truncate text-[16px] text-[var(--tg-text)]">{place}</span>
                        <span className="mt-1 block text-xs text-[var(--tg-faint)]">Flood date {fmt(s.event_date)}</span>
                      </span>
                      <span className="flex items-center gap-3">
                        <Dot color={st[0]}>{st[1]}</Dot>
                        <ArrowRight size={15} className="text-[var(--tg-faint)] transition-transform group-hover:translate-x-0.5" />
                      </span>
                    </Link>
                  );
                })}
              </div>
            </div>
          </section>
        </div>
        <SiteFooter />
      </div>
    </div>
  );
}
