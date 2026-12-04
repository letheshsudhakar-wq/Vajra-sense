export type TransactionDirection = "SENT" | "RECEIVED" | "SELF";

export type TransactionStatus = "Completed" | "Cancelled" | "Failed";

export interface DemoBankAccount {
  id: string;
  bankName: string;
  shortName: string;
  maskedLast4: string;
  accountType: "Savings account";
  ifsc: string;
  balance: number;
  brandColor: string;
  brandCode: "ICICI" | "HDFC" | "AXIS";
}

export interface DemoRecipient {
  id: string;
  displayName: string;
  bankingName: string;
  vpa: string;
  phone: string;
  avatarColor: string;
  initials: string;
  avatarUrl?: string;
  category: "person" | "merchant" | "demo-persona";
  isRecent?: boolean;
  /** Hidden from UI during blind judge demos; used only by mock risk fixture evaluator */
  _mockRiskProfile?: "SAFE" | "VELOCITY_MULE" | "LAYERING_NODE";
  /** Optional subtle persona label for the dedicated 3-chip demo section */
  personaChipTitle?: string;
}

export interface DemoTransaction {
  id: string;
  txRef: string;
  googleTxId: string;
  recipientId: string;
  recipientName: string;
  recipientVpa: string;
  recipientBankLabel: string;
  fromBankLabel: string;
  amount: number;
  direction: TransactionDirection;
  status: TransactionStatus;
  dateLabel: string;
  timeLabel: string;
  timestamp: number;
  note?: string;
  riskTierAtCheck?: "LOW" | "MEDIUM" | "HIGH" | "UNKNOWN";
  isSimulated: boolean;
}
