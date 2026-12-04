"use client";

import { Wifi, Battery, Signal } from "lucide-react";

export function StatusBar({ dark = false }: { dark?: boolean }) {
  return (
    <div
      className={`h-8 px-5 flex items-center justify-between text-[12px] font-medium select-none shrink-0 ${
        dark ? "text-white bg-transparent" : "text-[#202124] bg-transparent"
      }`}
    >
      <span className="tracking-tight font-semibold">9:41</span>
      <div className="flex items-center gap-1.5">
        <Signal className="w-3.5 h-3.5" strokeWidth={2.2} />
        <Wifi className="w-3.5 h-3.5" strokeWidth={2.2} />
        <Battery className="w-4 h-4" strokeWidth={2.2} />
      </div>
    </div>
  );
}
