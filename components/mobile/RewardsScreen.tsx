"use client";

import { useState } from "react";
import { ArrowLeft, Gift, Sparkles, X } from "lucide-react";
import { usePayment } from "@/hooks/usePayment";

interface DemoRewardCard {
  id: string;
  title: string;
  subtitle: string;
  color: string;
  scratched: boolean;
  simulatedBadge: string;
}

const INITIAL_CARDS: DemoRewardCard[] = [
  {
    id: "rw-1",
    title: "Demo Scratch Card",
    subtitle: "Tap to reveal simulated badge",
    color: "#3B82F6",
    scratched: false,
    simulatedBadge: "Zero-PII Verified Demo Transfer",
  },
  {
    id: "rw-2",
    title: "Demo Voucher",
    subtitle: "CloudKart Simulation",
    color: "#111827",
    scratched: true,
    simulatedBadge: "Fictional Partner Preview",
  },
  {
    id: "rw-3",
    title: "Demo Scratch Card",
    subtitle: "Tap to reveal simulated badge",
    color: "#F59E0B",
    scratched: false,
    simulatedBadge: "Safe Transfer Streak (Simulated)",
  },
  {
    id: "rw-4",
    title: "Demo Scratch Card",
    subtitle: "Tap to reveal simulated badge",
    color: "#0B57D0",
    scratched: false,
    simulatedBadge: "Pre-PIN Shield Enabled",
  },
];

export function RewardsScreen() {
  const { navigateTo } = usePayment();
  const [cards, setCards] = useState<DemoRewardCard[]>(INITIAL_CARDS);
  const [activeCard, setActiveCard] = useState<DemoRewardCard | null>(null);

  const revealCard = (id: string) => {
    setCards((prev) =>
      prev.map((c) => (c.id === id ? { ...c, scratched: true } : c))
    );
    setActiveCard((prev) => (prev && prev.id === id ? { ...prev, scratched: true } : prev));
  };

  return (
    <div className="flex-1 flex flex-col bg-white relative min-h-0">
      <div className="bg-gradient-to-b from-[#D7EEFC] to-[#E8F5E9] px-4 pt-3 pb-5 shrink-0">
        <div className="flex items-center gap-3 mb-2">
          <button
            type="button"
            onClick={() => navigateTo("HOME", "home")}
            className="p-1 -ml-1 text-[#202124] cursor-pointer"
            aria-label="Back"
          >
            <ArrowLeft className="w-5 h-5" />
          </button>
          <span className="text-[18px] font-normal text-[#202124]">
            ₹120.90 demo rewards
          </span>
        </div>
        <p className="text-[11px] text-[#5F6368] pl-8">
          Simulation-only gallery • No real cashback or redeemable offers
        </p>
      </div>

      <div className="flex-1 overflow-y-auto phone-scroll px-4 py-4">
        <h2 className="text-[17px] font-normal text-[#202124] mb-3">
          Your rewards (Simulated)
        </h2>

        <div className="grid grid-cols-2 gap-3">
          {cards.map((card) => (
            <button
              key={card.id}
              type="button"
              onClick={() => setActiveCard(card)}
              className="aspect-square rounded-2xl p-3.5 flex flex-col justify-between text-left text-white relative overflow-hidden cursor-pointer shadow-xs"
              style={{ backgroundColor: card.color }}
            >
              <div className="flex justify-end">
                <span className="px-2 py-0.5 rounded-full bg-black/30 text-[10px] font-medium">
                  {card.scratched ? "Revealed" : "New"}
                </span>
              </div>
              <div>
                <Gift className="w-6 h-6 mb-2 opacity-90" />
                <div className="text-[13px] font-medium leading-tight">
                  {card.scratched ? card.simulatedBadge : card.title}
                </div>
                <div className="text-[10px] text-white/80 mt-0.5">
                  {card.subtitle}
                </div>
              </div>
            </button>
          ))}
        </div>
      </div>

      {/* Scratch card interactive overlay matching Scratch card.png */}
      {activeCard && (
        <div className="absolute inset-0 z-30 bg-black/60 flex flex-col justify-between p-5">
          <div className="flex justify-start">
            <button
              type="button"
              onClick={() => setActiveCard(null)}
              className="p-2 rounded-full bg-white/15 text-white cursor-pointer"
              aria-label="Close scratch card"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          <button
            type="button"
            onClick={() => revealCard(activeCard.id)}
            className="w-64 h-64 mx-auto rounded-3xl p-6 flex flex-col items-center justify-center text-center text-white shadow-xl cursor-pointer transition-transform active:scale-95"
            style={{
              backgroundColor: activeCard.scratched ? "#FFFFFF" : activeCard.color,
              color: activeCard.scratched ? "#202124" : "#FFFFFF",
            }}
          >
            {activeCard.scratched ? (
              <>
                <Sparkles className="w-10 h-10 text-[#0B57D0] mb-3" />
                <div className="text-[16px] font-medium">
                  {activeCard.simulatedBadge}
                </div>
                <p className="text-[11px] text-[#5F6368] mt-1">
                  Simulated reward preview only — no monetary value.
                </p>
              </>
            ) : (
              <>
                <Gift className="w-12 h-12 mb-3" />
                <div className="text-[15px] font-medium">Tap to scratch</div>
                <div className="text-[11px] text-white/80 mt-1">
                  Simulated scratch card
                </div>
              </>
            )}
          </button>

          <div className="bg-white rounded-2xl p-4 text-center">
            <div className="text-[16px] font-normal text-[#202124]">
              Simulated Offer Preview
            </div>
            <div className="text-[12px] text-[#5F6368] mt-0.5">
              Demonstrates reward card interaction without real incentives
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
