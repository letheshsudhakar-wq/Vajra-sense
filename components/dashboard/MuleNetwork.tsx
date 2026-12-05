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

const DEMO_LAYERS = new Map([["U", 0], ["A", 1], ["B", 2], ["C", 3], ["M1", 1]]);
const LAYER_NAMES = ["Payer", "Entry mule", "Aggregator / layering", "Cashout mule"];
const RISK_COLORS: Record<RiskTier, string> = {
  LOW: "#34D399",
  MEDIUM: "#D4A853",
  HIGH: "#E05C65",
  UNKNOWN: "#64748B",
};
const NODE_RADIUS = 17;
const COLUMN_GAP = 148;
const ROW_GAP = 84;

interface GraphPosition {
  x: number;
  y: number;
  column: number;
}

function endpointId(endpoint: unknown) {
  return typeof endpoint === "object" && endpoint !== null && "id" in endpoint
    ? endpoint.id
    : endpoint;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type ForceGraphRef = any;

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

  const isDemoTopology = nodes.length > 0 && nodes.every((node) => DEMO_LAYERS.has(node.id));
  const positionsByMode = useRef<Record<GraphViewMode, Map<string, GraphPosition>>>({
    mule: new Map(),
    all: new Map(),
  });

  const graphData = useMemo(() => {
    const positions = positionsByMode.current[viewMode];
    const newNodes = nodes.filter((node) => !positions.has(node.id));
    if (newNodes.length > 0) {
      const rowsByColumn = new Map<number, number>();
      for (const { column } of positions.values()) {
        rowsByColumn.set(column, (rowsByColumn.get(column) ?? 0) + 1);
      }
      const flowColumns = viewMode === "mule" ? computeFlowColumns(nodes, links) : null;
      // The filtered view may normalize layers for its own summary.
      const sourceLayers = new Map(allNodes?.map(({ id, layer }) => [id, layer]));
      newNodes.sort((a, b) => a.id.localeCompare(b.id, "en"));
      for (const node of newNodes) {
        const layer = sourceLayers.get(node.id) ?? node.layer;
        const column = flowColumns
          ? (isDemoTopology ? DEMO_LAYERS.get(node.id) : undefined)
            ?? (typeof layer === "number" && Number.isFinite(layer)
              ? Math.max(0, Math.round(layer))
              : resolveCascadeLayer(node, links) ?? flowColumns.get(node.id) ?? 0)
          : positions.size % 4;
        const row = rowsByColumn.get(column) ?? 0;
        positions.set(node.id, { column, x: column * COLUMN_GAP, y: row * ROW_GAP });
        rowsByColumn.set(column, row + 1);
      }
    }

    const positionedNodes = nodes.map((node) => {
      const { x, y, column } = positions.get(node.id)!;
      return { ...node, x, y, fx: x, fy: y, displayLayer: viewMode === "mule" ? column : undefined };
    });
    const nodeIds = new Set(nodes.map((node) => node.id));
    const pairCounts = new Map<string, number>();
    const visibleLinks = links
      .filter(({ source, target }) => nodeIds.has(source) && nodeIds.has(target))
      .map((link) => {
        const forward = link.source <= link.target;
        const pair = JSON.stringify(forward ? [link.source, link.target] : [link.target, link.source]);
        const index = pairCounts.get(pair) ?? 0;
        pairCounts.set(pair, index + 1);
        const offset = Math.ceil(index / 2) * (index % 2 === 0 ? -1 : 1);
        const curvature = link.source === link.target
          ? 0.45 + index * 0.12
          : offset * 0.16 * (forward ? 1 : -1);
        return { ...link, curvature };
      });
    return { nodes: positionedNodes, links: visibleLinks };
  }, [nodes, links, isDemoTopology, viewMode, allNodes]);

  const visibleLayers = [...new Set(graphData.nodes.flatMap(({ displayLayer }) =>
    displayLayer === undefined ? [] : [displayLayer]
  ))];
  const selectedLayer = graphData.nodes.find((node) => node.id === selectedNode?.id)?.displayLayer;
  const lastFittedGraph = useRef<ForceGraphRef>(null);

  const fitGraph = useCallback(() => {
    fgRef.current?.zoomToFit(0, 66);
  }, []);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const updateSize = () => setWidth(Math.max(280, container.clientWidth));
    updateSize();
    const observer = new ResizeObserver(updateSize);
    observer.observe(container);
    return () => observer.disconnect();
  }, []);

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

  const linkIsConnected = (link: { source?: unknown; target?: unknown }) =>
    selectedNode !== null &&
    (endpointId(link.source) === selectedNode.id || endpointId(link.target) === selectedNode.id);

  const linkColor = (link: { source?: unknown; target?: unknown; status?: GraphLink["status"] }) =>
    linkIsConnected(link)
      ? link.status === "HELD" ? RISK_COLORS.MEDIUM : "#60A5FA"
      : "#475569";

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
          <div className="flex items-center gap-3 text-[11px] text-[#94A3B8]">
            {(["LOW", "MEDIUM", "HIGH", "UNKNOWN"] as const).map((tier) => (
              <span key={tier} className="inline-flex items-center gap-1">
                <span className="h-2 w-2 rounded-full" style={{ backgroundColor: RISK_COLORS[tier] }} />
                {tier[0] + tier.slice(1).toLowerCase()}
              </span>
            ))}
          </div>
        </div>

        <div className="relative bg-[#0D1117]">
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
              onClick={fitGraph}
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
              key={viewMode}
              ref={fgRef}
              width={width}
              height={380}
              graphData={graphData}
              backgroundColor="#0D1117"
              minZoom={0.35}
              maxZoom={3}
              cooldownTicks={0}
              nodeRelSize={NODE_RADIUS}
              nodeVal={1}
              linkDirectionalArrowLength={7}
              linkDirectionalArrowRelPos={0.92}
              linkDirectionalArrowColor={linkColor}
              linkColor={linkColor}
              linkWidth={(link) => linkIsConnected(link) ? 1.8 : 1.15}
              linkCurvature={(link) => link.curvature}
              linkLineDash={(link) => link.status === "HELD" ? [5, 4] : null}
              linkLabel={(link) => (link.status === "HELD" ? "Held \u00b7 \u20b9" : "\u20b9") + formatInr(link.amount)}
              onEngineStop={() => {
                const graph = fgRef.current;
                if (!graph || lastFittedGraph.current === graph) return;
                lastFittedGraph.current = graph;
                fitGraph();
              }}
              onRenderFramePre={(ctx) => {
                ctx.save();
                ctx.textAlign = "center";
                ctx.font = "600 11px sans-serif";
                ctx.fillStyle = "#94A3B8";
                ctx.strokeStyle = "#263242";
                ctx.lineWidth = 1;
                for (const layer of visibleLayers) {
                  const x = layer * COLUMN_GAP;
                  const name = LAYER_NAMES[layer];
                  ctx.fillText("L" + layer + (name ? " \u00b7 " + name : ""), x, -44, COLUMN_GAP - 12);
                  ctx.beginPath();
                  ctx.moveTo(x - COLUMN_GAP / 2 + 10, -34);
                  ctx.lineTo(x + COLUMN_GAP / 2 - 10, -34);
                  ctx.stroke();
                }
                ctx.restore();
              }}
              nodeCanvasObject={(node, ctx) => {
                if (node.x === undefined || node.y === undefined) return;
                const { x, y } = node;
                const color = RISK_COLORS[node.riskTier as RiskTier];
                ctx.save();
                ctx.beginPath();
                ctx.arc(x, y, NODE_RADIUS, 0, 2 * Math.PI);
                ctx.fillStyle = "#1C2430";
                ctx.fill();
                ctx.strokeStyle = color;
                ctx.lineWidth = 1.5;
                ctx.stroke();

                if (node.id === selectedNode?.id || node.held) {
                  ctx.beginPath();
                  ctx.arc(x, y, NODE_RADIUS + 4, 0, 2 * Math.PI);
                  ctx.strokeStyle = node.id === selectedNode?.id ? "#60A5FA" : RISK_COLORS.MEDIUM;
                  if (node.held) ctx.setLineDash([3, 3]);
                  ctx.stroke();
                }

                ctx.textAlign = "center";
                ctx.textBaseline = "middle";
                ctx.font = "600 11px sans-serif";
                ctx.fillStyle = "#E2E8F0";
                if (node.displayLayer !== undefined) {
                  ctx.fillText("L" + node.displayLayer, x, y, NODE_RADIUS * 1.6);
                } else {
                  ctx.beginPath();
                  ctx.arc(x, y, 3, 0, 2 * Math.PI);
                  ctx.fillStyle = color;
                  ctx.fill();
                }

                ctx.textBaseline = "top";
                ctx.fillStyle = "#E2E8F0";
                ctx.font = "600 12px sans-serif";
                ctx.fillText(node.label, x, y + NODE_RADIUS + 8, COLUMN_GAP - 14);
                ctx.font = "11px sans-serif";
                ctx.fillStyle = "#94A3B8";
                ctx.fillText(
                  [node.held ? "On hold" : node.riskTier, node.hiddenNeighbours ? "+" + node.hiddenNeighbours + " hidden" : ""]
                    .filter(Boolean).join(" \u00b7 "),
                  x, y + NODE_RADIUS + 23, COLUMN_GAP - 14
                );
                ctx.restore();
              }}
              onNodeDrag={(node) => {
                const position = positionsByMode.current[viewMode].get(String(node.id));
                if (position && node.x !== undefined && node.y !== undefined) {
                  position.x = node.x;
                  position.y = node.y;
                }
              }}
              onNodeClick={(node) => setSelectedNodeId(String(node.id))}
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
              className="rounded-full bg-[#1C2430] px-2.5 py-0.5 text-[11px] font-medium"
              style={{ color: RISK_COLORS[selectedNode.riskTier] }}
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
            {selectedLayer !== undefined && (
              <div className="flex justify-between">
                <span className="text-slate-400">Cascade Layer:</span>
                <span className="font-mono text-white">
                  {LAYER_NAMES[selectedLayer] ? `L${selectedLayer} · ${LAYER_NAMES[selectedLayer]}` : `L${selectedLayer}`}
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
                      <span style={{ color: RISK_COLORS[l.status === "HELD" ? "MEDIUM" : linkTier] }}>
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
