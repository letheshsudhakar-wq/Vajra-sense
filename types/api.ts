export type ApiMode = "mock" | "live";

export interface OprfEvaluateRequest {
  blinded_element: string;
}

export interface OprfEvaluateResponse {
  evaluated_element: string;
  eval_ms: number;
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

export interface TxIngestResponse {
  status?: string;
  tx_id?: string;
  [key: string]: unknown;
}

export interface ApiErrorDetail {
  message: string;
  status?: number;
  endpoint: string;
  isNetworkError?: boolean;
  isTimeoutError?: boolean;
  isValidationError?: boolean;
}
