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
}: {
  metrics: DashboardMetrics;
  apiMode: "mock" | "live";
  sseState: string;
}) {
  const kpis = [
    {
      label: "Pre-PIN Risk Checks",
      value: metrics.riskChecks,
      sub: "Phase 1 mock counter",
      icon: Activity,
      accent: "text-[#00D4AA]",
    },
    {
      label: "High-Risk Assessments",
      value: metrics.highRiskAssessments,
      sub: "Cooling-off triggered",
      icon: ShieldAlert,
      accent: "text-[#FF4757]",
    },
    {
      label: "Sim Payments Completed",
      value: metrics.completedPayments,
      sub: "Simulated settlements",
      icon: CheckCircle2,
      accent: "text-[#00D4AA]",
    },
    {
      label: "Sim Payments Cancelled",
      value: metrics.cancelledPayments,
      sub: "Blocked before PIN",
      icon: Ban,
      accent: "text-[#FFB020]",
    },
    {
      label: "Fixture Inference Latency",
      value: `${metrics.sampleLatencyMs.toFixed(1)} ms`,
      sub: "Placeholder (live ML in Ph.3)",
      icon: Clock,
      accent: "text-slate-200",
    },
  ];

  return (
    <div className="space-y-5">
      {/* Environment & Backend Status Bar */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="p-3.5 rounded-xl bg-[#111C2E] border border-slate-800 flex items-center justify-between">
          <span className="text-xs text-slate-400">Environment Mode</span>
          <span
            className={`px-2.5 py-0.5 rounded-full text-[11px] font-medium ${
              apiMode === "live"
                ? "bg-[#00D4AA]/15 text-[#00D4AA]"
                : "bg-[#FFB020]/15 text-[#FFB020]"
            }`}
          >
            {apiMode === "live" ? "LIVE API" : "MOCK PHASE 1"}
          </span>
        </div>

        <div className="p-3.5 rounded-xl bg-[#111C2E] border border-slate-800 flex items-center justify-between">
          <span className="text-xs text-slate-400">SSE Stream (/v1/stream/events)</span>
          <span className="px-2.5 py-0.5 rounded-full bg-slate-800 text-slate-200 text-[11px] font-mono">
            {sseState}
          </span>
        </div>

        <div className="p-3.5 rounded-xl bg-[#111C2E] border border-slate-800 flex items-center justify-between">
          <span className="text-xs text-slate-400">Live ML &amp; Redis Engine</span>
          <span className="px-2.5 py-0.5 rounded-full bg-slate-800 text-slate-400 text-[11px]">
            Pending Phases 2–3
          </span>
        </div>
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
        {kpis.map((kpi) => (
          <div
            key={kpi.label}
            className="p-4 rounded-xl bg-[#111C2E] border border-slate-800"
          >
            <div className="flex items-center justify-between mb-2">
              <span className="text-[11px] text-slate-400">{kpi.label}</span>
              <kpi.icon className={`w-4 h-4 ${kpi.accent}`} />
            </div>
            <div className={`text-2xl font-semibold ${kpi.accent}`}>
              {kpi.value}
            </div>
            <div className="text-[10px] text-slate-500 mt-1">{kpi.sub}</div>
          </div>
        ))}
      </div>

      {/* Simulated Velocity & Risk Checks Chart */}
      <div className="p-4 rounded-xl bg-[#111C2E] border border-slate-800">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-4">
          <div>
            <h3 className="text-sm font-medium text-white">
              Simulated Pre-PIN Checks vs High-Risk Interventions
            </h3>
            <p className="text-xs text-slate-400">
              Phase 1 mock series preview (real Upstash Redis sliding-window telemetry connects in Phase 2)
            </p>
          </div>
          <span className="text-[10px] px-2 py-0.5 rounded bg-slate-800 text-slate-300 self-start">
            Mock Data
          </span>
        </div>

        <div className="h-56 w-full">
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={MOCK_LATENCY_SERIES}>
              <CartesianGrid strokeDasharray="3 3" stroke="#1E293B" />
              <XAxis dataKey="window" stroke="#64748B" fontSize={11} />
              <YAxis stroke="#64748B" fontSize={11} />
              <Tooltip
                contentStyle={{
                  backgroundColor: "#080D18",
                  borderColor: "#1E293B",
                  borderRadius: "8px",
                  fontSize: "12px",
                  color: "#F8FAFC",
                }}
              />
              <Area
                type="monotone"
                dataKey="mockRiskChecks"
                name="Mock Risk Checks"
                stroke="#00D4AA"
                fill="#00D4AA"
                fillOpacity={0.15}
              />
              <Area
                type="monotone"
                dataKey="highRisk"
                name="High-Risk Flags"
                stroke="#FF4757"
                fill="#FF4757"
                fillOpacity={0.2}
              />
            </AreaChart>
          </ResponsiveContainer>
        </div>
      </div>
    </div>
  );
}
