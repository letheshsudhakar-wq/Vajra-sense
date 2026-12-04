"use client";

import { useState } from "react";
import { ChevronDown, ChevronUp, Loader2, Shield } from "lucide-react";
import { DEMO_BANKS } from "@/lib/mock-data";
import { usePayment } from "@/hooks/usePayment";
import { BankBadge } from "@/components/shared/BankBadge";
import { UpiPoweredMark } from "@/components/shared/VajraLogo";
import { formatInr } from "@/lib/utils";

export function BankSelection() {
  const {
    session,
    closeBankSheet,
    selectBank,
    initiatePrePinRiskCheck,
  } = usePayment();
  const [showAllAccounts, setShowAllAccounts] = useState(false);

  const isChecking = session.machineState === "RISK_CHECKING";

  return (
    <div className="absolute inset-0 z-30 flex flex-col justify-end bg-black/35">
      <div
        className="flex-1"
        onClick={isChecking ? undefined : closeBankSheet}
        aria-hidden="true"
      />
      <div className="bg-white rounded-t-3xl px-5 pt-5 pb-6 shadow-xl animate-in slide-in-from-bottom duration-200">
        <div className="text-[16px] font-normal text-[#202124] mb-4">
          Choose account to pay with
        </div>

        {/* Selected / Expandable Bank List */}
        {!showAllAccounts ? (
          <button
            type="button"
            onClick={() => setShowAllAccounts(true)}
            className="w-full flex items-center justify-between py-2.5 text-left cursor-pointer"
          >
            <div className="flex items-center gap-3.5">
              <BankBadge brandCode={session.selectedBank.brandCode} />
              <div>
                <div className="text-[15px] font-medium text-[#202124]">
                  {session.selectedBank.bankName} ••••{session.selectedBank.maskedLast4}
                </div>
                <div className="text-[12px] text-[#5F6368]">
                  {session.selectedBank.accountType}
                </div>
              </div>
            </div>
            <ChevronDown className="w-5 h-5 text-[#5F6368]" />
          </button>
        ) : (
          <div className="space-y-2 mb-2">
            <div className="flex items-center justify-between text-[12px] text-[#5F6368] mb-1">
              <span>Select simulated bank account</span>
              <button
                type="button"
                onClick={() => setShowAllAccounts(false)}
                className="inline-flex items-center gap-1 text-[#0B57D0] font-medium cursor-pointer"
              >
                Done <ChevronUp className="w-4 h-4" />
              </button>
            </div>
            {DEMO_BANKS.map((bank) => {
              const selected = bank.id === session.selectedBank.id;
              return (
                <button
                  key={bank.id}
                  type="button"
                  onClick={() => {
                    selectBank(bank);
                    setShowAllAccounts(false);
                  }}
                  className={`w-full flex items-center justify-between p-2.5 rounded-xl border text-left cursor-pointer ${
                    selected
                      ? "border-[#0B57D0] bg-[#F5F7FB]"
                      : "border-[#DADCE0] bg-white"
                  }`}
                >
                  <div className="flex items-center gap-3">
                    <BankBadge brandCode={bank.brandCode} />
                    <div>
                      <div className="text-[14px] font-medium text-[#202124]">
                        {bank.bankName} ••••{bank.maskedLast4}
                      </div>
                      <div className="text-[11px] text-[#5F6368]">
                        {bank.accountType} • Demo bal ₹{formatInr(bank.balance)}
                      </div>
                    </div>
                  </div>
                  <span
                    className={`w-4 h-4 rounded-full border-2 flex items-center justify-center ${
                      selected ? "border-[#0B57D0]" : "border-[#5F6368]"
                    }`}
                  >
                    {selected && <span className="w-2 h-2 rounded-full bg-[#0B57D0]" />}
                  </span>
                </button>
              );
            })}
          </div>
        )}

        {/* Pay Button triggering Pre-PIN OPRF + Risk Score */}
        <button
          type="button"
          disabled={isChecking}
          onClick={() => initiatePrePinRiskCheck()}
          className="mt-4 w-full h-12 rounded-full bg-[#0B57D0] text-white text-[15px] font-medium flex items-center justify-center gap-2 hover:bg-[#0948B3] disabled:opacity-70 transition-colors cursor-pointer"
        >
          {isChecking ? (
            <>
              <Loader2 className="w-4 h-4 animate-spin" />
              <span>Verifying Zero-PII Risk...</span>
            </>
          ) : (
            <span>Pay ₹{formatInr(session.amount)}</span>
          )}
        </button>

        <div className="mt-3 flex items-center justify-center gap-3 text-[#5F6368]">
          <span className="inline-flex items-center gap-1 text-[10px]">
            <Shield className="w-3 h-3 text-[#0B57D0]" />
            VajraSense Pre-PIN
          </span>
          <span className="text-[#DADCE0]">|</span>
          <UpiPoweredMark />
        </div>
      </div>
    </div>
  );
}
