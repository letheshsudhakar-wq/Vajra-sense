"use client";

import {
  ResponsiveContainer,
  AreaChart,
  Area,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
} from "recharts";
import { ShieldAlert, CheckCircle2, Ban, Clock, Activity } from "lucide-react";
import type { BackendHealthStatus } from "@/hooks/useBackendHealth";
import type { HealthResponse } from "@/types/api";

const MOCK_LATENCY_SERIES = [
  { window: "15:10", mockRiskChecks: 12, highRisk: 2, avgMs: 14.2 },
  { window: "15:20", mockRiskChecks: 19, highRisk: 3, avgMs: 13.8 },
  { window: "15:30", mockRiskChecks: 15, highRisk: 1, avgMs: 14.5 },
  { window: "15:40", mockRiskChecks: 26, highRisk: 5, avgMs: 15.1 },
  { window: "15:50", mockRiskChecks: 31, highRisk: 6, avgMs: 14.2 },
];

export interface DashboardMetrics {
  riskChecks: number;
  highRiskAssessments: number;
  completedPayments: number;
  cancelledPayments: number;
  sampleLatencyMs: number;
}

export function Overview({
  metrics,
  apiMode,
  sseState,
  healthStatus = "idle",
  health = null,
}: {
  metrics: DashboardMetrics;
  apiMode: "mock" | "live";
  sseState: string;
  healthStatus?: BackendHealthStatus;
  health?: HealthResponse | null;
}) {
  // Engine badge from the real /health answer, re-checked every 30 s.
  const engine: { text: string; tone: "ok" | "warn" | "bad" | "idle" } =
    apiMode !== "live"
      ? { text: "Mock mode", tone: "idle" }
      : healthStatus === "waking"
        ? { text: "Waking up…", tone: "warn" }
        : healthStatus === "ready" && health?.redis === false
          ? { text: "API up · Redis down", tone: "warn" }
          : healthStatus === "ready"
            ? {
                text:
                  typeof health?.mule_scores === "number" && health.mule_scores > 0
                    ? `Online · ${health.mule_scores.toLocaleString("en-IN")} payees scored`
                    : "Online",
                tone: "ok",
              }
            : { text: "Backend unreachable", tone: "bad" };
  const engineClass =
    engine.tone === "ok"
      ? "bg-[#22C55E]/10 border-[#22C55E]/40 text-[#22C55E]"
      : engine.tone === "warn"
        ? "bg-[#F59E0B]/10 border-[#F59E0B]/40 text-[#F59E0B]"
        : engine.tone === "bad"
          ? "bg-[#EF4444]/10 border-[#EF4444]/40 text-[#EF4444]"
          : "bg-[#202023] border-[#27272A] text-[#71717A]";
  const kpis = [
    {
      label: "Pre-PIN Risk Checks",
      value: metrics.riskChecks,
      sub: "Simulated Metrics",
      icon: Activity,
    },
    {
      label: "High-Risk Assessments",
      value: metrics.highRiskAssessments,
      sub: "Cooling-off triggered",
      icon: ShieldAlert,
    },
    {
      label: "Sim Payments Completed",
      value: metrics.completedPayments,
      sub: "Simulated settlements",
      icon: CheckCircle2,
    },
    {
      label: "Sim Payments Cancelled",
      value: metrics.cancelledPayments,
      sub: "Blocked before PIN",
      icon: Ban,
    },
    {
      label: "Inference Latency",
      value: `${metrics.sampleLatencyMs.toFixed(1)} ms`,
      sub: apiMode === "live" ? "Measured" : "Simulated Metrics",
      icon: Clock,
    },
  ];

  return (
    <div className="space-y-5">
      {/* Environment & Backend Status Bar */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="p-3.5 rounded-lg bg-[#18181B] border border-[#27272A] flex items-center justify-between">
          <span className="text-xs text-[#A1A1AA]">Runtime Mode</span>
          <span className="px-2.5 py-0.5 rounded-md bg-[#202023] border border-[#27272A] text-[#FAFAFA] text-[11px] font-medium">
            {apiMode === "live" ? "Live Mode" : "Simulation Mode"}
          </span>
        </div>

        <div className="p-3.5 rounded-lg bg-[#18181B] border border-[#27272A] flex items-center justify-between">
          <span className="text-xs text-[#A1A1AA]">SSE Stream (/v1/stream/events)</span>
          <span className="px-2.5 py-0.5 rounded-md bg-[#202023] border border-[#27272A] text-[#A1A1AA] text-[11px] font-mono">
            {sseState}
          </span>
        </div>

        <div className="p-3.5 rounded-lg bg-[#18181B] border border-[#27272A] flex items-center justify-between">
          <span className="text-xs text-[#A1A1AA]">ML &amp; Redis Engine</span>
          <span className={`px-2.5 py-0.5 rounded-md border text-[11px] ${engineClass}`}>
            {engine.text}
          </span>
        </div>
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
        {kpis.map((kpi) => (
          <div
            key={kpi.label}
            className="p-4 rounded-xl bg-[#18181B] border border-[#27272A]"
          >
            <div className="flex items-center justify-between mb-2">
              <span className="text-[11px] text-[#A1A1AA]">{kpi.label}</span>
              <kpi.icon className="w-4 h-4 text-[#71717A]" />
            </div>
            <div className="text-2xl font-semibold text-[#FAFAFA]">
              {kpi.value}
            </div>
            <div className="text-[10px] text-[#71717A] mt-1">{kpi.sub}</div>
          </div>
        ))}
      </div>

      {/* Simulated Velocity & Risk Checks Chart */}
      <div className="p-4 rounded-xl bg-[#18181B] border border-[#27272A]">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-4">
          <div>
            <h3 className="text-sm font-medium text-[#FAFAFA]">
              Pre-PIN Checks vs High-Risk Interventions
            </h3>
            <p className="text-xs text-[#A1A1AA]">
              Sliding-window telemetry series ({apiMode === "live" ? "Live Mode" : "Simulation Mode"})
            </p>
          </div>
          <span className="text-[10px] px-2 py-0.5 rounded bg-[#202023] border border-[#27272A] text-[#A1A1AA] self-start">
            Simulated Metrics
          </span>
        </div>

        <div className="h-56 w-full">
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={MOCK_LATENCY_SERIES}>
              <CartesianGrid strokeDasharray="3 3" stroke="#27272A" />
              <XAxis dataKey="window" stroke="#71717A" fontSize={11} />
              <YAxis stroke="#71717A" fontSize={11} />
              <Tooltip
                contentStyle={{
                  backgroundColor: "#111113",
                  borderColor: "#27272A",
                  borderRadius: "8px",
                  fontSize: "12px",
                  color: "#FAFAFA",
                }}
              />
              <Area
                type="monotone"
                dataKey="mockRiskChecks"
                name="Risk Checks"
                stroke="#FAFAFA"
                strokeWidth={1.8}
                fill="#FAFAFA"
                fillOpacity={0.08}
              />
              <Area
                type="monotone"
                dataKey="highRisk"
                name="High-Risk Flags"
                stroke="#A1A1AA"
                strokeDasharray="4 4"
                strokeWidth={1.6}
                fill="#71717A"
                fillOpacity={0.12}
              />
            </AreaChart>
          </ResponsiveContainer>
        </div>
      </div>
    </div>
  );
}
