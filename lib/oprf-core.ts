import { ristretto255, ristretto255_oprf } from "@noble/curves/ed25519.js";
import { bytesToHex, hexToBytes } from "@noble/curves/utils.js";

/**
 * Protocol parameters & backend alignment checklist for RFC 9497 ristretto255-SHA512.
 * Note: The blueprint mentions both RFC 9497 ristretto255-SHA512 and a simplified
 * SHA512(vpa || unblinded_point) formula alongside pynacl crypto_scalarmult_ristretto255.
 * Client-side blinding/unblinding/finalization here follows RFC 9497 mode 0x00 exactly;
 * bit-for-bit parity with the backend must be verified against shared test vectors in Phase 2.
 */
export const RFC9497_PROTOCOL_METADATA = {
  ciphersuite: "ristretto255-SHA512",
  mode: "OPRF (0x00)",
  hashToGroupDST: "HashToGroup-OPRFV1-\\x00-ristretto255-SHA512",
  finalization:
    "RFC9497 SHA-512(I2OSP(len(input),2) || input || I2OSP(len(unblinded),2) || unblinded || 'Finalize')",
  serialization: "32-byte canonical ristretto255 encoding (64 lowercase hex chars)",
  pprtLengthBytes: 64,
  pendingBackendConfirmations: [
    "Protocol mode (OPRF 0x00 vs VOPRF 0x01)",
    "Hash-to-group domain separation tag (RFC 9497 vs custom)",
    "Finalization procedure (RFC 9497 length-prefixed transcript vs blueprint SHA512(vpa || unblinded))",
    "Point & scalar byte/hex serialization endianness",
    "PPRT length (64-byte full SHA-512 vs 32-byte truncated hex)",
    "Shared cross-language Python (pynacl) <-> TypeScript (@noble/curves) test vectors",
  ],
} as const;

export interface BlindedVpaSession {
  normalizedVpa: string;
  blindedElementHex: string;
  /** Secret scalar kept strictly in ephemeral memory; never serialized to network or UI */
  readonly _blindScalar: Uint8Array;
}

/**
 * Normalizes a VPA locally on device before any cryptographic operation.
 * Raw VPAs must never be transmitted or logged.
 */
export function normalizeVpa(rawVpa: string): string {
  return rawVpa.trim().toLowerCase();
}

/**
 * Blinds a normalized VPA using RFC 9497 ristretto255-SHA512.
 * Uses Web Crypto CSPRNG internally via @noble/curves.
 */
export function blindVpa(rawVpa: string): BlindedVpaSession {
  const normalizedVpa = normalizeVpa(rawVpa);
  if (!normalizedVpa) {
    throw new Error("VPA cannot be empty before blinding.");
  }

  const inputBytes = new TextEncoder().encode(normalizedVpa);
  const { blind, blinded } = ristretto255_oprf.oprf.blind(inputBytes);

  return {
    normalizedVpa,
    blindedElementHex: bytesToHex(blinded),
    _blindScalar: blind,
  };
}

/**
 * Validates that a server-returned evaluated element is 32 canonical ristretto255 bytes
 * and not the identity point.
 */
export function validateEvaluatedPoint(evaluatedHex: string): Uint8Array {
  const clean = evaluatedHex.trim().toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(clean)) {
    throw new Error("Evaluated element must be a 64-character hex string (32 bytes).");
  }

  const point = ristretto255.Point.fromHex(clean);
  if (point.is0()) {
    throw new Error("Evaluated ristretto255 point cannot be the identity element.");
  }

  return hexToBytes(clean);
}

/**
 * Unblinds the evaluated element and finalizes the deterministic PPRT token
 * per RFC 9497 Section 3.3.1.
 */
export function finalizeOprf(
  normalizedVpa: string,
  blindScalar: Uint8Array,
  evaluatedHex: string
): string {
  const evaluatedBytes = validateEvaluatedPoint(evaluatedHex);
  const inputBytes = new TextEncoder().encode(normalizedVpa);
  const pprtBytes = ristretto255_oprf.oprf.finalize(inputBytes, blindScalar, evaluatedBytes);
  return bytesToHex(pprtBytes);
}
