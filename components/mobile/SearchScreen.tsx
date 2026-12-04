"use client";

import { useMemo, useState } from "react";
import {
  ArrowLeft,
  MoreVertical,
  Smartphone,
  Tv,
  Lightbulb,
  CreditCard,
  Users,
  UserPlus,
  Send,
} from "lucide-react";
import { ALL_DEMO_RECIPIENTS, DEMO_CONTACTS } from "@/lib/mock-data";
import { usePayment } from "@/hooks/usePayment";
import { Avatar } from "@/components/shared/Avatar";
import type { DemoRecipient } from "@/types/transaction";

export function SearchScreen({ mode }: { mode: "SEARCH" | "PAY_ANYONE" }) {
  const { navigateTo, selectRecipient } = usePayment();
  const [query, setQuery] = useState("");
  const [numericMode, setNumericMode] = useState(false);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return ALL_DEMO_RECIPIENTS;
    return ALL_DEMO_RECIPIENTS.filter(
      (r) =>
        r.displayName.toLowerCase().includes(q) ||
        r.bankingName.toLowerCase().includes(q) ||
        r.vpa.toLowerCase().includes(q) ||
        r.phone.replace(/\s+/g, "").includes(q.replace(/\s+/g, ""))
    );
  }, [query]);

  const recent = filtered.filter((r) => r.isRecent);
  const allPeople = filtered.filter((r) => r.category !== "merchant");

  const canPayCustomVpa =
    query.trim().includes("@") || /^\+?\d{10,12}$/.test(query.trim().replace(/\s+/g, ""));

  const handlePayCustomInput = () => {
    const clean = query.trim();
    const isPhone = !clean.includes("@");
    const customVpa = isPhone ? `${clean.replace(/\D/g, "")}@okupi` : clean;
    const customRecipient: DemoRecipient = {
      id: `custom-${Date.now()}`,
      displayName: clean,
      bankingName: `${clean.split("@")[0]} (Demo VPA)`,
      vpa: customVpa,
      phone: isPhone ? clean : "+91 90000 00000",
      avatarColor: "#0B57D0",
      initials: clean.slice(0, 2).toUpperCase(),
      category: "person",
    };
    selectRecipient(customRecipient, "AMOUNT");
  };

  return (
    <div className="flex-1 overflow-y-auto phone-scroll bg-white px-4 pt-2 pb-6">
      {mode === "SEARCH" ? (
        <div className="flex items-center gap-2 mb-5">
          <div className="flex-1 h-11 rounded-full border border-[#202124]/60 px-3 flex items-center gap-2">
            <button
              type="button"
              onClick={() => navigateTo("HOME", "home")}
              className="p-1 text-[#202124] cursor-pointer"
              aria-label="Back"
            >
              <ArrowLeft className="w-5 h-5" />
            </button>
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Pay anyone on UPI"
              className="flex-1 text-[14px] text-[#202124] placeholder:text-[#5F6368] focus:outline-none bg-transparent"
              autoFocus
            />
          </div>
          <button
            type="button"
            onClick={() => navigateTo("HOME", "home")}
            className="p-1.5 text-[#5F6368]"
            aria-label="Menu"
          >
            <MoreVertical className="w-5 h-5" />
          </button>
        </div>
      ) : (
        <div className="mb-5">
          <div className="flex items-center justify-between mb-3">
            <button
              type="button"
              onClick={() => navigateTo("HOME", "home")}
              className="p-1 -ml-1 text-[#202124] cursor-pointer"
              aria-label="Back"
            >
              <ArrowLeft className="w-5 h-5" />
            </button>
            <MoreVertical className="w-5 h-5 text-[#5F6368]" />
          </div>
          <h1 className="text-[22px] font-normal text-[#202124]">Pay anyone</h1>
          <p className="text-[12px] text-[#5F6368] mb-4">
            Pay any simulated UPI ID or demo phone number
          </p>

          <div className="flex items-center gap-2">
            <div className="flex-1 h-12 rounded-lg border border-[#202124]/70 px-3 flex items-center justify-between focus-within:border-[#0B57D0]">
              <input
                type={numericMode ? "tel" : "text"}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Enter UPI ID or number"
                className="flex-1 text-[14px] text-[#202124] placeholder:text-[#5F6368] focus:outline-none bg-transparent"
                autoFocus
              />
              <button
                type="button"
                onClick={() => setNumericMode((v) => !v)}
                className="pl-3 border-l border-[#DADCE0] text-[13px] font-medium text-[#0B57D0] cursor-pointer"
              >
                {numericMode ? "ABC" : "123"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Custom VPA instant pay banner */}
      {canPayCustomVpa && (
        <button
          type="button"
          onClick={handlePayCustomInput}
          className="w-full mb-4 p-3 rounded-xl bg-[#D3E3FD]/60 border border-[#0B57D0]/30 flex items-center justify-between text-left cursor-pointer"
        >
          <div>
            <div className="text-[13px] font-medium text-[#0B57D0]">
              Pay &ldquo;{query.trim()}&rdquo;
            </div>
            <div className="text-[11px] text-[#5F6368]">
              Runs client-side OPRF blinding before PIN entry
            </div>
          </div>
          <Send className="w-4 h-4 text-[#0B57D0]" />
        </button>
      )}

      {mode === "SEARCH" && !query && (
        <section className="mb-5">
          <h2 className="text-[16px] font-normal text-[#202124] mb-3">
            Suggested categories
          </h2>
          <div className="grid grid-cols-5 gap-1.5 text-center">
            {[
              { label: "Mobile recharge", icon: Smartphone },
              { label: "DTH / Cable TV", icon: Tv },
              { label: "Electricity", icon: Lightbulb },
              { label: "Postpaid mobile", icon: Smartphone },
              { label: "Credit cards", icon: CreditCard },
            ].map((item) => (
              <button
                key={item.label}
                type="button"
                onClick={() => navigateTo("BILLS")}
                className="flex flex-col items-center gap-1 cursor-pointer"
              >
                <div className="w-10 h-10 rounded-full bg-[#D3E3FD] text-[#0B57D0] flex items-center justify-center">
                  <item.icon className="w-4 h-4" />
                </div>
                <span className="text-[10px] leading-tight text-[#202124]">
                  {item.label}
                </span>
              </button>
            ))}
          </div>
        </section>
      )}

      {/* Recent */}
      {recent.length > 0 && (
        <section className="mb-5">
          <h2 className="text-[16px] font-normal text-[#202124] mb-3">Recent</h2>
          <div className="space-y-3">
            {recent.map((person) => (
              <button
                key={person.id}
                type="button"
                onClick={() =>
                  selectRecipient(person, mode === "PAY_ANYONE" ? "AMOUNT" : "CONTACT")
                }
                className="w-full flex items-center gap-3 text-left py-1 hover:bg-[#F5F7FB] rounded-xl px-1 cursor-pointer"
              >
                <Avatar initials={person.initials} color={person.avatarColor} size="md" />
                <div className="min-w-0">
                  <div className="text-[14px] font-medium text-[#202124] truncate">
                    {person.displayName}
                  </div>
                  <div className="text-[12px] text-[#5F6368] truncate">
                    {person.vpa}
                  </div>
                </div>
              </button>
            ))}
          </div>
        </section>
      )}

      {/* All people on UPI */}
      <section>
        <h2 className="text-[16px] font-normal text-[#202124] mb-3">
          All people on UPI
        </h2>
        <div className="space-y-3">
          <button
            type="button"
            onClick={() => navigateTo("BANK_TRANSFER")}
            className="w-full flex items-center gap-3 text-left py-1 hover:bg-[#F5F7FB] rounded-xl px-1 cursor-pointer"
          >
            <div className="w-11 h-11 rounded-full bg-[#D3E3FD] text-[#0B57D0] flex items-center justify-center shrink-0">
              <Users className="w-5 h-5" />
            </div>
            <div>
              <div className="text-[14px] font-medium text-[#202124]">
                Self transfer
              </div>
              <div className="text-[12px] text-[#5F6368]">
                Transfer money between your demo accounts
              </div>
            </div>
          </button>

          <button
            type="button"
            onClick={() => selectRecipient(DEMO_CONTACTS[2], "AMOUNT")}
            className="w-full flex items-center gap-3 text-left py-1 hover:bg-[#F5F7FB] rounded-xl px-1 cursor-pointer"
          >
            <div className="w-11 h-11 rounded-full bg-[#D3E3FD] text-[#0B57D0] flex items-center justify-center shrink-0">
              <UserPlus className="w-5 h-5" />
            </div>
            <div>
              <div className="text-[14px] font-medium text-[#202124]">
                Split expense
              </div>
              <div className="text-[12px] text-[#5F6368]">
                Share simulated expenses with a group
              </div>
            </div>
          </button>

          {allPeople.map((person) => (
            <button
              key={`all-${person.id}`}
              type="button"
              onClick={() =>
                selectRecipient(person, mode === "PAY_ANYONE" ? "AMOUNT" : "CONTACT")
              }
              className="w-full flex items-center gap-3 text-left py-1 hover:bg-[#F5F7FB] rounded-xl px-1 cursor-pointer"
            >
              <Avatar initials={person.initials} color={person.avatarColor} size="md" />
              <div className="min-w-0">
                <div className="text-[14px] font-medium text-[#202124] truncate">
                  {person.displayName}
                </div>
                <div className="text-[12px] text-[#5F6368] truncate">
                  {person.phone} • {person.vpa}
                </div>
              </div>
            </button>
          ))}
        </div>
      </section>
    </div>
  );
}
