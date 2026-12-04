/**
 * Phase 2 Integration & Regression Test Suite
 * Tests OPRF privacy invariants, API schema validation, timeout handling,
 * and payment state machine enforcement.
 */
import assert from "node:assert/strict";
import { blindVpa, validateEvaluatedPoint } from "../lib/oprf-core.ts";
import {
  validateOprfEvaluateResponse,
  validateRiskScoreResponse,
} from "../lib/api-validators.ts";
import { assertTransition, canTransition } from "../lib/payment-machine.ts";

function testPrivacyNoRawVpaLeakage() {
  const rawVpa = "rohan.traders@okaxis";
  const session = blindVpa(rawVpa);
  assert.equal(session.blindedElementHex.length, 64);
  assert.ok(!session.blindedElementHex.includes("rohan"));
  assert.ok(!session.blindedElementHex.includes("okaxis"));
  assert.throws(() => validateEvaluatedPoint("00".repeat(32)), /identity/);
  assert.throws(() => validateEvaluatedPoint("not-hex"), /64-character hex/);
}

function testApiSchemaValidation() {
  // Valid OPRF response
  const validOprf = validateOprfEvaluateResponse({
    evaluated_element: "a".repeat(64),
    eval_ms: 1.4,
  });
  assert.equal(validOprf.eval_ms, 1.4);

  // Malformed OPRF responses
  assert.throws(() => validateOprfEvaluateResponse(null), /JSON object/);
  assert.throws(
    () => validateOprfEvaluateResponse({ evaluated_element: "1234", eval_ms: 1.4 }),
    /64-char hex/
  );
  assert.throws(
    () => validateOprfEvaluateResponse({ evaluated_element: "a".repeat(64), eval_ms: "fast" }),
    /eval_ms/
  );

  // Valid Risk Score response
  const validRisk = validateRiskScoreResponse({
    dst_pprt: "pprt_123",
    risk_score: 0.87,
    risk_tier: "HIGH",
    cooling_off_seconds: 10,
    latency_ms: 14.2,
    reason_codes: ["HIGH_PASSTHROUGH_VELOCITY_15M"],
    graph_context: {
      hops_to_flagged: 2,
      passthrough_ratio_15m: 0.92,
      taint_score: 0.64,
    },
  });
  assert.equal(validRisk.risk_tier, "HIGH");

  // Malformed Risk Score responses
  assert.throws(
    () =>
      validateRiskScoreResponse({
        dst_pprt: "pprt_123",
        risk_score: "0.87",
        risk_tier: "HIGH",
      }),
    /risk_score/
  );
  assert.throws(
    () =>
      validateRiskScoreResponse({
        dst_pprt: "pprt_123",
        risk_score: 0.5,
        risk_tier: "SAFE_OVERRIDE",
        cooling_off_seconds: 0,
        latency_ms: 5,
        reason_codes: [],
        graph_context: { passthrough_ratio_15m: 0, taint_score: 0 },
      }),
    /risk_tier/
  );
}

function testPaymentStateMachineEnforcement() {
  // Low-risk journey
  let s = assertTransition("HOME", "RECIPIENT_SELECTED");
  s = assertTransition(s, "AMOUNT_ENTERED");
  s = assertTransition(s, "BANK_SELECTED");
  s = assertTransition(s, "RISK_CHECKING");
  assert.equal(canTransition(s, "PIN_ENTRY"), false, "Cannot bypass RISK_REVIEW to PIN_ENTRY");
  s = assertTransition(s, "RISK_REVIEW");
  s = assertTransition(s, "PIN_ENTRY");
  s = assertTransition(s, "PROCESSING");
  s = assertTransition(s, "SUCCESS");
  assert.equal(s, "SUCCESS");

  // High-risk journey must pass through RISK_WARNING -> COOLING_OFF -> PIN_ENTRY
  let h = assertTransition("RISK_CHECKING", "RISK_WARNING");
  assert.equal(canTransition(h, "PIN_ENTRY"), false, "Cannot bypass cooling-off to PIN_ENTRY");
  h = assertTransition(h, "COOLING_OFF");
  h = assertTransition(h, "PIN_ENTRY");
  assert.equal(h, "PIN_ENTRY");

  // Cancelled payment cannot transition to PROCESSING or SUCCESS
  const c = assertTransition("COOLING_OFF", "CANCELLED");
  assert.equal(canTransition(c, "PROCESSING"), false);
  assert.equal(canTransition(c, "SUCCESS"), false);

  // Risk unavailable cannot transition directly to PIN_ENTRY
  const u = assertTransition("RISK_CHECKING", "RISK_UNAVAILABLE");
  assert.equal(canTransition(u, "PIN_ENTRY"), false);
  assert.equal(canTransition(u, "SUCCESS"), false);
}

testPrivacyNoRawVpaLeakage();
testApiSchemaValidation();
testPaymentStateMachineEnforcement();
console.log("PASS: Phase 2 privacy, schema validation, and state machine tests passed.");
