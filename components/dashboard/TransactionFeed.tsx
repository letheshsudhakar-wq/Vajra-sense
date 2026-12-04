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
    <div className="rounded-xl bg-[#18181B] border border-[#27272A] overflow-hidden">
      <div className="px-4 py-3 border-b border-[#27272A] flex items-center justify-between">
        <div>
          <h3 className="text-sm font-medium text-[#FAFAFA]">
            Pseudonymous Transaction &amp; Risk Feed
          </h3>
          <p className="text-xs text-[#A1A1AA]">
            Displays pseudonymous PPRTs only — raw VPAs and account numbers never enter the dashboard
          </p>
        </div>
        <span className="px-2 py-0.5 rounded bg-[#202023] border border-[#27272A] text-[10px] text-[#A1A1AA]">
          Pseudonymous
        </span>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead className="bg-[#111113] text-[#71717A] border-b border-[#27272A]">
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
          <tbody className="divide-y divide-[#27272A]">
            {rows.map((row) => (
              <tr key={row.id} className="hover:bg-[#202023] transition-colors">
                <td className="px-4 py-2.5 font-mono text-[#FAFAFA]">{row.txId}</td>
                <td className="px-4 py-2.5 font-mono text-[#71717A]">{row.srcPprt}</td>
                <td className="px-4 py-2.5 font-mono text-[#A1A1AA]">{row.dstPprt}</td>
                <td className="px-4 py-2.5 text-[#FAFAFA] font-medium">
                  ₹{formatInr(row.amount)}
                </td>
                <td className="px-4 py-2.5">
                  <span
                    className={`px-2 py-0.5 rounded-md text-[10px] font-medium ${
                      row.tier === "HIGH"
                        ? "bg-[#EF4444]/15 text-[#EF4444]"
                        : row.tier === "MEDIUM"
                          ? "bg-[#F59E0B]/15 text-[#F59E0B]"
                          : row.tier === "UNKNOWN"
                            ? "bg-[#71717A]/15 text-[#71717A]"
                            : "bg-[#22C55E]/15 text-[#22C55E]"
                    }`}
                  >
                    {row.tier}
                  </span>
                </td>
                <td className="px-4 py-2.5 text-[#A1A1AA]">{row.status}</td>
                <td className="px-4 py-2.5 text-[10px] text-[#71717A]">
                  {row.isMock ? "Simulation" : "Live SSE"}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
