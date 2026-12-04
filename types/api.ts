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

export interface RiskScoreRequest {
  src_pprt: string;
  dst_pprt: string;
  amount: number;
  ts: number;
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
}

export interface GraphSnapshotNode {
  id: string;
  pprt: string;
  label: string;
  risk_tier: RiskTier;
  taint_score: number;
  trust_shield?: number;
  hops_to_flagged: number | null;
  passthrough_ratio_15m: number;
  inflow_15m?: number;
  outflow_15m?: number;
  tx_count?: number;
  last_seen?: string | null;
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
  risk_tier?: RiskTier;
  taint_score?: number;
  is_fraud?: boolean;
  timestamp?: string | null;
}

export interface GraphSnapshotResponse {
  nodes: GraphSnapshotNode[];
  edges: GraphSnapshotEdge[];
}

export interface ApiErrorDetail {
  message: string;
  status?: number;
  endpoint: string;
  isNetworkError?: boolean;
  isTimeoutError?: boolean;
  isValidationError?: boolean;
}
