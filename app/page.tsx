import Link from "next/link";
import { ShieldCheck, Smartphone, Activity, ArrowRight, Lock } from "lucide-react";
import { getApiMode } from "@/lib/api";
import { InstallButton } from "@/components/pwa/InstallButton";

export default function LandingPage() {
  const apiMode = getApiMode();
  const modeLabel = apiMode === "live" ? "Live Mode" : "Mock Mode";

  return (
    <main className="min-h-screen bg-[#F5F7FB] text-[#202124] flex flex-col justify-between px-6 py-10">
      <div className="max-w-5xl w-full mx-auto">
        <header className="flex items-center justify-between mb-12">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-[#0B57D0] flex items-center justify-center text-white font-bold text-lg">
              V
            </div>
            <div>
              <h1 className="text-lg font-medium tracking-tight text-[#202124]">
                VajraSense
              </h1>
              <p className="text-xs text-[#5F6368]">
                Pre-PIN UPI Fraud Intelligence
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2.5">
            <InstallButton />
            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-medium bg-[#D3E3FD] text-[#0B57D0]">
              <Lock className="w-3.5 h-3.5" />
              Pseudonymous risk processing
            </span>
          </div>
        </header>

        <section className="mb-10">
          <h2 className="text-3xl sm:text-4xl font-medium tracking-tight text-[#202124] mb-3">
            Privacy-Preserving Pre-PIN UPI Mule Detection
          </h2>
          <p className="text-base text-[#5F6368] max-w-2xl leading-relaxed">
            Explore the dual-view prototype: a familiar Indian UPI payment simulation on mobile
            paired with the real-time Fraud Intelligence Command Centre.
          </p>
        </section>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          <Link
            href="/app"
            className="group bg-white border border-[#DADCE0] rounded-2xl p-6 hover:border-[#0B57D0] transition-colors flex flex-col justify-between"
          >
            <div>
              <div className="w-12 h-12 rounded-2xl bg-[#D3E3FD] text-[#0B57D0] flex items-center justify-center mb-4">
                <Smartphone className="w-6 h-6" />
              </div>
              <div className="flex items-center justify-between mb-2">
                <span className="text-xs font-medium uppercase tracking-wider text-[#0B57D0]">
                  View A • /app
                </span>
                <span className="text-xs px-2.5 py-0.5 rounded-full bg-[#F5F7FB] text-[#5F6368] border border-[#DADCE0]">
                  Payment Simulation
                </span>
              </div>
              <h3 className="text-xl font-medium text-[#202124] mb-2">
                Customer UPI App Simulator
              </h3>
              <p className="text-sm text-[#5F6368] leading-relaxed mb-6">
                Responsive smartphone simulator with Home, Money, and You tabs, QR scanner,
                bank selection, pre-PIN fraud cooling-off intervention, and client-side OPRF privacy inspector.
              </p>
            </div>
            <div className="inline-flex items-center gap-2 text-sm font-medium text-[#0B57D0] group-hover:gap-3 transition-all">
              Open Mobile Simulator
              <ArrowRight className="w-4 h-4" />
            </div>
          </Link>

          <Link
            href="/dashboard"
            className="group bg-[#09090B] border border-[#27272A] rounded-2xl p-6 hover:bg-[#18181B] transition-colors flex flex-col justify-between text-white"
          >
            <div>
              <div className="w-12 h-12 rounded-2xl bg-[#18181B] text-white border border-[#27272A] flex items-center justify-center mb-4">
                <Activity className="w-6 h-6" />
              </div>
              <div className="flex items-center justify-between mb-2">
                <span className="text-xs font-medium uppercase tracking-wider text-[#D4D4D8]">
                  View B • /dashboard
                </span>
                <span className="text-xs px-2.5 py-0.5 rounded-full bg-[#18181B] text-[#D4D4D8] border border-[#27272A]">
                  {modeLabel}
                </span>
              </div>
              <h3 className="text-xl font-medium text-white mb-2">
                Fraud Intelligence Command Centre
              </h3>
              <p className="text-sm text-[#A1A1AA] leading-relaxed mb-6">
                Dark-mode risk operations console featuring Real-time transaction network
                visualization, pseudonymous risk processing, AI explainability, and demo controls.
              </p>
            </div>
            <div className="inline-flex items-center gap-2 text-sm font-medium text-white group-hover:gap-3 transition-all">
              Open Command Centre
              <ArrowRight className="w-4 h-4" />
            </div>
          </Link>
        </div>
      </div>

      <footer className="max-w-5xl w-full mx-auto pt-10 mt-10 border-t border-[#DADCE0] flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 text-xs text-[#5F6368]">
        <div className="flex items-center gap-2">
          <ShieldCheck className="w-4 h-4 text-[#188038]" />
          <span>
            Payment simulation only — does not collect real banking credentials or initiate real financial transactions.
          </span>
        </div>
        <span>VajraSense</span>
      </footer>
    </main>
  );
}
