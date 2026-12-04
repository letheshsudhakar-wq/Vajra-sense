"use client";

import Link from "next/link";
import { Play, ShieldCheck, Smartphone, RotateCcw, QrCode, Shuffle, AlertTriangle, ShieldAlert } from "lucide-react";
import { QrCodeSvg } from "@/components/shared/QrCodeSvg";
import type { ScenarioTier } from "@/types/api";

export function DemoControls({
  onSimulateMuleChain,
  onSimulateGenuine,
  onResetDemo,
  onSimulateScenario,
  isSimulatingChain,
  isSimulatingScenario = false,
  appUrl,
}: {
  onSimulateMuleChain: () => void;
  onSimulateGenuine: () => void;
  onResetDemo: () => void;
  onSimulateScenario?: (tier: ScenarioTier) => void;
  isSimulatingChain: boolean;
  isSimulatingScenario?: boolean;
  appUrl: string;
}) {
  return (
    <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
      <div className="lg:col-span-2 rounded-xl bg-[#18181B] border border-[#27272A] p-5 space-y-4">
        <div>
          <h3 className="text-sm font-medium text-[#FAFAFA]">
            Interactive Demo Controls
          </h3>
          <p className="text-xs text-[#A1A1AA] mt-0.5">
            Trigger local simulation events on the Command Centre. Live backend{" "}
            <span className="font-mono text-[#FAFAFA]">POST /v1/demo/reset</span>{" "}
            remains disabled until backend authorization is configured.
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <button
            type="button"
            disabled={isSimulatingChain}
            onClick={onSimulateMuleChain}
            className="p-3.5 rounded-xl bg-[#202023] border border-[#27272A] hover:border-[#EF4444]/60 text-left transition-colors cursor-pointer disabled:opacity-60"
          >
            <div className="flex items-center gap-2 text-xs font-semibold text-[#EF4444]">
              <Play className="w-4 h-4" />
              <span>
                {isSimulatingChain
                  ? "Simulating U → A → B → C..."
                  : "Simulate U → A → B → C Mule Chain"}
              </span>
            </div>
            <p className="text-[11px] text-[#A1A1AA] mt-1">
              Runs 3 sequential simulated hops with decayed taint preview
            </p>
          </button>

          <button
            type="button"
            onClick={onSimulateGenuine}
            className="p-3.5 rounded-xl bg-[#202023] border border-[#27272A] hover:border-[#22C55E]/60 text-left transition-colors cursor-pointer"
          >
            <div className="flex items-center gap-2 text-xs font-semibold text-[#22C55E]">
              <ShieldCheck className="w-4 h-4" />
              <span>Simulate Genuine Payment</span>
            </div>
            <p className="text-[11px] text-[#A1A1AA] mt-1">
              Appends a clean low-velocity merchant transaction
            </p>
          </button>

          <Link
            href="/app"
            className="p-3.5 rounded-xl bg-[#111113] border border-[#27272A] hover:border-[#A1A1AA] text-left transition-colors block"
          >
            <div className="flex items-center gap-2 text-xs font-semibold text-[#FAFAFA]">
              <Smartphone className="w-4 h-4 text-[#A1A1AA]" />
              <span>Open Mobile Simulator (/app)</span>
            </div>
            <p className="text-[11px] text-[#71717A] mt-1">
              Launch customer UPI phone experience
            </p>
          </Link>

          <button
            type="button"
            onClick={onResetDemo}
            className="p-3.5 rounded-xl bg-[#111113] border border-[#27272A] hover:border-[#A1A1AA] text-left transition-colors cursor-pointer"
          >
            <div className="flex items-center gap-2 text-xs font-semibold text-[#FAFAFA]">
              <RotateCcw className="w-4 h-4 text-[#A1A1AA]" />
              <span>Reset Local Simulation</span>
            </div>
            <p className="text-[11px] text-[#71717A] mt-1">
              Restores local demo state
            </p>
          </button>
        </div>

        {onSimulateScenario && (
          <div className="pt-3 border-t border-[#27272A] space-y-2">
            <div className="flex items-center justify-between text-[11px] text-[#A1A1AA]">
              <span>1-Click ML Telemetry Scenario Replay (POST /v1/demo/simulate-scenario)</span>
              {isSimulatingScenario && (
                <span className="text-[#00D4AA] font-mono">Scoring &amp; ingesting...</span>
              )}
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              <button
                type="button"
                disabled={isSimulatingScenario}
                onClick={() => onSimulateScenario("LOW")}
                className="px-3 py-2 rounded-lg bg-[#111113] border border-[#22C55E]/40 hover:border-[#22C55E] text-xs font-semibold text-[#22C55E] flex items-center justify-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
              >
                <ShieldCheck className="w-3.5 h-3.5" />
                <span>Simulate Low</span>
              </button>
              <button
                type="button"
                disabled={isSimulatingScenario}
                onClick={() => onSimulateScenario("MEDIUM")}
                className="px-3 py-2 rounded-lg bg-[#111113] border border-[#F59E0B]/40 hover:border-[#F59E0B] text-xs font-semibold text-[#F59E0B] flex items-center justify-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
              >
                <AlertTriangle className="w-3.5 h-3.5" />
                <span>Simulate Medium</span>
              </button>
              <button
                type="button"
                disabled={isSimulatingScenario}
                onClick={() => onSimulateScenario("HIGH")}
                className="px-3 py-2 rounded-lg bg-[#111113] border border-[#EF4444]/40 hover:border-[#EF4444] text-xs font-semibold text-[#EF4444] flex items-center justify-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
              >
                <ShieldAlert className="w-3.5 h-3.5" />
                <span>Simulate High</span>
              </button>
              <button
                type="button"
                disabled={isSimulatingScenario}
                onClick={() => onSimulateScenario("RANDOM")}
                className="px-3 py-2 rounded-lg bg-[#111113] border border-[#00D4AA]/40 hover:border-[#00D4AA] text-xs font-semibold text-[#00D4AA] flex items-center justify-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
              >
                <Shuffle className="w-3.5 h-3.5" />
                <span>Simulate Random Case</span>
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Judge Access QR */}
      <div className="rounded-xl bg-[#18181B] border border-[#27272A] p-5 flex flex-col items-center text-center justify-center">
        <div className="inline-flex items-center gap-1.5 text-xs font-medium text-[#FAFAFA] mb-3">
          <QrCode className="w-4 h-4 text-[#A1A1AA]" />
          <span>Judge Access QR</span>
        </div>
        <div className="p-2.5 rounded-xl bg-white">
          <QrCodeSvg value={appUrl} size={132} />
        </div>
        <div className="text-[11px] text-[#A1A1AA] mt-3 font-mono break-all">
          {appUrl}
        </div>
        <div className="text-[10px] text-[#71717A] mt-1">
          Points to /app mobile simulator
        </div>
      </div>
    </div>
  );
}
