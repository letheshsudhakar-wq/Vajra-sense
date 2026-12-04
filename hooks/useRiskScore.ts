"use client";

import { useCallback, useState } from "react";
import { ApiRequestError, fetchRiskScore, getApiMode } from "@/lib/api";
import {
  explainReasonCodes,
  formatGraphContextSummary,
} from "@/lib/explainability";
import { derivePprt } from "@/lib/oprf";
import type { ApiMode, RiskScoreResponse } from "@/types/api";
import type { CryptographicTrace, RiskAssessment } from "@/types/risk";

function mapRiskResponse(
  res: RiskScoreResponse,
  source: "mock" | "live"
): RiskAssessment {
  const explanations = explainReasonCodes(res.reason_codes);
  const humanReasons = explanations.map((e) => e.customerText);
  const technicalExplanation = `${formatGraphContextSummary(
    res.graph_context,
    res.risk_tier,
    res.latency_ms
  )} (${source.toUpperCase()})`;

  return {
    dstPprt: res.dst_pprt,
    riskScore: res.risk_score,
    riskTier: res.risk_tier,
    coolingOffSeconds: res.cooling_off_seconds,
    latencyMs: res.latency_ms,
    reasonCodes: res.reason_codes,
    humanReasons,
    technicalExplanation,
    graphContext: res.graph_context,
    source,
  };
}

export function useRiskScore() {
  const [isChecking, setIsChecking] = useState(false);

  const evaluateRecipientRisk = useCallback(
    async (params: {
      srcVpa: string;
      dstVpa: string;
      amount: number;
      mode?: ApiMode;
      context?: {
        first_time_payee?: boolean;
        source?: string;
        active_call?: boolean;
        name_matches_listing?: boolean;
      };
    }): Promise<{
      trace: CryptographicTrace;
      assessment: RiskAssessment;
      isUnavailable: boolean;
    }> => {
      const mode = params.mode ?? getApiMode();
      setIsChecking(true);

      try {
        const [{ pprt: srcPprt }, { pprt: dstPprt, trace }] = await Promise.all([
          derivePprt(params.srcVpa, mode),
          derivePprt(params.dstVpa, mode),
        ]);

        const riskRes = await fetchRiskScore(
          {
            src_pprt: srcPprt,
            dst_pprt: dstPprt,
            amount: params.amount,
            ts: Math.floor(Date.now() / 1000),
            ...(params.context ? { context: params.context } : {}),
          },
          {
            mode,
            mockRecipientVpa: params.dstVpa,
          }
        );

        return {
          trace,
          assessment: mapRiskResponse(riskRes, mode),
          isUnavailable: false,
        };
      } catch (err) {
        const message =
          err instanceof ApiRequestError
            ? err.detail.message
            : err instanceof Error
              ? err.message
              : "Pre-PIN risk check service could not be reached.";

        return {
          trace: {
            rawVpa: params.dstVpa,
            normalizedVpa: params.dstVpa.trim().toLowerCase(),
            blindedElement: "",
            evaluatedElement: null,
            derivedPprt: null,
            oprfLatencyMs: null,
            mode: mode === "live" ? "live-rfc9497" : "mock-local",
            status: "ERROR",
            protocolNotes: message,
          },
          assessment: {
            dstPprt: "",
            riskScore: 0,
            riskTier: "UNKNOWN",
            coolingOffSeconds: 0,
            latencyMs: 0,
            reasonCodes: ["RISK_SERVICE_UNAVAILABLE"],
            humanReasons: [
              "VajraSense could not verify recipient risk at this moment.",
              "Unknown risk is never treated as verified safe.",
            ],
            technicalExplanation: message,
            graphContext: {
              hops_to_flagged: null,
              passthrough_ratio_15m: 0,
              taint_score: 0,
            },
            source: mode,
            unavailableReason: message,
          },
          isUnavailable: true,
        };
      } finally {
        setIsChecking(false);
      }
    },
    []
  );

  return {
    isChecking,
    evaluateRecipientRisk,
  };
}
