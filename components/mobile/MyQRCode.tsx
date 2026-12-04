"use client";

import { useState } from "react";
import { ArrowLeft, Download, MoreVertical, Copy, Check, QrCode, Share2, ChevronRight } from "lucide-react";
import { DEMO_BANKS, DEMO_USER } from "@/lib/mock-data";
import { usePayment } from "@/hooks/usePayment";
import { Avatar } from "@/components/shared/Avatar";
import { BankBadge } from "@/components/shared/BankBadge";
import { QrCodeSvg } from "@/components/shared/QrCodeSvg";
import { UpiPoweredMark } from "@/components/shared/VajraLogo";

export function MyQRCode() {
  const { navigateTo } = usePayment();
  const [copied, setCopied] = useState(false);
  const [bankIdx, setBankIdx] = useState(0);

  const bank = DEMO_BANKS[bankIdx];
  const simPayload = `vajrasense://sim-pay?pa=${DEMO_USER.vpa}&pn=${encodeURIComponent(
    DEMO_USER.name
  )}&sim=true`;

  const handleCopy = () => {
    if (typeof navigator !== "undefined" && navigator.clipboard) {
      navigator.clipboard.writeText(DEMO_USER.vpa).catch(() => {});
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 1600);
  };

  return (
    <div className="flex-1 flex flex-col justify-between bg-white px-4 py-3 min-h-0 overflow-y-auto phone-scroll">
      <div className="flex items-center justify-between shrink-0">
        <button
          type="button"
          onClick={() => navigateTo("YOU", "you")}
          className="p-1 -ml-1 text-[#202124] cursor-pointer"
          aria-label="Back"
        >
          <ArrowLeft className="w-5 h-5" />
        </button>
        <div className="flex items-center gap-3 text-[#202124]">
          <Download className="w-5 h-5 text-[#5F6368]" />
          <MoreVertical className="w-5 h-5 text-[#5F6368]" />
        </div>
      </div>

      {/* Main QR Card matching QR Screen.png */}
      <div className="my-4 p-5 rounded-3xl bg-[#F5F7FB] border border-[#DADCE0]/60 flex flex-col items-center text-center">
        <div className="flex items-center gap-2.5 mb-4">
          <Avatar initials={DEMO_USER.initials} color="#0B57D0" size="sm" />
          <span className="text-[19px] font-normal text-[#202124]">
            {DEMO_USER.name}
          </span>
        </div>

        <div className="p-3 rounded-2xl bg-white shadow-xs">
          <QrCodeSvg value={simPayload} size={184} />
        </div>

        <div className="text-[12px] text-[#202124] mt-3">
          Simulation-only QR code • Not a real UPI mandate
        </div>

        <button
          type="button"
          onClick={() => setBankIdx((i) => (i + 1) % DEMO_BANKS.length)}
          className="mt-4 inline-flex items-center gap-2.5 px-3 py-1.5 rounded-xl bg-white border border-[#DADCE0] text-[13px] text-[#202124] cursor-pointer"
        >
          <BankBadge brandCode={bank.brandCode} size="sm" />
          <span>
            {bank.shortName} {bank.maskedLast4}
          </span>
          <ChevronRight className="w-4 h-4 text-[#5F6368]" />
        </button>

        <button
          type="button"
          onClick={handleCopy}
          className="mt-3 inline-flex items-center gap-2 text-[12px] text-[#202124] cursor-pointer"
        >
          <span>UPI ID: {DEMO_USER.vpa}</span>
          {copied ? (
            <Check className="w-3.5 h-3.5 text-[#188038]" />
          ) : (
            <Copy className="w-3.5 h-3.5 text-[#5F6368]" />
          )}
        </button>
      </div>

      <div className="space-y-3 pb-2 shrink-0">
        <div className="flex items-center justify-center gap-3">
          <button
            type="button"
            onClick={() => navigateTo("SCANNER")}
            className="h-10 px-4 rounded-full border border-[#DADCE0] bg-white text-[13px] font-medium text-[#0B57D0] inline-flex items-center gap-2 cursor-pointer"
          >
            <QrCode className="w-4 h-4" />
            <span>Open scanner</span>
          </button>
          <button
            type="button"
            onClick={handleCopy}
            className="h-10 px-5 rounded-full bg-[#0B57D0] text-white text-[13px] font-medium inline-flex items-center gap-2 cursor-pointer"
          >
            <Share2 className="w-4 h-4" />
            <span>{copied ? "Copied!" : "Share QR code"}</span>
          </button>
        </div>
        <div className="flex justify-center">
          <UpiPoweredMark />
        </div>
      </div>
    </div>
  );
}
