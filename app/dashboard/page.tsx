"use client";

import { useState } from "react";
import { Building2, BrainCircuit, Lock } from "lucide-react";
import { getApiMode } from "@/lib/api";
import { INITIAL_AUDIT_LOGS } from "@/lib/mock-data";
import { explainReasonCodes } from "@/lib/explainability";
import { computeLatencyStats } from "@/lib/telemetry";
import { useEventStream } from "@/hooks/useEventStream";
import { Sidebar, type DashboardSection } from "@/components/dashboard/Sidebar";
import { Overview, type DashboardMetrics } from "@/components/dashboard/Overview";
import {
  TransactionFeed,
  type DashboardTxRow,
} from "@/components/dashboard/TransactionFeed";
import {
  MuleNetwork,
  INITIAL_GRAPH_LINKS,
  INITIAL_GRAPH_NODES,
} from "@/components/dashboard/MuleNetwork";
import { PrivacyAudit } from "@/components/dashboard/PrivacyAudit";
import { DemoControls } from "@/components/dashboard/DemoControls";

const INITIAL_TX_ROWS: DashboardTxRow[] = [
  {
    id: "r1",
    txId: "SIM-99812",
    srcPprt: "pprt_9f82c1a0...e41b",
    dstPprt: "pprt_3a71b0e4...8c20",
    amount: 25000,
    tier: "HIGH",
    latencyMs: 14.2,
    status: "COOLING_OFF",
    timeLabel: "15:50:12",
    isMock: true,
  },
  {
    id: "r2",
    txId: "SIM-99809",
    srcPprt: "pprt_9f82c1a0...e41b",
    dstPprt: "pprt_1b04e2c9...44aa",
    amount: 1200,
    tier: "LOW",
    latencyMs: 9.4,
    status: "COMPLETED",
    timeLabel: "15:48:03",
    isMock: true,
  },
  {
    id: "r3",
    txId: "SIM-99804",
    srcPprt: "pprt_5e11a8b2...91d0",
    dstPprt: "pprt_7c12d9a1...0f92",
    amount: 24000,
    tier: "HIGH",
    latencyMs: 16.8,
    status: "CANCELLED",
    timeLabel: "15:44:19",
    isMock: true,
  },
];

const INITIAL_METRICS: DashboardMetrics = {
  riskChecks: 103,
  highRiskAssessments: 17,
  completedPayments: 84,
  cancelledPayments: 12,
  sampleLatencyMs: 14.2,
};

export default function DashboardPage() {
  const [section, setSection] = useState<DashboardSection>("overview");
  const [apiMode] = useState(() => getApiMode());
  const { connectionState, logs, lastError, appendMockLog, setLogs } = useEventStream(apiMode);
  const [metrics, setMetrics] = useState<DashboardMetrics>(INITIAL_METRICS);
  const [txRows, setTxRows] = useState<DashboardTxRow[]>(INITIAL_TX_ROWS);
  const [graphNodes, setGraphNodes] = useState(INITIAL_GRAPH_NODES);
  const [graphLinks, setGraphLinks] = useState(INITIAL_GRAPH_LINKS);
  const [highlightStep, setHighlightStep] = useState<number | null>(null);
  const [isSimulatingChain, setIsSimulatingChain] = useState(false);

  const appUrl =
    typeof window !== "undefined"
      ? `${window.location.origin}/app`
      : "https://vajrasense.vercel.app/app";

  const handleSimulateMuleChain = async () => {
    if (isSimulatingChain) return;
    setIsSimulatingChain(true);

    const hops = [
      {
        step: 1,
        txId: `SIM-${Math.floor(10000 + Math.random() * 89999)}`,
        src: "pprt_9f82c1a0...e41b",
        dst: "pprt_5e11a8b2...91d0",
        amount: 25000,
        tier: "MEDIUM" as const,
        detail: "Simulated Hop 1: Victim U -> Mule A (₹25,000)",
      },
      {
        step: 2,
        txId: `SIM-${Math.floor(10000 + Math.random() * 89999)}`,
        src: "pprt_5e11a8b2...91d0",
        dst: "pprt_3a71b0e4...8c20",
        amount: 23000,
        tier: "HIGH" as const,
        detail: "Simulated Hop 2: Mule A -> Mule B (₹23,000, 15m velocity > 0.85)",
      },
      {
        step: 3,
        txId: `SIM-${Math.floor(10000 + Math.random() * 89999)}`,
        src: "pprt_3a71b0e4...8c20",
        dst: "pprt_7c12d9a1...0f92",
        amount: 21000,
        tier: "HIGH" as const,
        detail: "Simulated Hop 3: Mule B -> Cash-out C (₹21,000, gamma=0.75 decay)",
      },
    ];

    for (const hop of hops) {
      setHighlightStep(hop.step);
      setMetrics((prev) => ({
        ...prev,
        riskChecks: prev.riskChecks + 1,
        highRiskAssessments:
          hop.tier === "HIGH" ? prev.highRiskAssessments + 1 : prev.highRiskAssessments,
      }));
      setTxRows((prev) => [
        {
          id: `sim-${Date.now()}-${hop.step}`,
          txId: hop.txId,
          srcPprt: hop.src,
          dstPprt: hop.dst,
          amount: hop.amount,
          tier: hop.tier,
          latencyMs: 14.2,
          status: "COOLING_OFF",
          timeLabel: new Date().toTimeString().slice(0, 8),
          isMock: true,
        },
        ...prev,
      ]);
      appendMockLog({
        eventType: "TAINT_PROPAGATE",
        pprtSnippet: hop.dst,
        detail: hop.detail,
        latencyMs: 14.2,
        tier: hop.tier,
      });
      await new Promise((r) => setTimeout(r, 850));
    }

    setHighlightStep(null);
    setIsSimulatingChain(false);
  };

  const handleSimulateGenuine = () => {
    const txId = `SIM-${Math.floor(10000 + Math.random() * 89999)}`;
    setMetrics((prev) => ({
      ...prev,
      riskChecks: prev.riskChecks + 1,
      completedPayments: prev.completedPayments + 1,
    }));
    setTxRows((prev) => [
      {
        id: `gen-${Date.now()}`,
        txId,
        srcPprt: "pprt_9f82c1a0...e41b",
        dstPprt: "pprt_1b04e2c9...44aa",
        amount: 650,
        tier: "LOW",
        latencyMs: 9.4,
        status: "COMPLETED",
        timeLabel: new Date().toTimeString().slice(0, 8),
        isMock: true,
      },
      ...prev,
    ]);
    appendMockLog({
      eventType: "RISK_SCORE",
      pprtSnippet: "pprt_1b04e2c9...44aa",
      detail: `Mock genuine payment ${txId} verified LOW risk`,
      latencyMs: 9.4,
      tier: "LOW",
    });
  };

  const handleResetDemo = () => {
    setMetrics(INITIAL_METRICS);
    setTxRows(INITIAL_TX_ROWS);
    setGraphNodes(INITIAL_GRAPH_NODES);
    setGraphLinks(INITIAL_GRAPH_LINKS);
    setLogs(INITIAL_AUDIT_LOGS);
    setHighlightStep(null);
  };

  const showAll = section === "overview";

  return (
    <div className="min-h-screen bg-[#09090B] text-[#FAFAFA] flex flex-col lg:flex-row">
      <Sidebar active={section} onSelect={setSection} />

      <main className="flex-1 min-w-0 p-4 sm:p-6 space-y-6 overflow-y-auto">
        {/* Top Command Centre Header */}
        <header className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-[#27272A]">
          <div>
            <h1 className="text-xl sm:text-2xl font-semibold text-[#FAFAFA] tracking-tight">
              Fraud Intelligence Command Centre
            </h1>
            <p className="text-xs text-[#A1A1AA] mt-0.5">
              Cross-bank mule detection and pre-PIN risk intelligence
            </p>
          </div>
          <div className="flex items-center gap-2">
            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-md bg-[#18181B] border border-[#27272A] text-xs text-[#A1A1AA]">
              <Lock className="w-3.5 h-3.5 text-[#71717A]" />
              Pseudonymous Risk Processing
            </span>
          </div>
        </header>

        {showAll && (
          <Overview metrics={metrics} apiMode={apiMode} sseState={connectionState} />
        )}

        {(showAll || section === "network") && (
          <MuleNetwork
            nodes={graphNodes}
            links={graphLinks}
            activeHighlightStep={highlightStep}
          />
        )}

        {(showAll || section === "transactions") && (
          <TransactionFeed rows={txRows} />
        )}

        {(showAll || section === "crossbank") && (
          <section className="rounded-xl bg-[#18181B] border border-[#27272A] p-5">
            <div className="flex items-center gap-2 mb-3">
              <Building2 className="w-4 h-4 text-[#A1A1AA]" />
              <h3 className="text-sm font-medium text-[#FAFAFA]">
                Cross-Bank PPRT Intelligence (Simulation Mode)
              </h3>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
              {[
                {
                  bank: "Bank A Switch (Origin)",
                  pprt: "pprt_9f82c1a0...e41b",
                  note: "HSM computes deterministic PPRT without sharing raw VPA",
                },
                {
                  bank: "Bank B Switch (Mule A)",
                  pprt: "pprt_5e11a8b2...91d0",
                  note: "Outflow/Inflow 15m > 0.85 across multiple counterparties",
                },
                {
                  bank: "Bank C/D Switch (Mule B → C)",
                  pprt: "pprt_3a71b0e4...8c20",
                  note: "Decayed taint propagated across bank boundaries",
                },
              ].map((item) => (
                <div
                  key={item.bank}
                  className="p-3.5 rounded-lg bg-[#111113] border border-[#27272A] space-y-1.5"
                >
                  <div className="font-medium text-[#FAFAFA]">{item.bank}</div>
                  <div className="font-mono text-[#A1A1AA] text-[11px]">{item.pprt}</div>
                  <p className="text-[#71717A] text-[11px] leading-relaxed">
                    {item.note}
                  </p>
                </div>
              ))}
            </div>
          </section>
        )}

        {(showAll || section === "explainability") && (
          <section className="rounded-xl bg-[#18181B] border border-[#27272A] p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <BrainCircuit className="w-4 h-4 text-[#A1A1AA]" />
                <h3 className="text-sm font-medium text-[#FAFAFA]">
                  AI Explainability (Reason Codes &amp; Latency Telemetry)
                </h3>
              </div>
              <span className="text-[10px] px-2 py-0.5 rounded bg-[#202023] border border-[#27272A] text-[#A1A1AA]">
                {apiMode === "live"
                  ? "Live Mode"
                  : "Simulation Mode"}
              </span>
            </div>

            <div className="space-y-2 text-xs">
              {explainReasonCodes([
                "HIGH_PASSTHROUGH_VELOCITY_15M",
                "2_HOP_MULE_TAINT_PROXIMITY",
                "RAPID_FAN_OUT_HOLD_TIME_UNDER_45S",
              ]).map((item) => (
                <div
                  key={item.code}
                  className="p-3 rounded-lg bg-[#111113] border border-[#27272A] flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                >
                  <div>
                    <div className="font-mono text-[#FAFAFA] text-[11px]">
                      {item.code}
                    </div>
                    <div className="text-[#A1A1AA] mt-0.5">
                      {item.commandCentreText}
                    </div>
                  </div>
                  <span className="text-[10px] px-2 py-0.5 rounded bg-[#202023] border border-[#27272A] text-[#71717A] self-start sm:self-center">
                    Reason Signal
                  </span>
                </div>
              ))}
            </div>

            {(() => {
              const stats = computeLatencyStats(txRows.map((r) => r.latencyMs));
              return (
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-2 border-t border-[#27272A] text-xs">
                  <div className="p-2.5 rounded-lg bg-[#111113] border border-[#27272A]">
                    <div className="text-[10px] text-[#71717A]">Sample Count</div>
                    <div className="font-mono text-[#FAFAFA] font-medium">{stats.count}</div>
                  </div>
                  <div className="p-2.5 rounded-lg bg-[#111113] border border-[#27272A]">
                    <div className="text-[10px] text-[#71717A]">Avg Latency</div>
                    <div className="font-mono text-[#FAFAFA] font-medium">
                      {stats.avgMs !== null ? `${stats.avgMs} ms` : "Unavailable"}
                    </div>
                  </div>
                  <div className="p-2.5 rounded-lg bg-[#111113] border border-[#27272A]">
                    <div className="text-[10px] text-[#71717A]">Median Latency</div>
                    <div className="font-mono text-[#FAFAFA] font-medium">
                      {stats.medianMs !== null ? `${stats.medianMs} ms` : "Unavailable"}
                    </div>
                  </div>
                  <div className="p-2.5 rounded-lg bg-[#111113] border border-[#27272A]">
                    <div className="text-[10px] text-[#71717A]">P95 Latency</div>
                    <div className="font-mono text-[#A1A1AA] font-medium">
                      {stats.p95Ms !== null ? `${stats.p95Ms} ms` : "Unavailable"}
                    </div>
                  </div>
                </div>
              );
            })()}
          </section>
        )}

        {(showAll || section === "privacy") && (
          <PrivacyAudit
            logs={logs}
            connectionState={connectionState}
            lastError={lastError}
          />
        )}

        {(showAll || section === "controls") && (
          <DemoControls
            onSimulateMuleChain={handleSimulateMuleChain}
            onSimulateGenuine={handleSimulateGenuine}
            onResetDemo={handleResetDemo}
            isSimulatingChain={isSimulatingChain}
            appUrl={appUrl}
          />
        )}
      </main>
    </div>
  );
}
