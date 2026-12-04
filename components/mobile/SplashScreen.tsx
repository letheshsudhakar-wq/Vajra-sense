"use client";

import { VajraLogo } from "@/components/shared/VajraLogo";
import { usePayment } from "@/hooks/usePayment";

export function SplashScreen() {
  const { navigateTo } = usePayment();

  return (
    <div
      onClick={() => navigateTo("HOME", "home")}
      className="flex-1 bg-white flex flex-col items-center justify-between py-12 px-6 cursor-pointer select-none"
    >
      <div />
      <div className="flex flex-col items-center gap-3">
        <VajraLogo size={84} />
        <span className="text-xs font-medium text-[#5F6368] tracking-wide">
          Zero-PII UPI Protection
        </span>
      </div>
      <div className="flex flex-col items-center gap-1">
        <span className="text-[22px] font-medium tracking-tight text-[#5F6368]">
          VajraSense
        </span>
        <span className="text-[10px] text-[#5F6368]/80">
          Payment Simulation
        </span>
      </div>
    </div>
  );
}
