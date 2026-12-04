"use client";

import dynamic from "next/dynamic";
import { useEffect, useRef, useState } from "react";
import { formatInr } from "@/lib/utils";
import type { RiskTier } from "@/types/api";

const ForceGraph2D = dynamic(() => import("react-force-graph-2d"), {
  ssr: false,
  loading: () => (
    <div className="h-[360px] flex items-center justify-center text-xs text-slate-400">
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
  riskTier: RiskTier;
  riskScore: number | null;
  taintScore: number | null;
  passthrough15m: number | null;
  hopsToFlagged: number | null;
  reasonCodes: string[];
  val: number;
}

export interface GraphLink {
  source: string;
  target: string;
  amount: number;
  hopLabel: string;
  isMuleEdge: boolean;
}

export const INITIAL_GRAPH_NODES: GraphNode[] = [
  {
    id: "U",
    label: "Victim U (Origin)",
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
    label: "Mule A (Hop 1)",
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
    label: "Mule B (Hop 2)",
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
    label: "Cash-out C (Hop 3)",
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
    label: "Merchant V (Baseline)",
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
  const [width, setWidth] = useState(580);
  const [selectedNode, setSelectedNode] = useState<GraphNode>(nodes[2] || nodes[0]);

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

  const getNodeColor = (tier: RiskTier) => {
    if (tier === "HIGH") return "#FF4757";
    if (tier === "MEDIUM") return "#FFB020";
    if (tier === "UNKNOWN") return "#94A3B8";
    return "#00D4AA";
  };

  const incomingLinks = links.filter((l) => l.target === selectedNode.id);
  const outgoingLinks = links.filter((l) => l.source === selectedNode.id);
  const incomingTotal = incomingLinks.reduce((sum, l) => sum + l.amount, 0);
  const outgoingTotal = outgoingLinks.reduce((sum, l) => sum + l.amount, 0);

  return (
    <div className="grid grid-cols-1 xl:grid-cols-3 gap-4">
      <div
        ref={containerRef}
        className="xl:col-span-2 rounded-xl bg-[#111C2E] border border-slate-800 overflow-hidden"
      >
        <div className="px-4 py-3 border-b border-slate-800 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-medium text-white">
              Pseudonymous Multi-Hop Graph (Victim U → Mule A → Mule B → Cash-out C)
            </h3>
            <p className="text-xs text-slate-400">
              Click any node to inspect decayed taint and 15m pass-through velocity placeholders
            </p>
          </div>
          <div className="flex items-center gap-3 text-[11px]">
            <span className="inline-flex items-center gap-1 text-[#00D4AA]">
              <span className="w-2 h-2 rounded-full bg-[#00D4AA]" /> Low
            </span>
            <span className="inline-flex items-center gap-1 text-[#FFB020]">
              <span className="w-2 h-2 rounded-full bg-[#FFB020]" /> Medium
            </span>
            <span className="inline-flex items-center gap-1 text-[#FF4757]">
              <span className="w-2 h-2 rounded-full bg-[#FF4757]" /> High
            </span>
          </div>
        </div>

        <div className="bg-[#080D18] relative">
          <ForceGraph2D
            width={width}
            height={360}
            graphData={{
              nodes: nodes.map((n) => ({ ...n })),
              links: links.map((l) => ({ ...l })),
            }}
            backgroundColor="#080D18"
            nodeRelSize={6}
            linkDirectionalArrowLength={6}
            linkDirectionalArrowRelPos={1}
            linkDirectionalParticles={(link) =>
              (link as GraphLink).isMuleEdge ? 3 : 1
            }
            linkDirectionalParticleWidth={2.5}
            linkDirectionalParticleColor={(link) =>
              (link as GraphLink).isMuleEdge ? "#FF4757" : "#00D4AA"
            }
            linkColor={(link) =>
              (link as GraphLink).isMuleEdge ? "rgba(255,71,87,0.55)" : "rgba(0,212,170,0.45)"
            }
            nodeCanvasObject={(nodeObj, ctx, globalScale) => {
              const node = nodeObj as GraphNode & { x?: number; y?: number };
              const x = node.x ?? 0;
              const y = node.y ?? 0;
              const radius = node.id === selectedNode.id ? 9 : 7;
              const color = getNodeColor(node.riskTier);

              ctx.beginPath();
              ctx.arc(x, y, radius, 0, 2 * Math.PI, false);
              ctx.fillStyle = color;
              ctx.fill();

              if (node.id === selectedNode.id) {
                ctx.lineWidth = 2;
                ctx.strokeStyle = "#FFFFFF";
                ctx.stroke();
              }

              const fontSize = Math.max(10, 12 / globalScale);
              ctx.font = `${fontSize}px sans-serif`;
              ctx.textAlign = "center";
              ctx.textBaseline = "top";
              ctx.fillStyle = "#E2E8F0";
              ctx.fillText(node.label, x, y + radius + 3);
            }}
            onNodeClick={(nodeObj) => {
              const found = nodes.find((n) => n.id === (nodeObj as GraphNode).id);
              if (found) setSelectedNode(found);
            }}
          />

          {activeHighlightStep !== null && (
            <div className="absolute top-3 left-3 px-3 py-1.5 rounded-lg bg-[#FF4757]/20 border border-[#FF4757]/40 text-xs text-[#FF4757]">
              Simulating Hop {activeHighlightStep} of 3 (Mock Chain)
            </div>
          )}
        </div>
      </div>

      {/* Selected Node Inspector */}
      <div className="rounded-xl bg-[#111C2E] border border-slate-800 p-4 flex flex-col justify-between">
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
              {selectedNode.role} • {selectedNode.bankNode}
            </div>
          </div>

          <div className="p-3 rounded-lg bg-[#080D18] border border-slate-800 space-y-1.5 text-xs">
            <div className="flex justify-between">
              <span className="text-slate-400">Pseudonymous PPRT:</span>
              <span className="font-mono text-[#00D4AA]">{selectedNode.pprt}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-400">Bank Affiliation:</span>
              <span className="text-white">{selectedNode.bankNode ?? "Unavailable"}</span>
            </div>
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
          Phase 1 mock graph fixture. Live Redis multi-hop state binds in Phase 2.
        </div>
      </div>
    </div>
  );
}
