"use client";

import { Terminal } from "lucide-react";
import type { AuditLogEntry } from "@/types/risk";
import type { StreamConnectionState } from "@/lib/sse";

export function PrivacyAudit({
  logs,
  connectionState,
  lastError,
}: {
  logs: AuditLogEntry[];
  connectionState: StreamConnectionState;
  lastError: string | null;
}) {
  return (
    <div className="rounded-xl bg-[#18181B] border border-[#27272A] overflow-hidden">
      <div className="px-4 py-3 border-b border-[#27272A] flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Terminal className="w-4 h-4 text-[#A1A1AA]" />
          <div>
            <h3 className="text-sm font-medium text-[#FAFAFA]">
              Pseudonymous Privacy Audit Terminal
            </h3>
            <p className="text-xs text-[#A1A1AA]">
              Confirms zero raw VPAs, phone numbers, or account numbers appear in cloud logs
            </p>
          </div>
        </div>
        <span className="px-2.5 py-0.5 rounded-md bg-[#202023] border border-[#27272A] text-[11px] font-mono text-[#A1A1AA]">
          SSE: {connectionState}
        </span>
      </div>

      {lastError && (
        <div className="px-4 py-2 bg-[#EF4444]/10 border-b border-[#EF4444]/30 text-xs text-[#EF4444]">
          {lastError}
        </div>
      )}

      <div className="bg-[#09090B] p-4 font-mono text-[11px] space-y-2 max-h-72 overflow-y-auto">
        {logs.map((entry) => (
          <div
            key={entry.id}
            className="flex flex-wrap items-baseline gap-x-3 gap-y-1 border-b border-[#27272A]/70 pb-1.5"
          >
            <span className="text-[#71717A]">[{entry.timestamp}]</span>
            <span className="text-[#FAFAFA] font-semibold">{entry.eventType}</span>
            <span className="text-[#A1A1AA]">{entry.pprtSnippet}</span>
            <span className="text-[#71717A] flex-1">{entry.detail}</span>
            {entry.latencyMs !== undefined && (
              <span className="text-[#A1A1AA]">{entry.latencyMs.toFixed(1)}ms</span>
            )}
            <span className="text-[10px] px-1.5 py-0.5 rounded bg-[#18181B] border border-[#27272A] text-[#A1A1AA]">
              {entry.isMock ? "SIM" : "LIVE"}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}
