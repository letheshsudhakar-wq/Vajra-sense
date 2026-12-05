export type ApiMode = "mock" | "live";

export interface OprfEvaluateRequest {
  blinded_element: string;
}

export interface OprfEvaluateResponse {
  ciphersuite?: string;
  mode?: string;
  evaluated_element: string;
  eval_ms: number;
  evaluated_element_b64?: string;
  evaluated_element_hex?: string;
  oprf_output_hex?: string;
}

export interface RiskScoreContext {
  first_time_payee?: boolean;
  source?: string;
  active_call?: boolean;
  name_matches_listing?: boolean;
}

export interface RiskScoreRequest {
  src_pprt: string;
  dst_pprt: string;
  amount: number;
  ts: number;
  context?: RiskScoreContext;
}

export type RiskTier = "LOW" | "MEDIUM" | "HIGH" | "UNKNOWN";

export interface RiskGraphContext {
  hops_to_flagged: number | null;
  passthrough_ratio_15m: number;
  taint_score: number;
}

export interface RiskScoreResponse {
  dst_pprt: string;
  risk_score: number;
  risk_tier: RiskTier;
  cooling_off_seconds: number;
  latency_ms: number;
  reason_codes: string[];
  graph_context: RiskGraphContext;
}

export interface TxIngestRequest {
  tx_id: string;
  src_pprt: string;
  dst_pprt: string;
  amount: number;
  ts: number;
  risk_score?: number;
  risk_tier?: RiskTier;
  reasons?: string[];
  is_new_payee?: boolean;
  context?: RiskScoreContext;
}

export interface TaintedNodeUpdate {
  node: string;
  previous_taint: number;
  new_taint: number;
  hop: number;
}

export interface TxIngestResponse {
  status?: string;
  tx_id?: string;
  src_pprt?: string;
  dst_pprt?: string;
  sender?: string;
  receiver?: string;
  amount?: number;
  taint_decay_factor?: number;
  sender_taint?: number;
  receiver_taint?: number;
  propagated_nodes?: TaintedNodeUpdate[];
  [key: string]: unknown;
}

export interface HealthResponse {
  status: string;
  redis?: boolean;
  /** Payees with a mule-model score loaded in Redis. */
  mule_scores?: number;
  cascade_enabled?: boolean;
}

export interface GraphSnapshotNode {
  id: string;
  pprt: string;
  label: string;
  bank_id?: string;
  branch_ifsc?: string;
  masked_branch_ifsc?: string;
  risk_tier: RiskTier;
  risk_score?: number;
  taint_score: number;
  reason_codes?: string[];
  trust_shield?: number;
  hops_to_flagged: number | null;
  passthrough_ratio_15m: number;
  inflow_15m?: number;
  outflow_15m?: number;
  total_inflow?: number;
  total_outflow?: number;
  tx_count?: number;
  last_seen?: string | null;
  /** Mule model (RBIH data) tier for this PPRT, or null if the model has no score for it. */
  model_tier?: RiskTier | null;
  model_probability?: number | null;
  known_mule?: boolean;
  /** Live mule ring this account belongs to (money relayed through it in the last 30 min). */
  live_ring?: string | null;
  /** Debits held: the account holds money from a live mule ring. */
  held?: boolean;
  /** view=mule only: 0 = risky seed, 1-3 = steps from a seed. */
  layer?: number;
  is_hub?: boolean;
  hidden_neighbours?: number;
  dpip_status?: string | null;
  dpip_revoked?: boolean;
}

export interface DpipNotifyBankRequest {
  pprt?: string;
  payee?: string;
  bank_id?: string;
  branch_ifsc?: string;
  reason?: string;
}

export interface DpipNotifyBankResponse {
  status: string;
  alert_id: string;
  pprt: string;
  bank_id: string;
  branch_ifsc: string;
  masked_branch_ifsc: string;
  dpdp_purpose: string;
  timestamp_utc: string;
}

export interface GraphSnapshotEdge {
  tx_id: string | null;
  src_pprt?: string;
  dst_pprt?: string;
  source: string;
  target: string;
  sender_label?: string;
  receiver_label?: string;
  amount: number;
  hop?: number | null;
  risk_tier?: RiskTier;
  risk_score?: number;
  taint_score?: number;
  reasons?: string[];
  is_fraud?: boolean;
  timestamp?: string | null;
  /** "HELD" = stopped because the sender is holding money from a live mule ring. */
  status?: "COMPLETED" | "HELD";
  live_ring?: string | null;
}

export interface GraphViewSummary {
  view: "mule";
  hops: number;
  seeds: number;
  shown_nodes: number;
  hidden_nodes: number;
  shown_edges: number;
  hidden_edges: number;
}

export interface GraphSnapshotResponse {
  nodes: GraphSnapshotNode[];
  edges: GraphSnapshotEdge[];
  summary?: GraphViewSummary;
  cascade_enabled?: boolean;
}

export interface CascadeStatusResponse {
  cascade_enabled: boolean;
}

export type GraphViewMode = "mule" | "all";

/** A mule ring caught while the money is still moving (SSE live_ring_detected / payment_held). */
export interface LiveRing {
  ring_id: string;
  status: "forming" | "alerted" | "held";
  nodes: { pprt: string; label: string; bank_id?: string | null; held: boolean }[];
  edges: { src: string; dst: string; amount: number; tx_id?: string | null }[];
  relays: number;
  started_at?: string | null;
  elapsed_s: number;
  amount_in: number;
  amount_held: number;
  amount_blocked: number;
  holder?: string | null;
  trigger?: string | null;
}

export type ScenarioTier = "LOW" | "MEDIUM" | "HIGH" | "RANDOM" | "LIVE_RING";

export interface SimulateScenarioRequest {
  tier: ScenarioTier;
}

export interface SimulateScenarioResponse {
  status: string;
  requested_tier: string;
  actual_tier: "LOW" | "MEDIUM" | "HIGH" | "LIVE_RING";
  payee_pprt: string;
  risk_score: number;
  risk_tier: RiskTier;
  cooling_off_seconds: number;
  safe_amount_cap?: number | null;
  intervention_mode: string;
  reason_codes: string[];
  tx_ids: string[];
}

export interface EddExplainabilityDriver {
  code: string;
  feature: string;
  attribution: string;
  description: string;
}

export interface EddTransactionTraceItem {
  tx_id: string;
  hop: number;
  direction: "INBOUND" | "OUTBOUND" | "DOWNSTREAM_CASCADE";
  src_pprt: string;
  dst_pprt: string;
  src_label?: string;
  dst_label?: string;
  counterparty_pprt: string;
  counterparty_label?: string;
  amount: number;
  risk_tier: RiskTier;
  risk_score?: number;
  timestamp: string | null;
}

export interface EddReportResponse {
  report_id: string;
  generated_at: string;
  regulatory_alignment: string;
  subject: {
    pprt: string;
    label: string;
    bank: string;
    masked_ifsc: string;
    cascade_layer: number | null;
    risk_score: number;
    risk_tier: RiskTier;
    taint_score: number;
    pass_through_15m_pct: number;
    freeze_status: string;
    freeze_until?: string | null;
    dpip_alerts_count?: number;
  };
  explainability_drivers: EddExplainabilityDriver[];
  transaction_trace: EddTransactionTraceItem[];
  audit_proof: {
    sha256_chain_head: string;
    branch_ledger_head?: string | null;
    privacy_guarantee: string;
    recommended_compliance_action: string;
  };
}

export interface DpipActionResponse {
  status: string;
  pprt: string;
  bank_id?: string;
  masked_branch_ifsc?: string;
  risk_tier?: RiskTier;
  risk_score?: number;
  taint_score?: number;
  held?: boolean;
  dpip_revoked?: boolean;
  dpip_status?: string;
  timestamp_utc?: string;
  message?: string;
}

export interface AbortScamRequest {
  src_pprt?: string;
  dst_pprt?: string;
  payer?: string;
  payee?: string;
  amount: number;
  risk_score?: number;
  risk_tier?: RiskTier;
  active_call?: boolean;
  reasons?: string[];
}

export interface AbortScamResponse {
  status: string;
  abort_id: string;
  src_pprt: string;
  dst_pprt: string;
  amount: number;
  saved_amount_inr: number;
  scams_aborted_count: number;
  helpline: string;
  timestamp: string;
  message?: string;
}

export interface ApiErrorDetail {
  message: string;
  status?: number;
  endpoint: string;
  isNetworkError?: boolean;
  isTimeoutError?: boolean;
  isValidationError?: boolean;
}
