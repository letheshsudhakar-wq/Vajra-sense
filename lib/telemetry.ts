export interface LatencyStats {
  count: number;
  avgMs: number | null;
  medianMs: number | null;
  p95Ms: number | null;
}

export function computeLatencyStats(samples: number[]): LatencyStats {
  const valid = samples.filter((n) => typeof n === "number" && Number.isFinite(n) && n >= 0);
  if (valid.length === 0) {
    return { count: 0, avgMs: null, medianMs: null, p95Ms: null };
  }

  const sorted = [...valid].sort((a, b) => a - b);
  const sum = sorted.reduce((acc, v) => acc + v, 0);
  const avgMs = Math.round((sum / sorted.length) * 10) / 10;

  const mid = Math.floor(sorted.length / 2);
  const medianMs =
    sorted.length % 2 === 0
      ? Math.round(((sorted[mid - 1] + sorted[mid]) / 2) * 10) / 10
      : Math.round(sorted[mid] * 10) / 10;

  const p95Index = Math.min(sorted.length - 1, Math.ceil(sorted.length * 0.95) - 1);
  const p95Ms = Math.round(sorted[p95Index] * 10) / 10;

  return {
    count: sorted.length,
    avgMs,
    medianMs,
    p95Ms,
  };
}
