"use client";

import { useState } from "react";
import { ChevronRight, MoreVertical, Gauge, Landmark, CreditCard } from "lucide-react";
import { DEMO_BANKS } from "@/lib/mock-data";
import { usePayment } from "@/hooks/usePayment";
import { BankBadge } from "@/components/shared/BankBadge";
import { Avatar } from "@/components/shared/Avatar";
import { formatInr } from "@/lib/utils";

export function MoneyScreen() {
  const { transactions, navigateTo, openTransactionDetail } = usePayment();
  const [revealedBankIds, setRevealedBankIds] = useState<Record<string, boolean>>({});

  const toggleBalance = (bankId: string) => {
    setRevealedBankIds((prev) => ({ ...prev, [bankId]: !prev[bankId] }));
  };

  return (
    <div className="flex-1 overflow-y-auto phone-scroll bg-white">
      {/* Illustrated Scenic Header matching Money.png */}
      <div className="relative h-32 bg-gradient-to-b from-[#2E5E7E] via-[#3A75A0] to-[#34659C] px-5 pt-4 pb-4 flex flex-col justify-between text-white overflow-hidden">
        <div className="flex justify-end">
          <MoreVertical className="w-5 h-5 text-white/90" />
        </div>
        <div className="relative z-10">
          <h1 className="text-[24px] font-normal">Money</h1>
          <span className="text-[11px] text-white/80">
            Fictional demo balances &amp; activity
          </span>
        </div>
      </div>

      <div className="px-4 py-4 space-y-6">
        {/* Linked Demo Bank Accounts */}
        <div className="space-y-4">
          {DEMO_BANKS.map((bank) => {
            const revealed = Boolean(revealedBankIds[bank.id]);
            return (
              <div key={bank.id} className="flex items-center justify-between">
                <div className="flex items-center gap-3">
                  <BankBadge brandCode={bank.brandCode} />
                  <div>
                    <div className="text-[14px] font-medium text-[#202124]">
                      {bank.bankName} ••••{bank.maskedLast4}
                    </div>
                    <div className="text-[12px] text-[#5F6368]">
                      {bank.accountType}
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => toggleBalance(bank.id)}
                  className="text-[13px] font-medium text-[#0B57D0] cursor-pointer"
                >
                  {revealed ? `₹${formatInr(bank.balance)}` : "Check balance"}
                </button>
              </div>
            );
          })}

          <div className="flex items-center justify-between pt-1">
            <div className="flex items-center gap-3">
              <div className="w-11 h-8 rounded-md bg-[#F5F7FB] border border-[#DADCE0] flex items-center justify-center">
                <Gauge className="w-5 h-5 text-[#188038]" />
              </div>
              <div>
                <div className="text-[14px] font-medium text-[#202124]">
                  Simulated Credit Score
                </div>
                <div className="text-[12px] text-[#5F6368]">Demo indicator only</div>
              </div>
            </div>
            <div className="text-right">
              <div className="text-[16px] font-medium text-[#202124]">791</div>
              <div className="text-[11px] text-[#188038]">Fictional</div>
            </div>
          </div>
        </div>

        {/* Credits for you */}
        <section>
          <h2 className="text-[18px] font-normal text-[#202124] mb-3">
            Credits for you (Simulation)
          </h2>
          <div className="grid grid-cols-2 gap-3">
            <div className="p-3.5 rounded-2xl bg-[#F5F7FB]">
              <Landmark className="w-5 h-5 text-[#0B57D0] mb-2" />
              <div className="text-[14px] font-medium text-[#202124]">
                Personal loan
              </div>
              <div className="text-[11px] text-[#5F6368] mt-1">
                Fictional simulation offer
              </div>
              <span className="inline-block text-[12px] font-medium text-[#0B57D0] mt-2">
                Preview
              </span>
            </div>
            <div className="p-3.5 rounded-2xl bg-[#F5F7FB]">
              <div className="flex items-center justify-between mb-2">
                <CreditCard className="w-5 h-5 text-[#0B57D0]" />
                <span className="px-2 py-0.5 rounded-full bg-[#E6F4EA] text-[#188038] text-[9px] font-medium">
                  Demo
                </span>
              </div>
              <div className="text-[14px] font-medium text-[#202124]">
                Credit card
              </div>
              <div className="text-[11px] text-[#5F6368] mt-1">
                Fictional rewards preview
              </div>
              <span className="inline-block text-[12px] font-medium text-[#0B57D0] mt-2">
                Preview
              </span>
            </div>
          </div>
        </section>

        {/* Transaction history */}
        <section>
          <div className="flex items-center justify-between mb-3">
            <h2 className="text-[18px] font-normal text-[#202124]">
              Transaction history
            </h2>
            <button
              type="button"
              onClick={() => navigateTo("HISTORY")}
              className="inline-flex items-center gap-0.5 text-[13px] font-medium text-[#0B57D0] cursor-pointer"
            >
              See all <ChevronRight className="w-4 h-4" />
            </button>
          </div>
          <div className="space-y-3">
            {transactions.slice(0, 5).map((tx) => (
              <button
                key={tx.id}
                type="button"
                onClick={() => openTransactionDetail(tx)}
                className="w-full flex items-center justify-between text-left py-1 hover:bg-[#F5F7FB] rounded-xl px-1 cursor-pointer"
              >
                <div className="flex items-center gap-3">
                  <Avatar
                    initials={tx.recipientName.slice(0, 2).toUpperCase()}
                    color={tx.direction === "RECEIVED" ? "#188038" : "#0B57D0"}
                    size="sm"
                  />
                  <div>
                    <div className="text-[14px] font-medium text-[#202124]">
                      {tx.recipientName}
                    </div>
                    <div className="text-[12px] text-[#5F6368]">{tx.dateLabel}</div>
                  </div>
                </div>
                <span
                  className={`text-[14px] font-medium ${
                    tx.direction === "RECEIVED" ? "text-[#188038]" : "text-[#202124]"
                  }`}
                >
                  {tx.direction === "RECEIVED" ? `+ ₹${formatInr(tx.amount)}` : `₹${formatInr(tx.amount)}`}
                </span>
              </button>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
}
