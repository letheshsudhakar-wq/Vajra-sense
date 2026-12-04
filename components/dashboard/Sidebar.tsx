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
  ShieldCheck,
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
    <aside className="w-full lg:w-64 bg-[#111C2E] border-b lg:border-b-0 lg:border-r border-slate-800 flex flex-col justify-between shrink-0">
      <div>
        <div className="p-5 border-b border-slate-800 flex items-center justify-between lg:justify-start gap-3">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-[#00D4AA]/15 border border-[#00D4AA]/40 flex items-center justify-center text-[#00D4AA]">
              <ShieldCheck className="w-5 h-5" />
            </div>
            <div>
              <div className="text-sm font-semibold text-white tracking-tight">
                VajraSense
              </div>
              <div className="text-[11px] text-slate-400">
                Command Centre
              </div>
            </div>
          </div>

          <Link
            href="/app"
            className="lg:hidden inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#00D4AA] text-[#080D18] text-xs font-semibold"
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
                className={`shrink-0 flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-xs font-medium transition-colors cursor-pointer ${
                  isActive
                    ? "bg-[#00D4AA]/15 text-[#00D4AA] border border-[#00D4AA]/30"
                    : "text-slate-300 hover:bg-slate-800/60 border border-transparent"
                }`}
              >
                <item.icon className="w-4 h-4 shrink-0" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>
      </div>

      <div className="hidden lg:block p-4 border-t border-slate-800 space-y-3">
        <Link
          href="/app"
          className="w-full py-2.5 px-3 rounded-xl bg-[#00D4AA] text-[#080D18] text-xs font-semibold flex items-center justify-center gap-2 hover:opacity-90 transition-opacity"
        >
          <Smartphone className="w-4 h-4" />
          Open Mobile Simulator (/app)
        </Link>
        <div className="text-[10px] text-slate-400 leading-relaxed">
          Phase 1 Foundation • Zero-PII telemetry view. Live Redis/LightGBM
          endpoints connect in Phases 2–3.
        </div>
      </div>
    </aside>
  );
}
