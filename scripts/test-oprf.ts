/**
 * Verification script for lib/oprf-core.ts:
 * Verifies RFC 9497 ristretto255-SHA512 (mode 0x00) client-server parity,
 * blinding unlinkability, VPA normalization, and invalid group element rejection.
 */
import assert from "node:assert/strict";
import { ristretto255_oprf } from "@noble/curves/ed25519.js";
import { bytesToHex, hexToBytes } from "@noble/curves/utils.js";
import { blindVpa, finalizeOprf, normalizeVpa, validateEvaluatedPoint } from "../lib/oprf-core.ts";

function testDeterministicDerivedKeyAndEvaluateParity() {
  const seed = hexToBytes("a3a3a3a3a3a3a3a3a3a3a3a3a3a3a3a3a3a3a3a3a3a3a3a3a3a3a3a3a3a3a3a3");
  const keyInfo = new TextEncoder().encode("vajrasense-oprf-test");
  const keys = ristretto255_oprf.oprf.deriveKeyPair(seed, keyInfo);

  const vpaSession = blindVpa("  Aarav.Mart@OKICICI ");
  const evaluated = bytesToHex(
    ristretto255_oprf.oprf.blindEvaluate(keys.secretKey, hexToBytes(vpaSession.blindedElementHex))
  );
  const clientPprt = finalizeOprf(vpaSession.normalizedVpa, vpaSession._blindScalar, evaluated);

  const serverOfflinePprt = bytesToHex(
    ristretto255_oprf.oprf.evaluate(keys.secretKey, new TextEncoder().encode("aarav.mart@okicici"))
  );

  assert.equal(clientPprt, serverOfflinePprt, "Client unblinded PPRT must match offline server evaluate bit-for-bit");
  assert.equal(clientPprt.length, 128, "SHA-512 finalized PPRT must be 128 hex chars (64 bytes)");
}

function testVpaBlindingAndValidation() {
  assert.equal(normalizeVpa("  Arjun.Nair@OKICICI  "), "arjun.nair@okicici");

  const keys = ristretto255_oprf.oprf.generateKeyPair();
  const s1 = blindVpa("  Rohan.Traders@okaxis ");
  const s2 = blindVpa("rohan.traders@okaxis");

  // Two blindings of the same VPA must produce distinct blinded points (unlinkability)
  assert.notEqual(s1.blindedElementHex, s2.blindedElementHex);
  assert.equal(s1.blindedElementHex.length, 64);
  assert.equal(s2.blindedElementHex.length, 64);

  const e1 = bytesToHex(ristretto255_oprf.oprf.blindEvaluate(keys.secretKey, hexToBytes(s1.blindedElementHex)));
  const e2 = bytesToHex(ristretto255_oprf.oprf.blindEvaluate(keys.secretKey, hexToBytes(s2.blindedElementHex)));

  const pprt1 = finalizeOprf(s1.normalizedVpa, s1._blindScalar, e1);
  const pprt2 = finalizeOprf(s2.normalizedVpa, s2._blindScalar, e2);

  assert.equal(pprt1, pprt2);

  // Invalid ristretto255 point rejection
  assert.throws(() => validateEvaluatedPoint("00".repeat(32)), /identity/);
  assert.throws(() => validateEvaluatedPoint("abcd"), /64-character hex/);
  assert.throws(() => validateEvaluatedPoint("ff".repeat(32)), /invalid ristretto255/);
}

testDeterministicDerivedKeyAndEvaluateParity();
testVpaBlindingAndValidation();
console.log("PASS: RFC 9497 ristretto255-SHA512 client/server parity & point validation verified.");
