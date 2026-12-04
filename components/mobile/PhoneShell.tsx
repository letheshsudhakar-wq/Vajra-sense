"use client";

import React from "react";
import Link from "next/link";
import { Activity, Shield } from "lucide-react";
import { usePayment } from "@/hooks/usePayment";
import { StatusBar } from "./StatusBar";
import { BottomNavigation } from "./BottomNavigation";
import { PrivacyInspector } from "./PrivacyInspector";

const TAB_BAR_SCREENS = new Set(["HOME", "MONEY", "YOU", "SEARCH"]);

export function PhoneShell({
  children,
  darkStatusBar = false,
}: {
  children: React.ReactNode;
  darkStatusBar?: boolean;
}) {
  const { session, apiMode, setApiMode } = usePayment();
  const showBottomNav = TAB_BAR_SCREENS.has(session.activeScreen);
  const showPrivacyPill = session.activeScreen !== "SPLASH";

  return (
    <div className="min-h-[100dvh] w-full bg-[#F5F7FB] flex flex-col items-center justify-center sm:py-4 sm:px-4">
      {/* Discreet desktop top bar outside the phone frame */}
      <div className="hidden sm:flex items-center justify-between w-full max-w-[390px] mb-2 px-1 text-xs text-[#5F6368]">
        <span className="inline-flex items-center gap-1.5 font-medium text-[#202124]">
          <Shield className="w-3.5 h-3.5 text-[#0B57D0]" />
          Payment Simulation
        </span>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setApiMode(apiMode === "mock" ? "live" : "mock")}
            className="px-2 py-0.5 rounded-full border border-[#DADCE0] bg-white text-[11px] font-medium text-[#5F6368] hover:text-[#202124] cursor-pointer"
            title="Toggle Phase 1 Mock vs Live API Mode"
          >
            Mode: {apiMode === "live" ? "Live API" : "Mock"}
          </button>
          <Link
            href="/dashboard"
            className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-[#080D18] text-[#00D4AA] text-[11px] font-medium hover:opacity-90"
          >
            <Activity className="w-3 h-3" />
            Command Centre
          </Link>
        </div>
      </div>

      {/* Smartphone Frame on desktop (>= sm), full-screen responsive on mobile (< sm) */}
      <div
        className="relative w-full min-h-[100dvh] sm:min-h-0 sm:w-[390px] sm:h-[min(844px,calc(100dvh-56px))] bg-[#FFFFFF] sm:rounded-[40px] sm:border-[8px] sm:border-[#202124] sm:shadow-xl flex flex-col overflow-hidden"
      >
        {/* Status Bar (top notch/pill simulated cleanly) */}
        <div
          className={`shrink-0 pt-[env(safe-area-inset-top)] ${
            darkStatusBar ? "bg-[#111315]" : "bg-transparent"
          }`}
        >
          <StatusBar dark={darkStatusBar} />
        </div>

        {/* Discreet mobile-only simulation bar */}
        <div className="sm:hidden flex items-center justify-between px-4 py-1 bg-[#F5F7FB] border-b border-[#DADCE0]/60 text-[10px] text-[#5F6368]">
          <span>Payment Simulation • {apiMode === "live" ? "Live API" : "Mock"}</span>
          <Link href="/dashboard" className="text-[#0B57D0] font-medium">
            Command Centre →
          </Link>
        </div>

        {/* Scrollable inner screen area */}
        <div className="flex-1 min-h-0 flex flex-col relative overflow-hidden">
          {children}
        </div>

        {/* Discreet collapsible Cryptographic Privacy Inspector pill */}
        {showPrivacyPill && <PrivacyInspector />}

        {/* Fixed bottom navigation on main tab screens */}
        {showBottomNav && <BottomNavigation />}
      </div>
    </div>
  );
}
