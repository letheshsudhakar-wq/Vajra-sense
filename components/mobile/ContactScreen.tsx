"use client";

import { useState } from "react";
import { ArrowLeft, Phone, MoreVertical, CheckCircle2, ChevronRight, Send } from "lucide-react";
import { usePayment } from "@/hooks/usePayment";
import { Avatar } from "@/components/shared/Avatar";
import { formatInr } from "@/lib/utils";

export function ContactScreen() {
  const {
    session,
    transactions,
    navigateTo,
    openTransactionDetail,
  } = usePayment();
  const [draftNote, setDraftNote] = useState("");
  const recipient = session.selectedRecipient;

  if (!recipient) {
    return null;
  }

  const contactTx = transactions.filter((t) => t.recipientId === recipient.id);

  return (
    <div className="flex-1 flex flex-col bg-white min-h-0">
      {/* Header matching Chat.png */}
      <div className="px-3 py-2.5 bg-[#F5F7FB] border-b border-[#DADCE0]/60 flex items-center justify-between shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <button
            type="button"
            onClick={() => navigateTo("HOME", "home")}
            className="p-1 text-[#202124] cursor-pointer"
            aria-label="Back"
          >
            <ArrowLeft className="w-5 h-5" />
          </button>
          <Avatar initials={recipient.initials} color={recipient.avatarColor} size="sm" />
          <div className="min-w-0">
            <div className="text-[15px] font-medium text-[#202124] truncate">
              {recipient.displayName}
            </div>
            <div className="text-[11px] text-[#5F6368] truncate">
              {recipient.phone}
            </div>
          </div>
        </div>
        <div className="flex items-center gap-3 text-[#5F6368] shrink-0">
          <Phone className="w-4 h-4" />
          <MoreVertical className="w-4 h-4" />
        </div>
      </div>

      {/* Conversation Payment History */}
      <div className="flex-1 overflow-y-auto phone-scroll px-4 py-4 space-y-4">
        {contactTx.length === 0 ? (
          <div className="text-center py-12">
            <Avatar
              initials={recipient.initials}
              color={recipient.avatarColor}
              size="lg"
              className="mx-auto mb-3"
            />
            <div className="text-[15px] font-medium text-[#202124]">
              {recipient.bankingName}
            </div>
            <div className="text-[12px] text-[#5F6368] mt-0.5">{recipient.vpa}</div>
            <p className="text-[12px] text-[#5F6368] mt-4 max-w-[230px] mx-auto">
              Tap Pay below to initiate a simulated pre-PIN protected UPI transfer.
            </p>
          </div>
        ) : (
          contactTx.map((tx) => {
            const isSent = tx.direction === "SENT" || tx.direction === "SELF";
            return (
              <div key={tx.id} className="space-y-3">
                <div className="flex items-center gap-3 text-[11px] text-[#5F6368]">
                  <span className="flex-1 h-px bg-[#DADCE0]" />
                  <span>
                    {tx.dateLabel}, {tx.timeLabel}
                  </span>
                  <span className="flex-1 h-px bg-[#DADCE0]" />
                </div>

                <div className={`flex ${isSent ? "justify-end" : "justify-start"}`}>
                  <button
                    type="button"
                    onClick={() => openTransactionDetail(tx)}
                    className="w-[220px] p-3.5 rounded-2xl bg-white border border-[#DADCE0] shadow-xs text-left cursor-pointer hover:border-[#0B57D0] transition-colors"
                  >
                    <div className="text-[12px] font-medium text-[#202124] mb-1">
                      {isSent ? `Payment to ${recipient.displayName}` : "Payment to you"}
                    </div>
                    <div className="text-[24px] font-normal text-[#202124] mb-2">
                      ₹{formatInr(tx.amount)}
                    </div>
                    <div className="flex items-center justify-between text-[11px] text-[#5F6368]">
                      <span className="inline-flex items-center gap-1.5">
                        <CheckCircle2 className="w-3.5 h-3.5 text-[#188038]" />
                        <span>Paid • {tx.dateLabel.slice(0, 6)}</span>
                      </span>
                      <ChevronRight className="w-3.5 h-3.5" />
                    </div>
                  </button>
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Bottom Pay + Message input bar matching Chat.png */}
      <div className="px-3 py-2.5 border-t border-[#DADCE0]/60 bg-white flex items-center gap-2 shrink-0 pb-[calc(0.625rem+env(safe-area-inset-bottom))]">
        <button
          type="button"
          onClick={() => navigateTo("AMOUNT")}
          className="px-6 h-10 rounded-full bg-[#0B57D0] text-white text-[14px] font-medium hover:bg-[#0948B3] transition-colors cursor-pointer shrink-0"
        >
          Pay
        </button>
        <div className="flex-1 h-10 rounded-full bg-[#F5F7FB] border border-[#DADCE0]/70 px-3.5 flex items-center gap-2">
          <input
            type="text"
            value={draftNote}
            onChange={(e) => setDraftNote(e.target.value)}
            placeholder="Message... (simulated)"
            className="flex-1 text-[13px] text-[#202124] placeholder:text-[#5F6368] bg-transparent focus:outline-none"
          />
          <button
            type="button"
            onClick={() => setDraftNote("")}
            className="text-[#5F6368] hover:text-[#0B57D0] cursor-pointer"
            aria-label="Clear simulated message"
          >
            <Send className="w-4 h-4" />
          </button>
        </div>
      </div>
    </div>
  );
}
