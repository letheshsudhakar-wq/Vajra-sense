"use client";

import { useState } from "react";
import { ArrowLeft, MoreVertical, Landmark, Check } from "lucide-react";
import { DEMO_BANKS, DEMO_CONTACTS } from "@/lib/mock-data";
import { usePayment } from "@/hooks/usePayment";
import { Avatar } from "@/components/shared/Avatar";
import { BankBadge } from "@/components/shared/BankBadge";
import type { DemoRecipient } from "@/types/transaction";

export function BankTransfer() {
  const { navigateTo, selectRecipient, startSelfTransfer } = usePayment();
  const [tab, setTab] = useState<"others" | "self">("others");

  // To others form
  const [accountNumber, setAccountNumber] = useState("");
  const [ifscCode, setIfscCode] = useState("");
  const [formError, setFormError] = useState<string | null>(null);

  // To self state
  const [fromBankId, setFromBankId] = useState(DEMO_BANKS[0].id);
  const [toBankId, setToBankId] = useState(DEMO_BANKS[2].id);

  const canSubmitOthers = accountNumber.trim().length >= 8 && ifscCode.trim().length >= 8;
  const sameAccountSelected = fromBankId === toBankId;

  const handleOthersContinue = () => {
    if (!canSubmitOthers) {
      setFormError("Enter a valid simulated account number (8+ digits) and IFSC.");
      return;
    }
    const last4 = accountNumber.trim().slice(-4);
    const bankRecipient: DemoRecipient = {
      id: `bank-acc-${last4}`,
      displayName: `A/c ••••${last4}`,
      bankingName: `Demo Beneficiary (${ifscCode.toUpperCase()})`,
      vpa: `acct.${last4}@${ifscCode.slice(0, 4).toLowerCase()}.ifsc.npci`,
      phone: "Bank Account Transfer",
      avatarColor: "#0B57D0",
      initials: ifscCode.slice(0, 2).toUpperCase(),
      category: "person",
    };
    selectRecipient(bankRecipient, "AMOUNT");
  };

  const handleSelfContinue = () => {
    if (sameAccountSelected) return;
    const fromBank = DEMO_BANKS.find((b) => b.id === fromBankId)!;
    const toBank = DEMO_BANKS.find((b) => b.id === toBankId)!;
    startSelfTransfer(fromBank, toBank);
  };

  return (
    <div className="flex-1 flex flex-col bg-white min-h-0">
      {/* Header matching Bank transfer - others.png & Bank transfer - self.png */}
      <div className="px-4 pt-3 pb-2 flex items-center justify-between shrink-0">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => navigateTo("HOME", "home")}
            className="p-1 -ml-1 text-[#202124] cursor-pointer"
            aria-label="Back"
          >
            <ArrowLeft className="w-5 h-5" />
          </button>
          <h1 className="text-[18px] font-normal text-[#202124]">Bank transfer</h1>
        </div>
        <MoreVertical className="w-5 h-5 text-[#5F6368]" />
      </div>

      {/* Tabs: To others | To self */}
      <div className="grid grid-cols-2 border-b border-[#DADCE0] shrink-0">
        <button
          type="button"
          onClick={() => setTab("others")}
          className={`py-2.5 text-[14px] font-medium relative cursor-pointer ${
            tab === "others" ? "text-[#0B57D0]" : "text-[#5F6368]"
          }`}
        >
          To others
          {tab === "others" && (
            <span className="absolute bottom-0 left-1/4 right-1/4 h-[3px] rounded-t-full bg-[#0B57D0]" />
          )}
        </button>
        <button
          type="button"
          onClick={() => setTab("self")}
          className={`py-2.5 text-[14px] font-medium relative cursor-pointer ${
            tab === "self" ? "text-[#0B57D0]" : "text-[#5F6368]"
          }`}
        >
          To self
          {tab === "self" && (
            <span className="absolute bottom-0 left-1/4 right-1/4 h-[3px] rounded-t-full bg-[#0B57D0]" />
          )}
        </button>
      </div>

      {tab === "others" ? (
        <div className="flex-1 overflow-y-auto phone-scroll px-4 py-5 space-y-5">
          <div>
            <h2 className="text-[16px] font-normal text-[#202124] mb-3">
              Receiver&rsquo;s bank details (Demo)
            </h2>
            <div className="space-y-3">
              <input
                type="text"
                inputMode="numeric"
                value={accountNumber}
                onChange={(e) => {
                  setAccountNumber(e.target.value.replace(/\D/g, "").slice(0, 16));
                  setFormError(null);
                }}
                placeholder="Demo bank account number"
                className="w-full h-12 px-3.5 rounded-lg border border-[#5F6368]/60 text-[14px] text-[#202124] placeholder:text-[#5F6368] focus:outline-none focus:border-[#0B57D0]"
              />
              <div className="h-12 px-3.5 rounded-lg border border-[#5F6368]/60 flex items-center justify-between focus-within:border-[#0B57D0]">
                <input
                  type="text"
                  value={ifscCode}
                  onChange={(e) => {
                    setIfscCode(e.target.value.toUpperCase().slice(0, 11));
                    setFormError(null);
                  }}
                  placeholder="IFSC code (e.g. HDFC0000560)"
                  className="flex-1 text-[14px] text-[#202124] placeholder:text-[#5F6368] focus:outline-none bg-transparent"
                />
                <button
                  type="button"
                  onClick={() => {
                    setAccountNumber("501002849102");
                    setIfscCode("HDFC0000560");
                  }}
                  className="text-[12px] font-medium text-[#0B57D0] shrink-0 ml-2 cursor-pointer"
                >
                  Fill demo
                </button>
              </div>
            </div>

            {formError && (
              <p className="mt-2 text-[12px] text-[#D93025]">{formError}</p>
            )}

            <button
              type="button"
              onClick={handleOthersContinue}
              disabled={!canSubmitOthers}
              className="mt-4 w-full h-11 rounded-full bg-[#0B57D0] text-white text-[14px] font-medium disabled:bg-[#DADCE0] disabled:text-[#5F6368] cursor-pointer disabled:cursor-not-allowed"
            >
              Continue
            </button>

            <p className="mt-3 text-[11px] text-[#5F6368] text-center leading-relaxed">
              Simulation only — no real bank accounts are queried or verified.
            </p>
          </div>

          <div>
            <h3 className="text-[16px] font-normal text-[#202124] mb-3">
              Recent transfers
            </h3>
            <div className="flex items-center gap-5">
              {DEMO_CONTACTS.slice(0, 2).map((person) => (
                <button
                  key={person.id}
                  type="button"
                  onClick={() => selectRecipient(person, "AMOUNT")}
                  className="flex flex-col items-center gap-1.5 cursor-pointer"
                >
                  <Avatar
                    initials={person.initials}
                    color={person.avatarColor}
                    size="md"
                    className="w-12 h-12"
                  />
                  <span className="text-[12px] text-[#202124]">
                    {person.displayName}
                  </span>
                </button>
              ))}
            </div>
          </div>
        </div>
      ) : (
        <div className="flex-1 flex flex-col justify-between min-h-0">
          <div className="flex-1 overflow-y-auto phone-scroll px-4 py-4 space-y-5">
            <h2 className="text-[18px] font-normal text-[#202124]">Self transfer</h2>

            {/* Source bank */}
            <div className="space-y-2.5">
              <div className="text-[12px] text-[#5F6368]">
                Select bank account to transfer from
              </div>
              {DEMO_BANKS.map((bank) => {
                const selected = bank.id === fromBankId;
                return (
                  <button
                    key={`from-${bank.id}`}
                    type="button"
                    onClick={() => setFromBankId(bank.id)}
                    className="w-full flex items-center justify-between py-2 text-left cursor-pointer"
                  >
                    <div className="flex items-center gap-3">
                      <BankBadge brandCode={bank.brandCode} />
                      <div>
                        <div className="text-[14px] font-medium text-[#202124]">
                          {bank.bankName} ••••{bank.maskedLast4}
                        </div>
                        <div className="text-[12px] text-[#5F6368]">
                          {bank.accountType}
                        </div>
                      </div>
                    </div>
                    <span
                      className={`w-5 h-5 rounded-full flex items-center justify-center ${
                        selected
                          ? "bg-[#0B57D0] text-white"
                          : "border border-[#5F6368]"
                      }`}
                    >
                      {selected && <Check className="w-3 h-3" />}
                    </span>
                  </button>
                );
              })}

              <div className="flex items-center gap-3 py-1">
                <div className="w-11 h-8 rounded-md border border-dashed border-[#0B57D0] flex items-center justify-center text-[#0B57D0]">
                  <Landmark className="w-4 h-4" />
                </div>
                <span className="text-[13px] font-medium text-[#0B57D0]">
                  Simulated demo accounts only
                </span>
              </div>
            </div>

            <div className="border-t border-[#DADCE0] pt-4 space-y-2.5">
              <div className="text-[12px] text-[#5F6368]">
                Select bank account to transfer to
              </div>
              {DEMO_BANKS.map((bank) => {
                const selected = bank.id === toBankId;
                const isSame = bank.id === fromBankId;
                return (
                  <button
                    key={`to-${bank.id}`}
                    type="button"
                    disabled={isSame}
                    onClick={() => setToBankId(bank.id)}
                    className={`w-full flex items-center justify-between py-2 text-left ${
                      isSame ? "opacity-45 cursor-not-allowed" : "cursor-pointer"
                    }`}
                  >
                    <div className="flex items-center gap-3">
                      <BankBadge brandCode={bank.brandCode} />
                      <div>
                        <div className="text-[14px] font-medium text-[#202124]">
                          {bank.bankName} ••••{bank.maskedLast4}
                        </div>
                        <div className="text-[12px] text-[#5F6368]">
                          {isSame ? "Same as source account" : bank.accountType}
                        </div>
                      </div>
                    </div>
                    <span
                      className={`w-5 h-5 rounded-full flex items-center justify-center ${
                        selected
                          ? "bg-[#0B57D0] text-white"
                          : "border border-[#5F6368]"
                      }`}
                    >
                      {selected && <Check className="w-3 h-3" />}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="px-4 py-3 border-t border-[#DADCE0]/60 bg-white shrink-0 pb-[calc(0.75rem+env(safe-area-inset-bottom))]">
            {sameAccountSelected && (
              <p className="text-[11px] text-[#D93025] text-center mb-2">
                Source and destination accounts cannot be identical.
              </p>
            )}
            <button
              type="button"
              disabled={sameAccountSelected}
              onClick={handleSelfContinue}
              className="w-full h-11 rounded-full bg-[#0B57D0] text-white text-[14px] font-medium disabled:bg-[#DADCE0] disabled:text-[#5F6368] cursor-pointer disabled:cursor-not-allowed"
            >
              Next
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
