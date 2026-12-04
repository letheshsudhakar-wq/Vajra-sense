import type { OprfEvaluateResponse, RiskScoreResponse } from "@/types/api";

export function validateOprfEvaluateResponse(data: unknown): OprfEvaluateResponse {
  if (!data || typeof data !== "object") {
    throw new Error("Malformed OPRF response: expected JSON object.");
  }
  const obj = data as Record<string, unknown>;
  if (
    typeof obj.evaluated_element !== "string" ||
    !/^[0-9a-fA-F]{64}$/.test(obj.evaluated_element)
  ) {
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
  if (
    typeof obj.cooling_off_seconds !== "number" ||
    !Number.isFinite(obj.cooling_off_seconds)
  ) {
    throw new Error("Malformed risk response: cooling_off_seconds must be a number.");
  }
  if (typeof obj.latency_ms !== "number" || !Number.isFinite(obj.latency_ms)) {
    throw new Error("Malformed risk response: latency_ms must be a number.");
  }
  if (
    !Array.isArray(obj.reason_codes) ||
    !obj.reason_codes.every((c) => typeof c === "string")
  ) {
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
