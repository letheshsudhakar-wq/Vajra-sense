export interface ParsedUpiQr {
  vpa: string;
  displayName: string;
  amount?: number;
  currency: string;
  note?: string;
}

const VPA_REGEX = /^[a-zA-Z0-9._+-]{1,64}@[a-zA-Z0-9.-]{2,64}$/;

/**
 * Parses and validates a standard UPI QR payload:
 *   upi://pay?pa=merchant@upi&pn=Merchant&am=500&cu=INR&tn=Note
 * Treats all QR contents as untrusted input.
 */
export function parseUpiQrPayload(rawText: string): ParsedUpiQr {
  const trimmed = rawText.trim();
  if (!trimmed.toLowerCase().startsWith("upi://pay")) {
    throw new Error("Unsupported QR code. Please scan a valid UPI payment QR.");
  }

  const queryIndex = trimmed.indexOf("?");
  if (queryIndex === -1) {
    throw new Error("Malformed UPI QR code.");
  }
  const params = new URLSearchParams(trimmed.slice(queryIndex + 1));
  const pa = (params.get("pa") || "").trim().toLowerCase();
  if (!VPA_REGEX.test(pa)) {
    throw new Error("Invalid recipient UPI ID in QR code.");
  }

  const cu = (params.get("cu") || "INR").trim().toUpperCase();
  if (cu !== "INR") {
    throw new Error(`Unsupported currency "${cu}". Only INR is supported.`);
  }

  const amRaw = params.get("am");
  let amount: number | undefined;
  if (amRaw !== null && amRaw.trim() !== "") {
    const parsedAmount = Number(amRaw.trim());
    if (!Number.isFinite(parsedAmount) || parsedAmount < 0 || parsedAmount > 1000000) {
      throw new Error("Invalid payment amount in QR code.");
    }
    if (parsedAmount > 0) {
      amount = parsedAmount;
    }
  }

  const pnRaw = (params.get("pn") || "").trim();
  const displayName = pnRaw ? pnRaw.slice(0, 60) : pa.split("@")[0];
  const tnRaw = (params.get("tn") || "").trim();
  const note = tnRaw ? tnRaw.slice(0, 80) : undefined;

  return {
    vpa: pa,
    displayName,
    amount,
    currency: cu,
    note,
  };
}
