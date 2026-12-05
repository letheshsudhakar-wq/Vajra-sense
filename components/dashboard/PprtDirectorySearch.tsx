"use client";

import { useMemo, useState } from "react";
import { Check, Copy, Search, X } from "lucide-react";
import type { GraphNode } from "./MuleNetwork";

interface PprtDirectorySearchProps {
  nodes: GraphNode[];
  selectedNodeId?: string | null;
  onSelectNode: (node: GraphNode) => void;
}

function tierBadgeClass(tier: GraphNode["riskTier"]) {
  if (tier === "HIGH") return "bg-[#EF4444]/15 text-[#EF4444]";
  if (tier === "MEDIUM") return "bg-[#F59E0B]/15 text-[#F59E0B]";
  if (tier === "LOW") return "bg-[#22C55E]/15 text-[#22C55E]";
  return "bg-[#71717A]/15 text-[#71717A]";
}

function shortPprt(pprt: string) {
  return pprt.length > 18 ? `${pprt.slice(0, 10)}...${pprt.slice(-6)}` : pprt;
}

function HighlightMatch({ text, query }: { text: string; query: string }) {
  if (!query) return <>{text}</>;
  const lower = text.toLowerCase();
  const q = query.toLowerCase();
  const idx = lower.indexOf(q);
  if (idx === -1) return <>{text}</>;
  return (
    <>
      {text.slice(0, idx)}
      <mark className="bg-[#FAFAFA]/20 text-[#FAFAFA] rounded px-0.5">
        {text.slice(idx, idx + q.length)}
      </mark>
      {text.slice(idx + q.length)}
    </>
  );
}

export function PprtDirectorySearch({
  nodes,
  selectedNodeId,
  onSelectNode,
}: PprtDirectorySearchProps) {
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const uniqueNodes = useMemo(() => {
    const map = new Map<string, GraphNode>();
    for (const n of nodes) {
      if (!map.has(n.pprt)) {
        map.set(n.pprt, n);
      }
    }
    return Array.from(map.values());
  }, [nodes]);

  const matches = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return [];
    const prefix: GraphNode[] = [];
    const substr: GraphNode[] = [];
    for (const n of uniqueNodes) {
      const p = n.pprt.toLowerCase();
      if (p.startsWith(q)) {
        prefix.push(n);
      } else if (p.includes(q)) {
        substr.push(n);
      }
    }
    return [...prefix, ...substr];
  }, [query, uniqueNodes]);

  const handleCopy = (e: React.MouseEvent, pprt: string) => {
    e.stopPropagation();
    void navigator.clipboard?.writeText(pprt);
    setCopiedId(pprt);
    setTimeout(() => setCopiedId((prev) => (prev === pprt ? null : prev)), 1500);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Escape") {
      setQuery("");
      setActiveIndex(0);
      return;
    }
    if (matches.length === 0) return;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActiveIndex((i) => (i + 1) % matches.length);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActiveIndex((i) => (i - 1 + matches.length) % matches.length);
    } else if (e.key === "Enter") {
      e.preventDefault();
      const target = matches[activeIndex] ?? matches[0];
      if (target) onSelectNode(target);
    }
  };

  return (
    <div className="grid grid-cols-1 md:grid-cols-2 border-t border-[#27272A] divide-y md:divide-y-0 md:divide-x divide-[#27272A]">
      {/* Left 50% — PPRT Identity Directory */}
      <div className="p-4 space-y-2.5">
        <div className="flex items-center justify-between">
          <h4 className="text-xs font-medium uppercase tracking-wider text-[#A1A1AA]">
            PPRT Identity Directory
          </h4>
          <span className="text-[11px] font-mono text-[#71717A]">
            {uniqueNodes.length} {uniqueNodes.length === 1 ? "identity" : "identities"}
          </span>
        </div>

        {uniqueNodes.length === 0 ? (
          <div className="py-8 text-center text-xs text-[#71717A]">
            No live PPRT identities in graph yet.
          </div>
        ) : (
          <div className="max-h-[210px] overflow-y-auto space-y-1.5 pr-1">
            {uniqueNodes.map((node) => {
              const isSelected = selectedNodeId === node.id;
              return (
                <div
                  key={node.pprt}
                  onClick={() => onSelectNode(node)}
                  className={`flex items-center justify-between gap-2 p-2 rounded-lg border text-xs cursor-pointer transition-colors ${
                    isSelected
                      ? "bg-[#202023] border-[#FAFAFA]/40"
                      : "bg-[#111113] border-[#27272A] hover:bg-[#18181B]"
                  }`}
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="font-mono text-[#FAFAFA] truncate">
                        {shortPprt(node.pprt)}
                      </span>
                      <button
                        type="button"
                        onClick={(e) => handleCopy(e, node.pprt)}
                        title="Copy complete PPRT"
                        aria-label="Copy complete PPRT"
                        className="p-0.5 text-[#71717A] hover:text-[#FAFAFA] cursor-pointer"
                      >
                        {copiedId === node.pprt ? (
                          <Check className="w-3 h-3 text-[#22C55E]" />
                        ) : (
                          <Copy className="w-3 h-3" />
                        )}
                      </button>
                    </div>
                    <div className="text-[10px] text-[#71717A] truncate">
                      {node.bankNode ?? "Unavailable"}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <span className="font-mono text-[11px] text-[#A1A1AA]">
                      {node.riskScore !== null ? node.riskScore.toFixed(2) : "—"}
                    </span>
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-medium ${tierBadgeClass(
                        node.riskTier
                      )}`}
                    >
                      {node.riskTier}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Right 50% — Intelligent PPRT Search */}
      <div className="p-4 space-y-2.5">
        <div className="flex items-center justify-between">
          <h4 className="text-xs font-medium uppercase tracking-wider text-[#A1A1AA]">
            Intelligent PPRT Search
          </h4>
          {query.trim() && (
            <span className="text-[11px] font-mono text-[#71717A]">
              {matches.length} {matches.length === 1 ? "match" : "matches"}
            </span>
          )}
        </div>

        <div className="relative">
          <Search className="w-3.5 h-3.5 text-[#71717A] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActiveIndex(0);
            }}
            onKeyDown={handleKeyDown}
            placeholder="Search or paste PPRT ID..."
            aria-label="Search PPRT ID"
            className="w-full pl-8 pr-8 py-2 rounded-lg bg-[#111113] border border-[#27272A] text-xs font-mono text-[#FAFAFA] placeholder:text-[#71717A] focus:outline-none focus:border-[#FAFAFA]/40"
          />
          {query && (
            <button
              type="button"
              onClick={() => {
                setQuery("");
                setActiveIndex(0);
              }}
              aria-label="Clear search"
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#71717A] hover:text-[#FAFAFA] cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        {!query.trim() ? (
          <div className="py-6 text-center text-[11px] text-[#71717A]">
            Type or paste any PPRT prefix or substring to locate and focus a node.
          </div>
        ) : matches.length === 0 ? (
          <div className="py-6 text-center text-[11px] text-[#71717A]">
            No matching PPRT found for &ldquo;{query.trim()}&rdquo;.
          </div>
        ) : (
          <div className="max-h-[165px] overflow-y-auto space-y-1 pr-1">
            {matches.map((node, idx) => (
              <button
                key={node.pprt}
                type="button"
                onClick={() => onSelectNode(node)}
                className={`w-full text-left flex items-center justify-between gap-2 p-2 rounded-lg border text-xs cursor-pointer transition-colors ${
                  idx === activeIndex
                    ? "bg-[#202023] border-[#FAFAFA]/40"
                    : "bg-[#111113] border-[#27272A] hover:bg-[#18181B]"
                }`}
              >
                <div className="min-w-0">
                  <div className="font-mono text-[#FAFAFA] truncate">
                    <HighlightMatch text={node.pprt} query={query.trim()} />
                  </div>
                  <div className="text-[10px] text-[#71717A] truncate">
                    {node.bankNode ?? "Unavailable"}
                  </div>
                </div>
                <span
                  className={`px-2 py-0.5 rounded-full text-[10px] font-medium shrink-0 ${tierBadgeClass(
                    node.riskTier
                  )}`}
                >
                  {node.riskTier}
                </span>
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
