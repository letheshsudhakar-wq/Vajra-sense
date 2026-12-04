"use client";

import { useState } from "react";
import {
  ShieldAlert,
  ShieldQuestion,
  ChevronDown,
  ChevronUp,
  Clock,
  RefreshCw,
  ArrowLeft,
  CheckCircle2,
} from "lucide-react";
import { usePayment } from "@/hooks/usePayment";
import { formatInr, truncateHex } from "@/lib/utils";

export function RiskWarning() {
  const {
    session,
    cancelPayment,
    proceedAfterCoolingOff,
    retryRiskCheck,
  } = usePayment();
  const [showTech, setShowTech] = useState(false);

  const assessment = session.riskAssessment;
  const recipient = session.selectedRecipient;
  const isUnavailable =
    session.machineState === "RISK_UNAVAILABLE" ||
    assessment?.riskTier === "UNKNOWN";
  const isFailed = session.machineState === "FAILED";

  if (!recipient) return null;

  if (isFailed) {
    return (
      <div className="flex-1 flex flex-col justify-between bg-white px-5 py-4 min-h-0">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={cancelPayment}
            className="p-1 -ml-1 text-[#202124] cursor-pointer"
          >
            <ArrowLeft className="w-5 h-5" />
          </button>
          <span className="text-[16px] font-medium text-[#202124]">
            Transfer could not complete
          </span>
        </div>

        <div className="my-auto text-center space-y-3">
          <div className="w-16 h-16 rounded-full bg-[#FCE8E6] text-[#D93025] flex items-center justify-center mx-auto">
            <ShieldAlert className="w-8 h-8" />
          </div>
          <h2 className="text-[20px] font-medium text-[#202124]">
            Simulated transfer failed
          </h2>
          <p className="text-[13px] text-[#5F6368] max-w-[290px] mx-auto">
            {session.failureReason ||
              "The backend ingestion endpoint could not be reached in live mode."}
          </p>
          <div className="p-3 rounded-xl bg-[#E6F4EA] text-[#188038] text-[12px] font-medium">
            Your money has not been transferred.
          </div>
        </div>

        <button
          type="button"
          onClick={cancelPayment}
          className="w-full h-11 rounded-full bg-[#0B57D0] text-white text-[14px] font-medium cursor-pointer"
        >
          Return to Home
        </button>
      </div>
    );
  }

  if (isUnavailable || !assessment) {
    return (
      <div className="flex-1 flex flex-col justify-between bg-white px-5 py-4 min-h-0">
        <div className="flex items-center justify-between">
          <span className="text-[14px] font-medium text-[#5F6368]">
            VajraSense Pre-PIN Check
          </span>
          <span className="px-2.5 py-0.5 rounded-full bg-[#FEF7E0] text-[#B06000] text-[11px] font-medium">
            Risk Unavailable
          </span>
        </div>

        <div className="my-auto space-y-4">
          <div className="w-16 h-16 rounded-full bg-[#FEF7E0] text-[#E37400] flex items-center justify-center mx-auto">
            <ShieldQuestion className="w-8 h-8" />
          </div>

          <div className="text-center">
            <h2 className="text-[20px] font-medium text-[#202124]">
              Risk verification unavailable
            </h2>
            <p className="text-[13px] text-[#5F6368] mt-1.5 leading-relaxed">
              We could not reach the VajraSense pre-PIN scoring service. Unknown
              risk is never treated as verified safe.
            </p>
          </div>

          <div className="p-3 rounded-xl bg-[#E6F4EA] border border-[#188038]/20 flex items-center gap-2.5 text-[12px] text-[#188038] font-medium">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>Your money has not been transferred.</span>
          </div>

          {assessment?.unavailableReason && (
            <div className="p-3 rounded-xl bg-[#F5F7FB] border border-[#DADCE0] text-[11px] text-[#5F6368] font-mono break-all">
              {assessment.unavailableReason}
            </div>
          )}
        </div>

        <div className="space-y-2.5 pb-2">
          <button
            type="button"
            onClick={() => retryRiskCheck()}
            className="w-full h-11 rounded-full bg-[#0B57D0] text-white text-[14px] font-medium inline-flex items-center justify-center gap-2 hover:bg-[#0948B3] cursor-pointer"
          >
            <RefreshCw className="w-4 h-4" />
            <span>Retry Risk Check</span>
          </button>
          <button
            type="button"
            onClick={cancelPayment}
            className="w-full h-11 rounded-full border border-[#DADCE0] bg-white text-[#202124] text-[14px] font-medium hover:bg-[#F5F7FB] cursor-pointer"
          >
            Cancel Payment
          </button>
        </div>
      </div>
    );
  }

  const remaining = session.coolingOffRemaining;
  const canContinue = remaining <= 0;
  const isHigh = assessment.riskTier === "HIGH";
  const scorePct = Math.round(assessment.riskScore * 100);

  return (
    <div className="flex-1 flex flex-col bg-white min-h-0">
      {/* Scrollable Warning Body */}
      <div className="flex-1 overflow-y-auto phone-scroll px-5 pt-4 pb-4 space-y-4">
        <div className="flex items-center justify-between">
          <span className="text-[12px] font-medium text-[#5F6368]">
            VajraSense Pre-PIN Protection
          </span>
          <span
            className={`px-2.5 py-0.5 rounded-full text-[11px] font-medium ${
              isHigh
                ? "bg-[#FCE8E6] text-[#D93025]"
                : "bg-[#FEF7E0] text-[#B06000]"
            }`}
          >
            {assessment.riskTier} RISK • {scorePct}%
          </span>
        </div>

        {/* Warning Hero */}
        <div className="p-4 rounded-2xl bg-[#FCE8E6]/60 border border-[#D93025]/25">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-full bg-[#D93025] text-white flex items-center justify-center shrink-0">
              <ShieldAlert className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-[17px] font-medium text-[#202124] leading-snug">
                Hold on — suspicious mule activity detected
              </h2>
              <p className="text-[12px] text-[#5F6368] mt-1">
                Transfer of <strong>₹{formatInr(session.amount)}</strong> to{" "}
                <strong>{recipient.displayName}</strong> ({recipient.bankingName})
              </p>
            </div>
          </div>
        </div>

        {/* Reassurance Banner */}
        <div className="px-3.5 py-2.5 rounded-xl bg-[#E6F4EA] border border-[#188038]/20 flex items-center gap-2.5 text-[12px] text-[#188038] font-medium">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>Your money has not been transferred. UPI PIN was not opened.</span>
        </div>

        {/* Human-readable Reasons */}
        <div className="space-y-2">
          <div className="text-[13px] font-medium text-[#202124]">
            Why this transfer was paused
          </div>
          <ul className="space-y-2">
            {assessment.humanReasons.map((reason, i) => (
              <li
                key={i}
                className="p-3 rounded-xl bg-[#F5F7FB] border border-[#DADCE0]/80 text-[12px] text-[#202124] leading-relaxed"
              >
                {reason}
              </li>
            ))}
          </ul>
        </div>

        {/* 10-second Cooling-Off Countdown Pill */}
        <div className="p-3.5 rounded-2xl bg-[#F5F7FB] border border-[#DADCE0] flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <Clock
              className={`w-5 h-5 ${
                canContinue ? "text-[#188038]" : "text-[#D93025]"
              }`}
            />
            <div>
              <div className="text-[13px] font-medium text-[#202124]">
                {canContinue
                  ? "Cooling-off pause completed"
                  : "10-second cooling-off pause"}
              </div>
              <div className="text-[11px] text-[#5F6368]">
                {canContinue
                  ? "Review recipient carefully before proceeding."
                  : "Take a moment to verify if someone pressured you to pay."}
              </div>
            </div>
          </div>
          <span
            className={`w-10 h-10 rounded-full flex items-center justify-center text-[14px] font-bold shrink-0 ${
              canContinue
                ? "bg-[#E6F4EA] text-[#188038]"
                : "bg-[#FCE8E6] text-[#D93025]"
            }`}
          >
            {remaining}s
          </span>
        </div>

        {/* Expandable Technical Explanation */}
        <div className="border border-[#DADCE0] rounded-xl overflow-hidden">
          <button
            type="button"
            onClick={() => setShowTech((v) => !v)}
            className="w-full px-3.5 py-2.5 bg-white flex items-center justify-between text-[12px] font-medium text-[#0B57D0] cursor-pointer"
          >
            <span>Technical Risk Explanation ({assessment.source.toUpperCase()})</span>
            {showTech ? (
              <ChevronUp className="w-4 h-4" />
            ) : (
              <ChevronDown className="w-4 h-4" />
            )}
          </button>
          {showTech && (
            <div className="px-3.5 pb-3 pt-1 bg-[#F5F7FB] border-t border-[#DADCE0] text-[11px] text-[#202124] space-y-1.5">
              <div className="flex justify-between">
                <span className="text-[#5F6368]">Risk Score / Latency:</span>
                <span className="font-mono">
                  {assessment.riskScore.toFixed(2)} • {assessment.latencyMs.toFixed(1)} ms
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-[#5F6368]">15m Pass-Through Ratio:</span>
                <span className="font-mono">
                  {Math.round(assessment.graphContext.passthrough_ratio_15m * 100)}%
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-[#5F6368]">Taint Score / Hops:</span>
                <span className="font-mono">
                  {assessment.graphContext.taint_score.toFixed(2)} •{" "}
                  {assessment.graphContext.hops_to_flagged ?? "N/A"} hops
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-[#5F6368]">Destination PPRT:</span>
                <span className="font-mono">
                  {truncateHex(assessment.dstPprt, 10, 6)}
                </span>
              </div>
              <div className="pt-1 flex flex-wrap gap-1">
                {assessment.reasonCodes.map((code) => (
                  <span
                    key={code}
                    className="px-2 py-0.5 rounded bg-white border border-[#DADCE0] font-mono text-[10px] text-[#5F6368]"
                  >
                    {code}
                  </span>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Bottom Action Buttons */}
      <div className="px-5 py-3 border-t border-[#DADCE0]/60 bg-white space-y-2 shrink-0 pb-[calc(0.75rem+env(safe-area-inset-bottom))]">
        <button
          type="button"
          onClick={cancelPayment}
          className="w-full h-11 rounded-full bg-[#0B57D0] text-white text-[14px] font-medium hover:bg-[#0948B3] cursor-pointer"
        >
          Cancel payment (Recommended)
        </button>
        <button
          type="button"
          disabled={!canContinue}
          onClick={proceedAfterCoolingOff}
          className="w-full h-10 rounded-full border border-[#DADCE0] bg-white text-[13px] font-medium text-[#202124] disabled:text-[#5F6368]/60 disabled:bg-[#F5F7FB] cursor-pointer disabled:cursor-not-allowed"
        >
          {canContinue
            ? "Continue to Demo UPI PIN anyway"
            : `Continue available in ${remaining}s`}
        </button>
      </div>
    </div>
  );
}
