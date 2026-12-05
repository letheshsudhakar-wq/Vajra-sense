"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Download, ArrowRight, Share, Smartphone } from "lucide-react";

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

export default function JudgeAccessPage() {
  const [deferredPrompt, setDeferredPrompt] =
    useState<BeforeInstallPromptEvent | null>(null);
  const [isInstalled, setIsInstalled] = useState(() => {
    if (typeof window === "undefined") return false;
    return (
      window.matchMedia("(display-mode: standalone)").matches ||
      (window.navigator as Navigator & { standalone?: boolean }).standalone === true
    );
  });
  const [isIos] = useState(() => {
    if (typeof window === "undefined") return false;
    const ua = window.navigator.userAgent;
    return /iPad|iPhone|iPod/.test(ua) && !(window as Window & { MSStream?: unknown }).MSStream;
  });
  const [showInstructions, setShowInstructions] = useState(false);

  useEffect(() => {
    if (typeof window === "undefined") return;

    const onBeforeInstall = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
    };
    const onAppInstalled = () => {
      setIsInstalled(true);
      setDeferredPrompt(null);
    };

    window.addEventListener("beforeinstallprompt", onBeforeInstall);
    window.addEventListener("appinstalled", onAppInstalled);

    return () => {
      window.removeEventListener("beforeinstallprompt", onBeforeInstall);
      window.removeEventListener("appinstalled", onAppInstalled);
    };
  }, []);

  const handleInstall = async () => {
    if (deferredPrompt) {
      await deferredPrompt.prompt();
      const choice = await deferredPrompt.userChoice;
      if (choice.outcome === "accepted") {
        setDeferredPrompt(null);
      }
      return;
    }
    setShowInstructions((v) => !v);
  };

  return (
    <main className="min-h-screen bg-[#FFFFFF] text-[#202124] flex flex-col items-center justify-center px-6 py-10">
      <div className="w-full max-w-sm space-y-6 text-center">
        {/* VajraSense Logo */}
        <div className="flex flex-col items-center space-y-3">
          <div className="w-16 h-16 rounded-2xl bg-[#09090B] text-white flex items-center justify-center text-2xl font-bold shadow-sm">
            V
          </div>
          <div>
            <h1 className="text-2xl font-semibold tracking-tight text-[#202124]">
              VajraSense
            </h1>
            <p className="text-xs text-[#5F6368] mt-1">
              Privacy-Preserving Pre-PIN UPI Fraud Intelligence
            </p>
          </div>
        </div>

        <div className="p-4 rounded-2xl bg-[#F5F7FB] border border-[#DADCE0] text-left space-y-1.5">
          <div className="flex items-center gap-2 text-xs font-medium text-[#202124]">
            <Smartphone className="w-4 h-4 text-[#0B57D0]" />
            <span>Judge Access</span>
          </div>
          <p className="text-xs text-[#5F6368] leading-relaxed">
            Install VajraSense on your home screen for the full-screen mobile experience, or continue directly in your browser.
          </p>
        </div>

        <div className="space-y-3">
          {!isInstalled && (
            <button
              type="button"
              onClick={handleInstall}
              className="w-full py-3.5 px-5 rounded-full bg-[#09090B] text-white text-sm font-medium inline-flex items-center justify-center gap-2 hover:bg-[#18181B] transition-colors cursor-pointer"
            >
              {isIos ? <Share className="w-4 h-4" /> : <Download className="w-4 h-4" />}
              Download &amp; Install App
            </button>
          )}

          {showInstructions && !isInstalled && (
            <div className="p-3.5 rounded-xl bg-[#09090B] text-white text-xs text-left leading-relaxed border border-[#27272A]">
              {isIos ? (
                <>
                  In Safari, tap the <span className="font-semibold">Share</span> button at the bottom of your screen, then select{" "}
                  <span className="font-semibold">Add to Home Screen</span>.
                </>
              ) : (
                <>
                  Open your browser menu (⋮) and select{" "}
                  <span className="font-semibold">Install app</span> or{" "}
                  <span className="font-semibold">Add to Home screen</span>.
                </>
              )}
            </div>
          )}

          <Link
            href="/app"
            className="w-full py-3.5 px-5 rounded-full bg-[#0B57D0] text-white text-sm font-medium inline-flex items-center justify-center gap-2 hover:bg-[#0948B3] transition-colors"
          >
            Continue without installing
            <ArrowRight className="w-4 h-4" />
          </Link>
        </div>

        <p className="text-[11px] text-[#5F6368]">
          Simulation mode only — no real banking credentials or transfers.
        </p>
      </div>
    </main>
  );
}
