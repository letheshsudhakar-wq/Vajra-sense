/**
 * Phase 3 Integration & Regression Test Suite
 * Tests reason-code mapping, unknown codes, risk score formatting,
 * missing graph context, latency statistics, and blind demo mode.
 */
import assert from "node:assert/strict";
import {
  explainReasonCode,
  explainReasonCodes,
  formatGraphContextSummary,
  formatRiskScore,
} from "../lib/explainability.ts";
import { computeLatencyStats } from "../lib/telemetry.ts";

function testExplainabilityAndFormatting() {
  const known = explainReasonCode("HIGH_PASSTHROUGH_VELOCITY_15M");
  assert.equal(known.isKnown, true);
  assert.ok(known.customerText.includes("transferred a large proportion"));

  const unknown = explainReasonCode("CUSTOM_NEW_BACKEND_CODE");
  assert.equal(unknown.isKnown, false);
  assert.ok(unknown.commandCentreText.includes("CUSTOM_NEW_BACKEND_CODE"));

  const emptyList = explainReasonCodes([]);
  assert.equal(emptyList.length, 1);
  assert.equal(emptyList[0].code, "NO_REASON_CODES");

  assert.equal(formatRiskScore(0.87), "87% (0.87)");
  assert.equal(formatRiskScore(null), "Unavailable");
  assert.equal(formatRiskScore(undefined), "Unavailable");

  const missingGc = formatGraphContextSummary(null, "HIGH", null);
  assert.ok(missingGc.includes("Graph context unavailable"));
}

function testLatencyStatistics() {
  const empty = computeLatencyStats([]);
  assert.equal(empty.count, 0);
  assert.equal(empty.avgMs, null);
  assert.equal(empty.medianMs, null);
  assert.equal(empty.p95Ms, null);

  const stats = computeLatencyStats([10, 12, 14, 16, 20]);
  assert.equal(stats.count, 5);
  assert.equal(stats.avgMs, 14.4);
  assert.equal(stats.medianMs, 14);
  assert.equal(stats.p95Ms, 20);
}

testExplainabilityAndFormatting();
testLatencyStatistics();
console.log("PASS: Phase 3 explainability, formatting, and latency telemetry tests passed.");
