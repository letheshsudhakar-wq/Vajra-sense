"use client";

import { AnimatePresence, motion } from "framer-motion";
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
  const { session } = usePayment();
  const { status: healthStatus } = useBackendHealth();
  const screen = session.activeScreen;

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
