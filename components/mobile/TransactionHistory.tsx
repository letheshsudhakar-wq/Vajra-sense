"use client";

import { useState } from "react";
import { ArrowLeft, Search } from "lucide-react";
import { usePayment } from "@/hooks/usePayment";
import { Avatar } from "@/components/shared/Avatar";
import { formatInr } from "@/lib/utils";

export function TransactionHistory() {
  const { transactions, navigateTo, openTransactionDetail } = usePayment();
  const [query, setQuery] = useState("");

  const filtered = transactions.filter(
    (t) =>
      t.recipientName.toLowerCase().includes(query.trim().toLowerCase()) ||
      t.txRef.toLowerCase().includes(query.trim().toLowerCase())
  );

  return (
    <div className="flex-1 flex flex-col bg-white min-h-0">
      <div className="px-4 py-3 border-b border-[#DADCE0]/60 flex items-center gap-3 shrink-0">
        <button
          type="button"
          onClick={() => navigateTo("HOME", "home")}
          className="p-1 -ml-1 text-[#202124] cursor-pointer"
          aria-label="Back"
        >
          <ArrowLeft className="w-5 h-5" />
        </button>
        <h1 className="text-[18px] font-normal text-[#202124]">
          Transaction history
        </h1>
      </div>

      <div className="px-4 py-3 shrink-0">
        <div className="h-10 rounded-full bg-[#F5F7FB] border border-[#DADCE0] px-3.5 flex items-center gap-2">
          <Search className="w-4 h-4 text-[#5F6368]" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search simulated transactions"
            className="flex-1 text-[13px] text-[#202124] bg-transparent focus:outline-none"
          />
        </div>
      </div>

      <div className="flex-1 overflow-y-auto phone-scroll px-4 pb-6 space-y-3">
        {filtered.map((tx) => (
          <button
            key={tx.id}
            type="button"
            onClick={() => openTransactionDetail(tx)}
            className="w-full flex items-center justify-between py-2 px-1 rounded-xl hover:bg-[#F5F7FB] text-left cursor-pointer"
          >
            <div className="flex items-center gap-3 min-w-0">
              <Avatar
                initials={tx.recipientName.slice(0, 2).toUpperCase()}
                color={tx.direction === "RECEIVED" ? "#188038" : "#0B57D0"}
                size="md"
              />
              <div className="min-w-0">
                <div className="text-[14px] font-medium text-[#202124] truncate">
                  {tx.recipientName}
                </div>
                <div className="text-[12px] text-[#5F6368]">
                  {tx.dateLabel} • {tx.status}
                </div>
              </div>
            </div>
            <div className="text-right shrink-0 ml-2">
              <div
                className={`text-[14px] font-medium ${
                  tx.direction === "RECEIVED" ? "text-[#188038]" : "text-[#202124]"
                }`}
              >
                {tx.direction === "RECEIVED"
                  ? `+ ₹${formatInr(tx.amount)}`
                  : `₹${formatInr(tx.amount)}`}
              </div>
              <div className="text-[10px] text-[#5F6368]">Simulated</div>
            </div>
          </button>
        ))}
      </div>
    </div>
  );
}
