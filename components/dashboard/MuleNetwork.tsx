"use client";

import dynamic from "next/dynamic";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ZoomIn, ZoomOut, Maximize2, RotateCcw, ShieldAlert, CheckCircle2 } from "lucide-react";
import { getApiMode, notifyHomeBank } from "@/lib/api";
import { formatInr } from "@/lib/utils";
import { PprtDirectorySearch } from "./PprtDirectorySearch";
import type { RiskTier } from "@/types/api";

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
  lastUpdated?: string | null;
  val: number;
}

export interface GraphLink {
  source: string;
  target: string;
  amount: number;
  hopLabel: string;
  isMuleEdge: boolean;
  status?: "PENDING" | "COMPLETED" | "CANCELLED" | "FAILED";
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
}: {
  nodes: GraphNode[];
  links: GraphLink[];
  activeHighlightStep: number | null;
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

    // Group non-demo nodes into Hop 0..3 columns (left -> right) with circular/vertical spread
    const layerBuckets = new Map<number, GraphNode[]>();
    for (const node of nodes) {
      const layer = getHopLayer(node, links);
      const bucket = layerBuckets.get(layer) ?? [];
      bucket.push(node);
      layerBuckets.set(layer, bucket);
    }

    const layerAnchorsX = [-240, -80, 80, 240];
    const positionedNodes = nodes.map((n) => {
      const layer = getHopLayer(n, links);
      const bucket = layerBuckets.get(layer) ?? [n];
      const idx = Math.max(0, bucket.findIndex((item) => item.id === n.id));
      const count = bucket.length;
      const baseX = layerAnchorsX[layer] ?? 0;
      const verticalSpread = 115;
      const y = (idx - (count - 1) / 2) * verticalSpread;
      const arcAngle = count > 1 ? ((idx / (count - 1)) - 0.5) * Math.PI * 0.65 : 0;
      const x = baseX + Math.sin(arcAngle) * 26;
      return { ...n, x, y };
    });

    return {
      nodes: positionedNodes,
      links: links.map((l) => ({ ...l })),
    };
  }, [nodes, links, isDemoTopology]);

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

  const hasInitialFitRef = useRef(false);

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
    if (nodes.length === 0 || hasInitialFitRef.current) return;
    hasInitialFitRef.current = true;
    const timer = setTimeout(() => fitGraph(), 120);
    return () => clearTimeout(timer);
  }, [nodes.length, fitGraph]);

  const getNodeColor = (tier: RiskTier) => {
    if (tier === "HIGH") return "#EF4444";
    if (tier === "MEDIUM") return "#F59E0B";
    if (tier === "UNKNOWN") return "#71717A";
    return "#22C55E";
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
              Real-time payment relationships and cross-bank fraud intelligence
            </p>
          </div>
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

          {nodes.length === 0 ? (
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
            linkDirectionalParticles={2}
            linkDirectionalParticleWidth={2.5}
            linkDirectionalParticleColor={(link) =>
              (link as GraphLink).isMuleEdge ? "#FF4757" : "#00D4AA"
            }
            linkWidth={(link) => ((link as GraphLink).isMuleEdge ? 2.2 : 1.4)}
            linkColor={(link) =>
              (link as GraphLink).isMuleEdge
                ? "rgba(255, 71, 87, 0.65)"
                : "rgba(0, 212, 170, 0.45)"
            }
            linkCanvasObjectMode={() => "after"}
            linkCanvasObject={(linkObj, ctx) => {
              const link = linkObj as unknown as {
                source: { x?: number; y?: number };
                target: { x?: number; y?: number };
                amount?: number;
                isMuleEdge?: boolean;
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
              const text = `₹${formatInr(link.amount)}`;

              ctx.save();
              ctx.font = "600 9px sans-serif";
              const textW = ctx.measureText(text).width;
              ctx.fillStyle = "rgba(8, 13, 24, 0.88)";
              ctx.fillRect(midX - textW / 2 - 4, midY - 7, textW + 8, 13);
              ctx.textAlign = "center";
              ctx.textBaseline = "middle";
              ctx.fillStyle = link.isMuleEdge ? "#FCA5A5" : "#6EE7B7";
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
              const shortId = demoMeta?.shortId ?? node.id.slice(0, 2).toUpperCase();
              const hopText =
                demoMeta?.hopText ??
                (node.hopsToFlagged !== null ? `Hop ${node.hopsToFlagged}` : "Node");
              const compactPprt =
                demoMeta
                  ? node.label
                  : node.id.length > 10
                  ? `${node.id.slice(0, 4)}...${node.id.slice(-4)}`
                  : node.id;
              const compactTier = node.riskTier === "MEDIUM" ? "MED" : node.riskTier;
              const badgeText = demoMeta ? hopText : `${compactTier} · ${hopText}`;

              ctx.save();

              // Subtle outer glow
              ctx.shadowColor = color;
              ctx.shadowBlur = isSelected ? 16 : 8;

              // Node circle fill
              ctx.beginPath();
              ctx.arc(x, y, radius, 0, 2 * Math.PI, false);
              ctx.fillStyle = "#111C2E";
              ctx.fill();

              // Risk-colored border
              ctx.shadowBlur = 0;
              ctx.lineWidth = 2.2;
              ctx.strokeStyle = color;
              ctx.stroke();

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

          {activeHighlightStep !== null && (
            <div className="absolute top-3 left-3 px-3 py-1.5 rounded-lg bg-[#FF4757]/20 border border-[#FF4757]/40 text-xs text-[#FF4757]">
              Simulating Hop {activeHighlightStep} of 3 (Mock Chain)
            </div>
          )}
        </div>

        <PprtDirectorySearch
          nodes={nodes}
          selectedNodeId={selectedNode?.id ?? null}
          onSelectNode={(node) => {
            setSelectedNodeId(node.id);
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
            <div className="flex justify-between">
              <span className="text-slate-400">Hops to Flagged:</span>
              <span className="font-mono text-white">
                {selectedNode.hopsToFlagged !== null ? selectedNode.hopsToFlagged : "Unavailable"}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-400">Incoming (Count / Amt):</span>
              <span className="font-mono text-white">
                {incomingLinks.length} / ₹{formatInr(incomingTotal)}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-400">Outgoing (Count / Amt):</span>
              <span className="font-mono text-white">
                {outgoingLinks.length} / ₹{formatInr(outgoingTotal)}
              </span>
            </div>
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
                .map((l, idx) => (
                  <div
                    key={idx}
                    className="px-2.5 py-1.5 rounded-lg bg-[#080D18] border border-slate-800 text-[11px] flex items-center justify-between"
                  >
                    <span className="text-slate-200">{l.hopLabel}</span>
                    <span
                      className={
                        l.isMuleEdge ? "text-[#FF4757]" : "text-[#00D4AA]"
                      }
                    >
                      {l.isMuleEdge ? "Taint Decay" : "Clean"}
                    </span>
                  </div>
                ))}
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
