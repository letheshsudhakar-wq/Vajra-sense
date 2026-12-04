"use client";

import { useState } from "react";
import {
  Search,
  QrCode,
  UserCheck,
  Landmark,
  Smartphone,
  ChevronRight,
  ChevronDown,
  Tv,
  Lightbulb,
  CreditCard,
  Gift,
  Award,
  Users,
  Gauge,
  History,
  Building2,
  Wifi,
  Zap,
  ArrowRight,
  ShieldCheck,
} from "lucide-react";
import {
  DEMO_BUSINESSES,
  DEMO_CONTACTS,
  DEMO_USER,
} from "@/lib/mock-data";
import { DEMO_PERSONAS, getPersonaDisplayLabel } from "@/lib/personas";
import { usePayment } from "@/hooks/usePayment";
import { Avatar } from "@/components/shared/Avatar";

export function HomeScreen() {
  const { navigateTo, selectRecipient } = usePayment();
  const [blindMode, setBlindMode] = useState(true);
  const recentPeople = DEMO_CONTACTS.filter((c) => c.category === "person").slice(0, 6);

  return (
    <div className="flex-1 overflow-y-auto phone-scroll bg-white">
      {/* Pastel Illustrated Top Header matching Homepage.png */}
      <div className="relative bg-gradient-to-b from-[#D7EEFC] via-[#E3F4FD] to-[#E9F6E8] px-4 pt-2 pb-5 overflow-hidden">
        {/* Search pill + Profile Avatar */}
        <div className="flex items-center gap-3 mb-4 relative z-10">
          <button
            type="button"
            onClick={() => navigateTo("SEARCH")}
            className="flex-1 h-11 bg-white rounded-full px-4 flex items-center gap-3 shadow-sm border border-[#DADCE0]/60 text-left cursor-pointer"
          >
            <Search className="w-4 h-4 text-[#202124] shrink-0" />
            <span className="text-[14px] text-[#5F6368] truncate">
              Pay friends and merchants
            </span>
          </button>
          <button
            type="button"
            onClick={() => navigateTo("YOU", "you")}
            className="shrink-0 cursor-pointer"
            aria-label="Open profile"
          >
            <Avatar initials={DEMO_USER.initials} color="#0B57D0" size="sm" />
          </button>
        </div>

        {/* Illustrated banner content */}
        <div className="flex items-center justify-between relative z-10">
          <div className="max-w-[58%]">
            <h2 className="text-[18px] leading-[24px] font-normal text-[#202124] mb-3">
              Safe, simple,
              <br />
              protected payments
            </h2>
            <button
              type="button"
              onClick={() => navigateTo("PAY_ANYONE")}
              className="inline-flex items-center gap-2 text-[13px] font-medium text-[#0B57D0] cursor-pointer"
            >
              <span>Pay now</span>
              <span className="w-6 h-6 rounded-full bg-[#0B57D0] text-white flex items-center justify-center">
                <ArrowRight className="w-3.5 h-3.5" />
              </span>
            </button>
          </div>

          {/* Clean pastel geometric illustration */}
          <div className="w-32 h-24 relative flex items-end justify-end shrink-0">
            <svg viewBox="0 0 140 100" className="w-full h-full" aria-hidden="true">
              <path d="M0 95 Q45 72 95 82 T140 76 L140 100 L0 100 Z" fill="#A5C97B" />
              <rect x="74" y="14" width="52" height="78" rx="8" fill="#5F6368" />
              <rect x="78" y="20" width="44" height="62" rx="4" fill="#FFFFFF" />
              <rect x="85" y="29" width="30" height="22" rx="4" fill="#34A853" />
              <circle cx="52" cy="48" r="14" fill="#F9AB00" />
              <text x="48" y="53" fontSize="14" fontWeight="700" fill="#7A4F01">₹</text>
              <rect x="26" y="22" width="24" height="18" rx="4" fill="#F29900" opacity="0.85" />
            </svg>
          </div>
        </div>
      </div>

      {/* 4 Primary Action Tiles */}
      <div className="px-4 pt-4 pb-2">
        <div className="grid grid-cols-4 gap-2 text-center">
          <button
            type="button"
            onClick={() => navigateTo("SCANNER")}
            className="flex flex-col items-center gap-1.5 cursor-pointer group"
          >
            <div className="w-12 h-12 rounded-2xl bg-[#D3E3FD] text-[#0B57D0] flex items-center justify-center group-hover:bg-[#C2E7FF] transition-colors">
              <QrCode className="w-5 h-5" />
            </div>
            <span className="text-[11px] leading-[14px] text-[#202124]">
              Scan any QR code
            </span>
          </button>

          <button
            type="button"
            onClick={() => navigateTo("PAY_ANYONE")}
            className="flex flex-col items-center gap-1.5 cursor-pointer group"
          >
            <div className="w-12 h-12 rounded-2xl bg-[#D3E3FD] text-[#0B57D0] flex items-center justify-center group-hover:bg-[#C2E7FF] transition-colors">
              <UserCheck className="w-5 h-5" />
            </div>
            <span className="text-[11px] leading-[14px] text-[#202124]">
              Pay anyone
            </span>
          </button>

          <button
            type="button"
            onClick={() => navigateTo("BANK_TRANSFER")}
            className="flex flex-col items-center gap-1.5 cursor-pointer group"
          >
            <div className="w-12 h-12 rounded-2xl bg-[#D3E3FD] text-[#0B57D0] flex items-center justify-center group-hover:bg-[#C2E7FF] transition-colors">
              <Landmark className="w-5 h-5" />
            </div>
            <span className="text-[11px] leading-[14px] text-[#202124]">
              Bank transfer
            </span>
          </button>

          <button
            type="button"
            onClick={() => navigateTo("BILLS")}
            className="flex flex-col items-center gap-1.5 cursor-pointer group"
          >
            <div className="w-12 h-12 rounded-2xl bg-[#D3E3FD] text-[#0B57D0] flex items-center justify-center group-hover:bg-[#C2E7FF] transition-colors">
              <Smartphone className="w-5 h-5" />
            </div>
            <span className="text-[11px] leading-[14px] text-[#202124]">
              Mobile recharge
            </span>
          </button>
        </div>

        {/* Horizontal utility pills */}
        <div className="flex items-center gap-2 overflow-x-auto no-scrollbar py-3">
          <button
            type="button"
            onClick={() => navigateTo("MONEY", "money")}
            className="shrink-0 flex items-center gap-2 px-3 py-1.5 rounded-full border border-[#DADCE0] bg-white text-left cursor-pointer"
          >
            <span className="w-6 h-6 rounded-full bg-[#0B57D0] text-white flex items-center justify-center">
              <Wifi className="w-3.5 h-3.5 rotate-90" />
            </span>
            <div className="leading-tight">
              <div className="text-[11px] font-medium text-[#202124]">Tap &amp; Pay</div>
              <div className="text-[10px] text-[#5F6368]">View cards</div>
            </div>
          </button>

          <button
            type="button"
            onClick={() => navigateTo("MONEY", "money")}
            className="shrink-0 flex items-center gap-2 px-3 py-1.5 rounded-full border border-[#DADCE0] bg-white text-left cursor-pointer"
          >
            <span className="w-6 h-6 rounded-full bg-[#E8F0FE] text-[#0B57D0] flex items-center justify-center">
              <Zap className="w-3.5 h-3.5" />
            </span>
            <div className="leading-tight">
              <div className="text-[11px] font-medium text-[#202124]">UPI Lite</div>
              <div className="text-[10px] text-[#5F6368]">₹200</div>
            </div>
          </button>

          <button
            type="button"
            onClick={() => navigateTo("REWARDS")}
            className="shrink-0 flex items-center gap-2 px-3 py-1.5 rounded-full border border-[#DADCE0] bg-white text-left cursor-pointer"
          >
            <span className="w-6 h-6 rounded-full bg-[#FEF7E0] text-[#E37400] flex items-center justify-center">
              <Award className="w-3.5 h-3.5" />
            </span>
            <div className="leading-tight">
              <div className="text-[11px] font-medium text-[#202124]">Rewards</div>
              <div className="text-[10px] text-[#5F6368]">₹400</div>
            </div>
          </button>
        </div>

        {/* Subtle Demo Recipients Section (Blind Judge Mode hides risk-related labels) */}
        <div className="mt-1 mb-4 p-3 rounded-2xl bg-[#F5F7FB] border border-[#DADCE0]/70">
          <div className="flex items-center justify-between mb-2">
            <span className="text-[11px] font-medium text-[#5F6368]">
              Quick Demo Recipients
            </span>
            <button
              type="button"
              onClick={() => setBlindMode((v) => !v)}
              className="inline-flex items-center gap-1 text-[10px] text-[#0B57D0] cursor-pointer"
            >
              <ShieldCheck className="w-3 h-3" />
              {blindMode ? "Blind Judge Mode" : "Labeled Demo"}
            </button>
          </div>
          <div className="grid grid-cols-3 gap-1.5">
            {DEMO_PERSONAS.map((persona) => (
              <button
                key={persona.id}
                type="button"
                onClick={() => selectRecipient(persona.recipient, "AMOUNT")}
                className="px-2 py-2 rounded-xl bg-white border border-[#DADCE0] hover:border-[#0B57D0] text-left transition-colors cursor-pointer"
              >
                <div className="text-[11px] font-medium text-[#202124] leading-tight truncate">
                  {getPersonaDisplayLabel(persona, blindMode)}
                </div>
                <div className="text-[10px] text-[#5F6368] truncate mt-0.5">
                  {persona.recipient.vpa}
                </div>
              </button>
            ))}
          </div>
        </div>

        {/* People Section */}
        <section className="mb-6">
          <h3 className="text-[18px] font-normal text-[#202124] mb-3">People</h3>
          <div className="grid grid-cols-4 gap-y-4 gap-x-2 text-center">
            <button
              type="button"
              onClick={() => navigateTo("BANK_TRANSFER")}
              className="flex flex-col items-center gap-1.5 cursor-pointer"
            >
              <div className="w-12 h-12 rounded-full bg-[#D3E3FD] text-[#0B57D0] flex items-center justify-center">
                <Users className="w-5 h-5" />
              </div>
              <span className="text-[11px] text-[#202124] leading-tight">
                Self transfer
              </span>
            </button>

            {recentPeople.map((person) => (
              <button
                key={person.id}
                type="button"
                onClick={() => selectRecipient(person, "CONTACT")}
                className="flex flex-col items-center gap-1.5 cursor-pointer"
              >
                <Avatar initials={person.initials} color={person.avatarColor} size="md" className="w-12 h-12" />
                <span className="text-[11px] text-[#202124] leading-tight truncate max-w-[74px]">
                  {person.displayName}
                </span>
              </button>
            ))}

            <button
              type="button"
              onClick={() => navigateTo("SEARCH")}
              className="flex flex-col items-center gap-1.5 cursor-pointer"
            >
              <div className="w-12 h-12 rounded-full border border-[#DADCE0] bg-white text-[#0B57D0] flex items-center justify-center">
                <ChevronDown className="w-5 h-5" />
              </div>
              <span className="text-[11px] text-[#202124] leading-tight">More</span>
            </button>
          </div>
        </section>

        {/* Bills & Recharges Section */}
        <section className="mb-6">
          <div className="flex items-center justify-between mb-3">
            <h3 className="text-[18px] font-normal text-[#202124]">
              Bills &amp; recharges
            </h3>
            <button
              type="button"
              onClick={() => navigateTo("BILLS")}
              className="inline-flex items-center gap-0.5 text-[13px] font-medium text-[#0B57D0] cursor-pointer"
            >
              Manage <ChevronRight className="w-4 h-4" />
            </button>
          </div>

          <div className="grid grid-cols-4 gap-2 text-center mb-4">
            {[
              { name: "Stream+", bg: "#202124", label: "S+" },
              { name: "TeleTel", bg: "#D93025", label: "TT" },
              { name: "CineBox", bg: "#FFFFFF", border: true, text: "#D93025", label: "CINE" },
              { name: "CloudPay", bg: "#FFFFFF", border: true, text: "#202124", label: "CP" },
            ].map((b) => (
              <button
                key={b.name}
                type="button"
                onClick={() => navigateTo("BILLS")}
                className="flex flex-col items-center gap-1.5 cursor-pointer"
              >
                <div
                  className={`w-12 h-12 rounded-full flex items-center justify-center text-xs font-bold ${
                    b.border ? "border border-[#DADCE0]" : "text-white"
                  }`}
                  style={{ backgroundColor: b.bg, color: b.text || "#FFFFFF" }}
                >
                  {b.label}
                </div>
                <span className="text-[11px] text-[#202124] truncate max-w-[74px]">
                  {b.name}
                </span>
              </button>
            ))}
          </div>

          <div className="grid grid-cols-4 gap-2 text-center">
            {[
              { label: "Mobile recharge", icon: Smartphone },
              { label: "DTH/Cable TV", icon: Tv },
              { label: "Electricity", icon: Lightbulb },
              { label: "Credit cards", icon: CreditCard },
            ].map((item) => (
              <button
                key={item.label}
                type="button"
                onClick={() => navigateTo("BILLS")}
                className="flex flex-col items-center gap-1.5 cursor-pointer"
              >
                <div className="w-12 h-12 rounded-full bg-[#D3E3FD]/70 text-[#0B57D0] flex items-center justify-center">
                  <item.icon className="w-5 h-5" />
                </div>
                <span className="text-[11px] text-[#202124] leading-tight">
                  {item.label}
                </span>
              </button>
            ))}
          </div>
        </section>

        {/* Businesses Section */}
        <section className="mb-6">
          <div className="flex items-center justify-between mb-3">
            <h3 className="text-[18px] font-normal text-[#202124]">Businesses</h3>
            <button
              type="button"
              onClick={() => navigateTo("SEARCH")}
              className="inline-flex items-center gap-0.5 text-[13px] font-medium text-[#0B57D0] cursor-pointer"
            >
              Explore <ChevronRight className="w-4 h-4" />
            </button>
          </div>
          <div className="grid grid-cols-4 gap-2 text-center">
            {DEMO_BUSINESSES.map((biz) => (
              <button
                key={biz.id}
                type="button"
                onClick={() => selectRecipient(biz, "CONTACT")}
                className="flex flex-col items-center gap-1.5 cursor-pointer"
              >
                <Avatar initials={biz.initials} color={biz.avatarColor} size="md" className="w-12 h-12" />
                <span className="text-[11px] text-[#202124] truncate max-w-[74px]">
                  {biz.displayName}
                </span>
              </button>
            ))}
            <button
              type="button"
              onClick={() => navigateTo("SEARCH")}
              className="flex flex-col items-center gap-1.5 cursor-pointer"
            >
              <div className="w-12 h-12 rounded-full border border-[#DADCE0] bg-white text-[#0B57D0] flex items-center justify-center">
                <ChevronDown className="w-5 h-5" />
              </div>
              <span className="text-[11px] text-[#202124]">More</span>
            </button>
          </div>
        </section>

        {/* Gift cards & more */}
        <section className="mb-6">
          <h3 className="text-[18px] font-normal text-[#202124] mb-3">
            Gift cards &amp; more
          </h3>
          <div className="grid grid-cols-2 gap-3">
            <button
              type="button"
              onClick={() => navigateTo("REWARDS")}
              className="p-3.5 rounded-2xl bg-[#F5F7FB] text-left cursor-pointer"
            >
              <Tv className="w-5 h-5 text-[#0B57D0] mb-2" />
              <div className="text-[13px] font-medium text-[#202124]">
                Subscriptions
              </div>
              <div className="text-[11px] text-[#5F6368] leading-snug mt-0.5">
                Demo plans from OTT platforms
              </div>
            </button>
            <button
              type="button"
              onClick={() => navigateTo("REWARDS")}
              className="p-3.5 rounded-2xl bg-[#F5F7FB] text-left cursor-pointer"
            >
              <Gift className="w-5 h-5 text-[#0B57D0] mb-2" />
              <div className="text-[13px] font-medium text-[#202124]">
                Gift cards
              </div>
              <div className="text-[11px] text-[#5F6368] leading-snug mt-0.5">
                Simulated digital voucher gallery
              </div>
            </button>
          </div>
        </section>

        {/* Offers & rewards */}
        <section className="mb-6">
          <h3 className="text-[18px] font-normal text-[#202124] mb-3">
            Offers &amp; rewards
          </h3>
          <div className="grid grid-cols-4 gap-2 text-center mb-4">
            <button
              type="button"
              onClick={() => navigateTo("REWARDS")}
              className="flex flex-col items-center gap-1.5 cursor-pointer"
            >
              <div className="relative w-12 h-12 rounded-full bg-[#FEF7E0] text-[#E37400] flex items-center justify-center">
                <Award className="w-5 h-5" />
                <span className="absolute top-0.5 right-0.5 w-2.5 h-2.5 rounded-full bg-[#0B57D0] border-2 border-white" />
              </div>
              <span className="text-[11px] text-[#202124]">Rewards</span>
            </button>

            <button
              type="button"
              onClick={() => navigateTo("REWARDS")}
              className="flex flex-col items-center gap-1.5 cursor-pointer"
            >
              <div className="w-12 h-12 rounded-full bg-[#FCE8E6] text-[#D93025] flex items-center justify-center">
                <Gift className="w-5 h-5" />
              </div>
              <span className="text-[11px] text-[#202124]">Offers</span>
            </button>

            <button
              type="button"
              onClick={() => navigateTo("REWARDS")}
              className="flex flex-col items-center gap-1.5 cursor-pointer"
            >
              <div className="w-12 h-12 rounded-full bg-[#E8F0FE] text-[#0B57D0] flex items-center justify-center">
                <Users className="w-5 h-5" />
              </div>
              <span className="text-[11px] text-[#202124]">Referrals</span>
            </button>
          </div>
        </section>

        {/* Manage your money */}
        <section className="mb-6">
          <h3 className="text-[18px] font-normal text-[#202124] mb-3">
            Manage your money
          </h3>
          <div className="grid grid-cols-2 gap-3 mb-4">
            <div className="p-3.5 rounded-2xl bg-[#F5F7FB]">
              <Landmark className="w-5 h-5 text-[#0B57D0] mb-2" />
              <div className="text-[13px] font-medium text-[#202124]">
                Personal loan
              </div>
              <div className="text-[11px] text-[#5F6368] mt-0.5">
                Fictional credit demo
              </div>
              <button
                type="button"
                onClick={() => navigateTo("MONEY", "money")}
                className="text-[12px] font-medium text-[#0B57D0] mt-2 cursor-pointer"
              >
                Explore
              </button>
            </div>
            <div className="p-3.5 rounded-2xl bg-[#F5F7FB]">
              <div className="flex items-center justify-between mb-2">
                <CreditCard className="w-5 h-5 text-[#0B57D0]" />
                <span className="px-1.5 py-0.5 rounded-full bg-[#E6F4EA] text-[#188038] text-[9px] font-medium">
                  Simulation
                </span>
              </div>
              <div className="text-[13px] font-medium text-[#202124]">
                Credit card
              </div>
              <div className="text-[11px] text-[#5F6368] mt-0.5">
                Demo rewards overview
              </div>
              <button
                type="button"
                onClick={() => navigateTo("MONEY", "money")}
                className="text-[12px] font-medium text-[#0B57D0] mt-2 cursor-pointer"
              >
                View
              </button>
            </div>
          </div>

          <div className="space-y-1">
            <button
              type="button"
              onClick={() => navigateTo("MONEY", "money")}
              className="w-full py-3 flex items-center justify-between text-left cursor-pointer hover:bg-[#F5F7FB] rounded-xl px-1"
            >
              <span className="inline-flex items-center gap-3 text-[14px] text-[#202124]">
                <Gauge className="w-5 h-5 text-[#0B57D0]" />
                Check simulated credit score
              </span>
              <ChevronRight className="w-4 h-4 text-[#5F6368]" />
            </button>

            <button
              type="button"
              onClick={() => navigateTo("HISTORY")}
              className="w-full py-3 flex items-center justify-between text-left cursor-pointer hover:bg-[#F5F7FB] rounded-xl px-1"
            >
              <span className="inline-flex items-center gap-3 text-[14px] text-[#202124]">
                <History className="w-5 h-5 text-[#0B57D0]" />
                See transaction history
              </span>
              <ChevronRight className="w-4 h-4 text-[#5F6368]" />
            </button>

            <button
              type="button"
              onClick={() => navigateTo("MONEY", "money")}
              className="w-full py-3 flex items-center justify-between text-left cursor-pointer hover:bg-[#F5F7FB] rounded-xl px-1"
            >
              <span className="inline-flex items-center gap-3 text-[14px] text-[#202124]">
                <Building2 className="w-5 h-5 text-[#0B57D0]" />
                Check bank balance
              </span>
              <ChevronRight className="w-4 h-4 text-[#5F6368]" />
            </button>
          </div>
        </section>
      </div>
    </div>
  );
}
