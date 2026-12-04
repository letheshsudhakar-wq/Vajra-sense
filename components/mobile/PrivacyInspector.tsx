"use client";

import { useState } from "react";
import { Lock, ChevronUp, ChevronDown, ShieldCheck } from "lucide-react";
import { usePayment } from "@/hooks/usePayment";
import { truncateHex } from "@/lib/utils";
import { DEMO_USER } from "@/lib/mock-data";

export function PrivacyInspector() {
  const { session, inspectRecipientPrivacy } = usePayment();
  const [expanded, setExpanded] = useState(false);

  const trace = session.cryptoTrace;
  const currentVpa =
    trace?.rawVpa || session.selectedRecipient?.vpa || DEMO_USER.vpa;

  return (
    <div className="border-t border-[#DADCE0] bg-[#F5F7FB] px-3 py-1.5 shrink-0 z-20">
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        className="w-full flex items-center justify-between text-[11px] text-[#202124] cursor-pointer py-0.5"
        aria-expanded={expanded}
      >
        <span className="inline-flex items-center gap-1.5 font-medium">
          <Lock className="w-3 h-3 text-[#188038]" />
          <span>Cryptographic Privacy Inspector</span>
          <span className="px-1.5 py-0.5 rounded bg-[#D3E3FD] text-[#0B57D0] text-[9px] font-medium">
            {trace ? (trace.mode === "live-rfc9497" ? "RFC 9497" : "Mock OPRF") : "Ready"}
          </span>
        </span>
        {expanded ? (
          <ChevronDown className="w-3.5 h-3.5 text-[#5F6368]" />
        ) : (
          <ChevronUp className="w-3.5 h-3.5 text-[#5F6368]" />
        )}
      </button>

      {expanded && (
        <div className="mt-1.5 mb-1 p-2.5 rounded-xl bg-white border border-[#DADCE0] text-[11px] space-y-1.5">
          <div className="flex items-center justify-between">
            <span className="text-[#5F6368]">Raw VPA (stays on device):</span>
            <span className="font-mono text-[#188038] font-medium truncate max-w-[170px]">
              {currentVpa}
            </span>
          </div>
          <div className="flex items-center justify-between">
            <span className="text-[#5F6368]">Blinded Point B (sent):</span>
            <span className="font-mono text-[#0B57D0]">
              {trace?.blindedElement ? truncateHex(trace.blindedElement, 10, 8) : "Not blinded yet"}
            </span>
          </div>
          <div className="flex items-center justify-between">
            <span className="text-[#5F6368]">Evaluated Point E:</span>
            <span className="font-mono text-[#5F6368]">
              {trace?.evaluatedElement ? truncateHex(trace.evaluatedElement, 10, 8) : "Pending server"}
            </span>
          </div>
          <div className="flex items-center justify-between">
            <span className="text-[#5F6368]">Derived PPRT:</span>
            <span className="font-mono text-[#202124]">
              {trace?.derivedPprt ? truncateHex(trace.derivedPprt, 10, 8) : "Pending evaluation"}
            </span>
          </div>
          <div className="flex items-center justify-between">
            <span className="text-[#5F6368]">Status / OPRF Latency:</span>
            <span className="text-[#202124] font-medium">
              {trace?.status ?? "IDLE"}
              {trace?.oprfLatencyMs !== null && trace?.oprfLatencyMs !== undefined
                ? ` • ${trace.oprfLatencyMs.toFixed(1)} ms`
                : ""}
            </span>
          </div>
          <div className="pt-1 border-t border-[#DADCE0]/60 flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1 text-[10px] text-[#5F6368]">
              <ShieldCheck className="w-3 h-3 text-[#188038]" />
              {trace?.mode === "live-rfc9497"
                ? "Live RFC 9497 mode"
                : "Mock cryptographic preview"}
            </span>
            <button
              type="button"
              onClick={() => inspectRecipientPrivacy(currentVpa)}
              className="text-[10px] font-medium text-[#0B57D0] hover:underline cursor-pointer"
            >
              Test OPRF Blind
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
