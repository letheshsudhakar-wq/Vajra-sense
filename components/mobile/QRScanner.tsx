"use client";

import { useState } from "react";
import { X, Flashlight, QrCode, MoreVertical, Image as ImageIcon, CameraOff } from "lucide-react";
import { DEMO_PERSONA_RECIPIENTS } from "@/lib/mock-data";
import { usePayment } from "@/hooks/usePayment";

export function QRScanner() {
  const { navigateTo, selectRecipient } = usePayment();
  const [torchOn, setTorchOn] = useState(false);
  const [cameraBlocked, setCameraBlocked] = useState(false);

  return (
    <div className="flex-1 flex flex-col justify-between bg-[#111315] text-white relative min-h-0">
      {/* Top Camera Controls matching Scanner.png */}
      <div className="px-4 py-3 flex items-center justify-between z-10 shrink-0">
        <button
          type="button"
          onClick={() => navigateTo("HOME", "home")}
          className="p-1 text-white cursor-pointer"
          aria-label="Close scanner"
        >
          <X className="w-5 h-5" />
        </button>
        <div className="flex items-center gap-4">
          <button
            type="button"
            onClick={() => setTorchOn((v) => !v)}
            className={`p-1 cursor-pointer ${torchOn ? "text-[#F9AB00]" : "text-white"}`}
            aria-label="Toggle torch"
          >
            <Flashlight className="w-5 h-5" />
          </button>
          <button
            type="button"
            onClick={() => navigateTo("MY_QR")}
            className="p-1 text-white cursor-pointer"
            aria-label="Show my QR"
          >
            <QrCode className="w-5 h-5" />
          </button>
          <button
            type="button"
            onClick={() => setCameraBlocked((v) => !v)}
            className="p-1 text-white cursor-pointer"
            aria-label="Toggle camera availability simulation"
            title="Toggle unavailable state"
          >
            <MoreVertical className="w-5 h-5" />
          </button>
        </div>
      </div>

      {/* Scanner Frame */}
      <div className="flex-1 flex flex-col items-center justify-center px-6 relative">
        <div className="relative w-60 h-60 rounded-2xl bg-[#1E2228] flex flex-col items-center justify-center p-4 text-center">
          {/* Four colored corners matching Scanner.png */}
          <span className="absolute top-0 left-0 w-9 h-9 border-t-4 border-l-4 border-[#EA4335] rounded-tl-2xl" />
          <span className="absolute top-0 right-0 w-9 h-9 border-t-4 border-r-4 border-[#F9AB00] rounded-tr-2xl" />
          <span className="absolute bottom-0 left-0 w-9 h-9 border-b-4 border-l-4 border-[#0B57D0] rounded-bl-2xl" />
          <span className="absolute bottom-0 right-0 w-9 h-9 border-b-4 border-r-4 border-[#188038] rounded-br-2xl" />

          {cameraBlocked ? (
            <div className="space-y-2">
              <CameraOff className="w-8 h-8 text-[#F9AB00] mx-auto" />
              <div className="text-[13px] font-medium">Camera preview unavailable</div>
              <p className="text-[11px] text-white/70">
                Browser camera permission is simulated in Phase 1. Choose a demo QR payload below.
              </p>
            </div>
          ) : (
            <div className="space-y-2">
              <QrCode className="w-12 h-12 text-white/40 mx-auto" />
              <div className="text-[12px] text-white/80">
                Simulated QR Viewfinder
              </div>
              <div className="text-[10px] text-white/55">
                Select a supported demo QR below
              </div>
            </div>
          )}
        </div>

        {/* Upload from gallery pill */}
        <button
          type="button"
          onClick={() => setCameraBlocked((v) => !v)}
          className="mt-5 px-4 py-2 rounded-full bg-[#E8EAED] text-[#202124] text-[12px] font-medium inline-flex items-center gap-2 cursor-pointer"
        >
          <ImageIcon className="w-4 h-4" />
          <span>Upload from gallery (Demo)</span>
        </button>

        {/* Supported Demo QR Payloads */}
        <div className="mt-4 w-full max-w-[300px] space-y-1.5">
          <div className="text-[10px] uppercase tracking-wider text-white/60 text-center">
            Select Demo QR Payload
          </div>
          <div className="grid grid-cols-3 gap-1.5">
            {DEMO_PERSONA_RECIPIENTS.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => selectRecipient(p, "AMOUNT")}
                className="px-2 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-[10px] text-white truncate cursor-pointer border border-white/15"
              >
                {p.displayName}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Bottom White Sheet */}
      <div className="bg-white text-[#202124] rounded-t-3xl px-5 pt-3 pb-5 text-center shrink-0">
        <div className="w-9 h-1 rounded-full bg-[#DADCE0] mx-auto mb-3" />
        <div className="text-[15px] font-medium">Scan any demo QR code to pay</div>
        <div className="text-[11px] text-[#5F6368] mt-1">
          Simulation-only QR payloads • Never initiates real UPI intents
        </div>
      </div>
    </div>
  );
}
