"use client";

import dynamic from "next/dynamic";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ZoomIn, ZoomOut, Maximize2, RotateCcw, ShieldAlert, CheckCircle2, Lock } from "lucide-react";
import { getApiMode, notifyHomeBank } from "@/lib/api";
import { formatInr } from "@/lib/utils";
import { computeFlowColumns, resolveCascadeLayer, type MuleViewSummary } from "@/lib/mule-view";
import { PprtDirectorySearch } from "./PprtDirectorySearch";
import type { GraphViewMode, LiveRing, RiskTier } from "@/types/api";

const ForceGraph2D = dynamic(() => import("react-force-graph-2d"), {
  ssr: false,
  loading: () => (
    <div className="h-[380px] flex items-center justify-center text-xs text-slate-400">
      Loading interactive graph canvas...
    </div>
  ),
});

export interface GraphNode {
  id: string;
  label: string;
  pprt: string;
  role: string;
  bankNode: string | null;
  bankId?: string | null;
  branchIfsc?: string | null;
  maskedBranchIfsc?: string | null;
  riskTier: RiskTier;
  riskScore: number | null;
  taintScore: number | null;
  passthrough15m: number | null;
  hopsToFlagged: number | null;
  reasonCodes: string[];
  incomingCount?: number;
  outgoingCount?: number;
  totalReceived?: number;
  totalTransferred?: number;
  totalInflow?: number;
  totalOutflow?: number;
  lastUpdated?: string | null;
  val: number;
  /** Mule model (RBIH data) tier and calibrated probability, when the model knows this PPRT. */
  modelTier?: RiskTier | null;
  modelProbability?: number | null;
  knownMule?: boolean;
  liveRing?: string | null;
  held?: boolean;
  /** Mule view: 0 = risky seed, 1+ = steps from a seed. */
  layer?: number;
  isHub?: boolean;
  hiddenNeighbours?: number;
}

export interface GraphLink {
  txId?: string | null;
  source: string;
  target: string;
  amount: number;
  hop?: number | null;
  hopLabel: string;
  riskTier?: RiskTier;
  riskScore?: number | null;
  isMuleEdge: boolean;
  status?: "PENDING" | "COMPLETED" | "CANCELLED" | "FAILED" | "HELD";
}

export const INITIAL_GRAPH_NODES: GraphNode[] = [
  {
    id: "U",
    label: "Victim U",
    pprt: "pprt_9f82c1a0...e41b",
    role: "Originating Sender",
    bankNode: "Bank A Switch (Sim)",
    riskTier: "LOW",
    riskScore: 0.04,
    taintScore: 0.04,
    passthrough15m: 0.12,
    hopsToFlagged: null,
    reasonCodes: ["LOW_VELOCITY_ESTABLISHED_COUNTERPARTY"],
    val: 7,
  },
  {
    id: "A",
    label: "Mule A",
    pprt: "pprt_5e11a8b2...91d0",
    role: "First-Hop Collector",
    bankNode: "Bank B Switch (Sim)",
    riskTier: "MEDIUM",
    riskScore: 0.68,
    taintScore: 0.68,
    passthrough15m: 0.89,
    hopsToFlagged: 1,
    reasonCodes: ["HIGH_PASSTHROUGH_VELOCITY_15M"],
    val: 9,
  },
  {
    id: "B",
    label: "Mule B",
    pprt: "pprt_3a71b0e4...8c20",
    role: "High-Velocity Layering",
    bankNode: "Bank C Switch (Sim)",
    riskTier: "HIGH",
    riskScore: 0.87,
    taintScore: 0.87,
    passthrough15m: 0.92,
    hopsToFlagged: 2,
    reasonCodes: ["HIGH_PASSTHROUGH_VELOCITY_15M", "2_HOP_MULE_TAINT_PROXIMITY"],
    val: 11,
  },
  {
    id: "C",
    label: "Cash-out C",
    pprt: "pprt_7c12d9a1...0f92",
    role: "3-Hop Layering Exit",
    bankNode: "Bank D Switch (Sim)",
    riskTier: "HIGH",
    riskScore: 0.79,
    taintScore: 0.79,
    passthrough15m: 0.88,
    hopsToFlagged: 3,
    reasonCodes: ["3_HOP_MULE_TAINT_PROXIMITY", "RAPID_FAN_OUT_HOLD_TIME_UNDER_45S"],
    val: 10,
  },
  {
    id: "M1",
    label: "Merchant V",
    pprt: "pprt_1b04e2c9...44aa",
    role: "Verified Retail Node",
    bankNode: "Bank A Switch (Sim)",
    riskTier: "LOW",
    riskScore: 0.02,
    taintScore: 0.02,
    passthrough15m: 0.09,
    hopsToFlagged: null,
    reasonCodes: ["LOW_VELOCITY_ESTABLISHED_COUNTERPARTY"],
    val: 7,
  },
];

export const INITIAL_GRAPH_LINKS: GraphLink[] = [
  {
    source: "U",
    target: "A",
    amount: 25000,
    hopLabel: "U → A (₹25,000)",
    isMuleEdge: true,
  },
  {
    source: "A",
    target: "B",
    amount: 24500,
    hopLabel: "A → B (₹24,500)",
    isMuleEdge: true,
  },
  {
    source: "B",
    target: "C",
    amount: 24000,
    hopLabel: "B → C (₹24,000)",
    isMuleEdge: true,
  },
  {
    source: "U",
    target: "M1",
    amount: 650,
    hopLabel: "U → V (₹650)",
    isMuleEdge: false,
  },
];

const DEMO_POSITIONS: Record<string, { fx: number; fy: number; shortId: string; hopText: string }> = {
  U: { fx: -210, fy: -35, shortId: "U", hopText: "Origin" },
  A: { fx: -70, fy: -35, shortId: "A", hopText: "Hop 1" },
  B: { fx: 70, fy: -35, shortId: "B", hopText: "Hop 2" },
  C: { fx: 210, fy: -35, shortId: "C", hopText: "Hop 3" },
  M1: { fx: -140, fy: 95, shortId: "V", hopText: "Baseline" },
};

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type ForceGraphRef = any;

interface CollidableSimNode {
  x?: number;
  y?: number;
  vx?: number;
  vy?: number;
}

/**
 * Lightweight D3-compatible collision force ensuring nodes stay separated
 * by at least `radius * 2` without requiring a direct `d3-force` import.
 */
function createCollideForce(radius: number) {
  let simNodes: CollidableSimNode[] = [];
  const minDist = radius * 2;

  const force = (alpha: number) => {
    for (let i = 0; i < simNodes.length; i++) {
      const a = simNodes[i];
      const ax = a.x ?? 0;
      const ay = a.y ?? 0;
      for (let j = i + 1; j < simNodes.length; j++) {
        const b = simNodes[j];
        const dx = ax - (b.x ?? 0) || 0.01;
        const dy = ay - (b.y ?? 0) || 0.01;
        const dist = Math.hypot(dx, dy);
        if (dist > 0 && dist < minDist) {
          const push = ((minDist - dist) / dist) * alpha * 0.55;
          const px = dx * push;
          const py = dy * push;
          a.vx = (a.vx ?? 0) + px;
          a.vy = (a.vy ?? 0) + py;
          b.vx = (b.vx ?? 0) - px;
          b.vy = (b.vy ?? 0) - py;
        }
      }
    }
  };

  force.initialize = (nodesList: CollidableSimNode[]) => {
    simNodes = nodesList || [];
  };

  return force;
}

function getHopLayer(node: GraphNode, links: GraphLink[]): number {
  if (typeof node.hopsToFlagged === "number" && Number.isFinite(node.hopsToFlagged)) {
    return Math.min(3, Math.max(0, Math.round(node.hopsToFlagged)));
  }
  if (node.riskTier === "HIGH") return 3;
  if (node.riskTier === "MEDIUM") return 2;
  const hasIncoming = links.some((l) => l.target === node.id);
  const hasOutgoing = links.some((l) => l.source === node.id);
  if (hasOutgoing && !hasIncoming) return 0;
  return 1;
}

export function MuleNetwork({
  nodes,
  links,
  activeHighlightStep,
  viewMode = "all",
  onViewModeChange,
  summary = null,
  allNodes,
  liveRing = null,
}: {
  nodes: GraphNode[];
  links: GraphLink[];
  activeHighlightStep: number | null;
  /** "mule" = only risky accounts and their neighbourhood (nodes/links are already filtered). */
  viewMode?: GraphViewMode;
  onViewModeChange?: (mode: GraphViewMode) => void;
  summary?: MuleViewSummary | null;
  /** Every node, for search when the mule view hides some. */
  allNodes?: GraphNode[];
  liveRing?: LiveRing | null;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const fgRef = useRef<ForceGraphRef>(null);
  const [width, setWidth] = useState(640);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(
    () => (nodes[2] || nodes[0])?.id ?? null
  );
  const [notifyingBank, setNotifyingBank] = useState(false);
  const [notifyStatusByNode, setNotifyStatusByNode] = useState<Record<string, string>>({});

  const selectedNode = useMemo<GraphNode | null>(() => {
    if (nodes.length === 0) return null;
    if (selectedNodeId) {
      const match = nodes.find((n) => n.id === selectedNodeId);
      if (match) return match;
    }
    return nodes[nodes.length - 1] ?? nodes[0] ?? null;
  }, [nodes, selectedNodeId]);

  const isDemoTopology = useMemo(
    () => nodes.every((n) => n.id in DEMO_POSITIONS),
    [nodes]
  );

  const graphData = useMemo(() => {
    if (isDemoTopology) {
      return {
        nodes: nodes.map((n) => {
          const demoPos = DEMO_POSITIONS[n.id];
          return demoPos ? { ...n, fx: demoPos.fx, fy: demoPos.fy } : { ...n };
        }),
        links: links.map((l) => ({ ...l })),
      };
    }

    // Columns follow explicit cascade layer (0=Payer, 1=L1 Entry, 2=L2 Split, 3=L3 Cashout)
    // left -> right across the canvas width, never collapsing HIGH mules into column 0.
    const flowColumns = viewMode === "mule" ? computeFlowColumns(nodes, links) : null;
    const columnOf = (node: GraphNode) => {
      const explicitOrInferred = resolveCascadeLayer(node, links);
      if (explicitOrInferred !== undefined) return explicitOrInferred;
      const flowCol = flowColumns?.get(node.id);
      if (typeof flowCol === "number" && flowCol > 0) return Math.min(3, flowCol);
      return getHopLayer(node, links);
    };
    const layerBuckets = new Map<number, GraphNode[]>();
    for (const node of nodes) {
      const layer = columnOf(node);
      const bucket = layerBuckets.get(layer) ?? [];
      bucket.push(node);
      layerBuckets.set(layer, bucket);
    }

    const columnCount = Math.max(4, ...Array.from(layerBuckets.keys()).map((k) => k + 1));
    const columnGap = columnCount > 4 ? 170 : 200;
    const positionedNodes = nodes.map((n) => {
      const layer = columnOf(n);
      const bucket = layerBuckets.get(layer) ?? [n];
      const idx = Math.max(0, bucket.findIndex((item) => item.id === n.id));
      const count = bucket.length;
      const baseX = (layer - (columnCount - 1) / 2) * columnGap;
      const verticalSpread = count > 1 ? Math.max(105, Math.min(135, 300 / (count - 1))) : 0;
      const y = (idx - (count - 1) / 2) * verticalSpread;
      const pinLayered = resolveCascadeLayer(n, links) !== undefined || viewMode === "mule";
      return pinLayered ? { ...n, layer, x: baseX, y, fx: baseX, fy: y } : { ...n, x: baseX, y };
    });

    const nodeIdSet = new Set(positionedNodes.map((n) => n.id));
    return {
      nodes: positionedNodes,
      links: links.filter((l) => nodeIdSet.has(l.source) && nodeIdSet.has(l.target)).map((l) => ({ ...l })),
    };
  }, [nodes, links, isDemoTopology, viewMode]);

  useEffect(() => {
    const configureForces = () => {
      const fg = fgRef.current;
      if (!fg || typeof fg.d3Force !== "function") return false;
      fg.d3Force("charge")?.strength(-420);
      fg.d3Force("link")?.distance(135);
      fg.d3Force("collide", createCollideForce(42));
      if (!isDemoTopology && typeof fg.d3ReheatSimulation === "function") {
        fg.d3ReheatSimulation();
      }
      return true;
    };

    if (!configureForces()) {
      const timer = setTimeout(() => {
        configureForces();
      }, 90);
      return () => clearTimeout(timer);
    }
  }, [graphData, isDemoTopology]);

  const lastFitSigRef = useRef<string>("");

  const fitGraph = useCallback(() => {
    if (!fgRef.current) return;
    fgRef.current.zoomToFit(320, 52);
  }, []);

  useEffect(() => {
    const updateSize = () => {
      if (containerRef.current) {
        setWidth(Math.max(280, containerRef.current.clientWidth));
      }
    };
    updateSize();
    window.addEventListener("resize", updateSize);
    return () => window.removeEventListener("resize", updateSize);
  }, []);

  useEffect(() => {
    if (nodes.length === 0) {
      lastFitSigRef.current = "";
      return;
    }
    const sig = `${nodes.length}:${links.length > 0 ? 1 : 0}:${viewMode}`;
    if (lastFitSigRef.current === sig) return;
    lastFitSigRef.current = sig;
    const timer = setTimeout(() => fitGraph(), 140);
    return () => clearTimeout(timer);
  }, [nodes.length, links.length, viewMode, fitGraph]);

  const getNodeColor = (tier: RiskTier) => {
    if (tier === "HIGH") return "#EF4444";
    if (tier === "MEDIUM") return "#F59E0B";
    if (tier === "UNKNOWN") return "#71717A";
    return "#22C55E";
  };

  const getLinkTier = (link: Pick<GraphLink, "riskTier" | "riskScore" | "isMuleEdge">): RiskTier => {
    if (link.riskTier === "HIGH" || link.riskTier === "MEDIUM" || link.riskTier === "LOW") {
      return link.riskTier;
    }
    if (typeof link.riskScore === "number") {
      if (link.riskScore >= 0.75) return "HIGH";
      if (link.riskScore >= 0.4) return "MEDIUM";
      return "LOW";
    }
    return link.isMuleEdge ? "HIGH" : "LOW";
  };

  const handleZoomIn = () => {
    if (!fgRef.current) return;
    const current = fgRef.current.zoom();
    fgRef.current.zoom(Math.min(3, current * 1.25), 220);
  };

  const handleZoomOut = () => {
    if (!fgRef.current) return;
    const current = fgRef.current.zoom();
    fgRef.current.zoom(Math.max(0.5, current * 0.8), 220);
  };

  const handleResetView = () => {
    if (!fgRef.current) return;
    fgRef.current.centerAt(0, 15, 250);
    setTimeout(() => fitGraph(), 260);
  };

  const incomingLinks = selectedNode
    ? links.filter((l) => l.target === selectedNode.id)
    : [];
  const outgoingLinks = selectedNode
    ? links.filter((l) => l.source === selectedNode.id)
    : [];
  const incomingTotal = incomingLinks.reduce((sum, l) => sum + l.amount, 0);
  const outgoingTotal = outgoingLinks.reduce((sum, l) => sum + l.amount, 0);

  return (
    <div className="grid grid-cols-1 xl:grid-cols-3 gap-4">
      <div
        ref={containerRef}
        className="xl:col-span-2 rounded-xl bg-[#18181B] border border-[#27272A] overflow-hidden"
      >
        <div className="px-4 py-3 border-b border-[#27272A] flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-medium text-[#FAFAFA]">
              Live Transaction &amp; Mule Network
            </h3>
            <p className="text-xs text-[#A1A1AA]">
              {viewMode === "mule" && summary
                ? `Showing ${summary.shownNodes} account${summary.shownNodes === 1 ? "" : "s"} in or near mule rings · ${summary.hiddenNodes.toLocaleString("en-IN")} low-risk account${summary.hiddenNodes === 1 ? "" : "s"} hidden`
                : "Real-time payment relationships and cross-bank fraud intelligence"}
            </p>
          </div>
          {onViewModeChange && (
            <div className="inline-flex rounded-lg border border-[#27272A] bg-[#09090B] p-0.5 text-[11px]" role="group" aria-label="Graph view">
              {(["mule", "all"] as const).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => onViewModeChange(mode)}
                  aria-pressed={viewMode === mode}
                  className={`px-2.5 py-1 rounded-md font-medium transition-colors cursor-pointer ${
                    viewMode === mode ? "bg-[#27272A] text-[#FAFAFA]" : "text-[#A1A1AA] hover:text-[#FAFAFA]"
                  }`}
                >
                  {mode === "mule" ? "Mule layers" : "All activity"}
                </button>
              ))}
            </div>
          )}
          <div className="flex items-center gap-3 text-[11px]">
            <span className="inline-flex items-center gap-1 text-[#22C55E]">
              <span className="w-2 h-2 rounded-full bg-[#22C55E]" /> Low
            </span>
            <span className="inline-flex items-center gap-1 text-[#F59E0B]">
              <span className="w-2 h-2 rounded-full bg-[#F59E0B]" /> Medium
            </span>
            <span className="inline-flex items-center gap-1 text-[#EF4444]">
              <span className="w-2 h-2 rounded-full bg-[#EF4444]" /> High
            </span>
            <span className="inline-flex items-center gap-1 text-[#71717A]">
              <span className="w-2 h-2 rounded-full bg-[#71717A]" /> Unknown
            </span>
          </div>
        </div>

        <div
          className="bg-[#09090B] relative"
          style={{
            backgroundImage:
              "radial-gradient(rgba(161, 161, 170, 0.14) 1px, transparent 1px)",
            backgroundSize: "18px 18px",
          }}
        >
          {/* Graph Controls */}
          <div className="absolute top-3 right-3 z-10 flex items-center gap-1 bg-[#18181B]/95 border border-[#27272A] rounded-lg p-1">
            <button
              type="button"
              onClick={handleZoomIn}
              title="Zoom in"
              aria-label="Zoom in"
              className="p-1.5 rounded hover:bg-slate-800 text-slate-300 hover:text-white cursor-pointer"
            >
              <ZoomIn className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={handleZoomOut}
              title="Zoom out"
              aria-label="Zoom out"
              className="p-1.5 rounded hover:bg-slate-800 text-slate-300 hover:text-white cursor-pointer"
            >
              <ZoomOut className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={fitGraph}
              title="Fit to view"
              aria-label="Fit to view"
              className="p-1.5 rounded hover:bg-slate-800 text-slate-300 hover:text-white cursor-pointer"
            >
              <Maximize2 className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={handleResetView}
              title="Reset graph view"
              aria-label="Reset graph view"
              className="p-1.5 rounded hover:bg-slate-800 text-slate-300 hover:text-white cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
            </button>
          </div>

          {nodes.length === 0 && viewMode === "mule" && (summary?.hiddenNodes ?? 0) > 0 ? (
            <div className="h-[380px] flex flex-col items-center justify-center text-center px-6 space-y-1.5">
              <p className="text-sm font-medium text-[#FAFAFA]">No mule rings detected right now</p>
              <p className="text-xs text-[#71717A] max-w-[320px]">
                {summary?.hiddenNodes.toLocaleString("en-IN")} low-risk accounts are hidden.
              </p>
              {onViewModeChange && (
                <button
                  type="button"
                  onClick={() => onViewModeChange("all")}
                  className="mt-1 text-xs text-[#00D4AA] hover:underline cursor-pointer"
                >
                  Show all activity
                </button>
              )}
            </div>
          ) : nodes.length === 0 ? (
            <div className="h-[380px] flex flex-col items-center justify-center text-center px-6 space-y-1.5">
              <p className="text-sm font-medium text-[#FAFAFA]">
                Waiting for transaction activity
              </p>
              <p className="text-xs text-[#71717A] max-w-[300px]">
                Initiate a payment from the customer application to visualize the network.
              </p>
            </div>
          ) : (
            <ForceGraph2D
            ref={fgRef}
            width={width}
            height={380}
            graphData={graphData}
            backgroundColor="rgba(0,0,0,0)"
            minZoom={0.35}
            maxZoom={3}
            cooldownTicks={isDemoTopology ? 0 : 120}
            nodeRelSize={14}
            linkDirectionalArrowLength={6}
            linkDirectionalArrowRelPos={0.86}
            linkDirectionalParticles={(link) => ((link as GraphLink).status === "HELD" ? 0 : 2)}
            linkLineDash={(link) => ((link as GraphLink).status === "HELD" ? [5, 4] : null)}
            linkDirectionalParticleWidth={2.5}
            linkDirectionalParticleColor={(link) => {
              const tier = getLinkTier(link as GraphLink);
              return tier === "HIGH" ? "#FF4757" : tier === "MEDIUM" ? "#F59E0B" : "#00D4AA";
            }}
            linkWidth={(link) => {
              const tier = getLinkTier(link as GraphLink);
              return tier === "HIGH" ? 2.4 : tier === "MEDIUM" ? 2.0 : 1.4;
            }}
            linkColor={(link) => {
              const gl = link as GraphLink;
              if (gl.status === "HELD") return "rgba(250, 204, 21, 0.8)";
              const tier = getLinkTier(gl);
              if (tier === "HIGH") return "rgba(255, 71, 87, 0.65)";
              if (tier === "MEDIUM") return "rgba(245, 158, 11, 0.65)";
              return "rgba(0, 212, 170, 0.45)";
            }}
            linkCanvasObjectMode={() => "after"}
            linkCanvasObject={(linkObj, ctx) => {
              const link = linkObj as unknown as {
                source: { x?: number; y?: number };
                target: { x?: number; y?: number };
                amount?: number;
                hop?: number | null;
                riskTier?: RiskTier;
                riskScore?: number | null;
                isMuleEdge?: boolean;
                status?: string;
              };
              if (
                typeof link.source?.x !== "number" ||
                typeof link.source?.y !== "number" ||
                typeof link.target?.x !== "number" ||
                typeof link.target?.y !== "number" ||
                typeof link.amount !== "number"
              ) {
                return;
              }
              const midX = (link.source.x + link.target.x) / 2;
              const midY = (link.source.y + link.target.y) / 2 - 9;
              const held = link.status === "HELD";
              const tier = getLinkTier({
                riskTier: link.riskTier,
                riskScore: link.riskScore,
                isMuleEdge: Boolean(link.isMuleEdge),
              });
              const hopPrefix =
                typeof link.hop === "number" && Number.isFinite(link.hop)
                  ? `H${link.hop} · `
                  : "";
              const text = `${held ? "HELD " : hopPrefix}₹${formatInr(link.amount)}`;

              ctx.save();
              ctx.font = "600 9px sans-serif";
              const textW = ctx.measureText(text).width;
              ctx.fillStyle = "rgba(8, 13, 24, 0.88)";
              ctx.fillRect(midX - textW / 2 - 4, midY - 7, textW + 8, 13);
              ctx.textAlign = "center";
              ctx.textBaseline = "middle";
              ctx.fillStyle = held
                ? "#FACC15"
                : tier === "HIGH"
                  ? "#FCA5A5"
                  : tier === "MEDIUM"
                    ? "#FCD34D"
                    : "#6EE7B7";
              ctx.fillText(text, midX, midY);
              ctx.restore();
            }}
            nodeCanvasObject={(nodeObj, ctx) => {
              const node = nodeObj as GraphNode & { x?: number; y?: number };
              const x = node.x ?? 0;
              const y = node.y ?? 0;
              const radius = 15;
              const color = getNodeColor(node.riskTier);
              const isSelected = selectedNode ? node.id === selectedNode.id : false;
              const demoMeta = DEMO_POSITIONS[node.id];
              const resolvedLayer = resolveCascadeLayer(node, links);
              const layerTag =
                resolvedLayer === 1
                  ? "L1 ENTRY"
                  : resolvedLayer === 2
                    ? "L2 SPLIT"
                    : resolvedLayer === 3
                      ? "L3 CASHOUT"
                      : resolvedLayer === 0
                        ? "L0 PAYER"
                        : null;
              const shortId =
                demoMeta?.shortId ??
                (resolvedLayer === 1
                  ? "L1"
                  : resolvedLayer === 2
                    ? "L2"
                    : resolvedLayer === 3
                      ? "L3"
                      : resolvedLayer === 0
                        ? "L0"
                        : node.id.slice(0, 2).toUpperCase());
              const hopText =
                demoMeta?.hopText ??
                layerTag ??
                (node.hopsToFlagged !== null ? `Hop ${node.hopsToFlagged}` : "Node");
              const hasPersona = Boolean(node.label) && !node.label.startsWith("pprt_");
              const compactPprt =
                demoMeta || hasPersona
                  ? node.label.length > 22
                    ? `${node.label.slice(0, 21)}…`
                    : node.label
                  : node.id.length > 10
                  ? `${node.id.slice(0, 4)}...${node.id.slice(-4)}`
                  : node.id;
              const compactTier = node.riskTier === "MEDIUM" ? "MED" : node.riskTier;
              const badgeText = demoMeta
                ? hopText
                : node.isHub
                  ? "hub"
                  : layerTag
                    ? `${compactTier} · ${layerTag}`
                    : node.knownMule
                      ? `${compactTier} · bank-flagged`
                      : node.liveRing
                        ? `${compactTier} · live ring`
                        : `${compactTier} · ${hopText}`;

              ctx.save();

              // Subtle outer glow
              ctx.shadowColor = color;
              ctx.shadowBlur = isSelected ? 16 : 8;

              // Node shape: hubs (merchants) are squares, accounts are circles
              ctx.beginPath();
              if (node.isHub) {
                ctx.rect(x - radius * 0.85, y - radius * 0.85, radius * 1.7, radius * 1.7);
              } else {
                ctx.arc(x, y, radius, 0, 2 * Math.PI, false);
              }
              ctx.fillStyle = "#111C2E";
              ctx.fill();

              // Risk-colored border
              ctx.shadowBlur = 0;
              ctx.lineWidth = node.knownMule ? 4 : 2.2;
              ctx.strokeStyle = node.isHub ? "#71717A" : color;
              ctx.stroke();

              // Held account: amber dashed ring
              if (node.held) {
                ctx.beginPath();
                ctx.setLineDash([3, 3]);
                ctx.arc(x, y, radius + 8, 0, 2 * Math.PI, false);
                ctx.lineWidth = 2;
                ctx.strokeStyle = "#FACC15";
                ctx.stroke();
                ctx.setLineDash([]);
                ctx.font = "700 8px sans-serif";
                ctx.textAlign = "center";
                ctx.textBaseline = "bottom";
                ctx.fillStyle = "#FACC15";
                ctx.fillText("ON HOLD", x, y - radius - 10);
              }

              // Folded-away counterparties
              if ((node.hiddenNeighbours ?? 0) > 0) {
                const t = `+${node.hiddenNeighbours}`;
                ctx.font = "700 8px sans-serif";
                const w = ctx.measureText(t).width + 6;
                ctx.fillStyle = "#27272A";
                ctx.fillRect(x + radius - 2, y - radius - 2, w, 11);
                ctx.fillStyle = "#D4D4D8";
                ctx.textAlign = "left";
                ctx.textBaseline = "top";
                ctx.fillText(t, x + radius + 1, y - radius - 0.5);
              }

              // Selected outer ring
              if (isSelected) {
                ctx.beginPath();
                ctx.arc(x, y, radius + 4.5, 0, 2 * Math.PI, false);
                ctx.lineWidth = 1.6;
                ctx.strokeStyle = color;
                ctx.stroke();
              }

              // Short identifier inside node
              ctx.font = "700 11px sans-serif";
              ctx.textAlign = "center";
              ctx.textBaseline = "middle";
              ctx.textAlign = "center";
              ctx.textBaseline = "middle";
              ctx.fillStyle = "#F8FAFC";
              ctx.fillText(shortId, x, y);

              // Compact PPRT badge below circle
              ctx.font = "600 9.5px monospace";
              ctx.textBaseline = "top";
              const labelW = ctx.measureText(compactPprt).width;
              ctx.fillStyle = "rgba(8, 13, 24, 0.86)";
              ctx.fillRect(x - labelW / 2 - 4, y + radius + 4, labelW + 8, 13);
              ctx.fillStyle = "#E2E8F0";
              ctx.fillText(compactPprt, x, y + radius + 5.5);

              // Compact tier + hop badge below PPRT
              ctx.font = "600 8px sans-serif";
              ctx.fillStyle = demoMeta ? "#94A3B8" : color;
              ctx.fillText(badgeText, x, y + radius + 19);

              ctx.restore();
            }}
            onNodeClick={(nodeObj) => {
              const found = nodes.find((n) => n.id === (nodeObj as GraphNode).id);
              if (found) setSelectedNodeId(found.id);
            }}
          />
          )}

          {liveRing && (
            <div className="absolute top-3 left-3 right-36 z-10 px-3 py-2 rounded-lg bg-[#422006]/90 border border-[#FACC15]/50 text-[11px] text-[#FDE68A] space-y-0.5">
              <div className="flex items-center gap-1.5 font-semibold text-[#FACC15]">
                <Lock className="w-3.5 h-3.5" />
                <span>Live mule ring stopped</span>
                <span className="font-normal text-[#FDE68A]/80">· {liveRing.trigger}</span>
              </div>
              <div className="truncate">
                {liveRing.nodes.map((n) => n.label + (n.held ? " (on hold)" : "")).join(" → ")}
              </div>
              <div>
                ₹{formatInr(liveRing.amount_held)} held at the last account
                {liveRing.amount_blocked > 0 ? ` · ₹${formatInr(liveRing.amount_blocked)} in cash-out attempts stopped` : ""}
                {` · ${Math.max(1, Math.round(liveRing.elapsed_s))}s after the first payment`}
              </div>
            </div>
          )}

          {activeHighlightStep !== null && (
            <div className="absolute top-3 left-3 px-3 py-1.5 rounded-lg bg-[#FF4757]/20 border border-[#FF4757]/40 text-xs text-[#FF4757]">
              Simulating Hop {activeHighlightStep} of 3 (Mock Chain)
            </div>
          )}
        </div>

        <PprtDirectorySearch
          nodes={allNodes ?? nodes}
          selectedNodeId={selectedNode?.id ?? null}
          onSelectNode={(node) => {
            setSelectedNodeId(node.id);
            if (onViewModeChange && viewMode === "mule" && !nodes.some((n) => n.id === node.id)) {
              onViewModeChange("all"); // not in a mule ring: show it in All activity
              return;
            }
            const target = graphData.nodes.find((n) => n.id === node.id) as
              | { x?: number; y?: number }
              | undefined;
            if (target && typeof target.x === "number" && typeof target.y === "number") {
              fgRef.current?.centerAt(target.x, target.y, 400);
              fgRef.current?.zoom(1.8, 400);
            }
          }}
        />
      </div>

      {/* Selected Node Inspector */}
      <div className="rounded-xl bg-[#18181B] border border-[#27272A] p-4 flex flex-col justify-between">
        {!selectedNode ? (
          <div className="my-auto text-center py-12 space-y-1.5">
            <p className="text-xs font-medium text-[#FAFAFA]">
              No node selected
            </p>
            <p className="text-[11px] text-[#71717A]">
              Click any node in the graph to inspect risk intelligence.
            </p>
          </div>
        ) : (
        <>
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium uppercase tracking-wider text-slate-400">
              Selected Node Details
            </span>
            <span
              className={`px-2.5 py-0.5 rounded-full text-[11px] font-medium ${
                selectedNode.riskTier === "HIGH"
                  ? "bg-[#FF4757]/15 text-[#FF4757]"
                  : selectedNode.riskTier === "MEDIUM"
                    ? "bg-[#FFB020]/15 text-[#FFB020]"
                    : selectedNode.riskTier === "UNKNOWN"
                      ? "bg-slate-700/40 text-slate-300"
                      : "bg-[#00D4AA]/15 text-[#00D4AA]"
              }`}
            >
              {selectedNode.riskTier}
            </span>
          </div>

          <div>
            <div className="text-lg font-semibold text-white">
              {selectedNode.label}
            </div>
            <div className="text-xs text-slate-400 mt-0.5">
              {selectedNode.role} • {selectedNode.bankNode ?? "Unavailable"}
            </div>
          </div>

          <div className="p-3 rounded-lg bg-[#080D18] border border-slate-800 space-y-1.5 text-xs">
            <div className="flex justify-between gap-2 items-start">
              <span className="text-slate-400 shrink-0">Pseudonymous PPRT:</span>
              <span className="font-mono text-[#00D4AA] break-all text-right max-w-[195px]">
                {selectedNode.id || selectedNode.pprt}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-400">Bank Affiliation:</span>
              <span className="text-white">
                {selectedNode.bankId
                  ? `${selectedNode.bankId} (${selectedNode.maskedBranchIfsc ?? selectedNode.branchIfsc ?? "DPIP"})`
                  : (selectedNode.bankNode ?? "Unavailable")}
              </span>
            </div>
            {selectedNode.branchIfsc && (
              <div className="flex justify-between">
                <span className="text-slate-400">Home Branch (DPIP):</span>
                <span className="font-mono text-slate-200">
                  {selectedNode.maskedBranchIfsc ?? selectedNode.branchIfsc}
                </span>
              </div>
            )}
            <div className="flex justify-between">
              <span className="text-slate-400">Risk Score:</span>
              <span className="font-mono text-white">
                {selectedNode.riskScore !== null ? selectedNode.riskScore.toFixed(2) : "Unavailable"}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-400">Taint Score (γ=0.75):</span>
              <span className="font-mono text-white">
                {selectedNode.taintScore !== null ? selectedNode.taintScore.toFixed(2) : "Unavailable"}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-400">15m Pass-Through:</span>
              <span className="font-mono text-white">
                {selectedNode.passthrough15m !== null
                  ? `${Math.round(selectedNode.passthrough15m * 100)}%`
                  : "Unavailable"}
              </span>
            </div>
            {(selectedNode.modelTier || selectedNode.knownMule) && (
              <div className="flex justify-between">
                <span className="text-slate-400">Mule model (bank data):</span>
                <span className="font-mono text-white">
                  {selectedNode.knownMule
                    ? "Flagged by its bank"
                    : `${selectedNode.modelTier}${
                        typeof selectedNode.modelProbability === "number"
                          ? ` (${Math.round(selectedNode.modelProbability * 100)}% chance)`
                          : ""
                      }`}
                </span>
              </div>
            )}
            {selectedNode.liveRing && (
              <div className="flex justify-between">
                <span className="text-slate-400">Live mule ring:</span>
                <span className={`font-mono ${selectedNode.held ? "text-[#FACC15]" : "text-[#FF4757]"}`}>
                  {selectedNode.held ? "On hold (holding ring money)" : "Money relayed through here"}
                </span>
              </div>
            )}
            {typeof selectedNode.layer === "number" && (
              <div className="flex justify-between">
                <span className="text-slate-400">Mule view layer:</span>
                <span className="font-mono text-white">
                  {selectedNode.layer === 0
                    ? "Risky account"
                    : `${selectedNode.layer} step${selectedNode.layer > 1 ? "s" : ""} from a risky account`}
                  {(selectedNode.hiddenNeighbours ?? 0) > 0 ? ` · ${selectedNode.hiddenNeighbours} hidden` : ""}
                </span>
              </div>
            )}
            <div className="flex justify-between">
              <span className="text-slate-400">Hops to Flagged:</span>
              <span className="font-mono text-white">
                {selectedNode.hopsToFlagged !== null ? selectedNode.hopsToFlagged : "Unavailable"}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-400">Incoming (Count / Amt):</span>
              <span className="font-mono text-white">
                {incomingLinks.length} / ₹{formatInr(selectedNode.totalInflow ?? incomingTotal)}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-400">Outgoing (Count / Amt):</span>
              <span className="font-mono text-white">
                {outgoingLinks.length} / ₹{formatInr(selectedNode.totalOutflow ?? outgoingTotal)}
              </span>
            </div>
            {typeof selectedNode.layer === "number" && (
              <div className="flex justify-between">
                <span className="text-slate-400">Cascade Layer:</span>
                <span className="font-mono text-white">
                  {selectedNode.layer === 0
                    ? "L0 · Payer"
                    : selectedNode.layer === 1
                      ? "L1 · Entry Mule"
                      : selectedNode.layer === 2
                        ? "L2 · Aggregator Split"
                        : "L3 · Cash-Out Kingpin"}
                </span>
              </div>
            )}
          </div>

          {selectedNode.reasonCodes.length > 0 && (
            <div className="flex flex-wrap gap-1">
              {selectedNode.reasonCodes.map((code) => (
                <span
                  key={code}
                  className="px-2 py-0.5 rounded bg-[#080D18] border border-slate-700 font-mono text-[10px] text-slate-300"
                >
                  {code}
                </span>
              ))}
            </div>
          )}

          <div>
            <button
              type="button"
              disabled={notifyingBank}
              onClick={async () => {
                if (!selectedNode || notifyingBank) return;
                setNotifyingBank(true);
                try {
                  const res = await notifyHomeBank(
                    {
                      pprt: selectedNode.id,
                      bank_id: selectedNode.bankId ?? undefined,
                      branch_ifsc: selectedNode.branchIfsc ?? undefined,
                      reason: `DPIP freeze alert from Command Centre (${selectedNode.riskTier})`,
                    },
                    getApiMode()
                  );
                  setNotifyStatusByNode((prev) => ({
                    ...prev,
                    [selectedNode.id]: `Notified ${res.bank_id} (${res.masked_branch_ifsc}) • ${res.alert_id}`,
                  }));
                } catch (err) {
                  setNotifyStatusByNode((prev) => ({
                    ...prev,
                    [selectedNode.id]:
                      err instanceof Error ? err.message : "Failed to notify home bank.",
                  }));
                } finally {
                  setNotifyingBank(false);
                }
              }}
              className="w-full py-2 px-3 rounded-lg bg-[#FF4757]/15 hover:bg-[#FF4757]/25 border border-[#FF4757]/40 text-[#FF4757] text-xs font-medium inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer disabled:opacity-60"
            >
              <ShieldAlert className="w-3.5 h-3.5" />
              <span>
                {notifyingBank ? "Sending DPIP Alert..." : "Notify Home Bank (DPIP Freeze)"}
              </span>
            </button>
            {notifyStatusByNode[selectedNode.id] && (
              <div className="mt-2 px-2.5 py-1.5 rounded-lg bg-[#00D4AA]/10 border border-[#00D4AA]/30 text-[11px] text-[#00D4AA] flex items-center gap-1.5">
                <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">{notifyStatusByNode[selectedNode.id]}</span>
              </div>
            )}
          </div>

          <div>
            <div className="text-xs font-medium text-slate-300 mb-2">
              Connected Edges
            </div>
            <div className="space-y-1.5">
              {links
                .filter(
                  (l) => l.source === selectedNode.id || l.target === selectedNode.id
                )
                .map((l, idx) => {
                  const linkTier = getLinkTier(l);
                  return (
                    <div
                      key={idx}
                      className="px-2.5 py-1.5 rounded-lg bg-[#080D18] border border-slate-800 text-[11px] flex items-center justify-between"
                    >
                      <span className="text-slate-200">{l.hopLabel}</span>
                      <span
                        className={
                          l.status === "HELD"
                            ? "text-[#FACC15]"
                            : linkTier === "HIGH"
                              ? "text-[#FF4757]"
                              : linkTier === "MEDIUM"
                                ? "text-[#F59E0B]"
                                : "text-[#00D4AA]"
                        }
                      >
                        {l.status === "HELD"
                          ? "Stopped (held)"
                          : linkTier === "HIGH"
                            ? "High Risk"
                            : linkTier === "MEDIUM"
                              ? "Medium Risk"
                              : "Clean"}
                      </span>
                    </div>
                  );
                })}
            </div>
          </div>
        </div>

        <div className="mt-4 pt-3 border-t border-slate-800 text-[10px] text-slate-400">
          {isDemoTopology
            ? "Simulated demo topology. Live Redis multi-hop state binds in live mode."
            : "Live pseudonymous network topology."}
        </div>
        </>
        )}
      </div>
    </div>
  );
}
