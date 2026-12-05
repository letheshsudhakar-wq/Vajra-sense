# Brief: Mule Network shows only the mule layers

**For:** Lethesh (frontend) · **Backend part:** Vraj / Claude · **Priority:** demo-critical for the finale

## Why

In real life there are millions of payments. Drawing all of them hides the one thing the judges
should see: the chain of accounts that moves scam money. The Mule Network should open on **only the
risky accounts and the accounts 1–2 steps from them**, and fold everything else into a count.

## What changes in the backend (we build this)

`GET /v1/graph` gets two optional parameters. Without them it behaves exactly as today.

```
GET /v1/graph?view=mule&hops=2&limit=200
```

| Param | Values | Meaning |
|---|---|---|
| `view` | `all` (default) · `mule` | `mule` = only seeds and their neighbourhood |
| `hops` | `1`–`3`, default `2` | How far out from a seed to keep accounts |

**Seeds** are accounts that are HIGH or MEDIUM by either signal:
- graph taint (today's `risk_tier`), or
- the mule model (looked up by the node's PPRT in the model scores loaded yesterday).

From the seeds we keep accounts reachable within `hops` steps, following payments both ways. Busy hubs
(merchants, accounts with far more counterparties than the rest) are kept but **not expanded
through**, so one supermarket doesn't pull in half the city.

**New fields on each node** (all optional, so `view=all` is unchanged):

```jsonc
{
  "id": "…pprt…",
  "risk_tier": "HIGH",            // as today (final tier: max of taint and model)
  "layer": 0,                     // 0 = seed, 1 = one step from a seed, 2 = two steps
  "model_tier": "HIGH",           // mule model tier, or null if the model has no score for it
  "model_probability": 0.19,      // calibrated chance this is a mule, or null
  "known_mule": false,            // already flagged by its bank
  "is_hub": false,                // kept but not expanded through
  "hidden_neighbours": 14         // counterparties folded away (not shown)
}
```

**New top-level field** (only with `view=mule`):

```jsonc
"summary": {
  "seeds": 6,
  "shown_nodes": 23,
  "hidden_nodes": 1240,           // low-risk accounts not drawn
  "hidden_edges": 3982
}
```

Edges are returned only when both ends are shown.

## What to build in the frontend (Lethesh)

1. **Toggle** above the graph: `Mule layers` | `All activity`. Default: **Mule layers**.
   - `lib/api.ts` → `fetchGraphSnapshot(mode, { view, hops })` adds `?view=…&hops=…` to the URL.
   - `app/dashboard/page.tsx` refetches when the toggle changes.
2. **Layout by layer.** `MuleNetwork.tsx` already groups non-demo nodes into Hop 0..3 columns. Use
   `layer` for the column when it's present (seed on the left, layer 2 on the right). Keep
   `DEMO_POSITIONS` working for the demo personas.
3. **Summary line** above the graph, from `summary`:
   *"Showing 23 accounts in mule rings · 1,240 low-risk accounts hidden"*.
4. **Node styling.**
   - Colour by `risk_tier` as today.
   - `known_mule`: a thick red outline or a small ⚠ badge.
   - `is_hub`: small grey square, label "hub", no expansion.
   - `hidden_neighbours > 0`: small "+14" badge on the node.
5. **Side panel** for the selected node: add "Mule model: HIGH (19% chance)" from `model_tier` /
   `model_probability`, "Already flagged by its bank" when `known_mule`, and "Layer 1 – one step
   from a flagged account".
6. **Search** (`PprtDirectorySearch`): if a searched PPRT isn't in the mule view, show
   "Not in a mule ring – show in All activity?" and switch the toggle on click.
7. **Empty state** for `view=mule` with no seeds: "No mule rings detected right now."

## Done when

- The dashboard opens on Mule layers and shows only seeds plus 1–2 hops, with the summary line.
- Toggling to All activity shows exactly what it shows today.
- Known mules and hubs are visibly different; hidden counts appear on nodes.
- The demo flow (reset → simulate scenario) still lays out the personas in their usual positions.
- Works with the live backend and with mock mode (mock mode can just ignore `view`).

## Order of work

1. Backend `view=mule` lands first (we'll tell you when it's deployed on Render).
2. Until then, build against this JSON shape with a local mock.
3. Later (not needed for the toggle): we load real RBIH account-to-account flows for the scored
   payees into the graph, so the rings come from the bank data rather than only from demo traffic.
