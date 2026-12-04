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
    <div className="rounded-xl bg-[#111C2E] border border-slate-800 overflow-hidden">
      <div className="px-4 py-3 border-b border-slate-800 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Terminal className="w-4 h-4 text-[#00D4AA]" />
          <div>
            <h3 className="text-sm font-medium text-white">
              Zero-PII DPDP Privacy Audit Terminal
            </h3>
            <p className="text-xs text-slate-400">
              Confirms zero raw VPAs, phone numbers, or account numbers appear in cloud logs
            </p>
          </div>
        </div>
        <span className="px-2.5 py-0.5 rounded-full bg-[#080D18] border border-slate-700 text-[11px] font-mono text-[#00D4AA]">
          SSE: {connectionState}
        </span>
      </div>

      {lastError && (
        <div className="px-4 py-2 bg-[#FF4757]/10 border-b border-[#FF4757]/30 text-xs text-[#FF4757]">
          {lastError}
        </div>
      )}

      <div className="bg-[#080D18] p-4 font-mono text-[11px] space-y-2 max-h-72 overflow-y-auto">
        {logs.map((entry) => (
          <div
            key={entry.id}
            className="flex flex-wrap items-baseline gap-x-3 gap-y-1 border-b border-slate-800/60 pb-1.5"
          >
            <span className="text-slate-500">[{entry.timestamp}]</span>
            <span className="text-[#00D4AA] font-semibold">{entry.eventType}</span>
            <span className="text-slate-300">{entry.pprtSnippet}</span>
            <span className="text-slate-400 flex-1">{entry.detail}</span>
            {entry.latencyMs !== undefined && (
              <span className="text-[#FFB020]">{entry.latencyMs.toFixed(1)}ms</span>
            )}
            <span className="text-[10px] px-1.5 py-0.2 rounded bg-slate-800 text-slate-300">
              {entry.isMock ? "MOCK" : "LIVE"}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}
