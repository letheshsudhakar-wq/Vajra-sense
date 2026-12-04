"use client";

import { useState } from "react";
import {
  ArrowLeft,
  Search,
  MoreVertical,
  Smartphone,
  Lightbulb,
  Tv,
  Car,
  CreditCard,
  Flame,
  Wifi,
} from "lucide-react";
import { usePayment } from "@/hooks/usePayment";
import type { DemoRecipient } from "@/types/transaction";

const BILL_CATEGORIES = [
  { id: "mobile", label: "Mobile recharge", icon: Smartphone, vpa: "recharge.sim@okicici" },
  { id: "electricity", label: "Electricity", icon: Lightbulb, vpa: "bescom.sim@okhdfcbank" },
  { id: "dth", label: "DTH / Cable TV", icon: Tv, vpa: "dth.sim@okaxis" },
  { id: "fastag", label: "FASTag recharge", icon: Car, vpa: "fastag.sim@okicici" },
  { id: "credit", label: "Credit cards", icon: CreditCard, vpa: "cardbill.sim@okhdfcbank" },
  { id: "gas", label: "Gas cylinder booking", icon: Flame, vpa: "gas.sim@okaxis" },
  { id: "broadband", label: "Broadband / Landline", icon: Wifi, vpa: "fiber.sim@okicici" },
  { id: "postpaid", label: "Postpaid mobile", icon: Smartphone, vpa: "postpaid.sim@okaxis" },
];

export function BillsScreen() {
  const { navigateTo, selectRecipient } = usePayment();
  const [query, setQuery] = useState("");
  const [mobileNum, setMobileNum] = useState("");

  const filtered = BILL_CATEGORIES.filter((c) =>
    c.label.toLowerCase().includes(query.trim().toLowerCase())
  );

  const openSimulatedBillPay = (title: string, vpa: string) => {
    const biller: DemoRecipient = {
      id: `biller-${title.toLowerCase().replace(/\W+/g, "-")}`,
      displayName: title,
      bankingName: `${title} (Demo Biller)`,
      vpa,
      phone: "Simulated Biller",
      avatarColor: "#0B57D0",
      initials: title.slice(0, 2).toUpperCase(),
      category: "merchant",
      _mockRiskProfile: "SAFE",
    };
    selectRecipient(biller, "AMOUNT");
  };

  return (
    <div className="flex-1 overflow-y-auto phone-scroll bg-white px-4 py-3">
      {/* Top search bar matching Bills and recharges.png */}
      <div className="flex items-center gap-2 mb-4">
        <div className="flex-1 h-11 rounded-full border border-[#202124]/60 px-3 flex items-center gap-2">
          <button
            type="button"
            onClick={() => navigateTo("HOME", "home")}
            className="p-1 text-[#202124] cursor-pointer"
            aria-label="Back"
          >
            <ArrowLeft className="w-5 h-5" />
          </button>
          <Search className="w-4 h-4 text-[#5F6368]" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search bills & recharges (Demo)"
            className="flex-1 text-[13px] text-[#202124] placeholder:text-[#5F6368] bg-transparent focus:outline-none"
          />
        </div>
        <MoreVertical className="w-5 h-5 text-[#5F6368]" />
      </div>

      {/* Banner */}
      <div className="p-4 rounded-2xl bg-gradient-to-r from-[#D7EEFC] to-[#E8F5E9] mb-5">
        <div className="text-[14px] font-medium text-[#202124]">
          Recharge smarter (Simulation)
        </div>
        <div className="text-[12px] text-[#5F6368] mt-0.5">
          Secondary simulation screen • No real bill-payment providers connected
        </div>
      </div>

      {/* Quick Demo Mobile Recharge */}
      <div className="mb-5">
        <div className="text-[14px] font-medium text-[#202124] mb-2">
          Enter demo mobile number
        </div>
        <div className="flex items-center gap-2">
          <div className="flex-1 h-11 rounded-lg border border-[#5F6368]/60 px-3 flex items-center gap-2">
            <span className="text-[13px] font-medium text-[#5F6368]">+91</span>
            <input
              type="tel"
              value={mobileNum}
              onChange={(e) => setMobileNum(e.target.value.replace(/\D/g, "").slice(0, 10))}
              placeholder="98450 00000"
              className="flex-1 text-[14px] text-[#202124] bg-transparent focus:outline-none"
            />
          </div>
          <button
            type="button"
            disabled={mobileNum.length < 10}
            onClick={() => openSimulatedBillPay(`Recharge ${mobileNum}`, `${mobileNum}@recharge.sim`)}
            className="h-11 px-4 rounded-full bg-[#0B57D0] text-white text-[13px] font-medium disabled:bg-[#DADCE0] disabled:text-[#5F6368] cursor-pointer disabled:cursor-not-allowed"
          >
            Go
          </button>
        </div>
      </div>

      {/* Payment Categories Grid matching Bills and recharges.png */}
      <h2 className="text-[17px] font-normal text-[#202124] mb-3">
        Payment categories
      </h2>
      <div className="grid grid-cols-3 gap-2.5 pb-6">
        {filtered.map((cat) => (
          <button
            key={cat.id}
            type="button"
            onClick={() => openSimulatedBillPay(cat.label, cat.vpa)}
            className="p-3 rounded-2xl bg-[#F5F7FB] hover:bg-[#D3E3FD]/50 flex flex-col items-center justify-center text-center gap-2 min-h-[92px] cursor-pointer transition-colors"
          >
            <cat.icon className="w-5 h-5 text-[#0B57D0]" />
            <span className="text-[11px] leading-tight text-[#202124]">
              {cat.label}
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}
