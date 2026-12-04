"use client";

import { useState } from "react";
import { X, AlertOctagon, MoreVertical, ShieldCheck, ArrowRight } from "lucide-react";
import { usePayment } from "@/hooks/usePayment";
import { Avatar } from "@/components/shared/Avatar";
import { BankSelection } from "./BankSelection";

export function AmountScreen() {
  const { session, cancelPayment, submitAmount } = usePayment();
  const [amountInput, setAmountInput] = useState(
    session.amount > 0 ? String(session.amount) : "25000"
  );
  const [note, setNote] = useState(session.note || "");
  const [showNoteInput, setShowNoteInput] = useState(Boolean(session.note));
  const [error, setError] = useState<string | null>(null);

  const recipient = session.selectedRecipient;
  if (!recipient) return null;

  const handleProceed = () => {
    const parsed = Number(amountInput.replace(/,/g, "").trim());
    if (!Number.isFinite(parsed) || parsed <= 0) {
      setError("Enter a valid simulated amount greater than ₹0.");
      return;
    }
    if (parsed > 100000) {
      setError("Simulated UPI single-transfer limit is ₹1,00,000.");
      return;
    }
    setError(null);
    submitAmount(Math.round(parsed), note.trim());
  };

  return (
    <div className="flex-1 flex flex-col bg-white relative min-h-0">
      {/* Top Bar matching Money transfer.png */}
      <div className="px-4 py-3 flex items-center justify-between shrink-0">
        <button
          type="button"
          onClick={cancelPayment}
          className="p-1 -ml-1 text-[#202124] cursor-pointer"
          aria-label="Cancel payment"
        >
          <X className="w-5 h-5" />
        </button>
        <div className="flex items-center gap-3 text-[#202124]">
          <AlertOctagon className="w-5 h-5 text-[#5F6368]" />
          <MoreVertical className="w-5 h-5 text-[#5F6368]" />
        </div>
      </div>

      {/* Centered Recipient & Amount Area */}
      <div className="flex-1 flex flex-col items-center justify-center px-6 -mt-8">
        <Avatar
          initials={recipient.initials}
          color={recipient.avatarColor}
          size="lg"
          className="mb-3"
        />
        <div className="text-[16px] font-normal text-[#202124]">
          Paying {recipient.displayName}
        </div>
        <div className="inline-flex items-center gap-1.5 mt-1 text-[13px] text-[#202124]">
          <ShieldCheck className="w-4 h-4 text-[#188038] shrink-0" />
          <span>Banking name: {recipient.bankingName}</span>
        </div>
        <div className="text-[12px] text-[#5F6368] mt-1">
          {recipient.phone} • {recipient.vpa}
        </div>

        {/* Large Rupee Input */}
        <div className="mt-6 flex items-center justify-center gap-1">
          <span className="text-[32px] font-normal text-[#202124] select-none">₹</span>
          <input
            type="number"
            inputMode="numeric"
            min={1}
            max={100000}
            value={amountInput}
            onChange={(e) => {
              setAmountInput(e.target.value);
              if (error) setError(null);
            }}
            placeholder="0"
            aria-label="Payment amount in rupees"
            className="w-44 text-center text-[44px] leading-none font-normal text-[#202124] bg-transparent focus:outline-none [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
          />
        </div>

        {/* Add note pill */}
        <div className="mt-4">
          {showNoteInput ? (
            <input
              type="text"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Add a note"
              maxLength={40}
              className="px-4 py-1.5 rounded-lg bg-[#F5F7FB] border border-[#DADCE0] text-[13px] text-[#202124] text-center focus:outline-none focus:border-[#0B57D0]"
              autoFocus
            />
          ) : (
            <button
              type="button"
              onClick={() => setShowNoteInput(true)}
              className="px-4 py-1.5 rounded-lg bg-[#F5F7FB] text-[12px] font-medium text-[#5F6368] hover:text-[#202124] cursor-pointer"
            >
              Add note
            </button>
          )}
        </div>

        {/* Quick amount presets for fast testing */}
        <div className="mt-5 flex items-center gap-2">
          {[500, 3000, 25000].map((preset) => (
            <button
              key={preset}
              type="button"
              onClick={() => {
                setAmountInput(String(preset));
                setError(null);
              }}
              className={`px-3 py-1 rounded-full text-[11px] border cursor-pointer transition-colors ${
                Number(amountInput) === preset
                  ? "bg-[#D3E3FD] border-[#0B57D0] text-[#0B57D0] font-medium"
                  : "bg-white border-[#DADCE0] text-[#5F6368]"
              }`}
            >
              ₹{preset.toLocaleString("en-IN")}
            </button>
          ))}
        </div>

        {error && (
          <p className="mt-3 text-[12px] text-[#D93025] text-center">{error}</p>
        )}
      </div>

      {/* Bottom-right rounded blue proceed button */}
      <div className="px-5 pb-6 flex items-center justify-between shrink-0">
        <span className="text-[11px] text-[#5F6368]">
          {session.machineState === "RISK_CHECKING"
            ? "Checking recipient safety..."
            : ""}
        </span>
        <button
          type="button"
          onClick={handleProceed}
          disabled={session.machineState === "RISK_CHECKING"}
          aria-label="Proceed to select bank account"
          className="w-14 h-12 rounded-2xl bg-[#0B57D0] text-white flex items-center justify-center shadow-sm hover:bg-[#0948B3] transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
        >
          <ArrowRight className="w-5 h-5" />
        </button>
      </div>

      {/* Bank Account Selection Bottom Sheet */}
      {session.isBankSheetOpen && <BankSelection />}
    </div>
  );
}
