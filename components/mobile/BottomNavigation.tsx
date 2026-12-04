"use client";

import { Home, IndianRupee } from "lucide-react";
import { DEMO_USER } from "@/lib/mock-data";
import { usePayment } from "@/hooks/usePayment";
import { Avatar } from "@/components/shared/Avatar";

export function BottomNavigation() {
  const { session, navigateTo } = usePayment();
  const active = session.activeTab;

  return (
    <nav
      aria-label="Primary app navigation"
      className="h-16 bg-[#F5F7FB] border-t border-[#DADCE0]/60 px-6 flex items-center justify-around shrink-0 pb-[env(safe-area-inset-bottom)]"
    >
      <button
        type="button"
        onClick={() => navigateTo("HOME", "home")}
        className="flex flex-col items-center justify-center gap-1 min-w-[64px] cursor-pointer"
      >
        <div
          className={`w-14 h-7 rounded-full flex items-center justify-center transition-colors ${
            active === "home" ? "bg-[#C2E7FF] text-[#001D35]" : "text-[#5F6368]"
          }`}
        >
          <Home className="w-4 h-4" strokeWidth={active === "home" ? 2.4 : 2} />
        </div>
        <span
          className={`text-[11px] leading-none ${
            active === "home" ? "font-medium text-[#202124]" : "text-[#5F6368]"
          }`}
        >
          Home
        </span>
      </button>

      <button
        type="button"
        onClick={() => navigateTo("MONEY", "money")}
        className="flex flex-col items-center justify-center gap-1 min-w-[64px] cursor-pointer"
      >
        <div
          className={`w-14 h-7 rounded-full flex items-center justify-center transition-colors ${
            active === "money" ? "bg-[#0B57D0] text-white" : "text-[#5F6368]"
          }`}
        >
          <span
            className={`w-5 h-5 rounded-full border flex items-center justify-center ${
              active === "money" ? "border-white text-white" : "border-[#5F6368]"
            }`}
          >
            <IndianRupee className="w-3 h-3" strokeWidth={2.4} />
          </span>
        </div>
        <span
          className={`text-[11px] leading-none ${
            active === "money" ? "font-medium text-[#202124]" : "text-[#5F6368]"
          }`}
        >
          Money
        </span>
      </button>

      <button
        type="button"
        onClick={() => navigateTo("YOU", "you")}
        className="flex flex-col items-center justify-center gap-1 min-w-[64px] cursor-pointer"
      >
        <div
          className={`w-14 h-7 rounded-full flex items-center justify-center transition-colors ${
            active === "you" ? "bg-[#C2E7FF]" : ""
          }`}
        >
          <Avatar initials={DEMO_USER.initials} color="#0B57D0" size="xs" />
        </div>
        <span
          className={`text-[11px] leading-none ${
            active === "you" ? "font-medium text-[#202124]" : "text-[#5F6368]"
          }`}
        >
          You
        </span>
      </button>
    </nav>
  );
}
