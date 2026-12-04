"use client";

import { useEffect, useState } from "react";
import { getApiMode } from "@/lib/api";
import { INITIAL_AUDIT_LOGS } from "@/lib/mock-data";
import { createEventStreamClient, type StreamConnectionState } from "@/lib/sse";
import type { ApiMode } from "@/types/api";
import type { AuditLogEntry } from "@/types/risk";

export function useEventStream(modeOverride?: ApiMode) {
  const mode = modeOverride ?? getApiMode();
  const [connectionState, setConnectionState] = useState<StreamConnectionState>(
    mode === "mock" ? "MOCK_STANDBY" : "DISCONNECTED"
  );
  const [logs, setLogs] = useState<AuditLogEntry[]>(INITIAL_AUDIT_LOGS);
  const [lastError, setLastError] = useState<string | null>(null);

  useEffect(() => {
    const client = createEventStreamClient(
      {
        onStateChange: (state) => setConnectionState(state),
        onError: (err) => setLastError(err),
        onMessage: (rawData) => {
          const now = new Date();
          const timestamp = now.toTimeString().split(" ")[0] + `.${String(now.getMilliseconds()).padStart(3, "0")}`;
          setLogs((prev) => [
            {
              id: `sse-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
              timestamp,
              eventType: "SSE_CONNECT",
              pprtSnippet: "live_sse_payload",
              detail: rawData.slice(0, 140),
              isMock: false,
            },
            ...prev.slice(0, 49),
          ]);
        },
      },
      mode
    );

    // Optional local cross-tab broadcast for Phase 1 mock simulation demos
    let channel: BroadcastChannel | null = null;
    if (typeof BroadcastChannel !== "undefined") {
      channel = new BroadcastChannel("vajrasense-phase1-mock-events");
      channel.onmessage = (event) => {
        if (event.data && typeof event.data === "object" && "detail" in event.data) {
          setLogs((prev) => [event.data as AuditLogEntry, ...prev.slice(0, 49)]);
        }
      };
    }

    return () => {
      client.close();
      channel?.close();
    };
  }, [mode]);

  const appendMockLog = (entry: Omit<AuditLogEntry, "id" | "timestamp" | "isMock">) => {
    const now = new Date();
    const timestamp =
      now.toTimeString().split(" ")[0] + `.${String(now.getMilliseconds()).padStart(3, "0")}`;
    const fullEntry: AuditLogEntry = {
      ...entry,
      id: `mock-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      timestamp,
      isMock: true,
    };
    setLogs((prev) => [fullEntry, ...prev.slice(0, 49)]);
  };

  return {
    connectionState,
    logs,
    lastError,
    appendMockLog,
    setLogs,
  };
}
