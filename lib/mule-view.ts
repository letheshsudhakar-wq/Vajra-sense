import type { GraphLink, GraphNode } from "@/components/dashboard/MuleNetwork";

/** Accounts with more counterparties than this are hubs (merchants): shown, never expanded through. */
export const HUB_MIN_DEGREE = 25;

export interface MuleViewSummary {
  seeds: number;
  shownNodes: number;
  hiddenNodes: number;
  shownLinks: number;
  hiddenLinks: number;
}

export function isMuleSeed(n: GraphNode): boolean {
  return (
    n.riskTier === "HIGH" ||
    n.riskTier === "MEDIUM" ||
    Boolean(n.knownMule) ||
    Boolean(n.liveRing) ||
    Boolean(n.held)
  );
}

export function resolveCascadeLayer(n: GraphNode, links: GraphLink[] = []): number | undefined {
  if (typeof n.layer === "number" && Number.isFinite(n.layer)) {
    return Math.min(3, Math.max(0, Math.round(n.layer)));
  }
  const label = (n.label || "").toLowerCase();
  if (label.includes("kingpin") || label.includes("cash-out") || label.includes("cashout") || label.includes("layer 3")) {
    return 3;
  }
  if (label.includes("layer 2") || label.includes("aggregator") || label.includes("persona 3") || label.includes("layering node c")) {
    return 2;
  }
  if (label.includes("persona 2") || label.includes("mule b") || label.includes("sleeper mule") || label.includes("rohan traders")) {
    return 1;
  }
  if (label.includes("demo payer") || label.includes("victim") || label.includes("customer")) {
    return 0;
  }
  if (n.riskTier === "HIGH" || n.knownMule) {
    return 1;
  }
  const paysInto = links.some((l) => l.source === n.id);
  if (paysInto && n.riskTier === "LOW") {
    return 0;
  }
  return undefined;
}

/**
 * Keep the risky accounts and the accounts within `hops` payments of them; fold everything else
 * into counts. Same rules as GET /v1/graph?view=mule, applied to the live graph on the client so
 * payments arriving over SSE are filtered the same way.
 */
export function computeMuleView(
  nodes: GraphNode[],
  links: GraphLink[],
  hops = 3,
  options?: { cascadeEnabled?: boolean }
): { nodes: GraphNode[]; links: GraphLink[]; summary: MuleViewSummary } {
  const neighbours = new Map<string, Set<string>>();
  const add = (a: string, b: string) => {
    const set = neighbours.get(a) ?? new Set<string>();
    set.add(b);
    neighbours.set(a, set);
  };
  for (const l of links) {
    add(l.source, l.target);
    add(l.target, l.source);
  }

  const includeCascadeTopology = Boolean(options?.cascadeEnabled) || links.length === 0;
  const bfsLayer = new Map<string, number>();
  for (const n of nodes) {
    const resolved = resolveCascadeLayer(n, links);
    if (isMuleSeed(n) || (includeCascadeTopology && resolved !== undefined)) {
      bfsLayer.set(n.id, 0);
    }
  }
  // Ensure every hop 1..3 cascade link endpoint remains visible in Mule layers mode
  for (const l of links) {
    if (typeof l.hop === "number" && l.hop >= 1 && l.hop <= 3) {
      if (!bfsLayer.has(l.source)) bfsLayer.set(l.source, 0);
      if (!bfsLayer.has(l.target)) bfsLayer.set(l.target, 0);
    }
  }

  let frontier = Array.from(bfsLayer.keys());
  for (let depth = 1; depth <= hops; depth++) {
    const next: string[] = [];
    for (const id of frontier) {
      if (depth > 1 && (neighbours.get(id)?.size ?? 0) >= HUB_MIN_DEGREE) continue;
      for (const nb of neighbours.get(id) ?? []) {
        if (!bfsLayer.has(nb)) {
          bfsLayer.set(nb, depth);
          next.push(nb);
        }
      }
    }
    frontier = next;
  }

  const shownNodes: GraphNode[] = [];
  for (const n of nodes) {
    const lay = bfsLayer.get(n.id);
    if (lay === undefined) continue;
    const nbs = neighbours.get(n.id) ?? new Set<string>();
    let hidden = 0;
    for (const nb of nbs) if (!bfsLayer.has(nb)) hidden++;
    const resolved = resolveCascadeLayer(n, links);
    shownNodes.push({
      ...n,
      layer: resolved ?? (lay > 0 ? lay : undefined),
      isHub: n.isHub ?? (nbs.size >= HUB_MIN_DEGREE && lay > 0),
      // The server may know about neighbours this client never received.
      hiddenNeighbours: Math.max(hidden, n.hiddenNeighbours ?? 0),
    });
  }
  const shownLinks = links.filter((l) => bfsLayer.has(l.source) && bfsLayer.has(l.target));

  return {
    nodes: shownNodes,
    links: shownLinks,
    summary: {
      seeds: shownNodes.filter((n) => isMuleSeed(n)).length,
      shownNodes: shownNodes.length,
      hiddenNodes: nodes.length - shownNodes.length,
      shownLinks: shownLinks.length,
      hiddenLinks: links.length - shownLinks.length,
    },
  };
}

/**
 * Column for each node so money flows left to right: 0 for accounts nobody pays in this view,
 * then one more for each payment step (longest path; cycles are cut off).
 */
export function computeFlowColumns(nodes: GraphNode[], links: GraphLink[], maxColumn = 6): Map<string, number> {
  const col = new Map<string, number>(nodes.map((n) => [n.id, 0]));
  for (let pass = 0; pass < maxColumn; pass++) {
    let changed = false;
    for (const l of links) {
      const s = col.get(l.source);
      const t = col.get(l.target);
      if (s === undefined || t === undefined) continue;
      if (t < s + 1 && s + 1 <= maxColumn) {
        col.set(l.target, s + 1);
        changed = true;
      }
    }
    if (!changed) break;
  }
  return col;
}
