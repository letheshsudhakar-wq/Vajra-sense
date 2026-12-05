"use client";

import { useEffect, useRef, useState } from "react";
import { getApiMode } from "@/lib/api";
import { INITIAL_AUDIT_LOGS } from "@/lib/mock-data";
import { createEventStreamClient, type StreamConnectionState } from "@/lib/sse";
import type { ApiMode } from "@/types/api";
import type { AuditLogEntry } from "@/types/risk";

export interface ParsedSseEvent {
  id?: string;
  type: string;
  timestamp?: string;
  data?: Record<string, unknown>;
}

export function useEventStream(
  modeOverride?: ApiMode,
  onEvent?: (event: ParsedSseEvent) => void
) {
  const mode = modeOverride ?? getApiMode();
  const [connectionState, setConnectionState] = useState<StreamConnectionState>(
    mode === "mock" ? "MOCK_STANDBY" : "DISCONNECTED"
  );
  const [logs, setLogs] = useState<AuditLogEntry[]>(INITIAL_AUDIT_LOGS);
  const [lastError, setLastError] = useState<string | null>(null);
  const onEventRef = useRef(onEvent);

  useEffect(() => {
    onEventRef.current = onEvent;
  }, [onEvent]);

  useEffect(() => {
    const client = createEventStreamClient(
      {
        onStateChange: (state) => setConnectionState(state),
        onError: (err) => setLastError(err),
        onMessage: (rawData) => {
          const now = new Date();
          const timestamp = now.toTimeString().split(" ")[0] + `.${String(now.getMilliseconds()).padStart(3, "0")}`;
          let parsed: ParsedSseEvent | null = null;
          try {
            const obj = JSON.parse(rawData) as Record<string, unknown>;
            if (obj && typeof obj.type === "string") {
              parsed = {
                id: typeof obj.id === "string" ? obj.id : undefined,
                type: obj.type,
                timestamp: typeof obj.timestamp === "string" ? obj.timestamp : undefined,
                data:
                  obj.data && typeof obj.data === "object"
                    ? (obj.data as Record<string, unknown>)
                    : undefined,
              };
            }
          } catch {
            // Non-JSON SSE payload; keep raw detail
          }

          if (parsed && onEventRef.current) {
            onEventRef.current(parsed);
          }

          const eventType: AuditLogEntry["eventType"] =
            parsed?.type === "risk_scored"
              ? "RISK_SCORE"
              : parsed?.type === "tx_ingested"
                ? "TX_INGEST"
                : parsed?.type === "SCAM_REPORTED" ||
                    parsed?.type === "TOKEN_PUBLISHED" ||
                    parsed?.type === "SCAM_ABORTED"
                  ? "TAINT_PROPAGATE"
                  : parsed?.type === "live_ring_detected" ||
                      parsed?.type === "live_ring_extended" ||
                      parsed?.type === "DPIP_FREEZE_REVOKED" ||
                      parsed?.type === "DPIP_DISPUTE_RAISED"
                    ? "LIVE_RING"
                    : parsed?.type === "payment_held"
                      ? "PAYMENT_HELD"
                      : "SSE_CONNECT";
          const message = typeof parsed?.data?.message === "string" ? parsed.data.message : null;

          const pprt =
            (typeof parsed?.data?.dst_pprt === "string" && parsed.data.dst_pprt) ||
            (typeof parsed?.data?.pprt === "string" && parsed.data.pprt) ||
            (typeof parsed?.data?.src_pprt === "string" && parsed.data.src_pprt) ||
            "live_sse_payload";

          setLogs((prev) => [
            {
              id: `sse-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
              timestamp,
              eventType,
              pprtSnippet: pprt.length > 16 ? `${pprt.slice(0, 12)}...${pprt.slice(-4)}` : pprt,
              detail: (message ?? rawData).slice(0, 140),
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
