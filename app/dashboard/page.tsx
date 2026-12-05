"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Building2, BrainCircuit, Lock } from "lucide-react";
import {
  fetchCascadeMode,
  fetchGraphSnapshot,
  getApiMode,
  resetDemoBackend,
  setCascadeMode,
  simulateScenario,
} from "@/lib/api";
import type { GraphViewMode, GraphViewSummary, LiveRing, RiskTier, ScenarioTier } from "@/types/api";
import { computeMuleView } from "@/lib/mule-view";
import { INITIAL_AUDIT_LOGS } from "@/lib/mock-data";
import { explainReasonCodes } from "@/lib/explainability";
import { computeLatencyStats } from "@/lib/telemetry";
import { useEventStream, type ParsedSseEvent } from "@/hooks/useEventStream";
import { useBackendHealth } from "@/hooks/useBackendHealth";
import { Sidebar, type DashboardSection } from "@/components/dashboard/Sidebar";
import { Overview, type DashboardMetrics } from "@/components/dashboard/Overview";
import {
  TransactionFeed,
  type DashboardTxRow,
} from "@/components/dashboard/TransactionFeed";
import {
  MuleNetwork,
  INITIAL_GRAPH_LINKS,
  INITIAL_GRAPH_NODES,
  type GraphLink,
  type GraphNode,
} from "@/components/dashboard/MuleNetwork";
import { PrivacyAudit } from "@/components/dashboard/PrivacyAudit";
import { DemoControls } from "@/components/dashboard/DemoControls";

const TIER_RANK: Record<RiskTier, number> = {
  UNKNOWN: 0,
  LOW: 1,
  MEDIUM: 2,
  HIGH: 3,
};

function maxRiskTier(a: RiskTier, b: RiskTier): RiskTier {
  return TIER_RANK[a] >= TIER_RANK[b] ? a : b;
}

const INITIAL_TX_ROWS: DashboardTxRow[] = [
  {
    id: "r1",
    txId: "SIM-99812",
    srcPprt: "pprt_9f82c1a0...e41b",
    dstPprt: "pprt_3a71b0e4...8c20",
    amount: 25000,
    tier: "HIGH",
    latencyMs: 14.2,
    status: "COOLING_OFF",
    timeLabel: "15:50:12",
    isMock: true,
  },
  {
    id: "r2",
    txId: "SIM-99809",
    srcPprt: "pprt_9f82c1a0...e41b",
    dstPprt: "pprt_1b04e2c9...44aa",
    amount: 1200,
    tier: "LOW",
    latencyMs: 9.4,
    status: "COMPLETED",
    timeLabel: "15:48:03",
    isMock: true,
  },
  {
    id: "r3",
    txId: "SIM-99804",
    srcPprt: "pprt_5e11a8b2...91d0",
    dstPprt: "pprt_7c12d9a1...0f92",
    amount: 24000,
    tier: "HIGH",
    latencyMs: 16.8,
    status: "CANCELLED",
    timeLabel: "15:44:19",
    isMock: true,
  },
];

const INITIAL_METRICS: DashboardMetrics = {
  riskChecks: 103,
  highRiskAssessments: 17,
  completedPayments: 84,
  cancelledPayments: 12,
  sampleLatencyMs: 14.2,
};

export default function DashboardPage() {
  const [section, setSection] = useState<DashboardSection>("overview");
  const [apiMode] = useState(() => getApiMode());
  const isLiveMode = apiMode === "live";
  const { status: healthStatus, error: healthError, health } = useBackendHealth();
  const [metrics, setMetrics] = useState<DashboardMetrics>(
    isLiveMode
      ? {
          riskChecks: 0,
          highRiskAssessments: 0,
          completedPayments: 0,
          cancelledPayments: 0,
          sampleLatencyMs: 0,
        }
      : INITIAL_METRICS
  );
  const [txRows, setTxRows] = useState<DashboardTxRow[]>(isLiveMode ? [] : INITIAL_TX_ROWS);
  const [graphNodes, setGraphNodes] = useState<GraphNode[]>(isLiveMode ? [] : INITIAL_GRAPH_NODES);
  const [graphLinks, setGraphLinks] = useState<GraphLink[]>(isLiveMode ? [] : INITIAL_GRAPH_LINKS);
  const [highlightStep, setHighlightStep] = useState<number | null>(null);
  const [isSimulatingChain, setIsSimulatingChain] = useState(false);
  // Mule layers by default: thousands of innocent payments would bury the ring.
  const [viewMode, setViewMode] = useState<GraphViewMode>("mule");
  const [serverSummary, setServerSummary] = useState<GraphViewSummary | null>(null);
  const [liveRing, setLiveRing] = useState<LiveRing | null>(null);
  const [cascadeEnabled, setCascadeEnabled] = useState(false);
  const [isTogglingCascade, setIsTogglingCascade] = useState(false);
  const [isResettingDemo, setIsResettingDemo] = useState(false);
  const cascadeTimersRef = useRef<ReturnType<typeof setTimeout>[]>([]);
  const cascadeAnimatingUntilRef = useRef(0);

  const hydrateLiveGraph = useCallback(
    async (options?: { force?: boolean; reset?: boolean }) => {
      if (!isLiveMode) return;
      if (!options?.force && Date.now() < cascadeAnimatingUntilRef.current) return;
      try {
      const snapshot = await fetchGraphSnapshot("live", { view: "all", hops: 3 });
      setServerSummary(snapshot.summary ?? null);
      if (typeof snapshot.cascade_enabled === "boolean") {
        setCascadeEnabled(snapshot.cascade_enabled);
      }
      const shortPprt = (p: string) =>
        p.length > 16 ? `${p.slice(0, 10)}...${p.slice(-4)}` : p;

      const hydratedNodes: GraphNode[] = (snapshot.nodes || []).map((n) => {
        const nodeScore = typeof n.risk_score === "number" ? n.risk_score : n.taint_score;
        const tier: RiskTier =
          n.risk_tier === "LOW" || n.risk_tier === "MEDIUM" || n.risk_tier === "HIGH"
            ? n.risk_tier
            : nodeScore >= 0.75
              ? "HIGH"
              : nodeScore >= 0.4
                ? "MEDIUM"
                : "LOW";
        return {
          id: n.id,
          label: n.label || shortPprt(n.pprt || n.id),
          pprt: shortPprt(n.pprt || n.id),
          role: tier === "HIGH" ? "Flagged Node" : tier === "MEDIUM" ? "Elevated Risk Node" : "Live Node",
          bankNode: n.bank_id ? `${n.bank_id} (${n.masked_branch_ifsc ?? n.branch_ifsc ?? "DPIP"})` : "Live Switch",
          bankId: n.bank_id ?? null,
          branchIfsc: n.branch_ifsc ?? null,
          maskedBranchIfsc: n.masked_branch_ifsc ?? null,
          riskTier: tier,
          riskScore: nodeScore,
          taintScore: n.taint_score,
          passthrough15m: n.passthrough_ratio_15m ?? null,
          hopsToFlagged: n.hops_to_flagged ?? null,
          totalInflow: n.total_inflow,
          totalOutflow: n.total_outflow,
          layer: typeof n.layer === "number" ? n.layer : undefined,
          reasonCodes: Array.isArray(n.reason_codes) ? n.reason_codes : [],
          lastUpdated: n.last_seen ?? null,
          val: tier === "HIGH" ? 11 : tier === "MEDIUM" ? 9 : 7,
          modelTier: n.model_tier ?? null,
          modelProbability: n.model_probability ?? null,
          knownMule: Boolean(n.known_mule),
          liveRing: n.live_ring ?? null,
          held: Boolean(n.held),
          isHub: n.is_hub,
          hiddenNeighbours: n.hidden_neighbours,
          dpipStatus: n.dpip_status ?? null,
          dpipRevoked: Boolean(n.dpip_revoked),
        };
      });

      const nodeMap = new Map(hydratedNodes.map((n) => [n.id, n]));
      const hydratedLinks: GraphLink[] = [];
      const hydratedRows: DashboardTxRow[] = [];

      for (const e of snapshot.edges || []) {
        const src = e.src_pprt || e.source;
        const dst = e.dst_pprt || e.target;
        if (!src || !dst) continue;
        if (!nodeMap.has(src)) {
          nodeMap.set(src, {
            id: src,
            label: e.sender_label || shortPprt(src),
            pprt: shortPprt(src),
            role: "Sender",
            bankNode: "Live Switch",
            riskTier: "LOW",
            riskScore: 0,
            taintScore: 0,
            passthrough15m: null,
            hopsToFlagged: null,
            reasonCodes: [],
            val: 7,
          });
        }
        if (!nodeMap.has(dst)) {
          const score = e.risk_score ?? e.taint_score ?? 0;
          const tier: RiskTier =
            e.risk_tier === "LOW" || e.risk_tier === "MEDIUM" || e.risk_tier === "HIGH"
              ? e.risk_tier
              : score >= 0.75
                ? "HIGH"
                : score >= 0.4
                  ? "MEDIUM"
                  : "LOW";
          nodeMap.set(dst, {
            id: dst,
            label: e.receiver_label || shortPprt(dst),
            pprt: shortPprt(dst),
            role: "Recipient",
            bankNode: "Live Switch",
            riskTier: tier,
            riskScore: score,
            taintScore: e.taint_score ?? score,
            passthrough15m: null,
            hopsToFlagged: null,
            reasonCodes: Array.isArray(e.reasons) ? e.reasons : [],
            val: tier === "HIGH" ? 11 : tier === "MEDIUM" ? 9 : 7,
          });
        }
        const edgeScore = e.risk_score ?? e.taint_score ?? nodeMap.get(dst)?.riskScore ?? 0;
        const edgeTier: RiskTier =
          e.risk_tier === "LOW" || e.risk_tier === "MEDIUM" || e.risk_tier === "HIGH"
            ? e.risk_tier
            : edgeScore >= 0.75
              ? "HIGH"
              : edgeScore >= 0.4
                ? "MEDIUM"
                : (nodeMap.get(dst)?.riskTier ?? "LOW");
        const isHeld = e.status === "HELD";
        hydratedLinks.push({
          txId: e.tx_id ?? null,
          source: src,
          target: dst,
          amount: e.amount ?? 0,
          hop: e.hop ?? null,
          hopLabel: isHeld
            ? "Held (stopped)"
            : typeof e.hop === "number"
              ? `Hop ${e.hop}`
              : e.tx_id
                ? "Settled"
                : "Edge",
          riskTier: edgeTier,
          riskScore: edgeScore,
          isMuleEdge: edgeTier === "HIGH" || edgeTier === "MEDIUM" || edgeScore >= 0.4 || Boolean(e.is_fraud),
          status: isHeld ? "HELD" : "COMPLETED",
        });
        if (e.tx_id) {
          hydratedRows.push({
            id: `live-${e.tx_id}`,
            txId: e.tx_id,
            srcPprt: shortPprt(src),
            dstPprt: shortPprt(dst),
            amount: e.amount ?? 0,
            tier: edgeTier,
            latencyMs: 0,
            status: "COMPLETED",
            timeLabel: e.timestamp
              ? new Date(e.timestamp).toTimeString().slice(0, 8)
              : new Date().toTimeString().slice(0, 8),
            isMock: false,
          });
        }
      }

      if (options?.reset) {
        setGraphNodes(Array.from(nodeMap.values()));
        setGraphLinks(hydratedLinks);
        setTxRows(hydratedRows);
        return;
      }

      setGraphNodes((prev) => {
        const merged = new Map<string, GraphNode>();
        for (const existing of prev) {
          merged.set(existing.id, existing);
        }
        for (const incoming of nodeMap.values()) {
          const existing = merged.get(incoming.id);
          if (!existing) {
            merged.set(incoming.id, incoming);
          } else if (incoming.dpipRevoked) {
            merged.set(incoming.id, {
              ...existing,
              ...incoming,
              label:
                incoming.label && !incoming.label.startsWith("pprt_")
                  ? incoming.label
                  : existing.label || incoming.label,
              layer: typeof incoming.layer === "number" ? incoming.layer : existing.layer,
              riskTier: "LOW",
              riskScore: incoming.riskScore ?? 0.05,
              taintScore: incoming.taintScore ?? 0.05,
              held: false,
              knownMule: false,
              liveRing: null,
              dpipRevoked: true,
              dpipStatus: incoming.dpipStatus ?? "REVOKED_VERIFIED_CLEAN",
              val: 7,
              reasonCodes:
                incoming.reasonCodes.length > 0
                  ? incoming.reasonCodes
                  : ["DPIP_FREEZE_REVOKED_VERIFIED_CLEAN"],
            });
          } else {
            const mergedTier = maxRiskTier(existing.riskTier, incoming.riskTier);
            merged.set(incoming.id, {
              ...existing,
              ...incoming,
              label:
                incoming.label && !incoming.label.startsWith("pprt_")
                  ? incoming.label
                  : existing.label || incoming.label,
              layer: typeof incoming.layer === "number" ? incoming.layer : existing.layer,
              riskTier: mergedTier,
              riskScore: Math.max(existing.riskScore ?? 0, incoming.riskScore ?? 0),
              taintScore: Math.max(existing.taintScore ?? 0, incoming.taintScore ?? 0),
              totalInflow: Math.max(existing.totalInflow ?? 0, incoming.totalInflow ?? 0),
              totalOutflow: Math.max(existing.totalOutflow ?? 0, incoming.totalOutflow ?? 0),
              dpipStatus: incoming.dpipStatus ?? existing.dpipStatus ?? null,
              val: mergedTier === "HIGH" ? 11 : mergedTier === "MEDIUM" ? 9 : 7,
              reasonCodes:
                incoming.reasonCodes.length > 0 ? incoming.reasonCodes : existing.reasonCodes,
            });
          }
        }
        return Array.from(merged.values());
      });

      setGraphLinks((prev) => {
        const linkKey = (l: GraphLink) =>
          l.txId ? `tx:${l.txId}` : `pair:${l.source}->${l.target}:${l.status ?? "COMPLETED"}`;
        const merged = new Map<string, GraphLink>();
        for (const existing of prev) {
          if (
            existing.status === "PENDING" &&
            hydratedLinks.some(
              (inc) =>
                inc.source === existing.source &&
                inc.target === existing.target &&
                inc.status !== "PENDING"
            )
          ) {
            continue;
          }
          merged.set(linkKey(existing), existing);
        }
        for (const incoming of hydratedLinks) {
          if (!incoming.txId) {
            const hasRealTxForPair = Array.from(merged.values()).some(
              (l) => l.source === incoming.source && l.target === incoming.target && Boolean(l.txId)
            );
            if (hasRealTxForPair) continue;
          }
          const k = linkKey(incoming);
          const existing = merged.get(k);
          merged.set(k, existing ? { ...existing, ...incoming } : incoming);
        }
        return Array.from(merged.values());
      });

      if (hydratedRows.length > 0) {
        setTxRows((prev) => {
          const seenTxIds = new Set(prev.map((r) => r.txId));
          const additions = hydratedRows.filter((r) => !seenTxIds.has(r.txId));
          return [...additions, ...prev].slice(0, 200);
        });
        setMetrics((prev) => ({
          ...prev,
          completedPayments: Math.max(prev.completedPayments, hydratedRows.length),
        }));
      }
    } catch {
      // Keep live SSE stream active even if initial snapshot fails
    }
  }, [isLiveMode]);

  useEffect(() => {
    if (!isLiveMode) return;
    let active = true;
    void fetchCascadeMode("live")
      .then((res) => {
        if (active && typeof res.cascade_enabled === "boolean") {
          setCascadeEnabled(res.cascade_enabled);
        }
      })
      .catch(() => {
        // Ignore transient wake-up errors; hydrateLiveGraph also syncs cascade_enabled
      });
    const initTimer = setTimeout(() => {
      void hydrateLiveGraph();
    }, 0);
    const pollTimer = setInterval(() => {
      if (Date.now() < cascadeAnimatingUntilRef.current) return;
      void hydrateLiveGraph();
    }, 4000);
    return () => {
      active = false;
      clearTimeout(initTimer);
      clearInterval(pollTimer);
      for (const timer of cascadeTimersRef.current) {
        clearTimeout(timer);
      }
      cascadeTimersRef.current = [];
    };
  }, [hydrateLiveGraph, isLiveMode]);

  const handleSseEvent = useCallback((event: ParsedSseEvent) => {
    const d = event.data;
    if (!d) return;

    const shortPprt = (p: string) =>
      p.length > 16 ? `${p.slice(0, 10)}...${p.slice(-4)}` : p;

    if (event.type === "CASCADE_MODE_CHANGED") {
      if (typeof d.cascade_enabled === "boolean") {
        setCascadeEnabled(d.cascade_enabled);
      }
      void hydrateLiveGraph({ force: true });
      return;
    }

    if (event.type === "DPIP_FREEZE_REVOKED") {
      const targetPprt = typeof d.pprt === "string" ? d.pprt : "";
      if (targetPprt) {
        setGraphNodes((prev) =>
          prev.map((n) =>
            n.id === targetPprt
              ? {
                  ...n,
                  riskTier: "LOW",
                  riskScore: 0.05,
                  taintScore: 0.05,
                  held: false,
                  knownMule: false,
                  liveRing: null,
                  dpipRevoked: true,
                  dpipStatus:
                    typeof d.dpip_status === "string"
                      ? d.dpip_status
                      : "REVOKED_VERIFIED_CLEAN",
                  reasonCodes: ["DPIP_FREEZE_REVOKED_VERIFIED_CLEAN"],
                  val: 7,
                }
              : n
          )
        );
      }
      return;
    }

    if (event.type === "DPIP_DISPUTE_RAISED") {
      const targetPprt = typeof d.pprt === "string" ? d.pprt : "";
      if (targetPprt) {
        setGraphNodes((prev) =>
          prev.map((n) =>
            n.id === targetPprt
              ? {
                  ...n,
                  dpipStatus:
                    typeof d.dpip_status === "string"
                      ? d.dpip_status
                      : "DISPUTED_UNDER_INTERBANK_REVIEW",
                }
              : n
          )
        );
      }
      return;
    }

    if (event.type === "SCAM_ABORTED") {
      const abortId =
        typeof d.abort_id === "string" ? d.abort_id : `RESCUE-${Date.now()}`;
      const src = typeof d.src_pprt === "string" ? d.src_pprt : "payer";
      const dst = typeof d.dst_pprt === "string" ? d.dst_pprt : "payee";
      const amount = typeof d.amount === "number" ? d.amount : 0;
      const tier =
        d.risk_tier === "LOW" || d.risk_tier === "MEDIUM" || d.risk_tier === "HIGH"
          ? d.risk_tier
          : "HIGH";
      const timeSource = typeof d.timestamp === "string" ? d.timestamp : event.timestamp;
      setMetrics((prev) => ({
        ...prev,
        cancelledPayments: prev.cancelledPayments + 1,
      }));
      setTxRows((prev) => {
        const rowId = `abort-${abortId}`;
        if (prev.some((r) => r.id === rowId || r.txId === abortId)) return prev;
        return [
          {
            id: rowId,
            txId: abortId,
            srcPprt: shortPprt(src),
            dstPprt: shortPprt(dst),
            amount,
            tier,
            latencyMs: 0,
            status: "CANCELLED",
            timeLabel: timeSource
              ? new Date(timeSource).toTimeString().slice(0, 8)
              : new Date().toTimeString().slice(0, 8),
            isMock: false,
          },
          ...prev,
        ];
      });
      return;
    }

    if (event.type === "demo_reset") {
      for (const timer of cascadeTimersRef.current) {
        clearTimeout(timer);
      }
      cascadeTimersRef.current = [];
      cascadeAnimatingUntilRef.current = 0;
      setLiveRing(null);
      setTxRows([]);
      setGraphNodes([]);
      setGraphLinks([]);
      if (typeof d.cascade_enabled === "boolean") {
        setCascadeEnabled(d.cascade_enabled);
      }
      void hydrateLiveGraph({ force: true, reset: true });
      return;
    }

    // A mule ring caught while the money is still moving: show it, mark the accounts, refresh.
    if (
      event.type === "live_ring_detected" ||
      event.type === "live_ring_extended" ||
      event.type === "payment_held"
    ) {
      const ring = (event.type === "payment_held" ? d.ring : d) as unknown as LiveRing | null;
      if (ring && typeof ring === "object" && Array.isArray(ring.nodes)) {
        setLiveRing(ring);
        const members = new Map(ring.nodes.map((n) => [n.pprt, n]));
        setGraphNodes((prev) =>
          prev.map((n) => {
            const m = members.get(n.id);
            return m
              ? { ...n, liveRing: ring.ring_id, held: Boolean(m.held) }
              : n;
          })
        );
      }
      if (event.type === "payment_held") {
        const src = typeof d.src_pprt === "string" ? d.src_pprt : "";
        const dst = typeof d.dst_pprt === "string" ? d.dst_pprt : "";
        const amount = typeof d.amount === "number" ? d.amount : 0;
        if (src && dst) {
          setGraphLinks((prev) => [
            ...prev,
            { source: src, target: dst, amount, hopLabel: "Held (stopped)", isMuleEdge: true, status: "HELD" },
          ]);
        }
      }
      void hydrateLiveGraph();
      return;
    }

    if (event.type === "risk_scored") {
      const src = typeof d.src_pprt === "string" ? d.src_pprt : "";
      const dst = typeof d.dst_pprt === "string" ? d.dst_pprt : "";
      const amount = typeof d.amount === "number" ? d.amount : 0;
      const riskScore = typeof d.risk_score === "number" ? d.risk_score : null;
      const riskTier =
        d.risk_tier === "LOW" || d.risk_tier === "MEDIUM" || d.risk_tier === "HIGH"
          ? d.risk_tier
          : "UNKNOWN";
      const taintScore = typeof d.taint_score === "number" ? d.taint_score : null;
      const latencyMs = typeof d.latency_ms === "number" ? d.latency_ms : undefined;
      const reasonCodes = Array.isArray(d.reason_codes)
        ? d.reason_codes.filter((c): c is string => typeof c === "string")
        : [];
      if (!dst) return;

      setMetrics((prev) => ({
        ...prev,
        riskChecks: prev.riskChecks + 1,
        highRiskAssessments:
          riskTier === "HIGH" ? prev.highRiskAssessments + 1 : prev.highRiskAssessments,
        sampleLatencyMs: latencyMs ?? prev.sampleLatencyMs,
      }));

      setGraphNodes((prev) => {
        const map = new Map(prev.map((n) => [n.id, n]));
        if (src && !map.has(src)) {
          map.set(src, {
            id: src,
            label: shortPprt(src),
            pprt: shortPprt(src),
            role: "Sender",
            bankNode: "Live Switch",
            riskTier: "LOW",
            riskScore: 0,
            taintScore: 0,
            passthrough15m: null,
            hopsToFlagged: null,
            reasonCodes: [],
            val: 7,
          });
        }
        const existingDst = map.get(dst);
        const mergedTier = existingDst ? maxRiskTier(existingDst.riskTier, riskTier) : riskTier;
        map.set(dst, {
          ...existingDst,
          id: dst,
          label: existingDst?.label ?? shortPprt(dst),
          pprt: shortPprt(dst),
          role: existingDst?.role ?? "Recipient",
          bankNode: existingDst?.bankNode ?? "Live Switch",
          riskTier: mergedTier,
          riskScore: Math.max(existingDst?.riskScore ?? 0, riskScore ?? 0),
          taintScore: Math.max(existingDst?.taintScore ?? 0, taintScore ?? 0),
          passthrough15m: existingDst?.passthrough15m ?? null,
          hopsToFlagged: existingDst?.hopsToFlagged ?? null,
          reasonCodes: reasonCodes.length > 0 ? reasonCodes : (existingDst?.reasonCodes ?? []),
          lastUpdated: event.timestamp ?? new Date().toISOString(),
          val: mergedTier === "HIGH" ? 11 : mergedTier === "MEDIUM" ? 9 : 7,
        });
        return Array.from(map.values());
      });

      if (src) {
        setGraphLinks((prev) => [
          ...prev.filter((l) => !(l.source === src && l.target === dst && l.status === "PENDING")),
          {
            source: src,
            target: dst,
            amount,
            hopLabel: "Pending",
            riskTier,
            riskScore,
            isMuleEdge: riskTier === "HIGH" || riskTier === "MEDIUM",
            status: "PENDING",
          },
        ]);
      }
      return;
    }

    if (event.type === "tx_ingested") {
      const src = typeof d.src_pprt === "string" ? d.src_pprt : "";
      const dst = typeof d.dst_pprt === "string" ? d.dst_pprt : "";
      const amount = typeof d.amount === "number" ? d.amount : 0;
      const hop = typeof d.hop === "number" && Number.isFinite(d.hop) ? d.hop : 1;
      const txId = typeof d.tx_id === "string" ? d.tx_id : `TX-${Date.now()}`;
      const senderLabel = typeof d.sender_label === "string" ? d.sender_label : shortPprt(src);
      const receiverLabel = typeof d.receiver_label === "string" ? d.receiver_label : shortPprt(dst);
      const senderTaint = typeof d.sender_taint === "number" ? d.sender_taint : 0;
      const taintScore =
        typeof d.taint_score === "number"
          ? d.taint_score
          : typeof d.receiver_taint === "number"
            ? d.receiver_taint
            : 0;
      const riskScore =
        typeof d.risk_score === "number" ? d.risk_score : taintScore;
      const incomingReasons = Array.isArray(d.reason_codes)
        ? d.reason_codes.filter((c): c is string => typeof c === "string")
        : Array.isArray(d.reasons)
          ? d.reasons.filter((c): c is string => typeof c === "string")
          : [];
      const riskTier: RiskTier =
        d.risk_tier === "LOW" || d.risk_tier === "MEDIUM" || d.risk_tier === "HIGH"
          ? d.risk_tier
          : riskScore >= 0.75
            ? "HIGH"
            : riskScore >= 0.4
              ? "MEDIUM"
              : "LOW";
      const timeSource = typeof d.timestamp === "string" ? d.timestamp : event.timestamp;
      if (!src || !dst) return;

      const applyTxIngestedHop = () => {
        setMetrics((prev) => ({
          ...prev,
          completedPayments: prev.completedPayments + 1,
        }));

        setGraphNodes((prev) => {
          const map = new Map(prev.map((n) => [n.id, n]));
          const existingSrc = map.get(src);
          const inferredSrcLayer =
            typeof d.src_layer === "number"
              ? d.src_layer
              : existingSrc?.layer ?? (hop === 1 ? 0 : hop === 2 ? 1 : hop === 3 ? 2 : 0);
          map.set(src, {
            id: src,
            label: existingSrc?.label ?? senderLabel,
            pprt: shortPprt(src),
            role: existingSrc?.role ?? "Sender",
            bankNode: existingSrc?.bankNode ?? "Live Switch",
            bankId: existingSrc?.bankId ?? null,
            branchIfsc: existingSrc?.branchIfsc ?? null,
            maskedBranchIfsc: existingSrc?.maskedBranchIfsc ?? null,
            riskTier: existingSrc?.riskTier ?? (senderTaint >= 0.75 ? "HIGH" : senderTaint >= 0.4 ? "MEDIUM" : "LOW"),
            riskScore: existingSrc?.riskScore ?? senderTaint,
            taintScore: Math.max(existingSrc?.taintScore ?? 0, senderTaint),
            passthrough15m: existingSrc?.passthrough15m ?? null,
            hopsToFlagged: existingSrc?.hopsToFlagged ?? null,
            totalInflow: existingSrc?.totalInflow ?? 0,
            totalOutflow: (existingSrc?.totalOutflow ?? 0) + amount,
            layer: inferredSrcLayer,
            reasonCodes: existingSrc?.reasonCodes ?? [],
            lastUpdated: timeSource ?? new Date().toISOString(),
            val: existingSrc?.val ?? 7,
          });

          const existingDst = map.get(dst);
          const inferredDstLayer =
            typeof d.dst_layer === "number"
              ? d.dst_layer
              : existingDst?.layer ?? Math.min(3, Math.max(1, hop));
          const mergedDstTier = existingDst
            ? maxRiskTier(existingDst.riskTier, riskTier)
            : riskTier;
          const mergedDstScore = Math.max(existingDst?.riskScore ?? 0, riskScore);
          map.set(dst, {
            id: dst,
            label: existingDst?.label ?? receiverLabel,
            pprt: shortPprt(dst),
            role: mergedDstTier === "HIGH" ? "Flagged Node" : mergedDstTier === "MEDIUM" ? "Elevated Risk Node" : (existingDst?.role ?? "Recipient"),
            bankNode: existingDst?.bankNode ?? "Live Switch",
            bankId: existingDst?.bankId ?? null,
            branchIfsc: existingDst?.branchIfsc ?? null,
            maskedBranchIfsc: existingDst?.maskedBranchIfsc ?? null,
            riskTier: mergedDstTier,
            riskScore: mergedDstScore,
            taintScore: Math.max(existingDst?.taintScore ?? 0, taintScore),
            passthrough15m: existingDst?.passthrough15m ?? null,
            hopsToFlagged: existingDst?.hopsToFlagged ?? null,
            totalInflow: (existingDst?.totalInflow ?? 0) + amount,
            totalOutflow: existingDst?.totalOutflow ?? 0,
            layer: inferredDstLayer,
            reasonCodes: incomingReasons.length > 0 ? incomingReasons : (existingDst?.reasonCodes ?? []),
            lastUpdated: timeSource ?? new Date().toISOString(),
            val: mergedDstTier === "HIGH" ? 11 : mergedDstTier === "MEDIUM" ? 9 : 7,
          });
          return Array.from(map.values());
        });

        setGraphLinks((prev) => {
          const filtered = prev.filter(
            (l) =>
              !(l.source === src && l.target === dst && l.status === "PENDING") &&
              !(l.txId && l.txId === txId)
          );
          return [
            ...filtered,
            {
              txId,
              source: src,
              target: dst,
              amount,
              hop,
              hopLabel: `Hop ${hop}`,
              riskTier,
              riskScore,
              isMuleEdge: riskTier === "HIGH" || riskTier === "MEDIUM" || riskScore >= 0.4 || Boolean(d.is_fraud),
              status: "COMPLETED",
            },
          ];
        });

        setTxRows((prev) => {
          const rowId = `live-${txId}`;
          if (prev.some((r) => r.id === rowId || r.txId === txId)) {
            return prev;
          }
          return [
            {
              id: rowId,
              txId,
              srcPprt: shortPprt(src),
              dstPprt: shortPprt(dst),
              amount,
              tier: riskTier,
              latencyMs: 0,
              status: "COMPLETED",
              timeLabel: timeSource
                ? new Date(timeSource).toTimeString().slice(0, 8)
                : new Date().toTimeString().slice(0, 8),
              isMock: false,
            },
            ...prev,
          ];
        });
      };

      // Pause 4s background polling for 2000ms after any tx_ingested event so staggered hop animations never overwrite
      cascadeAnimatingUntilRef.current = Math.max(
        cascadeAnimatingUntilRef.current,
        Date.now() + 2000
      );
      const delayMs = hop >= 3 ? 800 : hop === 2 ? 400 : 0;
      if (delayMs === 0) {
        applyTxIngestedHop();
      } else {
        const timer = setTimeout(() => {
          cascadeTimersRef.current = cascadeTimersRef.current.filter((t) => t !== timer);
          applyTxIngestedHop();
        }, delayMs);
        cascadeTimersRef.current.push(timer);
      }
    }
  }, [hydrateLiveGraph]);

  const { connectionState, logs, lastError, appendMockLog, setLogs } = useEventStream(
    apiMode,
    handleSseEvent
  );

  // Mule layers: risky accounts and 1-3 payments around them; everything else folded into counts.
  const muleView = useMemo(
    () => (viewMode === "mule" ? computeMuleView(graphNodes, graphLinks, 3, { cascadeEnabled }) : null),
    [viewMode, graphNodes, graphLinks, cascadeEnabled]
  );
  const muleSummary = useMemo(() => {
    if (!muleView) return null;
    return {
      ...muleView.summary,
      hiddenNodes: Math.max(muleView.summary.hiddenNodes, serverSummary?.hidden_nodes ?? 0),
      hiddenLinks: Math.max(muleView.summary.hiddenLinks, serverSummary?.hidden_edges ?? 0),
    };
  }, [muleView, serverSummary]);

  const appUrl =
    typeof window !== "undefined"
      ? `${window.location.origin}/judge`
      : "https://vajrasense.vercel.app/judge";

  const handleSimulateMuleChain = async () => {
    if (isSimulatingChain) return;
    setIsSimulatingChain(true);

    const hops = [
      {
        step: 1,
        txId: `SIM-${Math.floor(10000 + Math.random() * 89999)}`,
        src: "pprt_9f82c1a0...e41b",
        dst: "pprt_5e11a8b2...91d0",
        amount: 25000,
        tier: "MEDIUM" as const,
        detail: "Simulated Hop 1: Victim U -> Mule A (₹25,000)",
      },
      {
        step: 2,
        txId: `SIM-${Math.floor(10000 + Math.random() * 89999)}`,
        src: "pprt_5e11a8b2...91d0",
        dst: "pprt_3a71b0e4...8c20",
        amount: 23000,
        tier: "HIGH" as const,
        detail: "Simulated Hop 2: Mule A -> Mule B (₹23,000, 15m velocity > 0.85)",
      },
      {
        step: 3,
        txId: `SIM-${Math.floor(10000 + Math.random() * 89999)}`,
        src: "pprt_3a71b0e4...8c20",
        dst: "pprt_7c12d9a1...0f92",
        amount: 21000,
        tier: "HIGH" as const,
        detail: "Simulated Hop 3: Mule B -> Cash-out C (₹21,000, gamma=0.75 decay)",
      },
    ];

    for (const hop of hops) {
      setHighlightStep(hop.step);
      setMetrics((prev) => ({
        ...prev,
        riskChecks: prev.riskChecks + 1,
        highRiskAssessments:
          hop.tier === "HIGH" ? prev.highRiskAssessments + 1 : prev.highRiskAssessments,
      }));
      setTxRows((prev) => [
        {
          id: `sim-${Date.now()}-${hop.step}`,
          txId: hop.txId,
          srcPprt: hop.src,
          dstPprt: hop.dst,
          amount: hop.amount,
          tier: hop.tier,
          latencyMs: 14.2,
          status: "COOLING_OFF",
          timeLabel: new Date().toTimeString().slice(0, 8),
          isMock: true,
        },
        ...prev,
      ]);
      appendMockLog({
        eventType: "TAINT_PROPAGATE",
        pprtSnippet: hop.dst,
        detail: hop.detail,
        latencyMs: 14.2,
        tier: hop.tier,
      });
      await new Promise((r) => setTimeout(r, 850));
    }

    setHighlightStep(null);
    setIsSimulatingChain(false);
  };

  const handleSimulateGenuine = () => {
    const txId = `SIM-${Math.floor(10000 + Math.random() * 89999)}`;
    setMetrics((prev) => ({
      ...prev,
      riskChecks: prev.riskChecks + 1,
      completedPayments: prev.completedPayments + 1,
    }));
    setTxRows((prev) => [
      {
        id: `gen-${Date.now()}`,
        txId,
        srcPprt: "pprt_9f82c1a0...e41b",
        dstPprt: "pprt_1b04e2c9...44aa",
        amount: 650,
        tier: "LOW",
        latencyMs: 9.4,
        status: "COMPLETED",
        timeLabel: new Date().toTimeString().slice(0, 8),
        isMock: true,
      },
      ...prev,
    ]);
    appendMockLog({
      eventType: "RISK_SCORE",
      pprtSnippet: "pprt_1b04e2c9...44aa",
      detail: `Mock genuine payment ${txId} verified LOW risk`,
      latencyMs: 9.4,
      tier: "LOW",
    });
  };

  const [isSimulatingScenario, setIsSimulatingScenario] = useState(false);

  const handleSimulateScenario = async (tier: ScenarioTier) => {
    if (isSimulatingScenario) return;
    setIsSimulatingScenario(true);
    try {
      const res = await simulateScenario(tier, apiMode);
      const shortPprt =
        res.payee_pprt.length > 14
          ? `${res.payee_pprt.slice(0, 6)}...${res.payee_pprt.slice(-4)}`
          : res.payee_pprt;

      setMetrics((prev) => ({
        ...prev,
        riskChecks: prev.riskChecks + 1,
        highRiskAssessments:
          res.risk_tier === "HIGH"
            ? prev.highRiskAssessments + 1
            : prev.highRiskAssessments,
        completedPayments:
          res.risk_tier === "LOW"
            ? prev.completedPayments + 1
            : prev.completedPayments,
      }));

      if (apiMode === "live") {
        await hydrateLiveGraph({ force: true });
      } else {
        const txId = res.tx_ids[0] || `SIM-${Date.now().toString().slice(-6)}`;
        setTxRows((prev) => [
          {
            id: `scen-${Date.now()}`,
            txId,
            srcPprt: "pprt_sim_payer",
            dstPprt: shortPprt,
            amount: res.actual_tier === "HIGH" ? 42500 : res.actual_tier === "MEDIUM" ? 8500 : 480,
            tier: res.risk_tier,
            latencyMs: 12.1,
            status:
              res.risk_tier === "HIGH"
                ? "CANCELLED"
                : res.risk_tier === "MEDIUM"
                ? "COOLING_OFF"
                : "COMPLETED",
            timeLabel: new Date().toTimeString().slice(0, 8),
            isMock: true,
          },
          ...prev,
        ]);
      }

      appendMockLog({
        eventType: "RISK_SCORE",
        pprtSnippet: shortPprt,
        detail: `Scenario ${res.actual_tier} (${Math.round(res.risk_score * 100)}/100) • ${res.intervention_mode}`,
        latencyMs: 12.1,
        tier: res.risk_tier,
      });
    } catch {
      // Keep dashboard responsive even if backend wakes up slowly
    } finally {
      setIsSimulatingScenario(false);
    }
  };

  const handleToggleCascade = async () => {
    if (isTogglingCascade) return;
    const target = !cascadeEnabled;
    setIsTogglingCascade(true);
    setCascadeEnabled(target);
    try {
      const res = await setCascadeMode(target, apiMode);
      setCascadeEnabled(Boolean(res.cascade_enabled));
      if (apiMode === "live") {
        await hydrateLiveGraph({ force: true });
      }
    } catch {
      setCascadeEnabled(!target);
    } finally {
      setIsTogglingCascade(false);
    }
  };

  const handleResetDemo = async () => {
    if (isResettingDemo) return;
    if (apiMode === "live") {
      setIsResettingDemo(true);
      try {
        const res = await resetDemoBackend("live", { enableCascade: false });
        setCascadeEnabled(Boolean(res.cascade_enabled));
        setLiveRing(null);
        setTxRows([]);
        setGraphNodes([]);
        setGraphLinks([]);
        setMetrics({
          riskChecks: 0,
          highRiskAssessments: 0,
          completedPayments: 0,
          cancelledPayments: 0,
          sampleLatencyMs: 0,
        });
        await hydrateLiveGraph({ force: true, reset: true });
      } catch {
        // Keep dashboard interactive if backend is restarting
      } finally {
        setIsResettingDemo(false);
      }
      return;
    }
    setCascadeEnabled(false);
    setMetrics(INITIAL_METRICS);
    setTxRows(INITIAL_TX_ROWS);
    setGraphNodes(INITIAL_GRAPH_NODES);
    setGraphLinks(INITIAL_GRAPH_LINKS);
    setLogs(INITIAL_AUDIT_LOGS);
    setHighlightStep(null);
    setLiveRing(null);
  };

  const showAll = section === "overview";

  return (
    <div className="min-h-screen bg-[#09090B] text-[#FAFAFA] flex flex-col lg:flex-row">
      <Sidebar active={section} onSelect={setSection} />

      <main className="flex-1 min-w-0 p-4 sm:p-6 space-y-6 overflow-y-auto">
        {healthStatus === "waking" && (
          <div className="px-3.5 py-2 rounded-lg bg-[#111113] border border-[#27272A] text-xs text-[#A1A1AA] flex items-center gap-2">
            <span className="w-2 h-2 rounded-full bg-amber-400 animate-pulse" />
            <span>Waking up live Render backend (`/health`)...</span>
          </div>
        )}
        {healthStatus === "error" && healthError && (
          <div className="px-3.5 py-2 rounded-lg bg-[#111113] border border-[#27272A] text-xs text-[#FF4757] flex items-center gap-2">
            <span>Backend health check warning: {healthError}</span>
          </div>
        )}
        {/* Top Command Centre Header */}
        <header className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-[#27272A]">
          <div>
            <h1 className="text-xl sm:text-2xl font-semibold text-[#FAFAFA] tracking-tight">
              Fraud Intelligence Command Centre
            </h1>
            <p className="text-xs text-[#A1A1AA] mt-0.5">
              Cross-bank mule detection and pre-PIN risk intelligence
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={isSimulatingScenario}
              onClick={() => handleSimulateScenario("LOW")}
              className="px-2.5 py-1 rounded-md bg-[#18181B] border border-[#22C55E]/40 hover:border-[#22C55E] text-[11px] font-medium text-[#22C55E] transition-colors cursor-pointer disabled:opacity-50"
            >
              Simulate Low
            </button>
            <button
              type="button"
              disabled={isSimulatingScenario}
              onClick={() => handleSimulateScenario("MEDIUM")}
              className="px-2.5 py-1 rounded-md bg-[#18181B] border border-[#F59E0B]/40 hover:border-[#F59E0B] text-[11px] font-medium text-[#F59E0B] transition-colors cursor-pointer disabled:opacity-50"
            >
              Simulate Medium
            </button>
            <button
              type="button"
              disabled={isSimulatingScenario}
              onClick={() => handleSimulateScenario("HIGH")}
              className="px-2.5 py-1 rounded-md bg-[#18181B] border border-[#EF4444]/40 hover:border-[#EF4444] text-[11px] font-medium text-[#EF4444] transition-colors cursor-pointer disabled:opacity-50"
            >
              Simulate High
            </button>
            <button
              type="button"
              disabled={isSimulatingScenario}
              onClick={() => handleSimulateScenario("RANDOM")}
              className="px-2.5 py-1 rounded-md bg-[#18181B] border border-[#00D4AA]/40 hover:border-[#00D4AA] text-[11px] font-medium text-[#00D4AA] transition-colors cursor-pointer disabled:opacity-50"
            >
              Simulate Random Case
            </button>
            <button
              type="button"
              disabled={isSimulatingScenario || !isLiveMode}
              onClick={() => {
                setLiveRing(null);
                setViewMode("mule");
                void handleSimulateScenario("LIVE_RING");
              }}
              title={isLiveMode ? "A scam chain unfolds among normal payments; watch it get caught" : "Needs the live backend"}
              className="px-2.5 py-1 rounded-md bg-[#18181B] border border-[#FACC15]/40 hover:border-[#FACC15] text-[11px] font-medium text-[#FACC15] transition-colors cursor-pointer disabled:opacity-50"
            >
              Live Mule Ring
            </button>
            <button
              type="button"
              disabled={isResettingDemo}
              onClick={() => void handleResetDemo()}
              className="px-2.5 py-1 rounded-md bg-[#18181B] border border-[#27272A] hover:border-[#A1A1AA] text-[11px] font-medium text-[#FAFAFA] transition-colors cursor-pointer disabled:opacity-50"
            >
              {isResettingDemo ? "Resetting..." : "Reset Demo"}
            </button>
            <button
              type="button"
              role="switch"
              aria-checked={cascadeEnabled}
              disabled={isTogglingCascade}
              onClick={() => void handleToggleCascade()}
              title="Toggle 3-Layer proportional mule distribution cascade on Layer-1 payments"
              className={`inline-flex items-center gap-2 px-2.5 py-1 rounded-md border text-[11px] font-medium transition-colors cursor-pointer disabled:opacity-50 ${
                cascadeEnabled
                  ? "bg-[#EF4444]/15 border-[#EF4444]/60 text-[#FCA5A5]"
                  : "bg-[#18181B] border-[#27272A] text-[#A1A1AA] hover:border-[#71717A]"
              }`}
            >
              <span
                className={`w-6 h-3.5 rounded-full p-0.5 transition-colors flex items-center ${
                  cascadeEnabled ? "bg-[#EF4444]" : "bg-[#27272A]"
                }`}
              >
                <span
                  className={`w-2.5 h-2.5 rounded-full bg-white transition-transform ${
                    cascadeEnabled ? "translate-x-2.5" : "translate-x-0"
                  }`}
                />
              </span>
              <span>Mule Cascade: {cascadeEnabled ? "ON" : "OFF"}</span>
            </button>
            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-md bg-[#18181B] border border-[#27272A] text-xs text-[#A1A1AA]">
              <Lock className="w-3.5 h-3.5 text-[#71717A]" />
              Pseudonymous Risk Processing
            </span>
          </div>
        </header>

        {showAll && (
          <Overview
            metrics={metrics}
            apiMode={apiMode}
            sseState={connectionState}
            healthStatus={healthStatus}
            health={health}
          />
        )}

        {(showAll || section === "network") && (
          <MuleNetwork
            nodes={muleView ? muleView.nodes : graphNodes}
            links={muleView ? muleView.links : graphLinks}
            activeHighlightStep={highlightStep}
            viewMode={viewMode}
            onViewModeChange={setViewMode}
            summary={muleSummary}
            allNodes={graphNodes}
            liveRing={liveRing}
            onNodeStateUpdate={(nodeId, patch) => {
              setGraphNodes((prev) =>
                prev.map((n) => (n.id === nodeId ? { ...n, ...patch } : n))
              );
            }}
          />
        )}

        {(showAll || section === "transactions") && (
          <TransactionFeed rows={txRows} />
        )}

        {(showAll || section === "crossbank") && (
          <section className="rounded-xl bg-[#18181B] border border-[#27272A] p-5">
            <div className="flex items-center gap-2 mb-3">
              <Building2 className="w-4 h-4 text-[#A1A1AA]" />
              <h3 className="text-sm font-medium text-[#FAFAFA]">
                Cross-Bank PPRT Intelligence (Simulation Mode)
              </h3>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
              {[
                {
                  bank: "Bank A Switch (Origin)",
                  pprt: "pprt_9f82c1a0...e41b",
                  note: "HSM computes deterministic PPRT without sharing raw VPA",
                },
                {
                  bank: "Bank B Switch (Mule A)",
                  pprt: "pprt_5e11a8b2...91d0",
                  note: "Outflow/Inflow 15m > 0.85 across multiple counterparties",
                },
                {
                  bank: "Bank C/D Switch (Mule B → C)",
                  pprt: "pprt_3a71b0e4...8c20",
                  note: "Decayed taint propagated across bank boundaries",
                },
              ].map((item) => (
                <div
                  key={item.bank}
                  className="p-3.5 rounded-lg bg-[#111113] border border-[#27272A] space-y-1.5"
                >
                  <div className="font-medium text-[#FAFAFA]">{item.bank}</div>
                  <div className="font-mono text-[#A1A1AA] text-[11px]">{item.pprt}</div>
                  <p className="text-[#71717A] text-[11px] leading-relaxed">
                    {item.note}
                  </p>
                </div>
              ))}
            </div>
          </section>
        )}

        {(showAll || section === "explainability") && (
          <section className="rounded-xl bg-[#18181B] border border-[#27272A] p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <BrainCircuit className="w-4 h-4 text-[#A1A1AA]" />
                <h3 className="text-sm font-medium text-[#FAFAFA]">
                  AI Explainability (Reason Codes &amp; Latency Telemetry)
                </h3>
              </div>
              <span className="text-[10px] px-2 py-0.5 rounded bg-[#202023] border border-[#27272A] text-[#A1A1AA]">
                {apiMode === "live"
                  ? "Live Mode"
                  : "Simulation Mode"}
              </span>
            </div>

            <div className="space-y-2 text-xs">
              {explainReasonCodes([
                "HIGH_PASSTHROUGH_VELOCITY_15M",
                "2_HOP_MULE_TAINT_PROXIMITY",
                "RAPID_FAN_OUT_HOLD_TIME_UNDER_45S",
              ]).map((item) => (
                <div
                  key={item.code}
                  className="p-3 rounded-lg bg-[#111113] border border-[#27272A] flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                >
                  <div>
                    <div className="font-mono text-[#FAFAFA] text-[11px]">
                      {item.code}
                    </div>
                    <div className="text-[#A1A1AA] mt-0.5">
                      {item.commandCentreText}
                    </div>
                  </div>
                  <span className="text-[10px] px-2 py-0.5 rounded bg-[#202023] border border-[#27272A] text-[#71717A] self-start sm:self-center">
                    Reason Signal
                  </span>
                </div>
              ))}
            </div>

            {(() => {
              const stats = computeLatencyStats(txRows.map((r) => r.latencyMs));
              return (
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-2 border-t border-[#27272A] text-xs">
                  <div className="p-2.5 rounded-lg bg-[#111113] border border-[#27272A]">
                    <div className="text-[10px] text-[#71717A]">Sample Count</div>
                    <div className="font-mono text-[#FAFAFA] font-medium">{stats.count}</div>
                  </div>
                  <div className="p-2.5 rounded-lg bg-[#111113] border border-[#27272A]">
                    <div className="text-[10px] text-[#71717A]">Avg Latency</div>
                    <div className="font-mono text-[#FAFAFA] font-medium">
                      {stats.avgMs !== null ? `${stats.avgMs} ms` : "Unavailable"}
                    </div>
                  </div>
                  <div className="p-2.5 rounded-lg bg-[#111113] border border-[#27272A]">
                    <div className="text-[10px] text-[#71717A]">Median Latency</div>
                    <div className="font-mono text-[#FAFAFA] font-medium">
                      {stats.medianMs !== null ? `${stats.medianMs} ms` : "Unavailable"}
                    </div>
                  </div>
                  <div className="p-2.5 rounded-lg bg-[#111113] border border-[#27272A]">
                    <div className="text-[10px] text-[#71717A]">P95 Latency</div>
                    <div className="font-mono text-[#A1A1AA] font-medium">
                      {stats.p95Ms !== null ? `${stats.p95Ms} ms` : "Unavailable"}
                    </div>
                  </div>
                </div>
              );
            })()}
          </section>
        )}

        {(showAll || section === "privacy") && (
          <div className="space-y-6">
            <PrivacyAudit
              logs={logs}
              connectionState={connectionState}
              lastError={lastError}
            />

            {/* Cryptographic Intelligence Panel (Command Centre Only) */}
            {(() => {
              const latestOprf = logs.find(
                (l) => l.eventType === "OPRF_EVAL" || l.pprtSnippet
              );
              return (
                <section className="rounded-xl bg-[#18181B] border border-[#27272A] p-5 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h3 className="text-sm font-medium text-[#FAFAFA]">
                        Cryptographic Intelligence
                      </h3>
                      <p className="text-[11px] text-[#71717A] mt-0.5">
                        Authorized OPRF telemetry from SSE stream. Raw VPAs, PINs, and blinding scalars are never transmitted.
                      </p>
                    </div>
                    <span className="text-[10px] px-2 py-0.5 rounded bg-[#202023] border border-[#27272A] text-[#A1A1AA] font-mono">
                      {apiMode === "live" ? "LIVE MODE" : "MOCK MODE"}
                    </span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
                    <div className="p-3 rounded-lg bg-[#111113] border border-[#27272A]">
                      <div className="text-[10px] text-[#71717A]">Blinded Point B</div>
                      <div className="font-mono text-[#FAFAFA] mt-1 truncate">
                        Unavailable
                      </div>
                    </div>
                    <div className="p-3 rounded-lg bg-[#111113] border border-[#27272A]">
                      <div className="text-[10px] text-[#71717A]">Evaluated Point E</div>
                      <div className="font-mono text-[#FAFAFA] mt-1 truncate">
                        Unavailable
                      </div>
                    </div>
                    <div className="p-3 rounded-lg bg-[#111113] border border-[#27272A]">
                      <div className="text-[10px] text-[#71717A]">Derived PPRT</div>
                      <div className="font-mono text-[#FAFAFA] mt-1 truncate">
                        {latestOprf?.pprtSnippet || "Unavailable"}
                      </div>
                    </div>
                    <div className="p-3 rounded-lg bg-[#111113] border border-[#27272A]">
                      <div className="text-[10px] text-[#71717A]">OPRF Protocol</div>
                      <div className="font-mono text-[#FAFAFA] mt-1">
                        RFC 9497 ristretto255-SHA512
                      </div>
                    </div>
                    <div className="p-3 rounded-lg bg-[#111113] border border-[#27272A]">
                      <div className="text-[10px] text-[#71717A]">Processing Status</div>
                      <div className="font-mono text-[#FAFAFA] mt-1">
                        {connectionState}
                      </div>
                    </div>
                    <div className="p-3 rounded-lg bg-[#111113] border border-[#27272A]">
                      <div className="text-[10px] text-[#71717A]">OPRF Latency</div>
                      <div className="font-mono text-[#FAFAFA] mt-1">
                        Unavailable
                      </div>
                    </div>
                    <div className="p-3 rounded-lg bg-[#111113] border border-[#27272A]">
                      <div className="text-[10px] text-[#71717A]">Processing Timestamp</div>
                      <div className="font-mono text-[#FAFAFA] mt-1">
                        {latestOprf?.timestamp || "Unavailable"}
                      </div>
                    </div>
                    <div className="p-3 rounded-lg bg-[#111113] border border-[#27272A]">
                      <div className="text-[10px] text-[#71717A]">Environment Mode</div>
                      <div className="font-mono text-[#FAFAFA] mt-1">
                        {apiMode === "live" ? "Live Backend" : "Local Mock"}
                      </div>
                    </div>
                  </div>
                </section>
              );
            })()}
          </div>
        )}

        {(showAll || section === "controls") && (
          <DemoControls
            onSimulateMuleChain={handleSimulateMuleChain}
            onSimulateGenuine={handleSimulateGenuine}
            onResetDemo={handleResetDemo}
            onSimulateScenario={handleSimulateScenario}
            isSimulatingChain={isSimulatingChain}
            isSimulatingScenario={isSimulatingScenario}
            appUrl={appUrl}
          />
        )}
      </main>
    </div>
  );
}
