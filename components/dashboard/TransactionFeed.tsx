"use client";

import { formatInr } from "@/lib/utils";
import type { RiskTier } from "@/types/api";

export interface DashboardTxRow {
  id: string;
  txId: string;
  srcPprt: string;
  dstPprt: string;
  amount: number;
  tier: RiskTier;
  latencyMs: number;
  status: "COMPLETED" | "COOLING_OFF" | "CANCELLED";
  timeLabel: string;
  isMock: boolean;
}

export function TransactionFeed({ rows }: { rows: DashboardTxRow[] }) {
  return (
    <div className="rounded-xl bg-[#111C2E] border border-slate-800 overflow-hidden">
      <div className="px-4 py-3 border-b border-slate-800 flex items-center justify-between">
        <div>
          <h3 className="text-sm font-medium text-white">
            Zero-PII Transaction &amp; Risk Feed
          </h3>
          <p className="text-xs text-slate-400">
            Displays pseudonymous PPRTs only — raw VPAs and account numbers never enter the dashboard
          </p>
        </div>
        <span className="px-2 py-0.5 rounded bg-slate-800 text-[10px] text-slate-300">
          Zero PII
        </span>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead className="bg-[#080D18]/60 text-slate-400 border-b border-slate-800">
            <tr>
              <th className="px-4 py-2.5 font-medium">Tx Ref</th>
              <th className="px-4 py-2.5 font-medium">Source PPRT</th>
              <th className="px-4 py-2.5 font-medium">Dest PPRT</th>
              <th className="px-4 py-2.5 font-medium">Amount</th>
              <th className="px-4 py-2.5 font-medium">Risk Tier</th>
              <th className="px-4 py-2.5 font-medium">Status</th>
              <th className="px-4 py-2.5 font-medium">Source</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-800/70">
            {rows.map((row) => (
              <tr key={row.id} className="hover:bg-slate-800/30">
                <td className="px-4 py-2.5 font-mono text-slate-200">{row.txId}</td>
                <td className="px-4 py-2.5 font-mono text-slate-400">{row.srcPprt}</td>
                <td className="px-4 py-2.5 font-mono text-slate-300">{row.dstPprt}</td>
                <td className="px-4 py-2.5 text-white font-medium">
                  ₹{formatInr(row.amount)}
                </td>
                <td className="px-4 py-2.5">
                  <span
                    className={`px-2 py-0.5 rounded-full text-[10px] font-medium ${
                      row.tier === "HIGH"
                        ? "bg-[#FF4757]/15 text-[#FF4757]"
                        : row.tier === "MEDIUM"
                          ? "bg-[#FFB020]/15 text-[#FFB020]"
                          : "bg-[#00D4AA]/15 text-[#00D4AA]"
                    }`}
                  >
                    {row.tier}
                  </span>
                </td>
                <td className="px-4 py-2.5 text-slate-300">{row.status}</td>
                <td className="px-4 py-2.5 text-[10px] text-slate-400">
                  {row.isMock ? "Mock Sim" : "Live SSE"}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
