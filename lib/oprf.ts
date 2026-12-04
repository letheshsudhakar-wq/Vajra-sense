import { ristretto255_oprf } from "@noble/curves/ed25519.js";
import { bytesToHex, hexToBytes } from "@noble/curves/utils.js";
import type { ApiMode } from "@/types/api";
import type { CryptographicTrace } from "@/types/risk";
import { evaluateOprf, getApiMode } from "./api";
import {
  blindVpa,
  finalizeOprf,
  normalizeVpa,
  RFC9497_PROTOCOL_METADATA,
  validateEvaluatedPoint,
} from "./oprf-core";

export {
  blindVpa,
  finalizeOprf,
  normalizeVpa,
  RFC9497_PROTOCOL_METADATA,
  validateEvaluatedPoint,
};

// Ephemeral local test key ONLY for Phase 1 offline mock simulation.
// Explicitly labeled as mock-local; provides no real server-side HSM security.
let _ephemeralMockServerKey: Uint8Array | null = null;
function getMockServerKey(): Uint8Array {
  if (!_ephemeralMockServerKey) {
    _ephemeralMockServerKey = ristretto255_oprf.oprf.generateKeyPair().secretKey;
  }
  return _ephemeralMockServerKey;
}

/**
 * Runs the full client-side OPRF PPRT derivation workflow.
 * - In "live" mode: calls POST /v1/oprf/evaluate with ONLY the blinded point.
 * - In "mock" mode: uses real RFC 9497 ristretto255 blinding/unblinding against an
 *   ephemeral local test key so cryptographic shapes are authentic while clearly
 *   marked as mock-local simulation.
 */
export async function derivePprt(
  rawVpa: string,
  mode: ApiMode = getApiMode()
): Promise<{ pprt: string; trace: CryptographicTrace }> {
  const session = blindVpa(rawVpa);
  const start = typeof performance !== "undefined" ? performance.now() : Date.now();

  if (mode === "live") {
    const res = await evaluateOprf({ blinded_element: session.blindedElementHex }, "live");
    const pprt = finalizeOprf(session.normalizedVpa, session._blindScalar, res.evaluated_element);

    return {
      pprt,
      trace: {
        rawVpa,
        normalizedVpa: session.normalizedVpa,
        blindedElement: session.blindedElementHex,
        evaluatedElement: res.evaluated_element,
        derivedPprt: pprt,
        oprfLatencyMs: res.eval_ms,
        mode: "live-rfc9497",
        status: "UNBLINDED",
        protocolNotes:
          "RFC 9497 ristretto255-SHA512 (0x00) live evaluation; raw VPA kept on device.",
      },
    };
  }

  // Phase 1 local mock simulation using real RFC 9497 curve math locally
  const evaluatedBytes = ristretto255_oprf.oprf.blindEvaluate(
    getMockServerKey(),
    hexToBytes(session.blindedElementHex)
  );
  const evaluatedHex = bytesToHex(evaluatedBytes);
  const pprt = finalizeOprf(session.normalizedVpa, session._blindScalar, evaluatedHex);
  const elapsed =
    Math.round(((typeof performance !== "undefined" ? performance.now() : Date.now()) - start) * 10) /
    10;

  return {
    pprt,
    trace: {
      rawVpa,
      normalizedVpa: session.normalizedVpa,
      blindedElement: session.blindedElementHex,
      evaluatedElement: evaluatedHex,
      derivedPprt: pprt,
      oprfLatencyMs: Math.max(0.8, elapsed),
      mode: "mock-local",
      status: "UNBLINDED",
      protocolNotes:
        "Mock-local RFC 9497 ristretto255-SHA512 preview (ephemeral test key; live HSM key pending Phase 2).",
    },
  };
}
