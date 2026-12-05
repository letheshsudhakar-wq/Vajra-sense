"use client";

import { useEffect, useState } from "react";
import { checkBackendHealth, getApiMode } from "@/lib/api";
import type { HealthResponse } from "@/types/api";

/** Re-check so the dashboard notices if the backend drops or comes back. */
const RECHECK_MS = 30_000;

export type BackendHealthStatus = "idle" | "waking" | "ready" | "error";

export function useBackendHealth() {
  const mode = getApiMode();
  const [status, setStatus] = useState<BackendHealthStatus>(
    mode === "live" ? "waking" : "ready"
  );
  const [error, setError] = useState<string | null>(null);
  const [health, setHealth] = useState<HealthResponse | null>(null);

  useEffect(() => {
    if (mode !== "live") {
      return;
    }

    const controller = new AbortController();
    let active = true;

    const check = () =>
      checkBackendHealth({ signal: controller.signal })
        .then((res) => {
          if (!active) return;
          setHealth(res);
          if (res.status === "ok") {
            setStatus("ready");
            setError(null);
          } else {
            setStatus("error");
            setError(`Unexpected health status: ${res.status}`);
          }
        })
        .catch((err) => {
          if (!active || controller.signal.aborted) return;
          setHealth(null);
          setStatus("error");
          setError(err instanceof Error ? err.message : "Backend wake-up failed.");
        });

    void check();
    const timer = setInterval(() => void check(), RECHECK_MS);

    return () => {
      active = false;
      clearInterval(timer);
      controller.abort();
    };
  }, [mode]);

  return { status, error, health, isWaking: status === "waking" };
}
