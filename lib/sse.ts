import { getApiBaseUrl, getApiMode } from "./api";
import type { ApiMode } from "@/types/api";

export type StreamConnectionState =
  | "DISCONNECTED"
  | "CONNECTING"
  | "CONNECTED"
  | "MOCK_STANDBY"
  | "ERROR";

export interface SseSubscriptionHandlers {
  onOpen?: () => void;
  onMessage?: (rawData: string, eventType: string) => void;
  onError?: (error: string) => void;
  onStateChange?: (state: StreamConnectionState) => void;
  maxRetries?: number;
  baseReconnectMs?: number;
}

const MAX_SEEN_IDS = 500;

/**
 * Prepares the EventSource subscription for GET /v1/stream/events with:
 * - Exponential-backoff reconnection
 * - Duplicate event ID/payload prevention
 * - Clean teardown on close()
 * Does not invent undocumented SSE payload schemas.
 */
export function createEventStreamClient(
  handlers: SseSubscriptionHandlers,
  mode: ApiMode = getApiMode()
): { close: () => void; state: StreamConnectionState } {
  const baseUrl = getApiBaseUrl();

  if (mode === "mock" || !baseUrl) {
    handlers.onStateChange?.("MOCK_STANDBY");
    return {
      state: "MOCK_STANDBY",
      close: () => {
        handlers.onStateChange?.("DISCONNECTED");
      },
    };
  }

  if (typeof EventSource === "undefined") {
    handlers.onStateChange?.("ERROR");
    handlers.onError?.("EventSource is not supported in this runtime.");
    return {
      state: "ERROR",
      close: () => {},
    };
  }

  let closed = false;
  let retries = 0;
  let source: EventSource | null = null;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  const seenKeys = new Set<string>();
  const maxRetries = handlers.maxRetries ?? 5;
  const baseReconnectMs = handlers.baseReconnectMs ?? 1500;

  const connect = () => {
    if (closed) return;
    handlers.onStateChange?.("CONNECTING");
    source = new EventSource(`${baseUrl}/v1/stream/events`);

    source.onopen = () => {
      retries = 0;
      handlers.onStateChange?.("CONNECTED");
      handlers.onOpen?.();
    };

    source.onmessage = (event) => {
      if (typeof event.data !== "string" || !event.data.trim()) return;
      const dedupeKey = event.lastEventId
        ? `id:${event.lastEventId}`
        : `raw:${event.type}:${event.data}`;

      if (seenKeys.has(dedupeKey)) return;
      seenKeys.add(dedupeKey);
      if (seenKeys.size > MAX_SEEN_IDS) {
        const first = seenKeys.values().next().value;
        if (first !== undefined) seenKeys.delete(first);
      }

      handlers.onMessage?.(event.data, event.type);
    };

    source.onerror = () => {
      source?.close();
      source = null;
      if (closed) return;

      if (retries < maxRetries) {
        const delay = baseReconnectMs * Math.pow(2, retries);
        retries += 1;
        handlers.onStateChange?.("CONNECTING");
        handlers.onError?.(
          `SSE connection interrupted. Reconnecting in ${Math.round(delay / 1000)}s (attempt ${retries}/${maxRetries})...`
        );
        reconnectTimer = setTimeout(connect, delay);
      } else {
        handlers.onStateChange?.("ERROR");
        handlers.onError?.("SSE stream unavailable after maximum reconnection attempts.");
      }
    };
  };

  connect();

  return {
    state: "CONNECTING",
    close: () => {
      closed = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      source?.close();
      source = null;
      handlers.onStateChange?.("DISCONNECTED");
    },
  };
}
