"use client";

import Link from "next/link";
import { Play, ShieldCheck, Smartphone, RotateCcw, QrCode } from "lucide-react";
import { QrCodeSvg } from "@/components/shared/QrCodeSvg";

export function DemoControls({
  onSimulateMuleChain,
  onSimulateGenuine,
  onResetDemo,
  isSimulatingChain,
  appUrl,
}: {
  onSimulateMuleChain: () => void;
  onSimulateGenuine: () => void;
  onResetDemo: () => void;
  isSimulatingChain: boolean;
  appUrl: string;
}) {
  return (
    <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
      <div className="lg:col-span-2 rounded-xl bg-[#111C2E] border border-slate-800 p-5 space-y-4">
        <div>
          <h3 className="text-sm font-medium text-white">
            Phase 1 Interactive Demo Controls
          </h3>
          <p className="text-xs text-slate-400 mt-0.5">
            Trigger local mock animations on the Command Centre. Live backend{" "}
            <span className="font-mono text-slate-300">POST /v1/demo/reset</span>{" "}
            and sequential <span className="font-mono text-slate-300">/v1/tx/ingest</span>{" "}
            connect in Phases 3–4.
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <button
            type="button"
            disabled={isSimulatingChain}
            onClick={onSimulateMuleChain}
            className="p-3.5 rounded-xl bg-[#FF4757]/15 border border-[#FF4757]/40 hover:bg-[#FF4757]/25 text-left transition-colors cursor-pointer disabled:opacity-60"
          >
            <div className="flex items-center gap-2 text-xs font-semibold text-[#FF4757]">
              <Play className="w-4 h-4" />
              <span>
                {isSimulatingChain
                  ? "Simulating U → A → B → C..."
                  : "Simulate U → A → B → C Mule Chain"}
              </span>
            </div>
            <p className="text-[11px] text-slate-300 mt-1">
              Runs 3 sequential mock hops with decayed taint preview
            </p>
          </button>

          <button
            type="button"
            onClick={onSimulateGenuine}
            className="p-3.5 rounded-xl bg-[#00D4AA]/15 border border-[#00D4AA]/40 hover:bg-[#00D4AA]/25 text-left transition-colors cursor-pointer"
          >
            <div className="flex items-center gap-2 text-xs font-semibold text-[#00D4AA]">
              <ShieldCheck className="w-4 h-4" />
              <span>Simulate Genuine Payment</span>
            </div>
            <p className="text-[11px] text-slate-300 mt-1">
              Appends a clean low-velocity merchant transaction
            </p>
          </button>

          <Link
            href="/app"
            className="p-3.5 rounded-xl bg-[#080D18] border border-slate-700 hover:border-[#00D4AA] text-left transition-colors block"
          >
            <div className="flex items-center gap-2 text-xs font-semibold text-white">
              <Smartphone className="w-4 h-4 text-[#00D4AA]" />
              <span>Open Mobile Simulator (/app)</span>
            </div>
            <p className="text-[11px] text-slate-400 mt-1">
              Launch customer UPI phone experience
            </p>
          </Link>

          <button
            type="button"
            onClick={onResetDemo}
            className="p-3.5 rounded-xl bg-[#080D18] border border-slate-700 hover:border-[#FFB020] text-left transition-colors cursor-pointer"
          >
            <div className="flex items-center gap-2 text-xs font-semibold text-[#FFB020]">
              <RotateCcw className="w-4 h-4" />
              <span>Reset Local Mock Demo</span>
            </div>
            <p className="text-[11px] text-slate-400 mt-1">
              Restores Phase 1 fixtures (server reset reserved for Phase 4)
            </p>
          </button>
        </div>
      </div>

      {/* Judge Access QR Placeholder */}
      <div className="rounded-xl bg-[#111C2E] border border-slate-800 p-5 flex flex-col items-center text-center justify-center">
        <div className="inline-flex items-center gap-1.5 text-xs font-medium text-[#00D4AA] mb-3">
          <QrCode className="w-4 h-4" />
          <span>Judge Access QR (Phase 1 Preview)</span>
        </div>
        <div className="p-2.5 rounded-xl bg-white">
          <QrCodeSvg value={appUrl} size={132} />
        </div>
        <div className="text-[11px] text-slate-300 mt-3 font-mono break-all">
          {appUrl}
        </div>
        <div className="text-[10px] text-slate-400 mt-1">
          Points to /app mobile simulator
        </div>
      </div>
    </div>
  );
}
