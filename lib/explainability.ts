import type { RiskGraphContext, RiskTier } from "@/types/api";

export interface ReasonExplanation {
  code: string;
  customerText: string;
  commandCentreText: string;
  isKnown: boolean;
}

const REASON_DICTIONARY: Record<
  string,
  { customerText: string; commandCentreText: string }
> = {
  HIGH_PASSTHROUGH_VELOCITY_15M: {
    customerText:
      "This account has recently transferred a large proportion of incoming funds to other accounts.",
    commandCentreText:
      "15-minute outflow/inflow ratio exceeds rapid pass-through threshold.",
  },
  "2_HOP_MULE_TAINT_PROXIMITY": {
    customerText:
      "This recipient is indirectly connected to an account flagged for suspicious activity.",
    commandCentreText:
      "2-hop downstream taint proximity from a flagged mule cluster.",
  },
  "3_HOP_MULE_TAINT_PROXIMITY": {
    customerText:
      "This recipient is part of a multi-step transfer chain linked to a flagged account.",
    commandCentreText:
      "3-hop layering chain proximity with exponential taint decay.",
  },
  RAPID_FAN_OUT_HOLD_TIME_UNDER_45S: {
    customerText:
      "Incoming funds to this account are forwarded very quickly to other accounts.",
    commandCentreText:
      "Median fund hold time under 45 seconds with multi-counterparty fan-out.",
  },
  LOW_VELOCITY_ESTABLISHED_COUNTERPARTY: {
    customerText:
      "No unusual rapid-forwarding patterns were detected for this recipient.",
    commandCentreText:
      "Normal 15m velocity and zero flagged-cluster taint proximity.",
  },
};

export function explainReasonCode(code: string): ReasonExplanation {
  const clean = code.trim();
  const entry = REASON_DICTIONARY[clean];
  if (entry) {
    return {
      code: clean,
      customerText: entry.customerText,
      commandCentreText: entry.commandCentreText,
      isKnown: true,
    };
  }

  return {
    code: clean || "UNKNOWN_SIGNAL",
    customerText:
      "Unusual transaction pattern detected. Please verify the recipient before proceeding.",
    commandCentreText: `Unmapped backend signal (${clean || "UNKNOWN_SIGNAL"}).`,
    isKnown: false,
  };
}

export function explainReasonCodes(codes: string[]): ReasonExplanation[] {
  if (!codes || codes.length === 0) {
    return [
      {
        code: "NO_REASON_CODES",
        customerText: "Risk assessment completed without specific reason codes.",
        commandCentreText: "No reason_codes returned by scoring service.",
        isKnown: false,
      },
    ];
  }
  return codes.map(explainReasonCode);
}

export function formatRiskScore(score: number | null | undefined): string {
  if (score === null || score === undefined || !Number.isFinite(score)) {
    return "Unavailable";
  }
  return `${Math.round(score * 100)}% (${score.toFixed(2)})`;
}

export function formatGraphContextSummary(
  gc: RiskGraphContext | null | undefined,
  tier: RiskTier,
  latencyMs: number | null | undefined
): string {
  if (!gc) {
    return `Tier ${tier} • Graph context unavailable`;
  }
  const passthrough = Number.isFinite(gc.passthrough_ratio_15m)
    ? `${Math.round(gc.passthrough_ratio_15m * 100)}%`
    : "Unavailable";
  const taint = Number.isFinite(gc.taint_score) ? gc.taint_score.toFixed(2) : "Unavailable";
  const hops =
    gc.hops_to_flagged !== null && gc.hops_to_flagged !== undefined
      ? `${gc.hops_to_flagged}-hop proximity`
      : "No flagged hop proximity";
  const latency =
    latencyMs !== null && latencyMs !== undefined && Number.isFinite(latencyMs)
      ? `${latencyMs.toFixed(1)} ms`
      : "Unavailable";

  return `15m pass-through ${passthrough} • Taint ${taint} • ${hops} • Inference ${latency}`;
}
