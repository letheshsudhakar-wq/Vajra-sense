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
  NEW_UNVERIFIED_PAYEE: {
    customerText:
      "First-time recipient with no prior verified history.",
    commandCentreText:
      "Baseline risk floor applied for unseen PPRT without Trust Shield history.",
  },
  FIRST_TIME_QR_PAYEE: {
    customerText:
      "First-time payment initiated via QR code.",
    commandCentreText:
      "QR payment to an unfamiliar recipient.",
  },
  TRUST_SHIELD_VERIFIED_HISTORY: {
    customerText:
      "Verified merchant history with Trust Shield protection.",
    commandCentreText:
      "Innocent-User Trust Shield suppressed false-positive taint elevation.",
  },
  "1_HOP_MULE_TAINT_PROXIMITY": {
    customerText:
      "This recipient is directly linked to an account flagged for suspicious activity.",
    commandCentreText:
      "1-hop taint proximity from a confirmed fraud/mule account.",
  },
  SLEEPER_MULE_REGIME_SPIKE: {
    customerText:
      "Unusual high-value transfer spike compared to this account's normal activity.",
    commandCentreText:
      "Dormant/aged account Z-score spike >10x above baseline.",
  },
  SHARED_DEVICE_RENTED_MULE: {
    customerText:
      "This account is linked to a device shared across multiple unrelated accounts.",
    commandCentreText:
      "Device shared across 3+ accounts (rented mule indicator).",
  },
  MULEHUNTER_INTRA_BANK_ALERT: {
    customerText:
      "Flagged by intra-bank mule detection signals.",
    commandCentreText:
      "RBIH MuleHunter.ai intra-bank alert signal.",
  },
  ACTIVE_VOICE_CALL_DETECTED: {
    customerText:
      "Active voice call detected during payment — beware of social engineering.",
    commandCentreText:
      "Payer active voice call coercion boost applied.",
  },
  BANK_FLAGGED_MULE_ACCOUNT: {
    customerText:
      "This recipient's bank has already flagged the account as a money mule.",
    commandCentreText:
      "Account flagged as a mule by its bank before the scored quarter.",
  },
  MULE_MODEL_HIGH: {
    customerText:
      "This recipient's account activity closely matches accounts used to move scam money.",
    commandCentreText:
      "Mule model HIGH tier (calibrated, cut-off set for 50% precision on out-of-time validation).",
  },
  MULE_MODEL_MEDIUM: {
    customerText:
      "Some of this recipient's account activity resembles accounts used to move scam money.",
    commandCentreText:
      "Mule model MEDIUM tier (cut-off warns at most 0.5% of genuine accounts on validation).",
  },
  MULE_MODEL_LOW: {
    customerText:
      "The recipient's bank activity shows no mule pattern.",
    commandCentreText:
      "Mule model LOW tier for this payee's account.",
  },
  LIVE_MULE_RING: {
    customerText:
      "This account is passing on money it received minutes ago in a chain that matches a scam in progress. Payments to it are on hold.",
    commandCentreText:
      "Live relay chain: received funds forwarded onward within 30 minutes (2+ relays, or 1 relay from a reported fraud or HIGH account). A lien holds the traced amount at the current holder; money it receives later stays usable. Repeat payees are not relays; verified merchants are alerted, never held.",
  },
  BANK_THRESHOLD_FREEZE: {
    customerText:
      "The recipient's bank treats this account as a likely money mule and has paused its outgoing payments for 1-2 hours while it checks.",
    commandCentreText:
      "Mule probability at or above the payee bank's own threshold; debits frozen for the bank's chosen period (60-120 min), lifts automatically.",
  },
  PAYEE_NAME_LISTING_MISMATCH: {
    customerText:
      "Payee name does not match the QR code or listing.",
    commandCentreText:
      "Payee name mismatch against QR/listing metadata.",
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
