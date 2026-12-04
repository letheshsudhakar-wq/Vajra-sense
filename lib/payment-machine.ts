import type { PaymentMachineState } from "@/types/payment";

/**
 * Allowed state transitions in the centralized VajraSense pre-PIN payment state machine.
 * Enforces:
 * - Risk check MUST occur before PIN_ENTRY.
 * - HIGH risk MUST pass through RISK_WARNING -> COOLING_OFF -> PIN_ENTRY.
 * - RISK_UNAVAILABLE never transitions directly to PIN_ENTRY or SUCCESS.
 * - CANCELLED never transitions to PROCESSING or SUCCESS.
 */
export const ALLOWED_TRANSITIONS: Record<PaymentMachineState, PaymentMachineState[]> = {
  HOME: ["RECIPIENT_SELECTED", "HOME"],
  RECIPIENT_SELECTED: ["AMOUNT_ENTERED", "HOME", "CANCELLED"],
  AMOUNT_ENTERED: ["BANK_SELECTED", "RECIPIENT_SELECTED", "HOME", "CANCELLED"],
  BANK_SELECTED: ["RISK_CHECKING", "AMOUNT_ENTERED", "CANCELLED"],
  RISK_CHECKING: ["RISK_REVIEW", "RISK_WARNING", "RISK_UNAVAILABLE", "CANCELLED"],
  RISK_REVIEW: ["COOLING_OFF", "PIN_ENTRY", "CANCELLED", "HOME"],
  RISK_WARNING: ["COOLING_OFF", "CANCELLED"],
  RISK_UNAVAILABLE: ["RISK_CHECKING", "CANCELLED", "HOME"],
  COOLING_OFF: ["PIN_ENTRY", "CANCELLED"],
  PIN_ENTRY: ["PROCESSING", "CANCELLED", "FAILED"],
  PROCESSING: ["SUCCESS", "FAILED"],
  SUCCESS: ["HOME", "RECIPIENT_SELECTED"],
  CANCELLED: ["HOME", "RECIPIENT_SELECTED"],
  FAILED: ["HOME", "PIN_ENTRY", "RECIPIENT_SELECTED"],
};

export function canTransition(from: PaymentMachineState, to: PaymentMachineState): boolean {
  return ALLOWED_TRANSITIONS[from]?.includes(to) ?? false;
}

export function assertTransition(from: PaymentMachineState, to: PaymentMachineState): PaymentMachineState {
  if (!canTransition(from, to)) {
    throw new Error(`Invalid payment state transition: ${from} -> ${to}`);
  }
  return to;
}
