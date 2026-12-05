import type {
  AbortScamRequest,
  AbortScamResponse,
  ApiErrorDetail,
  ApiMode,
  CascadeStatusResponse,
  DpipActionResponse,
  DpipNotifyBankRequest,
  DpipNotifyBankResponse,
  EddReportResponse,
  GraphSnapshotResponse,
  GraphViewMode,
  HealthResponse,
  OprfEvaluateRequest,
  OprfEvaluateResponse,
  RiskScoreRequest,
  RiskScoreResponse,
  ScenarioTier,
  SimulateScenarioRequest,
  SimulateScenarioResponse,
  TxIngestRequest,
  TxIngestResponse,
} from "@/types/api";
import { ALL_DEMO_RECIPIENTS } from "./mock-data";

const DEFAULT_TIMEOUT_MS = 10000;
const HEALTH_TIMEOUT_MS = 35000;
const LIVE_RENDER_URL = "https://vajra-sense.onrender.com";

export function getApiBaseUrl(): string {
  return (process.env.NEXT_PUBLIC_API_URL || LIVE_RENDER_URL).replace(/\/+$/, "");
}

export function getApiMode(): ApiMode {
  const configured = process.env.NEXT_PUBLIC_API_MODE?.toLowerCase();
  if (configured === "live") return "live";
  if (configured === "mock") return "mock";
  return "mock";
}

export async function checkBackendHealth(options?: {
  timeoutMs?: number;
  signal?: AbortSignal;
}): Promise<HealthResponse> {
  const baseUrl = getApiBaseUrl();
  const timeoutMs = options?.timeoutMs ?? HEALTH_TIMEOUT_MS;
  const controller = new AbortController();
  let timedOut = false;

  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  const onExternalAbort = () => controller.abort();
  options?.signal?.addEventListener("abort", onExternalAbort, { once: true });

  try {
    const res = await fetch(`${baseUrl}/health`, {
      method: "GET",
      signal: controller.signal,
    });
    if (!res.ok) {
      throw new ApiRequestError({
        message: `Health check failed with status ${res.status}`,
        status: res.status,
        endpoint: "/health",
      });
    }
    return (await res.json()) as HealthResponse;
  } catch (err) {
    if (err instanceof ApiRequestError) throw err;
    throw new ApiRequestError({
      message: timedOut
        ? "Backend wake-up timed out. Render free-tier may still be starting."
        : err instanceof Error
          ? err.message
          : "Network error during health check.",
      endpoint: "/health",
      isTimeoutError: timedOut,
      isNetworkError: true,
    });
  } finally {
    clearTimeout(timer);
    options?.signal?.removeEventListener("abort", onExternalAbort);
  }
}

async function computeSha256Hex(input: string): Promise<string> {
  if (typeof crypto !== "undefined" && crypto.subtle) {
    const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(input));
    return Array.from(new Uint8Array(buf))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
  }
  let h = 0;
  for (let i = 0; i < input.length; i++) {
    h = (h * 31 + input.charCodeAt(i)) >>> 0;
  }
  return h.toString(16).padStart(64, "0");
}

export interface EddFallbackInput {
  pprt: string;
  label: string;
  bankId?: string | null;
  maskedBranchIfsc?: string | null;
  cascadeLayer?: number | null;
  riskScore: number | null;
  riskTier: "LOW" | "MEDIUM" | "HIGH" | "UNKNOWN";
  taintScore: number | null;
  passthrough15m: number | null;
  held?: boolean;
  reasonCodes?: string[];
  trace?: EddReportResponse["transaction_trace"];
}

export async function buildFallbackEddReport(input: EddFallbackInput): Promise<EddReportResponse> {
  const generatedAt = new Date().toISOString();
  const score = input.riskScore ?? input.taintScore ?? 0;
  const taint = input.taintScore ?? score;
  const passThroughPct =
    typeof input.passthrough15m === "number" ? Math.round(input.passthrough15m * 10000) / 100 : 0;
  const tier = input.riskTier === "UNKNOWN" ? "LOW" : input.riskTier;
  const trace = input.trace ?? [];
  const digest = await computeSha256Hex(
    JSON.stringify({
      pprt: input.pprt,
      tier,
      score,
      generatedAt,
      traceIds: trace.map((t) => t.tx_id),
    })
  );

  const drivers: EddReportResponse["explainability_drivers"] = (input.reasonCodes ?? []).map(
    (code) => ({
      code,
      feature: code.replace(/_/g, " "),
      attribution: tier,
      description: `Signal captured in active command-centre session (${code}).`,
    })
  );
  if (passThroughPct >= 70) {
    drivers.push({
      code: "HIGH_PASSTHROUGH_VELOCITY_15M",
      feature: "15m Pass-Through Velocity",
      attribution: "HIGH",
      description: `15-minute pass-through ratio is ${passThroughPct.toFixed(1)}%.`,
    });
  }
  if (drivers.length === 0) {
    drivers.push({
      code: "BASELINE_GRAPH_TELEMETRY",
      feature: "Behavioral Graph Telemetry",
      attribution: tier,
      description: `Derived from local dashboard state (score=${score.toFixed(2)}, taint=${taint.toFixed(2)}).`,
    });
  }

  return {
    report_id: `EDD-2026-${digest.slice(0, 8).toUpperCase()}`,
    generated_at: generatedAt,
    regulatory_alignment: "RBIH MuleHunter.ai Explainability / RBI MRM 2026",
    subject: {
      pprt: input.pprt,
      label: input.label,
      bank: input.bankId || "DPIP",
      masked_ifsc: input.maskedBranchIfsc || "DPIP****0000",
      cascade_layer: input.cascadeLayer ?? null,
      risk_score: Number(score.toFixed(4)),
      risk_tier: tier,
      taint_score: Number(taint.toFixed(4)),
      pass_through_15m_pct: passThroughPct,
      freeze_status: input.held ? "ACTIVE_DPIP_DEBIT_FREEZE" : "NONE",
    },
    explainability_drivers: drivers,
    transaction_trace: trace,
    audit_proof: {
      sha256_chain_head: digest,
      privacy_guarantee: "RFC 9497 Blind OPRF — Zero Raw PII Exposed",
      recommended_compliance_action:
        tier === "HIGH"
          ? "Maintain 120m DPIP Debit Freeze & File STR / EDD Review"
          : tier === "MEDIUM"
            ? "Enhanced Monitoring"
            : "Clear",
    },
  };
}

/**
 * Fetches GET /v1/node/{pprt}/edd-report with an automatic client-side fallback when offline or in mock mode.
 */
export async function fetchNodeEddReport(
  pprt: string,
  mode: ApiMode = getApiMode(),
  fallback?: EddFallbackInput,
  options?: { timeoutMs?: number; signal?: AbortSignal }
): Promise<{ report: EddReportResponse; fromFallback: boolean }> {
  if (mode === "live") {
    const baseUrl = getApiBaseUrl();
    const timeoutMs = options?.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const onExternalAbort = () => controller.abort();
    options?.signal?.addEventListener("abort", onExternalAbort, { once: true });

    try {
      const res = await fetch(
        `${baseUrl}/v1/node/${encodeURIComponent(pprt)}/edd-report`,
        {
          method: "GET",
          signal: controller.signal,
        }
      );
      if (res.ok) {
        return {
          report: (await res.json()) as EddReportResponse,
          fromFallback: false,
        };
      }
      if (!fallback) {
        throw new ApiRequestError({
          message: `Backend returned HTTP ${res.status} on /v1/node/${pprt}/edd-report`,
          status: res.status,
          endpoint: `/v1/node/${pprt}/edd-report`,
        });
      }
    } catch (err) {
      if (!fallback) throw err;
    } finally {
      clearTimeout(timer);
      options?.signal?.removeEventListener("abort", onExternalAbort);
    }
  }

  if (fallback) {
    return {
      report: await buildFallbackEddReport(fallback),
      fromFallback: true,
    };
  }
  throw new Error("No EDD report data available for selected node.");
}

/**
 * Verifies a node clean and revokes any active DPIP freeze via POST /v1/node/{pprt}/dpip-revoke.
 */
export async function revokeDpipFreeze(
  pprt: string,
  mode: ApiMode = getApiMode(),
  reason?: string,
  options?: { timeoutMs?: number; signal?: AbortSignal }
): Promise<DpipActionResponse> {
  if (mode === "live") {
    return postJson<{ reason?: string }, DpipActionResponse>(
      `/v1/node/${encodeURIComponent(pprt)}/dpip-revoke`,
      reason ? { reason } : {},
      options
    );
  }
  return {
    status: "revoked",
    pprt,
    risk_tier: "LOW",
    risk_score: 0.05,
    taint_score: 0.05,
    held: false,
    dpip_revoked: true,
    dpip_status: "REVOKED_VERIFIED_CLEAN",
    timestamp_utc: new Date().toISOString(),
    message: "DPIP freeze revoked & verified clean (Simulation)",
  };
}

/**
 * Raises an inter-bank dispute review on a node via POST /v1/node/{pprt}/dpip-dispute.
 */
export async function disputeDpipAlert(
  pprt: string,
  mode: ApiMode = getApiMode(),
  reason?: string,
  options?: { timeoutMs?: number; signal?: AbortSignal }
): Promise<DpipActionResponse> {
  if (mode === "live") {
    return postJson<{ reason?: string }, DpipActionResponse>(
      `/v1/node/${encodeURIComponent(pprt)}/dpip-dispute`,
      reason ? { reason } : {},
      options
    );
  }
  return {
    status: "disputed",
    pprt,
    dpip_status: "DISPUTED_UNDER_INTERBANK_REVIEW",
    timestamp_utc: new Date().toISOString(),
    message: "Inter-bank dispute raised: DISPUTED_UNDER_INTERBANK_REVIEW (Simulation)",
  };
}

/**
 * Triggers 1930 victim rescue scam abort via POST /v1/tx/abort-scam.
 */
export async function abortScamPayment(
  req: AbortScamRequest,
  mode: ApiMode = getApiMode(),
  options?: { timeoutMs?: number; signal?: AbortSignal }
): Promise<AbortScamResponse> {
  if (mode === "live") {
    return postJson<AbortScamRequest, AbortScamResponse>("/v1/tx/abort-scam", req, options);
  }
  return {
    status: "aborted",
    abort_id: `RESCUE-1930-MOCK-${Date.now().toString().slice(-6)}`,
    src_pprt: req.src_pprt || "mock_src",
    dst_pprt: req.dst_pprt || "mock_dst",
    amount: req.amount,
    saved_amount_inr: req.amount,
    scams_aborted_count: 1,
    helpline: "1930",
    timestamp: new Date().toISOString(),
    message: `1930 Helpline Rescue: Aborted INR ${req.amount} payment (Simulation)`,
  };
}

/**
 * Triggers a DPIP home-bank & branch freeze notification for a node PPRT.
 */
export async function notifyHomeBank(
  req: DpipNotifyBankRequest,
  mode: ApiMode = getApiMode(),
  options?: { timeoutMs?: number; signal?: AbortSignal }
): Promise<DpipNotifyBankResponse> {
  if (mode === "live") {
    return postJson<DpipNotifyBankRequest, DpipNotifyBankResponse>(
      "/v1/dpip/notify-bank",
      req,
      options
    );
  }
  const ifsc = req.branch_ifsc || "SBIN0001234";
  return {
    status: "notified",
    alert_id: `DPIP-MOCK-${Date.now().toString().slice(-6)}`,
    pprt: req.pprt || req.payee || "mock_pprt",
    bank_id: req.bank_id || "SBI",
    branch_ifsc: ifsc,
    masked_branch_ifsc: `${ifsc.slice(0, 4)}****${ifsc.slice(-4)}`,
    dpdp_purpose: "Cross-bank APP fraud freeze alert (Simulation)",
    timestamp_utc: new Date().toISOString(),
  };
}

/**
 * Triggers a realistic 1-click LOW / MEDIUM / HIGH / RANDOM fraud scenario
 * via POST /v1/demo/simulate-scenario.
 */
export async function simulateScenario(
  tier: ScenarioTier = "RANDOM",
  mode: ApiMode = getApiMode(),
  options?: { timeoutMs?: number; signal?: AbortSignal }
): Promise<SimulateScenarioResponse> {
  if (mode === "live") {
    return postJson<SimulateScenarioRequest, SimulateScenarioResponse>(
      "/v1/demo/simulate-scenario",
      { tier },
      options
    );
  }

  const resolvedTier: "LOW" | "MEDIUM" | "HIGH" =
    tier === "RANDOM"
      ? (["LOW", "MEDIUM", "HIGH"] as const)[Math.floor(Math.random() * 3)]
      : tier === "LIVE_RING"
        ? "HIGH" // the live ring needs the backend; mock mode shows a HIGH case
        : tier;

  const mockMap: Record<
    "LOW" | "MEDIUM" | "HIGH",
    Omit<SimulateScenarioResponse, "status" | "requested_tier" | "actual_tier" | "payee_pprt" | "tx_ids">
  > = {
    LOW: {
      risk_score: 0.14,
      risk_tier: "LOW",
      cooling_off_seconds: 0,
      safe_amount_cap: null,
      intervention_mode: "ALLOW",
      reason_codes: ["LOW_PASSTHROUGH_BASELINE", "LGBM_BEHAVIOURAL_RISK_SCORE"],
    },
    MEDIUM: {
      risk_score: 0.56,
      risk_tier: "MEDIUM",
      cooling_off_seconds: 8,
      safe_amount_cap: 2000,
      intervention_mode: "COOLING_OFF_5S",
      reason_codes: ["ELEVATED_INFLOW_VELOCITY", "HIGH_PASSTHROUGH_RATIO"],
    },
    HIGH: {
      risk_score: 0.87,
      risk_tier: "HIGH",
      cooling_off_seconds: 60,
      safe_amount_cap: 500,
      intervention_mode: "COOLING_OFF_60S_CAP",
      reason_codes: ["SLEEPER_MULE_ACTIVATION", "MULE_HOP_PROXIMITY"],
    },
  };

  return {
    status: "simulated",
    requested_tier: tier,
    actual_tier: resolvedTier,
    payee_pprt: `mock_pprt_${resolvedTier.toLowerCase()}`,
    tx_ids: [`TX-MOCK-${Date.now().toString().slice(-6)}`],
    ...mockMap[resolvedTier],
  };
}

/**
 * Reads the persisted 3-layer mule cascade toggle from GET /v1/demo/cascade.
 */
export async function fetchCascadeMode(
  mode: ApiMode = getApiMode(),
  options?: { timeoutMs?: number; signal?: AbortSignal }
): Promise<CascadeStatusResponse> {
  if (mode !== "live") {
    return { cascade_enabled: false };
  }
  const baseUrl = getApiBaseUrl();
  const timeoutMs = options?.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const onExternalAbort = () => controller.abort();
  options?.signal?.addEventListener("abort", onExternalAbort, { once: true });

  try {
    const res = await fetch(`${baseUrl}/v1/demo/cascade`, {
      method: "GET",
      signal: controller.signal,
    });
    if (!res.ok) {
      throw new ApiRequestError({
        message: `Backend returned HTTP ${res.status} on /v1/demo/cascade`,
        status: res.status,
        endpoint: "/v1/demo/cascade",
      });
    }
    return (await res.json()) as CascadeStatusResponse;
  } finally {
    clearTimeout(timer);
    options?.signal?.removeEventListener("abort", onExternalAbort);
  }
}

async function computeSha256Hex(input: string): Promise<string> {
  if (typeof crypto !== "undefined" && crypto.subtle) {
    const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(input));
    return Array.from(new Uint8Array(buf))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
  }
  let h = 0;
  for (let i = 0; i < input.length; i++) {
    h = (h * 31 + input.charCodeAt(i)) >>> 0;
  }
  return h.toString(16).padStart(64, "0");
}

export interface EddFallbackInput {
  pprt: string;
  label: string;
  bankId?: string | null;
  maskedBranchIfsc?: string | null;
  cascadeLayer?: number | null;
  riskScore: number | null;
  riskTier: "LOW" | "MEDIUM" | "HIGH" | "UNKNOWN";
  taintScore: number | null;
  passthrough15m: number | null;
  held?: boolean;
  reasonCodes?: string[];
  trace?: EddReportResponse["transaction_trace"];
}

export async function buildFallbackEddReport(input: EddFallbackInput): Promise<EddReportResponse> {
  const generatedAt = new Date().toISOString();
  const score = input.riskScore ?? input.taintScore ?? 0;
  const taint = input.taintScore ?? score;
  const passThroughPct =
    typeof input.passthrough15m === "number" ? Math.round(input.passthrough15m * 10000) / 100 : 0;
  const tier = input.riskTier === "UNKNOWN" ? "LOW" : input.riskTier;
  const trace = input.trace ?? [];
  const digest = await computeSha256Hex(
    JSON.stringify({
      pprt: input.pprt,
      tier,
      score,
      generatedAt,
      traceIds: trace.map((t) => t.tx_id),
    })
  );

  const drivers: EddReportResponse["explainability_drivers"] = (input.reasonCodes ?? []).map(
    (code) => ({
      code,
      feature: code.replace(/_/g, " "),
      attribution: tier,
      description: `Signal captured in active command-centre session (${code}).`,
    })
  );
  if (passThroughPct >= 70) {
    drivers.push({
      code: "HIGH_PASSTHROUGH_VELOCITY_15M",
      feature: "15m Pass-Through Velocity",
      attribution: "HIGH",
      description: `15-minute pass-through ratio is ${passThroughPct.toFixed(1)}%.`,
    });
  }
  if (drivers.length === 0) {
    drivers.push({
      code: "BASELINE_GRAPH_TELEMETRY",
      feature: "Behavioral Graph Telemetry",
      attribution: tier,
      description: `Derived from local dashboard state (score=${score.toFixed(2)}, taint=${taint.toFixed(2)}).`,
    });
  }

  return {
    report_id: `EDD-2026-${digest.slice(0, 8).toUpperCase()}`,
    generated_at: generatedAt,
    regulatory_alignment: "RBIH MuleHunter.ai Explainability / RBI MRM 2026",
    subject: {
      pprt: input.pprt,
      label: input.label,
      bank: input.bankId || "DPIP",
      masked_ifsc: input.maskedBranchIfsc || "DPIP****0000",
      cascade_layer: input.cascadeLayer ?? null,
      risk_score: Number(score.toFixed(4)),
      risk_tier: tier,
      taint_score: Number(taint.toFixed(4)),
      pass_through_15m_pct: passThroughPct,
      freeze_status: input.held ? "ACTIVE_DPIP_DEBIT_FREEZE" : "NONE",
    },
    explainability_drivers: drivers,
    transaction_trace: trace,
    audit_proof: {
      sha256_chain_head: digest,
      privacy_guarantee: "RFC 9497 Blind OPRF — Zero Raw PII Exposed",
      recommended_compliance_action:
        tier === "HIGH"
          ? "Maintain 120m DPIP Debit Freeze & File STR / EDD Review"
          : tier === "MEDIUM"
            ? "Enhanced Monitoring"
            : "Clear",
    },
  };
}

/**
 * Fetches GET /v1/node/{pprt}/edd-report with an automatic client-side fallback when offline or in mock mode.
 */
export async function fetchNodeEddReport(
  pprt: string,
  mode: ApiMode = getApiMode(),
  fallback?: EddFallbackInput,
  options?: { timeoutMs?: number; signal?: AbortSignal }
): Promise<{ report: EddReportResponse; fromFallback: boolean }> {
  if (mode === "live") {
    const baseUrl = getApiBaseUrl();
    const timeoutMs = options?.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const onExternalAbort = () => controller.abort();
    options?.signal?.addEventListener("abort", onExternalAbort, { once: true });

    try {
      const res = await fetch(
        `${baseUrl}/v1/node/${encodeURIComponent(pprt)}/edd-report`,
        {
          method: "GET",
          signal: controller.signal,
        }
      );
      if (res.ok) {
        return {
          report: (await res.json()) as EddReportResponse,
          fromFallback: false,
        };
      }
      if (!fallback) {
        throw new ApiRequestError({
          message: `Backend returned HTTP ${res.status} on /v1/node/${pprt}/edd-report`,
          status: res.status,
          endpoint: `/v1/node/${pprt}/edd-report`,
        });
      }
    } catch (err) {
      if (!fallback) throw err;
    } finally {
      clearTimeout(timer);
      options?.signal?.removeEventListener("abort", onExternalAbort);
    }
  }

  if (fallback) {
    return {
      report: await buildFallbackEddReport(fallback),
      fromFallback: true,
    };
  }
  throw new Error("No EDD report data available for selected node.");
}

/**
 * Verifies a node clean and revokes any active DPIP freeze via POST /v1/node/{pprt}/dpip-revoke.
 */
export async function revokeDpipFreeze(
  pprt: string,
  mode: ApiMode = getApiMode(),
  reason?: string,
  options?: { timeoutMs?: number; signal?: AbortSignal }
): Promise<DpipActionResponse> {
  if (mode === "live") {
    return postJson<{ reason?: string }, DpipActionResponse>(
      `/v1/node/${encodeURIComponent(pprt)}/dpip-revoke`,
      reason ? { reason } : {},
      options
    );
  }
  return {
    status: "revoked",
    pprt,
    risk_tier: "LOW",
    risk_score: 0.05,
    taint_score: 0.05,
    held: false,
    dpip_revoked: true,
    dpip_status: "REVOKED_VERIFIED_CLEAN",
    timestamp_utc: new Date().toISOString(),
    message: "DPIP freeze revoked & verified clean (Simulation)",
  };
}

/**
 * Raises an inter-bank dispute review on a node via POST /v1/node/{pprt}/dpip-dispute.
 */
export async function disputeDpipAlert(
  pprt: string,
  mode: ApiMode = getApiMode(),
  reason?: string,
  options?: { timeoutMs?: number; signal?: AbortSignal }
): Promise<DpipActionResponse> {
  if (mode === "live") {
    return postJson<{ reason?: string }, DpipActionResponse>(
      `/v1/node/${encodeURIComponent(pprt)}/dpip-dispute`,
      reason ? { reason } : {},
      options
    );
  }
  return {
    status: "disputed",
    pprt,
    dpip_status: "DISPUTED_UNDER_INTERBANK_REVIEW",
    timestamp_utc: new Date().toISOString(),
    message: "Inter-bank dispute raised: DISPUTED_UNDER_INTERBANK_REVIEW (Simulation)",
  };
}

/**
 * Triggers 1930 victim rescue scam abort via POST /v1/tx/abort-scam.
 */
export async function abortScamPayment(
  req: AbortScamRequest,
  mode: ApiMode = getApiMode(),
  options?: { timeoutMs?: number; signal?: AbortSignal }
): Promise<AbortScamResponse> {
  if (mode === "live") {
    return postJson<AbortScamRequest, AbortScamResponse>("/v1/tx/abort-scam", req, options);
  }
  return {
    status: "aborted",
    abort_id: `RESCUE-1930-MOCK-${Date.now().toString().slice(-6)}`,
    src_pprt: req.src_pprt || "mock_src",
    dst_pprt: req.dst_pprt || "mock_dst",
    amount: req.amount,
    saved_amount_inr: req.amount,
    scams_aborted_count: 1,
    helpline: "1930",
    timestamp: new Date().toISOString(),
    message: `1930 Helpline Rescue: Aborted INR ${req.amount} payment (Simulation)`,
  };
}

/**
 * Sets the persisted 3-layer mule cascade flag via POST /v1/demo/cascade.
 */
export async function setCascadeMode(
  enabled: boolean,
  mode: ApiMode = getApiMode(),
  options?: { timeoutMs?: number; signal?: AbortSignal }
): Promise<CascadeStatusResponse> {
  if (mode !== "live") {
    return { cascade_enabled: enabled };
  }
  return postJson<{ enabled: boolean }, CascadeStatusResponse>(
    "/v1/demo/cascade",
    { enabled },
    options
  );
}

/**
 * Triggers POST /v1/demo/reset on the backend.
 */
export async function resetDemoBackend(
  mode: ApiMode = getApiMode(),
  options?: { enableCascade?: boolean; timeoutMs?: number; signal?: AbortSignal }
): Promise<{ status: string; cascade_enabled?: boolean }> {
  if (mode !== "live") {
    return { status: "ok", cascade_enabled: Boolean(options?.enableCascade) };
  }
  return postJson<{ enable_cascade: boolean }, { status: string; cascade_enabled?: boolean }>(
    "/v1/demo/reset",
    { enable_cascade: Boolean(options?.enableCascade) },
    options
  );
}

export class ApiRequestError extends Error {
  detail: ApiErrorDetail;

  constructor(detail: ApiErrorDetail) {
    super(detail.message);
    this.name = "ApiRequestError";
    this.detail = detail;
  }
}

export function validateOprfEvaluateResponse(data: unknown): OprfEvaluateResponse {
  if (!data || typeof data !== "object") {
    throw new Error("Malformed OPRF response: expected JSON object.");
  }
  const obj = data as Record<string, unknown>;
  if (typeof obj.evaluated_element !== "string" || !/^[0-9a-fA-F]{64}$/.test(obj.evaluated_element)) {
    throw new Error("Malformed OPRF response: evaluated_element must be a 64-char hex string.");
  }
  if (typeof obj.eval_ms !== "number" || !Number.isFinite(obj.eval_ms)) {
    throw new Error("Malformed OPRF response: eval_ms must be a finite number.");
  }
  return {
    evaluated_element: obj.evaluated_element.toLowerCase(),
    eval_ms: obj.eval_ms,
  };
}

export function validateRiskScoreResponse(data: unknown): RiskScoreResponse {
  if (!data || typeof data !== "object") {
    throw new Error("Malformed risk response: expected JSON object.");
  }
  const obj = data as Record<string, unknown>;
  if (typeof obj.dst_pprt !== "string" || !obj.dst_pprt) {
    throw new Error("Malformed risk response: missing dst_pprt.");
  }
  if (typeof obj.risk_score !== "number" || !Number.isFinite(obj.risk_score)) {
    throw new Error("Malformed risk response: risk_score must be a finite number.");
  }
  if (
    obj.risk_tier !== "LOW" &&
    obj.risk_tier !== "MEDIUM" &&
    obj.risk_tier !== "HIGH" &&
    obj.risk_tier !== "UNKNOWN"
  ) {
    throw new Error("Malformed risk response: invalid risk_tier.");
  }
  if (typeof obj.cooling_off_seconds !== "number" || !Number.isFinite(obj.cooling_off_seconds)) {
    throw new Error("Malformed risk response: cooling_off_seconds must be a number.");
  }
  if (typeof obj.latency_ms !== "number" || !Number.isFinite(obj.latency_ms)) {
    throw new Error("Malformed risk response: latency_ms must be a number.");
  }
  if (!Array.isArray(obj.reason_codes) || !obj.reason_codes.every((c) => typeof c === "string")) {
    throw new Error("Malformed risk response: reason_codes must be a string array.");
  }
  const gc = obj.graph_context as Record<string, unknown> | undefined;
  if (
    !gc ||
    typeof gc !== "object" ||
    typeof gc.passthrough_ratio_15m !== "number" ||
    typeof gc.taint_score !== "number"
  ) {
    throw new Error("Malformed risk response: invalid graph_context.");
  }

  return data as RiskScoreResponse;
}

async function postJson<TReq, TRes>(
  endpoint: string,
  body: TReq,
  options?: {
    timeoutMs?: number;
    signal?: AbortSignal;
    validate?: (raw: unknown) => TRes;
  }
): Promise<TRes> {
  const baseUrl = getApiBaseUrl();
  if (!baseUrl) {
    throw new ApiRequestError({
      message: "NEXT_PUBLIC_API_URL is not configured for live requests.",
      endpoint,
      isNetworkError: true,
    });
  }

  const timeoutMs = options?.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const controller = new AbortController();
  let timedOut = false;

  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  const onExternalAbort = () => controller.abort();
  options?.signal?.addEventListener("abort", onExternalAbort, { once: true });

  const url = `${baseUrl}${endpoint}`;
  let response: Response;
  try {
    response = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
  } catch (err) {
    if (timedOut) {
      throw new ApiRequestError({
        message: `Request to ${endpoint} timed out after ${timeoutMs}ms.`,
        endpoint,
        isTimeoutError: true,
        isNetworkError: true,
      });
    }
    throw new ApiRequestError({
      message:
        err instanceof Error
          ? `Network failure reaching ${endpoint}: ${err.message}`
          : `Network failure reaching ${endpoint}`,
      endpoint,
      isNetworkError: true,
    });
  } finally {
    clearTimeout(timer);
    options?.signal?.removeEventListener("abort", onExternalAbort);
  }

  if (!response.ok) {
    const text = await response.text().catch(() => "");
    throw new ApiRequestError({
      message: `Backend returned HTTP ${response.status} on ${endpoint}${text ? `: ${text}` : ""}`,
      status: response.status,
      endpoint,
    });
  }

  let parsed: unknown;
  try {
    parsed = await response.json();
  } catch {
    throw new ApiRequestError({
      message: `Invalid JSON returned from ${endpoint}.`,
      endpoint,
      isValidationError: true,
    });
  }

  if (options?.validate) {
    try {
      return options.validate(parsed);
    } catch (err) {
      throw new ApiRequestError({
        message: err instanceof Error ? err.message : `Schema validation failed on ${endpoint}.`,
        endpoint,
        isValidationError: true,
      });
    }
  }

  return parsed as TRes;
}

/**
 * Evaluates a blinded OPRF element against /v1/oprf/evaluate.
 * In live mode, never falls back silently to mock success on failure.
 */
export async function evaluateOprf(
  req: OprfEvaluateRequest,
  mode: ApiMode = getApiMode(),
  options?: { timeoutMs?: number; signal?: AbortSignal }
): Promise<OprfEvaluateResponse> {
  if (mode === "live") {
    return postJson<OprfEvaluateRequest, OprfEvaluateResponse>("/v1/oprf/evaluate", req, {
      ...options,
      validate: validateOprfEvaluateResponse,
    });
  }

  const encoder = new TextEncoder();
  const data = encoder.encode(`mock-oprf-eval:${req.blinded_element}`);
  const hashBuf = await crypto.subtle.digest("SHA-256", data);
  const hashHex = Array.from(new Uint8Array(hashBuf))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");

  return {
    evaluated_element: hashHex,
    eval_ms: 1.4,
  };
}

/**
 * Queries pre-PIN risk score at POST /v1/risk/score.
 * In live mode, errors propagate as ApiRequestError so UI moves to RISK_UNAVAILABLE
 * and never represents unknown risk as safe.
 */
export async function fetchRiskScore(
  req: RiskScoreRequest,
  options?: {
    mode?: ApiMode;
    mockRecipientVpa?: string;
    timeoutMs?: number;
    signal?: AbortSignal;
  }
): Promise<RiskScoreResponse> {
  const mode = options?.mode ?? getApiMode();
  if (mode === "live") {
    return postJson<RiskScoreRequest, RiskScoreResponse>("/v1/risk/score", req, {
      timeoutMs: options?.timeoutMs,
      signal: options?.signal,
      validate: validateRiskScoreResponse,
    });
  }

  const recipient = ALL_DEMO_RECIPIENTS.find(
    (r) => r.vpa.toLowerCase() === (options?.mockRecipientVpa || "").toLowerCase()
  );

  const profile =
    recipient?._mockRiskProfile ?? inferHeuristicMockProfile(options?.mockRecipientVpa, req.amount);

  if (profile === "VELOCITY_MULE") {
    return {
      dst_pprt: req.dst_pprt,
      risk_score: 0.87,
      risk_tier: "HIGH",
      cooling_off_seconds: 10,
      latency_ms: 14.2,
      reason_codes: ["HIGH_PASSTHROUGH_VELOCITY_15M", "2_HOP_MULE_TAINT_PROXIMITY"],
      graph_context: {
        hops_to_flagged: 2,
        passthrough_ratio_15m: 0.92,
        taint_score: 0.64,
      },
    };
  }

  if (profile === "LAYERING_NODE") {
    return {
      dst_pprt: req.dst_pprt,
      risk_score: 0.79,
      risk_tier: "HIGH",
      cooling_off_seconds: 10,
      latency_ms: 16.8,
      reason_codes: [
        "3_HOP_MULE_TAINT_PROXIMITY",
        "RAPID_FAN_OUT_HOLD_TIME_UNDER_45S",
      ],
      graph_context: {
        hops_to_flagged: 3,
        passthrough_ratio_15m: 0.88,
        taint_score: 0.56,
      },
    };
  }

  return {
    dst_pprt: req.dst_pprt,
    risk_score: 0.06,
    risk_tier: "LOW",
    cooling_off_seconds: 0,
    latency_ms: 9.4,
    reason_codes: ["LOW_VELOCITY_ESTABLISHED_COUNTERPARTY"],
    graph_context: {
      hops_to_flagged: null,
      passthrough_ratio_15m: 0.12,
      taint_score: 0.02,
    },
  };
}

function inferHeuristicMockProfile(
  vpa: string | undefined,
  amount: number
): "SAFE" | "VELOCITY_MULE" | "LAYERING_NODE" {
  const lower = (vpa || "").toLowerCase();
  if (lower.includes("mule") || lower.includes("rohan")) return "VELOCITY_MULE";
  if (lower.includes("nodec") || lower.includes("layer") || lower.includes("kiran")) {
    return "LAYERING_NODE";
  }
  if (amount >= 50000) return "VELOCITY_MULE";
  return "SAFE";
}

/**
 * Ingests a settled simulated transaction at POST /v1/tx/ingest.
 * Cancelled transactions must never call this function.
 */
export async function ingestSettledTransaction(
  req: TxIngestRequest,
  mode: ApiMode = getApiMode(),
  options?: { timeoutMs?: number; signal?: AbortSignal }
): Promise<TxIngestResponse> {
  if (mode === "live") {
    return postJson<TxIngestRequest, TxIngestResponse>("/v1/tx/ingest", req, options);
  }

  return {
    status: "accepted_mock",
    tx_id: req.tx_id,
  };
}

/**
 * Fetches the initial Redis graph snapshot from GET /v1/graph.
 */
export async function fetchGraphSnapshot(
  mode: ApiMode = getApiMode(),
  options?: { timeoutMs?: number; signal?: AbortSignal; view?: GraphViewMode; hops?: number }
): Promise<GraphSnapshotResponse> {
  if (mode !== "live") {
    return { nodes: [], edges: [] };
  }
  const baseUrl = getApiBaseUrl();
  const timeoutMs = options?.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const onExternalAbort = () => controller.abort();
  options?.signal?.addEventListener("abort", onExternalAbort, { once: true });

  try {
    const params = new URLSearchParams();
    if (options?.view) params.set("view", options.view);
    if (options?.hops) params.set("hops", String(options.hops));
    const query = params.toString();
    const res = await fetch(`${baseUrl}/v1/graph${query ? `?${query}` : ""}`, {
      method: "GET",
      signal: controller.signal,
    });
    if (!res.ok) {
      throw new ApiRequestError({
        message: `Backend returned HTTP ${res.status} on /v1/graph`,
        status: res.status,
        endpoint: "/v1/graph",
      });
    }
    return (await res.json()) as GraphSnapshotResponse;
  } finally {
    clearTimeout(timer);
    options?.signal?.removeEventListener("abort", onExternalAbort);
  }
}

async function computeSha256Hex(input: string): Promise<string> {
  if (typeof crypto !== "undefined" && crypto.subtle) {
    const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(input));
    return Array.from(new Uint8Array(buf))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
  }
  let h = 0;
  for (let i = 0; i < input.length; i++) {
    h = (h * 31 + input.charCodeAt(i)) >>> 0;
  }
  return h.toString(16).padStart(64, "0");
}

export interface EddFallbackInput {
  pprt: string;
  label: string;
  bankId?: string | null;
  maskedBranchIfsc?: string | null;
  cascadeLayer?: number | null;
  riskScore: number | null;
  riskTier: "LOW" | "MEDIUM" | "HIGH" | "UNKNOWN";
  taintScore: number | null;
  passthrough15m: number | null;
  held?: boolean;
  reasonCodes?: string[];
  trace?: EddReportResponse["transaction_trace"];
}

export async function buildFallbackEddReport(input: EddFallbackInput): Promise<EddReportResponse> {
  const generatedAt = new Date().toISOString();
  const score = input.riskScore ?? input.taintScore ?? 0;
  const taint = input.taintScore ?? score;
  const passThroughPct =
    typeof input.passthrough15m === "number" ? Math.round(input.passthrough15m * 10000) / 100 : 0;
  const tier = input.riskTier === "UNKNOWN" ? "LOW" : input.riskTier;
  const trace = input.trace ?? [];
  const digest = await computeSha256Hex(
    JSON.stringify({
      pprt: input.pprt,
      tier,
      score,
      generatedAt,
      traceIds: trace.map((t) => t.tx_id),
    })
  );

  const drivers: EddReportResponse["explainability_drivers"] = (input.reasonCodes ?? []).map(
    (code) => ({
      code,
      feature: code.replace(/_/g, " "),
      attribution: tier,
      description: `Signal captured in active command-centre session (${code}).`,
    })
  );
  if (passThroughPct >= 70) {
    drivers.push({
      code: "HIGH_PASSTHROUGH_VELOCITY_15M",
      feature: "15m Pass-Through Velocity",
      attribution: "HIGH",
      description: `15-minute pass-through ratio is ${passThroughPct.toFixed(1)}%.`,
    });
  }
  if (drivers.length === 0) {
    drivers.push({
      code: "BASELINE_GRAPH_TELEMETRY",
      feature: "Behavioral Graph Telemetry",
      attribution: tier,
      description: `Derived from local dashboard state (score=${score.toFixed(2)}, taint=${taint.toFixed(2)}).`,
    });
  }

  return {
    report_id: `EDD-2026-${digest.slice(0, 8).toUpperCase()}`,
    generated_at: generatedAt,
    regulatory_alignment: "RBIH MuleHunter.ai Explainability / RBI MRM 2026",
    subject: {
      pprt: input.pprt,
      label: input.label,
      bank: input.bankId || "DPIP",
      masked_ifsc: input.maskedBranchIfsc || "DPIP****0000",
      cascade_layer: input.cascadeLayer ?? null,
      risk_score: Number(score.toFixed(4)),
      risk_tier: tier,
      taint_score: Number(taint.toFixed(4)),
      pass_through_15m_pct: passThroughPct,
      freeze_status: input.held ? "ACTIVE_DPIP_DEBIT_FREEZE" : "NONE",
    },
    explainability_drivers: drivers,
    transaction_trace: trace,
    audit_proof: {
      sha256_chain_head: digest,
      privacy_guarantee: "RFC 9497 Blind OPRF — Zero Raw PII Exposed",
      recommended_compliance_action:
        tier === "HIGH"
          ? "Maintain 120m DPIP Debit Freeze & File STR / EDD Review"
          : tier === "MEDIUM"
            ? "Enhanced Monitoring"
            : "Clear",
    },
  };
}

/**
 * Fetches GET /v1/node/{pprt}/edd-report with an automatic client-side fallback when offline or in mock mode.
 */
export async function fetchNodeEddReport(
  pprt: string,
  mode: ApiMode = getApiMode(),
  fallback?: EddFallbackInput,
  options?: { timeoutMs?: number; signal?: AbortSignal }
): Promise<{ report: EddReportResponse; fromFallback: boolean }> {
  if (mode === "live") {
    const baseUrl = getApiBaseUrl();
    const timeoutMs = options?.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const onExternalAbort = () => controller.abort();
    options?.signal?.addEventListener("abort", onExternalAbort, { once: true });

    try {
      const res = await fetch(
        `${baseUrl}/v1/node/${encodeURIComponent(pprt)}/edd-report`,
        {
          method: "GET",
          signal: controller.signal,
        }
      );
      if (res.ok) {
        return {
          report: (await res.json()) as EddReportResponse,
          fromFallback: false,
        };
      }
      if (!fallback) {
        throw new ApiRequestError({
          message: `Backend returned HTTP ${res.status} on /v1/node/${pprt}/edd-report`,
          status: res.status,
          endpoint: `/v1/node/${pprt}/edd-report`,
        });
      }
    } catch (err) {
      if (!fallback) throw err;
    } finally {
      clearTimeout(timer);
      options?.signal?.removeEventListener("abort", onExternalAbort);
    }
  }

  if (fallback) {
    return {
      report: await buildFallbackEddReport(fallback),
      fromFallback: true,
    };
  }
  throw new Error("No EDD report data available for selected node.");
}

/**
 * Verifies a node clean and revokes any active DPIP freeze via POST /v1/node/{pprt}/dpip-revoke.
 */
export async function revokeDpipFreeze(
  pprt: string,
  mode: ApiMode = getApiMode(),
  reason?: string,
  options?: { timeoutMs?: number; signal?: AbortSignal }
): Promise<DpipActionResponse> {
  if (mode === "live") {
    return postJson<{ reason?: string }, DpipActionResponse>(
      `/v1/node/${encodeURIComponent(pprt)}/dpip-revoke`,
      reason ? { reason } : {},
      options
    );
  }
  return {
    status: "revoked",
    pprt,
    risk_tier: "LOW",
    risk_score: 0.05,
    taint_score: 0.05,
    held: false,
    dpip_revoked: true,
    dpip_status: "REVOKED_VERIFIED_CLEAN",
    timestamp_utc: new Date().toISOString(),
    message: "DPIP freeze revoked & verified clean (Simulation)",
  };
}

/**
 * Raises an inter-bank dispute review on a node via POST /v1/node/{pprt}/dpip-dispute.
 */
export async function disputeDpipAlert(
  pprt: string,
  mode: ApiMode = getApiMode(),
  reason?: string,
  options?: { timeoutMs?: number; signal?: AbortSignal }
): Promise<DpipActionResponse> {
  if (mode === "live") {
    return postJson<{ reason?: string }, DpipActionResponse>(
      `/v1/node/${encodeURIComponent(pprt)}/dpip-dispute`,
      reason ? { reason } : {},
      options
    );
  }
  return {
    status: "disputed",
    pprt,
    dpip_status: "DISPUTED_UNDER_INTERBANK_REVIEW",
    timestamp_utc: new Date().toISOString(),
    message: "Inter-bank dispute raised: DISPUTED_UNDER_INTERBANK_REVIEW (Simulation)",
  };
}

/**
 * Triggers 1930 victim rescue scam abort via POST /v1/tx/abort-scam.
 */
export async function abortScamPayment(
  req: AbortScamRequest,
  mode: ApiMode = getApiMode(),
  options?: { timeoutMs?: number; signal?: AbortSignal }
): Promise<AbortScamResponse> {
  if (mode === "live") {
    return postJson<AbortScamRequest, AbortScamResponse>("/v1/tx/abort-scam", req, options);
  }
  return {
    status: "aborted",
    abort_id: `RESCUE-1930-MOCK-${Date.now().toString().slice(-6)}`,
    src_pprt: req.src_pprt || "mock_src",
    dst_pprt: req.dst_pprt || "mock_dst",
    amount: req.amount,
    saved_amount_inr: req.amount,
    scams_aborted_count: 1,
    helpline: "1930",
    timestamp: new Date().toISOString(),
    message: `1930 Helpline Rescue: Aborted INR ${req.amount} payment (Simulation)`,
  };
}

