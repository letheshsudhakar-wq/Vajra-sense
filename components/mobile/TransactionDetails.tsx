"use client";

import { useState } from "react";
import {
  ArrowLeft,
  Download,
  MoreVertical,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  HelpCircle,
} from "lucide-react";
import { usePayment } from "@/hooks/usePayment";
import { Avatar } from "@/components/shared/Avatar";
import { BankBadge } from "@/components/shared/BankBadge";
import { UpiPoweredMark } from "@/components/shared/VajraLogo";
import { formatInr } from "@/lib/utils";

export function TransactionDetails() {
  const { selectedTxDetail, navigateTo } = usePayment();
  const [timelineExpanded, setTimelineExpanded] = useState(true);
  const [issueMsg, setIssueMsg] = useState(false);

  const tx = selectedTxDetail;
  if (!tx) return null;

  return (
    <div className="flex-1 flex flex-col justify-between bg-white min-h-0">
      <div className="px-4 py-3 flex items-center justify-between shrink-0">
        <button
          type="button"
          onClick={() => navigateTo("HISTORY")}
          className="p-1 -ml-1 text-[#202124] cursor-pointer"
          aria-label="Back"
        >
          <ArrowLeft className="w-5 h-5" />
        </button>
        <div className="flex items-center gap-3 text-[#5F6368]">
          <Download className="w-5 h-5" />
          <MoreVertical className="w-5 h-5" />
        </div>
      </div>

      <div className="flex-1 overflow-y-auto phone-scroll px-4 pb-6">
        {/* Top summary matching Payment.png & Payment expanded.png */}
        <div className="flex flex-col items-center text-center mb-5">
          <Avatar
            initials={tx.recipientName.slice(0, 2).toUpperCase()}
            color={tx.direction === "RECEIVED" ? "#188038" : "#0B57D0"}
            size="lg"
            className="mb-2"
          />
          <div className="text-[14px] text-[#202124]">
            {tx.direction === "RECEIVED" ? `From ${tx.recipientName}` : `To ${tx.recipientName}`}
          </div>
          <div className="text-[40px] leading-tight font-normal text-[#202124] mt-1">
            ₹{formatInr(tx.amount)}
          </div>
          <div className="inline-flex items-center gap-1.5 text-[13px] text-[#202124] mt-1 pb-2 border-b border-[#DADCE0] px-6">
            <CheckCircle2 className="w-4 h-4 text-[#188038]" />
            <span>{tx.status}</span>
          </div>
          <div className="text-[12px] text-[#202124] mt-2">
            {tx.dateLabel}, {tx.timeLabel}
          </div>
        </div>

        {/* Details Card with expandable timeline */}
        <div className="rounded-2xl border border-[#DADCE0] overflow-hidden">
          <button
            type="button"
            onClick={() => setTimelineExpanded((v) => !v)}
            className="w-full px-4 py-3.5 flex items-center justify-between bg-white border-b border-[#DADCE0] cursor-pointer"
          >
            <div className="flex items-center gap-3">
              <BankBadge brandCode="ICICI" size="sm" />
              <span className="text-[14px] text-[#202124]">{tx.fromBankLabel}</span>
            </div>
            {timelineExpanded ? (
              <ChevronUp className="w-4 h-4 text-[#5F6368]" />
            ) : (
              <ChevronDown className="w-4 h-4 text-[#5F6368]" />
            )}
          </button>

          {timelineExpanded && (
            <div className="px-4 py-3 border-b border-[#DADCE0] bg-white space-y-3">
              <div className="flex items-center gap-3">
                <span className="w-3 h-3 rounded-full bg-[#0B57D0] shrink-0" />
                <span className="text-[13px] text-[#202124]">
                  Pre-PIN OPRF &amp; payment started
                </span>
              </div>
              <div className="flex items-center gap-3">
                <CheckCircle2 className="w-3.5 h-3.5 text-[#188038] shrink-0" />
                <span className="text-[13px] text-[#188038]">
                  Simulated payment completed
                </span>
              </div>
            </div>
          )}

          <div className="p-4 space-y-3 text-[13px] bg-white">
            <div>
              <div className="text-[#202124] font-medium">Simulation transaction ref</div>
              <div className="text-[#5F6368] font-mono text-[12px]">{tx.txRef}</div>
            </div>
            <div>
              <div className="text-[#202124] font-medium">To: {tx.recipientBankLabel}</div>
              <div className="text-[#5F6368] text-[12px]">VajraSense Sim • {tx.recipientVpa}</div>
            </div>
            <div>
              <div className="text-[#202124] font-medium">From: {tx.fromBankLabel}</div>
              <div className="text-[#5F6368] text-[12px]">Simulated Savings Account</div>
            </div>
            <div>
              <div className="text-[#202124] font-medium">VajraSense Reference ID</div>
              <div className="text-[#5F6368] font-mono text-[12px]">{tx.googleTxId}</div>
            </div>
          </div>
        </div>

        <p className="text-[11px] text-[#5F6368] text-center mt-4 px-4">
          Simulated receipt only — no real bank settlement occurred.
        </p>

        <div className="flex justify-center mt-3">
          <UpiPoweredMark />
        </div>
      </div>

      {/* Having issues? button */}
      <div className="px-4 py-3 border-t border-[#DADCE0] bg-white shrink-0">
        {issueMsg ? (
          <div className="text-[12px] text-[#0B57D0] text-center py-1">
            Simulation help logged locally. No real dispute is filed.
          </div>
        ) : (
          <button
            type="button"
            onClick={() => setIssueMsg(true)}
            className="px-4 h-9 rounded-lg border border-[#DADCE0] text-[13px] font-medium text-[#202124] inline-flex items-center gap-2 hover:bg-[#F5F7FB] cursor-pointer"
          >
            <HelpCircle className="w-4 h-4 text-[#0B57D0]" />
            <span>Having issues?</span>
          </button>
        )}
      </div>
    </div>
  );
}
