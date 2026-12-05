"use client";

import { useEffect, useState } from "react";
import {
  ArrowLeft,
  CheckCircle2,
  Clock,
  Lock,
  PhoneCall,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  ShieldQuestion,
  Volume2,
} from "lucide-react";
import { usePayment } from "@/hooks/usePayment";
import { formatInr } from "@/lib/utils";

const VOICE_WARNINGS: Record<"en" | "kn" | "hi", { lang: string; text: string }> = {
  en: {
    lang: "en-IN",
    text: "Warning! High risk of UPI scam detected. Do not share your UPI PIN or continue this payment while on a phone call. Please cancel or dial 1930.",
  },
  kn: {
    lang: "kn-IN",
    text: "ಎಚ್ಚರಿಕೆ! ಈ ಯುಪಿಐ ಪಾವತಿಯಲ್ಲಿ ಹೆಚ್ಚಿನ ವಂಚನೆ ಅಪಾಯ ಕಂಡುಬಂದಿದೆ. ಫೋನ್ ಕರೆಯಲ್ಲಿ ಇರುವಾಗ ಹಣ ಕಳುಹಿಸಬೇಡಿ. ದಯವಿಟ್ಟು 1930 ಸಹಾಯವಾಣಿಗೆ ಕರೆ ಮಾಡಿ.",
  },
  hi: {
    lang: "hi-IN",
    text: "सावधान! इस यूपीआई भुगतान में धोखाधड़ी का उच्च जोखिम पाया गया है। फोन कॉल पर रहते हुए पिन दर्ज न करें या पैसे न भेजें। तुरंत 1930 हेल्पलाइन पर संपर्क करें।",
  },
};

export function RecipientRiskScreen() {
  const {
    session,
    cancelPayment,
    abortScamAndReset,
    proceedAfterCoolingOff,
    retryRiskCheck,
  } = usePayment();
  const [voiceLang, setVoiceLang] = useState<"en" | "kn" | "hi">("en");
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [aborting1930, setAborting1930] = useState(false);

  useEffect(() => {
    return () => {
      if (typeof window !== "undefined" && "speechSynthesis" in window) {
        window.speechSynthesis.cancel();
      }
    };
  }, []);

  const handleReadWarningAloud = (lang: "en" | "kn" | "hi" = voiceLang) => {
    if (typeof window === "undefined" || !("speechSynthesis" in window)) return;
    window.speechSynthesis.cancel();
    if (isSpeaking && lang === voiceLang) {
      setIsSpeaking(false);
      return;
    }
    const spec = VOICE_WARNINGS[lang];
    const utterance = new SpeechSynthesisUtterance(spec.text);
    utterance.lang = spec.lang;
    utterance.rate = 0.95;
    utterance.onend = () => setIsSpeaking(false);
    utterance.onerror = () => setIsSpeaking(false);
    setIsSpeaking(true);
    window.speechSynthesis.speak(utterance);
  };

  const assessment = session.riskAssessment;
  const recipient = session.selectedRecipient;
  if (!recipient) return null;

  const isUnavailable =
    session.machineState === "RISK_UNAVAILABLE" ||
    !assessment ||
    assessment.riskTier === "UNKNOWN";

  if (isUnavailable) {
    return (
      <div className="flex-1 flex flex-col justify-between bg-white px-5 py-4 min-h-0">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={cancelPayment}
            aria-label="Cancel payment"
            className="p-1 -ml-1 text-[#202124] cursor-pointer"
          >
            <ArrowLeft className="w-5 h-5" />
          </button>
          <span className="text-[16px] font-medium text-[#202124]">
            Payment safety check
          </span>
        </div>

        <div className="my-auto text-center space-y-3">
          <div className="w-16 h-16 rounded-full bg-[#FEF7E0] text-[#B7791F] flex items-center justify-center mx-auto">
            <ShieldQuestion className="w-8 h-8" />
          </div>
          <h2 className="text-[18px] font-medium text-[#202124]">
            Risk assessment unavailable. Please retry.
          </h2>
          <p className="text-[13px] text-[#5F6368] max-w-[280px] mx-auto leading-relaxed">
            We could not verify this recipient right now. Your money has not been transferred yet.
          </p>
        </div>

        <div className="space-y-2.5 pt-2">
          <button
            type="button"
            onClick={retryRiskCheck}
            className="w-full py-3 rounded-full bg-[#0B57D0] text-white text-[14px] font-medium flex items-center justify-center gap-2 hover:bg-[#0948B3] transition-colors cursor-pointer"
          >
            <RefreshCw className="w-4 h-4" />
            Retry safety check
          </button>
          <button
            type="button"
            onClick={cancelPayment}
            className="w-full py-3 rounded-full border border-[#DADCE0] text-[#202124] text-[14px] font-medium hover:bg-[#F5F7FB] transition-colors cursor-pointer"
          >
            Cancel payment
          </button>
          <p className="text-center text-[11px] text-[#5F6368] pt-1">
            Protected by VajraSense
          </p>
        </div>
      </div>
    );
  }

  const tier = assessment.riskTier;
  const scoreOutOf100 = Math.max(0, Math.min(100, Math.round(assessment.riskScore * 100)));
  const remaining = session.coolingOffRemaining;
  const isHigh = tier === "HIGH";
  const isMedium = tier === "MEDIUM";
  const canContinue = remaining <= 0;

  const cardTheme = isHigh
    ? {
        bg: "bg-[#FEF2F2]",
        border: "border-[#FECACA]",
        text: "text-[#DC2626]",
        bar: "bg-[#DC2626]",
        label: "HIGH RISK",
        Icon: ShieldAlert,
      }
    : isMedium
      ? {
          bg: "bg-[#FFFAEB]",
          border: "border-[#FDE68A]",
          text: "text-[#B7791F]",
          bar: "bg-[#B7791F]",
          label: "MEDIUM RISK",
          Icon: ShieldAlert,
        }
      : {
          bg: "bg-[#ECFDF3]",
          border: "border-[#A7F3D0]",
          text: "text-[#188038]",
          bar: "bg-[#188038]",
          label: "LOW RISK",
          Icon: ShieldCheck,
        };

  const reasons =
    assessment.humanReasons && assessment.humanReasons.length > 0
      ? assessment.humanReasons
      : [];

  return (
    <div className="flex-1 flex flex-col justify-between bg-white px-5 py-4 min-h-0 overflow-y-auto">
      {/* Top Section */}
      <div className="space-y-4">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={cancelPayment}
            aria-label="Go back"
            className="p-1 -ml-1 text-[#202124] cursor-pointer"
          >
            <ArrowLeft className="w-5 h-5" />
          </button>
          <h1 className="text-[16px] font-medium text-[#202124]">
            Payment safety check
          </h1>
        </div>

        <div className="flex flex-col items-center text-center pt-1 space-y-1">
          <div
            className="w-12 h-12 rounded-full flex items-center justify-center text-white text-[15px] font-semibold"
            style={{ backgroundColor: recipient.avatarColor }}
          >
            {recipient.initials}
          </div>
          <div className="text-[16px] font-medium text-[#202124] pt-1">
            {recipient.displayName}
          </div>
          <div className="text-[12px] text-[#5F6368]">
            {recipient.bankingName || recipient.vpa}
          </div>
          <div className="text-[24px] font-semibold text-[#202124] pt-0.5">
            {formatInr(session.amount)}
          </div>
        </div>

        {/* Risk Assessment Card */}
        <div className={`p-4 rounded-2xl border ${cardTheme.bg} ${cardTheme.border} space-y-3`}>
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <cardTheme.Icon className={`w-5 h-5 ${cardTheme.text}`} />
              <div>
                <div className={`text-[13px] font-semibold tracking-wide ${cardTheme.text}`}>
                  {cardTheme.label}
                </div>
                <div className="text-[11px] text-[#5F6368]">
                  Recipient risk assessment
                </div>
              </div>
            </div>
            <span className={`text-[18px] font-bold ${cardTheme.text}`}>
              {scoreOutOf100}
              <span className="text-[12px] font-medium">/100</span>
            </span>
          </div>

          <div className="w-full h-1.5 rounded-full bg-white/80 overflow-hidden">
            <div
              className={`h-full rounded-full transition-all duration-300 ${cardTheme.bar}`}
              style={{ width: `${Math.max(4, scoreOutOf100)}%` }}
            />
          </div>
        </div>

        <div className="space-y-1 pb-2 border-b border-[#DADCE0]/70">
          <div className="text-[14px] font-semibold text-[#202124]">
            {isHigh
              ? "High risk detected"
              : isMedium
                ? "Medium risk detected"
                : "Low risk detected"}
          </div>
          <p className="text-[12px] text-[#5F6368] leading-relaxed">
            {isHigh
              ? "This payment shows high-risk signals. Pause and confirm you know this recipient."
              : isMedium
                ? "Please verify the recipient details carefully before continuing."
                : "No significant risk indicators were identified in this assessment."}
          </p>
        </div>

        {/* Why this risk level? */}
        <div className="space-y-2">
          <h2 className="text-[13px] font-semibold text-[#202124]">
            Why this risk level?
          </h2>
          {reasons.length > 0 ? (
            <ul className="space-y-2">
              {reasons.map((reason, i) => (
                <li
                  key={i}
                  className="flex items-start gap-2 text-[12px] text-[#202124] leading-relaxed"
                >
                  {isHigh || isMedium ? (
                    <ShieldAlert className={`w-4 h-4 shrink-0 mt-0.5 ${cardTheme.text}`} />
                  ) : (
                    <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-[#188038]" />
                  )}
                  <span>{reason}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-[12px] text-[#5F6368]">
              Detailed explanation unavailable.
            </p>
          )}
        </div>

        {/* Cooling-off timer & vernacular voice rescue on HIGH risk */}
        {(isHigh || remaining > 0) && (
          <div className="space-y-2.5">
            <div className="p-3 rounded-2xl bg-[#F5F7FB] border border-[#DADCE0] flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <Clock
                  className={`w-5 h-5 ${
                    canContinue ? "text-[#188038]" : "text-[#DC2626]"
                  }`}
                />
                <div>
                  <div className="text-[13px] font-medium text-[#202124]">
                    {canContinue ? "Cooling-off complete" : "Cooling-off pause"}
                  </div>
                  <div className="text-[11px] text-[#5F6368]">
                    {canContinue
                      ? "You may now continue or cancel."
                      : "Wait for the timer before continuing."}
                  </div>
                </div>
              </div>
              <span
                className={`w-10 h-10 rounded-full flex items-center justify-center text-[13px] font-bold shrink-0 ${
                  canContinue
                    ? "bg-[#ECFDF3] text-[#188038]"
                    : "bg-[#FEF2F2] text-[#DC2626]"
                }`}
              >
                {remaining}s
              </span>
            </div>

            {isHigh && (
              <div className="p-3 rounded-2xl bg-[#FEF2F2] border border-[#FECACA] space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-semibold text-[#991B1B]">
                    Vernacular Voice Alert
                  </span>
                  <div className="flex items-center gap-1">
                    {(["en", "kn", "hi"] as const).map((code) => (
                      <button
                        key={code}
                        type="button"
                        onClick={() => {
                          setVoiceLang(code);
                          handleReadWarningAloud(code);
                        }}
                        className={`px-2 py-0.5 rounded-full text-[10px] font-semibold uppercase cursor-pointer border ${
                          voiceLang === code
                            ? "bg-[#DC2626] border-[#DC2626] text-white"
                            : "bg-white border-[#FECACA] text-[#991B1B]"
                        }`}
                      >
                        {code}
                      </button>
                    ))}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => handleReadWarningAloud(voiceLang)}
                  className="w-full py-2 px-3 rounded-xl bg-white hover:bg-[#FFF5F5] border border-[#FECACA] text-[#B91C1C] text-[12px] font-medium flex items-center justify-center gap-2 cursor-pointer"
                >
                  <Volume2 className="w-4 h-4 shrink-0" />
                  <span>
                    {isSpeaking
                      ? "Stop Voice Warning"
                      : "Read Warning Aloud (EN / KN / HI)"}
                  </span>
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Customer Actions & Footer */}
      <div className="space-y-2.5 pt-4 shrink-0">
        <div className="px-3 py-2 rounded-xl bg-[#F5F7FB] flex items-center gap-2 text-[11px] text-[#5F6368]">
          <Lock className="w-3.5 h-3.5 shrink-0" />
          <span>Your money has not been transferred yet.</span>
        </div>
        {isHigh && (
          <button
            type="button"
            disabled={aborting1930}
            onClick={async () => {
              if (aborting1930) return;
              setAborting1930(true);
              try {
                await abortScamAndReset();
              } finally {
                setAborting1930(false);
              }
            }}
            className="w-full py-3 rounded-full bg-[#DC2626] hover:bg-[#B91C1C] text-white text-[13px] font-semibold flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:opacity-60"
          >
            <PhoneCall className="w-4 h-4" />
            <span>
              {aborting1930
                ? "Alerting 1930 Helpline..."
                : "Cancel & Alert 1930 Helpline"}
            </span>
          </button>
        )}
        <button
          type="button"
          onClick={proceedAfterCoolingOff}
          disabled={!canContinue}
          className={`w-full py-3 rounded-full text-[14px] font-medium transition-colors ${
            canContinue
              ? "bg-[#0B57D0] text-white hover:bg-[#0948B3] cursor-pointer"
              : "bg-[#DADCE0] text-[#5F6368] cursor-not-allowed"
          }`}
        >
          {canContinue ? "Continue to payment" : `Continue in ${remaining}s`}
        </button>
        <button
          type="button"
          onClick={cancelPayment}
          className="w-full py-2 text-[#0B57D0] text-[13px] font-medium hover:underline cursor-pointer"
        >
          Cancel payment
        </button>
        <p className="text-center text-[11px] text-[#5F6368]">
          Protected by VajraSense
        </p>
      </div>
    </div>
  );
}
