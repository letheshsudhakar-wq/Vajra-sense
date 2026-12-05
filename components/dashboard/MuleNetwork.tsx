"use client";

import dynamic from "next/dynamic";
import { createElement, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ZoomIn,
  ZoomOut,
  Maximize2,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  Scale,
  CheckCircle2,
  Lock,
  FileText,
  Download,
  Printer,
  X,
} from "lucide-react";
import {
  disputeDpipAlert,
  fetchNodeEddReport,
  getApiMode,
  notifyHomeBank,
  revokeDpipFreeze,
} from "@/lib/api";
import { formatInr } from "@/lib/utils";
import { computeFlowColumns, resolveCascadeLayer, type MuleViewSummary } from "@/lib/mule-view";
import { PprtDirectorySearch } from "./PprtDirectorySearch";
import type {
  EddReportResponse,
  GraphViewMode,
  LiveRing,
  RiskTier,
} from "@/types/api";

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
  dpipStatus?: string | null;
  dpipRevoked?: boolean;
}

export interface GraphLink {
  txId?: string | null;
  source: string;
  target: string;
  amount: number;
  transactionCount?: number;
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
const LABEL_WIDTH = 110;
const ACCOUNT_SPACING_X = LABEL_WIDTH + 10;
const ACCOUNT_SPACING_Y = 77;
const GRAPH_HEIGHT = 380;
const BRANCH_LENGTH = 132;
const MIN_ZOOM = 0.06;

interface GraphPosition {
  x: number;
  y: number;
  layer?: number;
}

function accountAngle(id: string) {
  let hash = 2166136261;
  for (let index = 0; index < id.length; index++) {
    hash = Math.imul(hash ^ id.charCodeAt(index), 16777619);
  }
  hash = Math.imul(hash ^ (hash >>> 16), 0x85ebca6b);
  return ((hash ^ (hash >>> 13)) >>> 0) / 4294967296 * 2 * Math.PI;
}

function placeAccount(
  id: string,
  layer: number | undefined,
  neighbours: GraphPosition[],
  occupied: Map<string, GraphPosition>,
  overlapsAccount: (x: number, y: number) => boolean,
): GraphPosition {
  if (occupied.size === 0) return { x: 0, y: 0, layer };

  const anchors = neighbours.length ? neighbours : [...occupied.values()];
  const center = anchors.reduce(
    (sum, point) => ({ x: sum.x + point.x / anchors.length, y: sum.y + point.y / anchors.length }),
    { x: 0, y: 0 },
  );
  const direction = neighbours.reduce((sum, point) => sum + Math.sign((layer ?? 0) - (point.layer ?? 0)), 0);
  const angle = accountAngle(id);
  // Layer order nudges branches left or right. Each account gets its own angle.
  const preferredAngle = direction === 0
    ? angle
    : (direction < 0 ? Math.PI : 0) + (Math.sin(angle) < 0 ? -1 : 1) * (0.35 + 0.50 * Math.abs(Math.cos(angle)));
  const preferredX = center.x + Math.cos(preferredAngle) * BRANCH_LENGTH;
  const preferredY = center.y + Math.sin(preferredAngle) * BRANCH_LENGTH;

  // Reserve room for the circle and both label lines before drawing anything.
  for (let radius = BRANCH_LENGTH; ; radius += 38) {
    let best: GraphPosition | undefined;
    let bestScore = Infinity;
    const samples = Math.ceil(2 * Math.PI * radius / 42);
    for (let step = 0; step < samples; step++) {
      const bearing = preferredAngle + 2 * Math.PI * step / samples;
      const x = center.x + Math.cos(bearing) * radius;
      const y = center.y + Math.sin(bearing) * radius;
      const score = (x - preferredX) ** 2 + (y - preferredY) ** 2;
      if (score < bestScore && !overlapsAccount(x, y)) {
        best = { x, y, layer };
        bestScore = score;
      }
    }
    if (best) return best;
  }
}

function placeNewAccounts(
  positions: Map<string, GraphPosition>,
  nodes: GraphNode[],
  links: GraphLink[],
  layers: Map<string, number | undefined>,
) {
  const cells = new Map<string, GraphPosition[]>();
  const cellKey = (x: number, y: number) => x + ":" + y;
  const reserve = (point: GraphPosition) => {
    const key = cellKey(Math.floor(point.x / ACCOUNT_SPACING_X), Math.floor(point.y / ACCOUNT_SPACING_Y));
    const points = cells.get(key);
    if (points) points.push(point);
    else cells.set(key, [point]);
  };
  for (const point of positions.values()) reserve(point);
  const overlapsAccount = (x: number, y: number) => {
    const column = Math.floor(x / ACCOUNT_SPACING_X);
    const row = Math.floor(y / ACCOUNT_SPACING_Y);
    for (let c = column - 1; c <= column + 1; c++) {
      for (let r = row - 1; r <= row + 1; r++) {
        if (cells.get(cellKey(c, r))?.some((point) =>
          Math.abs(x - point.x) < ACCOUNT_SPACING_X && Math.abs(y - point.y) < ACCOUNT_SPACING_Y
        )) return true;
      }
    }
    return false;
  };

  const neighbours = new Map(nodes.map(({ id }) => [id, new Set<string>()]));
  for (const { source, target } of links) {
    const outgoing = neighbours.get(source);
    const incoming = neighbours.get(target);
    if (source === target || !outgoing || !incoming) continue;
    outgoing.add(target);
    incoming.add(source);
  }

  const pending = new Set(nodes.filter(({ id }) => !positions.has(id)).map(({ id }) => id));
  const compare = (a: string, b: string) =>
    (layers.get(a) ?? Infinity) - (layers.get(b) ?? Infinity)
    || (neighbours.get(b)?.size ?? 0) - (neighbours.get(a)?.size ?? 0)
    || a.localeCompare(b, "en");
  const roots = [...pending].sort(compare);
  const anchored = roots.filter((id) => [...neighbours.get(id)!].some((other) => positions.has(other)));

  // Grow from existing accounts first, then seed any disconnected components.
  for (const root of [...anchored, ...roots]) {
    if (!pending.has(root)) continue;
    const queue = [root];
    pending.delete(root);
    for (let index = 0; index < queue.length; index++) {
      const id = queue[index];
      const adjacent = [...neighbours.get(id)!].sort(compare);
      const anchors = adjacent.flatMap((other) => {
        const point = positions.get(other);
        return point ? [point] : [];
      });
      const point = placeAccount(id, layers.get(id), anchors, positions, overlapsAccount);
      positions.set(id, point);
      reserve(point);
      for (const other of adjacent) {
        if (pending.delete(other)) queue.push(other);
      }
    }
  }
}

function drawShortLabel(ctx: CanvasRenderingContext2D, text: string, x: number, y: number) {
  if (ctx.measureText(text).width > LABEL_WIDTH) {
    const characters = Array.from(text);
    while (ctx.measureText(characters.join("") + "…").width > LABEL_WIDTH) characters.pop();
    text = characters.join("").trimEnd() + "…";
  }
  const width = ctx.measureText(text).width;
  ctx.save();
  ctx.fillStyle = "#0D1117F2";
  ctx.fillRect(x - width / 2 - 3, y - 1, width + 6, 14);
  ctx.restore();
  ctx.fillText(text, x, y);
}

function endpointId(endpoint: unknown) {
  return typeof endpoint === "object" && endpoint !== null && "id" in endpoint
    ? endpoint.id
    : endpoint;
}

type EdgePoint = { x: number; y: number };
type AmountBadge = { left: number; right: number; top: number; bottom: number };
type DrawnEdge = Omit<GraphLink, "source" | "target"> & {
  source: string | EdgePoint;
  target: string | EdgePoint;
  __controlPoints?: number[] | null;
};

const inrAmount = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 2 });

function edgeAmountText({ amount, transactionCount, status }: GraphLink | DrawnEdge) {
  // Snapshot relationships without a recorded payment use a zero placeholder.
  if (!Number.isFinite(amount) || amount <= 0) return "Amount unavailable";
  const count = typeof transactionCount === "number" && Number.isInteger(transactionCount) && transactionCount > 1
    ? ` · ${transactionCount} txns`
    : "";
  const state = status && status !== "COMPLETED" ? `${status[0] + status.slice(1).toLowerCase()} ` : "";
  return `${state}₹${inrAmount.format(amount)}${count}`;
}

function drawEdgeAmounts(
  ctx: CanvasRenderingContext2D,
  scale: number,
  nodes: (GraphNode & EdgePoint)[],
  links: DrawnEdge[],
  isConnected: (link: DrawnEdge) => boolean,
  edgeColor: (link: DrawnEdge) => string,
) {
  const transform = ctx.getTransform();
  const pixelRatio = transform.a / scale;
  const width = ctx.canvas.width / pixelRatio;
  const height = ctx.canvas.height / pixelRatio;
  const screenPoint = (x: number, y: number) => ({
    x: x * scale + transform.e / pixelRatio,
    y: y * scale + transform.f / pixelRatio,
  });
  const blocked: AmountBadge[] = [{ left: width - 147, right: width, top: 0, bottom: 52 }];
  ctx.save();
  for (const node of nodes) {
    const { x, y } = screenPoint(node.x, node.y);
    const radius = (NODE_RADIUS + 5) * scale;
    blocked.push({ left: x - radius, right: x + radius, top: y - radius, bottom: y + radius });
    if (scale >= 0.6) {
      const status = node.held ? "On hold" : node.riskTier;
      const detail = node.hiddenNeighbours ? `${status} · +${node.hiddenNeighbours} hidden` : status;
      const reserveLabel = (text: string, font: string, offset: number) => {
        ctx.font = font;
        const halfLabel = (Math.min(LABEL_WIDTH, ctx.measureText(text).width) / 2 + 3) * scale;
        const top = y + offset * scale;
        blocked.push({ left: x - halfLabel, right: x + halfLabel, top, bottom: top + 14 * scale });
      };
      reserveLabel(node.label, "600 12px system-ui, sans-serif", NODE_RADIUS + 7);
      reserveLabel(detail, "11px system-ui, sans-serif", NODE_RADIUS + 22);
    }
  }

  ctx.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
  ctx.font = "600 11px system-ui, sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  const ordered = [...links].sort((a, b) => Number(isConnected(b)) - Number(isConnected(a)));
  const paths = ordered.flatMap((link) => {
    const { source, target, __controlPoints: curve } = link;
    if (typeof source === "string" || typeof target === "string") return [];
    // Match the renderer's control points for parallel edges and loops.
    const pointAt = (t: number) => {
      const u = 1 - t;
      const coordinate = (axis: "x" | "y", index: number) => {
        if (curve?.length === 4) {
          return u ** 3 * source[axis] + 3 * u ** 2 * t * curve[index]
            + 3 * u * t ** 2 * curve[index + 2] + t ** 3 * target[axis];
        }
        return curve?.length === 2
          ? u ** 2 * source[axis] + 2 * u * t * curve[index] + t ** 2 * target[axis]
          : u * source[axis] + t * target[axis];
      };
      return screenPoint(coordinate("x", 0), coordinate("y", 1));
    };
    return [{ link, pointAt }];
  });
  const fits = (box: AmountBadge) =>
    box.left >= 4 && box.right <= width - 4 && box.top >= 4 && box.bottom <= height - 4
    && !blocked.some((other) => box.left < other.right + 3 && box.right > other.left - 3
      && box.top < other.bottom + 3 && box.bottom > other.top - 3);

  for (const { link, pointAt } of paths) {
    for (const t of [0.8, 0.72, 0.64, 0.56, 0.44, 0.32, 0.2, 0.9]) {
      const tip = pointAt(t);
      const previous = pointAt(t - 0.025);
      const length = Math.hypot(tip.x - previous.x, tip.y - previous.y);
      if (length === 0) continue;
      const dx = (tip.x - previous.x) / length;
      const dy = (tip.y - previous.y) / length;
      const tail = { x: tip.x - 10 * dx, y: tip.y - 10 * dy };
      const a = { x: tail.x - 3.5 * dy, y: tail.y + 3.5 * dx };
      const b = { x: tail.x + 3.5 * dy, y: tail.y - 3.5 * dx };
      const box = {
        left: Math.min(tip.x, a.x, b.x), right: Math.max(tip.x, a.x, b.x),
        top: Math.min(tip.y, a.y, b.y), bottom: Math.max(tip.y, a.y, b.y),
      };
      if (!fits(box)) continue;
      ctx.beginPath();
      ctx.moveTo(tip.x, tip.y);
      ctx.lineTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.closePath();
      ctx.fillStyle = isConnected(link) ? edgeColor(link) : "#93ADC9";
      ctx.fill();
      blocked.push(box);
      break;
    }
  }

  for (const { link, pointAt } of paths) {
    const text = edgeAmountText(link);
    const halfWidth = ctx.measureText(text).width / 2 + 6;
    let placement: AmountBadge | undefined;

    for (const t of [0.5, 0.37, 0.63, 0.24, 0.76, 0.12, 0.88]) {
      const { x, y } = pointAt(t);
      if (x < 0 || x > width || y < 0 || y > height) continue;
      for (const [dx, dy] of [[0, 0], [0, -14], [0, 14], [-18, 0], [18, 0],
        [0, -28], [0, 28], [-36, 0], [36, 0], [0, -42], [0, 42], [-54, 0], [54, 0]]) {
        const candidate = { left: x + dx - halfWidth, right: x + dx + halfWidth, top: y + dy - 9, bottom: y + dy + 9 };
        if (!fits(candidate)) continue;
        placement = candidate;
        break;
      }
      if (placement) break;
    }
    if (!placement) continue;

    const { left, right, top, bottom } = placement;
    const highlighted = isConnected(link);
    ctx.beginPath();
    ctx.roundRect(left, top, right - left, bottom - top, 4);
    ctx.fillStyle = "#111A27";
    ctx.fill();
    ctx.lineWidth = 1;
    ctx.strokeStyle = highlighted ? "#60A5FA" : "#314257";
    ctx.stroke();
    ctx.fillStyle = highlighted ? "#DBEAFE" : "#AEC9E8";
    ctx.fillText(text, (left + right) / 2, (top + bottom) / 2);
    blocked.push(placement);
  }
  ctx.restore();
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type ForceGraphRef = any;

function escapeHtml(value: unknown): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function openPrintableEddDossier(report: EddReportResponse): boolean {
  if (typeof window === "undefined") return false;
  const win = window.open("", "_blank", "noopener,noreferrer,width=920,height=840");
  if (!win) return false;
  const s = report.subject;
  const driverRows = report.explainability_drivers
    .map(
      (d) => `
        <tr>
          <td style="font-family:monospace;font-size:11px;">${escapeHtml(d.code)}</td>
          <td style="font-weight:600;">${escapeHtml(d.feature)}</td>
          <td><span class="tier tier-${escapeHtml(d.attribution)}">${escapeHtml(d.attribution)}</span></td>
          <td>${escapeHtml(d.description)}</td>
        </tr>`
    )
    .join("");
  const traceRows =
    report.transaction_trace.length > 0
      ? report.transaction_trace
          .map(
            (t) => `
          <tr>
            <td style="font-family:monospace;font-size:11px;">${escapeHtml(t.tx_id)}</td>
            <td>H${escapeHtml(t.hop)}</td>
            <td>${escapeHtml(t.direction)}</td>
            <td style="font-family:monospace;font-size:11px;">${escapeHtml(t.counterparty_label || t.counterparty_pprt)}</td>
            <td style="text-align:right;font-weight:600;">₹${escapeHtml(formatInr(t.amount))}</td>
            <td><span class="tier tier-${escapeHtml(t.risk_tier)}">${escapeHtml(t.risk_tier)}</span></td>
            <td style="font-family:monospace;font-size:11px;">${escapeHtml(t.timestamp || "—")}</td>
          </tr>`
          )
          .join("")
      : `<tr><td colspan="7" style="text-align:center;color:#64748b;">No recorded cascade/ledger edges yet</td></tr>`;

  const html = `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <title>VajraSense EDD Dossier - ${escapeHtml(report.report_id)}</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; color: #0f172a; margin: 28px; line-height: 1.45; }
    .header { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 2px solid #0f172a; padding-bottom: 14px; margin-bottom: 18px; }
    .title { font-size: 20px; font-weight: 700; margin: 0; }
    .subtitle { font-size: 12px; color: #475569; margin-top: 4px; }
    .meta { text-align: right; font-size: 12px; }
    .grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px 18px; background: #f8fafc; border: 1px solid #cbd5e1; border-radius: 8px; padding: 14px; margin-bottom: 18px; font-size: 12px; }
    .k { color: #475569; font-size: 11px; text-transform: uppercase; letter-spacing: 0.04em; }
    .v { font-weight: 600; word-break: break-all; }
    h2 { font-size: 13px; text-transform: uppercase; letter-spacing: 0.05em; color: #334155; margin: 18px 0 8px; border-bottom: 1px solid #e2e8f0; padding-bottom: 4px; }
    table { width: 100%; border-collapse: collapse; font-size: 12px; margin-bottom: 14px; }
    th, td { border: 1px solid #e2e8f0; padding: 7px 9px; text-align: left; vertical-align: top; }
    th { background: #f1f5f9; font-size: 11px; color: #334155; }
    .tier { display: inline-block; padding: 2px 7px; border-radius: 999px; font-size: 10px; font-weight: 700; }
    .tier-HIGH { background: #fee2e2; color: #b91c1c; }
    .tier-MEDIUM { background: #fef3c7; color: #b45309; }
    .tier-LOW { background: #dcfce7; color: #15803d; }
    .proof { background: #0f172a; color: #f8fafc; border-radius: 8px; padding: 14px; font-size: 12px; }
    .proof code { color: #5eead4; word-break: break-all; }
    @media print { .no-print { display: none; } body { margin: 12px; } }
  </style>
</head>
<body>
  <div class="header">
    <div>
      <div class="title">VajraSense — Enhanced Due Diligence (EDD) Evidence Packet</div>
      <div class="subtitle">${escapeHtml(report.regulatory_alignment)}</div>
    </div>
    <div class="meta">
      <div><strong>Report ID:</strong> ${escapeHtml(report.report_id)}</div>
      <div><strong>Generated:</strong> ${escapeHtml(report.generated_at)}</div>
    </div>
  </div>
  <div class="grid">
    <div><div class="k">Subject Label</div><div class="v">${escapeHtml(s.label)}</div></div>
    <div><div class="k">Risk Score / Tier</div><div class="v">${escapeHtml(s.risk_score.toFixed(2))} (<span class="tier tier-${escapeHtml(s.risk_tier)}">${escapeHtml(s.risk_tier)}</span>)</div></div>
    <div><div class="k">Home Bank / Masked IFSC</div><div class="v">${escapeHtml(s.bank)} (${escapeHtml(s.masked_ifsc)})</div></div>
    <div><div class="k">Freeze Status</div><div class="v">${escapeHtml(s.freeze_status)}</div></div>
    <div><div class="k">15m Pass-Through Velocity</div><div class="v">${escapeHtml(s.pass_through_15m_pct.toFixed(1))}% · Taint ${escapeHtml(s.taint_score.toFixed(2))}</div></div>
    <div><div class="k">Cascade Layer</div><div class="v">${s.cascade_layer !== null ? `Layer L${escapeHtml(s.cascade_layer)}` : "Unassigned"}</div></div>
    <div style="grid-column:span 2;"><div class="k">Pseudonymous OPRF PPRT</div><div class="v" style="font-family:monospace;font-size:11px;">${escapeHtml(s.pprt)}</div></div>
  </div>
  <h2>Explainability Drivers (Model Risk Attribution)</h2>
  <table>
    <thead><tr><th>Reason Code</th><th>Feature</th><th>Attribution</th><th>Evidence</th></tr></thead>
    <tbody>${driverRows}</tbody>
  </table>
  <h2>Chronological Transaction &amp; Cascade Trace</h2>
  <table>
    <thead><tr><th>Tx ID</th><th>Hop</th><th>Direction</th><th>Counterparty</th><th style="text-align:right;">Amount</th><th>Tier</th><th>Timestamp</th></tr></thead>
    <tbody>${traceRows}</tbody>
  </table>
  <div class="proof">
    <div><strong>Audit SHA-256 Chain Head:</strong> <code>${escapeHtml(report.audit_proof.sha256_chain_head)}</code></div>
    <div style="margin-top:6px;"><strong>Privacy Guarantee:</strong> ${escapeHtml(report.audit_proof.privacy_guarantee)}</div>
    <div style="margin-top:6px;"><strong>Recommended Compliance Action:</strong> ${escapeHtml(report.audit_proof.recommended_compliance_action)}</div>
  </div>
  <div class="no-print" style="margin-top:16px;">
    <button onclick="window.print()" style="padding:8px 16px;font-weight:600;cursor:pointer;">Print / Save as PDF</button>
  </div>
</body>
</html>`;
  win.document.open();
  win.document.write(html);
  win.document.close();
  setTimeout(() => {
    try {
      win.focus();
      win.print();
    } catch {
      // User can still trigger print directly inside the dossier window
    }
  }, 200);
  return true;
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
  onNodeStateUpdate,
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
  onNodeStateUpdate?: (nodeId: string, patch: Partial<GraphNode>) => void;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const fgRef = useRef<ForceGraphRef>(null);
  const [width, setWidth] = useState(640);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(
    () => (nodes[2] || nodes[0])?.id ?? null
  );
  const [notifyingBank, setNotifyingBank] = useState(false);
  const [notifyStatusByNode, setNotifyStatusByNode] = useState<Record<string, string>>({});
  const [dpipActionBusy, setDpipActionBusy] = useState(false);
  const [loadingEddReport, setLoadingEddReport] = useState(false);
  const [eddReport, setEddReport] = useState<EddReportResponse | null>(null);
  const [eddFromFallback, setEddFromFallback] = useState(false);
  const [eddError, setEddError] = useState<string | null>(null);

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
      const flowColumns = viewMode === "mule" ? computeFlowColumns(nodes, links) : null;
      // The filtered view may normalize layers for its own summary.
      const sourceLayers = new Map(allNodes?.map(({ id, layer }) => [id, layer]));
      const layers = new Map(newNodes.map((node) => {
        const layer = sourceLayers.get(node.id) ?? node.layer;
        const displayLayer = flowColumns
          ? (isDemoTopology ? DEMO_LAYERS.get(node.id) : undefined)
            ?? (typeof layer === "number" && Number.isFinite(layer)
              ? Math.max(0, Math.round(layer))
              : resolveCascadeLayer(node, links) ?? flowColumns.get(node.id) ?? 0)
          : undefined;
        return [node.id, displayLayer] as const;
      }));
      placeNewAccounts(positions, nodes, links, layers);
    }

    const positionedNodes = nodes.map((node) => {
      const { x, y, layer } = positions.get(node.id)!;
      return { ...node, x, y, fx: x, fy: y, displayLayer: layer };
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
          : (offset * 0.16 + 0.07 * Math.sign(Math.sin(accountAngle(pair)))) * (forward ? 1 : -1);
        return { ...link, curvature };
      });
    return { nodes: positionedNodes, links: visibleLinks };
  }, [nodes, links, isDemoTopology, viewMode, allNodes]);

  const selectedLayer = graphData.nodes.find((node) => node.id === selectedNode?.id)?.displayLayer;
  const lastFittedGraph = useRef<ForceGraphRef>(null);

  const fitGraph = useCallback(() => {
    const graph = fgRef.current;
    const bounds = graph?.getGraphBbox();
    if (!bounds || !containerRef.current) return;
    const [left, right] = bounds.x;
    const [top, bottom] = bounds.y;
    // The library bounds include circles. Include labels and the controls above them.
    const labelOverflow = LABEL_WIDTH - 2 * NODE_RADIUS;
    graph.centerAt((left + right) / 2, (top + bottom + 18) / 2);
    graph.zoom(Math.min(
      2,
      (containerRef.current.clientWidth - 32) / (right - left + labelOverflow),
      (GRAPH_HEIGHT - 88) / (bottom - top + 38),
    ));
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
    fgRef.current.zoom(Math.max(MIN_ZOOM, current * 0.8), 220);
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

        <div
          className="relative bg-[#0D1117]"
          style={{
            backgroundImage: "radial-gradient(circle, #94A3B826 1px, transparent 1px)",
            backgroundSize: "19px 19px",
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
              height={GRAPH_HEIGHT}
              graphData={graphData}
              backgroundColor="transparent"
              minZoom={MIN_ZOOM}
              maxZoom={3}
              cooldownTicks={0}
              nodeRelSize={NODE_RADIUS}
              nodeVal={1}
              linkColor={linkColor}
              linkWidth={(link) => linkIsConnected(link) ? 1.8 : 1.15}
              linkCurvature={(link) => link.curvature}
              linkLineDash={(link) => link.status === "HELD" ? [5, 4] : null}
              linkLabel={(link) => createElement("div", { className: "px-2 py-1 text-xs" },
                <div className="font-semibold text-[#DBEAFE]">{edgeAmountText(link as DrawnEdge)}</div>,
                <div>{link.hopLabel}</div>,
                link.txId ? <div className="break-all font-mono">{link.txId}</div> : null,
              )}
              onRenderFramePost={(ctx, scale) => drawEdgeAmounts(ctx, scale, graphData.nodes, graphData.links, linkIsConnected, linkColor)}
              nodeLabel={(node) => createElement("div", { className: "max-w-72 px-2 py-1 text-xs" },
                <div className="font-semibold text-[#E2E8F0]">{node.label}</div>,
                <div className="break-all font-mono text-[#E2E8F0]">{node.id}</div>,
                node.pprt && node.pprt !== node.id
                  ? <div className="break-all text-[#94A3B8]">{node.pprt}</div>
                  : null,
                <div className="text-[#94A3B8]">{[node.role, node.bankNode].filter(Boolean).join(" · ")}</div>,
              )}
              onEngineStop={() => {
                const graph = fgRef.current;
                if (!graph || lastFittedGraph.current === graph) return;
                lastFittedGraph.current = graph;
                fitGraph();
              }}
              nodeCanvasObject={(node, ctx, scale) => {
                if (node.x === undefined || node.y === undefined) return;
                const { x, y } = node;
                const color = RISK_COLORS[node.riskTier as RiskTier];
                ctx.save();
                ctx.beginPath();
                ctx.arc(x, y, NODE_RADIUS + 5, 0, 2 * Math.PI);
                ctx.fillStyle = color + "12";
                ctx.fill();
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
                  ctx.fillText("L" + node.displayLayer, x, y);
                } else {
                  ctx.beginPath();
                  ctx.arc(x, y, 3, 0, 2 * Math.PI);
                  ctx.fillStyle = color;
                  ctx.fill();
                }

                if (scale >= 0.6) {
                  ctx.textBaseline = "top";
                  ctx.fillStyle = "#E2E8F0";
                  ctx.font = "600 12px system-ui, sans-serif";
                  drawShortLabel(ctx, node.label, x, y + NODE_RADIUS + 8);
                  ctx.font = "11px system-ui, sans-serif";
                  ctx.fillStyle = "#94A3B8";
                  const status = node.held ? "On hold" : node.riskTier;
                  const detail = node.hiddenNeighbours ? `${status} · +${node.hiddenNeighbours} hidden` : status;
                  drawShortLabel(ctx, detail, x, y + NODE_RADIUS + 23);
                }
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
            {selectedNode.dpipStatus && (
              <div className="flex justify-between gap-2">
                <span className="text-slate-400 shrink-0">DPIP Registry:</span>
                <span
                  className={`font-mono text-right break-all ${
                    selectedNode.dpipStatus === "REVOKED_VERIFIED_CLEAN"
                      ? "text-[#00D4AA]"
                      : "text-[#FACC15]"
                  }`}
                >
                  {selectedNode.dpipStatus}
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

            <button
              type="button"
              disabled={loadingEddReport}
              onClick={async () => {
                if (!selectedNode || loadingEddReport) return;
                setLoadingEddReport(true);
                setEddError(null);
                try {
                  const localTrace = links
                    .filter((l) => l.source === selectedNode.id || l.target === selectedNode.id)
                    .map((l, idx) => {
                      const inbound = l.target === selectedNode.id;
                      const cp = inbound ? l.source : l.target;
                      const cpNode = nodes.find((item) => item.id === cp);
                      return {
                        tx_id: l.txId || `EDGE-${idx + 1}`,
                        hop: typeof l.hop === "number" ? l.hop : 1,
                        direction: (inbound ? "INBOUND" : "OUTBOUND") as "INBOUND" | "OUTBOUND",
                        src_pprt: l.source,
                        dst_pprt: l.target,
                        counterparty_pprt: cp,
                        counterparty_label: cpNode?.label ?? cp,
                        amount: l.amount,
                        risk_tier: getLinkTier(l),
                        risk_score: l.riskScore ?? 0,
                        timestamp: null,
                      };
                    });
                  const { report, fromFallback } = await fetchNodeEddReport(
                    selectedNode.id,
                    getApiMode(),
                    {
                      pprt: selectedNode.id,
                      label: selectedNode.label,
                      bankId: selectedNode.bankId,
                      maskedBranchIfsc: selectedNode.maskedBranchIfsc,
                      cascadeLayer: selectedLayer ?? resolveCascadeLayer(selectedNode, links) ?? null,
                      riskScore: selectedNode.riskScore,
                      riskTier: selectedNode.riskTier,
                      taintScore: selectedNode.taintScore,
                      passthrough15m: selectedNode.passthrough15m,
                      held: selectedNode.held,
                      reasonCodes: selectedNode.reasonCodes,
                      trace: localTrace,
                    }
                  );
                  setEddReport(report);
                  setEddFromFallback(fromFallback);
                } catch (err) {
                  setEddError(
                    err instanceof Error ? err.message : "Failed to generate EDD report."
                  );
                } finally {
                  setLoadingEddReport(false);
                }
              }}
              className="mt-2 w-full py-2 px-3 rounded-lg bg-[#111C2E] hover:bg-[#192840] border border-slate-700 hover:border-[#00D4AA]/60 text-[#E2E8F0] text-xs font-medium inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer disabled:opacity-60"
            >
              <FileText className="w-3.5 h-3.5 text-[#00D4AA]" />
              <span>
                {loadingEddReport
                  ? "Compiling EDD Dossier..."
                  : "Download EDD Evidence Packet"}
              </span>
            </button>
            {eddError && (
              <div className="mt-2 px-2.5 py-1.5 rounded-lg bg-[#FF4757]/10 border border-[#FF4757]/30 text-[11px] text-[#FF4757]">
                {eddError}
              </div>
            )}

            {(selectedNode.riskTier === "HIGH" ||
              selectedNode.held ||
              Boolean(selectedNode.dpipStatus)) && (
              <div className="mt-2 grid grid-cols-1 sm:grid-cols-2 gap-2">
                <button
                  type="button"
                  disabled={dpipActionBusy}
                  onClick={async () => {
                    if (!selectedNode || dpipActionBusy) return;
                    setDpipActionBusy(true);
                    try {
                      const res = await revokeDpipFreeze(selectedNode.id, getApiMode());
                      onNodeStateUpdate?.(selectedNode.id, {
                        riskTier: "LOW",
                        riskScore: 0.05,
                        taintScore: 0.05,
                        held: false,
                        knownMule: false,
                        liveRing: null,
                        dpipRevoked: true,
                        dpipStatus: res.dpip_status ?? "REVOKED_VERIFIED_CLEAN",
                        reasonCodes: ["DPIP_FREEZE_REVOKED_VERIFIED_CLEAN"],
                        val: 7,
                      });
                      setNotifyStatusByNode((prev) => ({
                        ...prev,
                        [selectedNode.id]: res.message || "Verified clean & DPIP freeze revoked",
                      }));
                    } catch (err) {
                      setNotifyStatusByNode((prev) => ({
                        ...prev,
                        [selectedNode.id]:
                          err instanceof Error ? err.message : "Failed to revoke DPIP freeze.",
                      }));
                    } finally {
                      setDpipActionBusy(false);
                    }
                  }}
                  className="py-2 px-2.5 rounded-lg bg-[#00D4AA]/15 hover:bg-[#00D4AA]/25 border border-[#00D4AA]/40 text-[#00D4AA] text-[11px] font-medium inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer disabled:opacity-60"
                >
                  <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                  <span>Verify Clean &amp; Revoke Freeze</span>
                </button>
                <button
                  type="button"
                  disabled={dpipActionBusy}
                  onClick={async () => {
                    if (!selectedNode || dpipActionBusy) return;
                    setDpipActionBusy(true);
                    try {
                      const res = await disputeDpipAlert(selectedNode.id, getApiMode());
                      onNodeStateUpdate?.(selectedNode.id, {
                        dpipStatus: res.dpip_status ?? "DISPUTED_UNDER_INTERBANK_REVIEW",
                      });
                      setNotifyStatusByNode((prev) => ({
                        ...prev,
                        [selectedNode.id]:
                          res.message || "DISPUTED_UNDER_INTERBANK_REVIEW logged",
                      }));
                    } catch (err) {
                      setNotifyStatusByNode((prev) => ({
                        ...prev,
                        [selectedNode.id]:
                          err instanceof Error ? err.message : "Failed to raise inter-bank dispute.",
                      }));
                    } finally {
                      setDpipActionBusy(false);
                    }
                  }}
                  className="py-2 px-2.5 rounded-lg bg-[#F59E0B]/15 hover:bg-[#F59E0B]/25 border border-[#F59E0B]/40 text-[#FCD34D] text-[11px] font-medium inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer disabled:opacity-60"
                >
                  <Scale className="w-3.5 h-3.5 shrink-0" />
                  <span>Raise Inter-Bank Dispute</span>
                </button>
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

      {eddReport && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="EDD Compliance Dossier"
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <div className="w-full max-w-3xl max-h-[90vh] overflow-y-auto rounded-xl bg-[#0B1120] border border-slate-700 text-slate-100 shadow-2xl">
            <div className="sticky top-0 z-10 bg-[#0B1120]/95 backdrop-blur border-b border-slate-800 px-5 py-3.5 flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="text-sm font-semibold text-white flex items-center gap-2">
                  <FileText className="w-4 h-4 text-[#00D4AA]" />
                  <span>EDD Compliance Dossier · {eddReport.report_id}</span>
                  {eddFromFallback && (
                    <span className="px-2 py-0.5 rounded bg-amber-500/15 text-amber-300 text-[10px]">
                      Offline Snapshot
                    </span>
                  )}
                </div>
                <div className="text-[11px] text-slate-400">
                  {eddReport.regulatory_alignment} · Generated {eddReport.generated_at}
                </div>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    const opened = openPrintableEddDossier(eddReport);
                    if (!opened && typeof window !== "undefined") {
                      window.print();
                    }
                  }}
                  className="px-3 py-1.5 rounded-lg bg-[#00D4AA]/15 hover:bg-[#00D4AA]/25 border border-[#00D4AA]/50 text-[#00D4AA] text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Printer className="w-3.5 h-3.5" />
                  <span>Print / Save as PDF</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const blob = new Blob([JSON.stringify(eddReport, null, 2)], {
                      type: "application/json",
                    });
                    const url = URL.createObjectURL(blob);
                    const a = document.createElement("a");
                    a.href = url;
                    a.download = `vajrasense-edd-${eddReport.report_id}.json`;
                    document.body.appendChild(a);
                    a.click();
                    a.remove();
                    URL.revokeObjectURL(url);
                  }}
                  className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-600 text-slate-100 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Download JSON Packet</span>
                </button>
                <button
                  type="button"
                  aria-label="Close EDD dossier"
                  onClick={() => setEddReport(null)}
                  className="p-1.5 rounded-lg hover:bg-slate-800 text-slate-400 hover:text-white cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="p-5 space-y-5 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-3.5 rounded-lg bg-[#080D18] border border-slate-800">
                <div>
                  <div className="text-[10px] uppercase tracking-wider text-slate-400">Subject</div>
                  <div className="font-semibold text-white mt-0.5">{eddReport.subject.label}</div>
                </div>
                <div>
                  <div className="text-[10px] uppercase tracking-wider text-slate-400">
                    Risk Score / Tier
                  </div>
                  <div className="font-mono font-semibold text-white mt-0.5">
                    {eddReport.subject.risk_score.toFixed(2)} ({eddReport.subject.risk_tier}) · Taint{" "}
                    {eddReport.subject.taint_score.toFixed(2)}
                  </div>
                </div>
                <div>
                  <div className="text-[10px] uppercase tracking-wider text-slate-400">
                    Home Bank / Masked IFSC
                  </div>
                  <div className="font-mono text-slate-200 mt-0.5">
                    {eddReport.subject.bank} ({eddReport.subject.masked_ifsc})
                  </div>
                </div>
                <div>
                  <div className="text-[10px] uppercase tracking-wider text-slate-400">
                    Freeze &amp; Velocity
                  </div>
                  <div className="font-mono text-slate-200 mt-0.5">
                    {eddReport.subject.freeze_status} · 15m PT{" "}
                    {eddReport.subject.pass_through_15m_pct.toFixed(1)}%
                  </div>
                </div>
                <div className="sm:col-span-2">
                  <div className="text-[10px] uppercase tracking-wider text-slate-400">
                    Pseudonymous PPRT
                  </div>
                  <div className="font-mono text-[#00D4AA] break-all mt-0.5">
                    {eddReport.subject.pprt}
                  </div>
                </div>
              </div>

              <div>
                <h4 className="text-[11px] font-semibold uppercase tracking-wider text-slate-300 mb-2">
                  Explainability Drivers ({eddReport.explainability_drivers.length})
                </h4>
                <div className="space-y-1.5">
                  {eddReport.explainability_drivers.map((d) => (
                    <div
                      key={d.code}
                      className="p-2.5 rounded-lg bg-[#080D18] border border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                    >
                      <div>
                        <div className="font-semibold text-white">{d.feature}</div>
                        <div className="text-slate-400 mt-0.5">{d.description}</div>
                      </div>
                      <span className="font-mono text-[10px] px-2 py-0.5 rounded bg-slate-900 border border-slate-700 text-slate-300 shrink-0">
                        {d.code}
                      </span>
                    </div>
                  ))}
                </div>
              </div>

              <div>
                <h4 className="text-[11px] font-semibold uppercase tracking-wider text-slate-300 mb-2">
                  Transaction &amp; Cascade Trace ({eddReport.transaction_trace.length})
                </h4>
                <div className="overflow-x-auto rounded-lg border border-slate-800">
                  <table className="w-full text-left text-[11px]">
                    <thead className="bg-slate-900/80 text-slate-400">
                      <tr>
                        <th className="px-3 py-2">Tx ID</th>
                        <th className="px-3 py-2">Hop</th>
                        <th className="px-3 py-2">Direction</th>
                        <th className="px-3 py-2">Counterparty</th>
                        <th className="px-3 py-2 text-right">Amount</th>
                        <th className="px-3 py-2">Tier</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800 bg-[#080D18]">
                      {eddReport.transaction_trace.length === 0 ? (
                        <tr>
                          <td colSpan={6} className="px-3 py-3 text-center text-slate-500">
                            No ledger edges recorded for this node yet.
                          </td>
                        </tr>
                      ) : (
                        eddReport.transaction_trace.map((t, i) => (
                          <tr key={`${t.tx_id}-${i}`}>
                            <td className="px-3 py-2 font-mono text-slate-200">{t.tx_id}</td>
                            <td className="px-3 py-2">H{t.hop}</td>
                            <td className="px-3 py-2">{t.direction}</td>
                            <td className="px-3 py-2 text-slate-300">
                              {t.counterparty_label || t.counterparty_pprt}
                            </td>
                            <td className="px-3 py-2 text-right font-mono text-white">
                              ₹{formatInr(t.amount)}
                            </td>
                            <td className="px-3 py-2 font-semibold">{t.risk_tier}</td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>

              <div className="p-3.5 rounded-lg bg-[#080D18] border border-slate-800 space-y-1.5">
                <div className="text-[10px] uppercase tracking-wider text-slate-400">
                  Audit Proof &amp; Recommended Action
                </div>
                <div className="font-mono text-[11px] text-[#00D4AA] break-all">
                  SHA-256 Chain Head: {eddReport.audit_proof.sha256_chain_head}
                </div>
                <div className="text-slate-300">
                  Privacy Guarantee: {eddReport.audit_proof.privacy_guarantee}
                </div>
                <div className="font-semibold text-white">
                  Action: {eddReport.audit_proof.recommended_compliance_action}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
