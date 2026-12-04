"use client";

import { useEffect, useState } from "react";
import { checkBackendHealth, getApiMode } from "@/lib/api";

export type BackendHealthStatus = "idle" | "waking" | "ready" | "error";

export function useBackendHealth() {
  const mode = getApiMode();
  const [status, setStatus] = useState<BackendHealthStatus>(
    mode === "live" ? "waking" : "ready"
  );
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (mode !== "live") {
      return;
    }

    const controller = new AbortController();
    let active = true;

    checkBackendHealth({ signal: controller.signal })
      .then((res) => {
        if (!active) return;
        if (res.status === "ok") {
          setStatus("ready");
        } else {
          setStatus("error");
          setError(`Unexpected health status: ${res.status}`);
        }
      })
      .catch((err) => {
        if (!active || controller.signal.aborted) return;
        setStatus("error");
        setError(err instanceof Error ? err.message : "Backend wake-up failed.");
      });

    return () => {
      active = false;
      controller.abort();
    };
  }, [mode]);

  return { status, error, isWaking: status === "waking" };
}
