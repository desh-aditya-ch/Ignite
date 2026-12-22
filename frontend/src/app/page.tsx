"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { useEffect, useState } from "react";

import AnimatedContent from "@/components/AnimatedContent";
import Aurora from "@/components/Aurora";
import BlurText from "@/components/BlurText";
import ClickSpark from "@/components/ClickSpark";
import FadeContent from "@/components/FadeContent";
import GradientText from "@/components/GradientText";
import Noise from "@/components/Noise";
import RotatingText from "@/components/RotatingText";
import ShinyText from "@/components/ShinyText";
import SplitText from "@/components/SplitText";
import SpotlightCard from "@/components/SpotlightCard";
import StarBorder from "@/components/StarBorder";
import { api, type Health, type Scenario } from "@/lib/api";

const FloodScene = dynamic(() => import("@/components/terraguard/FloodScene"), { ssr: false });

const AGENTS = [
  ["Orchestrator", "Plans the run, delegates to specialists, enforces order and completeness."],
  ["Hazard Mapping", "Checks optical cloud cover, picks a Sentinel-1 radar pair, maps candidate new water on a 20 m grid."],
  ["Exposure", "Overlays WorldPop 2024 population and OpenStreetMap health, school and major-road features."],
  ["Report Intelligence", "Extracts structured claims from reports and PDFs, verifies quotes and numbers, geolocates with OSM."],
  ["Fusion & Ranking", "Deterministic 0.25F + 0.30P + 0.30I + 0.15X scoring with intervals for unknowns, conflicts and silent zones."],
  ["Verification", "Drafts neutral questions for conflict, silent and life-safety zones. Calls need operator approval."],
  ["Evaluation", "Spearman / top-k against references when they exist, and image-only vs multimodal ablation."],
  ["Briefing", "Writes the operator brief from tool data and translates it to Telugu with Sarvam."],
];

export default function Home() {
  const [scenarios, setScenarios] = useState<Scenario[]>([]);
  const [health, setHealth] = useState<Health | null>(null);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    api<Scenario[]>("/scenarios").then(setScenarios).catch((e) => setErr(String(e.message ?? e)));
    api<Health>("/health").then(setHealth).catch(() => {});
  }, []);

  return (
    <ClickSpark sparkColor={["#7cf3ff", "#2f8cff"]} sparkCount={10} className="min-h-screen">
      <main className="relative min-h-screen overflow-hidden">
        <div className="pointer-events-none absolute inset-0 opacity-60">
          <Aurora colorStops={["#0b3d91", "#13c2c2", "#2f8cff"]} amplitude={1.1} blend={0.5} speed={0.6} />
        </div>
        <Noise opacity={0.05} fixed />

        <section className="relative z-10 mx-auto grid max-w-7xl gap-6 px-6 pt-16 lg:grid-cols-[1.05fr_1fr] lg:items-center">
          <div>
            <div className="mb-5 inline-flex items-center gap-2 rounded-full border border-cyan-300/20 bg-cyan-300/5 px-3 py-1 text-xs text-cyan-200">
              <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-cyan-300" />
              <ShinyText text="IGNITE 2026 · PS4 · multi-agent flood decision support" speed={3} />
            </div>
            <SplitText text="TerraGuard AI" tag="h1" className="text-6xl font-semibold tracking-tight md:text-7xl"
              splitType="chars" delay={40} textAlign="left" />
            <div className="mt-4 flex flex-wrap items-baseline gap-2 text-2xl text-slate-300 md:text-3xl">
              <span>Agents that</span>
              <RotatingText texts={["map flood water", "count who is exposed", "read field reports", "rank zones transparently", "ask before calling"]}
                rotationInterval={2600} highlight highlightColor="#13c2c2" />
            </div>
            <BlurText className="mt-6 max-w-xl text-base leading-relaxed text-slate-400" animateBy="words" delay={25}
              text="Satellite radar, population, infrastructure and incident reports fused into two human worklists: where to review a response now, and where to verify first. Every number comes from a tool, every score shows its interval, and every outbound action waits for an operator." />
            <div className="mt-8 flex flex-wrap gap-4">
              <Link href="/console?scenario=vijayawada_2024">
                <StarBorder color="#7cf3ff" className="cursor-pointer" duration={5}>
                  <span className="px-2 text-sm font-medium">Open Vijayawada 2024 (real data)</span>
                </StarBorder>
              </Link>
              <Link href="/console?scenario=vizag_demo"
                className="rounded-2xl border border-white/15 px-5 py-3 text-sm text-slate-300 transition hover:border-cyan-300/40 hover:text-white">
                Synthetic Vizag demo
              </Link>
            </div>
            <div className="mt-6 text-xs text-slate-500">
              {health ? (
                <>Backend online · LLM {health.provider}/{health.model} · MongoDB {health.mongo ? "ok" : "down"} · live calls/messages{" "}
                  {health.live_actions_enabled ? "ENABLED" : "disabled"}</>
              ) : err ? <span className="text-rose-400">Backend unreachable: {err}</span> : "Connecting to backend…"}
            </div>
          </div>
          <FloodScene className="h-[460px] w-full md:h-[560px]" />
        </section>

        <section className="relative z-10 mx-auto max-w-7xl px-6 pb-10">
          <FadeContent blur duration={900}>
            <h2 className="mb-1 text-sm uppercase tracking-[0.25em] text-cyan-300/80">Scenarios</h2>
          </FadeContent>
          <div className="grid gap-5 md:grid-cols-2">
            {scenarios.map((s, i) => (
              <AnimatedContent key={s.scenario_id} distance={40} delay={i * 0.1}>
                <Link href={`/console?scenario=${s.scenario_id}`}>
                  <SpotlightCard className="h-full rounded-2xl p-6" spotlightColor={s.synthetic ? "rgba(255,159,10,0.25)" : "rgba(124,243,255,0.25)"}>
                    <div className="mb-2 flex items-center gap-2 text-xs">
                      <span className={`rounded-full px-2 py-0.5 ${s.synthetic ? "bg-amber-400/15 text-amber-300" : "bg-cyan-400/15 text-cyan-200"}`}>
                        {s.synthetic ? "SYNTHETIC" : "REAL DATA"}
                      </span>
                      <span className="text-slate-500">event {s.event_date}</span>
                    </div>
                    <h3 className="text-xl font-semibold">{s.name}</h3>
                    <p className="mt-2 text-sm text-slate-400">{s.event_summary}</p>
                    <p className="mt-4 text-xs text-slate-500">
                      {s.latest_run ? `Latest run ${s.latest_run.run_id} · ${s.latest_run.status}` : "No runs yet"}
                    </p>
                  </SpotlightCard>
                </Link>
              </AnimatedContent>
            ))}
          </div>
        </section>

        <section className="relative z-10 mx-auto max-w-7xl px-6 pb-24">
          <FadeContent blur duration={900}>
            <h2 className="mb-6 text-3xl font-semibold">
              <GradientText colors={["#7cf3ff", "#2f8cff", "#13c2c2"]} animationSpeed={6}>One orchestrator, seven specialists</GradientText>
            </h2>
          </FadeContent>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {AGENTS.map(([name, desc], i) => (
              <AnimatedContent key={name} distance={30} delay={i * 0.06}>
                <div className="tg-glass h-full rounded-xl p-4">
                  <div className="mb-1 text-xs text-cyan-300/70">{i === 0 ? "coordinator" : `agent ${i}`}</div>
                  <div className="font-medium">{name}</div>
                  <p className="mt-1 text-sm text-slate-400">{desc}</p>
                </div>
              </AnimatedContent>
            ))}
          </div>
          <p className="mt-8 max-w-3xl text-xs leading-relaxed text-slate-500">
            The 3D valley above is an illustration, not elevation data. Decision support only: the system never dispatches resources or
            contacts anyone without an operator&apos;s explicit approval. Data: Copernicus Sentinel-1/-2 (Microsoft Planetary Computer,
            Earth Search), WorldPop 2024 (R2025A), © OpenStreetMap contributors (ODbL), MHA situation report 08-09-2024.
          </p>
        </section>
      </main>
    </ClickSpark>
  );
}
