"use client";

import {
  QrCode,
  Landmark,
  CreditCard,
  Zap,
  RefreshCw,
  Users,
  Settings,
  Shield,
  HelpCircle,
  Globe,
  ChevronRight,
  Award,
  CheckCircle2,
  MoreVertical,
} from "lucide-react";
import { DEMO_USER } from "@/lib/mock-data";
import { usePayment } from "@/hooks/usePayment";
import { Avatar } from "@/components/shared/Avatar";

export function ProfileScreen() {
  const { navigateTo } = usePayment();

  return (
    <div className="flex-1 overflow-y-auto phone-scroll bg-white">
      {/* Pastel Profile Banner matching You.png */}
      <div className="bg-gradient-to-b from-[#EDF7ED] to-[#F5F9F0] px-5 pt-4 pb-5 relative">
        <div className="flex justify-end mb-2">
          <MoreVertical className="w-5 h-5 text-[#5F6368]" />
        </div>
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-[22px] font-normal text-[#202124]">
              {DEMO_USER.name}
            </h1>
            <div className="text-[12px] text-[#5F6368] mt-1">UPI ID:</div>
            <div className="text-[13px] font-medium text-[#202124]">
              {DEMO_USER.vpa}
            </div>
            <div className="flex items-center gap-2 mt-2">
              <span className="text-[12px] text-[#202124]">
                {DEMO_USER.shortPhone}
              </span>
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#D3E3FD] text-[#0B57D0] text-[10px] font-medium">
                <CheckCircle2 className="w-3 h-3" />
                Demo ID
              </span>
            </div>
          </div>

          <button
            type="button"
            onClick={() => navigateTo("MY_QR")}
            className="relative cursor-pointer"
            aria-label="Open my QR code"
          >
            <Avatar initials={DEMO_USER.initials} color="#0B57D0" size="xl" />
            <span className="absolute -bottom-1 -right-1 w-7 h-7 rounded-full bg-white border border-[#DADCE0] flex items-center justify-center shadow-xs">
              <QrCode className="w-3.5 h-3.5 text-[#202124]" />
            </span>
          </button>
        </div>
      </div>

      <div className="px-4 py-4 space-y-5">
        {/* Rewards & Referrals pills */}
        <div className="grid grid-cols-2 gap-3">
          <button
            type="button"
            onClick={() => navigateTo("REWARDS")}
            className="px-3.5 py-2.5 rounded-full bg-[#FEF7E0] flex items-center gap-2.5 text-left cursor-pointer"
          >
            <Award className="w-5 h-5 text-[#B06000]" />
            <div>
              <div className="text-[14px] font-medium text-[#202124]">₹400</div>
              <div className="text-[10px] text-[#5F6368]">Demo rewards</div>
            </div>
          </button>
          <button
            type="button"
            onClick={() => navigateTo("REWARDS")}
            className="px-3.5 py-2.5 rounded-full bg-[#E3F4FD] flex items-center gap-2.5 text-left cursor-pointer"
          >
            <Users className="w-5 h-5 text-[#0B57D0]" />
            <div>
              <div className="text-[14px] font-medium text-[#202124]">Demo ₹200</div>
              <div className="text-[10px] text-[#5F6368]">Simulated referrals</div>
            </div>
          </button>
        </div>

        {/* Payment methods card */}
        <div className="p-4 rounded-2xl bg-[#F5F7FB]">
          <button
            type="button"
            onClick={() => navigateTo("MONEY", "money")}
            className="w-full flex items-center justify-between mb-4 cursor-pointer"
          >
            <span className="text-[14px] font-medium text-[#202124]">
              Payment methods (Simulation) 2/3
            </span>
            <ChevronRight className="w-4 h-4 text-[#5F6368]" />
          </button>

          <div className="grid grid-cols-3 gap-2 text-center">
            <button
              type="button"
              onClick={() => navigateTo("MONEY", "money")}
              className="flex flex-col items-center gap-1 cursor-pointer"
            >
              <div className="w-11 h-11 rounded-full bg-white flex items-center justify-center text-[#0B57D0]">
                <Landmark className="w-5 h-5" />
              </div>
              <span className="text-[12px] text-[#202124]">Bank account</span>
              <span className="text-[10px] text-[#5F6368]">3 demo accounts</span>
            </button>

            <button
              type="button"
              onClick={() => navigateTo("MONEY", "money")}
              className="flex flex-col items-center gap-1 cursor-pointer"
            >
              <div className="w-11 h-11 rounded-full border border-dashed border-[#0B57D0] bg-[#D3E3FD]/50 flex items-center justify-center text-[#0B57D0]">
                <CreditCard className="w-5 h-5" />
              </div>
              <span className="text-[12px] text-[#202124]">RuPay card</span>
              <span className="text-[10px] text-[#5F6368]">Demo only</span>
            </button>

            <button
              type="button"
              onClick={() => navigateTo("MONEY", "money")}
              className="flex flex-col items-center gap-1 cursor-pointer"
            >
              <div className="w-11 h-11 rounded-full bg-white flex items-center justify-center text-[#0B57D0]">
                <Zap className="w-5 h-5" />
              </div>
              <span className="text-[12px] text-[#202124]">UPI Lite</span>
              <span className="text-[10px] text-[#B06000]">Balance: 200</span>
            </button>
          </div>
        </div>

        {/* Settings & Privacy Items */}
        <div className="space-y-1">
          <button
            type="button"
            onClick={() => navigateTo("MY_QR")}
            className="w-full py-3 flex items-center gap-3.5 text-left hover:bg-[#F5F7FB] rounded-xl px-1 cursor-pointer"
          >
            <QrCode className="w-5 h-5 text-[#0B57D0]" />
            <div>
              <div className="text-[14px] text-[#202124]">Your QR code</div>
              <div className="text-[11px] text-[#5F6368]">
                Simulation-only QR identifier
              </div>
            </div>
          </button>

          <button
            type="button"
            onClick={() => navigateTo("HISTORY")}
            className="w-full py-3 flex items-center gap-3.5 text-left hover:bg-[#F5F7FB] rounded-xl px-1 cursor-pointer"
          >
            <RefreshCw className="w-5 h-5 text-[#0B57D0]" />
            <div>
              <div className="text-[14px] text-[#202124]">Autopay &amp; history</div>
              <div className="text-[11px] text-[#5F6368]">
                View simulated ledger entries
              </div>
            </div>
          </button>

          <div className="py-3 flex items-center gap-3.5 px-1">
            <Shield className="w-5 h-5 text-[#188038]" />
            <div>
              <div className="text-[14px] text-[#202124]">
                DPDP Cryptographic Privacy
              </div>
              <div className="text-[11px] text-[#5F6368]">
                Raw VPAs stay on device; only OPRF blinded points leave device
              </div>
            </div>
          </div>

          <div className="py-3 flex items-center gap-3.5 px-1">
            <Settings className="w-5 h-5 text-[#0B57D0]" />
            <div className="text-[14px] text-[#202124]">Settings (Simulation)</div>
          </div>

          <div className="py-3 flex items-center gap-3.5 px-1">
            <HelpCircle className="w-5 h-5 text-[#0B57D0]" />
            <div className="text-[14px] text-[#202124]">Get help</div>
          </div>

          <div className="py-3 flex items-center gap-3.5 px-1">
            <Globe className="w-5 h-5 text-[#0B57D0]" />
            <div>
              <div className="text-[14px] text-[#202124]">Language</div>
              <div className="text-[11px] text-[#5F6368]">English</div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
