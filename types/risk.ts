import type { RiskGraphContext, RiskTier } from "./api";

export interface CryptographicTrace {
  rawVpa: string;
  normalizedVpa: string;
  blindedElement: string;
  evaluatedElement: string | null;
  derivedPprt: string | null;
  oprfLatencyMs: number | null;
  mode: "mock-local" | "live-rfc9497";
  status: "IDLE" | "BLINDING" | "EVALUATED" | "UNBLINDED" | "ERROR";
  protocolNotes: string;
}

export interface RiskAssessment {
  dstPprt: string;
  riskScore: number;
  riskTier: RiskTier;
  coolingOffSeconds: number;
  latencyMs: number;
  reasonCodes: string[];
  humanReasons: string[];
  technicalExplanation: string;
  graphContext: RiskGraphContext;
  source: "mock" | "live";
  unavailableReason?: string;
}

export interface AuditLogEntry {
  id: string;
  timestamp: string;
  eventType: "OPRF_EVAL" | "RISK_SCORE" | "TX_INGEST" | "TAINT_PROPAGATE" | "SSE_CONNECT" | "LIVE_RING" | "PAYMENT_HELD";
  pprtSnippet: string;
  detail: string;
  latencyMs?: number;
  tier?: RiskTier;
  isMock: boolean;
}
