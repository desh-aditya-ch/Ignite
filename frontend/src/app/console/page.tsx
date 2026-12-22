"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useState } from "react";

import Dock from "@/components/Dock";
import Radar from "@/components/Radar";
import ShinyText from "@/components/ShinyText";
import StarBorder from "@/components/StarBorder";
import {
  AgentTimeline, BriefPanel, Card, ClaimsPanel, CopilotPanel, EvalPanel, Kpis, RunFlow, TasksPanel, Worklists, ZonePanel,
} from "@/components/terraguard/panels";
import { api, post, type Claim, type Health, type Ranking, type Run, type ScenarioDetail, type Task } from "@/lib/api";

const ZoneMap = dynamic(() => import("@/components/terraguard/ZoneMap"), { ssr: false });

type Tab = "worklists" | "zone" | "agents" | "reports" | "verify" | "eval" | "brief" | "copilot";
const TABS: [Tab, string, string][] = [
  ["worklists", "Worklists", "☰"], ["zone", "Zone", "◎"], ["agents", "Agents", "⚙"], ["reports", "Reports", "✉"],
  ["verify", "Verify", "☎"], ["eval", "Evaluation", "∑"], ["brief", "Brief", "✎"], ["copilot", "Copilot", "✦"],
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
  const [tab, setTab] = useState<Tab>("worklists");
  const [layer, setLayer] = useState<"classes" | "pre" | "post" | "none">("classes");
  const [err, setErr] = useState<string | null>(null);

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
      setRankings(withRank ? await api<Ranking[]>(`/runs/${withRank.run_id}/rankings`) : []);
      setClaims(await api<Claim[]>(`/scenarios/${sid}/claims`));
      setTasks(await api<Task[]>(`/scenarios/${sid}/tasks`));
    } catch (e) { setErr((e as Error).message); }
  }, [sid]);

  useEffect(() => { loadScenario().then(refresh); api<Health>("/health").then(setHealth).catch(() => {}); }, [loadScenario, refresh]);
  useEffect(() => {
    if (run?.status !== "running" && run?.status !== "queued") return;
    const t = setInterval(refresh, 4000);
    return () => clearInterval(t);
  }, [run?.status, refresh]);

  const start = async (mode: "full" | "update") => {
    setErr(null);
    try { await post(`/scenarios/${sid}/runs`, { mode, trigger: mode === "update" ? "operator: new evidence" : "operator" }); setTab("agents"); await refresh(); }
    catch (e) { setErr((e as Error).message); }
  };
  const cancel = async () => { if (run) { await post(`/runs/${run.run_id}/cancel`); refresh(); } };
  const select = (z: string) => { setSelected(z); setTab("zone"); };
  const running = run?.status === "running" || run?.status === "queued";
  const overlays = (runs.find((r) => r.hazard?.overlays)?.hazard?.overlays) ?? undefined;
  const rankRun = runs.find((r) => r.has_rankings) ?? run;

  return (
    <main className="min-h-screen overflow-x-hidden px-4 pb-32 pt-4 md:px-6">
      <header className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <Link href="/" className="text-lg font-semibold"><ShinyText text="TerraGuard AI" speed={3} /></Link>
          <span className="text-slate-500">/</span>
          <span className="text-sm">{scn?.name ?? sid}</span>
          {scn && <span className={`rounded-full px-2 py-0.5 text-[11px] ${scn.synthetic ? "bg-amber-400/15 text-amber-300" : "bg-cyan-400/15 text-cyan-200"}`}>{scn.synthetic ? "SYNTHETIC" : "REAL DATA"}</span>}
        </div>
        <div className="flex items-center gap-3 text-xs">
          {run && <span className="text-slate-400">Run {run.run_id} · <b className={running ? "text-cyan-300" : run.status === "completed" ? "text-emerald-300" : "text-rose-300"}>{run.status}</b></span>}
          {running ? (
            <button onClick={cancel} className="rounded-lg border border-rose-400/40 px-3 py-1.5 text-rose-200">Cancel</button>
          ) : (<>
            <button onClick={() => start("update")} disabled={!runs.some((r) => r.status === "completed")}
              className="rounded-lg border border-white/15 px-3 py-1.5 text-slate-200 disabled:opacity-40">Update run</button>
            <StarBorder as="button" color="#7cf3ff" duration={4} onClick={() => start("full")} className="cursor-pointer">
              <span className="text-xs font-medium">Run multi-agent analysis</span>
            </StarBorder>
          </>)}
        </div>
      </header>

      {err && <div className="mb-3 rounded-lg border border-rose-400/30 bg-rose-500/10 p-2 text-sm text-rose-200">{err}</div>}
      {run?.status === "failed" && <div className="mb-3 rounded-lg border border-rose-400/30 bg-rose-500/10 p-2 text-sm text-rose-200">Run failed: {run.error}</div>}
      {run?.validation_failures && run.validation_failures.length > 0 && (
        <div className="mb-3 rounded-lg border border-amber-400/30 bg-amber-500/10 p-2 text-xs text-amber-100">
          Agent narrative failed validation for: {run.validation_failures.join(", ")}. Scores and worklists are computed deterministically and are unaffected; treat those agents&apos; text with care.
        </div>
      )}

      <Kpis run={rankRun ?? null} rankings={rankings} claims={claims} />

      <div className="mt-4 grid gap-4 lg:grid-cols-[1.35fr_1fr]">
        <div className="space-y-4">
          <div className="tg-glass relative h-[560px] overflow-hidden rounded-xl">
            {scn ? (
              <ZoneMap bbox={scn.bbox} zones={scn.zones} rankings={rankings} overlays={overlays} claims={claims}
                assets={scn.assets} selected={selected} onSelect={select} layer={layer} />
            ) : (
              <div className="flex h-full items-center justify-center"><div className="h-64 w-64"><Radar color="#7cf3ff" /></div></div>
            )}
            {overlays && (
              <div className="absolute bottom-3 left-3 z-[500] flex gap-1 rounded-lg bg-black/60 p-1 text-[11px]">
                {(["classes", "pre", "post", "none"] as const).map((l) => (
                  <button key={l} onClick={() => setLayer(l)} className={`rounded px-2 py-1 ${layer === l ? "bg-cyan-400/25 text-cyan-100" : "text-slate-300"}`}>
                    {l === "classes" ? "Water change" : l === "pre" ? "Radar pre" : l === "post" ? "Radar post" : "Off"}
                  </button>
                ))}
              </div>
            )}
            <div className="absolute right-3 bottom-3 z-[500] rounded-lg bg-black/60 p-2 text-[11px] leading-5">
              <div><span className="mr-1 inline-block h-2 w-2 bg-[#ff3b30]" />candidate new water</div>
              <div><span className="mr-1 inline-block h-2 w-2 bg-[#0a84ff]" />persistent water</div>
              <div><span className="mr-1 inline-block h-2 w-2 bg-[#787878]" />no valid data</div>
              <div className="text-slate-400">zone outline = queue colour; dashed = low confidence</div>
            </div>
          </div>
          {rankRun?.hazard && !scn?.synthetic && (
            <p className="text-[11px] leading-relaxed text-slate-500">
              Hazard: Sentinel-1 RTC VV change detection {rankRun.hazard.pre_datetime?.slice(0, 10)} → {rankRun.hazard.post_datetime?.slice(0, 10)}.
              Independent candidate layer, not an official flood map. C-band radar under-detects water among dense buildings, so low values in the
              urban core are not evidence of dry streets.
            </p>
          )}
          <Card title="Run progress"><RunFlow run={run} /></Card>
        </div>

        <div className="space-y-4">
          {tab === "worklists" && <Card title="Two worklists"><Worklists rankings={rankings} selected={selected} onSelect={select} /></Card>}
          {tab === "zone" && <Card title="Zone evidence"><ZonePanel runId={rankRun?.run_id ?? null} zoneId={selected} /></Card>}
          {tab === "agents" && (
            <Card title="Agent timeline (live)" right={run?.usage && <span className="text-[11px] text-slate-500">{Object.values(run.usage).reduce((a, u) => a + u.calls, 0)} LLM calls</span>}>
              <AgentTimeline runId={run?.run_id ?? null} onRunChange={refresh} />
              {run?.summary && <div className="mt-3 whitespace-pre-wrap rounded-lg bg-white/[0.04] p-2 text-xs text-slate-300">{run.summary}</div>}
            </Card>
          )}
          {tab === "reports" && <Card title="Reports & claims"><ClaimsPanel scenarioId={sid} claims={claims} onChange={refresh} /></Card>}
          {tab === "verify" && <Card title="Verification tasks"><TasksPanel tasks={tasks} liveEnabled={!!health?.live_actions_enabled} onChange={refresh} /></Card>}
          {tab === "eval" && <Card title="Evaluation"><EvalPanel runId={rankRun?.run_id ?? null} zoneIds={rankings.map((r) => r.zone_id)} scenarioId={sid} /></Card>}
          {tab === "brief" && <Card title="Operator brief"><BriefPanel runId={rankRun?.run_id ?? null} liveEnabled={!!health?.live_actions_enabled} /></Card>}
          {tab === "copilot" && <Card title="Operator copilot"><CopilotPanel runId={rankRun?.run_id ?? null} /></Card>}
          {scn && (
            <Card title="Data & limitations">
              <ul className="list-disc space-y-1 pl-4 text-[11px] text-slate-400">
                {scn.limitations.map((l) => <li key={l}>{l}</li>)}
                <li>{scn.scoring.policy_note}</li>
              </ul>
            </Card>
          )}
        </div>
      </div>

      <div className="pointer-events-none fixed inset-x-0 bottom-0 z-[1000] h-28">
      <Dock position="bottom" theme="dark" accentColor="#7cf3ff" showLabels className="pointer-events-auto"
        items={TABS.map(([t, name, icon]) => ({
          label: name, active: tab === t, onClick: () => setTab(t),
          icon: <span className="text-lg">{icon}</span>,
          badge: t === "verify" && tasks.filter((x) => x.status === "pending_approval").length ? tasks.filter((x) => x.status === "pending_approval").length : undefined,
        }))} />
      </div>
    </main>
  );
}

export default function ConsolePage() {
  return (
    <Suspense fallback={<div className="flex min-h-screen items-center justify-center text-slate-500">Loading console…</div>}>
      <ConsoleInner />
    </Suspense>
  );
}
