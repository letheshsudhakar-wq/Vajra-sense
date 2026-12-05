import type { CryptographicTrace, RiskAssessment } from "./risk";
import type { DemoBankAccount, DemoRecipient, DemoTransaction } from "./transaction";

export type PaymentMachineState =
  | "HOME"
  | "RECIPIENT_SELECTED"
  | "AMOUNT_ENTERED"
  | "BANK_SELECTED"
  | "RISK_CHECKING"
  | "RISK_REVIEW"
  | "RISK_WARNING"
  | "RISK_UNAVAILABLE"
  | "COOLING_OFF"
  | "PIN_ENTRY"
  | "PROCESSING"
  | "SUCCESS"
  | "CANCELLED"
  | "FAILED";

export type MobileScreenRoute =
  | "SPLASH"
  | "HOME"
  | "MONEY"
  | "YOU"
  | "SEARCH"
  | "PAY_ANYONE"
  | "CONTACT"
  | "AMOUNT"
  | "BANK_TRANSFER"
  | "SCANNER"
  | "MY_QR"
  | "BILLS"
  | "REWARDS"
  | "HISTORY"
  | "TX_DETAILS"
  | "RISK_REVIEW"
  | "RISK_WARNING"
  | "PIN"
  | "PROCESSING"
  | "SUCCESS";

export interface PaymentSession {
  machineState: PaymentMachineState;
  activeScreen: MobileScreenRoute;
  activeTab: "home" | "money" | "you";
  selectedRecipient: DemoRecipient | null;
  paymentSource: "qr" | "upi_id";
  activeCall: boolean;
  amount: number;
  note: string;
  selectedBank: DemoBankAccount;
  selfTargetBank: DemoBankAccount | null;
  isBankSheetOpen: boolean;
  cryptoTrace: CryptographicTrace | null;
  riskAssessment: RiskAssessment | null;
  riskConfirmed: boolean;
  coolingOffRemaining: number;
  coolingOffCompleted: boolean;
  pinError: string | null;
  lastTransaction: DemoTransaction | null;
  failureReason: string | null;
}
