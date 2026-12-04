"use client";

import { Lock, MoreVertical, ShieldCheck, X } from "lucide-react";
import { usePayment } from "@/hooks/usePayment";
import { Avatar } from "@/components/shared/Avatar";
import { formatInr } from "@/lib/utils";

export function ProcessingScreen() {
  const { session } = usePayment();
  const recipient = session.selectedRecipient;
  if (!recipient) return null;

  return (
    <div className="flex-1 flex flex-col bg-white relative min-h-0">
      <div className="px-4 py-3 flex items-center justify-between shrink-0 opacity-40">
        <X className="w-5 h-5 text-[#202124]" />
        <MoreVertical className="w-5 h-5 text-[#5F6368]" />
      </div>

      <div className="flex-1 flex flex-col items-center justify-center px-6 -mt-10">
        <Avatar
          initials={recipient.initials}
          color={recipient.avatarColor}
          size="lg"
          className="mb-3"
        />
        <div className="text-[16px] text-[#202124]">
          Paying {recipient.displayName}
        </div>
        <div className="inline-flex items-center gap-1.5 mt-1 text-[13px] text-[#202124]">
          <ShieldCheck className="w-4 h-4 text-[#188038]" />
          <span>Banking name: {recipient.bankingName}</span>
        </div>
        <div className="text-[12px] text-[#5F6368] mt-1">{recipient.phone}</div>

        <div className="mt-6 text-[44px] font-normal text-[#202124]">
          ₹ {formatInr(session.amount)}
        </div>

        {session.note && (
          <div className="mt-3 px-4 py-1.5 rounded-lg bg-[#F5F7FB] text-[12px] text-[#5F6368]">
            {session.note}
          </div>
        )}
      </div>

      {/* Transferring bottom sheet matching Transferring.png */}
      <div className="bg-white border-t border-[#DADCE0] rounded-t-3xl px-6 py-6 shadow-lg flex items-center gap-4 shrink-0">
        <div className="w-10 h-10 rounded-full bg-[#D3E3FD] text-[#0B57D0] flex items-center justify-center animate-pulse">
          <Lock className="w-5 h-5" />
        </div>
        <div>
          <div className="text-[16px] font-normal text-[#202124]">
            Transferring ₹ {formatInr(session.amount)}
          </div>
          <div className="text-[11px] text-[#5F6368]">
            Simulated transfer • Zero-PII edge logged
          </div>
        </div>
      </div>
    </div>
  );
}
