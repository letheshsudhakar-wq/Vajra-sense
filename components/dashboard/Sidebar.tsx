"use client";

import Link from "next/link";
import {
  LayoutDashboard,
  Activity,
  Share2,
  Building2,
  Terminal,
  BrainCircuit,
  SlidersHorizontal,
  Smartphone,
} from "lucide-react";

export type DashboardSection =
  | "overview"
  | "transactions"
  | "network"
  | "crossbank"
  | "privacy"
  | "explainability"
  | "controls";

const NAV_ITEMS: Array<{
  id: DashboardSection;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: "overview", label: "Overview", icon: LayoutDashboard },
  { id: "transactions", label: "Live Transactions", icon: Activity },
  { id: "network", label: "Mule Network", icon: Share2 },
  { id: "crossbank", label: "Cross-Bank Intel", icon: Building2 },
  { id: "privacy", label: "Privacy Audit", icon: Terminal },
  { id: "explainability", label: "AI Explainability", icon: BrainCircuit },
  { id: "controls", label: "Demo Controls", icon: SlidersHorizontal },
];

export function Sidebar({
  active,
  onSelect,
}: {
  active: DashboardSection;
  onSelect: (section: DashboardSection) => void;
}) {
  return (
    <aside className="w-full lg:w-64 bg-[#111113] border-b lg:border-b-0 lg:border-r border-[#27272A] flex flex-col justify-between shrink-0">
      <div>
        <div className="p-5 border-b border-[#27272A] flex items-center justify-between lg:justify-start">
          <Link
            href="/"
            className="block rounded-lg px-2 py-1 -mx-2 -my-1 cursor-pointer hover:bg-[#18181B] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FAFAFA]/40"
          >
            <div className="text-sm font-semibold text-[#FAFAFA] tracking-tight">
              VajraSense
            </div>
            <div className="text-[11px] text-[#71717A]">
              Command Centre
            </div>
          </Link>

          <Link
            href="/app"
            className="lg:hidden inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#FAFAFA] text-[#09090B] text-xs font-medium hover:bg-[#E4E4E7] transition-colors"
          >
            <Smartphone className="w-3.5 h-3.5" />
            /app
          </Link>
        </div>

        <nav className="p-3 flex lg:flex-col gap-1 overflow-x-auto no-scrollbar">
          {NAV_ITEMS.map((item) => {
            const isActive = active === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelect(item.id)}
                className={`shrink-0 flex items-center gap-2.5 px-3 py-2 rounded-lg text-xs font-medium transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#A1A1AA] ${
                  isActive
                    ? "bg-[#27272A] text-[#FAFAFA]"
                    : "text-[#A1A1AA] hover:bg-[#18181B] hover:text-[#FAFAFA]"
                }`}
              >
                <item.icon className="w-4 h-4 shrink-0" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>
      </div>

      <div className="hidden lg:block p-4 border-t border-[#27272A] space-y-3">
        <Link
          href="/app"
          className="w-full py-2 px-3 rounded-lg bg-[#FAFAFA] text-[#09090B] text-xs font-medium flex items-center justify-center gap-2 hover:bg-[#E4E4E7] transition-colors"
        >
          <Smartphone className="w-4 h-4" />
          Open Mobile Simulator (/app)
        </Link>
        <div className="text-[11px] text-[#71717A] leading-relaxed">
          Pseudonymous risk telemetry. Live backend streams bind when configured.
        </div>
      </div>
    </aside>
  );
}
