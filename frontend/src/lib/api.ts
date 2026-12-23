export const API = process.env.NEXT_PUBLIC_API_BASE ?? "http://127.0.0.1:5000/api";

export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const r = await fetch(`${API}${path}`, {
    ...init,
    headers: { "Content-Type": "application/json", ...(init?.headers ?? {}) },
    cache: "no-store",
  });
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error((body as { error?: string }).error ?? `HTTP ${r.status}`);
  return body as T;
}

export const post = <T,>(path: string, data?: unknown) =>
  api<T>(path, { method: "POST", body: JSON.stringify(data ?? {}) });

export type Indicators = { F: number | null; P: number | null; I: number | null; X: number | null };

export type Scenario = {
  scenario_id: string;
  name: string;
  kind: string;
  synthetic: boolean;
  event_date: string;
  event_summary: string;
  bbox: [number, number, number, number];
  seeded: boolean;
  latest_run: Run | null;
};

export type ScenarioDetail = Scenario & {
  zones: GeoJSON.FeatureCollection;
  assets: Record<string, { name: string | null; lon: number; lat: number; kind?: string }[]>;
  limitations: string[];
  scoring: { weights: Record<string, number>; policy_note: string };
  references: Record<string, unknown>;
  osm_source: { endpoint: string; osm_base: string; counts: Record<string, number> } | null;
};

export type Overlay = { file: string; bounds: [[number, number], [number, number]] };

export type Run = {
  run_id: string;
  scenario_id: string;
  mode: string;
  trigger: string;
  status: string;
  created_at: string;
  finished_at?: string;
  completed_agents?: string[];
  validation_failures?: string[];
  summary?: string;
  error?: string;
  parent_run_id?: string | null;
  has_rankings?: boolean;
  progress?: { step: number; of?: number; label: string };
  usage?: Record<string, { input: number; output: number; calls: number }>;
  hazard?: {
    sensor?: string;
    pixels?: number;
    valid_fraction?: number;
    new_water_m2?: number;
    persistent_water_m2?: number;
    pre_datetime?: string;
    post_datetime?: string;
    pre_scene?: string;
    post_scene?: string;
    overlays?: Record<string, Overlay>;
    note?: string;
  };
  exposure?: { pop_exposed_total_est?: number; note?: string; population_meta?: { source: string; aoi_population_estimate?: number } };
};

export type Ranking = {
  zone_id: string;
  label: string;
  indicators: Indicators;
  score_low: number;
  score_high: number;
  contributions: Record<string, { value: number | null; weight: number; low: number; high: number }>;
  x_reason: string;
  claim_ids: string[];
  conflicts: string[];
  silent_zone: boolean;
  life_safety: boolean;
  needs_verification: boolean;
  confidence: "low" | "medium" | "high";
  confidence_reasons: string[];
  queue: "response_review" | "verification" | "monitor";
  queue_rank: number;
  overall_rank: number;
  weight_version: string;
  new_water_m2?: number | null;
  pop_exposed_est?: number | null;
};

export type ClaimBrief = {
  claim_id: string;
  incident_type: string;
  location_text: string | null;
  zone_id: string | null;
  geolocation_status: string;
  reported_count: number | null;
  access_status: string;
  flags: string[];
  excerpt: string;
  review_status: string;
};

export type ZoneEvidence = Ranking & {
  evidence: {
    hazard: Record<string, unknown> | null;
    exposure: Record<string, unknown> | null;
    claims: ClaimBrief[];
  };
  indicator_legend: Record<string, string>;
};

export type Claim = {
  claim_id: string;
  report_id: string;
  source_id: string;
  source_kind: string;
  incident_type: string;
  reported_count: number | null;
  access_status: string;
  location_text: string | null;
  evidence_excerpt: string;
  validation_flags: string[];
  geolocation: { status: string; zone_id: string | null; matched_place?: string; note?: string; lon?: number; lat?: number };
  zone_id: string | null;
  review_status: string;
  verification_status: string;
  duplicate_group: string | null;
};

export type AgentEvent = {
  run_id: string;
  seq: number;
  agent: string;
  kind: "start" | "thinking" | "message" | "tool_call" | "tool_result" | "finish" | "error" | "guard" | "fact_check";
  data: any; // eslint-disable-line @typescript-eslint/no-explicit-any
  ts: string;
};

export type Task = {
  task_id: string;
  zone_id: string;
  zone_label: string;
  reason: string;
  questions: string[];
  status: string;
  created_by: string;
  created_at: string;
  call: null | {
    success?: boolean;
    message?: string;
    conversation_id?: string;
    language?: string;
    error_detail?: string | null;
    conversation?: { status: string; transcript: { role: string; message: string }[] };
  };
  result_text?: string;
};

export type Evaluation = {
  reference_ranks_source: string | null;
  pixel_reference_note: string;
  spearman: { n: number; rho: number | null; note?: string } | null;
  top_k?: { k: number; overlap: number; fraction: number | null };
  ranking_note?: string;
  ablation: {
    image_only_order: string[];
    multimodal_score_order: string[];
    rank_changes: Record<string, number>;
    spearman_image_only_vs_multimodal: { rho: number | null };
  };
};

export type Brief = { language: string; text: string; translated_by?: string; created_at: string };
export type Health = { mongo: boolean; model: string; provider: string; live_actions_enabled: boolean };

export type RadarPair = {
  pre_scene: string; post_scene: string; pre_datetime: string; post_datetime: string;
  relative_orbit: number; orbit_state: string; days_before: number; days_after: number; scenes_found: number;
};
export type AoiCheck = {
  bbox: [number, number, number, number]; event_date: string; width_km: number; height_km: number;
  area_km2: number; zones: number; zone_grid: { cols: number; rows: number }; pair: RadarPair;
};
export type AoiCreated = { scenario_id: string; run_id: string; check: AoiCheck; reused: boolean };
