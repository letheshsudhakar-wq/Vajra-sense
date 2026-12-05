"use client";

import { useEffect, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { fetchCascadeMode, setCascadeMode } from "@/lib/api";
import { PaymentProvider, usePayment } from "@/hooks/usePayment";
import { useBackendHealth } from "@/hooks/useBackendHealth";
import { PhoneShell } from "@/components/mobile/PhoneShell";
import { SplashScreen } from "@/components/mobile/SplashScreen";
import { HomeScreen } from "@/components/mobile/HomeScreen";
import { SearchScreen } from "@/components/mobile/SearchScreen";
import { ContactScreen } from "@/components/mobile/ContactScreen";
import { AmountScreen } from "@/components/mobile/AmountScreen";
import { BankTransfer } from "@/components/mobile/BankTransfer";
import { QRScanner } from "@/components/mobile/QRScanner";
import { MyQRCode } from "@/components/mobile/MyQRCode";
import { MoneyScreen } from "@/components/mobile/MoneyScreen";
import { ProfileScreen } from "@/components/mobile/ProfileScreen";
import { BillsScreen } from "@/components/mobile/BillsScreen";
import { RewardsScreen } from "@/components/mobile/RewardsScreen";
import { TransactionHistory } from "@/components/mobile/TransactionHistory";
import { TransactionDetails } from "@/components/mobile/TransactionDetails";
import { RecipientRiskScreen } from "@/components/mobile/RecipientRiskScreen";
import { RiskWarning } from "@/components/mobile/RiskWarning";
import { PinScreen } from "@/components/mobile/PinScreen";
import { ProcessingScreen } from "@/components/mobile/ProcessingScreen";
import { SuccessScreen } from "@/components/mobile/SuccessScreen";

function MobileRouter() {
  const { session, apiMode, setActiveCall } = usePayment();
  const { status: healthStatus, health } = useBackendHealth();
  const [cascadeEnabled, setCascadeEnabled] = useState(false);
  const [togglingCascade, setTogglingCascade] = useState(false);
  const screen = session.activeScreen;

  useEffect(() => {
    if (typeof health?.cascade_enabled === "boolean") {
      setCascadeEnabled(health.cascade_enabled);
    }
  }, [health?.cascade_enabled]);

  useEffect(() => {
    if (apiMode !== "live") return;
    let active = true;
    void fetchCascadeMode("live")
      .then((res) => {
        if (active) setCascadeEnabled(Boolean(res.cascade_enabled));
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [apiMode]);

  const handleToggleCascade = async () => {
    if (togglingCascade) return;
    const target = !cascadeEnabled;
    setTogglingCascade(true);
    setCascadeEnabled(target);
    try {
      const res = await setCascadeMode(target, apiMode);
      setCascadeEnabled(Boolean(res.cascade_enabled));
    } catch {
      setCascadeEnabled(!target);
    } finally {
      setTogglingCascade(false);
    }
  };

  const renderScreen = () => {
    switch (screen) {
      case "SPLASH":
        return <SplashScreen />;
      case "HOME":
        return <HomeScreen />;
      case "SEARCH":
        return <SearchScreen mode="SEARCH" />;
      case "PAY_ANYONE":
        return <SearchScreen mode="PAY_ANYONE" />;
      case "CONTACT":
        return <ContactScreen />;
      case "AMOUNT":
        return <AmountScreen />;
      case "BANK_TRANSFER":
        return <BankTransfer />;
      case "SCANNER":
        return <QRScanner />;
      case "MY_QR":
        return <MyQRCode />;
      case "MONEY":
        return <MoneyScreen />;
      case "YOU":
        return <ProfileScreen />;
      case "BILLS":
        return <BillsScreen />;
      case "REWARDS":
        return <RewardsScreen />;
      case "HISTORY":
        return <TransactionHistory />;
      case "TX_DETAILS":
        return <TransactionDetails />;
      case "RISK_REVIEW":
        return <RecipientRiskScreen />;
      case "RISK_WARNING":
        return <RiskWarning />;
      case "PIN":
        return <PinScreen />;
      case "PROCESSING":
        return <ProcessingScreen />;
      case "SUCCESS":
        return <SuccessScreen />;
      default:
        return <HomeScreen />;
    }
  };

  return (
    <PhoneShell darkStatusBar={screen === "SCANNER"}>
      <div className="px-3 py-1 bg-[#111113] text-[#A1A1AA] text-[10px] flex items-center justify-between gap-2 border-b border-white/10 shrink-0">
        <span className="truncate">VajraSense Demo Controls</span>
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => setActiveCall(!session.activeCall)}
            className={`px-2 py-0.5 rounded-full border text-[10px] font-medium transition-colors cursor-pointer ${
              session.activeCall
                ? "bg-[#F59E0B]/20 border-[#F59E0B]/60 text-[#FCD34D]"
                : "bg-[#18181B] border-[#27272A] text-[#A1A1AA]"
            }`}
          >
            On Call: {session.activeCall ? "ON" : "OFF"}
          </button>
          <button
            type="button"
            disabled={togglingCascade}
            onClick={() => void handleToggleCascade()}
            className={`px-2 py-0.5 rounded-full border text-[10px] font-medium transition-colors cursor-pointer disabled:opacity-50 ${
              cascadeEnabled
                ? "bg-[#EF4444]/20 border-[#EF4444]/60 text-[#FCA5A5]"
                : "bg-[#18181B] border-[#27272A] text-[#A1A1AA]"
            }`}
          >
            Cascade: {cascadeEnabled ? "ON" : "OFF"}
          </button>
        </div>
      </div>
      {healthStatus === "waking" && (
        <div className="px-3 py-1 bg-[#18181B] text-[#FAFAFA] text-[11px] flex items-center justify-center gap-2 border-b border-white/10">
          <span className="w-1.5 h-1.5 rounded-full bg-amber-400 animate-pulse" />
          <span>Waking up live backend...</span>
        </div>
      )}
      <AnimatePresence mode="wait" initial={false}>
        <motion.div
          key={screen}
          initial={{ opacity: 0.92, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0.92 }}
          transition={{ duration: 0.16, ease: "easeOut" }}
          className="flex-1 min-h-0 flex flex-col"
        >
          {renderScreen()}
        </motion.div>
      </AnimatePresence>
    </PhoneShell>
  );
}

export default function MobileAppPage() {
  return (
    <PaymentProvider>
      <MobileRouter />
    </PaymentProvider>
  );
}
