"use client";

import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { abortScamPayment, getApiMode, ingestSettledTransaction } from "@/lib/api";
import {
  DEMO_BANKS,
  DEMO_USER,
  INITIAL_TRANSACTIONS,
} from "@/lib/mock-data";
import { assertTransition } from "@/lib/payment-machine";
import { derivePprt } from "@/lib/oprf";
import type { ApiMode } from "@/types/api";
import type {
  MobileScreenRoute,
  PaymentMachineState,
  PaymentSession,
} from "@/types/payment";
import type { DemoBankAccount, DemoRecipient, DemoTransaction } from "@/types/transaction";
import { useRiskScore } from "./useRiskScore";

interface PaymentContextValue {
  session: PaymentSession;
  transactions: DemoTransaction[];
  selectedTxDetail: DemoTransaction | null;
  apiMode: ApiMode;
  setApiMode: (mode: ApiMode) => void;
  navigateTo: (screen: MobileScreenRoute, tab?: "home" | "money" | "you") => void;
  selectRecipient: (recipient: DemoRecipient, openScreen?: "CONTACT" | "AMOUNT") => void;
  submitAmount: (amount: number, note: string) => void;
  openBankSheet: () => void;
  closeBankSheet: () => void;
  selectBank: (bank: DemoBankAccount) => void;
  initiatePrePinRiskCheck: () => Promise<void>;
  retryRiskCheck: () => Promise<void>;
  cancelPayment: () => void;
  abortScamAndReset: () => Promise<void>;
  proceedAfterCoolingOff: () => void;
  submitPin: (pin: string) => Promise<void>;
  openTransactionDetail: (tx: DemoTransaction) => void;
  startSelfTransfer: (fromBank: DemoBankAccount, toBank: DemoBankAccount) => void;
  resetFlowToHome: () => void;
  setActiveCall: (active: boolean) => void;
  inspectRecipientPrivacy: (vpa: string) => Promise<void>;
}

const INITIAL_SESSION: PaymentSession = {
  machineState: "HOME",
  activeScreen: "SPLASH",
  activeTab: "home",
  selectedRecipient: null,
  paymentSource: "upi_id",
  activeCall: false,
  amount: 0,
  note: "",
  selectedBank: DEMO_BANKS[0],
  selfTargetBank: null,
  isBankSheetOpen: false,
  cryptoTrace: null,
  riskAssessment: null,
  riskConfirmed: false,
  coolingOffRemaining: 0,
  coolingOffCompleted: false,
  pinError: null,
  lastTransaction: null,
  failureReason: null,
};

const PaymentContext = createContext<PaymentContextValue | null>(null);

function broadcastMockAuditEvent(detail: {
  eventType: "OPRF_EVAL" | "RISK_SCORE" | "TX_INGEST";
  pprtSnippet: string;
  detail: string;
  latencyMs?: number;
  tier?: "LOW" | "MEDIUM" | "HIGH" | "UNKNOWN";
}) {
  if (typeof BroadcastChannel === "undefined") return;
  const now = new Date();
  const timestamp =
    now.toTimeString().split(" ")[0] + `.${String(now.getMilliseconds()).padStart(3, "0")}`;
  const ch = new BroadcastChannel("vajrasense-phase1-mock-events");
  ch.postMessage({
    id: `bc-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    timestamp,
    isMock: true,
    ...detail,
  });
  ch.close();
}

export function PaymentProvider({ children }: { children: React.ReactNode }) {
  const [session, setSession] = useState<PaymentSession>(INITIAL_SESSION);
  const [transactions, setTransactions] = useState<DemoTransaction[]>(INITIAL_TRANSACTIONS);
  const [selectedTxDetail, setSelectedTxDetail] = useState<DemoTransaction | null>(null);
  const [apiMode, setApiMode] = useState<ApiMode>(() => getApiMode());
  const { evaluateRecipientRisk } = useRiskScore();
  const riskRequestSeqRef = useRef(0);
  const isSubmittingPinRef = useRef(false);
  const pendingTxIdRef = useRef<string | null>(null);

  // Splash screen auto-transition
  useEffect(() => {
    if (session.activeScreen !== "SPLASH") return;
    const timer = setTimeout(() => {
      setSession((prev) =>
        prev.activeScreen === "SPLASH" ? { ...prev, activeScreen: "HOME" } : prev
      );
    }, 1200);
    return () => clearTimeout(timer);
  }, [session.activeScreen]);

  // 10-second cooling-off countdown timer
  useEffect(() => {
    if (session.machineState !== "COOLING_OFF" || session.coolingOffRemaining <= 0) {
      return;
    }
    const timer = setInterval(() => {
      setSession((prev) => {
        if (prev.machineState !== "COOLING_OFF") return prev;
        const next = Math.max(0, prev.coolingOffRemaining - 1);
        return {
          ...prev,
          coolingOffRemaining: next,
          coolingOffCompleted: next === 0,
        };
      });
    }, 1000);
    return () => clearInterval(timer);
  }, [session.machineState, session.coolingOffRemaining]);

  const navigateTo = useCallback(
    (screen: MobileScreenRoute, tab?: "home" | "money" | "you") => {
      setSession((prev) => ({
        ...prev,
        activeScreen: screen,
        activeTab: tab ?? prev.activeTab,
        isBankSheetOpen: false,
        pinError: null,
      }));
    },
    []
  );

  const resetFlowToHome = useCallback(() => {
    setSession((prev) => ({
      ...INITIAL_SESSION,
      activeScreen: "HOME",
      activeTab: "home",
      selectedBank: prev.selectedBank,
    }));
  }, []);

  const setActiveCall = useCallback((active: boolean) => {
    setSession((prev) => ({
      ...prev,
      activeCall: active,
    }));
  }, []);

  const selectRecipient = useCallback(
    (recipient: DemoRecipient, openScreen: "CONTACT" | "AMOUNT" = "CONTACT") => {
      setSession((prev) => ({
        ...prev,
        machineState: "RECIPIENT_SELECTED",
        selectedRecipient: recipient,
        paymentSource: prev.activeScreen === "SCANNER" ? "qr" : "upi_id",
        selfTargetBank: null,
        amount: 0,
        note: "",
        riskAssessment: null,
        coolingOffRemaining: 0,
        coolingOffCompleted: false,
        activeScreen: openScreen,
        isBankSheetOpen: false,
      }));
    },
    []
  );

  const startSelfTransfer = useCallback(
    (fromBank: DemoBankAccount, toBank: DemoBankAccount) => {
      if (fromBank.id === toBank.id) return;
      const selfRecipient: DemoRecipient = {
        id: `self-${toBank.id}`,
        displayName: `${toBank.shortName} ••••${toBank.maskedLast4}`,
        bankingName: `${DEMO_USER.name} (Self Transfer)`,
        vpa: DEMO_USER.vpa,
        phone: DEMO_USER.phone,
        avatarColor: "#0B57D0",
        initials: "ST",
        category: "person",
        _mockRiskProfile: "SAFE",
      };
      setSession((prev) => ({
        ...prev,
        machineState: "RECIPIENT_SELECTED",
        selectedRecipient: selfRecipient,
        selectedBank: fromBank,
        selfTargetBank: toBank,
        amount: 0,
        note: "Self transfer",
        activeScreen: "AMOUNT",
      }));
    },
    []
  );

  const submitAmount = useCallback((amount: number, note: string) => {
    setSession((prev) => {
      if (
        prev.machineState === "RISK_CHECKING" ||
        prev.machineState === "PIN_ENTRY" ||
        prev.machineState === "PROCESSING"
      ) {
        return prev;
      }
      riskRequestSeqRef.current += 1;
      return {
        ...prev,
        machineState: assertTransition(prev.machineState, "AMOUNT_ENTERED"),
        amount,
        note,
        isBankSheetOpen: true,
        riskAssessment: null,
        riskConfirmed: false,
        coolingOffRemaining: 0,
        coolingOffCompleted: false,
      };
    });
  }, []);

  const openBankSheet = useCallback(() => {
    setSession((prev) => ({ ...prev, isBankSheetOpen: true }));
  }, []);

  const closeBankSheet = useCallback(() => {
    setSession((prev) => ({ ...prev, isBankSheetOpen: false }));
  }, []);

  const selectBank = useCallback((bank: DemoBankAccount) => {
    riskRequestSeqRef.current += 1;
    setSession((prev) => ({
      ...prev,
      selectedBank: bank,
      riskAssessment: null,
      coolingOffRemaining: 0,
      coolingOffCompleted: false,
    }));
  }, []);

  const runPrePinRiskCheck = useCallback(
    async (
      currentState: PaymentMachineState,
      recipient: DemoRecipient,
      amount: number,
      paymentSource: "qr" | "upi_id" = "upi_id",
      activeCall: boolean = false
    ) => {
      const requestSeq = ++riskRequestSeqRef.current;

      setSession((prev) => ({
        ...prev,
        machineState: assertTransition(currentState, "RISK_CHECKING"),
        isBankSheetOpen: false,
        pinError: null,
      }));

      const result = await evaluateRecipientRisk({
        srcVpa: DEMO_USER.vpa,
        dstVpa: recipient.vpa,
        amount,
        mode: apiMode,
        context: {
          first_time_payee: true,
          source: paymentSource,
          active_call: activeCall,
        },
      });

      // Discard stale responses if user changed recipient/amount/bank or cancelled
      if (requestSeq !== riskRequestSeqRef.current) {
        return;
      }

      broadcastMockAuditEvent({
        eventType: "OPRF_EVAL",
        pprtSnippet: result.trace.derivedPprt
          ? `pprt_${result.trace.derivedPprt.slice(0, 12)}...`
          : "oprf_unavailable",
        detail: `Pre-PIN OPRF blinding completed (${result.trace.mode})`,
        latencyMs: result.trace.oprfLatencyMs ?? undefined,
      });

      if (result.isUnavailable || result.assessment.riskTier === "UNKNOWN") {
        setSession((prev) => ({
          ...prev,
          machineState: assertTransition(prev.machineState, "RISK_UNAVAILABLE"),
          cryptoTrace: result.trace,
          riskAssessment: result.assessment,
          riskConfirmed: false,
          activeScreen: "RISK_REVIEW",
        }));
        return;
      }

      broadcastMockAuditEvent({
        eventType: "RISK_SCORE",
        pprtSnippet: `pprt_${result.assessment.dstPprt.slice(0, 12)}...`,
        detail: `Pre-PIN score ${result.assessment.riskScore.toFixed(2)} (${result.assessment.riskTier})`,
        latencyMs: result.assessment.latencyMs,
        tier: result.assessment.riskTier,
      });

      if (result.assessment.riskTier === "HIGH") {
        const coolSeconds = Math.max(10, result.assessment.coolingOffSeconds || 10);
        setSession((prev) => {
          const reviewState = assertTransition(prev.machineState, "RISK_REVIEW");
          const coolState = assertTransition(reviewState, "COOLING_OFF");
          return {
            ...prev,
            machineState: coolState,
            cryptoTrace: result.trace,
            riskAssessment: result.assessment,
            riskConfirmed: false,
            coolingOffRemaining: coolSeconds,
            coolingOffCompleted: false,
            activeScreen: "RISK_REVIEW",
          };
        });
        return;
      }

      if (result.assessment.riskTier === "MEDIUM") {
        const coolSeconds = result.assessment.coolingOffSeconds || 0;
        setSession((prev) => {
          const reviewState = assertTransition(prev.machineState, "RISK_REVIEW");
          const nextState =
            coolSeconds > 0 ? assertTransition(reviewState, "COOLING_OFF") : reviewState;
          return {
            ...prev,
            machineState: nextState,
            cryptoTrace: result.trace,
            riskAssessment: result.assessment,
            riskConfirmed: false,
            coolingOffRemaining: coolSeconds,
            coolingOffCompleted: coolSeconds <= 0,
            activeScreen: "RISK_REVIEW",
          };
        });
        return;
      }

      // Low risk: require explicit customer review on RecipientRiskScreen before PIN_ENTRY
      setSession((prev) => ({
        ...prev,
        machineState: assertTransition(prev.machineState, "RISK_REVIEW"),
        cryptoTrace: result.trace,
        riskAssessment: result.assessment,
        riskConfirmed: false,
        coolingOffRemaining: 0,
        coolingOffCompleted: true,
        activeScreen: "RISK_REVIEW",
      }));
    },
    [apiMode, evaluateRecipientRisk]
  );

  const initiatePrePinRiskCheck = useCallback(async () => {
    if (!session.selectedRecipient || session.amount <= 0) return;
    const bankState = assertTransition(session.machineState, "BANK_SELECTED");
    await runPrePinRiskCheck(
      bankState,
      session.selectedRecipient,
      session.amount,
      session.paymentSource,
      session.activeCall
    );
  }, [runPrePinRiskCheck, session.activeCall, session.amount, session.machineState, session.paymentSource, session.selectedRecipient]);

  const retryRiskCheck = useCallback(async () => {
    if (!session.selectedRecipient || session.amount <= 0) return;
    await runPrePinRiskCheck(
      session.machineState,
      session.selectedRecipient,
      session.amount,
      session.paymentSource,
      session.activeCall
    );
  }, [runPrePinRiskCheck, session.activeCall, session.amount, session.machineState, session.paymentSource, session.selectedRecipient]);

  const cancelPayment = useCallback(() => {
    // Invalidate any in-flight risk requests and pending tx ID; cancelled payments NEVER ingest
    riskRequestSeqRef.current += 1;
    isSubmittingPinRef.current = false;
    pendingTxIdRef.current = null;
    setSession((prev) => {
      const nextState =
        prev.machineState === "HOME" || prev.machineState === "CANCELLED"
          ? "CANCELLED"
          : assertTransition(prev.machineState, "CANCELLED");
      return {
        ...prev,
        machineState: nextState,
        activeScreen: "HOME",
        activeTab: "home",
        isBankSheetOpen: false,
        coolingOffRemaining: 0,
      };
    });
  }, []);

  const abortScamAndReset = useCallback(async () => {
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }
    try {
      const dstPprt =
        session.cryptoTrace?.derivedPprt ||
        session.riskAssessment?.dstPprt ||
        (session.selectedRecipient
          ? (await derivePprt(session.selectedRecipient.vpa, apiMode)).pprt
          : undefined);
      const { pprt: srcPprt } = await derivePprt(DEMO_USER.vpa, apiMode);
      await abortScamPayment(
        {
          src_pprt: srcPprt,
          dst_pprt: dstPprt,
          payee: session.selectedRecipient?.vpa,
          amount: session.amount,
          risk_score: session.riskAssessment?.riskScore,
          risk_tier: session.riskAssessment?.riskTier ?? "HIGH",
          active_call: session.activeCall,
          reasons: session.riskAssessment?.reasonCodes ?? [],
        },
        apiMode
      );
      broadcastMockAuditEvent({
        eventType: "RISK_SCORE",
        pprtSnippet: dstPprt ? `pprt_${dstPprt.slice(0, 12)}...` : "1930_rescue",
        detail: `1930 Helpline rescue aborted ₹${session.amount} suspicious payment`,
        tier: "HIGH",
      });
    } catch {
      // Never block victim rescue reset if network fails
    } finally {
      cancelPayment();
    }
  }, [
    apiMode,
    cancelPayment,
    session.activeCall,
    session.amount,
    session.cryptoTrace?.derivedPprt,
    session.riskAssessment,
    session.selectedRecipient,
  ]);

  const proceedAfterCoolingOff = useCallback(() => {
    setSession((prev) => {
      if (
        !prev.riskAssessment ||
        prev.riskAssessment.riskTier === "UNKNOWN" ||
        prev.coolingOffRemaining > 0
      ) {
        return prev;
      }
      if (prev.machineState !== "RISK_REVIEW" && prev.machineState !== "COOLING_OFF") {
        return prev;
      }
      return {
        ...prev,
        riskConfirmed: true,
        machineState: assertTransition(prev.machineState, "PIN_ENTRY"),
        activeScreen: "PIN",
      };
    });
  }, []);

  const submitPin = useCallback(
    async (pin: string) => {
      if (isSubmittingPinRef.current) return;
      if (pin !== DEMO_USER.simulationPin) {
        setSession((prev) => ({
          ...prev,
          pinError: `Incorrect simulation PIN. Use test PIN ${DEMO_USER.simulationPin}.`,
        }));
        return;
      }

      if (!session.selectedRecipient) return;
      isSubmittingPinRef.current = true;

      setSession((prev) => ({
        ...prev,
        machineState: assertTransition(prev.machineState, "PROCESSING"),
        activeScreen: "PROCESSING",
        pinError: null,
      }));

      if (!pendingTxIdRef.current) {
        pendingTxIdRef.current = `SIM-${Math.floor(1000000000 + Math.random() * 8999999999)}`;
      }
      const txRef = pendingTxIdRef.current;
      const googleTxId = `VSIM${Math.random().toString(36).slice(2, 12).toUpperCase()}`;
      const ts = Math.floor(Date.now() / 1000);

      try {
        if (session.cryptoTrace?.derivedPprt) {
          const { pprt: srcPprt } = await derivePprt(DEMO_USER.vpa, apiMode);
          const prePinRisk = session.riskAssessment;
          await ingestSettledTransaction(
            {
              tx_id: txRef,
              src_pprt: srcPprt,
              dst_pprt: session.cryptoTrace.derivedPprt,
              amount: session.amount,
              ts,
              ...(prePinRisk && prePinRisk.riskTier !== "UNKNOWN"
                ? {
                    risk_score: prePinRisk.riskScore,
                    risk_tier: prePinRisk.riskTier,
                    reasons: prePinRisk.reasonCodes,
                  }
                : {}),
              context: {
                first_time_payee: true,
                source: session.paymentSource,
                active_call: session.activeCall,
              },
            },
            apiMode
          );
          broadcastMockAuditEvent({
            eventType: "TX_INGEST",
            pprtSnippet: `pprt_${session.cryptoTrace.derivedPprt.slice(0, 12)}...`,
            detail: `Simulated tx ${txRef} ingested (₹${session.amount})`,
            tier: prePinRisk?.riskTier,
          });
        }

        await new Promise((r) => setTimeout(r, 1100));

        const now = new Date();
        const dateLabel = now.toLocaleDateString("en-GB", {
          day: "2-digit",
          month: "short",
          year: "numeric",
        });
        const timeLabel = now
          .toLocaleTimeString("en-US", {
            hour: "numeric",
            minute: "2-digit",
            hour12: true,
          })
          .toLowerCase();

        const completedTx: DemoTransaction = {
          id: `tx-${Date.now()}`,
          txRef,
          googleTxId,
          recipientId: session.selectedRecipient.id,
          recipientName: session.selectedRecipient.displayName,
          recipientVpa: session.selectedRecipient.vpa,
          recipientBankLabel: session.selfTargetBank
            ? `${session.selfTargetBank.shortName} ••••${session.selfTargetBank.maskedLast4}`
            : "Bank ••••3212",
          fromBankLabel: `${session.selectedBank.shortName} ••••${session.selectedBank.maskedLast4}`,
          amount: session.amount,
          direction: session.selfTargetBank ? "SELF" : "SENT",
          status: "Completed",
          dateLabel,
          timeLabel,
          timestamp: ts,
          note: session.note || undefined,
          riskTierAtCheck: session.riskAssessment?.riskTier ?? "LOW",
          isSimulated: true,
        };

        setTransactions((prev) => [completedTx, ...prev]);
        pendingTxIdRef.current = null;
        isSubmittingPinRef.current = false;
        setSession((prev) => ({
          ...prev,
          machineState: assertTransition(prev.machineState, "SUCCESS"),
          lastTransaction: completedTx,
          activeScreen: "SUCCESS",
        }));
      } catch (err) {
        isSubmittingPinRef.current = false;
        setSession((prev) => ({
          ...prev,
          machineState: assertTransition(prev.machineState, "FAILED"),
          failureReason:
            err instanceof Error
              ? err.message
              : "Transaction ingestion failed in live mode.",
          activeScreen: "RISK_WARNING",
        }));
      }
    },
    [
      apiMode,
      session.activeCall,
      session.amount,
      session.cryptoTrace,
      session.note,
      session.paymentSource,
      session.riskAssessment,
      session.selectedBank,
      session.selectedRecipient,
      session.selfTargetBank,
    ]
  );

  const openTransactionDetail = useCallback((tx: DemoTransaction) => {
    setSelectedTxDetail(tx);
    setSession((prev) => ({
      ...prev,
      activeScreen: "TX_DETAILS",
    }));
  }, []);

  const inspectRecipientPrivacy = useCallback(
    async (vpa: string) => {
      try {
        const { trace } = await derivePprt(vpa, apiMode);
        setSession((prev) => ({
          ...prev,
          cryptoTrace: trace,
        }));
      } catch (err) {
        setSession((prev) => ({
          ...prev,
          cryptoTrace: {
            rawVpa: vpa,
            normalizedVpa: vpa.trim().toLowerCase(),
            blindedElement: "",
            evaluatedElement: null,
            derivedPprt: null,
            oprfLatencyMs: null,
            mode: apiMode === "live" ? "live-rfc9497" : "mock-local",
            status: "ERROR",
            protocolNotes: err instanceof Error ? err.message : "OPRF evaluation failed.",
          },
        }));
      }
    },
    [apiMode]
  );

  return (
    <PaymentContext.Provider
      value={{
        session,
        transactions,
        selectedTxDetail,
        apiMode,
        setApiMode,
        navigateTo,
        selectRecipient,
        submitAmount,
        openBankSheet,
        closeBankSheet,
        selectBank,
        initiatePrePinRiskCheck,
        retryRiskCheck,
        cancelPayment,
        abortScamAndReset,
        proceedAfterCoolingOff,
        submitPin,
        openTransactionDetail,
        startSelfTransfer,
        resetFlowToHome,
        setActiveCall,
        inspectRecipientPrivacy,
      }}
    >
      {children}
    </PaymentContext.Provider>
  );
}

export function usePayment() {
  const ctx = useContext(PaymentContext);
  if (!ctx) {
    throw new Error("usePayment must be used inside PaymentProvider");
  }
  return ctx;
}
