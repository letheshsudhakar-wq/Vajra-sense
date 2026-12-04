"use client";

import { useState } from "react";
import { Check, Share2, QrCode, ShieldCheck, X, MoreVertical, Home } from "lucide-react";
import { usePayment } from "@/hooks/usePayment";
import { UpiPoweredMark } from "@/components/shared/VajraLogo";
import { formatInr } from "@/lib/utils";

export function SuccessScreen() {
  const { session, navigateTo, resetFlowToHome } = usePayment();
  const [sharedCopied, setSharedCopied] = useState(false);

  const tx = session.lastTransaction;
  const recipient = session.selectedRecipient;
  if (!tx || !recipient) return null;

  const handleShare = () => {
    setSharedCopied(true);
    setTimeout(() => setSharedCopied(false), 1800);
  };

  return (
    <div className="flex-1 flex flex-col justify-between bg-white px-5 py-3 min-h-0">
      <div className="flex items-center justify-between shrink-0">
        <button
          type="button"
          onClick={resetFlowToHome}
          className="p-1 -ml-1 text-[#202124] cursor-pointer"
          aria-label="Return home"
        >
          <X className="w-5 h-5" />
        </button>
        <span className="px-2.5 py-0.5 rounded-full bg-[#F5F7FB] border border-[#DADCE0] text-[10px] font-medium text-[#5F6368]">
          Simulated Receipt
        </span>
        <MoreVertical className="w-5 h-5 text-[#5F6368]" />
      </div>

      <div className="flex flex-col items-center text-center my-auto py-4">
        <div className="w-24 h-24 rounded-full bg-[#0B57D0] text-white flex items-center justify-center mb-6 shadow-sm">
          <Check className="w-12 h-12" strokeWidth={2.8} />
        </div>

        <div className="text-[40px] leading-none font-normal text-[#202124] mb-5">
          ₹ {formatInr(tx.amount, true)}
        </div>

        <div className="text-[13px] text-[#5F6368]">Paid to</div>
        <div className="text-[22px] font-normal text-[#202124] mt-0.5">
          {recipient.displayName}
        </div>

        <div className="inline-flex items-center gap-1.5 mt-1 text-[13px] text-[#202124]">
          <ShieldCheck className="w-4 h-4 text-[#188038]" />
          <span>Banking name: {recipient.bankingName}</span>
        </div>

        <div className="text-[12px] text-[#5F6368] mt-3">
          {tx.dateLabel}, {tx.timeLabel}
        </div>
        <div className="text-[11px] font-mono text-[#5F6368] mt-1">
          Sim Ref: {tx.txRef}
        </div>
      </div>

      <div className="pb-4 space-y-3 shrink-0">
        <div className="flex items-center justify-center gap-3">
          <button
            type="button"
            onClick={handleShare}
            className="h-10 px-5 rounded-full border border-[#DADCE0] bg-white text-[13px] font-medium text-[#0B57D0] inline-flex items-center gap-2 hover:bg-[#F5F7FB] cursor-pointer"
          >
            <Share2 className="w-4 h-4" />
            <span>{sharedCopied ? "Receipt copied" : "Share"}</span>
          </button>

          <button
            type="button"
            onClick={() => navigateTo("SCANNER")}
            className="h-10 px-5 rounded-full bg-[#0B57D0] text-white text-[13px] font-medium inline-flex items-center gap-2 hover:bg-[#0948B3] cursor-pointer"
          >
            <QrCode className="w-4 h-4" />
            <span>Open scanner</span>
          </button>
        </div>

        <button
          type="button"
          onClick={resetFlowToHome}
          className="w-full h-10 rounded-full bg-[#F5F7FB] text-[#202124] text-[13px] font-medium inline-flex items-center justify-center gap-2 hover:bg-[#D3E3FD]/50 cursor-pointer"
        >
          <Home className="w-4 h-4 text-[#0B57D0]" />
          <span>Done • Return to Home</span>
        </button>

        <div className="flex justify-center pt-1">
          <UpiPoweredMark />
        </div>
      </div>
    </div>
  );
}
