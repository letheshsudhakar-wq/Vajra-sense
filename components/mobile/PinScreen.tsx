"use client";

import { useState } from "react";
import { AlertCircle, Delete, Check, ChevronDown } from "lucide-react";
import { DEMO_USER } from "@/lib/mock-data";
import { usePayment } from "@/hooks/usePayment";
import { UpiPoweredMark } from "@/components/shared/VajraLogo";
import { formatInr } from "@/lib/utils";

export function PinScreen() {
  const { session, submitPin, cancelPayment } = usePayment();
  const [pin, setPin] = useState("");

  const recipient = session.selectedRecipient;
  if (!recipient) return null;

  const handleDigit = (digit: string) => {
    if (pin.length >= 4) return;
    setPin((prev) => prev + digit);
  };

  const handleBackspace = () => {
    setPin((prev) => prev.slice(0, -1));
  };

  const handleConfirm = () => {
    if (pin.length < 4) return;
    submitPin(pin);
  };

  return (
    <div className="flex-1 flex flex-col bg-white min-h-0">
      {/* Header matching Select bank account.png (4-digit UPI PIN reference) */}
      <div className="px-4 py-3 flex items-center justify-between border-b border-[#DADCE0]/60 shrink-0">
        <span className="text-[16px] font-normal text-[#202124]">
          XXXX{session.selectedBank.maskedLast4}
        </span>
        <UpiPoweredMark />
      </div>

      {/* Summary strip */}
      <div className="bg-[#F5F7FB] px-4 py-2.5 flex items-center justify-between text-[12px] border-b border-[#DADCE0]/70 shrink-0">
        <div className="text-[#5F6368] space-y-0.5">
          <div>To:</div>
          <div>Sending:</div>
        </div>
        <div className="text-right font-medium text-[#202124] space-y-0.5">
          <div className="truncate max-w-[220px]">{recipient.bankingName}</div>
          <div className="inline-flex items-center gap-1">
            <span>₹ {formatInr(session.amount, true)}</span>
            <ChevronDown className="w-3.5 h-3.5 text-[#5F6368]" />
          </div>
        </div>
      </div>

      {/* PIN Slots */}
      <div className="flex-1 flex flex-col items-center justify-center px-6">
        <div className="text-[12px] font-medium tracking-wider text-[#202124] mb-5">
          ENTER 4-DIGIT DEMO PIN
        </div>

        <div className="flex items-center gap-4 mb-5">
          {[0, 1, 2, 3].map((idx) => {
            const filled = idx < pin.length;
            const active = idx === pin.length;
            return (
              <div
                key={idx}
                className={`w-12 h-10 border-b-2 flex items-center justify-center text-xl font-bold ${
                  active
                    ? "border-[#202124]"
                    : filled
                      ? "border-[#0B57D0]"
                      : "border-[#DADCE0]"
                }`}
              >
                {filled ? "•" : ""}
              </div>
            );
          })}
        </div>

        {/* Simulation disclaimer & yellow warning banner */}
        <div className="w-full max-w-[310px] px-3 py-2 rounded-lg bg-[#FEF7E0] border border-[#F9AB00]/30 flex items-center gap-2.5 text-[11px] text-[#202124]">
          <span className="w-5 h-5 rounded-full bg-[#F9AB00] text-white flex items-center justify-center shrink-0">
            <AlertCircle className="w-3.5 h-3.5" />
          </span>
          <span>
            You are transferring from your simulated account to{" "}
            <strong>{recipient.bankingName}</strong>
          </span>
        </div>

        <p className="mt-3 text-[11px] text-[#5F6368] text-center">
          Simulation only • Use test PIN{" "}
          <span className="font-mono font-semibold text-[#0B57D0]">
            {DEMO_USER.simulationPin}
          </span>{" "}
          (never enter real UPI PINs)
        </p>

        {session.pinError && (
          <p className="mt-2 text-[12px] text-[#D93025] text-center">
            {session.pinError}
          </p>
        )}
      </div>

      {/* Numeric Keypad */}
      <div className="bg-[#F5F7FB] border-t border-[#DADCE0] px-4 py-3 shrink-0 pb-[calc(0.75rem+env(safe-area-inset-bottom))]">
        <div className="grid grid-cols-3 gap-2 max-w-[320px] mx-auto">
          {["1", "2", "3", "4", "5", "6", "7", "8", "9"].map((digit) => (
            <button
              key={digit}
              type="button"
              onClick={() => handleDigit(digit)}
              className="h-12 rounded-xl bg-white border border-[#DADCE0]/70 text-[20px] font-normal text-[#202124] hover:bg-[#D3E3FD]/40 active:scale-[0.98] transition cursor-pointer"
            >
              {digit}
            </button>
          ))}
          <button
            type="button"
            onClick={handleBackspace}
            aria-label="Backspace"
            className="h-12 rounded-xl bg-white border border-[#DADCE0]/70 flex items-center justify-center text-[#202124] hover:bg-[#D3E3FD]/40 cursor-pointer"
          >
            <Delete className="w-5 h-5" />
          </button>
          <button
            type="button"
            onClick={() => handleDigit("0")}
            className="h-12 rounded-xl bg-white border border-[#DADCE0]/70 text-[20px] font-normal text-[#202124] hover:bg-[#D3E3FD]/40 cursor-pointer"
          >
            0
          </button>
          <button
            type="button"
            onClick={handleConfirm}
            disabled={pin.length < 4}
            aria-label="Confirm simulated PIN"
            className="h-12 rounded-xl bg-[#0B57D0] text-white flex items-center justify-center disabled:opacity-40 hover:bg-[#0948B3] cursor-pointer"
          >
            <Check className="w-5 h-5" />
          </button>
        </div>

        <button
          type="button"
          onClick={cancelPayment}
          className="mt-2 w-full text-center text-[12px] text-[#5F6368] hover:text-[#202124] cursor-pointer"
        >
          Cancel simulated transfer
        </button>
      </div>
    </div>
  );
}
